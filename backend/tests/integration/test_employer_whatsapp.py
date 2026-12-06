import base64
import json
from datetime import timedelta
from uuid import UUID

import httpx
import pytest
from fastapi.testclient import TestClient

from app.chains.manager import get_chain
from app.core.config import Settings
from app.core.deps import get_settings
from app.core.errors import ProviderError
from app.core.workdays import nz_day_start
from app.graphs.lead.deps import LeadDeps
from app.graphs.runner import run_graph
from app.main import create_app
from app.providers.channels.whatsapp_service import WhatsAppService
from app.repositories import outbox_repo, outreach_repo
from app.services.contact_service import ContactTools
from app.workers.outbox_job import process_outbox
from app.workers.tailor_job import process_tailoring_queue
from tests.documents import make_pdf
from tests.factories import make_job
from tests.integration.test_calls_flow import FakeOmni, FakeWhatsApp, nz_morning
from tests.integration.test_contacts import FakeReader
from tests.integration.test_outbox_flow import RESUME_LINES, FakeMail, FakeSender

pytestmark = pytest.mark.postgres

PROFILE_ID = "00000000-0000-4000-8000-000000000001"
ADVERT = "Build pipelines with Python, SQL and Airflow. Send your CV to jobs@freight.example."
NO_EMAIL_ADVERT = "Build pipelines with Python, SQL and Airflow. Apply online."
NUMBER = "+64215550101"
INVITE = "WhatsApp your CV to 021 555 0101."


@pytest.fixture(autouse=True)
def no_background_runs(monkeypatch):
    """Tests drive every outbox and tailoring run themselves; no real clients are built."""
    for target in ("app.api.outbox.process_outbox", "app.api.calls.process_outbox",
                   "app.api.applications.process_tailoring_queue",
                   "app.api.applications.process_prep_queue"):
        monkeypatch.setattr(target, lambda *args, **kwargs: None)


@pytest.fixture
def settings(database_url, tmp_path) -> Settings:
    return Settings(database_url=database_url, upload_dir=tmp_path, email_send_enabled=True,
                    email_address="me@example.com", email_app_password="pw",
                    whatsapp_enabled=True, whatsapp_service_url="http://127.0.0.1:9/send",
                    whatsapp_to="+64224379369", _env_file=None)


class FakeEmployerWhatsApp(FakeWhatsApp):
    """Records the user's own updates and the employer sends. An employer send goes through the
    real WhatsAppService over an httpx mock transport. Each scripted answer is an HTTP status with
    the service's error text, or an httpx exception to raise, so a test can script the service's
    answers; it never reaches a network. A send with no scripted answer is accepted."""

    def __init__(self, *answers) -> None:
        super().__init__()
        self.answers = list(answers)
        self.attempts = 0
        self.employer: list[dict] = []
        self.on_send = None  # an optional hook, run before each employer send
        client = httpx.Client(transport=httpx.MockTransport(self._answer))
        self.service = WhatsAppService(client, "http://127.0.0.1:3010/send", "tok")

    def _answer(self, request: httpx.Request) -> httpx.Response:
        self.attempts += 1
        answer = self.answers.pop(0) if self.answers else (200, "")
        if isinstance(answer, Exception):
            raise answer
        status, message = answer
        if status != 200:
            return httpx.Response(status, json={"error": message})
        body = json.loads(request.content)
        self.employer.append({
            "to": body["to"], "text": body["message"],
            "file_name": body["document"]["fileName"],
            "pdf": base64.b64decode(body["document"]["base64"]),
        })
        return httpx.Response(200, json={"ok": True})

    def send_employer(self, to: str, text: str, file_name: str, pdf: bytes) -> None:
        if self.on_send is not None:
            self.on_send(to)
        self.service.send_employer(to, text, file_name, pdf)


@pytest.fixture
def fakes():
    return {"sender": FakeSender(), "whatsapp": FakeEmployerWhatsApp(), "omni": FakeOmni(),
            "contacts": ContactTools(FakeReader({}), None)}


@pytest.fixture
def client(settings):
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: settings
    with TestClient(app) as test_client:
        yield test_client


class OneSource:
    name = "one"

    def __init__(self, job) -> None:
        self.job = job

    def search(self, keywords):
        return [self.job]


def _upload(client) -> None:
    client.post(
        "/profile/resume", files={"file": ("resume.pdf", make_pdf(*RESUME_LINES))}
    ).raise_for_status()


