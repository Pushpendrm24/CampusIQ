from __future__ import annotations

import json
import re
import shutil
import time
import uuid
from io import BytesIO
from pathlib import Path
from typing import Any

import pandas as pd
from fastapi import APIRouter, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import Response
from sqlalchemy.orm import Session

from ..config import settings
from ..database import get_db
from ..models import ImportBatch
from ..schemas import ImportCommitRequest, ImportPreviewRequest
from ..services.importer import (
    TARGET_FIELDS,
    FileInfo,
    commit_rows,
    detect_mapping,
    file_columns,
    list_sheets,
    read_table,
    revert_batch,
    validate_rows,
)
from ..services.settings_service import get_grade_scale
from .common import iso, mode_is_demo

router = APIRouter(prefix="/api/imports", tags=["imports"])

FILE_ID_RE = re.compile(r"^[a-f0-9]{32}$")
ALLOWED_EXTENSIONS = {".csv", ".xlsx", ".xls"}
MAX_SIZE = settings.max_upload_mb * 1024 * 1024


def _cleanup_uploads() -> None:
    cutoff = time.time() - 24 * 60 * 60
    for path in settings.uploads_dir.glob("*"):
        try:
            if path.is_file() and path.stat().st_mtime < cutoff:
                path.unlink()
        except OSError:
            continue


def _file_info(file_id: str) -> FileInfo:
    if not FILE_ID_RE.fullmatch(file_id):
        raise HTTPException(status_code=400, detail="Invalid file identifier.")
    meta_path = settings.uploads_dir / f"{file_id}.meta.json"
    if not meta_path.exists():
        raise HTTPException(status_code=404, detail="Upload not found or expired. Please upload again.")
    try:
        meta = json.loads(meta_path.read_text())
    except (OSError, json.JSONDecodeError) as exc:
        raise HTTPException(status_code=400, detail="Upload metadata is unreadable.") from exc
    path = settings.uploads_dir / f"{file_id}{meta['ext']}"
    if not path.exists() or path.parent != settings.uploads_dir:
        raise HTTPException(status_code=404, detail="Uploaded file is missing.")
    return FileInfo(path=path, filename=meta["filename"], ext=meta["ext"])


def _safe_sheet(sheets: list[str], requested: str | None) -> str | None:
    if not sheets:
        return None
    sheet = requested or sheets[0]
    if sheet not in sheets:
        raise HTTPException(status_code=400, detail="Selected worksheet does not exist.")
    return sheet


def _grade_labels() -> list[str]:
    db = next(get_db())
    try:
        return [item["label"] for item in get_grade_scale(db)]
    finally:
        db.close()


def _file_payload(file_id: str, sheet: str | None, import_type: str = "offerings") -> dict[str, Any]:
    info = _file_info(file_id)
    grade_labels = _grade_labels()
    try:
        sheets = list_sheets(info)
        active_sheet = _safe_sheet(sheets, sheet)
        columns, row_count = file_columns(info, active_sheet)
        df = read_table(info, active_sheet)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    preview_rows = []
    for record in df.head(8).to_dict(orient="records"):
        preview_rows.append(
            {str(key): (str(value)[:300] if value is not None else "") for key, value in record.items()}
        )
    size = info.path.stat().st_size
    return {
        "file_id": file_id,
        "filename": info.filename,
        "extension": info.ext,
        "size_bytes": size,
        "sheet_names": sheets,
        "sheet": active_sheet,
        "row_count": row_count,
        "columns": columns,
        "target_fields": TARGET_FIELDS,
        "grade_labels": grade_labels,
        "detected": {
            import_kind: detect_mapping(columns, grade_labels, import_kind)
            for import_kind in ("offerings", "professors", "courses")
        },
        "selected_mapping": detect_mapping(columns, grade_labels, import_type),
        "preview_rows": preview_rows,
        "limits": {
            "max_rows": settings.max_import_rows,
            "max_size_mb": settings.max_upload_mb,
        },
    }


