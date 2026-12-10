from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from typing import Any

from fastapi import APIRouter, HTTPException, Query
from sqlalchemy import or_
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import (
    CourseOffering,
    PlannerBlock,
    PlannerTask,
    PomodoroSession,
    Professor,
    SavedNote,
    StudentFeedback,
    StudySession,
)
from ..schemas import (
    BlockCreate,
    BlockUpdate,
    FeedbackCreate,
    FeedbackUpdate,
    NoteCreate,
    NoteUpdate,
    PomodoroCreate,
    StudySessionCreate,
    TaskCreate,
    TaskUpdate,
)
from .common import iso

router = APIRouter(prefix="/api", tags=["productivity"])


# ---------- notes ----------


def _note_json(note: SavedNote) -> dict[str, Any]:
    return {
        "id": note.id,
        "title": note.title,
        "content": note.content,
        "tags": note.tags,
        "pinned": note.pinned,
        "created_at": iso(note.created_at),
        "updated_at": iso(note.updated_at),
        "excerpt": (note.content or "")[:160],
    }


@router.get("/notes")
def list_notes(q: str | None = None) -> list[dict[str, Any]]:
    db: Session = next(get_db())
    try:
        query = db.query(SavedNote)
        if q:
            term = f"%{q.strip()}%"
            query = query.filter(
                or_(
                    SavedNote.title.ilike(term),
                    SavedNote.content.ilike(term),
                    SavedNote.tags.ilike(term),
                )
            )
        notes = query.order_by(SavedNote.pinned.desc(), SavedNote.updated_at.desc()).all()
        return [_note_json(note) for note in notes]
    finally:
        db.close()


@router.post("/notes", status_code=201)
def create_note(payload: NoteCreate) -> dict[str, Any]:
    db: Session = next(get_db())
    try:
        note = SavedNote(**payload.model_dump())
        db.add(note)
        db.commit()
        db.refresh(note)
        return _note_json(note)
    finally:
        db.close()


@router.put("/notes/{note_id}")
def update_note(note_id: int, payload: NoteUpdate) -> dict[str, Any]:
    db: Session = next(get_db())
    try:
        note = db.get(SavedNote, note_id)
        if not note:
            raise HTTPException(status_code=404, detail="Note not found.")
        for key, value in payload.model_dump(exclude_unset=True).items():
            setattr(note, key, value)
        db.commit()
        db.refresh(note)
        return _note_json(note)
    finally:
        db.close()


@router.delete("/notes/{note_id}")
def delete_note(note_id: int) -> dict[str, str]:
    db: Session = next(get_db())
    try:
        note = db.get(SavedNote, note_id)
        if not note:
            raise HTTPException(status_code=404, detail="Note not found.")
        db.delete(note)
        db.commit()
        return {"status": "deleted"}
    finally:
        db.close()


# ---------- tasks ----------


def _task_json(task: PlannerTask) -> dict[str, Any]:
    today = date.today()
    days_left = (task.due_date - today).days if task.due_date else None
    return {
        "id": task.id,
        "title": task.title,
        "description": task.description,
        "category": task.category,
        "course_code": task.course_code,
        "due_date": task.due_date.isoformat() if task.due_date else None,
        "due_time": task.due_time,
        "priority": task.priority,
        "done": task.done,
        "completed_at": iso(task.completed_at),
        "created_at": iso(task.created_at),
        "updated_at": iso(task.updated_at),
        "days_left": days_left,
    }


@router.get("/tasks")
def list_tasks(
    category: str | None = None,
    done: bool | None = None,
    q: str | None = None,
    start: date | None = None,
    end: date | None = None,
) -> list[dict[str, Any]]:
    db: Session = next(get_db())
    try:
        query = db.query(PlannerTask)
        if category:
            query = query.filter(PlannerTask.category == category)
        if done is not None:
            query = query.filter(PlannerTask.done.is_(done))
        if start:
            query = query.filter(PlannerTask.due_date >= start)
        if end:
            query = query.filter(PlannerTask.due_date <= end)
        if q:
            term = f"%{q.strip()}%"
            query = query.filter(
                or_(
                    PlannerTask.title.ilike(term),
                    PlannerTask.description.ilike(term),
                    PlannerTask.course_code.ilike(term),
                )
            )
        tasks = query.all()
        tasks.sort(
            key=lambda task: (
                task.done,
                task.due_date is None,
                task.due_date or date.max,
                task.priority != "high",
            )
        )
        return [_task_json(task) for task in tasks]
    finally:
        db.close()