def _shortlisted(conn, key: str, description: str, company: str | None = None,
                 title: str = "Data Engineer") -> str:
    job = make_job(source="gmail_alert", external_id=f"wa-{key}", title=title,
                   company=company or f"Example Freight Tech {key}", description=description)
    deps = LeadDeps(conn=conn, sources=[OneSource(job)], score_chain=get_chain("score"),
                    now=nz_morning(0))
    run_graph("lead", {"profile_id": PROFILE_ID}, deps)
    app_id = str(conn.execute(
        "select a.id from applications a join jobs j on j.id = a.job_id "
        "where j.external_id = %s", (f"wa-{key}",)).fetchone()["id"])
    conn.execute("update applications set status = 'shortlisted', score = 90 where id = %s",
                 (app_id,))
    conn.commit()
    return app_id


def _company_of(conn, app_id: str) -> UUID:
    return conn.execute(
        "select j.company_id from applications a join jobs j on j.id = a.job_id "
        "where a.id = %s", (app_id,)).fetchone()["company_id"]


def _switch_on(client, **values) -> None:
    body = {"enabled": True, "min_score": 80, "daily_limit": 5} | values
    assert client.put("/auto-mode", json=body).status_code == 200


def _run(settings, fakes, now):
    return process_outbox(settings, sender=fakes["sender"], mail=FakeMail(), now=now,
                          omni=fakes["omni"], whatsapp=fakes["whatsapp"],
                          contact_tools=fakes["contacts"])


def _approve_and_tailor(settings, fakes) -> None:
    _run(settings, fakes, nz_morning(1))
    process_tailoring_queue(settings)


def _employer_rows(conn) -> list[dict]:
    return conn.execute(
        "select id, application_id, status, to_address, subject, body, error, kind, attempts, "
        "sent_at from outbox where channel = 'whatsapp' order by scheduled_at, id").fetchall()


def _texts(fakes) -> list[str]:
    return [text for _, text in fakes["whatsapp"].sent]


def test_an_invited_advert_sends_the_cv_by_whatsapp_and_tells_the_user(
    client, conn, settings, fakes
):
    _upload(client)
    app_id = _shortlisted(conn, "1", ADVERT + " " + INVITE)
    _switch_on(client)
    _approve_and_tailor(settings, fakes)

    _run(settings, fakes, nz_morning(1, hour=11))

    [row] = _employer_rows(conn)
    assert (row["status"], row["to_address"], row["kind"]) == ("sent", NUMBER, "application")
    assert row["subject"] == "WhatsApp to employer (invited in the advert)"
    assert row["application_id"] is not None and str(row["application_id"]) == app_id
    [sent] = fakes["whatsapp"].employer
    assert sent["to"] == NUMBER
    assert sent["pdf"].startswith(b"%PDF-")
    assert sent["text"] == row["body"]
    assert sent["text"].endswith("\n\nMy CV is attached.")
    assert ("Sent WhatsApp and CV to Example Freight Tech 1 (+64215550101) because they invited "
            "WhatsApp applications.") in _texts(fakes)
    assert fakes["sender"].sent[0]["to"] == "jobs@freight.example"


def test_an_invitation_without_an_email_still_sends_and_no_apply_update_is_sent(
    client, conn, settings, fakes
):
    _upload(client)
    app_id = _shortlisted(conn, "2", NO_EMAIL_ADVERT + " " + INVITE)
    _switch_on(client)
    _approve_and_tailor(settings, fakes)

    _run(settings, fakes, nz_morning(1, hour=11))

    assert [row["status"] for row in _employer_rows(conn)] == ["sent"]
    assert len(fakes["whatsapp"].employer) == 1
    assert fakes["sender"].sent == []
    assert not any("apply on the job site" in t.lower() for t in _texts(fakes))
    # The employer WhatsApp is the application: it is sent, not still waiting for an email.
    assert conn.execute("select status from applications where id = %s",
                        (app_id,)).fetchone()["status"] == "sent"


def test_a_website_invitation_is_sent_and_says_it_came_from_their_website(
    client, conn, settings, fakes
):
    _upload(client)
    app_id = _shortlisted(conn, "3", NO_EMAIL_ADVERT)
    conn.execute(
        "insert into company_facts (company_id, field, value, source, confidence) "
        "values (%s, 'whatsapp_invite', %s, 'website', 'high')",
        (_company_of(conn, app_id), NUMBER))
    conn.commit()
    _switch_on(client)
    _approve_and_tailor(settings, fakes)

    _run(settings, fakes, nz_morning(1, hour=11))

    [row] = _employer_rows(conn)
    assert (row["status"], row["to_address"]) == ("sent", NUMBER)
    assert row["subject"] == "WhatsApp to employer (invited in their website)"
    assert len(fakes["whatsapp"].employer) == 1


