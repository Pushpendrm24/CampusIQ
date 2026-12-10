from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import (
    Course,
    CourseOffering,
    GradeDistribution,
    OfferingInstructor,
    Professor,
    RecentView,
    StudentFeedback,
)
from ..schemas import CourseCreate, CourseUpdate, OfferingInput, OfferingPatch
from ..services.analytics import course_analytics, offering_summary
from ..security import SESSION_COOKIE, authenticated_session
from .common import (
    course_detail,
    course_list_item,
    iso,
    mode_is_demo,
    offering_instructors_json,
)

router = APIRouter(prefix="/api/courses", tags=["courses"])


def _course_or_404(db: Session, course_id: int) -> Course:
    course = db.get(Course, course_id)
    if not course:
        raise HTTPException(status_code=404, detail="Course not found.")
    return course


def _offering_or_404(db: Session, offering_id: int) -> CourseOffering:
    offering = db.get(CourseOffering, offering_id)
    if not offering:
        raise HTTPException(status_code=404, detail="Course offering not found.")
    return offering


@router.get("")
def list_courses(
    q: str | None = None,
    department: str | None = None,
    academic_year: str | None = None,
    semester: str | None = None,
    professor: str | None = None,
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    mode: str = Query("real", pattern="^(real|demo)$"),
) -> dict[str, Any]:
    db: Session = next(get_db())
    try:
        is_demo = mode_is_demo(mode)
        query = db.query(Course).filter(Course.is_demo == is_demo)
        if department:
            query = query.filter(func.lower(Course.department) == department.lower())
        if q:
            term = f"%{q.strip()}%"
            professor_courses = (
                db.query(CourseOffering.course_id)
                .join(OfferingInstructor, OfferingInstructor.offering_id == CourseOffering.id)
                .join(Professor, Professor.id == OfferingInstructor.professor_id)
                .filter(Professor.name.ilike(term))
            )
            query = query.filter(
                or_(
                    Course.code.ilike(term),
                    Course.title.ilike(term),
                    Course.department.ilike(term),
                    Course.id.in_(professor_courses),
                )
            )
        offering_filters = [CourseOffering.is_demo == is_demo]
        if academic_year:
            offering_filters.append(CourseOffering.academic_year == academic_year)
        if semester:
            offering_filters.append(CourseOffering.semester == semester)
        if professor:
            pterm = f"%{professor.strip()}%"
            offering_filters.append(
                CourseOffering.id.in_(
                    db.query(OfferingInstructor.offering_id)
                    .join(Professor, Professor.id == OfferingInstructor.professor_id)
                    .filter(Professor.name.ilike(pterm))
                )
            )
        if academic_year or semester or professor:
            query = query.filter(
                Course.id.in_(
                    db.query(CourseOffering.course_id).filter(*offering_filters)
                )
            )
        total = query.count()
        order = []
        if q:
            normalized = q.strip().lower()
            order.append(
                (func.lower(Course.code) == normalized).desc()
            )
            order.append(
                (func.lower(Course.code).startswith(normalized)).desc()
            )
        order.extend([Course.code.asc()])
        courses = (
            query.order_by(*order)
            .offset((page - 1) * page_size)
            .limit(page_size)
            .all()
        )
        items = [course_list_item(db, course) for course in courses]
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
            db.query(Course.department)
            .filter(
                Course.is_demo == mode_is_demo(mode),
                Course.department.isnot(None),
                Course.department != "",
            )
            .distinct()
            .order_by(Course.department)
            .all()
        )
        return [row[0] for row in rows]
    finally:
        db.close()


@router.get("/{course_id}")
def get_course(course_id: int, request: Request) -> dict[str, Any]:
    db: Session = next(get_db())
    try:
        course = _course_or_404(db, course_id)
        is_admin = authenticated_session(request.cookies.get(SESSION_COOKIE)) is not None
        payload = course_detail(db, course, include_private=is_admin)
        feedback_rows = (
            db.query(StudentFeedback)
            .filter(
                or_(
                    StudentFeedback.course_code == course.code,
                    StudentFeedback.offering_id.in_(
                        db.query(CourseOffering.id).filter(CourseOffering.course_id == course.id)
                    ),
                )
            )
            .order_by(StudentFeedback.updated_at.desc())
            .all()
        ) if is_admin else []
        payload["feedback"] = [
            {
                "id": row.id,
                "offering_id": row.offering_id,
                "professor_id": row.professor_id,
                "course_code": row.course_code,
                "professor_name": row.professor_name,
                "title": row.title,
                "personal_notes": row.personal_notes,
                "difficulty": row.difficulty,
                "workload_hours": row.workload_hours,
                "recommendation": row.recommendation,
                "created_at": iso(row.created_at),
                "updated_at": iso(row.updated_at),
                "is_private": True,
            }
            for row in feedback_rows
        ]
        return payload
    finally:
        db.close()


