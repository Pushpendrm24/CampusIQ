from __future__ import annotations

from datetime import date
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import select

from ..database import SessionLocal
from ..models import Account, Course, PersonalNote, Professor, UserActivity, UserPreference, UserProfile, UserSavedCourse, UserSavedProfessor, UserSchedule
from ..security import require_account

router = APIRouter(prefix="/api/me", tags=["personal-workspace"])


class ProfileUpdate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    department: str = Field(default="", max_length=120)
    program: str = Field(default="", max_length=120)
    roll_number: str = Field(default="", max_length=40)


class ThemeUpdate(BaseModel):
    theme: str = Field(pattern="^(light|dark|system)$")


class NoteCreate(BaseModel):
    title: str = Field(min_length=1, max_length=255)
    content: str = Field(default="", max_length=20000)
    course_id: int | None = None
    professor_id: int | None = None


class NoteUpdate(NoteCreate):
    pass


class ScheduleCreate(BaseModel):
    title: str = Field(min_length=1, max_length=255)
    schedule_date: date
    start_time: str = Field(default="09:00", pattern=r"^\d{2}:\d{2}$")
    end_time: str = Field(default="10:00", pattern=r"^\d{2}:\d{2}$")
    course_code: str | None = Field(default=None, max_length=32)
    notes: str | None = Field(default=None, max_length=4000)


@router.get("")
def dashboard(request: Request) -> dict:
    account, _ = require_account(request)
    db = SessionLocal()
    try:
        profile = db.scalar(select(UserProfile).where(UserProfile.account_id == account.id))
        preference = db.get(UserPreference, account.id)
        courses = db.execute(
            select(Course.id, Course.code, Course.title)
            .join(UserSavedCourse, UserSavedCourse.course_id == Course.id)
            .where(UserSavedCourse.account_id == account.id)
            .order_by(UserSavedCourse.created_at.desc())
        ).all()
        professors = db.execute(
            select(Professor.id, Professor.name, Professor.department)
            .join(UserSavedProfessor, UserSavedProfessor.professor_id == Professor.id)
            .where(UserSavedProfessor.account_id == account.id)
            .order_by(UserSavedProfessor.created_at.desc())
        ).all()
        notes = db.scalars(select(PersonalNote).where(PersonalNote.account_id == account.id).order_by(PersonalNote.updated_at.desc()).limit(5)).all()
        schedule = db.scalars(
            select(UserSchedule).where(UserSchedule.account_id == account.id, UserSchedule.schedule_date >= date.today())
            .order_by(UserSchedule.schedule_date, UserSchedule.start_time).limit(8)
        ).all()
        activity = db.scalars(
            select(UserActivity).where(UserActivity.account_id == account.id)
            .order_by(UserActivity.viewed_at.desc()).limit(8)
        ).all()
        return {
            "id": account.id,
            "email": account.email,
            "name": account.name,
            "role": account.role,
            "profile": {
                "department": profile.department if profile else "",
                "program": profile.program if profile else "",
                "roll_number": profile.roll_number if profile else "",
            },
            "theme": preference.theme if preference else "system",
            "saved_courses": [dict(id=row.id, code=row.code, title=row.title) for row in courses],
            "saved_professors": [dict(id=row.id, name=row.name, department=row.department) for row in professors],
            "notes": [{"id": n.id, "title": n.title, "content": n.content} for n in notes],
            "schedule": [{"id": e.id, "title": e.title, "schedule_date": e.schedule_date.isoformat(), "start_time": e.start_time, "end_time": e.end_time, "course_code": e.course_code} for e in schedule],
            "recent_activity": [{"kind": e.kind, "ref_id": e.ref_id, "label": e.label, "viewed_at": e.viewed_at.isoformat()} for e in activity],
        }
    finally:
        db.close()