def test_the_sixth_invited_employer_on_one_nz_day_waits_for_the_next_day(
    client, conn, settings, fakes
):
    _upload(client)
    for n in range(1, 7):
        _shortlisted(conn, f"six-{n}", f"{NO_EMAIL_ADVERT} WhatsApp your CV to 021 555 010{n}.")
    _switch_on(client, daily_limit=10)
    _approve_and_tailor(settings, fakes)

    _run(settings, fakes, nz_morning(1, hour=11))
    assert [row["status"] for row in _employer_rows(conn)] == ["sent"] * 5

    _run(settings, fakes, nz_morning(1, hour=12))
    assert len(_employer_rows(conn)) == 5

    process_tailoring_queue(settings)  # the sixth application was still being tailored
    _run(settings, fakes, nz_morning(1) + timedelta(days=1, hours=1))
    assert [row["status"] for row in _employer_rows(conn)] == ["sent"] * 6


def test_whatsapp_rows_do_not_use_the_daily_email_limit(client, conn, settings, fakes):
    _upload(client)
    _shortlisted(conn, "e1", f"{ADVERT} WhatsApp your CV to 021 555 0111.")
    _shortlisted(conn, "e2", f"{ADVERT} WhatsApp your CV to 021 555 0112.")
    outbox_repo.set_daily_limit(conn, PROFILE_ID, 1)
    conn.commit()
    _switch_on(client)
    _approve_and_tailor(settings, fakes)

    _run(settings, fakes, nz_morning(1, hour=11))

    assert [row["status"] for row in _employer_rows(conn)] == ["sent", "sent"]
    assert len(fakes["sender"].sent) == 1  # the email limit still holds for email


def test_an_employer_whatsapp_row_gets_no_follow_up(client, conn, settings, fakes):
    _upload(client)
    app_id = _shortlisted(conn, "f1", NO_EMAIL_ADVERT + " " + INVITE)
    _switch_on(client)
    _approve_and_tailor(settings, fakes)
    _run(settings, fakes, nz_morning(1, hour=11))

    for days in (8, 16, 30):
        _run(settings, fakes, nz_morning(days))

    assert len(_employer_rows(conn)) == 1
    assert conn.execute("select count(*) as n from outbox where kind = 'follow_up'"
                        ).fetchone()["n"] == 0
    app = conn.execute("select apply_method, next_follow_up from applications where id = %s",
                       (app_id,)).fetchone()
    assert app["apply_method"] is None and app["next_follow_up"] is None


@pytest.mark.parametrize("code, message, reason", [
    (404, "Not found.", "WhatsApp to employers is switched off in the WhatsApp service"),
    (403, "Employer sends are off.", "Employer sends are off."),
    (400, "Bad number.", "Bad number."),
    (401, "Not linked.", "Not linked."),
])
def test_a_service_that_refuses_the_send_fails_the_row_at_once_and_never_retries(
    client, conn, settings, fakes, code, message, reason
):
    _upload(client)
    _shortlisted(conn, "r1", NO_EMAIL_ADVERT + " " + INVITE)
    _switch_on(client)
    _approve_and_tailor(settings, fakes)
    fakes["whatsapp"] = FakeEmployerWhatsApp((code, message))

    _run(settings, fakes, nz_morning(1, hour=11))
    _run(settings, fakes, nz_morning(1, hour=14))
    _run(settings, fakes, nz_morning(2, hour=11))

    [row] = _employer_rows(conn)
    assert (row["status"], row["error"]) == ("failed", reason)
    assert fakes["whatsapp"].attempts == 1
    assert fakes["whatsapp"].employer == []


def test_a_busy_service_keeps_the_row_for_a_later_pass(client, conn, settings, fakes):
    _upload(client)
    _shortlisted(conn, "b1", NO_EMAIL_ADVERT + " " + INVITE)
    _switch_on(client)
    _approve_and_tailor(settings, fakes)
    fakes["whatsapp"] = FakeEmployerWhatsApp((503, "Not linked."))

    _run(settings, fakes, nz_morning(1, hour=11))
    [row] = _employer_rows(conn)
    assert row["status"] == "queued" and row["error"] is not None

    _run(settings, fakes, nz_morning(1, hour=12))

    [row] = _employer_rows(conn)
    assert row["status"] == "sent"
    assert len(fakes["whatsapp"].employer) == 1


