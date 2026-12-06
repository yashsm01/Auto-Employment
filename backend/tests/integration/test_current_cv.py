from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.core.deps import get_settings
from app.main import create_app
from app.repositories import applications_repo, profiles_repo, resumes_repo, runs_repo
from app.services import resume_build_service
from tests.integration.test_profile_api import _editable, _upload
from tests.integration.test_tailoring_flow import _shortlist_job

pytestmark = pytest.mark.postgres

PROFILE_ID = "00000000-0000-4000-8000-000000000001"


@pytest.fixture
def client(database_url, tmp_path):
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: Settings(
        database_url=database_url, upload_dir=tmp_path, max_upload_mb=1, _env_file=None
    )
    with TestClient(app) as test_client:
        yield test_client


def _resume_id(conn, filename: str) -> UUID:
    row = conn.execute(
        "select id from resumes where profile_id = %s and content ->> 'filename' = %s",
        (PROFILE_ID, filename),
    ).fetchone()
    return row["id"]


def _point_link_at(conn, resume_id: UUID | None) -> None:
    conn.execute(
        "update profiles set current_resume_id = %s where id = %s", (resume_id, PROFILE_ID)
    )
    conn.commit()


def test_without_a_choice_the_newest_cv_is_used(client, conn):
    _upload(client, "a.pdf").raise_for_status()
    _upload(client, "b.pdf").raise_for_status()
    _point_link_at(conn, None)

    base = resumes_repo.current_base(conn, PROFILE_ID)

    assert base["content"]["filename"] == "b.pdf"


def test_an_upload_becomes_the_current_cv(client, conn):
    _upload(client, "a.pdf").raise_for_status()
    _point_link_at(conn, _resume_id(conn, "a.pdf"))

    _upload(client, "c.pdf").raise_for_status()

    current = conn.execute(
        "select current_resume_id, current_resume_set_at from profiles where id = %s",
        (PROFILE_ID,),
    ).fetchone()
    assert current["current_resume_id"] == _resume_id(conn, "c.pdf")
    assert current["current_resume_set_at"] is not None
    assert client.get("/profile").json()["filename"] == "c.pdf"


def test_the_current_cv_is_used_for_search_profile_and_tailoring(client, conn):
    _upload(client, "a.pdf").raise_for_status()
    _upload(client, "b.pdf").raise_for_status()
    conn.execute(
        "update resume_profiles set titles = %s where resume_id = %s",
        (["Office Administrator"], _resume_id(conn, "a.pdf")),
    )
    conn.commit()
    _point_link_at(conn, _resume_id(conn, "a.pdf"))

    search_resume, _prefs = profiles_repo.load_search_context(conn, PROFILE_ID)
    assert search_resume.titles == ["Office Administrator"]
    assert client.get("/profile").json()["filename"] == "a.pdf"

    application_id = _shortlist_job(conn)
    conn.execute("update applications set status = 'tailoring' where id = %s", (application_id,))
    conn.commit()
    context = resume_build_service.load_context(conn, application_id)
    assert context["base_resume_id"] == _resume_id(conn, "a.pdf")


def test_saving_the_profile_writes_to_the_current_cv(client, conn):
    _upload(client, "a.pdf").raise_for_status()
    _upload(client, "b.pdf").raise_for_status()
    _point_link_at(conn, _resume_id(conn, "a.pdf"))
    b_titles_before = conn.execute(
        "select titles from resume_profiles where resume_id = %s",
        (_resume_id(conn, "b.pdf"),),
    ).fetchone()["titles"]
    profile = client.get("/profile").json()

    response = client.put("/profile", json=_editable(profile, titles=["Warehouse Operator"]))

    assert response.status_code == 200
    a_titles = conn.execute(
        "select titles from resume_profiles where resume_id = %s",
        (_resume_id(conn, "a.pdf"),),
    ).fetchone()["titles"]
    b_titles = conn.execute(
        "select titles from resume_profiles where resume_id = %s",
        (_resume_id(conn, "b.pdf"),),
    ).fetchone()["titles"]
    assert a_titles == ["Warehouse Operator"]
    assert b_titles == b_titles_before


def test_uploading_over_the_example_cv_makes_the_upload_current(client, conn):
    example_id = conn.execute(
        "select id from resumes where profile_id = %s and kind = 'base'", (PROFILE_ID,)
    ).fetchone()["id"]
    _point_link_at(conn, example_id)

    response = _upload(client, "real.pdf")

    assert response.status_code == 200
    current = conn.execute(
        "select current_resume_id from profiles where id = %s", (PROFILE_ID,)
    ).fetchone()
    assert current["current_resume_id"] == _resume_id(conn, "real.pdf")
    profile = client.get("/profile").json()
    assert profile["filename"] == "real.pdf"
    assert profile["is_example"] is False


def _current_id(conn) -> UUID | None:
    row = conn.execute(
        "select current_resume_id from profiles where id = %s", (PROFILE_ID,)
    ).fetchone()
    return row["current_resume_id"]


def _set_at(conn):
    row = conn.execute(
        "select current_resume_set_at from profiles where id = %s", (PROFILE_ID,)
    ).fetchone()
    return row["current_resume_set_at"]


def test_the_list_shows_every_cv_newest_first_with_the_current_one_marked(client):
    _upload(client, "a.pdf").raise_for_status()
    _upload(client, "b.pdf").raise_for_status()

    body = client.get("/profile/resumes").json()

    assert [resume["filename"] for resume in body] == ["b.pdf", "a.pdf"]
    assert [resume["filename"] for resume in body if resume["current"]] == ["b.pdf"]