@router.put("/profile")
def update_profile(payload: ProfileUpdate, request: Request) -> dict:
    account, _ = require_account(request, csrf=True)
    db = SessionLocal()
    try:
        row = db.scalar(select(UserProfile).where(UserProfile.account_id == account.id))
        if row is None:
            row = UserProfile(account_id=account.id)
            db.add(row)
        db_account = db.get(Account, account.id)
        db_account.name = payload.name.strip()
        row.department = payload.department.strip()
        row.program = payload.program.strip()
        row.roll_number = payload.roll_number.strip()
        db.commit()
        return {"name": db_account.name, "department": row.department, "program": row.program, "roll_number": row.roll_number}
    finally:
        db.close()


@router.put("/preferences")
def update_preferences(payload: ThemeUpdate, request: Request) -> dict:
    account, _ = require_account(request, csrf=True)
    db = SessionLocal()
    try:
        row = db.get(UserPreference, account.id)
        if row is None:
            row = UserPreference(account_id=account.id)
            db.add(row)
        row.theme = payload.theme
        db.commit()
        return {"theme": row.theme}
    finally:
        db.close()


@router.post("/courses/{course_id}", status_code=201)
def save_course(course_id: int, request: Request) -> dict:
    account, _ = require_account(request, csrf=True)
    db = SessionLocal()
    try:
        course = db.get(Course, course_id)
        if course is None or course.is_demo:
            raise HTTPException(status_code=404, detail="Course not found.")
        row = db.scalar(select(UserSavedCourse).where(UserSavedCourse.account_id == account.id, UserSavedCourse.course_id == course_id))
        if row is None:
            db.add(UserSavedCourse(account_id=account.id, course_id=course_id))
            db.commit()
        return {"saved": True}
    finally:
        db.close()


@router.delete("/courses/{course_id}")
def unsave_course(course_id: int, request: Request) -> dict:
    account, _ = require_account(request, csrf=True)
    db = SessionLocal()
    try:
        row = db.scalar(select(UserSavedCourse).where(UserSavedCourse.account_id == account.id, UserSavedCourse.course_id == course_id))
        if row:
            db.delete(row)
            db.commit()
        return {"saved": False}
    finally:
        db.close()


@router.post("/professors/{professor_id}", status_code=201)
def save_professor(professor_id: int, request: Request) -> dict:
    account, _ = require_account(request, csrf=True)
    db = SessionLocal()
    try:
        professor = db.get(Professor, professor_id)
        if professor is None or professor.is_demo:
            raise HTTPException(status_code=404, detail="Professor not found.")
        row = db.scalar(select(UserSavedProfessor).where(UserSavedProfessor.account_id == account.id, UserSavedProfessor.professor_id == professor_id))
        if row is None:
            db.add(UserSavedProfessor(account_id=account.id, professor_id=professor_id))
            db.commit()
        return {"saved": True}
    finally:
        db.close()


@router.delete("/professors/{professor_id}")
def unsave_professor(professor_id: int, request: Request) -> dict:
    account, _ = require_account(request, csrf=True)
    db = SessionLocal()
    try:
        row = db.scalar(select(UserSavedProfessor).where(UserSavedProfessor.account_id == account.id, UserSavedProfessor.professor_id == professor_id))
        if row:
            db.delete(row)
            db.commit()
        return {"saved": False}
    finally:
        db.close()


@router.get("/notes")
def list_notes(request: Request) -> list[dict]:
    account, _ = require_account(request)
    db = SessionLocal()
    try:
        return [
            {"id": n.id, "title": n.title, "content": n.content, "course_id": n.course_id, "professor_id": n.professor_id}
            for n in db.scalars(select(PersonalNote).where(PersonalNote.account_id == account.id).order_by(PersonalNote.updated_at.desc())).all()
        ]
    finally:
        db.close()


@router.post("/notes", status_code=201)
def create_note(payload: NoteCreate, request: Request) -> dict:
    account, _ = require_account(request, csrf=True)
    db = SessionLocal()
    try:
        if payload.course_id is not None:
            course = db.get(Course, payload.course_id)
            if course is None or course.is_demo:
                raise HTTPException(status_code=404, detail="Course not found.")
        if payload.professor_id is not None:
            professor = db.get(Professor, payload.professor_id)
            if professor is None or professor.is_demo:
                raise HTTPException(status_code=404, detail="Professor not found.")
        note = PersonalNote(account_id=account.id, **payload.model_dump())
        db.add(note)
        db.commit()
        db.refresh(note)
        return {"id": note.id, "title": note.title, "content": note.content}
    finally:
        db.close()