@router.post("/upload")
async def upload_file(
    file: UploadFile = File(...),
    sheet: str | None = Form(default=None),
) -> dict[str, Any]:
    _cleanup_uploads()
    original = Path(file.filename or "upload").name
    ext = Path(original).suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail="Only CSV, .xlsx and .xls files can be imported.",
        )
    content = await file.read(MAX_SIZE + 1)
    if len(content) > MAX_SIZE:
        raise HTTPException(
            status_code=413,
            detail=f"File is larger than the {settings.max_upload_mb} MB limit.",
        )
    if not content:
        raise HTTPException(status_code=400, detail="The uploaded file is empty.")
    file_id = uuid.uuid4().hex
    path = settings.uploads_dir / f"{file_id}{ext}"
    path.write_bytes(content)
    meta = {
        "filename": original,
        "ext": ext,
        "size": len(content),
        "uploaded_at": time.time(),
    }
    (settings.uploads_dir / f"{file_id}.meta.json").write_text(json.dumps(meta))
    try:
        payload = _file_payload(file_id, sheet)
    except HTTPException:
        path.unlink(missing_ok=True)
        (settings.uploads_dir / f"{file_id}.meta.json").unlink(missing_ok=True)
        raise
    return payload


@router.get("/files/{file_id}")
def get_file(
    file_id: str,
    sheet: str | None = None,
    import_type: str = Query("offerings", pattern="^(offerings|professors|courses)$"),
) -> dict[str, Any]:
    return _file_payload(file_id, sheet, import_type)


def _read_for_options(file_id: str, options: Any, sheet: str | None) -> tuple[pd.DataFrame, list[str], FileInfo]:
    info = _file_info(file_id)
    db = next(get_db())
    try:
        grade_labels = [item["label"] for item in get_grade_scale(db)]
    finally:
        db.close()
    try:
        sheets = list_sheets(info)
        active_sheet = _safe_sheet(sheets, sheet)
        df = read_table(info, active_sheet)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if df.empty:
        raise HTTPException(status_code=400, detail="The file contains no data rows.")
    return df, grade_labels, info


@router.post("/preview")
def preview_import(payload: ImportPreviewRequest) -> dict[str, Any]:
    df, grade_labels, info = _read_for_options(payload.file_id, payload.options, payload.sheet)
    db = next(get_db())
    try:
        try:
            rows, summary = validate_rows(db, df, payload.options, grade_labels)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        error_rows = [row for row in rows if row["errors"]]
        duplicate_rows = [row for row in rows if row["duplicate"]]
        preview_limit = 200
        error_limit = 300
        return {
            "filename": info.filename,
            "summary": summary,
            "rows": rows[:preview_limit],
            "rows_truncated": len(rows) > preview_limit,
            "total_rows": len(rows),
            "error_rows": error_rows[:error_limit],
            "error_rows_truncated": len(error_rows) > error_limit,
            "error_rows_count": len(error_rows),
            "duplicate_rows": duplicate_rows[:error_limit],
            "duplicate_rows_count": len(duplicate_rows),
            "has_errors": bool(error_rows),
            "can_commit": any(not row["errors"] for row in rows),
            "grade_labels": grade_labels,
            "import_type": payload.options.import_type,
            "is_demo": payload.options.is_demo,
        }
    finally:
        db.close()