@router.post("/tasks", status_code=201)
def create_task(payload: TaskCreate) -> dict[str, Any]:
    db: Session = next(get_db())
    try:
        task = PlannerTask(**payload.model_dump())
        if task.done:
            task.completed_at = datetime.now(timezone.utc)
        db.add(task)
        db.commit()
        db.refresh(task)
        return _task_json(task)
    finally:
        db.close()


@router.put("/tasks/{task_id}")
def update_task(task_id: int, payload: TaskUpdate) -> dict[str, Any]:
    db: Session = next(get_db())
    try:
        task = db.get(PlannerTask, task_id)
        if not task:
            raise HTTPException(status_code=404, detail="Task not found.")
        changes = payload.model_dump(exclude_unset=True)
        if "done" in changes and changes["done"] != task.done:
            task.completed_at = datetime.now(timezone.utc) if changes["done"] else None
        for key, value in changes.items():
            setattr(task, key, value)
        db.commit()
        db.refresh(task)
        return _task_json(task)
    finally:
        db.close()


@router.delete("/tasks/{task_id}")
def delete_task(task_id: int) -> dict[str, str]:
    db: Session = next(get_db())
    try:
        task = db.get(PlannerTask, task_id)
        if not task:
            raise HTTPException(status_code=404, detail="Task not found.")
        db.delete(task)
        db.commit()
        return {"status": "deleted"}
    finally:
        db.close()


# ---------- planner blocks ----------


def _block_json(block: PlannerBlock) -> dict[str, Any]:
    return {
        "id": block.id,
        "title": block.title,
        "block_date": block.block_date.isoformat(),
        "start_time": block.start_time,
        "end_time": block.end_time,
        "category": block.category,
        "color": block.color,
    }


@router.get("/blocks")
def list_blocks(
    start: date | None = None,
    end: date | None = None,
) -> list[dict[str, Any]]:
    db: Session = next(get_db())
    try:
        query = db.query(PlannerBlock)
        if start:
            query = query.filter(PlannerBlock.block_date >= start)
        if end:
            query = query.filter(PlannerBlock.block_date <= end)
        blocks = query.order_by(PlannerBlock.block_date, PlannerBlock.start_time).all()
        return [_block_json(block) for block in blocks]
    finally:
        db.close()


@router.post("/blocks", status_code=201)
def create_block(payload: BlockCreate) -> dict[str, Any]:
    db: Session = next(get_db())
    try:
        block = PlannerBlock(**payload.model_dump())
        db.add(block)
        db.commit()
        db.refresh(block)
        return _block_json(block)
    finally:
        db.close()


@router.put("/blocks/{block_id}")
def update_block(block_id: int, payload: BlockUpdate) -> dict[str, Any]:
    db: Session = next(get_db())
    try:
        block = db.get(PlannerBlock, block_id)
        if not block:
            raise HTTPException(status_code=404, detail="Planner block not found.")
        for key, value in payload.model_dump(exclude_unset=True).items():
            setattr(block, key, value)
        db.commit()
        db.refresh(block)
        return _block_json(block)
    finally:
        db.close()


@router.delete("/blocks/{block_id}")
def delete_block(block_id: int) -> dict[str, str]:
    db: Session = next(get_db())
    try:
        block = db.get(PlannerBlock, block_id)
        if not block:
            raise HTTPException(status_code=404, detail="Planner block not found.")
        db.delete(block)
        db.commit()
        return {"status": "deleted"}
    finally:
        db.close()


# ---------- feedback ----------