def test_choosing_a_cv_makes_the_app_use_it(client, conn):
    _upload(client, "a.pdf").raise_for_status()
    _upload(client, "b.pdf").raise_for_status()
    conn.execute(
        "update resume_profiles set titles = %s where resume_id = %s",
        (["Office Administrator"], _resume_id(conn, "a.pdf")),
    )
    conn.commit()

    response = client.put(f"/profile/resumes/{_resume_id(conn, 'a.pdf')}/current")

    assert response.status_code == 200
    assert response.json()["filename"] == "a.pdf"
    assert client.get("/profile").json()["filename"] == "a.pdf"
    listed = client.get("/profile/resumes").json()
    assert [resume["filename"] for resume in listed if resume["current"]] == ["a.pdf"]
    target_roles = conn.execute(
        "select target_roles from profiles where id = %s", (PROFILE_ID,)
    ).fetchone()["target_roles"]
    assert target_roles == ["Office Administrator"]


def test_choosing_the_current_cv_again_changes_nothing(client, conn):
    _upload(client, "a.pdf").raise_for_status()
    _upload(client, "b.pdf").raise_for_status()
    a_id = _resume_id(conn, "a.pdf")
    client.put(f"/profile/resumes/{a_id}/current").raise_for_status()
    set_at = _set_at(conn)

    response = client.put(f"/profile/resumes/{a_id}/current")

    assert response.status_code == 200
    assert _set_at(conn) == set_at


@pytest.mark.parametrize("case", ["random", "tailored", "other_profile"])
def test_only_your_own_base_cvs_can_be_chosen(client, conn, case):
    _upload(client, "a.pdf").raise_for_status()
    _upload(client, "b.pdf").raise_for_status()
    before = _current_id(conn)
    if case == "random":
        target = uuid4()
    elif case == "tailored":
        application_id = _shortlist_job(conn)
        target = conn.execute(
            "insert into resumes (profile_id, kind, application_id, content) "
            "values (%s, 'tailored', %s, '{}'::jsonb) returning id",
            (PROFILE_ID, application_id),
        ).fetchone()["id"]
        conn.commit()
    else:
        other = conn.execute(
            "insert into profiles (full_name) values ('Other Person') returning id"
        ).fetchone()["id"]
        target = conn.execute(
            "insert into resumes (profile_id, kind, content) "
            "values (%s, 'base', '{}'::jsonb) returning id",
            (other,),
        ).fetchone()["id"]
        conn.commit()

    response = client.put(f"/profile/resumes/{target}/current")

    assert response.status_code == 404
    assert response.json() == {"detail": "CV not found"}
    assert _current_id(conn) == before


def test_a_cv_with_no_titles_can_be_chosen(client, conn):
    _upload(client, "a.pdf").raise_for_status()
    _upload(client, "b.pdf").raise_for_status()
    conn.execute(
        "update resume_profiles set titles = '{}' where resume_id = %s",
        (_resume_id(conn, "a.pdf"),),
    )
    conn.commit()

    response = client.put(f"/profile/resumes/{_resume_id(conn, 'a.pdf')}/current")

    assert response.status_code == 200
    target_roles = conn.execute(
        "select target_roles from profiles where id = %s", (PROFILE_ID,)
    ).fetchone()["target_roles"]
    assert target_roles == []


def test_a_cut_off_run_from_before_a_switch_starts_fresh(client, conn):
    _upload(client, "a.pdf").raise_for_status()
    _upload(client, "b.pdf").raise_for_status()
    # The last CV change was long ago, so the run below really is from before the switch.
    conn.execute(
        "update profiles set current_resume_set_at = now() - interval '20 minutes' where id = %s",
        (PROFILE_ID,),
    )
    application_id = _shortlist_job(conn)
    conn.execute(
        "update applications set status = 'tailoring', updated_at = now() - interval '12 minutes' "
        "where id = %s",
        (application_id,),
    )
    conn.execute(
        "insert into graph_runs (graph, status, input, application_id, error, started_at) "
        "values ('resume', 'error', '{}', %s, %s, now() - interval '11 minutes')",
        (application_id, runs_repo.ABANDONED),
    )
    conn.commit()
    assert applications_repo.next_tailoring(conn, [], True)["resumable"] is True

    client.put(f"/profile/resumes/{_resume_id(conn, 'a.pdf')}/current").raise_for_status()

    assert applications_repo.next_tailoring(conn, [], True)["resumable"] is False


def test_a_cut_off_run_from_after_a_switch_still_carries_on(client, conn):
    _upload(client, "a.pdf").raise_for_status()
    _upload(client, "b.pdf").raise_for_status()
    client.put(f"/profile/resumes/{_resume_id(conn, 'a.pdf')}/current").raise_for_status()
    application_id = _shortlist_job(conn)
    conn.execute("update applications set status = 'tailoring' where id = %s", (application_id,))
    conn.execute(
        "insert into graph_runs (graph, status, input, application_id, error, started_at) "
        "values ('resume', 'error', '{}', %s, %s, clock_timestamp())",
        (application_id, runs_repo.ABANDONED),
    )
    conn.commit()

    assert applications_repo.next_tailoring(conn, [], True)["resumable"] is True
