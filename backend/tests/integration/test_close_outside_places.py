"""The one-time clean-up: open jobs outside New Zealand, with no saved places (all of NZ)."""

from uuid import uuid4

import pytest

from app.core.config import Settings
from app.repositories import events_repo, profiles_repo
from app.services import resume_service
from app.workers import close_outside_places

pytestmark = pytest.mark.postgres


def _add(conn, *, title, location, source, company, status="found", region="", profile_id=None):
    """Store a job and its application for the example profile. Returns the application id."""
    profile_id = profile_id or profiles_repo.first_profile_id(conn)
    company_id = conn.execute(
        "insert into companies (name) values (%s) "
        "on conflict (name_key) do update set name = excluded.name returning id",
        (company,),
    ).fetchone()["id"]
    job = conn.execute(
        "insert into jobs (company_id, source, external_id, title, location, region, dedupe_hash) "
        "values (%s, %s, %s, %s, %s, %s, %s) returning id",
        (company_id, source, f"job-{uuid4()}", title, location, region, f"hash-{uuid4()}"),
    ).fetchone()
    application = conn.execute(
        "insert into applications (profile_id, job_id, status) values (%s, %s, %s) returning id",
        (profile_id, job["id"], status),
    ).fetchone()
    conn.commit()
    return application["id"]


def _status(conn, application_id):
    row = conn.execute(
        "select status from applications where id = %s", (application_id,)
    ).fetchone()
    return row["status"]


def _notes(conn, application_id):
    return [
        event["payload"]["text"]
        for event in events_repo.for_application(conn, application_id)
        if event["type"] == "note"
    ]


def _set_all_of_nz(conn):
    profile_id = profiles_repo.first_profile_id(conn)
    conn.execute("update profiles set regions = '{}' where id = %s", (profile_id,))
    conn.commit()
    return profile_id


def _seed_jobs(conn):
    """Two jobs outside New Zealand and one job in Auckland, all open."""
    ponda = _add(
        conn, title="Support Analyst", location="Ponda, Goa", source="gmail_alert",
        company="Example Outsourcing Pvt Ltd",
    )
    remote = _add(
        conn, title="Data Engineer (Remote)", location="Remote", source="gmail_alert",
        company="Example Remote Co",
    )
    auckland = _add(
        conn, title="Python Developer", location="Auckland City, Auckland", source="trademe",
        company="Example Auckland Ltd", region="Auckland",
    )
    return ponda, remote, auckland


def test_dry_run_lists_without_closing(conn):
    profile_id = _set_all_of_nz(conn)
    ponda, remote, auckland = _seed_jobs(conn)

    rows = resume_service.close_outside_places(conn, profile_id, apply=False)

    by_id = {row["id"]: row for row in rows}
    assert set(by_id) == {ponda, remote}
    assert {row["note"] for row in rows} == {"Outside New Zealand"}
    assert by_id[ponda]["title"] == "Support Analyst"
    assert by_id[ponda]["company"] == "Example Outsourcing Pvt Ltd"
    assert by_id[ponda]["location"] == "Ponda, Goa"
    assert by_id[ponda]["source"] == "gmail_alert"
    assert _status(conn, ponda) == "found"
    assert _status(conn, remote) == "found"
    assert _status(conn, auckland) == "found"


def test_apply_closes_with_notes(conn):
    profile_id = _set_all_of_nz(conn)
    ponda, remote, auckland = _seed_jobs(conn)

    rows = resume_service.close_outside_places(conn, profile_id, apply=True)
    conn.commit()

    assert {row["id"] for row in rows} == {ponda, remote}
    assert _status(conn, ponda) == "closed"
    assert _status(conn, remote) == "closed"
    assert _status(conn, auckland) == "found"
    assert _notes(conn, ponda) == ["Outside New Zealand"]
    assert _notes(conn, remote) == ["Outside New Zealand"]
    assert _notes(conn, auckland) == []


def test_main_prints_each_job_and_a_count(conn, database_url, monkeypatch, capsys):
    _set_all_of_nz(conn)
    _seed_jobs(conn)
    monkeypatch.setattr(
        close_outside_places, "Settings",
        lambda: Settings(database_url=database_url, _env_file=None),
    )

    assert close_outside_places.main([]) == 0

    lines = capsys.readouterr().out.splitlines()
    assert lines[-1] == "2 open jobs would be closed"
    assert sorted(lines[:-1]) == [
        "Outside New Zealand | Data Engineer (Remote) | Example Remote Co | Remote | gmail_alert",
        "Outside New Zealand | Support Analyst | Example Outsourcing Pvt Ltd | Ponda, Goa "
        "| gmail_alert",
    ]


def test_main_apply_closes_and_reports_the_count(conn, database_url, monkeypatch, capsys):
    _set_all_of_nz(conn)
    ponda, remote, auckland = _seed_jobs(conn)
    monkeypatch.setattr(
        close_outside_places, "Settings",
        lambda: Settings(database_url=database_url, _env_file=None),
    )

    assert close_outside_places.main(["--apply"]) == 0

    assert capsys.readouterr().out.splitlines()[-1] == "Closed 2 open jobs"
    assert _status(conn, ponda) == "closed"
    assert _status(conn, remote) == "closed"
    assert _status(conn, auckland) == "found"


