from __future__ import annotations

from datetime import date, datetime, timezone

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .database import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class TimestampMixin:
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, onupdate=utcnow)


class Course(Base, TimestampMixin):
    __tablename__ = "courses"
    __table_args__ = (UniqueConstraint("code", "is_demo", name="uq_course_code_mode"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    code: Mapped[str] = mapped_column(String(32), index=True)
    title: Mapped[str] = mapped_column(String(255))
    department: Mapped[str | None] = mapped_column(String(120), nullable=True, index=True)
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)

    offerings: Mapped[list[CourseOffering]] = relationship(
        back_populates="course", cascade="all, delete-orphan"
    )


class Professor(Base, TimestampMixin):
    __tablename__ = "professors"
    __table_args__ = (UniqueConstraint("name", "is_demo", name="uq_professor_name_mode"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(255), index=True)
    department: Mapped[str | None] = mapped_column(String(120), nullable=True)
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)

    offering_links: Mapped[list[OfferingInstructor]] = relationship(
        back_populates="professor", cascade="all, delete-orphan"
    )


class ImportBatch(Base):
    __tablename__ = "import_batches"

    id: Mapped[int] = mapped_column(primary_key=True)
    filename: Mapped[str] = mapped_column(String(255))
    import_type: Mapped[str] = mapped_column(String(40), default="offerings")
    status: Mapped[str] = mapped_column(String(30), default="completed")
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False)
    rows_total: Mapped[int] = mapped_column(Integer, default=0)
    rows_imported: Mapped[int] = mapped_column(Integer, default=0)
    rows_updated: Mapped[int] = mapped_column(Integer, default=0)
    rows_skipped: Mapped[int] = mapped_column(Integer, default=0)
    rows_failed: Mapped[int] = mapped_column(Integer, default=0)
    mapping_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    summary_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    undo_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    reverted_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)