def test_a_blocked_employer_never_gets_a_whatsapp_even_when_invited(
    client, conn, settings, fakes
):
    _upload(client)
    app_id = _shortlisted(conn, "k1", ADVERT + " " + INVITE)
    outreach_repo.block(conn, UUID(PROFILE_ID), _company_of(conn, app_id), "bounced")
    conn.commit()
    _switch_on(client)
    _approve_and_tailor(settings, fakes)

    _run(settings, fakes, nz_morning(1, hour=11))
    _run(settings, fakes, nz_morning(2, hour=11))

    assert _employer_rows(conn) == []
    assert fakes["whatsapp"].employer == []


def test_an_employer_already_messaged_is_not_messaged_again_when_invited_again(
    client, conn, settings, fakes
):
    _upload(client)
    company = "Example Freight Tech Same"
    _shortlisted(conn, "s1", NO_EMAIL_ADVERT + " " + INVITE, company=company)
    _shortlisted(conn, "s2", NO_EMAIL_ADVERT + " " + INVITE, company=company,
                 title="Analytics Engineer")
    _switch_on(client)
    _approve_and_tailor(settings, fakes)

    _run(settings, fakes, nz_morning(1, hour=11))
    _run(settings, fakes, nz_morning(2, hour=11))

    assert [row["status"] for row in _employer_rows(conn)] == ["sent"]
    assert len(fakes["whatsapp"].employer) == 1


def test_an_email_failure_does_not_stop_the_whatsapp(client, conn, settings, fakes):
    _upload(client)
    _shortlisted(conn, "i1", ADVERT + " " + INVITE)
    _switch_on(client)
    _approve_and_tailor(settings, fakes)
    fakes["sender"] = FakeSender(ProviderError("email", "the mail server refused the message"))

    _run(settings, fakes, nz_morning(1, hour=11))

    assert [row["status"] for row in _employer_rows(conn)] == ["sent"]
    assert len(fakes["whatsapp"].employer) == 1


def test_the_activity_feed_shows_the_employer_whatsapp_with_where_it_was_invited(
    client, conn, settings, fakes
):
    _upload(client)
    _shortlisted(conn, "a1", NO_EMAIL_ADVERT + " " + INVITE)
    _switch_on(client)
    _approve_and_tailor(settings, fakes)
    _run(settings, fakes, nz_morning(1, hour=11))

    body = client.get("/activity", params={"range": "all", "kind": "whatsapp"}).json()

    [item] = [i for i in body["items"] if i["kind"] == "whatsapp_employer"]
    assert item["invited_in"] == "the advert"
    assert item["to"] == NUMBER
    assert item["status"] == "sent"
    assert item["company"] == "Example Freight Tech a1"
    assert body["summary"]["whatsapp_to_employers"] == 1


CV_REFUSED = "The message was sent but WhatsApp did not accept the CV."


def _busy_then_queued(client, conn, settings, fakes, key: str) -> str:
    """An invited application whose WhatsApp is still queued: the service is busy on the first
    pass, so the row waits."""
    _upload(client)
    app_id = _shortlisted(conn, key, NO_EMAIL_ADVERT + " " + INVITE)
    _switch_on(client)
    _approve_and_tailor(settings, fakes)
    fakes["whatsapp"] = FakeEmployerWhatsApp((503, "Not linked."))
    _run(settings, fakes, nz_morning(1, hour=11))
    [row] = _employer_rows(conn)
    assert row["status"] == "queued"
    return app_id


def test_a_cv_refused_after_the_text_counts_as_messaged_so_no_second_whatsapp(
    client, conn, settings, fakes
):
    _upload(client)
    company = "Example Freight Tech Refused"
    _shortlisted(conn, "c1", NO_EMAIL_ADVERT + " " + INVITE, company=company)
    _shortlisted(conn, "c2", NO_EMAIL_ADVERT + " " + INVITE, company=company,
                 title="Analytics Engineer")
    fakes["whatsapp"] = FakeEmployerWhatsApp((502, CV_REFUSED))
    _switch_on(client)
    _approve_and_tailor(settings, fakes)

    _run(settings, fakes, nz_morning(1, hour=11))
    _run(settings, fakes, nz_morning(2, hour=11))

    [row] = _employer_rows(conn)
    assert (row["status"], row["error"], row["attempts"]) == (
        "sent", "Sent without the CV: WhatsApp did not accept the CV", 1)
    assert row["sent_at"] is not None
    assert fakes["whatsapp"].attempts == 1
    assert ("Sent WhatsApp to Example Freight Tech Refused (+64215550101), but WhatsApp did not "
            "accept the CV.") in _texts(fakes)
    assert not any(t.startswith("Couldn't send") for t in _texts(fakes))


