import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  BookMarked,
  CalendarCheck2,
  CalendarDays,
  Clock3,
  GraduationCap,
  Layers3,
  MapPin,
  Pencil,
  Plus,
  Trash2,
  TrendingUp,
  Users,
} from "lucide-react";
import { api } from "../lib/api";
import { useApi } from "../lib/hooks";
import { useConfirm, useToast } from "../lib/contexts";
import type {
  AttendanceData,
  GradeScaleItem,
  PlannedCourseData,
  SemesterData,
  SemesterRecordRow,
  TimetableRow,
} from "../lib/types";
import { formatInteger, formatNumber } from "../lib/utils";
import {
  Badge,
  Button,
  Card,
  Disclaimer,
  EmptyState,
  ErrorState,
  Field,
  InlineNote,
  LoadingState,
  Modal,
  PageHeader,
  ProgressBar,
  SectionHeading,
  SelectInput,
  StatCard,
  Tabs,
  TextArea,
  TextInput,
} from "../components/ui";

type Tab = "planned" | "timetable" | "attendance" | "records";

const TABS: { id: Tab; label: string; icon: ReactNode }[] = [
  { id: "planned", label: "Planned courses", icon: <BookMarked size={14} /> },
  { id: "timetable", label: "Timetable", icon: <CalendarDays size={14} /> },
  { id: "attendance", label: "Attendance", icon: <CalendarCheck2 size={14} /> },
  { id: "records", label: "Semester records", icon: <GraduationCap size={14} /> },
];

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

export function StudentTools() {
  const [tab, setTab] = useState<Tab>(() => {
    const requested = new URLSearchParams(window.location.search).get("tab");
    return TABS.some((item) => item.id === requested) ? requested as Tab : "planned";
  });
  const scale = useApi<{ grade_scale: GradeScaleItem[] }>("/api/academic/scale");

  return (
    <div className="space-y-5 animate-fade-in">
      <PageHeader
        eyebrow="IITK student tools"
        title="Plan, track and verify"
        description="Plan courses, build a timetable, track attendance and calculate your record. Visitor entries are saved only in this browser and never change CampusIQ academic records."
      />

      <Tabs items={TABS} active={tab} onChange={setTab} />

      {tab === "planned" ? <PlannedCourses /> : null}
      {tab === "timetable" ? <Timetable /> : null}
      {tab === "attendance" ? <Attendance /> : null}
      {tab === "records" ? (
        <SemesterRecords gradeScale={scale.data?.grade_scale ?? []} />
      ) : null}
    </div>
  );
}

// ----------------------------- planned courses -----------------------------

