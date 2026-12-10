from __future__ import annotations

import logging
import secrets
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import inspect

from .config import settings
from .database import create_tables, engine
from .routers import (
    auth,
    accounts,
    backups,
    courses,
    dashboard,
    data,
    files,
    imports,
    productivity,
    professors,
    personal,
    search,
    settings as settings_router,
    student_tools,
)

logger = logging.getLogger("campiq")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

# API responses can vary by account/admin session and may contain personal data.
# Browser and intermediary caches must never replay one person's response to
# another session on the same device or network.
API_CACHE_CONTROL = "no-store"


@asynccontextmanager
async def lifespan(_app: FastAPI):
    settings.ensure_dirs()
    create_tables()
    logger.info("CampusIQ started. Database dialect: %s", engine.dialect.name)
    yield
    logger.info("CampusIQ stopped.")


app = FastAPI(
    title="CampusIQ API",
    description="Public read-only academic pages with a single owner-controlled admin account.",
    version=settings.app_version,
    lifespan=lifespan,
    docs_url="/api/docs",
    openapi_url="/api/openapi.json",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["*"],
    expose_headers=["Content-Disposition", "X-CampusIQ-Note"],
)


@app.middleware("http")
async def security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "no-referrer")
    response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = API_CACHE_CONTROL
        response.headers["Pragma"] = "no-cache"
    return response


@app.exception_handler(Exception)
async def unhandled_exception(request: Request, exc: Exception):
    logger.exception("Unhandled error on %s %s", request.method, request.url.path)
    return JSONResponse(
        status_code=500,
        content={
            "detail": "An unexpected error occurred. Your data was not intentionally changed.",
            "type": exc.__class__.__name__,
        },
    )


for api_router in (
    auth.router,
    accounts.router,
    accounts.resend_router,
    personal.router,
    dashboard.router,
    courses.router,
    professors.router,
    search.router,
    imports.router,
    data.router,
    backups.router,
    productivity.router,
    student_tools.router,
    settings_router.router,
    files.router,
):
    app.include_router(api_router)


@app.middleware("http")
async def enforce_admin_access(request: Request, call_next):
    """Protect every API mutation by default, plus private/admin-only reads."""
    path = request.url.path
    is_api = path.startswith("/api/")
    admin_read_paths = (
        "/api/backups",
        "/api/imports",
        "/api/data/demo",
        "/api/notes",
        "/api/tasks",
        "/api/blocks",
        "/api/feedback",
        "/api/study-sessions",
        "/api/pomodoro",
        "/api/planned-courses",
        "/api/timetable",
        "/api/attendance",
        "/api/semester-records",
        "/api/academic/calculations",
        "/api/search/recent",
        "/api/activity/recent",
        "/api/data/export",
    )
    private_read = any(path == prefix or path.startswith(prefix + "/") for prefix in admin_read_paths)
    admin_demo_mode = request.query_params.get("mode") == "demo"
    # Import templates are public reference documents, not uploaded user data.
    if path.startswith("/api/imports/template/"):
        private_read = False
    unsafe = request.method not in {"GET", "HEAD", "OPTIONS"}
    public_calculation = path == "/api/academic/calculate" and request.method == "POST"
    temporary_file_processing = request.method == "POST" and path in {
        "/api/files/pdf/merge",
        "/api/files/pdf/split",
        "/api/files/pdf/compress",
        "/api/files/pdf/images",
        "/api/files/images/pdf",
        "/api/files/image/process",
    }

    public_account_endpoint = path.startswith(("/api/account/", "/api/accounts/"))
    personal_endpoint = path == "/api/me" or path.startswith("/api/me/")
    if is_api and not public_account_endpoint and not personal_endpoint and (admin_demo_mode or (unsafe and not public_calculation and not temporary_file_processing and path != "/api/auth/login") or (
        request.method in {"GET", "HEAD"} and private_read
    )):
        from .security import SESSION_COOKIE, authenticated_session

        session = authenticated_session(request.cookies.get(SESSION_COOKIE))
        if session is None:
            return JSONResponse(status_code=401, content={"detail": "Admin authentication required."})
        if unsafe:
            origin = request.headers.get("origin")
            same_origin = f"{request.url.scheme}://{request.url.netloc}"
            if origin and origin not in {*settings.allowed_origins, same_origin}:
                return JSONResponse(status_code=403, content={"detail": "Request origin is not allowed."})
            csrf = request.headers.get("x-csrf-token", "")
            if not secrets.compare_digest(csrf, session.csrf_token):
                return JSONResponse(status_code=403, content={"detail": "CSRF token is missing or invalid."})
        request.state.admin_session = session
    elif is_api and path == "/api/auth/login":
        origin = request.headers.get("origin")
        same_origin = f"{request.url.scheme}://{request.url.netloc}"
        if origin and origin not in {*settings.allowed_origins, same_origin}:
            return JSONResponse(status_code=403, content={"detail": "Request origin is not allowed."})
    return await call_next(request)


@app.get("/api/health")
def health() -> dict:
    settings.ensure_dirs()
    db_path = settings.database_path
    integrity = "ok"
    tables = 0
    size_bytes = 0
    try:
        with engine.connect() as connection:
            if engine.dialect.name == "sqlite":
                row = connection.exec_driver_sql("PRAGMA quick_check").fetchone()
                integrity = row[0] if row else "unknown"
                tables = connection.exec_driver_sql(
                    "SELECT COUNT(*) FROM sqlite_master WHERE type='table'"
                ).scalar_one()
                size_bytes = db_path.stat().st_size if db_path and db_path.exists() else 0
            else:
                tables = len(inspect(engine).get_table_names())
                size_bytes = int(
                    connection.exec_driver_sql(
                        "SELECT pg_database_size(current_database())"
                    ).scalar_one()
                )
    except Exception:
        integrity = "error"
    return {
        "status": "ok" if integrity in {"ok", "missing"} else "degraded",
        "app": settings.app_name,
        "version": settings.app_version,
        "database": {
            "engine": engine.dialect.name,
            "integrity": integrity,
            "size_bytes": size_bytes,
            "tables": tables,
        },
        "local_only": engine.dialect.name == "sqlite",
        "frontend_built": (settings.frontend_dist / "index.html").exists(),
    }


FRONTEND_DIST = settings.frontend_dist
if (FRONTEND_DIST / "assets").exists():
    app.mount("/assets", StaticFiles(directory=FRONTEND_DIST / "assets"), name="assets")


@app.get("/{full_path:path}", include_in_schema=False)
def spa_fallback(full_path: str):
    if full_path.startswith("api/"):
        return JSONResponse(status_code=404, content={"detail": "API route not found."})
    index = FRONTEND_DIST / "index.html"
    if not index.exists():
        return JSONResponse(
            status_code=503,
            content={
                "detail": "Frontend is not built yet. Run ./start.sh or npm run build in frontend/."
            },
        )
    target = (FRONTEND_DIST / full_path).resolve()
    try:
        target.relative_to(FRONTEND_DIST.resolve())
    except ValueError:
        return JSONResponse(status_code=404, content={"detail": "Not found."})
    if full_path and target.is_file():
        return FileResponse(target)
    return FileResponse(index)
