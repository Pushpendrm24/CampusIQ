import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  BookOpen,
  ChevronRight,
  Filter,
  Plus,
  Search,
  UserRound,
  X,
} from "lucide-react";
import { api } from "../lib/api";
import { useApi, useDebounce } from "../lib/hooks";
import { useMode, useToast } from "../lib/contexts";
import { useAuth } from "../lib/auth";
import type { CourseListItem, PageResult } from "../lib/types";
import { formatInteger, formatNumber } from "../lib/utils";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Field,
  LoadingState,
  Modal,
  PageHeader,
  Pagination,
  SelectInput,
  TextArea,
  TextInput,
} from "../components/ui";

const SEMESTERS = ["Odd", "Even", "Summer"];

export function Courses() {
  const { mode } = useMode();
  const { authenticated } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();

  const initialQ = params.get("q") ?? "";
  const [search, setSearch] = useState(initialQ);
  const debounced = useDebounce(search, 300);
  const [department, setDepartment] = useState(params.get("department") ?? "");
  const [semester, setSemester] = useState(params.get("semester") ?? "");
  const [page, setPage] = useState(Number(params.get("page") ?? 1));
  const [addOpen, setAddOpen] = useState(false);
  const [showFilters, setShowFilters] = useState(Boolean(params.get("department") || params.get("semester")));

  const departments = useApi<string[]>(`/api/courses/departments?mode=${mode}`, []);

  useEffect(() => {
    const next = new URLSearchParams();
    if (debounced.trim()) next.set("q", debounced.trim());
    if (department) next.set("department", department);
    if (semester) next.set("semester", semester);
    if (page > 1) next.set("page", String(page));
    setParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced, department, semester, page]);

  useEffect(() => {
    setPage(1);
  }, [debounced, department, semester]);

  const query = useMemo(() => {
    const search = new URLSearchParams();
    search.set("mode", mode);
    search.set("page", String(page));
    search.set("page_size", "12");
    if (debounced.trim()) search.set("q", debounced.trim());
    if (department) search.set("department", department);
    if (semester) search.set("semester", semester);
    return `/api/courses?${search.toString()}`;
  }, [mode, page, debounced, department, semester]);

  const courses = useApi<PageResult<CourseListItem>>(query);

  const activeFilters = (department ? 1 : 0) + (semester ? 1 : 0);

  return (
    <div className="space-y-5 animate-fade-in">
      <PageHeader
        eyebrow="Course intelligence"
        title="Courses"
        description="Search course records, compare grading history and inspect every offering. No external ratings are attached to courses."
        actions={
          authenticated ? (
            <Button variant="primary" icon={<Plus size={15} />} onClick={() => setAddOpen(true)}>
              Add course
            </Button>
          ) : null
        }
      />

      <Card className="glass-card p-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1">
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <TextInput
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search by course code, title, department or professor…"
              className="pl-9 pr-8"
              aria-label="Search courses"
            />
            {search ? (
              <button
                onClick={() => setSearch("")}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted hover:text-ink"
              >
                <X size={13} />
              </button>
            ) : null}
          </div>
          <Button
            variant={activeFilters ? "secondary" : "ghost"}
            size="md"
            icon={<Filter size={14} />}
            onClick={() => setShowFilters((value) => !value)}
          >
            Filters {activeFilters ? `(${activeFilters})` : ""}
          </Button>
        </div>
        {showFilters ? (
          <div className="mt-3 grid gap-2 border-t border-line/60 pt-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Department">
              <SelectInput value={department} onChange={(event) => setDepartment(event.target.value)}>
                <option value="">All departments</option>
                {(departments.data ?? []).map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </SelectInput>
            </Field>
            <Field label="Semester">
              <SelectInput value={semester} onChange={(event) => setSemester(event.target.value)}>
                <option value="">All semesters</option>
                {SEMESTERS.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </SelectInput>
            </Field>
            <div className="flex items-end">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setDepartment("");
                  setSemester("");
                  setSearch("");
                }}
              >
                Reset filters
              </Button>
            </div>
          </div>
        ) : null}
      </Card>

      {courses.loading && !courses.data ? (
        <LoadingState cards={6} />
      ) : courses.error ? (
        <ErrorState message={courses.error} onRetry={courses.reload} />
      ) : !courses.data || courses.data.items.length === 0 ? (
        <Card className="p-4">
          <EmptyState
            icon={<BookOpen size={18} />}
            title={debounced || activeFilters ? "No courses match these filters" : "No courses in this dataset yet"}
            description={
              debounced || activeFilters
                ? "Try a different code, title or department, or reset the filters."
                : mode === "demo"
                  ? "The demo sandbox has not been loaded. Open Data Management to load the illustrative dataset."
                  : "Course records will appear here when the owner adds or imports them."
            }
            action={authenticated ? (
              debounced || activeFilters ? (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setSearch("");
                    setDepartment("");
                    setSemester("");
                  }}
                >
                  Clear filters
                </Button>
              ) : (
                <div className="flex gap-2">
                  <Button variant="primary" size="sm" onClick={() => navigate("/admin?tab=import")}>
                    Import data
                  </Button>
                  <Button variant="secondary" size="sm" onClick={() => setAddOpen(true)}>
                    Add manually
                  </Button>
                </div>
              )
            ) : undefined}
          />
        </Card>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {courses.data.items.map((course) => (
              <button
                key={course.id}
                onClick={() => navigate(`/courses/${course.id}`)}
                className="card card-hover group flex flex-col p-4 text-left"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="rounded-md bg-electric/10 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-sky">
                        {course.code}
                      </span>
                      {course.is_demo ? <Badge tone="warning">demo</Badge> : null}
                    </div>
                    <h3 className="mt-1.5 line-clamp-2 text-sm font-semibold leading-5 text-ink">
                      {course.title}
                    </h3>
                    <p className="mt-0.5 truncate text-[11px] text-muted">{course.department ?? "Department not recorded"}</p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="text-[9.5px] uppercase tracking-wide text-muted">Latest AGP</p>
                    <p className="num text-lg font-semibold text-sky">
                      {course.latest_offering?.agp != null ? formatNumber(course.latest_offering.agp) : "—"}
                    </p>
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted">
                  <span>{course.offerings_count} offering{course.offerings_count === 1 ? "" : "s"}</span>
                  <span className="text-line">•</span>
                  <span>{formatInteger(course.total_students)} students graded</span>
                  {course.latest_offering ? (
                    <>
                      <span className="text-line">•</span>
                      <span>
                        {course.latest_offering.academic_year} · {course.latest_offering.semester}
                      </span>
                    </>
                  ) : null}
                </div>

                <div className="mt-3 flex items-end justify-between gap-2 border-t border-line/50 pt-2.5">
                  <div className="flex min-w-0 items-center gap-1.5 text-[11px] text-muted">
                    <UserRound size={12} className="shrink-0" />
                    <span className="truncate">
                      {course.instructors.length
                        ? course.instructors.map((item) => item.name).join(", ")
                        : "No instructors recorded"}
                    </span>
                  </div>
                  <ChevronRight size={15} className="shrink-0 text-muted transition-transform group-hover:translate-x-0.5 group-hover:text-sky" />
                </div>
              </button>
            ))}
          </div>
          <Pagination
            page={courses.data.page}
            pages={courses.data.pages}
            total={courses.data.total}
            pageSize={courses.data.page_size}
            onChange={setPage}
            label="courses"
          />
        </>
      )}

      <AddCourseModal
        open={addOpen}
        mode={mode}
        onClose={() => setAddOpen(false)}
        onSaved={() => {
          setAddOpen(false);
          courses.reload();
        }}
      />
    </div>
  );
}