def test_dry_run_skips_a_job_shortlisted_anyway(conn):
    profile_id = profiles_repo.first_profile_id(conn)
    conn.execute("update profiles set regions = '{Auckland}' where id = %s", (profile_id,))
    conn.commit()
    ponda, remote, _ = _seed_jobs(conn)
    anyway = _add(
        conn, title="Courier Driver", location="Dunedin, Otago", source="trademe",
        company="Example Courier Ltd", status="shortlisted", region="Otago",
    )
    events_repo.add(
        conn, "shortlisted", application_id=anyway, payload={"anyway": True}
    )
    conn.commit()

    rows = resume_service.close_outside_places(conn, profile_id, apply=False)

    assert anyway not in {row["id"] for row in rows}
    assert {ponda, remote} <= {row["id"] for row in rows}


def _other_profile(conn, regions):
    profile_id = conn.execute(
        "insert into profiles (full_name, regions) values ('Other Person', %s) returning id",
        (regions,),
    ).fetchone()["id"]
    conn.commit()
    return profile_id


def _run(monkeypatch, capsys, database_url, argv):
    monkeypatch.setattr(
        close_outside_places, "Settings",
        lambda: Settings(database_url=database_url, _env_file=None),
    )
    assert close_outside_places.main(argv) == 0
    return capsys.readouterr().out.splitlines()


def _two_profiles(conn):
    """The example profile (Auckland) and another (Canterbury), each with one job outside
    its places and one job inside them."""
    mine = profiles_repo.first_profile_id(conn)
    conn.execute("update profiles set regions = '{Auckland}' where id = %s", (mine,))
    conn.commit()
    other = _other_profile(conn, ["Canterbury"])
    courier = _add(
        conn, title="Courier Driver", location="Dunedin, Otago", source="trademe",
        company="Example Courier Ltd", region="Otago",
    )
    mine_in = _add(
        conn, title="Python Developer", location="Auckland City, Auckland", source="trademe",
        company="Example Auckland Ltd", region="Auckland",
    )
    outsourcing = _add(
        conn, title="Support Analyst", location="Ponda, Goa", source="gmail_alert",
        company="Example Outsourcing Pvt Ltd", profile_id=other,
    )
    other_in = _add(
        conn, title="Warehouse Operator", location="Christchurch, Canterbury", source="trademe",
        company="Example Warehouse Ltd", region="Canterbury", profile_id=other,
    )
    return courier, mine_in, outsourcing, other_in


def test_dry_run_lists_each_profiles_outside_jobs(conn, database_url, monkeypatch, capsys):
    courier, mine_in, outsourcing, other_in = _two_profiles(conn)

    lines = _run(monkeypatch, capsys, database_url, [])

    assert lines[-1] == "2 open jobs would be closed"
    assert sorted(lines[:-1]) == [
        "Outside New Zealand | Support Analyst | Example Outsourcing Pvt Ltd | Ponda, Goa "
        "| gmail_alert",
        "Outside your places | Courier Driver | Example Courier Ltd | Dunedin, Otago | trademe",
    ]
    assert _status(conn, courier) == "found"
    assert _status(conn, outsourcing) == "found"


def test_apply_closes_each_profiles_outside_job_with_its_own_note(
    conn, database_url, monkeypatch, capsys
):
    courier, mine_in, outsourcing, other_in = _two_profiles(conn)

    lines = _run(monkeypatch, capsys, database_url, ["--apply"])

    assert lines[-1] == "Closed 2 open jobs"
    assert _status(conn, courier) == "closed"
    assert _status(conn, outsourcing) == "closed"
    assert _notes(conn, courier) == ["Outside your places"]
    assert _notes(conn, outsourcing) == ["Outside New Zealand"]
    assert _status(conn, mine_in) == "found"
    assert _status(conn, other_in) == "found"
    assert _notes(conn, mine_in) == []
    assert _notes(conn, other_in) == []


def test_the_message_counts_one_job_as_singular(conn, database_url, monkeypatch, capsys):
    _set_all_of_nz(conn)
    ponda = _add(
        conn, title="Support Analyst", location="Ponda, Goa", source="gmail_alert",
        company="Example Outsourcing Pvt Ltd",
    )

    lines = _run(monkeypatch, capsys, database_url, [])
    assert lines[-1] == "1 open job would be closed"
    assert _status(conn, ponda) == "found"

    lines = _run(monkeypatch, capsys, database_url, ["--apply"])
    assert lines[-1] == "Closed 1 open job"
    assert _status(conn, ponda) == "closed"


def test_a_profile_with_no_open_jobs_adds_no_lines(conn, database_url, monkeypatch, capsys):
    mine = profiles_repo.first_profile_id(conn)
    conn.execute("update profiles set regions = '{Auckland}' where id = %s", (mine,))
    conn.commit()
    other = _other_profile(conn, ["Auckland"])
    _add(
        conn, title="Support Analyst", location="Ponda, Goa", source="gmail_alert",
        company="Example Outsourcing Pvt Ltd", profile_id=other,
    )

    lines = _run(monkeypatch, capsys, database_url, [])

    assert lines == [
        "Outside New Zealand | Support Analyst | Example Outsourcing Pvt Ltd | Ponda, Goa "
        "| gmail_alert",
        "1 open job would be closed",
    ]
