import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Calculator, Check, Users } from "lucide-react";
import { api } from "../lib/api";
import { useToast } from "../lib/contexts";
import type { OfferingSummary, ProfessorListItem } from "../lib/types";
import { cx, formatNumber } from "../lib/utils";
import {
  Button,
  Field,
  InlineNote,
  Modal,
  SelectInput,
  TextArea,
  TextInput,
  Toggle,
} from "./ui";

const SEMESTERS = ["Odd", "Even", "Summer"] as const;
const VERIFICATION = ["unverified", "partial", "verified"] as const;

type Semester = (typeof SEMESTERS)[number];
type Verification = (typeof VERIFICATION)[number];

export function OfferingModal({
  open,
  onClose,
  onSaved,
  courseId,
  isDemo,
  gradeScale,
  professors,
  offering,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
  courseId: number;
  isDemo: boolean;
  gradeScale: { label: string; points: number }[];
  professors: ProfessorListItem[];
  offering: OfferingSummary | null;
}) {
  const { notify } = useToast();
  const [year, setYear] = useState("2025-26");
  const [semester, setSemester] = useState<Semester>("Odd");
  const [enrollment, setEnrollment] = useState("");
  const [studentsGraded, setStudentsGraded] = useState("");
  const [agp, setAgp] = useState("");
  const [source, setSource] = useState("Manual entry");
  const [verification, setVerification] = useState<Verification>("unverified");
  const [notes, setNotes] = useState("");
  const [instructorIds, setInstructorIds] = useState<number[]>([]);
  const [grades, setGrades] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const labels = useMemo(() => {
    const list = gradeScale.map((item) => item.label);
    for (const row of offering?.grade_distribution ?? []) {
      if (!list.includes(row.label)) list.push(row.label);
    }
    return list;
  }, [gradeScale, offering]);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (offering) {
      setYear(offering.academic_year);
      setSemester(offering.semester as Semester);
      setEnrollment(offering.enrollment === null ? "" : String(offering.enrollment));
      setStudentsGraded(offering.students_graded === null ? "" : String(offering.students_graded));
      setAgp(offering.reported_agp === null ? "" : String(offering.reported_agp));
      setSource(offering.source || "Manual entry");
      setVerification((offering.verification_status as Verification) || "unverified");
      setNotes(offering.notes ?? "");
      setInstructorIds(offering.instructors.map((item) => item.id));
      const counts: Record<string, string> = {};
      for (const label of labels) counts[label] = "";
      for (const row of offering.grade_distribution) {
        counts[row.label] = row.count ? String(row.count) : "";
      }
      setGrades(counts);
    } else {
      setYear("2025-26");
      setSemester("Odd");
      setEnrollment("");
      setStudentsGraded("");
      setAgp("");
      setSource("Manual entry");
      setVerification("unverified");
      setNotes("");
      setInstructorIds([]);
      const counts: Record<string, string> = {};
      for (const label of labels) counts[label] = "";
      setGrades(counts);
    }
  }, [open, offering, labels]);

  const totalGrades = useMemo(
    () =>
      Object.values(grades).reduce((sum, value) => {
        const number = Number(value);
        return sum + (Number.isFinite(number) && number > 0 ? Math.floor(number) : 0);
      }, 0),
    [grades],
  );

  const studentsNumber = studentsGraded.trim() === "" ? null : Number(studentsGraded);
  const enrollmentNumber = enrollment.trim() === "" ? null : Number(enrollment);
  const agpNumber = agp.trim() === "" ? null : Number(agp);

  const mismatch =
    studentsNumber !== null && totalGrades > 0 && studentsNumber !== totalGrades;
  const overEnrollment =
    studentsNumber !== null && enrollmentNumber !== null && studentsNumber > enrollmentNumber;

  const submit = async () => {
    setError(null);
    if (!/^\d{4}-?\d{2,4}$/.test(year.trim())) {
      setError("Academic year must look like 2025-26.");
      return;
    }
    if (mismatch) {
      setError(`Grade counts total ${totalGrades}, which does not match students graded (${studentsNumber}).`);
      return;
    }
    if (overEnrollment) {
      setError("Students graded cannot exceed enrollment.");
      return;
    }
    if (agpNumber !== null && (Number.isNaN(agpNumber) || agpNumber < 0 || agpNumber > 10)) {
      setError("Reported AGP must be between 0 and 10 (or blank).");
      return;
    }
    setSaving(true);
    const payload = {
      course_id: courseId,
      academic_year: year.trim(),
      semester,
      enrollment: enrollmentNumber,
      students_graded: studentsNumber,
      agp: agpNumber,
      source: source.trim() || "Manual entry",
      verification_status: verification,
      notes: notes.trim() || null,
      instructor_ids: instructorIds,
      grades: labels
        .map((label) => ({ label, count: Math.max(0, Math.floor(Number(grades[label] || 0))) }))
        .filter((row) => row.count > 0),
      ...(offering ? {} : { is_demo: isDemo }),
    };
    try {
      if (offering) {
        await api(`/api/courses/offerings/${offering.id}`, {
          method: "PUT",
          body: JSON.stringify(payload),
        });
        notify({ type: "success", title: "Offering updated" });
      } else {
        await api("/api/courses/offerings", { method: "POST", body: JSON.stringify(payload) });
        notify({ type: "success", title: "Offering added" });
      }
      onSaved();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save the offering.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="xl"
      title={offering ? "Edit offering" : "Add an offering"}
      description="Record only what is available in your source. Blank values remain unavailable and are never estimated."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={saving} onClick={submit}>
            {offering ? "Save changes" : "Add offering"}
          </Button>
        </>
      }
    >
      <div className="grid gap-5 lg:grid-cols-[1.15fr_1fr]">
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Academic year" required hint="Accepts 2025-26 or 2025.">
              <TextInput value={year} onChange={(event) => setYear(event.target.value)} placeholder="2025-26" />
            </Field>
            <Field label="Semester" required>
              <SelectInput value={semester} onChange={(event) => setSemester(event.target.value as Semester)}>
                {SEMESTERS.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </SelectInput>
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Enrollment" hint="Total registered">
              <TextInput
                type="number"
                min={0}
                value={enrollment}
                onChange={(event) => setEnrollment(event.target.value)}
                placeholder="—"
              />
            </Field>
            <Field label="Students graded" hint="Count with grades">
              <TextInput
                type="number"
                min={0}
                value={studentsGraded}
                onChange={(event) => setStudentsGraded(event.target.value)}
                placeholder="—"
              />
            </Field>
            <Field label="Reported AGP" hint="0–10, if published">
              <TextInput
                type="number"
                step="0.01"
                min={0}
                max={10}
                value={agp}
                onChange={(event) => setAgp(event.target.value)}
                placeholder="—"
              />
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Source" hint="Where this record came from">
              <TextInput value={source} onChange={(event) => setSource(event.target.value)} placeholder="Official grade sheet" />
            </Field>
            <Field label="Verification">
              <SelectInput value={verification} onChange={(event) => setVerification(event.target.value as Verification)}>
                <option value="unverified">Unverified</option>
                <option value="partial">Partially verified</option>
                <option value="verified">Verified</option>
              </SelectInput>
            </Field>
          </div>
          <Field label="Notes">
            <TextArea value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Optional context about this offering." className="min-h-[72px]" />
          </Field>

          <div>
            <p className="label">Instructors</p>
            {professors.length === 0 ? (
              <p className="rounded-lg border border-line/60 px-3 py-2 text-xs text-muted">
                No professors exist in this dataset yet. Add one from the Professors page first.
              </p>
            ) : (
              <div className="max-h-40 overflow-y-auto rounded-lg border border-line/70 p-1.5">
                {professors.map((professor) => {
                  const checked = instructorIds.includes(professor.id);
                  return (
                    <button
                      key={professor.id}
                      type="button"
                      onClick={() =>
                        setInstructorIds((current) =>
                          current.includes(professor.id)
                            ? current.filter((id) => id !== professor.id)
                            : [...current, professor.id],
                        )
                      }
                      className={cx(
                        "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors",
                        checked ? "bg-electric/10 text-sky" : "text-muted hover:bg-elevated/60 hover:text-ink",
                      )}
                    >
                      <span
                        className={cx(
                          "flex h-4 w-4 items-center justify-center rounded border",
                          checked ? "border-electric bg-electric text-white" : "border-line",
                        )}
                      >
                        {checked ? <Check size={11} /> : null}
                      </span>
                      <Users size={12} className="shrink-0" />
                      <span className="min-w-0 flex-1 truncate">{professor.name}</span>
                      <span className="shrink-0 text-[10px] text-muted">{professor.department ?? ""}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <p className="label mb-0">Grade distribution</p>
              <p className="text-[10.5px] text-muted">Counts, not percentages. Leave blank if unavailable.</p>
            </div>
            <div className="text-right">
              <p className="text-[9.5px] uppercase tracking-wide text-muted">Counted total</p>
              <p className={cx("num text-sm font-semibold", mismatch ? "text-amber-300" : "text-ink")}>{totalGrades}</p>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
            {labels.map((label) => {
              const points = gradeScale.find((item) => item.label === label)?.points;
              return (
                <label
                  key={label}
                  className="flex items-center gap-1.5 rounded-lg border border-line/60 bg-midnight/30 px-2 py-1.5"
                >
                  <span className="w-7 shrink-0 font-mono text-[11px] font-semibold text-sky">{label}</span>
                  <input
                    type="number"
                    min={0}
                    value={grades[label] ?? ""}
                    onChange={(event) => setGrades((current) => ({ ...current, [label]: event.target.value }))}
                    className="h-6 w-full min-w-0 bg-transparent text-right text-xs text-ink focus:outline-none"
                    placeholder="0"
                    aria-label={`Grade ${label} count`}
                  />
                  <span className="shrink-0 text-[9px] text-muted">{points !== undefined ? `${points}pt` : "?"}</span>
                </label>
              );
            })}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="secondary"
              icon={<Calculator size={13} />}
              onClick={() => {
                if (totalGrades > 0) setStudentsGraded(String(totalGrades));
              }}
            >
              Use total as students graded
            </Button>
          </div>

          {mismatch ? (
            <InlineNote tone="warning">
              <span className="flex items-center gap-1.5 font-medium">
                <AlertTriangle size={12} /> Reconciliation required
              </span>
              Grade counts total <strong>{totalGrades}</strong>, but students graded is{" "}
              <strong>{studentsNumber}</strong>. Adjust one value or use the helper above so the
              record is internally consistent.
            </InlineNote>
          ) : null}
          {overEnrollment ? (
            <InlineNote tone="danger">Students graded cannot exceed recorded enrollment.</InlineNote>
          ) : null}
          {!mismatch && totalGrades > 0 && studentsNumber === totalGrades ? (
            <InlineNote tone="success">
              Grade counts reconcile with students graded ({formatNumber(totalGrades, 0)}).
            </InlineNote>
          ) : null}
          {agpNumber !== null && totalGrades > 0 ? (
            <p className="text-[10.5px] leading-4 text-muted">
              Reported AGP is kept as provided. The app separately computes an AGP from grade counts
              using your configured scale; discrepancies are surfaced as warnings.
            </p>
          ) : null}
          <InlineNote tone="info">
            {offering
              ? "If grade counts change on a verified record, re-check the source before saving."
              : "New offerings are linked to this course only. Demo and real records cannot be mixed."}
          </InlineNote>
          {error ? (
            <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs leading-5 text-red-300">{error}</p>
          ) : null}
        </div>
      </div>
      <div className="mt-4 border-t border-line/60 pt-3">
        <Toggle
          checked={verification === "verified"}
          onChange={(value) => setVerification(value ? "verified" : "unverified")}
          label="Mark this record as verified"
          description="Only use this when you have checked the values against the original source."
        />
      </div>
    </Modal>
  );
}