def _feedback_json(feedback: StudentFeedback) -> dict[str, Any]:
    return {
        "id": feedback.id,
        "offering_id": feedback.offering_id,
        "professor_id": feedback.professor_id,
        "course_code": feedback.course_code,
        "professor_name": feedback.professor_name,
        "title": feedback.title,
        "personal_notes": feedback.personal_notes,
        "difficulty": feedback.difficulty,
        "workload_hours": feedback.workload_hours,
        "recommendation": feedback.recommendation,
        "created_at": iso(feedback.created_at),
        "updated_at": iso(feedback.updated_at),
        "is_private": True,
    }


@router.get("/feedback")
def list_feedback(
    course_code: str | None = None,
    professor_id: int | None = None,
    offering_id: int | None = None,
) -> list[dict[str, Any]]:
    db: Session = next(get_db())
    try:
        query = db.query(StudentFeedback)
        if course_code:
            query = query.filter(StudentFeedback.course_code == course_code)
        if professor_id:
            query = query.filter(StudentFeedback.professor_id == professor_id)
        if offering_id:
            query = query.filter(StudentFeedback.offering_id == offering_id)
        rows = query.order_by(StudentFeedback.updated_at.desc()).all()
        return [_feedback_json(row) for row in rows]
    finally:
        db.close()


@router.post("/feedback", status_code=201)
def create_feedback(payload: FeedbackCreate) -> dict[str, Any]:
    db: Session = next(get_db())
    try:
        data = payload.model_dump()
        if payload.offering_id:
            offering = db.get(CourseOffering, payload.offering_id)
            if not offering:
                raise HTTPException(status_code=404, detail="Course offering not found.")
            data.setdefault("course_code", offering.course.code)
        if payload.professor_id:
            professor = db.get(Professor, payload.professor_id)
            if not professor:
                raise HTTPException(status_code=404, detail="Professor not found.")
            data.setdefault("professor_name", professor.name)
        feedback = StudentFeedback(**data)
        db.add(feedback)
        db.commit()
        db.refresh(feedback)
        return _feedback_json(feedback)
    finally:
        db.close()


@router.put("/feedback/{feedback_id}")
def update_feedback(feedback_id: int, payload: FeedbackUpdate) -> dict[str, Any]:
    db: Session = next(get_db())
    try:
        feedback = db.get(StudentFeedback, feedback_id)
        if not feedback:
            raise HTTPException(status_code=404, detail="Feedback note not found.")
        for key, value in payload.model_dump(exclude_unset=True).items():
            setattr(feedback, key, value)
        db.commit()
        db.refresh(feedback)
        return _feedback_json(feedback)
    finally:
        db.close()


@router.delete("/feedback/{feedback_id}")
def delete_feedback(feedback_id: int) -> dict[str, str]:
    db: Session = next(get_db())
    try:
        feedback = db.get(StudentFeedback, feedback_id)
        if not feedback:
            raise HTTPException(status_code=404, detail="Feedback note not found.")
        db.delete(feedback)
        db.commit()
        return {"status": "deleted"}
    finally:
        db.close()


# ---------- study tracker ----------


