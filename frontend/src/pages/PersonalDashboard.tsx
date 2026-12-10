import { BookOpen, GraduationCap, NotebookPen, Users } from "lucide-react";
import { Link } from "react-router-dom";
import { Card, PageHeader } from "../components/ui";
import { useApi } from "../lib/hooks";

interface PersonalData {
  name: string;
  email: string;
  profile: { department: string; program: string; roll_number: string };
  saved_courses: { id: number; code: string; title: string }[];
  saved_professors: { id: number; name: string; department: string | null }[];
  notes: { id: number; title: string; content: string }[];
  schedule: { id: number; title: string; schedule_date: string; start_time: string; end_time: string; course_code: string | null }[];
  recent_activity: { kind: string; ref_id: number; label: string; viewed_at: string }[];
}

export function PersonalDashboard() {
  const { data, loading, error } = useApi<PersonalData>("/api/me");
  if (loading && !data) return <div className="py-12 text-center text-sm text-muted">Loading your workspace…</div>;
  if (error || !data) return <p role="alert" className="text-sm text-red-600">{error ?? "Could not load your dashboard."}</p>;
  const firstName = data.name.trim().split(/\s+/)[0] || "there";
  return (
    <div className="space-y-6 animate-fade-in">
      <PageHeader eyebrow="Your CampusIQ" title={`Welcome back, ${firstName}`} description="Your academic workspace, shaped around what you save." />
      <div className="grid gap-4 sm:grid-cols-3">
        <Card className="p-4"><div className="flex items-center gap-3"><BookOpen className="text-sky" size={19}/><div><p className="text-xs text-muted">Saved courses</p><p className="text-xl font-semibold text-ink">{data.saved_courses.length}</p></div></div></Card>
        <Card className="p-4"><div className="flex items-center gap-3"><Users className="text-sky" size={19}/><div><p className="text-xs text-muted">Saved professors</p><p className="text-xl font-semibold text-ink">{data.saved_professors.length}</p></div></div></Card>
        <Card className="p-4"><div className="flex items-center gap-3"><NotebookPen className="text-sky" size={19}/><div><p className="text-xs text-muted">Personal notes</p><p className="text-xl font-semibold text-ink">{data.notes.length}</p></div></div></Card>
      </div>
      {data.saved_courses.length === 0 && data.saved_professors.length === 0 && data.notes.length === 0 && data.schedule.length === 0 ? (
        <Card className="flex flex-col items-center px-6 py-12 text-center">
          <span className="mb-4 rounded-2xl bg-electric/10 p-3 text-sky"><GraduationCap size={24}/></span>
          <h2 className="text-lg font-semibold text-ink">Make CampusIQ yours</h2>
          <p className="mt-2 max-w-md text-sm leading-6 text-muted">Save courses and professors as you explore, then return here for your personal academic dashboard.</p>
          <div className="mt-5 flex gap-3"><Link className="rounded-xl bg-electric px-4 py-2 text-sm font-medium text-white" to="/courses">Explore courses</Link><Link className="rounded-xl border border-line px-4 py-2 text-sm font-medium text-ink" to="/professors">Browse professors</Link></div>
        </Card>
      ) : null}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="p-5">
          <h2 className="font-semibold text-ink">Saved courses</h2>
          {data.saved_courses.length ? <ul className="mt-3 divide-y divide-line">{data.saved_courses.map((course) => <li key={course.id} className="py-3"><Link className="font-medium text-ink hover:text-sky" to={`/courses/${course.id}`}>{course.code}</Link><p className="mt-0.5 text-sm text-muted">{course.title}</p></li>)}</ul> : <p className="mt-3 text-sm text-muted">Your saved courses will appear here.</p>}
        </Card>
        <Card className="p-5">
          <h2 className="font-semibold text-ink">Saved professors</h2>
          {data.saved_professors.length ? <ul className="mt-3 divide-y divide-line">{data.saved_professors.map((professor) => <li key={professor.id} className="py-3"><Link className="font-medium text-ink hover:text-sky" to={`/professors/${professor.id}`}>{professor.name}</Link><p className="mt-0.5 text-sm text-muted">{professor.department || "Department not listed"}</p></li>)}</ul> : <p className="mt-3 text-sm text-muted">Your saved professors will appear here.</p>}
        </Card>
      </div>
      <Card className="p-5">
        <h2 className="font-semibold text-ink">Recent notes</h2>
        {data.notes.length ? <ul className="mt-2 divide-y divide-line">{data.notes.map((note) => <li key={note.id} className="py-3"><p className="font-medium text-ink">{note.title}</p><p className="mt-1 line-clamp-2 text-sm text-muted">{note.content}</p></li>)}</ul> : <p className="mt-3 text-sm text-muted">Your personal notes are private to your account.</p>}
      </Card>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="p-5">
          <h2 className="font-semibold text-ink">Upcoming schedule</h2>
          {data.schedule.length ? <ul className="mt-2 divide-y divide-line">{data.schedule.map((item) => <li key={item.id} className="flex justify-between gap-3 py-3"><div><p className="font-medium text-ink">{item.title}</p><p className="text-sm text-muted">{item.course_code || "Study plan"}</p></div><p className="shrink-0 text-xs text-muted">{item.schedule_date} · {item.start_time}</p></li>)}</ul> : <p className="mt-3 text-sm text-muted">Add personal study blocks in your preferences.</p>}
        </Card>
        <Card className="p-5">
          <h2 className="font-semibold text-ink">Recently viewed</h2>
          {data.recent_activity.length ? <ul className="mt-2 divide-y divide-line">{data.recent_activity.map((item, index) => <li key={`${item.kind}-${item.ref_id}-${index}`} className="py-3"><Link className="font-medium text-ink hover:text-sky" to={`/${item.kind === "course" ? "courses" : "professors"}/${item.ref_id}`}>{item.label}</Link></li>)}</ul> : <p className="mt-3 text-sm text-muted">Academic records you open will appear here.</p>}
        </Card>
      </div>
    </div>
  );
}