@router.put("/notes/{note_id}")
def update_note(note_id: int, payload: NoteUpdate, request: Request) -> dict:
    account, _ = require_account(request, csrf=True)
    db = SessionLocal()
    try:
        note = db.scalar(select(PersonalNote).where(PersonalNote.id == note_id, PersonalNote.account_id == account.id))
        if note is None:
            raise HTTPException(status_code=404, detail="Note not found.")
        for key, value in payload.model_dump().items():
            setattr(note, key, value)
        db.commit()
        return {"id": note.id, "title": note.title, "content": note.content}
    finally:
        db.close()


@router.delete("/notes/{note_id}")
def delete_note(note_id: int, request: Request) -> dict:
    account, _ = require_account(request, csrf=True)
    db = SessionLocal()
    try:
        note = db.scalar(select(PersonalNote).where(PersonalNote.id == note_id, PersonalNote.account_id == account.id))
        if note is None:
            raise HTTPException(status_code=404, detail="Note not found.")
        db.delete(note)
        db.commit()
        return {"status": "deleted"}
    finally:
        db.close()


@router.post("/activity", status_code=201)
def record_activity(payload: dict, request: Request) -> dict:
    account, _ = require_account(request, csrf=True)
    kind = payload.get("kind")
    try:
        ref_id = int(payload.get("ref_id"))
    except (TypeError, ValueError):
        raise HTTPException(status_code=422, detail="A valid academic record is required.")
    db = SessionLocal()
    try:
        if kind == "course":
            target = db.get(Course, ref_id)
            label = f"{target.code} · {target.title}" if target and not target.is_demo else None
        elif kind == "professor":
            target = db.get(Professor, ref_id)
            label = target.name if target and not target.is_demo else None
        else:
            raise HTTPException(status_code=422, detail="Unsupported activity type.")
        if not label:
            raise HTTPException(status_code=404, detail="Academic record not found.")
        db.add(UserActivity(account_id=account.id, kind=kind, ref_id=ref_id, label=label))
        db.commit()
        return {"status": "recorded"}
    finally:
        db.close()


@router.get("/schedule")
def list_schedule(request: Request) -> list[dict]:
    account, _ = require_account(request)
    db = SessionLocal()
    try:
        rows = db.scalars(select(UserSchedule).where(UserSchedule.account_id == account.id).order_by(UserSchedule.schedule_date, UserSchedule.start_time)).all()
        return [{"id": row.id, "title": row.title, "schedule_date": row.schedule_date.isoformat(), "start_time": row.start_time, "end_time": row.end_time, "course_code": row.course_code, "notes": row.notes} for row in rows]
    finally:
        db.close()


@router.post("/schedule", status_code=201)
def create_schedule(payload: ScheduleCreate, request: Request) -> dict:
    account, _ = require_account(request, csrf=True)
    db = SessionLocal()
    try:
        if payload.start_time >= payload.end_time:
            raise HTTPException(status_code=422, detail="Schedule end time must be after the start time.")
        item = UserSchedule(account_id=account.id, **payload.model_dump())
        db.add(item)
        db.commit()
        db.refresh(item)
        return {"id": item.id, "title": item.title, "schedule_date": item.schedule_date.isoformat(), "start_time": item.start_time, "end_time": item.end_time, "course_code": item.course_code, "notes": item.notes}
    finally:
        db.close()


@router.delete("/schedule/{schedule_id}")
def delete_schedule(schedule_id: int, request: Request) -> dict:
    account, _ = require_account(request, csrf=True)
    db = SessionLocal()
    try:
        item = db.scalar(select(UserSchedule).where(UserSchedule.id == schedule_id, UserSchedule.account_id == account.id))
        if item is None:
            raise HTTPException(status_code=404, detail="Schedule item not found.")
        db.delete(item)
        db.commit()
        return {"status": "deleted"}
    finally:
        db.close()