@router.get("/study-sessions")
def list_study_sessions(days: int = Query(90, ge=1, le=3650)) -> dict[str, Any]:
    db: Session = next(get_db())
    try:
        cutoff = date.today() - timedelta(days=days)
        rows = (
            db.query(StudySession)
            .filter(StudySession.session_date >= cutoff)
            .order_by(StudySession.session_date.desc(), StudySession.created_at.desc())
            .all()
        )
        by_day: dict[str, int] = {}
        by_subject: dict[str, int] = {}
        for row in rows:
            key = row.session_date.isoformat()
            by_day[key] = by_day.get(key, 0) + row.minutes
            subject = row.course_code or row.subject
            by_subject[subject] = by_subject.get(subject, 0) + row.minutes
        today_total = by_day.get(date.today().isoformat(), 0)
        week_start = date.today() - timedelta(days=6)
        week_total = sum(
            minutes for day, minutes in by_day.items() if date.fromisoformat(day) >= week_start
        )
        chart = []
        for offset in range(days - 1, -1, -1):
            day = (date.today() - timedelta(days=offset)).isoformat()
            chart.append({"date": day, "minutes": by_day.get(day, 0)})
        return {
            "items": [
                {
                    "id": row.id,
                    "subject": row.subject,
                    "course_code": row.course_code,
                    "minutes": row.minutes,
                    "session_date": row.session_date.isoformat(),
                    "notes": row.notes,
                    "created_at": iso(row.created_at),
                }
                for row in rows
            ],
            "summary": {
                "today_minutes": today_total,
                "week_minutes": week_total,
                "period_minutes": sum(by_day.values()),
                "session_count": len(rows),
                "streak_days": _study_streak(by_day),
            },
            "chart": chart[-90:],
            "by_subject": [
                {"subject": subject, "minutes": minutes}
                for subject, minutes in sorted(by_subject.items(), key=lambda item: -item[1])
            ],
        }
    finally:
        db.close()


def _study_streak(by_day: dict[str, int]) -> int:
    streak = 0
    day = date.today()
    if not by_day.get(day.isoformat()):
        day -= timedelta(days=1)
    while by_day.get(day.isoformat(), 0) > 0:
        streak += 1
        day -= timedelta(days=1)
    return streak


@router.post("/study-sessions", status_code=201)
def create_study_session(payload: StudySessionCreate) -> dict[str, Any]:
    db: Session = next(get_db())
    try:
        session = StudySession(**payload.model_dump())
        db.add(session)
        db.commit()
        db.refresh(session)
        return {
            "id": session.id,
            "subject": session.subject,
            "minutes": session.minutes,
            "session_date": session.session_date.isoformat(),
        }
    finally:
        db.close()


@router.delete("/study-sessions/{session_id}")
def delete_study_session(session_id: int) -> dict[str, str]:
    db = next(get_db())
    try:
        session = db.get(StudySession, session_id)
        if not session:
            raise HTTPException(status_code=404, detail="Study session not found.")
        db.delete(session)
        db.commit()
        return {"status": "deleted"}
    finally:
        db.close()


# ---------- pomodoro ----------


@router.get("/pomodoro")
def pomodoro_stats() -> dict[str, Any]:
    db = next(get_db())
    try:
        sessions = (
            db.query(PomodoroSession).order_by(PomodoroSession.completed_at.desc()).all()
        )
        today = date.today()
        week_start = today - timedelta(days=6)
        today_sessions = [
            s for s in sessions if s.completed_at.date() == today
        ]
        week_sessions = [
            s for s in sessions if s.completed_at.date() >= week_start
        ]
        return {
            "items": [
                {
                    "id": s.id,
                    "label": s.label,
                    "minutes": s.minutes,
                    "completed_at": iso(s.completed_at),
                }
                for s in sessions[:30]
            ],
            "summary": {
                "today_count": len(today_sessions),
                "today_minutes": sum(s.minutes for s in today_sessions),
                "week_count": len(week_sessions),
                "week_minutes": sum(s.minutes for s in week_sessions),
                "total_count": len(sessions),
            },
        }
    finally:
        db.close()


@router.post("/pomodoro", status_code=201)
def log_pomodoro(payload: PomodoroCreate) -> dict[str, Any]:
    db = next(get_db())
    try:
        session = PomodoroSession(**payload.model_dump())
        db.add(session)
        db.commit()
        db.refresh(session)
        return {
            "id": session.id,
            "label": session.label,
            "minutes": session.minutes,
            "completed_at": iso(session.completed_at),
        }
    finally:
        db.close()


@router.delete("/pomodoro/{session_id}")
def delete_pomodoro(session_id: int) -> dict[str, str]:
    db = next(get_db())
    try:
        session = db.get(PomodoroSession, session_id)
        if not session:
            raise HTTPException(status_code=404, detail="Pomodoro session not found.")
        db.delete(session)
        db.commit()
        return {"status": "deleted"}
    finally:
        db.close()