function PlannedCourses() {
  const { notify } = useToast();
  const { confirm } = useConfirm();
  const data = useApi<PlannedCourseData>("/api/planned-courses");
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<PlannedCourseData["items"][number] | null>(null);

  const remove = async (id: number, code: string) => {
    const approved = await confirm({
      title: `Remove ${code} from the plan?`,
      description: "This only removes the planning row; it does not touch course or offering records.",
      confirmLabel: "Remove",
      tone: "danger",
    });
    if (!approved) return;
    try {
      await api(`/api/planned-courses/${id}`, { method: "DELETE" });
      notify({ type: "success", title: "Planned course removed" });
      data.reload();
    } catch (caught) {
      notify({
        type: "error",
        title: "Could not remove the planned course",
        message: caught instanceof Error ? caught.message : undefined,
      });
    }
  };

  if (data.loading && !data.data) return <LoadingState cards={3} label="Loading your plan…" />;
  if (data.error) return <ErrorState message={data.error} onRetry={data.reload} />;
  const payload = data.data;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          label="Planned courses"
          value={payload?.items.length ?? 0}
          hint="Across all terms"
          icon={<BookMarked size={16} />}
          tone="accent"
        />
        <StatCard
          label="Planned credits"
          value={formatNumber(payload?.total_credits ?? 0, 1)}
          hint="Sum of planned credits"
          icon={<Layers3 size={16} />}
        />
        <StatCard
          label="Terms"
          value={payload?.terms.length ?? 0}
          hint="Distinct terms in the plan"
          icon={<CalendarDays size={16} />}
        />
        <StatCard
          label="Average per course"
          value={
            payload?.items.length
              ? formatNumber((payload?.total_credits ?? 0) / payload.items.length, 1)
              : "—"
          }
          hint="Credits per planned course"
          icon={<TrendingUp size={16} />}
        />
      </div>

      <Card className="p-4">
        <SectionHeading
          title="Future course plan"
          description="A scratchpad for terms you are considering. Credits are planning values you enter."
          actions={
            <Button
              size="sm"
              variant="primary"
              icon={<Plus size={14} />}
              onClick={() => {
                setEditing(null);
                setFormOpen(true);
              }}
            >
              Add course
            </Button>
          }
        />

        {!payload?.items.length ? (
          <EmptyState
            icon={<BookMarked size={18} />}
            title="Nothing planned yet"
            description="Add courses you intend to take to estimate term load. This does not affect CPI or any official record."
            action={
              <Button
                size="sm"
                variant="primary"
                onClick={() => {
                  setEditing(null);
                  setFormOpen(true);
                }}
              >
                Add a planned course
              </Button>
            }
          />
        ) : (
          <div className="mt-4 space-y-4">
            {payload.terms.map((term) => (
              <div key={term.term} className="rounded-xl border border-line/60">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/60 bg-elevated/30 px-3 py-2">
                  <p className="text-xs font-semibold text-ink">{term.term}</p>
                  <p className="num text-[10.5px] text-muted">
                    {term.courses} course{term.courses === 1 ? "" : "s"} · {formatNumber(term.credits, 1)} credits
                  </p>
                </div>
                <div className="divide-y divide-line/40">
                  {payload.items
                    .filter((item) => item.term === term.term)
                    .map((item) => (
                      <div key={item.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
                        <span className="rounded-md bg-electric/10 px-1.5 py-0.5 font-mono text-[11px] text-sky">
                          {item.course_code}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-xs font-medium text-ink">
                            {item.course_name ?? "Course name not recorded"}
                          </span>
                          <span className="text-[10px] text-muted">
                            {item.category} · {formatNumber(item.credits, 1)} credits
                          </span>
                        </span>
                        {item.notes ? (
                          <span className="max-w-[220px] truncate text-[10px] text-muted">{item.notes}</span>
                        ) : null}
                        <Button
                          size="sm"
                          variant="ghost"
                          icon={<Pencil size={12} />}
                          onClick={() => {
                            setEditing(item);
                            setFormOpen(true);
                          }}
                        >
                          Edit
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-red-300 hover:text-red-200"
                          icon={<Trash2 size={12} />}
                          onClick={() => remove(item.id, item.course_code)}
                        >
                          Remove
                        </Button>
                      </div>
                    ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      <PlannedCourseModal
        open={formOpen}
        item={editing}
        onClose={() => setFormOpen(false)}
        onSaved={() => {
          setFormOpen(false);
          data.reload();
        }}
      />
    </div>
  );
}

function PlannedCourseModal({
  open,
  item,
  onClose,
  onSaved,
}: {
  open: boolean;
  item: PlannedCourseData["items"][number] | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { notify } = useToast();
  const [term, setTerm] = useState("2026-27 · Odd");
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [credits, setCredits] = useState("9");
  const [category, setCategory] = useState("core");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setTerm(item?.term ?? "2026-27 · Odd");
    setCode(item?.course_code ?? "");
    setName(item?.course_name ?? "");
    setCredits(item ? String(item.credits) : "9");
    setCategory(item?.category ?? "core");
    setNotes(item?.notes ?? "");
    setError(null);
  }, [open, item]);

  const submit = async () => {
    if (!term.trim() || !code.trim()) {
      setError("Term and course code are required.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const body = {
        term: term.trim(),
        course_code: code.trim().toUpperCase(),
        course_name: name.trim() || null,
        credits: Number(credits),
        category: category.trim() || "core",
        notes: notes.trim() || null,
      };
      if (item) {
        await api(`/api/planned-courses/${item.id}`, { method: "PUT", body: JSON.stringify(body) });
        notify({ type: "success", title: "Planned course updated" });
      } else {
        await api("/api/planned-courses", { method: "POST", body: JSON.stringify(body) });
        notify({ type: "success", title: "Planned course added" });
      }
      onSaved();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save the planned course.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={item ? "Edit planned course" : "Add planned course"}
      description="Planning data only. It never affects official records or imported analytics."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={saving} onClick={submit}>
            {item ? "Save changes" : "Add to plan"}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Term" required>
            <TextInput
              value={term}
              onChange={(event) => setTerm(event.target.value)}
              placeholder="e.g. 2026-27 · Odd"
            />
          </Field>
          <Field label="Course code" required>
            <TextInput
              value={code}
              onChange={(event) => setCode(event.target.value)}
              placeholder="e.g. CS101"
              autoFocus
            />
          </Field>
        </div>
        <Field label="Course name">
          <TextInput
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Optional course title"
          />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Credits">
            <TextInput
              type="number"
              min={0.5}
              step="0.5"
              value={credits}
              onChange={(event) => setCredits(event.target.value)}
            />
          </Field>
          <Field label="Category" hint="For example core, elective, minor or open.">
            <TextInput value={category} onChange={(event) => setCategory(event.target.value)} />
          </Field>
        </div>
        <Field label="Notes">
          <TextArea
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            placeholder="Prerequisites, alternatives, instructor preferences…"
          />
        </Field>
        {error ? (
          <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
            {error}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}

// ----------------------------- timetable -----------------------------

function Timetable() {
  const { notify } = useToast();
  const { confirm } = useConfirm();
  const data = useApi<TimetableRow[]>("/api/timetable", []);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<TimetableRow | null>(null);

  const rows = data.data ?? [];

  const remove = async (row: TimetableRow) => {
    const approved = await confirm({
      title: `Delete ${row.course_code} from the timetable?`,
      description: "The timetable entry is removed. Other records are unaffected.",
      confirmLabel: "Delete entry",
      tone: "danger",
    });
    if (!approved) return;
    try {
      await api(`/api/timetable/${row.id}`, { method: "DELETE" });
      notify({ type: "success", title: "Timetable entry deleted" });
      data.reload();
    } catch (caught) {
      notify({
        type: "error",
        title: "Could not delete the entry",
        message: caught instanceof Error ? caught.message : undefined,
      });
    }
  };

  return (
    <div className="space-y-4">
      <Card className="p-4">
        <SectionHeading
          title="Weekly timetable"
          description="A manual weekly schedule. Overlaps are not enforced; check them yourself."
          actions={
            <Button
              size="sm"
              variant="primary"
              icon={<Plus size={14} />}
              onClick={() => {
                setEditing(null);
                setFormOpen(true);
              }}
            >
              Add class
            </Button>
          }
        />

        {data.loading && !data.data ? (
          <p className="mt-4 text-xs text-muted">Loading timetable…</p>
        ) : data.error ? (
          <ErrorState message={data.error} onRetry={data.reload} />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={<CalendarDays size={18} />}
            title="No timetable entries"
            description="Add lectures, labs and tutorials to see your week at a glance."
          />
        ) : (
          <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {DAYS.map((day) => {
              const items = rows.filter((row) => row.day === day);
              if (!items.length) return null;
              return (
                <div key={day} className="rounded-xl border border-line/60 bg-midnight/20 p-3">
                  <p className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-sky">{day}</p>
                  <div className="mt-2 space-y-2">
                    {items.map((row) => (
                      <div
                        key={row.id}
                        className="rounded-lg border border-line/50 bg-surface/70 px-2.5 py-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <p className="font-mono text-[11px] font-medium text-ink">{row.course_code}</p>
                          <Badge tone="neutral">{row.kind}</Badge>
                        </div>
                        <p className="mt-0.5 truncate text-[10.5px] text-muted">
                          {row.course_name ?? "Course name not recorded"}
                        </p>
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-[10px] text-muted">
                          <span className="inline-flex items-center gap-1">
                            <Clock3 size={10} /> {row.start_time}–{row.end_time}
                          </span>
                          {row.location ? (
                            <span className="inline-flex items-center gap-1">
                              <MapPin size={10} /> {row.location}
                            </span>
                          ) : null}
                        </div>
                        <div className="mt-1.5 flex gap-1">
                          <Button
                            size="sm"
                            variant="ghost"
                            icon={<Pencil size={11} />}
                            onClick={() => {
                              setEditing(row);
                              setFormOpen(true);
                            }}
                          >
                            Edit
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="text-red-300 hover:text-red-200"
                            icon={<Trash2 size={11} />}
                            onClick={() => remove(row)}
                          >
                            Delete
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      <TimetableModal
        open={formOpen}
        row={editing}
        onClose={() => setFormOpen(false)}
        onSaved={() => {
          setFormOpen(false);
          data.reload();
        }}
      />
    </div>
  );
}

function TimetableModal({
  open,
  row,
  onClose,
  onSaved,
}: {
  open: boolean;
  row: TimetableRow | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { notify } = useToast();
  const [day, setDay] = useState<TimetableRow["day"]>("Mon");
  const [start, setStart] = useState("09:00");
  const [end, setEnd] = useState("10:00");
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [location, setLocation] = useState("");
  const [kind, setKind] = useState("lecture");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setDay(row?.day ?? "Mon");
    setStart(row?.start_time ?? "09:00");
    setEnd(row?.end_time ?? "10:00");
    setCode(row?.course_code ?? "");
    setName(row?.course_name ?? "");
    setLocation(row?.location ?? "");
    setKind(row?.kind ?? "lecture");
    setError(null);
  }, [open, row]);

  const submit = async () => {
    if (!code.trim()) {
      setError("Course code is required.");
      return;
    }
    if (!start.trim() || !end.trim()) {
      setError("Start and end times are required.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const body = {
        day,
        start_time: start.trim(),
        end_time: end.trim(),
        course_code: code.trim().toUpperCase(),
        course_name: name.trim() || null,
        location: location.trim() || null,
        kind,
      };
      if (row) {
        await api(`/api/timetable/${row.id}`, { method: "PUT", body: JSON.stringify(body) });
        notify({ type: "success", title: "Timetable entry updated" });
      } else {
        await api("/api/timetable", { method: "POST", body: JSON.stringify(body) });
        notify({ type: "success", title: "Timetable entry added" });
      }
      onSaved();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save the entry.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={row ? "Edit timetable entry" : "Add timetable entry"}
      description="Times are free text, so 24-hour (09:00) and 12-hour (9:00 AM) formats both work."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={saving} onClick={submit}>
            {row ? "Save changes" : "Add entry"}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Day">
            <SelectInput value={day} onChange={(event) => setDay(event.target.value as TimetableRow["day"])}>
              {DAYS.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </SelectInput>
          </Field>
          <Field label="Start">
            <TextInput value={start} onChange={(event) => setStart(event.target.value)} placeholder="09:00" />
          </Field>
          <Field label="End">
            <TextInput value={end} onChange={(event) => setEnd(event.target.value)} placeholder="10:00" />
          </Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Course code" required>
            <TextInput
              value={code}
              onChange={(event) => setCode(event.target.value)}
              placeholder="e.g. CS101"
              autoFocus
            />
          </Field>
          <Field label="Type">
            <SelectInput value={kind} onChange={(event) => setKind(event.target.value)}>
              <option value="lecture">Lecture</option>
              <option value="lab">Lab</option>
              <option value="tutorial">Tutorial</option>
              <option value="other">Other</option>
            </SelectInput>
          </Field>
        </div>
        <Field label="Course name">
          <TextInput value={name} onChange={(event) => setName(event.target.value)} />
        </Field>
        <Field label="Location">
          <TextInput
            value={location}
            onChange={(event) => setLocation(event.target.value)}
            placeholder="e.g. L-16 or FB-301"
          />
        </Field>
        {error ? (
          <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
            {error}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}

// ----------------------------- attendance -----------------------------

function Attendance() {
  const { notify } = useToast();
  const { confirm } = useConfirm();
  const data = useApi<AttendanceData>("/api/attendance");
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<AttendanceData["items"][number] | null>(null);

  const remove = async (row: AttendanceData["items"][number]) => {
    const approved = await confirm({
      title: `Delete attendance for ${row.course_code}?`,
      description: "The attendance counters for this course are removed permanently.",
      confirmLabel: "Delete attendance",
      tone: "danger",
    });
    if (!approved) return;
    try {
      await api(`/api/attendance/${row.id}`, { method: "DELETE" });
      notify({ type: "success", title: "Attendance record deleted" });
      data.reload();
    } catch (caught) {
      notify({
        type: "error",
        title: "Could not delete attendance",
        message: caught instanceof Error ? caught.message : undefined,
      });
    }
  };

  if (data.loading && !data.data) return <LoadingState cards={3} label="Loading attendance…" />;
  if (data.error) return <ErrorState message={data.error} onRetry={data.reload} />;
  const payload = data.data;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          label="Overall attendance"
          value={
            payload?.summary.overall_percentage !== null &&
            payload?.summary.overall_percentage !== undefined
              ? `${formatNumber(payload.summary.overall_percentage, 1)}%`
              : "—"
          }
          hint={`${formatInteger(payload?.summary.total_attended ?? 0)} of ${formatInteger(payload?.summary.total_held ?? 0)} classes`}
          icon={<CalendarCheck2 size={16} />}
          tone={
            payload?.summary.overall_percentage !== null &&
            payload?.summary.overall_percentage !== undefined &&
            payload.summary.overall_percentage < 80
              ? "warning"
              : "success"
          }
        />
        <StatCard
          label="Courses tracked"
          value={payload?.summary.courses ?? 0}
          hint="Attendance rows"
          icon={<Users size={16} />}
        />
        <StatCard
          label="Below target"
          value={payload?.summary.below_target ?? 0}
          hint="Courses under their own target"
          icon={<TrendingUp size={16} />}
          tone={payload?.summary.below_target ? "danger" : "default"}
        />
        <StatCard
          label="Classes held"
          value={formatInteger(payload?.summary.total_held ?? 0)}
          hint="Across tracked courses"
          icon={<Layers3 size={16} />}
        />
      </div>

      <Card className="p-4">
        <SectionHeading
          title="Per-course attendance"
          description="Targets are your own thresholds. Calculations are explicit and shown below the table."
          actions={
            <Button
              size="sm"
              variant="primary"
              icon={<Plus size={14} />}
              onClick={() => {
                setEditing(null);
                setFormOpen(true);
              }}
            >
              Add course
            </Button>
          }
        />

        {!payload?.items.length ? (
          <EmptyState
            icon={<CalendarCheck2 size={18} />}
            title="No attendance recorded"
            description="Add a course with classes held and attended to see your percentage and what it takes to recover."
          />
        ) : (
          <div className="table-wrap mt-4">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Course</th>
                  <th>Held</th>
                  <th>Attended</th>
                  <th>Percentage</th>
                  <th>Target</th>
                  <th>Safe misses</th>
                  <th>Classes needed</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {payload.items.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <span className="font-mono text-[11px] text-sky">{row.course_code}</span>
                      <span className="block text-[10px] text-muted">
                        {row.course_name ?? "Course name not recorded"}
                      </span>
                    </td>
                    <td className="num text-xs">{row.held}</td>
                    <td className="num text-xs">{row.attended}</td>
                    <td className="min-w-[130px]">
                      <div className="flex items-center gap-2">
                        <span className="num text-xs text-ink">
                          {row.percentage === null ? "—" : `${formatNumber(row.percentage, 1)}%`}
                        </span>
                        <ProgressBar
                          value={row.percentage ?? 0}
                          tone={row.below_target ? "danger" : "success"}
                          className="w-16"
                        />
                      </div>
                    </td>
                    <td className="num text-xs text-muted">{formatNumber(row.target_percentage, 0)}%</td>
                    <td className="num text-xs">
                      {row.safe_bunks === null ? "—" : row.safe_bunks}
                    </td>
                    <td className="num text-xs">
                      {row.classes_needed === null ? (
                        row.below_target ? (
                          <span className="text-red-300">Unreachable</span>
                        ) : (
                          <span className="text-emerald-300">On track</span>
                        )
                      ) : (
                        <span className="text-amber-300">{row.classes_needed} in a row</span>
                      )}
                    </td>
                    <td>
                      <div className="flex justify-end gap-1">
                        <Button
                          size="sm"
                          variant="ghost"
                          icon={<Pencil size={12} />}
                          onClick={() => {
                            setEditing(row);
                            setFormOpen(true);
                          }}
                        >
                          Edit
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-red-300 hover:text-red-200"
                          icon={<Trash2 size={12} />}
                          onClick={() => remove(row)}
                        >
                          Delete
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="mt-3 grid gap-2 text-[10.5px] leading-5 text-muted sm:grid-cols-2">
          <p>
            <span className="font-medium text-ink/85">Safe misses:</span> how many future classes can be
            missed while staying at or above your target.
          </p>
          <p>
            <span className="font-medium text-ink/85">Classes needed:</span> consecutive future classes to
            attend to reach the target. Values become impossible when the target can no longer be reached.
          </p>
        </div>
      </Card>

      <AttendanceModal
        open={formOpen}
        row={editing}
        onClose={() => setFormOpen(false)}
        onSaved={() => {
          setFormOpen(false);
          data.reload();
        }}
      />
    </div>
  );
}

function AttendanceModal({
  open,
  row,
  onClose,
  onSaved,
}: {
  open: boolean;
  row: AttendanceData["items"][number] | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { notify } = useToast();
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [held, setHeld] = useState("0");
  const [attended, setAttended] = useState("0");
  const [target, setTarget] = useState("80");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setCode(row?.course_code ?? "");
    setName(row?.course_name ?? "");
    setHeld(row ? String(row.held) : "0");
    setAttended(row ? String(row.attended) : "0");
    setTarget(row ? String(row.target_percentage) : "80");
    setError(null);
  }, [open, row]);

  const submit = async () => {
    if (!code.trim()) {
      setError("Course code is required.");
      return;
    }
    const heldValue = Number(held);
    const attendedValue = Number(attended);
    if (!Number.isInteger(heldValue) || !Number.isInteger(attendedValue) || heldValue < 0 || attendedValue < 0) {
      setError("Classes held and attended must be non-negative whole numbers.");
      return;
    }
    if (attendedValue > heldValue) {
      setError("Classes attended cannot exceed classes held.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const body = {
        course_code: code.trim().toUpperCase(),
        course_name: name.trim() || null,
        held: heldValue,
        attended: attendedValue,
        target_percentage: Number(target),
      };
      if (row) {
        await api(`/api/attendance/${row.id}`, { method: "PUT", body: JSON.stringify(body) });
        notify({ type: "success", title: "Attendance updated" });
      } else {
        await api("/api/attendance", { method: "POST", body: JSON.stringify(body) });
        notify({ type: "success", title: "Attendance added" });
      }
      onSaved();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save attendance.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={row ? "Edit attendance" : "Add attendance"}
      description="Counts are exact values you have observed. Nothing is estimated."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={saving} onClick={submit}>
            {row ? "Save changes" : "Add course"}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Course code" required>
            <TextInput
              value={code}
              onChange={(event) => setCode(event.target.value)}
              placeholder="e.g. CS101"
              autoFocus
            />
          </Field>
          <Field label="Course name">
            <TextInput value={name} onChange={(event) => setName(event.target.value)} />
          </Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Classes held">
            <TextInput
              type="number"
              min={0}
              step="1"
              value={held}
              onChange={(event) => setHeld(event.target.value)}
            />
          </Field>
          <Field label="Classes attended">
            <TextInput
              type="number"
              min={0}
              step="1"
              value={attended}
              onChange={(event) => setAttended(event.target.value)}
            />
          </Field>
          <Field label="Target %">
            <TextInput
              type="number"
              min={0}
              max={100}
              step="1"
              value={target}
              onChange={(event) => setTarget(event.target.value)}
            />
          </Field>
        </div>
        {Number(held) > 0 ? (
          <InlineNote tone={Number(attended) / Number(held) >= Number(target) / 100 ? "success" : "warning"}>
            Current attendance: {formatNumber((Number(attended) / Number(held)) * 100, 2)}% against a{" "}
            {formatNumber(Number(target), 0)}% target.
          </InlineNote>
        ) : null}
        {error ? (
          <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
            {error}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}

// ----------------------------- semester records -----------------------------

function SemesterRecords({ gradeScale }: { gradeScale: GradeScaleItem[] }) {
  const { notify } = useToast();
  const { confirm } = useConfirm();
  const data = useApi<SemesterData>("/api/semester-records");
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<SemesterRecordRow | null>(null);

  const remove = async (row: SemesterRecordRow) => {
    const approved = await confirm({
      title: `Delete ${row.course_code} from ${row.academic_year} · ${row.semester}?`,
      description: "The record is removed and the local CPI is recalculated.",
      confirmLabel: "Delete record",
      tone: "danger",
    });
    if (!approved) return;
    try {
      await api(`/api/semester-records/${row.id}`, { method: "DELETE" });
      notify({ type: "success", title: "Semester record deleted" });
      data.reload();
    } catch (caught) {
      notify({
        type: "error",
        title: "Could not delete the record",
        message: caught instanceof Error ? caught.message : undefined,
      });
    }
  };

  if (data.loading && !data.data) return <LoadingState cards={3} label="Loading semester records…" />;
  if (data.error) return <ErrorState message={data.error} onRetry={data.reload} />;
  const payload = data.data;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          label="Local CPI"
          value={payload?.summary.cpi === null ? "—" : formatNumber(payload?.summary.cpi, 3)}
          hint="Credit-weighted, active grade scale"
          icon={<GraduationCap size={16} />}
          tone="accent"
        />
        <StatCard
          label="Credits counted"
          value={formatNumber(payload?.summary.total_credits ?? 0, 1)}
          hint="Records included in CPI"
          icon={<Layers3 size={16} />}
        />
        <StatCard
          label="Quality points"
          value={formatNumber(payload?.summary.total_quality_points ?? 0, 1)}
          hint="Σ credits × grade point"
          icon={<TrendingUp size={16} />}
        />
        <StatCard
          label="Records"
          value={payload?.summary.courses ?? 0}
          hint="All semester rows"
          icon={<BookMarked size={16} />}
        />
      </div>

      {payload?.summary.unknown_grades.length ? (
        <InlineNote tone="warning">
          These grades are not in the active grade scale and are excluded from CPI:{" "}
          <span className="font-medium">{payload.summary.unknown_grades.join(", ")}</span>. Update the
          grade scale in Settings to include them.
        </InlineNote>
      ) : null}

      <Card className="p-4">
        <SectionHeading
          title="Term index"
          description="SPI is computed per term from the grade points of included records."
        />
        {!payload?.terms.length ? (
          <EmptyState
            compact
            icon={<GraduationCap size={16} />}
            title="No terms to summarise"
            description="Add semester records to compute a local SPI and CPI."
          />
        ) : (
          <div className="table-wrap mt-3">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Term</th>
                  <th>Courses</th>
                  <th>Credits</th>
                  <th>Quality points</th>
                  <th>SPI</th>
                </tr>
              </thead>
              <tbody>
                {payload.terms.map((term) => (
                  <tr key={term.term}>
                    <td className="text-xs text-ink">{term.term}</td>
                    <td className="num text-xs">{term.courses}</td>
                    <td className="num text-xs">{formatNumber(term.credits, 1)}</td>
                    <td className="num text-xs">{formatNumber(term.quality_points, 1)}</td>
                    <td className="num text-xs font-medium text-sky">
                      {term.spi === null ? "—" : formatNumber(term.spi, 3)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card className="p-4">
        <SectionHeading
          title="Course records"
          description="Your own grade history. Unknown grades remain visible but are excluded from CPI."
          actions={
            <Button
              size="sm"
              variant="primary"
              icon={<Plus size={14} />}
              onClick={() => {
                setEditing(null);
                setFormOpen(true);
              }}
            >
              Add record
            </Button>
          }
        />

        {!payload?.items.length ? (
          <EmptyState
            icon={<BookMarked size={18} />}
            title="No semester records"
            description="Add the courses you have completed with credits and grades to calculate a local CPI."
          />
        ) : (
          <div className="table-wrap mt-3">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Term</th>
                  <th>Course</th>
                  <th>Credits</th>
                  <th>Grade</th>
                  <th>Point</th>
                  <th>Quality</th>
                  <th>In CPI</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {payload.items.map((row) => (
                  <tr key={row.id}>
                    <td className="whitespace-nowrap text-[10.5px] text-muted">
                      {row.academic_year} · {row.semester}
                    </td>
                    <td>
                      <span className="font-mono text-[11px] text-sky">{row.course_code}</span>
                      <span className="block text-[10px] text-muted">
                        {row.course_name ?? "Course name not recorded"}
                      </span>
                    </td>
                    <td className="num text-xs">{formatNumber(row.credits, 1)}</td>
                    <td className="text-xs font-medium text-ink">{row.grade}</td>
                    <td className="num text-xs">{row.grade_point === null ? "—" : row.grade_point}</td>
                    <td className="num text-xs">
                      {row.quality_points === null ? "—" : formatNumber(row.quality_points, 1)}
                    </td>
                    <td className="text-xs">
                      {row.include_in_cpi ? (
                        <Badge tone="success">included</Badge>
                      ) : (
                        <Badge tone="neutral">excluded</Badge>
                      )}
                    </td>
                    <td>
                      <div className="flex justify-end gap-1">
                        <Button
                          size="sm"
                          variant="ghost"
                          icon={<Pencil size={12} />}
                          onClick={() => {
                            setEditing(row);
                            setFormOpen(true);
                          }}
                        >
                          Edit
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-red-300 hover:text-red-200"
                          icon={<Trash2 size={12} />}
                          onClick={() => remove(row)}
                        >
                          Delete
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="mt-3 grid gap-2 text-[10.5px] leading-5 text-muted sm:grid-cols-2">
          <p>{payload?.summary.method}</p>
          <p>
            This is not an official transcript. Verify grades in the institute system before using them
            for any formal purpose.
          </p>
        </div>
      </Card>

      <Disclaimer>
        The grade-point mapping is an editable template and is not a verified IITK conversion. Change it
        in Settings if your official point values differ.
      </Disclaimer>

      <SemesterRecordModal
        open={formOpen}
        row={editing}
        gradeScale={gradeScale}
        onClose={() => setFormOpen(false)}
        onSaved={() => {
          setFormOpen(false);
          data.reload();
        }}
      />
    </div>
  );
}

function SemesterRecordModal({
  open,
  row,
  gradeScale,
  onClose,
  onSaved,
}: {
  open: boolean;
  row: SemesterRecordRow | null;
  gradeScale: GradeScaleItem[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { notify } = useToast();
  const [year, setYear] = useState("2026-27");
  const [semester, setSemester] = useState("Odd");
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [credits, setCredits] = useState("9");
  const [grade, setGrade] = useState("");
  const [include, setInclude] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const labels = useMemo(() => {
    const set = new Set(gradeScale.map((item) => item.label));
    return Array.from(set);
  }, [gradeScale]);

  useEffect(() => {
    if (!open) return;
    setYear(row?.academic_year ?? "2026-27");
    setSemester(row?.semester ?? "Odd");
    setCode(row?.course_code ?? "");
    setName(row?.course_name ?? "");
    setCredits(row ? String(row.credits) : "9");
    setGrade(row?.grade ?? labels[0] ?? "");
    setInclude(row?.include_in_cpi ?? true);
    setError(null);
  }, [open, row, labels]);

  const submit = async () => {
    if (!year.trim() || !code.trim() || !grade.trim()) {
      setError("Academic year, course code and grade are required.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const body = {
        academic_year: year.trim(),
        semester,
        course_code: code.trim().toUpperCase(),
        course_name: name.trim() || null,
        credits: Number(credits),
        grade: grade.trim(),
        include_in_cpi: include,
      };
      if (row) {
        await api(`/api/semester-records/${row.id}`, { method: "PUT", body: JSON.stringify(body) });
        notify({ type: "success", title: "Semester record updated" });
      } else {
        await api("/api/semester-records", { method: "POST", body: JSON.stringify(body) });
        notify({ type: "success", title: "Semester record added" });
      }
      onSaved();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save the record.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={row ? "Edit semester record" : "Add semester record"}
      description="Records use the grade scale configured in Settings. Unknown grades are kept but excluded from CPI."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={saving} onClick={submit}>
            {row ? "Save changes" : "Add record"}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Academic year" required hint="Format: 2026-27">
            <TextInput value={year} onChange={(event) => setYear(event.target.value)} />
          </Field>
          <Field label="Semester">
            <SelectInput value={semester} onChange={(event) => setSemester(event.target.value)}>
              <option value="Odd">Odd</option>
              <option value="Even">Even</option>
              <option value="Summer">Summer</option>
            </SelectInput>
          </Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Course code" required>
            <TextInput
              value={code}
              onChange={(event) => setCode(event.target.value)}
              placeholder="e.g. CS101"
              autoFocus
            />
          </Field>
          <Field label="Course name">
            <TextInput value={name} onChange={(event) => setName(event.target.value)} />
          </Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Credits">
            <TextInput
              type="number"
              min={0.5}
              step="0.5"
              value={credits}
              onChange={(event) => setCredits(event.target.value)}
            />
          </Field>
          <Field label="Grade" required>
            <SelectInput value={grade} onChange={(event) => setGrade(event.target.value)}>
              <option value="">Select a grade…</option>
              {labels.map((label) => (
                <option key={label} value={label}>
                  {label}
                </option>
              ))}
              {grade && !labels.includes(grade) ? <option value={grade}>{grade} (unknown)</option> : null}
            </SelectInput>
          </Field>
        </div>
        <label className="flex items-center gap-2 text-xs text-muted">
          <input
            type="checkbox"
            checked={include}
            onChange={(event) => setInclude(event.target.checked)}
            className="accent-electric"
          />
          Include this record in the CPI calculation
        </label>
        {error ? (
          <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
            {error}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}


