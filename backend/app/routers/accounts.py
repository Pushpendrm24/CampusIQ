from __future__ import annotations

import hashlib
import logging
import secrets
import smtplib
import ssl
import threading
import time
import base64
from collections import defaultdict, deque
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage
from urllib.parse import urlencode

from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.responses import RedirectResponse
import httpx
from pydantic import BaseModel, Field
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError

from ..config import settings
from ..database import SessionLocal
from ..models import Account, AccountSession, AccountToken, UserPreference, UserProfile
from ..security import ACCOUNT_COOKIE, authenticated_account, create_account_session, require_account, revoke_account_session

router = APIRouter(prefix="/api/account", tags=["accounts"])
resend_router = APIRouter(prefix="/api/accounts", tags=["accounts"])
hasher = PasswordHasher()
logger = logging.getLogger("campiq.email")
_login_attempts: dict[str, deque[float]] = defaultdict(deque)
_attempt_lock = threading.Lock()
_resend_attempts: dict[str, deque[float]] = defaultdict(deque)
_resend_limit = 3
_resend_window_seconds = 3600
GOOGLE_AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
GOOGLE_OAUTH_COOKIE_PATH = "/api/account/google"
GOOGLE_OAUTH_COOKIE_NAMES = (
    "campiq_google_state",
    "campiq_google_nonce",
    "campiq_google_code_verifier",
)


def _rate_limited(key: str, *, success: bool = False) -> bool:
    now = time.monotonic()
    with _attempt_lock:
        attempts = _login_attempts[key]
        while attempts and attempts[0] < now - 900:
            attempts.popleft()
        if success:
            _login_attempts.pop(key, None)
            return False
        if len(attempts) >= 5:
            return True
        attempts.append(now)
    return False


