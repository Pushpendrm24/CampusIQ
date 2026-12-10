import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  AlertTriangle,
  ArrowLeft,
  Bookmark,
  BookOpen,
  CalendarDays,
  ChevronDown,
  ChevronUp,
  GraduationCap,
  Pencil,
  Plus,
  Trash2,
  UserRound,
} from "lucide-react";
import { api } from "../lib/api";
import { useApi } from "../lib/hooks";
import { useConfirm, useToast } from "../lib/contexts";
import type { CourseDetail as CourseDetailType, OfferingSummary, PageResult, ProfessorListItem } from "../lib/types";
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
  SectionHeading,
  StatCard,
  TextArea,
  TextInput,
} from "../components/ui";
import { AgpTrendChart, ChartFrame, GradeBarChart, GradeDonut } from "../components/charts";
import { ClassificationBadge, VerificationBadge, AgpSourceNote } from "../components/indicators";
import { FeedbackPanel } from "../components/FeedbackPanel";
import { OfferingModal } from "../components/OfferingModal";
import { useAuth } from "../lib/auth";

export function CourseDetail() {
  const { courseId } = useParams();
  const navigate = useNavigate();
  const { notify } = useToast();
  const { confirm } = useConfirm();
  const { authenticated, account } = useAuth();
  const course = useApi<CourseDetailType>(courseId ? `/api/courses/${courseId}` : null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<OfferingSummary | null>(null);
  const [editCourseOpen, setEditCourseOpen] = useState(false);
  const [expanded, setExpanded] = useState<number | null>(null);
  const [isSaved, setIsSaved] = useState(false);
  const tracked = useRef<number | null>(null);

  const professors = useApi<PageResult<ProfessorListItem>>(
    editorOpen && course.data
      ? `/api/professors?mode=${course.data.is_demo ? "demo" : "real"}&page_size=100`
      : null,
  );

  useEffect(() => {
    if (!course.data || tracked.current === course.data.id) return;
    tracked.current = course.data.id;
    api(account ? "/api/me/activity" : "/api/activity/view", {
      method: "POST",
      body: JSON.stringify({
        kind: "course",
        ref_id: course.data.id,
        label: `${course.data.code} · ${course.data.title}`,
      }),
    }).catch(() => {
      // Recent activity is non-critical.
    });
  }, [course.data, account]);

  useEffect(() => {
    if (!account || !course.data) return;
    api<{ saved_courses: { id: number }[] }>("/api/me")
      .then((data) => setIsSaved(data.saved_courses.some((item) => item.id === course.data?.id)))
      .catch(() => setIsSaved(false));
  }, [account, course.data?.id]);

  if (course.loading && !course.data) return <LoadingState cards={4} label="Opening course record…" />;
  if (course.error && !course.data) return <ErrorState message={course.error} onRetry={course.reload} />;
  if (!course.data) return null;

  const data = course.data;
  const analytics = data.analytics;
  const latest = data.offerings[0];
  const warnings = Array.from(
    new Set(data.offerings.flatMap((offering) => offering.warnings)),
  );

  const deleteCourse = async () => {
    const approved = await confirm({
      title: `Delete ${data.code}?`,
      description: "This removes the course and all of its offerings from this dataset. Personal notes are detached but preserved.",
      confirmLabel: "Delete course",
      tone: "danger",
    });
    if (!approved) return;
    try {
      await api(`/api/courses/${data.id}`, { method: "DELETE" });
      notify({ type: "success", title: "Course deleted" });
      navigate("/courses");
    } catch (caught) {
      notify({ type: "error", title: "Could not delete course", message: caught instanceof Error ? caught.message : undefined });
    }
  };

  const deleteOffering = async (offering: OfferingSummary) => {
    const approved = await confirm({
      title: `Delete the ${offering.academic_year} · ${offering.semester} offering?`,
      description: "The grade distribution for this offering will be removed permanently.",
      confirmLabel: "Delete offering",
      tone: "danger",
    });
    if (!approved) return;
    try {
      await api(`/api/courses/offerings/${offering.id}`, { method: "DELETE" });
      notify({ type: "success", title: "Offering deleted" });
      course.reload();
    } catch (caught) {
      notify({ type: "error", title: "Could not delete offering", message: caught instanceof Error ? caught.message : undefined });
    }
  };

  const trend = analytics.history.map((item) => ({ label: item.label, agp: item.agp }));

  return (
    <div className="space-y-5 animate-fade-in">
      <button
        onClick={() => navigate("/courses")}
        className="inline-flex items-center gap-1 text-[11px] font-medium text-muted transition-colors hover:text-ink"
      >
        <ArrowLeft size={13} /> Back to courses
      </button>

      <PageHeader
        eyebrow={
          <span className="flex items-center gap-2">
            <BookOpen size={12} /> {data.department ?? "Department not recorded"}
            {data.is_demo ? <Badge tone="warning">demo sandbox</Badge> : null}
          </span>
        }
        title={
          <span className="flex flex-wrap items-center gap-2">
            <span className="rounded-lg bg-electric/10 px-2 py-0.5 font-mono text-base text-sky">{data.code}</span>
            <span>{data.title}</span>
          </span>
        }
        description={
          <span className="flex flex-wrap items-center gap-2">
            <span>{analytics.offerings_count} recorded offering{analytics.offerings_count === 1 ? "" : "s"}</span>
            <span className="text-line">•</span>
            <span>{formatInteger(analytics.total_students_graded)} graded students</span>
            {latest ? (
              <>
                <span className="text-line">•</span>
                <span>Latest: {latest.academic_year} · {latest.semester}</span>
              </>
            ) : null}
          </span>
        }
        actions={(
          <>
            {account && !data.is_demo ? (
              <Button variant="secondary" icon={<Bookmark size={14} fill={isSaved ? "currentColor" : "none"} />} onClick={async () => {
                try {
                  await api(`/api/me/courses/${data.id}`, { method: isSaved ? "DELETE" : "POST" });
                  setIsSaved(!isSaved);
                  notify({ type: "success", title: isSaved ? "Course removed from saved" : "Course saved" });
                } catch (caught) {
                  notify({ type: "error", title: "Could not save course", message: caught instanceof Error ? caught.message : undefined });
                }
              }}>{isSaved ? "Saved" : "Save course"}</Button>
            ) : null}
            {authenticated ? <>
            <Button variant="secondary" icon={<Pencil size={14} />} onClick={() => setEditCourseOpen(true)}>
              Edit
            </Button>
            <Button variant="danger" icon={<Trash2 size={14} />} onClick={deleteCourse}>
              Delete
            </Button>
            <Button
              variant="primary"
              icon={<Plus size={14} />}
              onClick={() => {
                setEditing(null);
                setEditorOpen(true);
              }}
            >
              Add offering
            </Button>
            </> : null}
          </>
        )}
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          label="Average AGP"
          value={formatNumber(analytics.average_agp)}
          hint="Arithmetic mean across recorded offerings"
          icon={<GraduationCap size={16} />}
          tone="accent"
        />
        <StatCard
          label="Student-weighted AGP"
          value={formatNumber(analytics.weighted_agp)}
          hint="Weighted by students graded per offering"
          icon={<CalendarDays size={16} />}
        />
        <StatCard
          label="Students graded"
          value={formatInteger(analytics.total_students_graded)}
          hint={`${formatInteger(analytics.total_enrollment)} recorded enrollment`}
          icon={<UserRound size={16} />}
        />
        <StatCard
          label="Failure rate"
          value={analytics.failure_percentage !== null ? `${formatNumber(analytics.failure_percentage, 1)}%` : "—"}
          hint={`${formatInteger(analytics.failure_count)} failing grades recorded`}
          icon={<AlertTriangle size={16} />}
          tone={analytics.failure_percentage !== null && analytics.failure_percentage >= 20 ? "danger" : "default"}
        />
      </div>

      {analytics.offerings_count === 0 ? (
        <Card className="p-4">
          <EmptyState
            icon={<CalendarDays size={18} />}
            title="No offerings recorded for this course"
            description="Add an offering with grade information to unlock historical comparison and classification."
            action={
              <Button
                variant="primary"
                size="sm"
                icon={<Plus size={13} />}
                onClick={() => {
                  setEditing(null);
                  setEditorOpen(true);
                }}
              >
                Add first offering
              </Button>
            }
          />
        </Card>
      ) : (
        <>
          <div className="grid gap-4 lg:grid-cols-[1.5fr_1fr]">
            <ChartFrame
              title="AGP history"
              description="Recorded or computed AGP per offering. Missing values are not interpolated."
              empty={trend.every((point) => point.agp === null)}
              emptyLabel="No AGP values are available for these offerings."
            >
              <AgpTrendChart data={trend} height={244} />
            </ChartFrame>

            <ChartFrame
              title="Aggregate grade distribution"
              description="All recorded grade counts across every offering of this course."
              empty={analytics.aggregate_distribution.length === 0}
              emptyLabel="No grade counts recorded."
            >
              <GradeDonut data={analytics.aggregate_distribution} height={210} />
            </ChartFrame>
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            <Card className="p-4">
              <SectionHeading title="Classification" description="Configured ordered rules, not a teaching rating." />
              <div className="mt-3">
                <ClassificationBadge classification={analytics.classification} />
              </div>
              <div className="mt-3 space-y-1.5 text-[11px] text-muted">
                <div className="flex justify-between">
                  <span>Highest recorded grade</span>
                  <span className="text-ink">{analytics.highest_awarded?.label ?? "—"}</span>
                </div>
                <div className="flex justify-between">
                  <span>Lowest recorded grade</span>
                  <span className="text-ink">{analytics.lowest_awarded?.label ?? "—"}</span>
                </div>
                <div className="flex justify-between">
                  <span>Latest vs oldest AGP</span>
                  <span className="text-ink">
                    {analytics.agp_change !== null ? `${analytics.agp_change > 0 ? "+" : ""}${formatNumber(analytics.agp_change)}` : "—"}
                  </span>
                </div>
              </div>
            </Card>

            <Card className="p-4">
              <SectionHeading title="Grade profile" description="Share of all recorded grades." />
              <div className="mt-3">
                {analytics.aggregate_distribution.length ? (
                  <GradeBarChart data={analytics.aggregate_distribution} height={186} />
                ) : (
                  <p className="py-10 text-center text-xs text-muted">No distribution recorded.</p>
                )}
              </div>
            </Card>

            <Card className="p-4">
              <SectionHeading title="Data quality" description="Warnings surfaced from stored records." />
              {warnings.length ? (
                <div className="mt-3 space-y-2">
                  {warnings.slice(0, 5).map((warning) => (
                    <p key={warning} className="flex items-start gap-1.5 text-[11px] leading-4 text-amber-200/85">
                      <AlertTriangle size={12} className="mt-0.5 shrink-0" />
                      {warning}
                    </p>
                  ))}
                  {warnings.length > 5 ? (
                    <p className="text-[10px] text-muted">+ {warnings.length - 5} more warnings in the data audit.</p>
                  ) : null}
                </div>
              ) : (
                <p className="mt-4 text-[11px] leading-5 text-emerald-300/80">
                  No reconciliation warnings detected for these offerings.
                </p>
              )}
              {authenticated ? <Button size="sm" variant="ghost" className="mt-3 w-full justify-start" onClick={() => navigate("/admin?tab=audit")}>
                Open data audit
              </Button> : null}
            </Card>
          </div>

          <Card className="p-4">
            <SectionHeading
              title="Offering history"
              description="Every recorded term, its instructors, grade counts and warnings."
              actions={authenticated ? (
                <Button size="sm" variant="secondary" icon={<Plus size={13} />} onClick={() => { setEditing(null); setEditorOpen(true); }}>
                  Add
                </Button>
              ) : undefined}
            />
            <div className="mt-3 space-y-2">
              {data.offerings.map((offering) => {
                const isOpen = expanded === offering.id;
                return (
                  <div key={offering.id} className="rounded-xl border border-line/60 bg-midnight/20">
                    <button
                      onClick={() => setExpanded(isOpen ? null : offering.id)}
                      className="flex w-full flex-wrap items-center gap-x-4 gap-y-2 px-3.5 py-3 text-left"
                    >
                      <div className="min-w-[150px] flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-semibold text-ink">
                            {offering.academic_year} · {offering.semester}
                          </span>
                          <VerificationBadge status={offering.verification_status} />
                          {offering.warnings.length ? (
                            <Badge tone="warning">{offering.warnings.length} warning{offering.warnings.length === 1 ? "" : "s"}</Badge>
                          ) : null}
                        </div>
                        <p className="mt-0.5 truncate text-[10.5px] text-muted">
                          {offering.instructors.length
                            ? offering.instructors.map((item) => item.name).join(", ")
                            : "No instructor recorded"}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="num text-sm font-semibold text-sky">
                          {offering.agp !== null ? formatNumber(offering.agp) : "—"}
                        </p>
                        <AgpSourceNote source={offering.agp_source} />
                      </div>
                      <div className="hidden text-right sm:block">
                        <p className="num text-xs text-ink">{formatInteger(offering.students_graded)}</p>
                        <p className="text-[9.5px] text-muted">graded</p>
                      </div>
                      <div className="hidden text-right md:block">
                        <p className="num text-xs text-ink">{offering.total_graded}</p>
                        <p className="text-[9.5px] text-muted">grade entries</p>
                      </div>
                      <div className="shrink-0">
                        <ClassificationBadge classification={offering.classification} compact />
                      </div>
                      <span className="ml-1 shrink-0 text-muted">
                        {isOpen ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                      </span>
                    </button>

                    {isOpen ? (
                      <div className="border-t border-line/60 px-3.5 py-3">
                        <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
                          <div>
                            <p className="mb-2 text-[10px] font-semibold uppercase tracking-[0.1em] text-muted">Grade distribution</p>
                            {offering.grade_distribution.length ? (
                              <>
                                <GradeBarChart data={offering.grade_distribution} height={180} />
                                <div className="mt-2 grid grid-cols-3 gap-1 text-[10.5px] sm:grid-cols-4">
                                  {offering.grade_distribution.map((row) => (
                                    <div key={row.label} className="flex items-center justify-between rounded border border-line/40 px-1.5 py-1">
                                      <span className="font-mono text-sky">{row.label}</span>
                                      <span className="num text-muted">
                                        {row.count} · {row.percentage.toFixed(1)}%
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              </>
                            ) : (
                              <p className="rounded-lg border border-dashed border-line/60 px-3 py-6 text-center text-xs text-muted">
                                No grade counts recorded for this offering.
                              </p>
                            )}
                          </div>
                          <div className="space-y-2">
                            <div className="grid grid-cols-2 gap-2 text-[11px]">
                              <div className="rounded-lg border border-line/50 px-2 py-1.5">
                                <p className="text-[9.5px] uppercase tracking-wide text-muted">Enrollment</p>
                                <p className="num text-ink">{offering.enrollment ?? "—"}</p>
                              </div>
                              <div className="rounded-lg border border-line/50 px-2 py-1.5">
                                <p className="text-[9.5px] uppercase tracking-wide text-muted">Students graded</p>
                                <p className="num text-ink">{offering.students_graded ?? "—"}</p>
                              </div>
                              <div className="rounded-lg border border-line/50 px-2 py-1.5">
                                <p className="text-[9.5px] uppercase tracking-wide text-muted">Reported AGP</p>
                                <p className="num text-ink">{offering.reported_agp !== null ? formatNumber(offering.reported_agp) : "—"}</p>
                              </div>
                              <div className="rounded-lg border border-line/50 px-2 py-1.5">
                                <p className="text-[9.5px] uppercase tracking-wide text-muted">Computed AGP</p>
                                <p className="num text-ink">{offering.computed_agp !== null ? formatNumber(offering.computed_agp) : "—"}</p>
                              </div>
                            </div>
                            <p className="text-[11px] text-muted">
                              Source: <span className="text-ink/80">{offering.source}</span>
                            </p>
                            {offering.notes ? (
                              <p className="rounded-lg border border-line/50 bg-midnight/30 px-2.5 py-2 text-[11px] leading-5 text-ink/80">
                                {offering.notes}
                              </p>
                            ) : null}
                            {offering.warnings.length ? (
                              <div className="space-y-1">
                                {offering.warnings.map((warning) => (
                                  <p key={warning} className="flex items-start gap-1.5 text-[10.5px] leading-4 text-amber-200/80">
                                    <AlertTriangle size={11} className="mt-0.5 shrink-0" /> {warning}
                                  </p>
                                ))}
                              </div>
                            ) : null}
                            {authenticated ? <div className="flex gap-2 pt-1">
                              <Button
                                size="sm"
                                variant="secondary"
                                icon={<Pencil size={12} />}
                                onClick={() => {
                                  setEditing(offering);
                                  setEditorOpen(true);
                                }}
                              >
                                Edit offering
                              </Button>
                              <Button size="sm" variant="danger" icon={<Trash2 size={12} />} onClick={() => deleteOffering(offering)}>
                                Delete
                              </Button>
                            </div> : null}
                          </div>
                        </div>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </Card>
        </>
      )}

      <div className="grid gap-4 lg:grid-cols-[1fr_1fr]">
        <Card className="p-4">
          <SectionHeading title="Instructors linked to this course" description="Derived from recorded offerings; no performance rating is assigned." />
          <div className="mt-3 space-y-1.5">
            {data.instructors.length ? (
              data.instructors.map((instructor) => (
                <button
                  key={instructor.id}
                  onClick={() => navigate(`/professors/${instructor.id}`)}
                  className="flex w-full items-center gap-2 rounded-lg border border-line/50 px-2.5 py-2 text-left transition-colors hover:border-sky/30 hover:bg-elevated/50"
                >
                  <span className="flex h-7 w-7 items-center justify-center rounded-full bg-electric/10 text-sky">
                    <UserRound size={13} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs text-ink">{instructor.name}</span>
                    <span className="block truncate text-[10px] text-muted">{instructor.department ?? "Department not recorded"}</span>
                  </span>
                </button>
              ))
            ) : (
              <p className="py-3 text-xs text-muted">No instructors are linked to this course's offerings.</p>
            )}
          </div>
          {authenticated && data.notes ? (
            <div className="mt-3 rounded-lg border border-line/60 bg-midnight/30 p-3">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-muted">Course notes</p>
              <p className="prose-note mt-1">{data.notes}</p>
            </div>
          ) : null}
          <InlineNote tone="info" className="mt-3">
            AGP reflects the recorded grade distribution. It is not a measure of teaching quality,
            and small cohorts can distort comparisons.
          </InlineNote>
        </Card>

        {authenticated ? <FeedbackPanel courseCode={data.code} title="Your private course notes" /> : (
          <Card className="p-4">
            <SectionHeading title="Record provenance" description="Course records are maintained by the CampusIQ owner." />
            <p className="mt-3 text-xs leading-5 text-muted">
              Private owner notes are not included in public course pages.
            </p>
          </Card>
        )}
      </div>

      <Disclaimer>
        Grade classifications use your configured thresholds and are descriptive only. Percentages
        are computed from recorded counts. Unavailable values are shown as “—” and never estimated.
      </Disclaimer>

      {authenticated ? <OfferingModal
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        onSaved={() => {
          setEditorOpen(false);
          setEditing(null);
          course.reload();
        }}
        courseId={data.id}
        isDemo={data.is_demo}
        gradeScale={data.grade_scale}
        professors={professors.data?.items ?? []}
        offering={editing}
      /> : null}

      <EditCourseModal
        open={editCourseOpen}
        course={data}
        onClose={() => setEditCourseOpen(false)}
        onSaved={() => {
          setEditCourseOpen(false);
          course.reload();
        }}
      />
    </div>
  );
}

function EditCourseModal({
  open,
  course,
  onClose,
  onSaved,
}: {
  open: boolean;
  course: CourseDetailType;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { notify } = useToast();
  const [code, setCode] = useState(course.code);
  const [title, setTitle] = useState(course.title);
  const [department, setDepartment] = useState(course.department ?? "");
  const [notes, setNotes] = useState(course.notes ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setCode(course.code);
      setTitle(course.title);
      setDepartment(course.department ?? "");
      setNotes(course.notes ?? "");
      setError(null);
    }
  }, [open, course]);

  const submit = async () => {
    if (!code.trim() || !title.trim()) {
      setError("Course code and title are required.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await api(`/api/courses/${course.id}`, {
        method: "PUT",
        body: JSON.stringify({
          code: code.trim(),
          title: title.trim(),
          department: department.trim() || null,
          notes: notes.trim() || null,
        }),
      });
      notify({ type: "success", title: "Course updated" });
      onSaved();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not update the course.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Edit course"
      description="Changing the code or title does not alter recorded offerings."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={saving} onClick={submit}>
            Save changes
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-[140px_1fr]">
          <Field label="Course code" required>
            <TextInput value={code} onChange={(event) => setCode(event.target.value)} />
          </Field>
          <Field label="Course title" required>
            <TextInput value={title} onChange={(event) => setTitle(event.target.value)} />
          </Field>
        </div>
        <Field label="Department">
          <TextInput value={department} onChange={(event) => setDepartment(event.target.value)} />
        </Field>
        <Field label="Private notes">
          <TextArea value={notes} onChange={(event) => setNotes(event.target.value)} />
        </Field>
        {error ? <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">{error}</p> : null}
      </div>
    </Modal>
  );
}
