from __future__ import annotations

import csv
import io
from datetime import date, datetime, timedelta, timezone
from urllib.parse import parse_qs, urlparse

import pytest


def _create_course(client, code: str = "TST200", *, demo: bool = False):
    response = client.post(
        "/api/courses",
        json={
            "code": code,
            "title": f"Course {code}",
            "department": "Test Department",
            "notes": "Created by the automated test suite.",
            "is_demo": demo,
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


def _create_offering(
    client,
    course_id: int,
    *,
    agp=None,
    grades=None,
    demo=False,
    students_graded=20,
    semester="Odd",
):
    payload = {
        "course_id": course_id,
        "academic_year": "2025-26",
        "semester": semester,
        "enrollment": 40,
        "students_graded": students_graded,
        "agp": agp,
        "source": "Automated test",
        "verification_status": "unverified",
        "grades": grades or [],
        "is_demo": demo,
    }
    return client.post("/api/courses/offerings", json=payload)


def test_health_and_settings(client):
    health = client.get("/api/health")
    assert health.status_code == 200
    body = health.json()
    assert body["status"] == "ok"
    assert body["local_only"] is True

    settings = client.get("/api/settings").json()
    assert {item["label"] for item in settings["grade_scale"]} >= {"A", "B", "F"}
    assert settings["classification_thresholds"]["min_students"] >= 1
    assert "editable template" in settings["grade_scale_disclaimer"].lower()

    rules = client.get("/api/settings/classification-rules")
    assert rules.status_code == 200
    assert rules.json()["ordered_rules"][0]["code"] == "insufficient_data"


def test_public_accounts_are_verified_and_personal_data_isolated(public_client, monkeypatch):
    from urllib.parse import urlparse, parse_qs
    from backend.app.routers import accounts

    sent: list[str] = []
    monkeypatch.setattr(accounts, "_send_mail", lambda recipient, subject, body: sent.append(body))

    def register(email: str, name: str) -> None:
        response = public_client.post(
            "/api/account/register",
            json={"email": email, "name": name, "password": "a-very-long-test-password"},
        )
        assert response.status_code == 201
        link = sent[-1].splitlines()[2]
        token = parse_qs(urlparse(link).query)["token"][0]
        assert public_client.post(
            "/api/account/login",
            json={"email": email, "password": "a-very-long-test-password"},
        ).status_code == 403
        assert public_client.post("/api/account/verify", json={"token": token}).status_code == 200

    register("alice@example.test", "Alice Example")
    login_a = public_client.post(
        "/api/account/login",
        json={"email": "alice@example.test", "password": "a-very-long-test-password"},
    )
    assert login_a.status_code == 200
    assert login_a.json()["role"] == "USER"
    csrf_a = login_a.json()["csrf_token"]
    public_client.headers["X-CSRF-Token"] = csrf_a
    note = public_client.post("/api/me/notes", json={"title": "Alice note", "content": "private"})
    assert note.status_code == 201
    note_id = note.json()["id"]

    # New browser/session: a different user sees no rows and cannot address Alice's note by ID.
    from fastapi.testclient import TestClient
    from backend.app.main import app
    second = TestClient(app)
    register("bob@example.test", "Bob Example")
    login_b = second.post(
        "/api/account/login",
        json={"email": "bob@example.test", "password": "a-very-long-test-password"},
    )
    assert login_b.status_code == 200
    second.headers["X-CSRF-Token"] = login_b.json()["csrf_token"]
    assert second.get("/api/me/notes").json() == []
    assert second.put(
        f"/api/me/notes/{note_id}",
        json={"title": "stolen", "content": "changed"},
    ).status_code == 404
    assert second.delete(f"/api/me/notes/{note_id}").status_code == 404
    assert public_client.get("/api/me/notes").json()[0]["content"] == "private"
    assert public_client.post(
        "/api/me/notes",
        json={"title": "forged", "content": "x", "user_id": login_b.json()["id"]},
    ).status_code == 201
    repeated_login = public_client.post(
        "/api/account/login",
        json={"email": "alice@example.test", "password": "a-very-long-test-password"},
    )
    assert repeated_login.status_code == 200


def test_personal_workspace_denies_cross_account_and_guest_access(
    client, public_client, monkeypatch
):
    from fastapi.testclient import TestClient
    from backend.app.main import app

    course = _create_course(client, "ISO100")
    professor = client.post(
        "/api/professors",
        json={"name": "Isolation Professor", "department": "Test Department"},
    ).json()

    alice = _verified_account_login(
        public_client, monkeypatch, "isolation-alice@example.test"
    )
    alice_id = alice["id"]
    assert public_client.put(
        "/api/me/profile",
        json={
            "name": "Alice Isolation",
            "department": "Physics",
            "program": "BSc",
            "roll_number": "A-1",
        },
    ).status_code == 200
    assert public_client.put(
        "/api/me/preferences", json={"theme": "dark"}
    ).status_code == 200
    assert public_client.post(
        f"/api/me/courses/{course['id']}"
    ).status_code == 201
    assert public_client.post(
        f"/api/me/professors/{professor['id']}"
    ).status_code == 201
    alice_note = public_client.post(
        "/api/me/notes",
        json={"title": "Alice private note", "content": "alice-only"},
    )
    assert alice_note.status_code == 201
    alice_note_id = alice_note.json()["id"]
    alice_schedule = public_client.post(
        "/api/me/schedule",
        json={
            "title": "Alice study block",
            "schedule_date": (date.today() + timedelta(days=1)).isoformat(),
            "start_time": "09:00",
            "end_time": "10:00",
        },
    )
    assert alice_schedule.status_code == 201
    alice_schedule_id = alice_schedule.json()["id"]
    assert public_client.post(
        "/api/me/activity",
        json={"kind": "course", "ref_id": course["id"]},
    ).status_code == 201

    alice_dashboard = public_client.get("/api/me")
    assert alice_dashboard.status_code == 200
    assert alice_dashboard.headers["cache-control"] == "no-store"
    alice_body = alice_dashboard.json()
    assert [item["id"] for item in alice_body["saved_courses"]] == [course["id"]]
    assert [item["id"] for item in alice_body["saved_professors"]] == [professor["id"]]
    assert [item["id"] for item in alice_body["notes"]] == [alice_note_id]
    assert [item["id"] for item in alice_body["schedule"]] == [alice_schedule_id]
    assert alice_body["theme"] == "dark"

    # A separate account session receives a completely empty personal workspace.
    second = TestClient(app)
    bob = _verified_account_login(
        second, monkeypatch, "isolation-bob@example.test"
    )
    bob_dashboard = second.get("/api/me")
    assert bob_dashboard.status_code == 200
    assert bob_dashboard.headers["cache-control"] == "no-store"
    bob_body = bob_dashboard.json()
    assert bob_body["saved_courses"] == []
    assert bob_body["saved_professors"] == []
    assert bob_body["notes"] == []
    assert bob_body["schedule"] == []
    assert bob_body["recent_activity"] == []
    assert bob_body["profile"] == {
        "department": "",
        "program": "",
        "roll_number": "",
    }
    assert bob_body["theme"] == "system"
    assert second.get("/api/me/notes").json() == []

    # Manipulated IDs cannot read, change, or delete another account's records.
    assert second.put(
        f"/api/me/notes/{alice_note_id}",
        json={"title": "stolen", "content": "changed"},
    ).status_code == 404
    assert second.delete(f"/api/me/notes/{alice_note_id}").status_code == 404
    assert second.delete(
        f"/api/me/schedule/{alice_schedule_id}"
    ).status_code == 404

    # Account-scoped save/unsave operations only remove the caller's association.
    assert second.delete(f"/api/me/courses/{course['id']}").status_code == 200
    assert second.delete(
        f"/api/me/professors/{professor['id']}"
    ).status_code == 200
    alice_after_deletes = public_client.get("/api/me").json()
    assert [item["id"] for item in alice_after_deletes["saved_courses"]] == [
        course["id"]
    ]
    assert [item["id"] for item in alice_after_deletes["saved_professors"]] == [
        professor["id"]
    ]
    assert [item["id"] for item in alice_after_deletes["schedule"]] == [
        alice_schedule_id
    ]

    # Client-supplied owner/account IDs are ignored; ownership comes from the session.
    forged = second.post(
        "/api/me/notes",
        json={
            "title": "Bob note",
            "content": "bob-only",
            "account_id": alice_id,
            "user_id": alice_id,
        },
    )
    assert forged.status_code == 201
    alice_after_forgery = public_client.get("/api/me").json()
    assert [item["id"] for item in alice_after_forgery["notes"]] == [alice_note_id]
    assert alice_after_forgery["notes"][0]["content"] == "alice-only"
    bob_notes = second.get("/api/me/notes").json()
    assert [item["title"] for item in bob_notes] == ["Bob note"]

    assert second.put(
        "/api/me/preferences", json={"theme": "light"}
    ).status_code == 200
    assert public_client.get("/api/me").json()["theme"] == "dark"

    # Account CSRF is required, and an admin token cannot substitute for it.
    del second.headers["X-CSRF-Token"]
    assert second.post(
        "/api/me/notes", json={"title": "No CSRF", "content": "blocked"}
    ).status_code == 403
    second.headers["X-CSRF-Token"] = client.headers["X-CSRF-Token"]
    assert second.post(
        "/api/me/notes", json={"title": "Admin CSRF", "content": "blocked"}
    ).status_code == 403
    second.headers["X-CSRF-Token"] = bob["csrf_token"]
    assert second.get("/api/notes").status_code == 401
    assert second.post(
        "/api/tasks", json={"title": "No shared database write"}
    ).status_code == 401

    # Unauthenticated visitors cannot reach account or owner-only workspaces.
    guest = TestClient(app)
    assert guest.get("/api/me").status_code == 401
    assert guest.get("/api/me/notes").status_code == 401
    assert guest.post(
        "/api/me/notes", json={"title": "Guest note", "content": "blocked"}
    ).status_code == 401
    assert guest.get("/api/notes").status_code == 401

    # The owner workspace remains usable by the admin session and is not cached.
    admin_notes = client.get("/api/notes")
    assert admin_notes.status_code == 200
    assert admin_notes.headers["cache-control"] == "no-store"
    assert client.get("/api/tasks").status_code == 200


def _mock_google_callback(public_client, monkeypatch, claims: dict):
    from backend.app.routers import accounts

    monkeypatch.setattr(accounts.settings, "google_client_id", "test-google-client-id")
    monkeypatch.setattr(accounts.settings, "google_client_secret", "mocked-client-secret")
    monkeypatch.setattr(
        accounts.settings,
        "google_redirect_uri",
        "https://campiq.example.test/api/account/google/callback",
    )
    monkeypatch.setattr(accounts, "_exchange_google_code", lambda code, verifier: "mocked-id-token")
    monkeypatch.setattr(accounts, "_verify_google_id_token", lambda token: claims)
    public_client.cookies.set("campiq_google_state", "expected-state", path="/api/account/google")
    public_client.cookies.set("campiq_google_nonce", "expected-nonce", path="/api/account/google")
    public_client.cookies.set(
        "campiq_google_code_verifier", "expected-verifier", path="/api/account/google"
    )
    return public_client.get(
        "/api/account/google/callback",
        params={"code": "mocked-code", "state": "expected-state"},
        follow_redirects=False,
    )


def test_google_login_creates_verified_account_without_email_verification(public_client, monkeypatch):
    from backend.app.database import SessionLocal
    from backend.app.models import Account, AccountSession, UserPreference, UserProfile

    response = _mock_google_callback(
        public_client,
        monkeypatch,
        {
            "sub": "google-sub-new",
            "email": "google-new@example.test",
            "email_verified": True,
            "nonce": "expected-nonce",
            "name": "Google User",
        },
    )
    assert response.status_code == 303
    assert response.headers["location"].endswith("/account?google=success")
    assert "campiq_session=" in response.headers.get("set-cookie", "")
    db = SessionLocal()
    try:
        account = db.query(Account).filter_by(email="google-new@example.test").one()
        assert account.is_verified is True
        assert account.role == "USER"
        assert db.query(UserProfile).filter_by(account_id=account.id).count() == 1
        assert db.query(UserPreference).filter_by(account_id=account.id).count() == 1
        assert db.query(AccountSession).filter_by(account_id=account.id).count() == 1
    finally:
        db.close()


def test_google_login_rejects_unverified_google_email_without_creating_account(public_client, monkeypatch):
    from backend.app.database import SessionLocal
    from backend.app.models import Account

    response = _mock_google_callback(
        public_client,
        monkeypatch,
        {
            "sub": "google-sub-unverified",
            "email": "google-unverified@example.test",
            "email_verified": False,
            "nonce": "expected-nonce",
            "name": "Unverified Google",
        },
    )
    assert response.status_code == 303
    assert response.headers["location"].endswith("/account?google=error")
    db = SessionLocal()
    try:
        assert db.query(Account).filter_by(email="google-unverified@example.test").count() == 0
    finally:
        db.close()


def test_google_login_safely_links_existing_account_without_replacing_password(public_client, monkeypatch):
    from backend.app.database import SessionLocal
    from backend.app.models import Account

    sent = _register_unverified_account(
        public_client, monkeypatch, "google-link@example.test"
    )
    verify_token = _token_from_mail(sent[0])
    assert public_client.post(
        "/api/account/verify", json={"token": verify_token}
    ).status_code == 200
    db = SessionLocal()
    try:
        original = db.query(Account).filter_by(email="google-link@example.test").one()
        original_id, original_hash = original.id, original.password_hash
    finally:
        db.close()

    response = _mock_google_callback(
        public_client,
        monkeypatch,
        {
            "sub": "google-sub-linked",
            "email": "GOOGLE-LINK@example.test",
            "email_verified": True,
            "nonce": "expected-nonce",
            "name": "Different Google Display Name",
        },
    )
    assert response.status_code == 303
    db = SessionLocal()
    try:
        linked = db.query(Account).filter_by(email="google-link@example.test").one()
        assert linked.id == original_id
        assert linked.password_hash == original_hash
        assert linked.is_verified is True
    finally:
        db.close()


def test_google_oauth_start_uses_state_nonce_and_pkce(public_client, monkeypatch):
    from urllib.parse import parse_qs, urlparse

    from backend.app.routers import accounts

    monkeypatch.setattr(accounts.settings, "google_client_id", "test-google-client-id")
    monkeypatch.setattr(accounts.settings, "google_client_secret", "mocked-client-secret")
    monkeypatch.setattr(
        accounts.settings,
        "google_redirect_uri",
        "https://campiq.example.test/api/account/google/callback",
    )
    response = public_client.get("/api/account/google/start", follow_redirects=False)
    assert response.status_code == 302
    params = parse_qs(urlparse(response.headers["location"]).query)
    assert params["state"][0]
    assert params["nonce"][0]
    assert params["code_challenge"][0]
    assert params["code_challenge_method"] == ["S256"]
    assert all(
        name in response.headers.get("set-cookie", "")
        for name in (
            "campiq_google_state",
            "campiq_google_nonce",
            "campiq_google_code_verifier",
        )
    )


def test_google_login_rejects_state_or_nonce_mismatch(public_client, monkeypatch):
    from backend.app.database import SessionLocal
    from backend.app.models import Account

    response = _mock_google_callback(
        public_client,
        monkeypatch,
        {
            "sub": "google-sub-bad-nonce",
            "email": "google-bad-nonce@example.test",
            "email_verified": True,
            "nonce": "wrong-nonce",
        },
    )
    assert response.headers["location"].endswith("/account?google=error")
    db = SessionLocal()
    try:
        assert db.query(Account).filter_by(email="google-bad-nonce@example.test").count() == 0
    finally:
        db.close()

    public_client.cookies.set("campiq_google_state", "right-state", path="/api/account/google")
    response = public_client.get(
        "/api/account/google/callback",
        params={"code": "mocked-code", "state": "wrong-state"},
        follow_redirects=False,
    )
    assert response.headers["location"].endswith("/account?google=error")


def test_google_id_token_verification_uses_configured_audience(monkeypatch):
    from google.oauth2 import id_token

    from backend.app.routers import accounts

    monkeypatch.setattr(accounts.settings, "google_client_id", "expected-client-id")
    observed = {}

    def verify(token, request, audience):
        observed.update(token=token, request=request, audience=audience)
        return {"sub": "verified-subject"}

    monkeypatch.setattr(id_token, "verify_oauth2_token", verify)
    claims = accounts._verify_google_id_token("signed-id-token")
    assert claims["sub"] == "verified-subject"
    assert observed["token"] == "signed-id-token"
    assert observed["audience"] == "expected-client-id"
    assert observed["request"] is not None


def test_expired_verification_token_does_not_unverify_verified_account(public_client, monkeypatch):
    from backend.app.database import SessionLocal
    from backend.app.models import Account, AccountToken
    from backend.app.routers import accounts

    sent = _register_unverified_account(
        public_client, monkeypatch, "verified-expired-token@example.test"
    )
    assert public_client.post(
        "/api/account/verify", json={"token": _token_from_mail(sent[0])}
    ).status_code == 200
    expired_raw = "expired-verification-token-for-tested-account"
    db = SessionLocal()
    try:
        account = db.query(Account).filter_by(
            email="verified-expired-token@example.test"
        ).one()
        db.add(
            AccountToken(
                account_id=account.id,
                token_hash=accounts._digest(expired_raw),
                purpose="verify",
                expires_at=datetime.now(timezone.utc).replace(tzinfo=None)
                - timedelta(minutes=1),
            )
        )
        db.commit()
    finally:
        db.close()

    assert public_client.post(
        "/api/account/verify", json={"token": expired_raw}
    ).status_code == 400
    login = public_client.post(
        "/api/account/login",
        json={
            "email": "verified-expired-token@example.test",
            "password": "a-very-long-test-password",
        },
    )
    assert login.status_code == 200
    db = SessionLocal()
    try:
        account = db.query(Account).filter_by(
            email="verified-expired-token@example.test"
        ).one()
        assert account.is_verified is True
    finally:
        db.close()


def test_password_reset_preserves_verified_status(public_client, monkeypatch):
    from backend.app.database import SessionLocal
    from backend.app.models import Account

    sent = _register_unverified_account(
        public_client, monkeypatch, "password-reset-verified@example.test"
    )
    assert public_client.post(
        "/api/account/verify", json={"token": _token_from_mail(sent[0])}
    ).status_code == 200
    reset_request = public_client.post(
        "/api/account/password-reset/request",
        json={"email": "password-reset-verified@example.test"},
    )
    assert reset_request.status_code == 200
    assert len(sent) == 2
    reset = public_client.post(
        "/api/account/password-reset/confirm",
        json={
            "token": _token_from_mail(sent[1]),
            "password": "another-valid-test-password",
        },
    )
    assert reset.status_code == 200
    login = public_client.post(
        "/api/account/login",
        json={
            "email": "password-reset-verified@example.test",
            "password": "another-valid-test-password",
        },
    )
    assert login.status_code == 200
    db = SessionLocal()
    try:
        account = db.query(Account).filter_by(
            email="password-reset-verified@example.test"
        ).one()
        assert account.is_verified is True
    finally:
        db.close()


def _register_unverified_account(public_client, monkeypatch, email: str) -> list[str]:
    from backend.app.routers import accounts

    sent: list[str] = []
    monkeypatch.setattr(accounts, "_send_mail", lambda recipient, subject, body: sent.append(body))
    response = public_client.post(
        "/api/account/register",
        json={"email": email, "name": "Verification Test", "password": "a-very-long-test-password"},
    )
    assert response.status_code == 201
    return sent


def _token_from_mail(body: str) -> str:
    link = body.splitlines()[2]
    return parse_qs(urlparse(link).query)["token"][0]


def _verified_account_login(client, monkeypatch, email: str) -> dict:
    sent = _register_unverified_account(client, monkeypatch, email)
    assert client.post(
        "/api/account/verify", json={"token": _token_from_mail(sent[0])}
    ).status_code == 200
    login = client.post(
        "/api/account/login",
        json={"email": email, "password": "a-very-long-test-password"},
    )
    assert login.status_code == 200
    client.headers["X-CSRF-Token"] = login.json()["csrf_token"]
    return login.json()


def test_resend_verification_reissues_secure_24_hour_token(public_client, monkeypatch):
    from backend.app.database import SessionLocal
    from backend.app.models import Account, AccountToken

    sent = _register_unverified_account(
        public_client, monkeypatch, "resend-success@example.test"
    )
    old_token = _token_from_mail(sent[0])
    response = public_client.post(
        "/api/accounts/resend-verification",
        json={"email": "RESEND-SUCCESS@example.test"},
    )

    assert response.status_code == 200
    assert response.json()["message"] == (
        "If an unverified account exists for that address, "
        "verification instructions will be sent."
    )
    assert len(sent) == 2
    new_token = _token_from_mail(sent[1])
    assert new_token != old_token
    assert public_client.post("/api/account/verify", json={"token": old_token}).status_code == 400

    db = SessionLocal()
    try:
        account = db.query(Account).filter_by(email="resend-success@example.test").one()
        token_row = db.query(AccountToken).filter_by(account_id=account.id, purpose="verify").one()
        remaining = token_row.expires_at - datetime.now(timezone.utc).replace(tzinfo=None)
        assert timedelta(hours=23, minutes=50) < remaining <= timedelta(hours=24)
        assert not account.is_verified
    finally:
        db.close()
    assert public_client.post("/api/account/verify", json={"token": new_token}).status_code == 200


def test_resend_verification_is_generic_for_unknown_and_verified_accounts(public_client, monkeypatch):
    sent = _register_unverified_account(
        public_client, monkeypatch, "resend-verified@example.test"
    )
    verification_token = _token_from_mail(sent[0])
    assert public_client.post(
        "/api/account/verify", json={"token": verification_token}
    ).status_code == 200

    unknown = public_client.post(
        "/api/accounts/resend-verification",
        json={"email": "not-registered@example.test"},
    )
    verified = public_client.post(
        "/api/accounts/resend-verification",
        json={"email": "resend-verified@example.test"},
    )
    assert unknown.status_code == verified.status_code == 200
    assert unknown.json() == verified.json()
    assert len(sent) == 1


def test_resend_verification_replaces_expired_token(public_client, monkeypatch):
    from backend.app.database import SessionLocal
    from backend.app.models import Account, AccountToken

    sent = _register_unverified_account(
        public_client, monkeypatch, "resend-expired@example.test"
    )
    expired_token = _token_from_mail(sent[0])
    db = SessionLocal()
    try:
        account = db.query(Account).filter_by(email="resend-expired@example.test").one()
        token_row = db.query(AccountToken).filter_by(
            account_id=account.id, purpose="verify"
        ).one()
        token_row.expires_at = datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(minutes=1)
        db.commit()
    finally:
        db.close()

    assert public_client.post(
        "/api/account/verify", json={"token": expired_token}
    ).status_code == 400
    response = public_client.post(
        "/api/accounts/resend-verification",
        json={"email": "resend-expired@example.test"},
    )
    assert response.status_code == 200
    assert len(sent) == 2
    replacement = _token_from_mail(sent[1])
    assert replacement != expired_token
    assert public_client.post(
        "/api/account/verify", json={"token": replacement}
    ).status_code == 200


def test_resend_verification_rate_limited_without_account_disclosure(public_client, monkeypatch):
    sent = _register_unverified_account(
        public_client, monkeypatch, "resend-rate-limit@example.test"
    )
    responses = [
        public_client.post(
            "/api/accounts/resend-verification",
            json={"email": "resend-rate-limit@example.test"},
        )
        for _ in range(3)
    ]
    assert all(response.status_code == 200 for response in responses)
    assert all(response.json() == responses[0].json() for response in responses)
    limited = public_client.post(
        "/api/accounts/resend-verification",
        json={"email": "resend-rate-limit@example.test"},
    )
    assert limited.status_code == 429
    assert limited.json()["detail"] == "Please wait before requesting another verification email."
    # The registration mail plus the three permitted resends were all mocked.
    assert len(sent) == 4


def test_gmail_smtp_uses_tls_and_never_logs_credentials(monkeypatch):
    import smtplib

    from fastapi import HTTPException
    from backend.app.routers import accounts

    class FakeSMTP:
        def __init__(self, *args, **kwargs):
            self.args = args
            self.kwargs = kwargs
            self.calls = []
            self.message = None

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

        def ehlo(self):
            self.calls.append(("ehlo",))

        def starttls(self, **kwargs):
            self.calls.append(("starttls", kwargs))

        def login(self, username, password):
            self.calls.append(("login", username, password))

        def send_message(self, message):
            self.message = message

    transport = FakeSMTP()
    monkeypatch.setattr(accounts.settings, "smtp_host", "smtp.gmail.com")
    monkeypatch.setattr(accounts.settings, "smtp_port", 587)
    monkeypatch.setattr(accounts.settings, "smtp_username", "campiq@example.com")
    monkeypatch.setattr(accounts.settings, "smtp_password", "do-not-log-this-secret")
    monkeypatch.setattr(accounts.settings, "smtp_from", "CampusIQ <campiq@example.com>")
    monkeypatch.setattr(smtplib, "SMTP", lambda *args, **kwargs: transport)

    accounts._send_mail("student@example.com", "Verify account", "Use verification link")

    assert transport.calls[0] == ("ehlo",)
    assert transport.calls[1][0] == "starttls"
    assert transport.calls[2] == ("ehlo",)
    assert transport.calls[3] == ("login", "campiq@example.com", "do-not-log-this-secret")
    assert transport.message["To"] == "student@example.com"
    assert transport.message["From"] == "CampusIQ <campiq@example.com>"

    missing = "do-not-log-this-secret"
    monkeypatch.setattr(accounts.settings, "smtp_username", None)
    with pytest.raises(HTTPException) as error:
        accounts._send_mail("student@example.com", "Verify account", "body")
    assert error.value.status_code == 503
    assert "CAMPIQ_SMTP_USERNAME" in error.value.detail
    assert missing not in error.value.detail


def test_gmail_smtp_port_465_uses_implicit_tls(monkeypatch):
    import smtplib

    from backend.app.routers import accounts

    class FakeSMTPSSL:
        def __init__(self, *args, **kwargs):
            self.kwargs = kwargs
            self.calls = []

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

        def ehlo(self):
            self.calls.append("ehlo")

        def login(self, *_args):
            self.calls.append("login")

        def send_message(self, _message):
            self.calls.append("send")

    transport = FakeSMTPSSL()
    monkeypatch.setattr(accounts.settings, "smtp_host", "smtp.gmail.com")
    monkeypatch.setattr(accounts.settings, "smtp_port", 465)
    monkeypatch.setattr(accounts.settings, "smtp_username", "campiq@example.com")
    monkeypatch.setattr(accounts.settings, "smtp_password", "app-password")
    monkeypatch.setattr(accounts.settings, "smtp_from", "campiq@example.com")
    def make_ssl(*_args, **kwargs):
        transport.kwargs = kwargs
        return transport

    monkeypatch.setattr(smtplib, "SMTP_SSL", make_ssl)

    accounts._send_mail("student@example.com", "Verify account", "body")
    assert transport.calls == ["ehlo", "login", "send"]
    assert transport.kwargs["context"].check_hostname is True


def test_public_read_only_and_admin_session_security(client, public_client):
    from datetime import datetime, timedelta, timezone

    from backend.app.database import SessionLocal
    from backend.app.models import AdminSession
    from backend.app.security import SESSION_COOKIE

    public = public_client.get("/api/courses")
    assert public.status_code == 200
    assert public_client.get("/api/professors").status_code == 200
    assert public_client.get("/api/auth/session").json()["authenticated"] is False
    assert public_client.post(
        "/api/auth/login", json={"username": "someone", "password": "wrong"}
    ).status_code == 401
    assert public_client.get("/api/notes").status_code == 401
    assert public_client.get("/api/tasks").status_code == 401
    assert public_client.get("/api/planned-courses").status_code == 401
    assert public_client.get("/api/timetable").status_code == 401
    assert public_client.get("/api/academic/calculations").status_code == 401
    assert public_client.get("/api/search/recent").status_code == 401
    public_tools = public_client.get("/api/search", params={"q": "pdf"}).json()["tools"]
    assert any(tool["id"] == "pdf-merge" for tool in public_tools)
    assert not any(tool["id"] == "backups" for tool in public_tools)
    public_settings = public_client.get("/api/settings").json()
    assert public_settings["profile"]["name"] == ""
    assert "last_backup_at" not in public_settings
    assert public_settings["demo"]["counts"] == {
        "courses": 0,
        "professors": 0,
        "offerings": 0,
    }
    public_dashboard = public_client.get("/api/dashboard").json()
    assert public_dashboard["recent"]["imports"] == []
    assert public_dashboard["data_health"]["database_size_bytes"] == 0
    assert public_client.get("/api/dashboard?mode=demo").status_code == 401
    assert public_client.get("/api/data/demo/status").status_code == 401
    assert client.get("/api/dashboard?mode=demo").status_code == 200

    public_course = client.post(
        "/api/courses",
        json={
            "code": "SEC899",
            "title": "Publicly visible record",
            "notes": "Confidential owner note",
        },
    )
    assert public_course.status_code == 201
    course_id = public_course.json()["id"]
    feedback = client.post(
        "/api/feedback",
        json={
            "course_code": "SEC899",
            "title": "Private feedback",
            "personal_notes": "Do not show to visitors.",
        },
    )
    assert feedback.status_code == 201
    public_detail = public_client.get(f"/api/courses/{course_id}").json()
    assert public_detail["notes"] is None
    assert public_detail["feedback"] == []
    assert public_client.get("/api/feedback").status_code == 401
    assert public_client.post(
        "/api/courses",
        json={"code": "BLOCKED1", "title": "Should not be created"},
    ).status_code == 401
    public_calculation = public_client.post(
        "/api/academic/calculate",
        json={
            "kind": "spi",
            "entries": [{"name": "X", "credits": 1, "grade": "A"}],
            "save": False,
        },
    )
    assert public_calculation.status_code == 200
    assert public_client.delete(f"/api/courses/{course_id}").status_code == 401
    assert public_client.post(
        "/api/imports/upload",
        files={"file": ("blocked.csv", b"code,title\nX,No", "text/csv")},
    ).status_code == 401
    assert public_client.post(
        "/api/files/image/process",
        data={"action": "compress"},
        files={"file": ("x.png", b"not an image", "image/png")},
    ).status_code == 400
    assert public_client.post(
        "/api/tasks",
        json={"title": "No shared database write"},
    ).status_code == 401
    assert public_client.post(
        "/api/planned-courses",
        json={"term": "2026-27 · Odd", "course_code": "SEC999"},
    ).status_code == 401
    assert public_client.post(
        "/api/academic/calculate",
        json={
            "kind": "spi",
            "entries": [{"name": "X", "credits": 1, "grade": "A"}],
            "save": True,
        },
    ).status_code == 401

    created = client.post(
        "/api/courses",
        json={"code": "SEC900", "title": "Admin controlled record"},
    )
    assert created.status_code == 201, created.text
    course_id = created.json()["id"]
    updated = client.put(f"/api/courses/{course_id}", json={"title": "Updated by admin"})
    assert updated.status_code == 200
    assert updated.json()["title"] == "Updated by admin"
    assert client.delete(f"/api/courses/{course_id}").status_code == 200

    logout = client.post("/api/auth/logout")
    assert logout.status_code == 200
    assert client.post(
        "/api/courses",
        json={"code": "SEC901", "title": "Must remain blocked"},
    ).status_code == 401
    login = client.post(
        "/api/auth/login",
        json={"username": "test-owner", "password": "test-password-not-for-production"},
    )
    assert login.status_code == 200
    set_cookie = login.headers["set-cookie"].lower()
    assert "httponly" in set_cookie and "samesite=lax" in set_cookie
    client.headers.update({"X-CSRF-Token": login.json()["csrf_token"]})

    session_token = client.cookies.get(SESSION_COOKIE)
    assert session_token
    with SessionLocal() as db:
        admin_session = db.query(AdminSession).one()
        admin_session.expires_at = datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(seconds=1)
        db.commit()
    assert client.post(
        "/api/courses",
        json={"code": "SEC902", "title": "Expired session"},
    ).status_code == 401

    login = client.post(
        "/api/auth/login",
        json={"username": "test-owner", "password": "test-password-not-for-production"},
    )
    assert login.status_code == 200
    client.headers.update({"X-CSRF-Token": login.json()["csrf_token"]})


def test_admin_write_requires_valid_csrf_token(client):
    response = client.post(
        "/api/courses",
        headers={"X-CSRF-Token": "wrong-token"},
        json={"code": "SEC903", "title": "CSRF protected"},
    )
    assert response.status_code == 403
    wrong_origin = client.post(
        "/api/courses",
        headers={"Origin": "https://attacker.invalid"},
        json={"code": "SEC904", "title": "Origin protected"},
    )
    assert wrong_origin.status_code == 403


def test_course_offering_analytics_and_search(client):
    course = _create_course(client, "TST200")
    assert course["code"] == "TST200"

    offering_response = _create_offering(
        client,
        course["id"],
        grades=[
            {"label": "A", "count": 10},
            {"label": "B", "count": 10},
        ],
    )
    assert offering_response.status_code == 201, offering_response.text
    offering = offering_response.json()
    assert offering["students_graded"] == 20
    # A = 10, B = 8 -> (10*10 + 10*8) / 20 = 9.0
    assert offering["computed_agp"] == pytest.approx(9.0)

    detail = client.get(f"/api/courses/{course['id']}")
    assert detail.status_code == 200
    payload = detail.json()
    assert payload["offerings"][0]["computed_agp"] == pytest.approx(9.0)
    assert payload["analytics"]["offerings_count"] == 1
    assert payload["analytics"]["latest_agp"] == pytest.approx(9.0)

    search = client.get("/api/search", params={"q": "TST200", "mode": "real"})
    assert search.status_code == 200
    assert any(item["code"] == "TST200" for item in search.json()["courses"])

    advanced = _create_offering(
        client,
        course["id"],
        grades=[{"label": "A", "count": 5}],
        semester="Even",
        students_graded=5,
    )
    assert advanced.status_code == 201, advanced.text
    detail = client.get(f"/api/courses/{course['id']}").json()
    assert detail["analytics"]["offerings_count"] == 2
    assert len(detail["offerings"]) == 2

    # A duplicate (course, year, semester) offering is refused rather than
    # silently overwriting the existing record.
    duplicate = _create_offering(client, course["id"], grades=[{"label": "A", "count": 20}])
    assert duplicate.status_code == 409


def test_offering_validation_rejects_inconsistent_counts(client):
    course = _create_course(client, "TST201")
    response = client.post(
        "/api/courses/offerings",
        json={
            "course_id": course["id"],
            "academic_year": "2025-26",
            "semester": "Odd",
            "enrollment": 10,
            "students_graded": 20,
            "grades": [{"label": "A", "count": 20}],
        },
    )
    assert response.status_code in {400, 422}

    # Duplicate grade labels are also rejected.
    response = client.post(
        "/api/courses/offerings",
        json={
            "course_id": course["id"],
            "academic_year": "2025-26",
            "semester": "Even",
            "students_graded": 2,
            "grades": [{"label": "A", "count": 1}, {"label": "A", "count": 1}],
        },
    )
    assert response.status_code in {400, 422}


def test_offering_patch_cannot_desynchronize_grade_counts(client):
    course = _create_course(client, "TST205")
    offering = _create_offering(
        client,
        course["id"],
        grades=[{"label": "A", "count": 10}, {"label": "B", "count": 10}],
    ).json()
    response = client.put(
        f"/api/courses/offerings/{offering['id']}",
        json={"students_graded": 10},
    )
    assert response.status_code == 400
    unchanged = client.get(f"/api/courses/offerings/{offering['id']}").json()
    assert unchanged["students_graded"] == 20


def test_course_and_professor_updates_reject_blank_values(client):
    course = _create_course(client, "TST206")
    professor = client.post("/api/professors", json={"name": "Professor Valid"}).json()
    assert client.put(f"/api/courses/{course['id']}", json={"title": "   "}).status_code == 422
    assert client.put(f"/api/courses/{course['id']}", json={"code": "   "}).status_code == 422
    assert client.put(
        f"/api/professors/{professor['id']}", json={"name": "   "}
    ).status_code == 422


def test_professor_crud_and_compare(client):
    first = client.post("/api/professors", json={"name": "Test Professor One", "department": "Test"})
    second = client.post("/api/professors", json={"name": "Test Professor Two", "department": "Test"})
    assert first.status_code == 201 and second.status_code == 201
    one, two = first.json(), second.json()

    course = _create_course(client, "TST202")
    offering = _create_offering(client, course["id"])
    assert offering.status_code == 201
    offering_id = offering.json()["id"]
    patched = client.put(
        f"/api/courses/offerings/{offering_id}",
        json={"instructor_ids": [one["id"], two["id"]]},
    )
    assert patched.status_code == 200

    compare = client.get("/api/professors/compare", params={"ids": f"{one['id']},{two['id']}"})
    assert compare.status_code == 200
    payload = compare.json()
    assert len(payload["professors"]) == 2
    assert payload["methodology_note"]
    updated = client.put(f"/api/professors/{one['id']}", json={"department": "Updated"})
    assert updated.status_code == 200
    assert client.delete(f"/api/professors/{two['id']}").status_code == 200

    # Too few IDs must be rejected rather than returning a misleading comparison.
    assert client.get("/api/professors/compare", params={"ids": str(one["id"])}).status_code in {400, 422}


def test_productivity_crud(client):
    note = client.post(
        "/api/notes",
        json={"title": "Test note", "content": "Body", "tags": "test", "pinned": True},
    )
    assert note.status_code == 201
    note_id = note.json()["id"]
    assert client.put(f"/api/notes/{note_id}", json={"pinned": False}).status_code == 200
    assert client.delete(f"/api/notes/{note_id}").status_code == 200

    task = client.post(
        "/api/tasks",
        json={
            "title": "Test assignment",
            "category": "assignment",
            "priority": "high",
            "due_date": date(2026, 12, 20).isoformat(),
        },
    )
    assert task.status_code == 201
    task_body = task.json()
    assert task_body["days_left"] is not None
    task_id = task_body["id"]
    done = client.put(f"/api/tasks/{task_id}", json={"done": True}).json()
    assert done["done"] is True and done["completed_at"] is not None
    reopened = client.put(f"/api/tasks/{task_id}", json={"done": False}).json()
    assert reopened["done"] is False and reopened["completed_at"] is None
    assert client.delete(f"/api/tasks/{task_id}").status_code == 200

    block = client.post(
        "/api/blocks",
        json={
            "title": "Study block",
            "block_date": date(2026, 12, 6).isoformat(),
            "start_time": "09:00",
            "end_time": "10:00",
            "category": "study",
        },
    )
    assert block.status_code == 201
    block_id = block.json()["id"]
    listed = client.get("/api/blocks", params={"start": "2026-12-06", "end": "2026-12-06"})
    assert any(item["id"] == block_id for item in listed.json())
    assert client.delete(f"/api/blocks/{block_id}").status_code == 200

    session = client.post(
        "/api/study-sessions",
        json={
            "subject": "Linear algebra",
            "minutes": 45,
            "session_date": date(2026, 12, 6).isoformat(),
        },
    )
    assert session.status_code == 201
    session_id = session.json()["id"]
    study = client.get("/api/study-sessions", params={"days": 90}).json()
    assert study["summary"]["session_count"] >= 1
    assert len(study["chart"]) == 90
    assert client.delete(f"/api/study-sessions/{session_id}").status_code == 200

    pomodoro = client.post("/api/pomodoro", json={"label": "Focus", "minutes": 25})
    assert pomodoro.status_code == 201
    pomodoro_id = pomodoro.json()["id"]
    assert client.get("/api/pomodoro").json()["summary"]["today_count"] >= 1
    assert client.delete(f"/api/pomodoro/{pomodoro_id}").status_code == 200


def test_student_tools_and_cpi(client):
    planned = client.post(
        "/api/planned-courses",
        json={
            "term": "2026-27 · Odd",
            "course_code": "TST203",
            "credits": 9,
            "category": "core",
        },
    )
    assert planned.status_code == 201
    planned_id = planned.json()["id"]
    assert client.get("/api/planned-courses").json()["total_credits"] >= 9
    assert client.delete(f"/api/planned-courses/{planned_id}").status_code == 200

    timetable = client.post(
        "/api/timetable",
        json={
            "day": "Mon",
            "start_time": "09:00",
            "end_time": "10:00",
            "course_code": "TST203",
            "kind": "lecture",
        },
    )
    assert timetable.status_code == 201
    timetable_id = timetable.json()["id"]
    assert client.delete(f"/api/timetable/{timetable_id}").status_code == 200

    attendance = client.post(
        "/api/attendance",
        json={"course_code": "TST203", "held": 10, "attended": 8, "target_percentage": 80},
    )
    assert attendance.status_code == 201
    attendance_body = attendance.json()
    assert attendance_body["percentage"] == pytest.approx(80.0)
    assert attendance_body["safe_bunks"] == 0
    assert client.delete(f"/api/attendance/{attendance_body['id']}").status_code == 200

    record = client.post(
        "/api/semester-records",
        json={
            "academic_year": "2026-27",
            "semester": "Odd",
            "course_code": "TST203",
            "credits": 9,
            "grade": "A",
            "include_in_cpi": True,
        },
    )
    assert record.status_code == 201
    record_id = record.json()["id"]
    records = client.get("/api/semester-records").json()
    assert records["summary"]["cpi"] == pytest.approx(10.0)
    assert records["terms"][0]["spi"] == pytest.approx(10.0)
    assert client.delete(f"/api/semester-records/{record_id}").status_code == 200

    calculation = client.post(
        "/api/academic/calculate",
        json={
            "kind": "spi",
            "entries": [{"name": "TST203", "credits": 9, "grade": "A"}],
            "save": True,
        },
    )
    assert calculation.status_code == 200
    calculated = calculation.json()
    assert calculated["result"] == pytest.approx(10.0)
    saved_id = calculated["saved_id"]
    assert client.delete(f"/api/academic/calculations/{saved_id}").status_code == 200


def test_attendance_target_of_100_is_reported_as_unreachable(client):
    response = client.post(
        "/api/attendance",
        json={
            "course_code": "TST204",
            "held": 10,
            "attended": 9,
            "target_percentage": 100,
        },
    )
    assert response.status_code == 201, response.text
    attendance_id = response.json()["id"]
    row = next(
        item
        for item in client.get("/api/attendance").json()["items"]
        if item["id"] == attendance_id
    )
    assert row["below_target"] is True
    assert row["classes_needed"] is None
    assert client.delete(f"/api/attendance/{attendance_id}").status_code == 200


def test_demo_isolation(client):
    real_course = _create_course(client, "TSD900")
    assert real_course["is_demo"] is False
    loaded = client.post("/api/data/demo/load", params={"reset": "true"})
    assert loaded.status_code in {200, 201}
    status = client.get("/api/data/demo/status").json()
    assert status["counts"]["courses"] > 0
    assert status["is_demo_separated"] is True

    real = client.get("/api/courses", params={"mode": "real", "page_size": 100}).json()
    demo = client.get("/api/courses", params={"mode": "demo", "page_size": 100}).json()
    assert all(item["is_demo"] is False for item in real["items"])
    assert all(item["is_demo"] is True for item in demo["items"])

    cleared = client.delete("/api/data/demo")
    assert cleared.status_code == 200
    assert client.get("/api/data/demo/status").json()["counts"]["courses"] == 0

    # Demo cleanup must not leave orphaned foreign-key references.
    from sqlalchemy import text
    from backend.app.database import SessionLocal
    from backend.app.models import CourseOffering, ImportBatch

    with SessionLocal() as db:
        violations = db.execute(text("PRAGMA foreign_key_check")).all()
        assert violations == [], f"Foreign-key violations: {violations}"
        assert db.query(ImportBatch).filter(ImportBatch.is_demo.is_(True)).count() == 0
        assert db.query(CourseOffering).filter(CourseOffering.is_demo.is_(True)).count() == 0

    # Real records created earlier in the session must survive demo clearing.
    assert client.get("/api/courses", params={"mode": "real", "q": "TSD900"}).json()["total"] == 1


def test_dashboard_audit_and_exports(client):
    for mode in ("real", "demo"):
        dashboard = client.get("/api/dashboard", params={"mode": mode})
        assert dashboard.status_code == 200
        assert dashboard.json()["mode"] == mode

        audit = client.get("/api/data/audit", params={"mode": mode})
        assert audit.status_code == 200
        assert isinstance(audit.json()["issues"], list)

    export_csv = client.get("/api/data/export/courses", params={"fmt": "csv", "mode": "real"})
    assert export_csv.status_code == 200
    assert export_csv.headers["content-type"].startswith("text/csv")
    rows = list(csv.reader(io.StringIO(export_csv.text)))
    assert len(rows) >= 2

    export_xlsx = client.get("/api/data/export/courses", params={"fmt": "xlsx", "mode": "real"})
    assert export_xlsx.status_code == 200
    assert export_xlsx.content.startswith(b"PK")


def test_backup_create_list_download_delete(client):
    created = client.post("/api/backups")
    assert created.status_code in {200, 201}
    filename = created.json()["filename"]

    listed = client.get("/api/backups")
    assert listed.status_code == 200
    assert any(item["filename"] == filename for item in listed.json()["items"])

    downloaded = client.get(f"/api/backups/{filename}/download")
    assert downloaded.status_code == 200
    assert downloaded.content.startswith(b"SQLite format 3")

    # Path traversal must be rejected.
    assert client.get("/api/backups/..%2Fcampiq.db/download").status_code in {400, 404}

    deleted = client.delete(f"/api/backups/{filename}")
    assert deleted.status_code == 200
    assert not any(item["filename"] == filename for item in client.get("/api/backups").json()["items"])
