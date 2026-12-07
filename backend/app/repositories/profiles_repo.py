from typing import Any
from uuid import UUID

import psycopg
from psycopg.types.json import Jsonb

from app.schemas.resume import (
    BoardEntry,
    ProfileUpdate,
    ResumeProfile,
    SearchPreferences,
    SearchSettingsUpdate,
)


def first_profile_id(conn: psycopg.Connection) -> UUID | None:
    row = conn.execute("select id from profiles order by created_at, id limit 1").fetchone()
    return row["id"] if row else None


def all_profile_ids(conn: psycopg.Connection) -> list[UUID]:
    rows = conn.execute("select id from profiles order by created_at, id").fetchall()
    return [row["id"] for row in rows]


def load_search_context(
    conn: psycopg.Connection, profile_id: UUID | str
) -> tuple[ResumeProfile, SearchPreferences] | None:
    """Load the current base resume profile and the user's search preferences."""
    row = conn.execute(
        """
        select p.regions, p.work_rights, p.salary_min, p.avoid_keywords, p.shortlist_threshold,
               rp.titles, rp.skills, rp.tools, rp.industries, rp.seniority, rp.search_queries
        from profiles p
        join resumes r on r.id = current_base_resume_id(p.id)
        join resume_profiles rp on rp.resume_id = r.id
        where p.id = %s
        """,
        (profile_id,),
    ).fetchone()
    if row is None:
        return None

    resume = ResumeProfile(
        titles=row["titles"],
        skills=row["skills"],
        tools=row["tools"],
        industries=row["industries"],
        seniority=row["seniority"],
        search_queries=row["search_queries"],
    )
    prefs = SearchPreferences(
        regions=row["regions"],
        work_rights=row["work_rights"],
        salary_min=row["salary_min"],
        avoid_keywords=row["avoid_keywords"],
        shortlist_threshold=row["shortlist_threshold"],
    )
    return resume, prefs


def load_view_row(conn: psycopg.Connection, profile_id: UUID) -> dict[str, Any] | None:
    return conn.execute(
        """
        select p.regions, p.work_rights, p.salary_min, p.avoid_keywords, p.shortlist_threshold,
               r.content, rp.titles, rp.skills, rp.tools, rp.industries, rp.seniority,
               rp.search_queries, coalesce(s.data_sources -> 'boards', '[]') as boards
        from profiles p
        join resumes r on r.id = current_base_resume_id(p.id)
        join resume_profiles rp on rp.resume_id = r.id
        left join settings s on s.profile_id = p.id
        where p.id = %s
        """,
        (profile_id,),
    ).fetchone()


def load_boards(conn: psycopg.Connection, profile_id: UUID | str) -> list[BoardEntry]:
    row = conn.execute(
        "select coalesce(data_sources -> 'boards', '[]') as boards "
        "from settings where profile_id = %s",
        (profile_id,),
    ).fetchone()
    return [BoardEntry(**board) for board in row["boards"]] if row else []


def has_example_resume(conn: psycopg.Connection, profile_id: UUID | str) -> bool:
    row = conn.execute(
        """
        select r.content ->> 'example' = 'true' as example
        from resumes r
        where r.id = current_base_resume_id(%s)
        """,
        (profile_id,),
    ).fetchone()
    return bool(row and row["example"])


def clear_example_data(conn: psycopg.Connection, profile_id: UUID) -> None:
    """Remove invented jobs and settings. Real jobs and companies are untouched."""
    companies = [
        row["company_id"]
        for row in conn.execute(
            "select distinct company_id from jobs "
            "where source = 'example' and company_id is not null"
        ).fetchall()
    ]
    conn.execute("delete from jobs where source = 'example'")
    conn.execute(
        """
        delete from companies c
        where c.id = any(%s) and not exists (select 1 from jobs j where j.company_id = c.id)
        """,
        (companies,),
    )
    conn.execute(
        "delete from resumes where profile_id = %s and kind = 'base' "
        "and content ->> 'example' = 'true'",
        (profile_id,),
    )
    conn.execute(
        "update profiles set work_rights = null, salary_min = null where id = %s", (profile_id,)
    )


def add_base_resume(
    conn: psycopg.Connection,
    profile_id: UUID,
    content: dict[str, Any],
    file_path: str,
    resume: ResumeProfile,
) -> None:
    row = conn.execute(
        """
        insert into resumes (profile_id, kind, content, file_path)
        values (%s, 'base', %s, %s)
        returning id
        """,
        (profile_id, Jsonb(content), file_path),
    ).fetchone()
    conn.execute(
        """
        insert into resume_profiles (resume_id, titles, skills, tools, industries, seniority)
        values (%s, %s, %s, %s, %s, %s)
        """,
        (
            row["id"],
            resume.titles,
            Jsonb([skill.model_dump() for skill in resume.skills]),
            resume.tools,
            resume.industries,
            resume.seniority,
        ),
    )
    conn.execute(
        "update profiles set target_roles = %s, current_resume_id = %s, "
        "current_resume_set_at = now() where id = %s",
        (resume.titles, row["id"], profile_id),
    )


