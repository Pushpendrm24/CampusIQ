from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import (
    Course,
    CourseOffering,
    OfferingInstructor,
    Professor,
    RecentView,
    StudentFeedback,
)
from ..schemas import ProfessorCreate, ProfessorUpdate
from ..security import SESSION_COOKIE, authenticated_session
from .common import (
    mode_is_demo,
    professor_detail,
    professor_history_rows,
    professor_list_item,
)

router = APIRouter(prefix="/api/professors", tags=["professors"])


def _professor_or_404(db: Session, professor_id: int) -> Professor:
    professor = db.get(Professor, professor_id)
    if not professor:
        raise HTTPException(status_code=404, detail="Professor not found.")
    return professor


@router.get("")
def list_professors(
    q: str | None = None,
    department: str | None = None,
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    mode: str = Query("real", pattern="^(real|demo)$"),
    sort: str = Query("name", pattern="^(name|offerings|students|agp)$"),
    order: str = Query("asc", pattern="^(asc|desc)$"),
) -> dict[str, Any]:
    db: Session = next(get_db())
    try:
        is_demo = mode_is_demo(mode)
        query = db.query(Professor).filter(Professor.is_demo == is_demo)
        if q:
            term = f"%{q.strip()}%"
            course_professors = (
                db.query(OfferingInstructor.professor_id)
                .join(CourseOffering, CourseOffering.id == OfferingInstructor.offering_id)
                .join(Course, Course.id == CourseOffering.course_id)
                .filter(Course.code.ilike(term))
            )
            query = query.filter(
                or_(
                    Professor.name.ilike(term),
                    Professor.department.ilike(term),
                    Professor.id.in_(course_professors),
                )
            )
        if department:
            query = query.filter(func.lower(Professor.department) == department.lower())
        total = query.count()
        if sort == "name":
            if order == "desc":
                query = query.order_by(Professor.name.desc())
            else:
                query = query.order_by(Professor.name.asc())
            professors = (
                query.offset((page - 1) * page_size).limit(page_size).all()
            )
            histories = professor_history_rows(db, professors)
            items = [professor_list_item(db, p, histories[p.id]) for p in professors]
        else:
            professors = query.all()
            histories = professor_history_rows(db, professors)
            items = [professor_list_item(db, p, histories[p.id]) for p in professors]
            key = {
                "offerings": "offering_count",
                "students": "total_students",
                "agp": "average_agp",
            }[sort]
            items.sort(
                key=lambda item: (
                    item[key] is None,
                    item[key] if item[key] is not None else 0,
                ),
                reverse=order == "desc",
            )
            total = len(items)
            start = (page - 1) * page_size
            items = items[start : start + page_size]
        return {
            "items": items,
            "total": total,
            "page": page,
            "page_size": page_size,
            "pages": max(1, (total + page_size - 1) // page_size),
            "mode": mode,
        }
    finally:
        db.close()


@router.get("/departments")
def departments(mode: str = Query("real", pattern="^(real|demo)$")) -> list[str]:
    db: Session = next(get_db())
    try:
        rows = (
            db.query(Professor.department)
            .filter(
                Professor.is_demo == mode_is_demo(mode),
                Professor.department.isnot(None),
                Professor.department != "",
            )
            .distinct()
            .order_by(Professor.department)
            .all()
        )
        return [row[0] for row in rows]
    finally:
        db.close()


@router.get("/compare")
def compare_professors(
    request: Request,
    ids: str = Query(..., description="Comma-separated professor IDs"),
) -> dict[str, Any]:
    db: Session = next(get_db())
    try:
        try:
            professor_ids = [int(value) for value in ids.split(",") if value.strip()]
        except ValueError as exc:
            raise HTTPException(status_code=400, detail="Professor IDs must be integers.") from exc
        unique_ids = list(dict.fromkeys(professor_ids))
        if not 2 <= len(unique_ids) <= 6:
            raise HTTPException(status_code=400, detail="Select between 2 and 6 professors.")
        professors = db.query(Professor).filter(Professor.id.in_(unique_ids)).all()
        if len(professors) != len(unique_ids):
            raise HTTPException(status_code=404, detail="One or more professors were not found.")
        if len({p.is_demo for p in professors}) > 1:
            raise HTTPException(
                status_code=400, detail="Real and demo professors cannot be compared."
            )
        is_admin = authenticated_session(request.cookies.get(SESSION_COOKIE)) is not None
        details = [
            professor_detail(db, professor, include_private=is_admin)
            for professor in professors
        ]
        details.sort(key=lambda item: unique_ids.index(item["id"]))
        return {
            "professors": details,
            "methodology_note": (
                "Averages use only recorded offerings. AGP is not a measure of teaching "
                "quality, and missing or small samples reduce comparability."
            ),
        }
    finally:
        db.close()


@router.get("/{professor_id}")
def get_professor(professor_id: int, request: Request) -> dict[str, Any]:
    db: Session = next(get_db())
    try:
        professor = _professor_or_404(db, professor_id)
        is_admin = authenticated_session(request.cookies.get(SESSION_COOKIE)) is not None
        return professor_detail(db, professor, include_private=is_admin)
    finally:
        db.close()


@router.post("", status_code=201)
def create_professor(payload: ProfessorCreate) -> dict[str, Any]:
    db: Session = next(get_db())
    try:
        existing = (
            db.query(Professor)
            .filter(Professor.name == payload.name, Professor.is_demo == payload.is_demo)
            .first()
        )
        if existing:
            raise HTTPException(
                status_code=409, detail="A professor with this name already exists in this dataset."
            )
        professor = Professor(**payload.model_dump())
        db.add(professor)
        db.commit()
        db.refresh(professor)
        return professor_list_item(db, professor)
    finally:
        db.close()


@router.put("/{professor_id}")
def update_professor(professor_id: int, payload: ProfessorUpdate) -> dict[str, Any]:
    db: Session = next(get_db())
    try:
        professor = _professor_or_404(db, professor_id)
        changes = payload.model_dump(exclude_unset=True)
        if "name" in changes and changes["name"] != professor.name:
            duplicate = (
                db.query(Professor)
                .filter(
                    Professor.name == changes["name"],
                    Professor.is_demo == professor.is_demo,
                    Professor.id != professor.id,
                )
                .first()
            )
            if duplicate:
                raise HTTPException(status_code=409, detail="Another professor already uses this name.")
        for key, value in changes.items():
            setattr(professor, key, value)
        db.commit()
        db.refresh(professor)
        return professor_list_item(db, professor)
    finally:
        db.close()


@router.delete("/{professor_id}")
def delete_professor(professor_id: int) -> dict[str, Any]:
    db: Session = next(get_db())
    try:
        professor = _professor_or_404(db, professor_id)
        db.query(StudentFeedback).filter(StudentFeedback.professor_id == professor.id).update(
            {StudentFeedback.professor_id: None}, synchronize_session=False
        )
        db.query(RecentView).filter(
            RecentView.kind == "professor", RecentView.ref_id == professor.id
        ).delete(synchronize_session=False)
        db.delete(professor)
        db.commit()
        return {"status": "deleted"}
    finally:
        db.close()
