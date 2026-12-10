from __future__ import annotations

from pathlib import Path
from typing import Any

from fastapi import APIRouter, File, HTTPException, UploadFile
from fastapi.responses import FileResponse

from ..config import settings
from ..database import get_db
from ..services.backup import (
    backup_path,
    create_backup,
    list_backups,
    restore_backup,
    restore_from_file,
    save_uploaded_backup,
    validate_backup,
)

router = APIRouter(prefix="/api/backups", tags=["backups"])


@router.get("")
def get_backups() -> dict[str, Any]:
    items = list_backups()
    return {
        "items": items,
        "backup_dir": "data/backups",
        "instructions": (
            "Backups use an engine-native validated format. Keep copies outside this folder for "
            "additional safety. Restoring creates an automatic pre-restore backup."
        ),
        "count": len(items),
    }


@router.post("")
def make_backup() -> dict[str, Any]:
    db = next(get_db())
    try:
        backup = create_backup(db, reason="manual")
        return {
            "filename": backup["filename"],
            "size_bytes": backup["size_bytes"],
            "created_at": backup["created_at"],
        }
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    finally:
        db.close()


@router.post("/restore-upload")
async def restore_uploaded_backup(file: UploadFile = File(...)) -> dict[str, Any]:
    original = Path(file.filename or "backup.db").name
    backup_limit = settings.max_backup_mb * 1024 * 1024
    content = await file.read(backup_limit + 1)
    if len(content) > backup_limit:
        raise HTTPException(status_code=413, detail="Backup file is too large.")
    if not content:
        raise HTTPException(status_code=400, detail="The uploaded backup is empty.")
    extension = Path(original).suffix.lower()
    if extension not in {".db", ".dump", ".sqlite", ".sqlite3"}:
        raise HTTPException(
            status_code=400, detail="Upload a .db, .sqlite, .sqlite3 or .dump database backup."
        )
    if extension in {".sqlite", ".sqlite3"}:
        temp = settings.uploads_dir / f"restore_candidate_{Path(original).stem}.db"
    else:
        temp = settings.uploads_dir / f"restore_candidate_{original}"
    temp.write_bytes(content)
    db = next(get_db())
    try:
        validate_backup(temp)
        result = restore_from_file(temp, db, source_label=original)
        return result
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    finally:
        temp.unlink(missing_ok=True)
        db.close()


@router.get("/{filename}/download")
def download_backup(filename: str) -> FileResponse:
    try:
        path = backup_path(filename)
    except (ValueError, FileNotFoundError) as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return FileResponse(
        path,
        media_type="application/x-sqlite3" if path.suffix == ".db" else "application/octet-stream",
        filename=filename,
    )


@router.post("/{filename}/restore")
def restore(filename: str) -> dict[str, Any]:
    db = next(get_db())
    try:
        try:
            return restore_backup(filename, db)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
    finally:
        db.close()


@router.delete("/{filename}")
def delete_backup(filename: str) -> dict[str, str]:
    try:
        path = backup_path(filename)
    except (ValueError, FileNotFoundError) as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    path.unlink()
    return {"status": "deleted"}