def test_an_employer_blocked_after_queueing_gets_no_whatsapp(client, conn, settings, fakes):
    app_id = _busy_then_queued(client, conn, settings, fakes, "x1")
    outreach_repo.block(conn, UUID(PROFILE_ID), _company_of(conn, app_id), "bounced")
    conn.commit()

    _run(settings, fakes, nz_morning(1, hour=12))

    [row] = _employer_rows(conn)
    assert (row["status"], row["error"]) == ("cancelled", "Cancelled: the employer is blocked.")
    assert fakes["whatsapp"].employer == []
    assert fakes["whatsapp"].attempts == 1


def test_auto_mode_switched_off_after_queueing_cancels_the_whatsapp(
    client, conn, settings, fakes
):
    _busy_then_queued(client, conn, settings, fakes, "x2")
    _switch_on(client, enabled=False)

    _run(settings, fakes, nz_morning(1, hour=12))

    [row] = _employer_rows(conn)
    assert (row["status"], row["error"]) == ("cancelled", "Cancelled: Auto mode is off.")
    assert fakes["whatsapp"].employer == []
    assert fakes["whatsapp"].attempts == 1


def test_a_job_replied_to_after_queueing_cancels_the_whatsapp(client, conn, settings, fakes):
    app_id = _busy_then_queued(client, conn, settings, fakes, "x3")
    conn.execute("update applications set status = 'replied' where id = %s", (app_id,))
    conn.commit()

    _run(settings, fakes, nz_morning(1, hour=12))

    [row] = _employer_rows(conn)
    assert (row["status"], row["error"]) == ("cancelled", "Cancelled: the employer replied.")
    assert fakes["whatsapp"].employer == []
    assert fakes["whatsapp"].attempts == 1


def test_an_invitation_auto_approved_eight_days_ago_gets_no_whatsapp(
    client, conn, settings, fakes
):
    _upload(client)
    app_id = _shortlisted(conn, "w8", NO_EMAIL_ADVERT + " " + INVITE)
    _switch_on(client)
    _approve_and_tailor(settings, fakes)
    conn.execute("update applications set auto_approved_at = %s where id = %s",
                 (nz_morning(1) - timedelta(days=8), app_id))
    conn.commit()

    _run(settings, fakes, nz_morning(1, hour=11))

    assert _employer_rows(conn) == []
    assert fakes["whatsapp"].employer == []
    assert len(_apply_yourself_updates(conn)) == 1


def test_an_invitation_on_an_application_not_auto_approved_gets_no_whatsapp(
    client, conn, settings, fakes
):
    _upload(client)
    app_id = _shortlisted(conn, "na", NO_EMAIL_ADVERT + " " + INVITE)
    _switch_on(client)
    _approve_and_tailor(settings, fakes)
    conn.execute("update applications set auto_approved_at = null where id = %s", (app_id,))
    conn.commit()

    _run(settings, fakes, nz_morning(1, hour=11))

    assert _employer_rows(conn) == []
    assert fakes["whatsapp"].employer == []


def test_an_advert_without_an_invitation_sends_only_the_email(client, conn, settings, fakes):
    _upload(client)
    _shortlisted(conn, "ni", ADVERT)
    _switch_on(client)
    _approve_and_tailor(settings, fakes)

    _run(settings, fakes, nz_morning(1, hour=11))

    assert _employer_rows(conn) == []
    assert fakes["whatsapp"].employer == []
    assert len(fakes["sender"].sent) == 1


def _other_queued_rows(conn, sending_to: str) -> list[dict]:
    """The queued employer WhatsApp rows that are not the one being sent right now."""
    return conn.execute(
        "select application_id from outbox where channel = 'whatsapp' and status = 'queued' "
        "and to_address <> %s", (sending_to,)).fetchall()


@pytest.mark.parametrize("change", ["block", "auto_mode_off"])
def test_a_change_made_while_the_pass_is_sending_stops_the_next_employer_whatsapp(
    client, conn, settings, fakes, change
):
    _upload(client)
    _shortlisted(conn, "p1", NO_EMAIL_ADVERT + " " + INVITE, company="Example Freight Tech P1")
    _shortlisted(conn, "p2", NO_EMAIL_ADVERT + " WhatsApp your CV to 021 555 0112.",
                 company="Example Freight Tech P2", title="Analytics Engineer")
    _switch_on(client)
    _approve_and_tailor(settings, fakes)

    def change_while_sending(to: str) -> None:
        if change == "block":
            for row in _other_queued_rows(conn, to):
                company = _company_of(conn, row["application_id"])
                outreach_repo.block(conn, UUID(PROFILE_ID), company, "bounced")
        else:
            conn.execute("update profiles set auto_mode = false where id = %s", (PROFILE_ID,))
        conn.commit()

    fakes["whatsapp"].on_send = change_while_sending

    _run(settings, fakes, nz_morning(1, hour=11))

    assert sorted(row["status"] for row in _employer_rows(conn)) == ["cancelled", "sent"]
    assert len(fakes["whatsapp"].employer) == 1
    assert fakes["whatsapp"].attempts == 1