class RegisterPayload(BaseModel):
    email: str = Field(pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$", max_length=320)
    password: str = Field(min_length=12, max_length=256)
    name: str = Field(min_length=1, max_length=120)


class LoginPayload(BaseModel):
    email: str = Field(pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$", max_length=320)
    password: str = Field(min_length=1, max_length=256)


class EmailPayload(BaseModel):
    email: str = Field(pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$", max_length=320)


class TokenPayload(BaseModel):
    token: str = Field(min_length=20, max_length=256)


class ResetPayload(TokenPayload):
    password: str = Field(min_length=12, max_length=256)


def _digest(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _google_redirect_uri() -> str:
    return settings.google_redirect_uri or (
        f"{settings.public_app_url.rstrip('/')}/api/account/google/callback"
    )


def _google_cookie(response: Response, name: str, value: str) -> None:
    response.set_cookie(
        name,
        value,
        max_age=600,
        path=GOOGLE_OAUTH_COOKIE_PATH,
        secure=settings.cookie_secure,
        httponly=True,
        samesite="lax",
    )


def _clear_google_cookies(response: Response) -> None:
    for name in GOOGLE_OAUTH_COOKIE_NAMES:
        response.delete_cookie(
            name,
            path=GOOGLE_OAUTH_COOKIE_PATH,
            secure=settings.cookie_secure,
            httponly=True,
            samesite="lax",
        )


def _google_error_redirect() -> RedirectResponse:
    response = RedirectResponse(
        f"{settings.public_app_url.rstrip('/')}/account?google=error",
        status_code=303,
    )
    _clear_google_cookies(response)
    return response


def _exchange_google_code(code: str, code_verifier: str) -> str:
    if not settings.google_client_id or not settings.google_client_secret:
        raise ValueError("Google OAuth is not configured.")
    with httpx.Client(timeout=10) as client:
        response = client.post(
            GOOGLE_TOKEN_URL,
            data={
                "code": code,
                "client_id": settings.google_client_id,
                "client_secret": settings.google_client_secret,
                "redirect_uri": _google_redirect_uri(),
                "grant_type": "authorization_code",
                "code_verifier": code_verifier,
            },
        )
        response.raise_for_status()
        result = response.json()
    id_token = result.get("id_token")
    if not isinstance(id_token, str) or not id_token:
        raise ValueError("Google token response did not include an ID token.")
    return id_token


def _verify_google_id_token(token: str) -> dict:
    # google-auth verifies Google's signature, issuer, expiry, and audience.
    from google.auth.transport.requests import Request as GoogleRequest
    from google.oauth2 import id_token

    if not settings.google_client_id:
        raise ValueError("Google OAuth is not configured.")
    return id_token.verify_oauth2_token(
        token,
        GoogleRequest(),
        audience=settings.google_client_id,
    )


def _get_or_create_google_account(db, claims: dict) -> Account:
    email = str(claims["email"]).strip().lower()
    account = db.scalar(select(Account).where(Account.email == email))
    if account is not None:
        if not account.is_active:
            raise ValueError("Account is not active.")
        # A validated Google token with email_verified=true proves control of
        # this exact address. Preserve the existing account, password, and data.
        if not account.is_verified:
            account.is_verified = True
            db.commit()
        return account

    account = Account(
        email=email,
        # Google-only accounts have no usable password until they explicitly
        # complete the existing password-reset flow.
        password_hash=hasher.hash(secrets.token_urlsafe(48)),
        role="USER",
        is_verified=True,
        name=str(claims.get("name") or "")[:120],
    )
    db.add(account)
    try:
        db.flush()
        db.add(UserProfile(account_id=account.id))
        db.add(UserPreference(account_id=account.id, theme="system"))
        db.commit()
    except IntegrityError:
        # A concurrent OAuth callback may have created this email first.
        db.rollback()
        account = db.scalar(select(Account).where(Account.email == email))
        if account is None or not account.is_active:
            raise ValueError("Google account could not be linked safely.") from None
        if not account.is_verified:
            account.is_verified = True
            db.commit()
    return account


@router.get("/google/start")
def google_start() -> RedirectResponse:
    if not settings.google_client_id or not settings.google_client_secret:
        return RedirectResponse(
            f"{settings.public_app_url.rstrip('/')}/account?google=unavailable",
            status_code=303,
        )
    state = secrets.token_urlsafe(32)
    nonce = secrets.token_urlsafe(32)
    code_verifier = secrets.token_urlsafe(64)
    challenge = base64.urlsafe_b64encode(
        hashlib.sha256(code_verifier.encode()).digest()
    ).rstrip(b"=").decode()
    params = {
        "client_id": settings.google_client_id,
        "redirect_uri": _google_redirect_uri(),
        "response_type": "code",
        "scope": "openid email profile",
        "state": state,
        "nonce": nonce,
        "code_challenge": challenge,
        "code_challenge_method": "S256",
    }
    response = RedirectResponse(
        f"{GOOGLE_AUTHORIZE_URL}?{urlencode(params)}",
        status_code=302,
    )
    _google_cookie(response, "campiq_google_state", state)
    _google_cookie(response, "campiq_google_nonce", nonce)
    _google_cookie(response, "campiq_google_code_verifier", code_verifier)
    return response


@router.get("/google/callback")
def google_callback(request: Request) -> RedirectResponse:
    state = request.query_params.get("state", "")
    expected_state = request.cookies.get("campiq_google_state", "")
    nonce = request.cookies.get("campiq_google_nonce", "")
    code_verifier = request.cookies.get("campiq_google_code_verifier", "")
    code = request.query_params.get("code", "")
    if (
        request.query_params.get("error")
        or not code
        or not state
        or not expected_state
        or not nonce
        or not code_verifier
        or not secrets.compare_digest(state, expected_state)
        or not settings.google_client_id
        or not settings.google_client_secret
    ):
        return _google_error_redirect()

    db = SessionLocal()
    try:
        id_token = _exchange_google_code(code, code_verifier)
        claims = _verify_google_id_token(id_token)
        subject = claims.get("sub")
        email = claims.get("email")
        if (
            not isinstance(subject, str)
            or not subject
            or not isinstance(email, str)
            or not email.strip()
            or claims.get("email_verified") is not True
            or not isinstance(claims.get("nonce"), str)
            or not secrets.compare_digest(claims["nonce"], nonce)
        ):
            return _google_error_redirect()

        account = _get_or_create_google_account(db, claims)
        if not account.is_verified or not account.is_active:
            return _google_error_redirect()
        account_id = account.id
    except Exception:
        # Do not expose token-exchange, identity, or account lookup details in
        # browser responses or logs.
        logger.warning("Google sign-in could not be completed.")
        return _google_error_redirect()
    finally:
        db.close()

    session_token, _csrf, expires_at = create_account_session(account_id)
    response = RedirectResponse(
        f"{settings.public_app_url.rstrip('/')}/account?google=success",
        status_code=303,
    )
    _set_cookie(response, session_token, expires_at)
    _clear_google_cookies(response)
    return response


def _resend_rate_limited(email: str, client_ip: str) -> bool:
    """Limit verification sends per address and per client IP."""
    now = time.monotonic()
    email_key = f"email:{_digest(email)}"
    ip_key = f"ip:{client_ip}"
    with _attempt_lock:
        for key in (email_key, ip_key):
            attempts = _resend_attempts[key]
            while attempts and attempts[0] < now - _resend_window_seconds:
                attempts.popleft()
        limited = any(
            len(_resend_attempts[key]) >= _resend_limit * (1 if key == email_key else 4)
            for key in (email_key, ip_key)
        )
        if not limited:
            _resend_attempts[email_key].append(now)
            _resend_attempts[ip_key].append(now)
        if len(_resend_attempts) > 10000:
            oldest = next(iter(_resend_attempts))
            if oldest not in {email_key, ip_key}:
                _resend_attempts.pop(oldest, None)
        return limited


def _send_mail(recipient: str, subject: str, body: str) -> None:
    required = {
        "CAMPIQ_SMTP_HOST": settings.smtp_host,
        "CAMPIQ_SMTP_USERNAME": settings.smtp_username,
        "CAMPIQ_SMTP_PASSWORD": settings.smtp_password,
        "CAMPIQ_SMTP_FROM": settings.smtp_from,
    }
    missing = [key for key, value in required.items() if not value or not value.strip()]
    if missing:
        logger.error("Email delivery is unavailable; required configuration is missing: %s", ", ".join(missing))
        raise HTTPException(
            status_code=503,
            detail=f"Email delivery is not configured. Set these server environment variables: {', '.join(missing)}.",
        )

    if settings.smtp_port not in {465, 587} and "gmail.com" in (settings.smtp_host or "").lower():
        logger.error("Gmail SMTP has unsupported port %s; use 465 or 587.", settings.smtp_port)
        raise HTTPException(
            status_code=503,
            detail="Gmail SMTP requires port 587 (STARTTLS) or 465 (SSL). Set CAMPIQ_SMTP_PORT.",
        )

    message = EmailMessage()
    message["From"] = settings.smtp_from
    message["To"] = recipient
    message["Subject"] = subject
    message.set_content(body)
    try:
        if settings.smtp_port == 465:
            with smtplib.SMTP_SSL(
                settings.smtp_host,
                settings.smtp_port,
                timeout=15,
                context=ssl.create_default_context(),
            ) as smtp:
                smtp.ehlo()
                smtp.login(settings.smtp_username, settings.smtp_password)
                smtp.send_message(message)
        else:
            with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=15) as smtp:
                smtp.ehlo()
                smtp.starttls(context=ssl.create_default_context())
                smtp.ehlo()
                smtp.login(settings.smtp_username, settings.smtp_password)
                smtp.send_message(message)
    except smtplib.SMTPAuthenticationError:
        logger.error(
            "SMTP authentication rejected by host %s:%s; verify sender credentials.",
            settings.smtp_host,
            settings.smtp_port,
        )
        raise HTTPException(
            status_code=503,
            detail="SMTP authentication failed. For Gmail, use your full Gmail address and a Google App Password.",
        ) from None
    except (smtplib.SMTPException, OSError, ssl.SSLError):
        # Do not log exception text: SMTP libraries may include server details.
        logger.error(
            "SMTP delivery failed through host %s:%s.",
            settings.smtp_host,
            settings.smtp_port,
        )
        raise HTTPException(
            status_code=503,
            detail="CampusIQ could not deliver the email. Check SMTP host, port, TLS, and sender configuration.",
        ) from None


def _issue_token(db, account: Account, purpose: str, subject: str, intro: str) -> None:
    raw = secrets.token_urlsafe(40)
    db.execute(delete(AccountToken).where(AccountToken.account_id == account.id, AccountToken.purpose == purpose))
    db.add(AccountToken(
        account_id=account.id,
        token_hash=_digest(raw),
        purpose=purpose,
        expires_at=(datetime.now(timezone.utc) + timedelta(hours=24 if purpose == "verify" else 1)).replace(tzinfo=None),
    ))
    db.commit()
    link = f"{settings.public_app_url.rstrip('/')}/account/{purpose}?token={raw}"
    _send_mail(account.email, subject, f"{intro}\n\n{link}\n\nIf you did not request this, you can ignore this email.")


def _set_cookie(response: Response, token: str, expires_at: datetime) -> None:
    response.set_cookie(
        key=ACCOUNT_COOKIE, value=token,
        max_age=settings.account_session_ttl_hours * 3600, expires=expires_at,
        httponly=True, secure=settings.cookie_secure, samesite="lax", path="/",
    )


def _account_json(account: Account, csrf: str | None = None) -> dict:
    return {
        "authenticated": True,
        "id": account.id,
        "email": account.email,
        "name": account.name,
        "role": account.role,
        "csrf_token": csrf,
    }


@router.post("/register", status_code=201)
def register(payload: RegisterPayload) -> dict:
    email = payload.email.strip().lower()
    db = SessionLocal()
    try:
        if db.scalar(select(Account.id).where(Account.email == email)):
            # Avoid exposing whether an address is already registered.
            return {"message": "If registration can be completed, a verification email will be sent."}
        account = Account(
            email=email,
            name=payload.name.strip(),
            password_hash=hasher.hash(payload.password),
            role="USER",
            is_verified=False,
        )
        db.add(account)
        db.flush()
        db.add(UserProfile(account_id=account.id))
        db.add(UserPreference(account_id=account.id, theme="system"))
        db.commit()
        try:
            _issue_token(db, account, "verify", "Verify your CampusIQ email", "Verify your CampusIQ account:")
        except Exception:
            db.delete(account)
            db.commit()
            raise
        return {"message": "Check your email for a verification link."}
    finally:
        db.close()


@resend_router.post("/resend-verification")
def resend_verification(payload: EmailPayload, request: Request) -> dict:
    """Reissue verification mail without disclosing account state."""
    email = payload.email.strip().lower()
    client_ip = request.client.host if request.client else "unknown"
    if _resend_rate_limited(email, client_ip):
        raise HTTPException(
            status_code=429,
            detail="Please wait before requesting another verification email.",
        )

    db = SessionLocal()
    try:
        account = db.scalar(
            select(Account).where(
                Account.email == email,
                Account.is_active.is_(True),
                Account.is_verified.is_(False),
            )
        )
        if account is not None:
            try:
                _issue_token(
                    db,
                    account,
                    "verify",
                    "Verify your CampusIQ email",
                    "Verify your CampusIQ account:",
                )
            except HTTPException:
                # Keep account existence/verification state private when mail
                # configuration or delivery is unavailable.
                pass
        return {
            "message": (
                "If an unverified account exists for that address, "
                "verification instructions will be sent."
            )
        }
    finally:
        db.close()


@router.post("/verify")
def verify(payload: TokenPayload) -> dict:
    db = SessionLocal()
    try:
        row = db.scalar(select(AccountToken).where(AccountToken.token_hash == _digest(payload.token), AccountToken.purpose == "verify"))
        if row is None or row.expires_at < datetime.now(timezone.utc).replace(tzinfo=None):
            raise HTTPException(status_code=400, detail="Verification link is invalid or expired.")
        account = db.get(Account, row.account_id)
        if account is None:
            raise HTTPException(status_code=400, detail="Verification link is invalid or expired.")
        account.is_verified = True
        db.delete(row)
        db.commit()
        return {"message": "Email verified. You can now sign in."}
    finally:
        db.close()


@router.post("/login")
def login(payload: LoginPayload, request: Request, response: Response) -> dict:
    client_ip = request.client.host if request.client else "unknown"
    key = f"{payload.email.lower()}:{client_ip}"
    if _rate_limited(key):
        raise HTTPException(status_code=429, detail="Too many sign-in attempts. Try again in 15 minutes.")
    db = SessionLocal()
    try:
        account = db.scalar(select(Account).where(Account.email == str(payload.email).lower()))
        valid = False
        if account:
            try:
                valid = hasher.verify(account.password_hash, payload.password)
            except VerifyMismatchError:
                valid = False
        if not valid or account is None or not account.is_active:
            raise HTTPException(status_code=401, detail="Invalid email or password.")
        if not account.is_verified:
            raise HTTPException(status_code=403, detail="Please verify your email before signing in.")
        account_id = account.id
        db.expunge(account)
    finally:
        db.close()
    _rate_limited(key, success=True)
    token, csrf, expires_at = create_account_session(account_id)
    _set_cookie(response, token, expires_at)
    return {**_account_json(account, csrf), "expires_at": expires_at.isoformat()}


@router.get("/session")
def session(request: Request) -> dict:
    result = authenticated_account(request.cookies.get(ACCOUNT_COOKIE))
    if not result:
        return {"authenticated": False, "csrf_token": None}
    account, auth_session = result
    return {**_account_json(account, auth_session.csrf_token)}


@router.post("/logout")
def logout(request: Request, response: Response) -> dict:
    require_account(request, csrf=True)
    revoke_account_session(request.cookies.get(ACCOUNT_COOKIE))
    response.delete_cookie(ACCOUNT_COOKIE, path="/", secure=settings.cookie_secure, httponly=True, samesite="lax")
    return {"authenticated": False}


@router.post("/logout-all")
def logout_all(request: Request, response: Response) -> dict:
    account, _ = require_account(request, csrf=True)
    db = SessionLocal()
    try:
        db.execute(delete(AccountSession).where(AccountSession.account_id == account.id))
        db.commit()
    finally:
        db.close()
    response.delete_cookie(ACCOUNT_COOKIE, path="/", secure=settings.cookie_secure, httponly=True, samesite="lax")
    return {"authenticated": False}


@router.post("/password-reset/request")
def request_reset(payload: dict) -> dict:
    # Always return the same response so email enumeration is not possible.
    email = str(payload.get("email", "")).strip().lower()
    db = SessionLocal()
    try:
        account = db.scalar(select(Account).where(Account.email == email, Account.is_active.is_(True)))
        if account:
            try:
                _issue_token(db, account, "reset", "Reset your CampusIQ password", "Use this one-time link to reset your password:")
            except Exception:
                # Keep the response indistinguishable for registered and unknown emails.
                pass
    finally:
        db.close()
    return {"message": "If an account exists for that address, password reset instructions have been sent."}


@router.post("/password-reset/confirm")
def confirm_reset(payload: ResetPayload) -> dict:
    db = SessionLocal()
    try:
        row = db.scalar(select(AccountToken).where(AccountToken.token_hash == _digest(payload.token), AccountToken.purpose == "reset"))
        if row is None or row.expires_at < datetime.now(timezone.utc).replace(tzinfo=None):
            raise HTTPException(status_code=400, detail="Reset link is invalid or expired.")
        account = db.get(Account, row.account_id)
        if account is None:
            raise HTTPException(status_code=400, detail="Reset link is invalid or expired.")
        account.password_hash = hasher.hash(payload.password)
        db.execute(delete(AccountSession).where(AccountSession.account_id == account.id))
        db.delete(row)
        db.commit()
        return {"message": "Password updated. Please sign in again."}
    finally:
        db.close()