function AddCourseModal({
  open,
  mode,
  onClose,
  onSaved,
}: {
  open: boolean;
  mode: "real" | "demo";
  onClose: () => void;
  onSaved: () => void;
}) {
  const { notify } = useToast();
  const [code, setCode] = useState("");
  const [title, setTitle] = useState("");
  const [department, setDepartment] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setCode("");
      setTitle("");
      setDepartment("");
      setNotes("");
      setError(null);
    }
  }, [open]);

  const submit = async () => {
    setError(null);
    if (!code.trim() || !title.trim()) {
      setError("Course code and title are required.");
      return;
    }
    setSaving(true);
    try {
      await api("/api/courses", {
        method: "POST",
        body: JSON.stringify({
          code: code.trim(),
          title: title.trim(),
          department: department.trim() || null,
          notes: notes.trim() || null,
          is_demo: mode === "demo",
        }),
      });
      notify({ type: "success", title: "Course created" });
      onSaved();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not create the course.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add a course"
      description={`This course will be created in the ${mode === "demo" ? "demo sandbox" : "real dataset"}.`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={saving} onClick={submit}>
            Create course
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-[140px_1fr]">
          <Field label="Course code" required>
            <TextInput value={code} onChange={(event) => setCode(event.target.value)} placeholder="CE351" autoFocus />
          </Field>
          <Field label="Course title" required>
            <TextInput value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Foundation Design" />
          </Field>
        </div>
        <Field label="Department">
          <TextInput
            value={department}
            onChange={(event) => setDepartment(event.target.value)}
            placeholder="Civil Engineering"
            list="course-departments"
          />
        </Field>
        <Field label="Private notes" hint="Optional. Only visible to you.">
          <TextArea value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Context, syllabus links, reminders…" />
        </Field>
        {error ? <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">{error}</p> : null}
      </div>
    </Modal>
  );
}