def test_an_invitation_auto_approved_six_days_ago_still_gets_a_whatsapp(
    client, conn, settings, fakes
):
    _upload(client)
    app_id = _shortlisted(conn, "w6", NO_EMAIL_ADVERT + " " + INVITE)
    _switch_on(client)
    _approve_and_tailor(settings, fakes)
    conn.execute("update applications set auto_approved_at = %s where id = %s",
                 (nz_morning(1) - timedelta(days=6), app_id))
    conn.commit()

    _run(settings, fakes, nz_morning(1, hour=11))

    [row] = _employer_rows(conn)
    assert row["status"] == "sent"
    assert len(fakes["whatsapp"].employer) == 1


def test_a_row_the_user_cancels_during_the_pass_is_not_sent_and_keeps_their_reason(
    client, conn, settings, fakes
):
    _upload(client)
    _shortlisted(conn, "u1", NO_EMAIL_ADVERT + " " + INVITE, company="Example Freight Tech U1")
    _shortlisted(conn, "u2", NO_EMAIL_ADVERT + " WhatsApp your CV to 021 555 0112.",
                 company="Example Freight Tech U2", title="Analytics Engineer")
    _switch_on(client)
    _approve_and_tailor(settings, fakes)

    def cancel_the_other_while_sending(to: str) -> None:
        for row in _other_queued_rows(conn, to):
            conn.execute(
                "update outbox set status = 'cancelled', error = 'Cancelled by you.' "
                "where application_id = %s and channel = 'whatsapp'", (row["application_id"],))
        conn.commit()

    fakes["whatsapp"].on_send = cancel_the_other_while_sending

    _run(settings, fakes, nz_morning(1, hour=11))

    statuses = sorted((row["status"], row["error"]) for row in _employer_rows(conn))
    assert statuses == [("cancelled", "Cancelled by you."), ("sent", None)]
    assert len(fakes["whatsapp"].employer) == 1
    assert fakes["whatsapp"].attempts == 1


UNCONFIRMED = "Could not confirm the WhatsApp was sent; check your phone before trying again"
UNCONFIRMED_UPDATE = ("Could not confirm the WhatsApp to Example Freight Tech {key} "
                      "(+64215550101) was sent. Check your phone before messaging them again.")


def _unconfirmed_case(client, conn, settings, fakes, key: str, *answers):
    _upload(client)
    _shortlisted(conn, key, NO_EMAIL_ADVERT + " " + INVITE)
    _switch_on(client)
    _approve_and_tailor(settings, fakes)
    fakes["whatsapp"] = FakeEmployerWhatsApp(*answers)
    _run(settings, fakes, nz_morning(1, hour=11))
    _run(settings, fakes, nz_morning(1, hour=14))
    _run(settings, fakes, nz_morning(2, hour=11))
    return fakes["whatsapp"]


@pytest.mark.parametrize("answer", [
    httpx.ReadTimeout("no answer in time"),
    httpx.RemoteProtocolError("the connection dropped"),
    (502, "WhatsApp did not accept the message: busy"),
    RuntimeError("something unexpected after the request went out"),
])
def test_an_ambiguous_employer_send_fails_at_once_as_could_not_confirm(
    client, conn, settings, fakes, answer
):
    service = _unconfirmed_case(client, conn, settings, fakes, "uc1", answer)

    [row] = _employer_rows(conn)
    assert (row["status"], row["error"]) == ("failed", UNCONFIRMED)
    assert service.attempts == 1
    assert service.employer == []
    assert UNCONFIRMED_UPDATE.format(key="uc1") in _texts(fakes)


@pytest.mark.parametrize("answer", [httpx.ConnectError("refused"),
                                    httpx.ConnectTimeout("too slow to connect"),
                                    (503, "Not linked."), (429, "The cap has been reached.")])
def test_an_employer_send_the_service_never_took_is_retried_later(
    client, conn, settings, fakes, answer
):
    _upload(client)
    _shortlisted(conn, "rt1", NO_EMAIL_ADVERT + " " + INVITE)
    _switch_on(client)
    _approve_and_tailor(settings, fakes)
    fakes["whatsapp"] = FakeEmployerWhatsApp(answer)

    _run(settings, fakes, nz_morning(1, hour=11))
    [row] = _employer_rows(conn)
    assert row["status"] == "queued"

    _run(settings, fakes, nz_morning(1, hour=12))
    [row] = _employer_rows(conn)
    assert row["status"] == "sent"
    assert fakes["whatsapp"].attempts == 2