class CourseOffering(Base, TimestampMixin):
    __tablename__ = "course_offerings"
    __table_args__ = (
        UniqueConstraint("course_id", "academic_year", "semester", name="uq_offering_term"),
        CheckConstraint(
            "semester IN ('Odd','Even','Summer')", name="ck_offering_semester"
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    course_id: Mapped[int] = mapped_column(
        ForeignKey("courses.id", ondelete="CASCADE"), index=True
    )
    academic_year: Mapped[str] = mapped_column(String(16), index=True)
    semester: Mapped[str] = mapped_column(String(10), index=True)
    enrollment: Mapped[int | None] = mapped_column(Integer, nullable=True)
    students_graded: Mapped[int | None] = mapped_column(Integer, nullable=True)
    agp: Mapped[float | None] = mapped_column(Float, nullable=True)
    source: Mapped[str] = mapped_column(String(255), default="Manual entry")
    verification_status: Mapped[str] = mapped_column(String(20), default="unverified")
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    import_batch_id: Mapped[int | None] = mapped_column(
        ForeignKey("import_batches.id", ondelete="SET NULL"), nullable=True
    )
    imported_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)

    course: Mapped[Course] = relationship(back_populates="offerings")
    instructors: Mapped[list[OfferingInstructor]] = relationship(
        back_populates="offering", cascade="all, delete-orphan"
    )
    grades: Mapped[list[GradeDistribution]] = relationship(
        back_populates="offering", cascade="all, delete-orphan"
    )


class OfferingInstructor(Base):
    __tablename__ = "offering_instructors"
    __table_args__ = (UniqueConstraint("offering_id", "professor_id", name="uq_offering_prof"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    offering_id: Mapped[int] = mapped_column(
        ForeignKey("course_offerings.id", ondelete="CASCADE"), index=True
    )
    professor_id: Mapped[int] = mapped_column(
        ForeignKey("professors.id", ondelete="CASCADE"), index=True
    )

    offering: Mapped[CourseOffering] = relationship(back_populates="instructors")
    professor: Mapped[Professor] = relationship(back_populates="offering_links")


class GradeDistribution(Base):
    __tablename__ = "grade_distributions"
    __table_args__ = (
        UniqueConstraint("offering_id", "grade_label", name="uq_offering_grade"),
        CheckConstraint("count >= 0", name="ck_grade_count_nonnegative"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    offering_id: Mapped[int] = mapped_column(
        ForeignKey("course_offerings.id", ondelete="CASCADE"), index=True
    )
    grade_label: Mapped[str] = mapped_column(String(16))
    count: Mapped[int] = mapped_column(Integer, default=0)

    offering: Mapped[CourseOffering] = relationship(back_populates="grades")


class StudentFeedback(Base, TimestampMixin):
    """Private notes authored by the single local user. Never presented as official ratings."""

    __tablename__ = "student_feedback"

    id: Mapped[int] = mapped_column(primary_key=True)
    offering_id: Mapped[int | None] = mapped_column(
        ForeignKey("course_offerings.id", ondelete="SET NULL"), nullable=True, index=True
    )
    professor_id: Mapped[int | None] = mapped_column(
        ForeignKey("professors.id", ondelete="SET NULL"), nullable=True, index=True
    )
    course_code: Mapped[str | None] = mapped_column(String(32), nullable=True)
    professor_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    title: Mapped[str] = mapped_column(String(255), default="Personal note")
    personal_notes: Mapped[str] = mapped_column(Text, default="")
    difficulty: Mapped[int | None] = mapped_column(Integer, nullable=True)
    workload_hours: Mapped[float | None] = mapped_column(Float, nullable=True)
    recommendation: Mapped[str | None] = mapped_column(Text, nullable=True)


class UserSetting(Base, TimestampMixin):
    __tablename__ = "user_settings"

    key: Mapped[str] = mapped_column(String(80), primary_key=True)
    value: Mapped[dict | list | str | int | float | bool | None] = mapped_column(JSON)


class AdminSession(Base):
    __tablename__ = "admin_sessions"

    id: Mapped[int] = mapped_column(primary_key=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    csrf_token: Mapped[str] = mapped_column(String(64))
    auth_fingerprint: Mapped[str] = mapped_column(String(64), index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class Account(Base, TimestampMixin):
    """Public CampusIQ account. Roles are assigned only by trusted server code."""

    __tablename__ = "accounts"
    __table_args__ = (CheckConstraint("role = 'USER'", name="ck_public_account_role"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    email: Mapped[str] = mapped_column(String(320), unique=True, index=True)
    password_hash: Mapped[str] = mapped_column(String(255))
    role: Mapped[str] = mapped_column(String(16), default="USER")
    is_verified: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    name: Mapped[str] = mapped_column(String(120), default="")


class AccountSession(Base):
    __tablename__ = "account_sessions"

    id: Mapped[int] = mapped_column(primary_key=True)
    account_id: Mapped[int] = mapped_column(ForeignKey("accounts.id", ondelete="CASCADE"), index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    csrf_token: Mapped[str] = mapped_column(String(64))
    expires_at: Mapped[datetime] = mapped_column(DateTime, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class AccountToken(Base):
    __tablename__ = "account_tokens"

    id: Mapped[int] = mapped_column(primary_key=True)
    account_id: Mapped[int] = mapped_column(ForeignKey("accounts.id", ondelete="CASCADE"), index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    purpose: Mapped[str] = mapped_column(String(24), index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class UserProfile(Base, TimestampMixin):
    __tablename__ = "user_profiles"

    id: Mapped[int] = mapped_column(primary_key=True)
    account_id: Mapped[int] = mapped_column(ForeignKey("accounts.id", ondelete="CASCADE"), unique=True, index=True)
    department: Mapped[str] = mapped_column(String(120), default="")
    program: Mapped[str] = mapped_column(String(120), default="")
    roll_number: Mapped[str] = mapped_column(String(40), default="")


class UserSavedCourse(Base):
    __tablename__ = "user_saved_courses"
    __table_args__ = (UniqueConstraint("account_id", "course_id", name="uq_user_saved_course"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    account_id: Mapped[int] = mapped_column(ForeignKey("accounts.id", ondelete="CASCADE"), index=True)
    course_id: Mapped[int] = mapped_column(ForeignKey("courses.id", ondelete="CASCADE"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class UserSavedProfessor(Base):
    __tablename__ = "user_saved_professors"
    __table_args__ = (UniqueConstraint("account_id", "professor_id", name="uq_user_saved_professor"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    account_id: Mapped[int] = mapped_column(ForeignKey("accounts.id", ondelete="CASCADE"), index=True)
    professor_id: Mapped[int] = mapped_column(ForeignKey("professors.id", ondelete="CASCADE"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class PersonalNote(Base, TimestampMixin):
    __tablename__ = "personal_notes"

    id: Mapped[int] = mapped_column(primary_key=True)
    account_id: Mapped[int] = mapped_column(ForeignKey("accounts.id", ondelete="CASCADE"), index=True)
    title: Mapped[str] = mapped_column(String(255))
    content: Mapped[str] = mapped_column(Text, default="")
    course_id: Mapped[int | None] = mapped_column(ForeignKey("courses.id", ondelete="SET NULL"), nullable=True)
    professor_id: Mapped[int | None] = mapped_column(ForeignKey("professors.id", ondelete="SET NULL"), nullable=True)


class UserPreference(Base):
    __tablename__ = "user_preferences"

    account_id: Mapped[int] = mapped_column(ForeignKey("accounts.id", ondelete="CASCADE"), primary_key=True)
    theme: Mapped[str] = mapped_column(String(16), default="system")


class UserSchedule(Base, TimestampMixin):
    __tablename__ = "user_schedules"

    id: Mapped[int] = mapped_column(primary_key=True)
    account_id: Mapped[int] = mapped_column(ForeignKey("accounts.id", ondelete="CASCADE"), index=True)
    title: Mapped[str] = mapped_column(String(255))
    schedule_date: Mapped[date] = mapped_column(Date, index=True)
    start_time: Mapped[str] = mapped_column(String(10), default="09:00")
    end_time: Mapped[str] = mapped_column(String(10), default="10:00")
    course_code: Mapped[str | None] = mapped_column(String(32), nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)


class UserActivity(Base):
    __tablename__ = "user_activity"

    id: Mapped[int] = mapped_column(primary_key=True)
    account_id: Mapped[int] = mapped_column(ForeignKey("accounts.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(20))
    ref_id: Mapped[int] = mapped_column(Integer)
    label: Mapped[str] = mapped_column(String(255))
    viewed_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, index=True)


class SavedNote(Base, TimestampMixin):
    __tablename__ = "saved_notes"

    id: Mapped[int] = mapped_column(primary_key=True)
    title: Mapped[str] = mapped_column(String(255))
    content: Mapped[str] = mapped_column(Text, default="")
    tags: Mapped[str | None] = mapped_column(String(255), nullable=True)
    pinned: Mapped[bool] = mapped_column(Boolean, default=False)


class PlannerTask(Base, TimestampMixin):
    __tablename__ = "planner_tasks"

    id: Mapped[int] = mapped_column(primary_key=True)
    title: Mapped[str] = mapped_column(String(255))
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    category: Mapped[str] = mapped_column(String(20), default="task", index=True)
    course_code: Mapped[str | None] = mapped_column(String(32), nullable=True)
    due_date: Mapped[date | None] = mapped_column(Date, nullable=True, index=True)
    due_time: Mapped[str | None] = mapped_column(String(10), nullable=True)
    priority: Mapped[str] = mapped_column(String(10), default="medium")
    done: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)


class PlannerBlock(Base, TimestampMixin):
    __tablename__ = "planner_blocks"

    id: Mapped[int] = mapped_column(primary_key=True)
    title: Mapped[str] = mapped_column(String(255))
    block_date: Mapped[date] = mapped_column(Date, index=True)
    start_time: Mapped[str] = mapped_column(String(10), default="09:00")
    end_time: Mapped[str] = mapped_column(String(10), default="10:00")
    category: Mapped[str] = mapped_column(String(20), default="study")
    color: Mapped[str | None] = mapped_column(String(16), nullable=True)


class StudySession(Base):
    __tablename__ = "study_sessions"

    id: Mapped[int] = mapped_column(primary_key=True)
    subject: Mapped[str] = mapped_column(String(255))
    course_code: Mapped[str | None] = mapped_column(String(32), nullable=True)
    minutes: Mapped[int] = mapped_column(Integer, default=30)
    session_date: Mapped[date] = mapped_column(Date, index=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class AttendanceCourse(Base, TimestampMixin):
    __tablename__ = "attendance_courses"

    id: Mapped[int] = mapped_column(primary_key=True)
    course_code: Mapped[str] = mapped_column(String(32))
    course_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    held: Mapped[int] = mapped_column(Integer, default=0)
    attended: Mapped[int] = mapped_column(Integer, default=0)
    target_percentage: Mapped[float] = mapped_column(Float, default=80.0)


class TimetableEntry(Base, TimestampMixin):
    __tablename__ = "timetable_entries"

    id: Mapped[int] = mapped_column(primary_key=True)
    day: Mapped[str] = mapped_column(String(10))  # Mon..Sun
    start_time: Mapped[str] = mapped_column(String(10))
    end_time: Mapped[str] = mapped_column(String(10))
    course_code: Mapped[str] = mapped_column(String(32))
    course_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    location: Mapped[str | None] = mapped_column(String(120), nullable=True)
    kind: Mapped[str] = mapped_column(String(20), default="lecture")


class SemesterRecord(Base, TimestampMixin):
    __tablename__ = "semester_records"

    id: Mapped[int] = mapped_column(primary_key=True)
    academic_year: Mapped[str] = mapped_column(String(16))
    semester: Mapped[str] = mapped_column(String(10))
    course_code: Mapped[str] = mapped_column(String(32))
    course_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    credits: Mapped[float] = mapped_column(Float, default=9.0)
    grade: Mapped[str] = mapped_column(String(16))
    include_in_cpi: Mapped[bool] = mapped_column(Boolean, default=True)


class PlannedCourse(Base, TimestampMixin):
    __tablename__ = "planned_courses"

    id: Mapped[int] = mapped_column(primary_key=True)
    term: Mapped[str] = mapped_column(String(40))
    course_code: Mapped[str] = mapped_column(String(32))
    course_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    credits: Mapped[float] = mapped_column(Float, default=9.0)
    category: Mapped[str] = mapped_column(String(40), default="core")
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)


class PomodoroSession(Base):
    __tablename__ = "pomodoro_sessions"

    id: Mapped[int] = mapped_column(primary_key=True)
    label: Mapped[str] = mapped_column(String(255), default="Focus session")
    minutes: Mapped[int] = mapped_column(Integer, default=25)
    completed_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class SavedCalculation(Base, TimestampMixin):
    __tablename__ = "saved_calculations"

    id: Mapped[int] = mapped_column(primary_key=True)
    kind: Mapped[str] = mapped_column(String(40), index=True)
    title: Mapped[str] = mapped_column(String(255))
    inputs: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    result: Mapped[dict | None] = mapped_column(JSON, nullable=True)


class RecentSearch(Base):
    __tablename__ = "recent_searches"

    id: Mapped[int] = mapped_column(primary_key=True)
    query: Mapped[str] = mapped_column(String(255), unique=True)
    searched_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class RecentView(Base):
    __tablename__ = "recent_views"
    __table_args__ = (UniqueConstraint("kind", "ref_id", name="uq_view_ref"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    kind: Mapped[str] = mapped_column(String(20))
    ref_id: Mapped[int] = mapped_column(Integer)
    label: Mapped[str] = mapped_column(String(255))
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    viewed_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