@router.post("/commit")
def commit_import(payload: ImportCommitRequest) -> dict[str, Any]:
    if not payload.confirm:
        raise HTTPException(status_code=400, detail="Import must be confirmed.")
    df, grade_labels, info = _read_for_options(payload.file_id, payload.options, payload.sheet)
    db = next(get_db())
    try:
        try:
            result = commit_rows(
                db,
                df,
                payload.options,
                grade_labels,
                filename=info.filename,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        info.path.unlink(missing_ok=True)
        (settings.uploads_dir / f"{payload.file_id}.meta.json").unlink(missing_ok=True)
        return result
    finally:
        db.close()


@router.get("/history")
def import_history(
    mode: str = Query("real", pattern="^(real|demo)$"),
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
) -> dict[str, Any]:
    db = next(get_db())
    try:
        query = db.query(ImportBatch).filter(ImportBatch.is_demo == mode_is_demo(mode))
        total = query.count()
        rows = (
            query.order_by(ImportBatch.created_at.desc())
            .offset((page - 1) * page_size)
            .limit(page_size)
            .all()
        )
        return {
            "items": [
                {
                    "id": row.id,
                    "filename": row.filename,
                    "import_type": row.import_type,
                    "status": row.status,
                    "is_demo": row.is_demo,
                    "rows_total": row.rows_total,
                    "rows_imported": row.rows_imported,
                    "rows_updated": row.rows_updated,
                    "rows_skipped": row.rows_skipped,
                    "rows_failed": row.rows_failed,
                    "created_at": iso(row.created_at),
                    "reverted_at": iso(row.reverted_at),
                    "can_revert": row.reverted_at is None and row.status != "reverted",
                    "summary": row.summary_json,
                }
                for row in rows
            ],
            "total": total,
            "page": page,
            "page_size": page_size,
            "pages": max(1, (total + page_size - 1) // page_size),
        }
    finally:
        db.close()


@router.post("/history/{batch_id}/revert")
def revert_import(batch_id: int) -> dict[str, Any]:
    db = next(get_db())
    try:
        batch = db.get(ImportBatch, batch_id)
        if not batch:
            raise HTTPException(status_code=404, detail="Import batch not found.")
        try:
            return revert_batch(db, batch)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except Exception as exc:  # noqa: BLE001
            db.rollback()
            raise HTTPException(
                status_code=409,
                detail=(
                    "The import could not be fully reverted because related records changed. "
                    f"Details: {exc}"
                ),
            ) from exc
    finally:
        db.close()


def build_template(import_type: str, fmt: str) -> tuple[str, bytes, str]:
    if import_type == "offerings":
        from ..services.settings_service import DEFAULT_GRADE_SCALE

        labels = [item["label"] for item in DEFAULT_GRADE_SCALE]
        columns = [
            "course_code",
            "course_title",
            "department",
            "professor",
            "academic_year",
            "semester",
            "enrollment",
            "students_graded",
            "agp",
            *[f"grade_{label}" for label in labels],
            "source",
            "verification_status",
        ]
        instructions = [
            ["CampusIQ import template — course offerings"],
            ["This row is an illustrative header example only. Delete or replace it."],
            ["Required: course_code, academic_year, semester."],
            ["Semester accepts Odd, Even or Summer."],
            ["Grade columns must use the active grade-scale labels (default shown below)."],
            ["If grade counts and students_graded differ, the import is rejected unless you enable reconciliation."],
            ["Mark data as demo at import time if it is not a real record."],
            ["Grades: " + ", ".join(labels)],
        ]
    elif import_type == "professors":
        columns = ["name", "department"]
        instructions = [["CampusIQ import template — professors"], ["Required: name."]]
    else:
        columns = ["code", "title", "department"]
        instructions = [["CampusIQ import template — courses"], ["Required: code, title."]]

    if fmt == "csv":
        df = pd.DataFrame([], columns=columns)
        content = df.to_csv(index=False).encode("utf-8-sig")
        return f"campiq_{import_type}_template.csv", content, "text/csv"
    buffer = BytesIO()
    with pd.ExcelWriter(buffer, engine="openpyxl") as writer:
        pd.DataFrame([], columns=columns).to_excel(
            writer, sheet_name=import_type.title(), index=False
        )
        pd.DataFrame(instructions).to_excel(
            writer, sheet_name="Instructions", index=False, header=False
        )
    return (
        f"campiq_{import_type}_template.xlsx",
        buffer.getvalue(),
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )


@router.get("/template/{import_type}.{fmt}")
def download_template(
    import_type: str,
    fmt: str,
) -> Response:
    if import_type not in {"offerings", "professors", "courses"}:
        raise HTTPException(status_code=404, detail="Unknown template type.")
    if fmt not in {"csv", "xlsx"}:
        raise HTTPException(status_code=404, detail="Unknown template format.")
    filename, content, media_type = build_template(import_type, fmt)
    return Response(
        content=content,
        media_type=media_type,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