def test_a_could_not_confirm_row_blocks_a_second_job_at_the_same_employer(
    client, conn, settings, fakes
):
    _upload(client)
    company = "Example Freight Tech Uc2"
    _shortlisted(conn, "uc2", NO_EMAIL_ADVERT + " " + INVITE, company=company)
    _shortlisted(conn, "uc3", NO_EMAIL_ADVERT + " " + INVITE, company=company,
                 title="Analytics Engineer")
    _switch_on(client)
    _approve_and_tailor(settings, fakes)
    fakes["whatsapp"] = FakeEmployerWhatsApp(httpx.ReadTimeout("no answer in time"))

    _run(settings, fakes, nz_morning(1, hour=11))
    _run(settings, fakes, nz_morning(2, hour=11))

    assert [(row["status"], row["error"]) for row in _employer_rows(conn)] == [
        ("failed", UNCONFIRMED)]
    assert fakes["whatsapp"].attempts == 1
    assert fakes["whatsapp"].employer == []


def test_an_employer_whatsapp_sent_with_the_cv_moves_the_application_to_sent(
    client, conn, settings, fakes
):
    _upload(client)
    app_id = _shortlisted(conn, "mv1", NO_EMAIL_ADVERT + " " + INVITE)
    _switch_on(client)
    _approve_and_tailor(settings, fakes)

    _run(settings, fakes, nz_morning(1, hour=11))

    app = conn.execute("select status, applied_at, apply_method, next_follow_up from applications "
                       "where id = %s", (app_id,)).fetchone()
    [row] = _employer_rows(conn)
    assert app["status"] == "sent"
    assert app["applied_at"] == row["sent_at"]
    assert app["apply_method"] is None and app["next_follow_up"] is None
    assert client.get("/outbox").json()["to_send"] == []


def _apply_yourself_updates(conn) -> list[str]:
    return [row["text"] for row in conn.execute(
        "select text from notifications where kind = 'auto_apply_yourself'").fetchall()]


def test_an_invited_advert_whose_employer_is_blocked_gets_the_apply_yourself_update(
    client, conn, settings, fakes
):
    _upload(client)
    app_id = _shortlisted(conn, "bl1", NO_EMAIL_ADVERT + " " + INVITE)
    outreach_repo.block(conn, UUID(PROFILE_ID), _company_of(conn, app_id), "bounced")
    conn.commit()
    _switch_on(client)
    _approve_and_tailor(settings, fakes)

    _run(settings, fakes, nz_morning(1, hour=11))
    _run(settings, fakes, nz_morning(2, hour=11))

    assert _employer_rows(conn) == []
    assert fakes["whatsapp"].employer == []
    assert len(_apply_yourself_updates(conn)) == 1


def test_the_apply_yourself_update_is_kept_when_the_employer_whatsapp_is_queued_then_stopped(
    client, conn, settings, fakes
):
    app_id = _busy_then_queued(client, conn, settings, fakes, "ay1")
    outreach_repo.block(conn, UUID(PROFILE_ID), _company_of(conn, app_id), "bounced")
    conn.commit()

    _run(settings, fakes, nz_morning(1, hour=12))  # the WhatsApp is cancelled in this pass
    assert _apply_yourself_updates(conn) == []

    _run(settings, fakes, nz_morning(1, hour=13))  # no open WhatsApp is left: the update goes

    [row] = _employer_rows(conn)
    assert row["status"] == "cancelled"
    assert len(_apply_yourself_updates(conn)) == 1


def test_a_whatsapp_only_application_is_out_of_the_to_send_list_and_gets_no_email_follow_up(
    client, conn, settings, fakes, caplog
):
    _upload(client)
    _shortlisted(conn, "fu1", NO_EMAIL_ADVERT + " " + INVITE)
    _switch_on(client)
    _approve_and_tailor(settings, fakes)
    _run(settings, fakes, nz_morning(1, hour=11))
    assert client.get("/outbox").json()["to_send"] == []

    for days in (8, 16):
        _run(settings, fakes, nz_morning(days))

    assert "The outbox stopped" not in caplog.text
    assert conn.execute("select count(*) as n from outbox where kind = 'follow_up'"
                        ).fetchone()["n"] == 0