@router.post("", status_code=201)
def create_course(payload: CourseCreate) -> dict[str, Any]:
    db: Session = next(get_db())
    try:
        existing = (
            db.query(Course)
            .filter(Course.code == payload.code, Course.is_demo == payload.is_demo)
            .first()
        )
        if existing:
            raise HTTPException(status_code=409, detail="A course with this code already exists in this dataset.")
        course = Course(**payload.model_dump())
        db.add(course)
        db.commit()
        db.refresh(course)
        return course_list_item(db, course)
    finally:
        db.close()


@router.put("/{course_id}")
def update_course(course_id: int, payload: CourseUpdate) -> dict[str, Any]:
    db: Session = next(get_db())
    try:
        course = _course_or_404(db, course_id)
        changes = payload.model_dump(exclude_unset=True)
        if "code" in changes and changes["code"] != course.code:
            duplicate = (
                db.query(Course)
                .filter(
                    Course.code == changes["code"],
                    Course.is_demo == course.is_demo,
                    Course.id != course.id,
                )
                .first()
            )
            if duplicate:
                raise HTTPException(status_code=409, detail="Another course already uses this code.")
        for key, value in changes.items():
            setattr(course, key, value)
        db.commit()
        db.refresh(course)
        return course_list_item(db, course)
    finally:
        db.close()


@router.delete("/{course_id}")
def delete_course(course_id: int) -> dict[str, str]:
    db: Session = next(get_db())
    try:
        course = _course_or_404(db, course_id)
        offering_ids = [
            row[0]
            for row in db.query(CourseOffering.id).filter(CourseOffering.course_id == course.id)
        ]
        if offering_ids:
            db.query(StudentFeedback).filter(
                StudentFeedback.offering_id.in_(offering_ids)
            ).update({StudentFeedback.offering_id: None}, synchronize_session=False)
        db.delete(course)
        db.commit()
        return {"status": "deleted"}
    finally:
        db.close()


# ---- offerings ----


def _validate_instructors(
    db: Session, instructor_ids: list[int], is_demo: bool
) -> list[Professor]:
    if not instructor_ids:
        return []
    unique_ids = list(dict.fromkeys(instructor_ids))
    professors = db.query(Professor).filter(Professor.id.in_(unique_ids)).all()
    if len(professors) != len(unique_ids):
        raise HTTPException(status_code=400, detail="One or more instructors do not exist.")
    if any(prof.is_demo != is_demo for prof in professors):
        raise HTTPException(
            status_code=400, detail="Real and demo records cannot be linked together."
        )
    return professors


def _sync_grades(db: Session, offering: CourseOffering, grades: list[Any]) -> None:
    db.query(GradeDistribution).filter(GradeDistribution.offering_id == offering.id).delete(
        synchronize_session=False
    )
    for grade in grades:
        if grade.count <= 0:
            continue
        db.add(
            GradeDistribution(
                offering_id=offering.id, grade_label=grade.label, count=grade.count
            )
        )


def _sync_instructors(
    db: Session, offering: CourseOffering, professors: list[Professor]
) -> None:
    db.query(OfferingInstructor).filter(
        OfferingInstructor.offering_id == offering.id
    ).delete(synchronize_session=False)
    for professor in professors:
        db.add(OfferingInstructor(offering_id=offering.id, professor_id=professor.id))


def _offering_conflict(
    db: Session, course_id: int, academic_year: str, semester: str, exclude_id: int | None = None
) -> CourseOffering | None:
    query = db.query(CourseOffering).filter(
        CourseOffering.course_id == course_id,
        CourseOffering.academic_year == academic_year,
        CourseOffering.semester == semester,
    )
    if exclude_id:
        query = query.filter(CourseOffering.id != exclude_id)
    return query.first()


