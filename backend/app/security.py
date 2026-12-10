from __future__ import annotations

import hashlib
import secrets
from datetime import datetime, timedelta, timezone
from functools import lru_cache

from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from fastapi import HTTPException, Request
from sqlalchemy import delete, select

from .config import settings
from .database import SessionLocal
from .models import Account, AccountSession, AdminSession

SESSION_COOKIE = "campiq_admin_session"
ACCOUNT_COOKIE = "campiq_session"
password_hasher = PasswordHasher()


def _digest(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def _auth_fingerprint() -> str:
    # Reuse the deliberately slow Argon2id credential hash as input so a
    # database-only leak does not expose a fast password-verification oracle.
    # The hash is process-cached; a service restart intentionally invalidates
    # existing sessions rather than persisting a separate signing secret.
    return _digest(f"{settings.admin_username}\0{_configured_password_hash()}")


def credentials_configured() -> bool:
    return bool(
        settings.admin_username
        and settings.admin_password
        and len(settings.admin_password) >= 12
    )


def verify_admin_credentials(username: str, password: str) -> bool:
    if not credentials_configured() or not secrets.compare_digest(
        username, settings.admin_username or ""
    ):
        return False
    try:
        password_hasher.verify(_configured_password_hash(), password)
    except VerifyMismatchError:
        return False
    return True


@lru_cache(maxsize=1)
def _configured_password_hash() -> str:
    return password_hasher.hash(settings.admin_password or "")


def create_admin_session() -> tuple[str, str, datetime]:
    token = secrets.token_urlsafe(48)
    csrf_token = secrets.token_urlsafe(32)
    expires_at = datetime.now(timezone.utc) + timedelta(hours=settings.session_ttl_hours)
    db = SessionLocal()
    try:
        db.add(
            AdminSession(
                token_hash=_digest(token),
                csrf_token=csrf_token,
                auth_fingerprint=_auth_fingerprint(),
                expires_at=expires_at.replace(tzinfo=None),
            )
        )
        db.commit()
    finally:
        db.close()
    return token, csrf_token, expires_at


def authenticated_session(token: str | None) -> AdminSession | None:
    if not token or not credentials_configured():
        return None
    db = SessionLocal()
    try:
        session = db.scalar(
            select(AdminSession).where(AdminSession.token_hash == _digest(token))
        )
        if session is None:
            return None
        if not secrets.compare_digest(session.auth_fingerprint, _auth_fingerprint()):
            db.delete(session)
            db.commit()
            return None
        expiry = session.expires_at
        if expiry.tzinfo is None:
            expiry = expiry.replace(tzinfo=timezone.utc)
        if expiry <= datetime.now(timezone.utc):
            db.delete(session)
            db.commit()
            return None
        # Detach the row so callers can safely use it after this short-lived session closes.
        db.expunge(session)
        return session
    finally:
        db.close()


def revoke_session(token: str | None) -> None:
    if not token:
        return
    db = SessionLocal()
    try:
        session = db.scalar(
            select(AdminSession).where(AdminSession.token_hash == _digest(token))
        )
        if session:
            db.delete(session)
            db.commit()
    finally:
        db.close()


def revoke_all_sessions() -> None:
    db = SessionLocal()
    try:
        db.execute(delete(AdminSession))
        db.commit()
    finally:
        db.close()


def require_admin_request(request: Request) -> AdminSession:
    session = authenticated_session(request.cookies.get(SESSION_COOKIE))
    if session is None:
        raise HTTPException(status_code=401, detail="Admin authentication required.")
    origin = request.headers.get("origin")
    same_origin = f"{request.url.scheme}://{request.url.netloc}"
    if origin and origin not in {*settings.allowed_origins, same_origin}:
        raise HTTPException(status_code=403, detail="Request origin is not allowed.")
    csrf_token = request.headers.get("x-csrf-token", "")
    if not secrets.compare_digest(csrf_token, session.csrf_token):
        raise HTTPException(status_code=403, detail="CSRF token is missing or invalid.")
    return session


def new_csrf_token() -> str:
    return secrets.token_urlsafe(32)


def rotate_csrf_token(session_id: int) -> str:
    token = new_csrf_token()
    db = SessionLocal()
    try:
        session = db.get(AdminSession, session_id)
        if session is None:
            raise HTTPException(status_code=401, detail="Admin session has expired.")
        session.csrf_token = token
        db.commit()
    finally:
        db.close()
    return token


def create_account_session(account_id: int) -> tuple[str, str, datetime]:
    token = secrets.token_urlsafe(48)
    csrf_token = secrets.token_urlsafe(32)
    expires_at = datetime.now(timezone.utc) + timedelta(hours=settings.account_session_ttl_hours)
    db = SessionLocal()
    try:
        db.add(AccountSession(
            account_id=account_id,
            token_hash=_digest(token),
            csrf_token=csrf_token,
            expires_at=expires_at.replace(tzinfo=None),
        ))
        db.commit()
    finally:
        db.close()
    return token, csrf_token, expires_at


def authenticated_account(token: str | None) -> tuple[Account, AccountSession] | None:
    if not token:
        return None
    db = SessionLocal()
    try:
        row = db.scalar(select(AccountSession).where(AccountSession.token_hash == _digest(token)))
        if row is None:
            return None
        expiry = row.expires_at.replace(tzinfo=timezone.utc) if row.expires_at.tzinfo is None else row.expires_at
        account = db.get(Account, row.account_id)
        if expiry <= datetime.now(timezone.utc) or account is None or not account.is_active or not account.is_verified:
            db.delete(row)
            db.commit()
            return None
        # Return detached values; callers cannot commit account changes via this identity.
        db.expunge(account)
        db.expunge(row)
        return account, row
    finally:
        db.close()


def require_account(request: Request, *, csrf: bool = False) -> tuple[Account, AccountSession]:
    authenticated = authenticated_account(request.cookies.get(ACCOUNT_COOKIE))
    if authenticated is None:
        raise HTTPException(status_code=401, detail="Sign in with a verified account to continue.")
    account, session = authenticated
    if csrf:
        origin = request.headers.get("origin")
        same_origin = f"{request.url.scheme}://{request.url.netloc}"
        if origin and origin not in {*settings.allowed_origins, same_origin}:
            raise HTTPException(status_code=403, detail="Request origin is not allowed.")
        if not secrets.compare_digest(request.headers.get("x-csrf-token", ""), session.csrf_token):
            raise HTTPException(status_code=403, detail="CSRF token is missing or invalid.")
    return account, session


def revoke_account_session(token: str | None) -> None:
    if not token:
        return
    db = SessionLocal()
    try:
        db.execute(delete(AccountSession).where(AccountSession.token_hash == _digest(token)))
        db.commit()
    finally:
        db.close()
