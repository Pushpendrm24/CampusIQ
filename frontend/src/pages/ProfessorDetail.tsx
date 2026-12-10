import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  ArrowLeft,
  Bookmark,
  BookOpen,
  CalendarDays,
  GraduationCap,
  Pencil,
  Trash2,
  TrendingUp,
  UserRound,
  Users,
} from "lucide-react";
import { api } from "../lib/api";
import { useApi } from "../lib/hooks";
import { useConfirm, useToast } from "../lib/contexts";
import type { ProfessorDetail as ProfessorDetailType } from "../lib/types";
import { formatInteger, formatNumber } from "../lib/utils";
import {
  Badge,
  Button,
  Card,
  DefinitionRow,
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
import { AgpTrendChart, ChartFrame, GradeDonut } from "../components/charts";
import { ClassificationBadge, ConsistencyBadge, FailBadge } from "../components/indicators";
import { FeedbackPanel } from "../components/FeedbackPanel";
import { useAuth } from "../lib/auth";

export function ProfessorDetail() {
  const { professorId } = useParams();
  const navigate = useNavigate();
  const { notify } = useToast();
  const { confirm } = useConfirm();
  const { authenticated, account } = useAuth();
  const professor = useApi<ProfessorDetailType>(
    professorId ? `/api/professors/${professorId}` : null,
  );
  const [editOpen, setEditOpen] = useState(false);
  const [isSaved, setIsSaved] = useState(false);
  const tracked = useRef<number | null>(null);

  useEffect(() => {
    if (!professor.data || tracked.current === professor.data.id) return;
    tracked.current = professor.data.id;
    api(account ? "/api/me/activity" : "/api/activity/view", {
      method: "POST",
      body: JSON.stringify({
        kind: "professor",
        ref_id: professor.data.id,
        label: professor.data.name,
      }),
    }).catch(() => {
      // Recent activity is non-critical.
    });
  }, [professor.data, account]);

  useEffect(() => {
    if (!account || !professor.data) return;
    api<{ saved_professors: { id: number }[] }>("/api/me")
      .then((data) => setIsSaved(data.saved_professors.some((item) => item.id === professor.data?.id)))
      .catch(() => setIsSaved(false));
  }, [account, professor.data?.id]);

  const trend = useMemo(
    () =>
      (professor.data?.analytics.trend ?? []).map((item) => ({
        label: item.label,
        agp: item.agp,
      })),
    [professor.data],
  );

  if (professor.loading && !professor.data) {
    return <LoadingState cards={4} label="Opening professor record…" />;
  }
  if (professor.error && !professor.data) {
    return <ErrorState message={professor.error} onRetry={professor.reload} />;
  }
  if (!professor.data) return null;

  const data = professor.data;
  const analytics = data.analytics;

  const remove = async () => {
    const approved = await confirm({
      title: `Delete ${data.name}?`,
      description:
        "The professor record is removed. Offerings remain, but they will no longer list this instructor.",
      confirmLabel: "Delete professor",
      tone: "danger",
    });
    if (!approved) return;
    try {
      await api(`/api/professors/${data.id}`, { method: "DELETE" });
      notify({ type: "success", title: "Professor deleted" });
      navigate("/professors");
    } catch (caught) {
      notify({
        type: "error",
        title: "Could not delete professor",
        message: caught instanceof Error ? caught.message : undefined,
      });
    }
  };

  return (
    <div className="space-y-5 animate-fade-in">
      <button
        onClick={() => navigate("/professors")}
        className="inline-flex items-center gap-1 text-[11px] font-medium text-muted transition-colors hover:text-ink"
      >
        <ArrowLeft size={13} /> Back to professors
      </button>

      <PageHeader
        eyebrow={
          <span className="flex items-center gap-2">
            <Users size={12} /> {data.department ?? "Department not recorded"}
            {data.is_demo ? <Badge tone="warning">demo sandbox</Badge> : null}
          </span>
        }
        title={data.name}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <span>
              {analytics.offerings_count} recorded offering{analytics.offerings_count === 1 ? "" : "s"} across{" "}
              {analytics.courses_count} course{analytics.courses_count === 1 ? "" : "s"}
            </span>
            <span className="text-line">•</span>
            <span>{formatInteger(analytics.total_students_graded)} graded students</span>
          </span>
        }
        actions={
          <>
            {account && !data.is_demo ? (
              <Button variant="secondary" icon={<Bookmark size={14} fill={isSaved ? "currentColor" : "none"} />} onClick={async () => {
                try {
                  await api(`/api/me/professors/${data.id}`, { method: isSaved ? "DELETE" : "POST" });
                  setIsSaved(!isSaved);
                  notify({ type: "success", title: isSaved ? "Professor removed from saved" : "Professor saved" });
                } catch (caught) {
                  notify({ type: "error", title: "Could not save professor", message: caught instanceof Error ? caught.message : undefined });
                }
              }}>{isSaved ? "Saved" : "Save professor"}</Button>
            ) : null}
            {authenticated ? (
              <>
                <Button variant="secondary" icon={<Pencil size={14} />} onClick={() => setEditOpen(true)}>
                  Edit
                </Button>
                <Button variant="danger" icon={<Trash2 size={14} />} onClick={remove}>
                  Delete
                </Button>
              </>
            ) : null}
            <Button
              variant="primary"
              icon={<TrendingUp size={14} />}
              onClick={() => navigate(`/professors/compare?ids=${data.id}`)}
            >
              Compare
            </Button>
          </>
        }
      />

      {analytics.offerings_count === 0 ? (
        <Card className="p-4">
          <EmptyState
            icon={<BookOpen size={18} />}
            title="No offerings linked to this professor yet"
            description="Link this professor to a course offering from the course page. Teaching analytics appear once at least one offering is recorded."
            action={
              <Button variant="primary" size="sm" onClick={() => navigate("/courses")}>
                Browse courses
              </Button>
            }
          />
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard
              label="Average AGP"
              value={formatNumber(analytics.average_agp)}
              hint="Simple mean across recorded offerings"
              icon={<GraduationCap size={16} />}
              tone="accent"
            />
            <StatCard
              label="Weighted AGP"
              value={formatNumber(analytics.weighted_agp)}
              hint="Weighted by students graded"
              icon={<CalendarDays size={16} />}
            />
            <StatCard
              label="Students graded"
              value={formatInteger(analytics.total_students_graded)}
              hint={`${analytics.offerings_count} offering sample`}
              icon={<UserRound size={16} />}
            />
            <StatCard
              label="Spread (std dev)"
              value={formatNumber(analytics.std_dev)}
              hint={`Range ${formatNumber(analytics.agp_min)} – ${formatNumber(analytics.agp_max)}`}
              icon={<TrendingUp size={16} />}
            />
          </div>

          <div className="grid gap-4 lg:grid-cols-[1.5fr_1fr]">
            <ChartFrame
              title="AGP by recorded offering"
              description="Every recorded term in order. Missing values are shown as gaps, never estimated."
              empty={trend.every((point) => point.agp === null)}
              emptyLabel="No AGP values recorded for this professor."
            >
              <AgpTrendChart data={trend} height={250} />
            </ChartFrame>

            <ChartFrame
              title="Aggregate grade distribution"
              description="Combined counts across all linked offerings."
              empty={analytics.aggregate_distribution.length === 0}
              emptyLabel="No grade counts recorded."
            >
              <GradeDonut data={analytics.aggregate_distribution} height={220} />
            </ChartFrame>
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            <Card className="p-4">
              <SectionHeading
                title="Grading consistency"
                description="Based on the spread of recorded AGP values."
              />
              <div className="mt-3">
                <ConsistencyBadge consistency={analytics.consistency} />
              </div>
              <div className="mt-3">
                <DefinitionRow label="Lowest AGP" value={formatNumber(analytics.agp_min)} />
                <DefinitionRow label="Highest AGP" value={formatNumber(analytics.agp_max)} />
                <DefinitionRow label="Simple average" value={formatNumber(analytics.offering_average_agp)} />
                <DefinitionRow
                  label="Failure percentage"
                  value={
                    analytics.failure_percentage !== null
                      ? `${formatNumber(analytics.failure_percentage, 1)}%`
                      : "—"
                  }
                />
              </div>
            </Card>

            <Card className="p-4">
              <SectionHeading
                title="Highlights"
                description="Extremes from recorded offerings only."
              />
              <div className="mt-3 space-y-2.5 text-[11.5px]">
                <HighlightRow
                  label="Most frequent course"
                  value={
                    analytics.highlights.most_frequent_course
                      ? `${analytics.highlights.most_frequent_course.course_code} · ${analytics.highlights.most_frequent_course.times_taught}×`
                      : "—"
                  }
                />
                <HighlightRow
                  label="Highest recorded AGP"
                  value={
                    analytics.highlights.highest_agp
                      ? `${analytics.highlights.highest_agp.course_code} · ${formatNumber(analytics.highlights.highest_agp.agp)}`
                      : "—"
                  }
                />
                <HighlightRow
                  label="Lowest recorded AGP"
                  value={
                    analytics.highlights.lowest_agp
                      ? `${analytics.highlights.lowest_agp.course_code} · ${formatNumber(analytics.highlights.lowest_agp.agp)}`
                      : "—"
                  }
                />
                <HighlightRow
                  label="Most top-heavy term"
                  value={
                    analytics.highlights.most_generous
                      ? `${analytics.highlights.most_generous.course_code} · ${analytics.highlights.most_generous.academic_year}`
                      : "—"
                  }
                />
                <HighlightRow
                  label="Strictest term"
                  value={
                    analytics.highlights.toughest
                      ? `${analytics.highlights.toughest.course_code} · ${analytics.highlights.toughest.academic_year}`
                      : "—"
                  }
                />
              </div>
              <InlineNote tone="warning" className="mt-3">
                These labels describe grade distributions, not teaching ability. Small cohorts can
                produce extreme values.
              </InlineNote>
            </Card>

            <Card className="p-4">
              <SectionHeading
                title="Courses taught"
                description="Aggregated from linked offerings."
              />
              <div className="mt-3 space-y-1.5">
                {analytics.courses.length ? (
                  analytics.courses.map((course) => (
                    <button
                      key={course.course_id}
                      onClick={() => navigate(`/courses/${course.course_id}`)}
                      className="flex w-full items-center gap-2 rounded-lg border border-line/50 px-2.5 py-2 text-left transition-colors hover:border-sky/30 hover:bg-elevated/50"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[11.5px] font-medium text-ink">
                          {course.course_code} · {course.course_title}
                        </span>
                        <span className="block text-[10px] text-muted">
                          {course.times_taught}× · {formatInteger(course.total_students)} students
                        </span>
                      </span>
                      <span className="num shrink-0 text-xs font-semibold text-sky">
                        {formatNumber(course.average_agp)}
                      </span>
                    </button>
                  ))
                ) : (
                  <p className="text-xs text-muted">No courses recorded.</p>
                )}
              </div>
            </Card>
          </div>

          <Card className="p-4">
            <SectionHeading
              title="Teaching history"
              description="Every linked offering with its available evidence."
            />
            <div className="table-wrap mt-3">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Term</th>
                    <th>Course</th>
                    <th>Students</th>
                    <th>AGP</th>
                    <th>Failure</th>
                    <th>Classification</th>
                  </tr>
                </thead>
                <tbody>
                  {analytics.teaching_history.map((row) => (
                    <tr key={row.offering_id}>
                      <td className="whitespace-nowrap text-xs text-muted">
                        {row.academic_year} · {row.semester}
                      </td>
                      <td>
                        <button
                          onClick={() => navigate(`/courses/${row.course_id}`)}
                          className="text-left text-xs text-ink transition-colors hover:text-sky"
                        >
                          <span className="font-mono text-sky">{row.course_code}</span>
                          <span className="block text-[10px] text-muted">{row.course_title}</span>
                        </button>
                      </td>
                      <td className="num text-xs">{row.students ?? "—"}</td>
                      <td className="num text-xs">
                        <span className="font-medium text-ink">{formatNumber(row.agp)}</span>
                        <span className="ml-1 text-[9px] text-muted">
                          {row.agp_source === "reported" ? "reported" : row.agp_source.startsWith("computed") ? "computed" : ""}
                        </span>
                      </td>
                      <td className="text-xs">
                        <FailBadge percentage={row.failure_percentage} />
                      </td>
                      <td className="text-xs">
                        <ClassificationBadge
                          compact
                          classification={{
                            code: row.classification,
                            label: CLASSIFICATION_LABELS[row.classification] ?? row.classification,
                            reason: "",
                          }}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-[10.5px] leading-4 text-muted">
              {analytics.methodology.note}
            </p>
          </Card>
        </>
      )}

      <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
        {authenticated ? <FeedbackPanel
          professorId={data.id}
          title="Your private notes on this professor"
          description="Subjective context is stored privately and never merged into any score."
        /> : (
          <Card className="p-4">
            <SectionHeading title="Record provenance" description="Professor records are maintained by the CampusIQ owner." />
            <p className="mt-3 text-xs leading-5 text-muted">Private owner notes are not included in public professor pages.</p>
          </Card>
        )}
        <Card className="p-4">
          <SectionHeading title="Methodology" description="How these figures are produced." />
          <div className="mt-3 space-y-2 text-[11px] leading-5 text-muted">
            <p>{analytics.methodology.weighted_average}</p>
            <p>{analytics.methodology.simple_average}</p>
            <p>{analytics.methodology.std_dev}</p>
            <div className="rounded-lg border border-line/60 bg-midnight/30 p-2.5">
              <p className="font-medium text-ink/90">Record evidence</p>
              <p className="mt-1">
                Source values are stored exactly as imported or entered. This page never estimates a
                missing AGP, failure rate or grade count.
              </p>
            </div>
          </div>
          {authenticated && data.notes ? (
            <div className="mt-3 rounded-lg border border-line/60 bg-midnight/30 p-3">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-muted">Private notes</p>
              <p className="prose-note mt-1">{data.notes}</p>
            </div>
          ) : null}
        </Card>
      </div>

      <Disclaimer>
        {data.rating_disclaimer} CampusIQ does not expose a single “professor rating”. AGP reflects
        recorded grades and is not a measure of teaching quality.
      </Disclaimer>

      {authenticated ? <EditProfessorModal
        open={editOpen}
        data={data}
        onClose={() => setEditOpen(false)}
        onSaved={() => {
          setEditOpen(false);
          professor.reload();
        }}
      /> : null}
    </div>
  );
}

const CLASSIFICATION_LABELS: Record<string, string> = {
  insufficient_data: "Insufficient data",
  low_average: "Low average grade",
  top_heavy: "Top-heavy grading",
  b_dominated: "B-dominated grading",
  strict: "Strict grading",
  normal: "Normal distribution",
};

function HighlightRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-line/40 pb-2 last:border-0 last:pb-0">
      <span className="text-muted">{label}</span>
      <span className="text-right font-medium text-ink/90">{value}</span>
    </div>
  );
}

function EditProfessorModal({
  open,
  data,
  onClose,
  onSaved,
}: {
  open: boolean;
  data: ProfessorDetailType;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { notify } = useToast();
  const [name, setName] = useState(data.name);
  const [department, setDepartment] = useState(data.department ?? "");
  const [notes, setNotes] = useState(data.notes ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setName(data.name);
      setDepartment(data.department ?? "");
      setNotes(data.notes ?? "");
      setError(null);
    }
  }, [open, data]);

  const submit = async () => {
    if (!name.trim()) {
      setError("Professor name is required.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await api(`/api/professors/${data.id}`, {
        method: "PUT",
        body: JSON.stringify({
          name: name.trim(),
          department: department.trim() || null,
          notes: notes.trim() || null,
        }),
      });
      notify({ type: "success", title: "Professor updated" });
      onSaved();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not update the professor.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Edit professor"
      description="Renaming a professor updates every linked offering view."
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
        <Field label="Full name" required>
          <TextInput value={name} onChange={(event) => setName(event.target.value)} />
        </Field>
        <Field label="Department">
          <TextInput value={department} onChange={(event) => setDepartment(event.target.value)} />
        </Field>
        <Field label="Private notes">
          <TextArea value={notes} onChange={(event) => setNotes(event.target.value)} />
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