@router.get("/offerings/all")
def list_offerings(
    q: str | None = None,
    mode: str = Query("real", pattern="^(real|demo)$"),
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
    verification: str | None = None,
    academic_year: str | None = None,
    semester: str | None = None,
) -> dict[str, Any]:
    db: Session = next(get_db())
    try:
        is_demo = mode_is_demo(mode)
        query = (
            db.query(CourseOffering)
            .join(Course, Course.id == CourseOffering.course_id)
            .filter(CourseOffering.is_demo == is_demo)
        )
        if q:
            term = f"%{q.strip()}%"
            query = query.filter(
                or_(Course.code.ilike(term), Course.title.ilike(term))
            )
        if verification:
            query = query.filter(CourseOffering.verification_status == verification)
        if academic_year:
            query = query.filter(CourseOffering.academic_year == academic_year)
        if semester:
            query = query.filter(CourseOffering.semester == semester)
        total = query.count()
        offerings = (
            query.order_by(
                Course.code.asc(),
                CourseOffering.academic_year.desc(),
                CourseOffering.semester.asc(),
            )
            .offset((page - 1) * page_size)
            .limit(page_size)
            .all()
        )
        items = []
        for offering in offerings:
            summary = offering_summary(db, offering)
            summary["course_id"] = offering.course_id
            summary["course_code"] = offering.course.code
            summary["course_title"] = offering.course.title
            summary["department"] = offering.course.department
            items.append(summary)
        return {
            "items": items,
            "total": total,
            "page": page,
            "page_size": page_size,
            "pages": max(1, (total + page_size - 1) // page_size),
        }
    finally:
        db.close()


@router.get("/offerings/{offering_id}")
def get_offering(offering_id: int, request: Request) -> dict[str, Any]:
    db: Session = next(get_db())
    try:
        offering = _offering_or_404(db, offering_id)
        is_admin = authenticated_session(request.cookies.get(SESSION_COOKIE)) is not None
        payload = offering_summary(db, offering, include_private=is_admin)
        payload["course_id"] = offering.course_id
        payload["course_code"] = offering.course.code
        payload["course_title"] = offering.course.title
        payload["department"] = offering.course.department
        return payload
    finally:
        db.close()


@router.post("/offerings", status_code=201)
def create_offering(payload: OfferingInput) -> dict[str, Any]:
    db: Session = next(get_db())
    try:
        course = _course_or_404(db, payload.course_id)
        if course.is_demo != payload.is_demo:
            raise HTTPException(
                status_code=400, detail="Offering dataset must match the course dataset."
            )
        if _offering_conflict(db, course.id, payload.academic_year, payload.semester):
            raise HTTPException(
                status_code=409,
                detail="This course already has an offering for that academic year and semester.",
            )
        professors = _validate_instructors(db, payload.instructor_ids, payload.is_demo)
        data = payload.model_dump(exclude={"instructor_ids", "grades"})
        offering = CourseOffering(**data, imported_at=datetime.now(timezone.utc))
        offering.source = payload.source
        db.add(offering)
        db.flush()
        _sync_grades(db, offering, payload.grades)
        _sync_instructors(db, offering, professors)
        db.commit()
        db.refresh(offering)
        db.expire(offering, ["grades", "instructors"])
        result = offering_summary(db, offering)
        result["course_id"] = offering.course_id
        result["course_code"] = offering.course.code
        result["course_title"] = offering.course.title
        return result
    finally:
        db.close()


@router.put("/offerings/{offering_id}")
def update_offering(offering_id: int, payload: OfferingPatch) -> dict[str, Any]:
    db: Session = next(get_db())
    try:
        offering = _offering_or_404(db, offering_id)
        changes = payload.model_dump(exclude_unset=True)
        instructor_ids = changes.pop("instructor_ids", None)
        grades = changes.pop("grades", None)
        new_course_id = changes.get("course_id", offering.course_id)
        course = _course_or_404(db, new_course_id)
        if course.is_demo != offering.is_demo:
            raise HTTPException(status_code=400, detail="Offering dataset must match the course dataset.")
        new_year = changes.get("academic_year", offering.academic_year)
        new_semester = changes.get("semester", offering.semester)
        if _offering_conflict(
            db, course.id, new_year, new_semester, exclude_id=offering.id
        ):
            raise HTTPException(
                status_code=409,
                detail="Another offering already exists for that course, year and semester.",
            )
        for key, value in changes.items():
            setattr(offering, key, value)

        next_students = offering.students_graded
        next_enrollment = offering.enrollment
        if next_students is not None and next_enrollment is not None and next_students > next_enrollment:
            raise HTTPException(status_code=400, detail="Students graded cannot exceed enrollment.")
        if grades is not None or "students_graded" in changes:
            grades_to_check = grades
            if grades_to_check is None:
                grades_to_check = [
                    {"label": grade.grade_label, "count": grade.count}
                    for grade in offering.grades
                ]
            from ..schemas import GradeCount

            grade_models = [
                GradeCount(**g) if isinstance(g, dict) else g for g in grades_to_check
            ]
            labels = [g.label for g in grade_models]
            if len(labels) != len(set(labels)):
                raise HTTPException(status_code=400, detail="Duplicate grade labels are not allowed.")
            grade_total = sum(g.count for g in grade_models)
            if next_students is not None and grade_total and grade_total != next_students:
                raise HTTPException(
                    status_code=400,
                    detail=(
                        f"Grade counts total {grade_total}, which does not match students "
                        f"graded ({next_students})."
                    ),
                )
            if grades is not None:
                _sync_grades(db, offering, grade_models)
        if instructor_ids is not None:
            professors = _validate_instructors(db, instructor_ids, offering.is_demo)
            _sync_instructors(db, offering, professors)
        db.commit()
        db.refresh(offering)
        db.expire(offering, ["grades", "instructors"])
        result = offering_summary(db, offering)
        result["course_id"] = offering.course_id
        result["course_code"] = offering.course.code
        result["course_title"] = offering.course.title
        return result
    finally:
        db.close()


@router.delete("/offerings/{offering_id}")
def delete_offering(offering_id: int) -> dict[str, str]:
    db: Session = next(get_db())
    try:
        offering = _offering_or_404(db, offering_id)
        db.query(StudentFeedback).filter(StudentFeedback.offering_id == offering.id).update(
            {StudentFeedback.offering_id: None}, synchronize_session=False
        )
        db.delete(offering)
        db.commit()
        return {"status": "deleted"}
    finally:
        db.close()