def test_an_invited_advert_with_an_email_still_sends_the_email_and_records_it(
    client, conn, settings, fakes
):
    _upload(client)
    app_id = _shortlisted(conn, "em1", ADVERT + " " + INVITE)
    _switch_on(client)
    _approve_and_tailor(settings, fakes)

    _run(settings, fakes, nz_morning(1, hour=11))

    app = conn.execute("select status, apply_method from applications where id = %s",
                       (app_id,)).fetchone()
    assert (app["status"], app["apply_method"]) == ("sent", "email")
    assert len(fakes["sender"].sent) == 1
    assert [row["status"] for row in _employer_rows(conn)] == ["sent"]


def test_the_to_send_card_shows_the_queued_employer_whatsapp(client, conn, settings, fakes):
    _busy_then_queued(client, conn, settings, fakes, "tq1")

    [item] = client.get("/outbox").json()["to_send"]

    assert item["employer_whatsapp"]["status"] == "queued"
    assert item["employer_whatsapp"]["to"] == NUMBER
    assert item["employer_whatsapp"]["invited_in"] == "the advert"


def test_the_to_send_card_shows_the_failed_employer_whatsapp_with_its_reason(
    client, conn, settings, fakes
):
    _upload(client)
    _shortlisted(conn, "tf1", NO_EMAIL_ADVERT + " " + INVITE)
    _switch_on(client)
    _approve_and_tailor(settings, fakes)
    fakes["whatsapp"] = FakeEmployerWhatsApp((400, "Bad number."))

    _run(settings, fakes, nz_morning(1, hour=11))

    [item] = client.get("/outbox").json()["to_send"]
    assert (item["employer_whatsapp"]["status"], item["employer_whatsapp"]["error"]) == (
        "failed", "Bad number.")


def test_the_to_send_card_shows_the_cancelled_employer_whatsapp_with_its_reason(
    client, conn, settings, fakes
):
    app_id = _busy_then_queued(client, conn, settings, fakes, "tc1")
    outreach_repo.block(conn, UUID(PROFILE_ID), _company_of(conn, app_id), "bounced")
    conn.commit()
    _run(settings, fakes, nz_morning(1, hour=12))

    [item] = client.get("/outbox").json()["to_send"]
    assert (item["employer_whatsapp"]["status"], item["employer_whatsapp"]["error"]) == (
        "cancelled", "Cancelled: the employer is blocked.")


def test_the_activity_failed_tile_counts_a_failed_employer_whatsapp(client, conn, settings, fakes):
    _upload(client)
    _shortlisted(conn, "af1", NO_EMAIL_ADVERT + " " + INVITE)
    _switch_on(client)
    _approve_and_tailor(settings, fakes)
    fakes["whatsapp"] = FakeEmployerWhatsApp((400, "Bad number."))
    _run(settings, fakes, nz_morning(1, hour=11))

    summary = client.get("/activity", params={"range": "all"}).json()["summary"]

    assert summary["whatsapp_failed"] == 1


def test_only_queued_sent_and_could_not_confirm_rows_count_toward_the_daily_cap(
    client, conn, settings, fakes
):
    _upload(client)
    app_ids = [_shortlisted(conn, f"cap{n}", NO_EMAIL_ADVERT + " " + INVITE,
                            company=f"Example Freight Tech Cap{n}") for n in range(4)]
    _switch_on(client)
    _approve_and_tailor(settings, fakes)
    start = nz_day_start(nz_morning(1))
    end = nz_day_start(nz_morning(1) + timedelta(days=1))
    rows = [
        ("queued", "queued", None, None),
        ("sent", "sent", None, start + timedelta(hours=2)),
        ("failed", "failed", "Bad number.", start + timedelta(hours=3)),
        ("cancelled", "cancelled", "Cancelled: Auto mode is off.", start + timedelta(hours=4)),
    ]
    for app_id, (_, status, error, when) in zip(app_ids, rows, strict=True):
        conn.execute(
            "insert into outbox (application_id, channel, kind, to_address, subject, body, "
            "status, error, scheduled_at, sent_at) values (%s, 'whatsapp', 'application', %s, "
            "'WhatsApp to employer', 'x', %s, %s, %s, %s)",
            (app_id, NUMBER, status, error, start + timedelta(hours=1), when
             if status == "sent" else None),
        )
    conn.commit()

    assert outbox_repo.employer_whatsapp_on_day(conn, PROFILE_ID, start, end) == 2

    conn.execute(
        "update outbox set status = 'failed', error = %s "
        "where status = 'failed' and error = 'Bad number.'",
        (outbox_repo.UNCONFIRMED_SEND,),
    )
    conn.commit()
    assert outbox_repo.employer_whatsapp_on_day(conn, PROFILE_ID, start, end) == 3