def list_base_resumes(conn: psycopg.Connection, profile_id: UUID) -> list[dict[str, Any]]:
    return conn.execute(
        """
        select r.id, r.content ->> 'filename' as filename, r.created_at as uploaded_at,
               coalesce(rp.titles, '{}') as titles,
               r.id = current_base_resume_id(%s) as current
        from resumes r
        left join resume_profiles rp on rp.resume_id = r.id
        where r.profile_id = %s and r.kind = 'base'
        order by r.created_at desc, r.id desc
        """,
        (profile_id, profile_id),
    ).fetchall()


def set_current_resume(conn: psycopg.Connection, profile_id: UUID, resume_id: UUID) -> bool:
    """Make a base CV of this profile the one the app uses. False when it is not one of them.

    Choosing the CV already in use writes nothing, so a cut-off run keeps going.
    """
    row = conn.execute(
        """
        select r.id, coalesce(rp.titles, '{}') as titles
        from resumes r
        left join resume_profiles rp on rp.resume_id = r.id
        where r.id = %s and r.profile_id = %s and r.kind = 'base'
        """,
        (resume_id, profile_id),
    ).fetchone()
    if row is None:
        return False

    current = conn.execute(
        "select current_base_resume_id(%s) as id", (profile_id,)
    ).fetchone()["id"]
    if current == resume_id:
        return True

    conn.execute(
        "update profiles set current_resume_id = %s, current_resume_set_at = now(), "
        "target_roles = %s where id = %s",
        (resume_id, row["titles"], profile_id),
    )
    return True


def resume_terms(conn: psycopg.Connection, resume_id: UUID) -> dict[str, Any] | None:
    return conn.execute(
        "select titles, skills, tools from resume_profiles where resume_id = %s", (resume_id,)
    ).fetchone()


def write_resume_terms(
    conn: psycopg.Connection,
    resume_id: UUID,
    titles: list[str],
    skills: list[dict[str, Any]],
    tools: list[str],
) -> None:
    conn.execute(
        "update resume_profiles set titles = %s, skills = %s, tools = %s, updated_at = now() "
        "where resume_id = %s",
        (titles, Jsonb(skills), tools, resume_id),
    )


def set_full_name(conn: psycopg.Connection, profile_id: UUID | str, name: str) -> None:
    conn.execute("update profiles set full_name = %s where id = %s", (name, profile_id))


def saved_regions(conn: psycopg.Connection, profile_id: UUID) -> list[str]:
    row = conn.execute("select regions from profiles where id = %s", (profile_id,)).fetchone()
    return list(row["regions"]) if row else []


def saved_threshold(conn: psycopg.Connection, profile_id: UUID) -> int | None:
    row = conn.execute(
        "select shortlist_threshold from profiles where id = %s", (profile_id,)
    ).fetchone()
    return row["shortlist_threshold"] if row else None


def update_search_settings(
    conn: psycopg.Connection, profile_id: UUID, update: SearchSettingsUpdate
) -> None:
    """Save the six search settings. Titles, skills, tools and boards are not touched."""
    conn.execute(
        """
        update profiles set
            regions = %s, work_rights = %s, salary_min = %s,
            avoid_keywords = %s, shortlist_threshold = %s
        where id = %s
        """,
        (
            update.regions, update.work_rights, update.salary_min,
            update.avoid_keywords, update.shortlist_threshold, profile_id,
        ),
    )
    conn.execute(
        """
        update resume_profiles set search_queries = %s, updated_at = now()
        where resume_id = current_base_resume_id(%s)
        """,
        (update.search_queries, profile_id),
    )


def update_profile(conn: psycopg.Connection, profile_id: UUID, update: ProfileUpdate) -> None:
    conn.execute(
        """
        update profiles set
            target_roles = %s, regions = %s, work_rights = %s, salary_min = %s,
            avoid_keywords = %s, shortlist_threshold = %s
        where id = %s
        """,
        (
            update.titles, update.regions, update.work_rights, update.salary_min,
            update.avoid_keywords, update.shortlist_threshold, profile_id,
        ),
    )
    conn.execute(
        """
        update resume_profiles set
            titles = %s, skills = %s, tools = %s, search_queries = %s, updated_at = now()
        where resume_id = current_base_resume_id(%s)
        """,
        (
            update.titles,
            Jsonb([skill.model_dump() for skill in update.skills]),
            update.tools,
            update.search_queries,
            profile_id,
        ),
    )
    if update.contact is not None:
        conn.execute(
            """
            update resumes
            set content = content || jsonb_build_object(
                'contact', coalesce(content -> 'contact', '{}'::jsonb) || %s::jsonb
            )
            where id = current_base_resume_id(%s)
            """,
            (Jsonb(update.contact.model_dump(exclude_unset=True)), profile_id),
        )
        if update.contact.name:
            conn.execute(
                "update profiles set full_name = %s where id = %s",
                (update.contact.name, profile_id),
            )
    boards = [board.model_dump() for board in update.boards]
    conn.execute(
        """
        insert into settings (profile_id, data_sources) values (%s, %s)
        on conflict (profile_id) do update set
            data_sources = settings.data_sources || excluded.data_sources,
            updated_at = now()
        """,
        (profile_id, Jsonb({"boards": boards})),
    )
