import { useState } from "react";
import { MessageSquarePlus, NotebookPen, Star, Trash2, Clock } from "lucide-react";
import { api } from "../lib/api";
import { useApi } from "../lib/hooks";
import { useConfirm, useToast } from "../lib/contexts";
import type { Feedback } from "../lib/types";
import { formatDate } from "../lib/utils";
import {
  Badge,
  Button,
  EmptyState,
  Field,
  IconButton,
  InlineNote,
  SelectInput,
  TextArea,
  TextInput,
} from "./ui";

export function FeedbackPanel({
  courseCode,
  professorId,
  offeringId,
  title = "Personal notes",
  description = "Private notes only visible to you. These are not official course or professor feedback.",
}: {
  courseCode?: string;
  professorId?: number;
  offeringId?: number;
  title?: string;
  description?: string;
}) {
  const { notify } = useToast();
  const { confirm } = useConfirm();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({
    title: "Personal note",
    personal_notes: "",
    difficulty: "",
    workload_hours: "",
    recommendation: "",
  });

  const params = new URLSearchParams();
  if (courseCode) params.set("course_code", courseCode);
  if (professorId) params.set("professor_id", String(professorId));
  if (offeringId) params.set("offering_id", String(offeringId));
  const feedback = useApi<Feedback[]>(`/api/feedback?${params.toString()}`, []);

  const reset = () => {
    setForm({ title: "Personal note", personal_notes: "", difficulty: "", workload_hours: "", recommendation: "" });
    setError(null);
  };

  const submit = async () => {
    if (!form.personal_notes.trim() && !form.recommendation.trim()) {
      setError("Add a note or a recommendation before saving.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await api("/api/feedback", {
        method: "POST",
        body: JSON.stringify({
          course_code: courseCode ?? null,
          professor_id: professorId ?? null,
          offering_id: offeringId ?? null,
          title: form.title.trim() || "Personal note",
          personal_notes: form.personal_notes.trim(),
          difficulty: form.difficulty ? Number(form.difficulty) : null,
          workload_hours: form.workload_hours ? Number(form.workload_hours) : null,
          recommendation: form.recommendation.trim() || null,
        }),
      });
      notify({ type: "success", title: "Note saved privately" });
      reset();
      setOpen(false);
      feedback.reload();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save the note.");
    } finally {
      setSaving(false);
    }
  };

  const remove = async (item: Feedback) => {
    const approved = await confirm({
      title: "Delete this personal note?",
      description: "This cannot be undone.",
      confirmLabel: "Delete note",
      tone: "danger",
    });
    if (!approved) return;
    try {
      await api(`/api/feedback/${item.id}`, { method: "DELETE" });
      feedback.reload();
    } catch (caught) {
      notify({ type: "error", title: "Could not delete the note", message: caught instanceof Error ? caught.message : undefined });
    }
  };

  return (
    <div className="card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-1.5 text-[13px] font-semibold text-ink">
            <NotebookPen size={14} className="text-sky" /> {title}
          </h3>
          <p className="mt-0.5 text-[11px] leading-4 text-muted">{description}</p>
        </div>
        <Button size="sm" variant="secondary" icon={<MessageSquarePlus size={13} />} onClick={() => setOpen((value) => !value)}>
          {open ? "Close" : "Add note"}
        </Button>
      </div>

      {open ? (
        <div className="mt-3 space-y-2.5 rounded-xl border border-line/70 bg-midnight/30 p-3">
          <Field label="Title">
            <TextInput value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} />
          </Field>
          <Field label="Your note" hint="Observations, study tips, exam format, or anything you want to remember.">
            <TextArea
              value={form.personal_notes}
              onChange={(event) => setForm({ ...form, personal_notes: event.target.value })}
              placeholder="What should future-you know?"
              className="min-h-[76px]"
            />
          </Field>
          <div className="grid gap-2 sm:grid-cols-2">
            <Field label="Perceived difficulty" hint="Your own impression, 1–5">
              <SelectInput value={form.difficulty} onChange={(event) => setForm({ ...form, difficulty: event.target.value })}>
                <option value="">Not rated</option>
                {[1, 2, 3, 4, 5].map((value) => (
                  <option key={value} value={value}>
                    {value} / 5
                  </option>
                ))}
              </SelectInput>
            </Field>
            <Field label="Weekly workload (hours)" hint="Only if you measured it">
              <TextInput
                type="number"
                min={0}
                step="0.5"
                value={form.workload_hours}
                onChange={(event) => setForm({ ...form, workload_hours: event.target.value })}
                placeholder="—"
              />
            </Field>
          </div>
          <Field label="Recommendation">
            <TextInput
              value={form.recommendation}
              onChange={(event) => setForm({ ...form, recommendation: event.target.value })}
              placeholder="e.g. Attend tutorials; past papers are useful"
            />
          </Field>
          {error ? (
            <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">{error}</p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button size="sm" variant="primary" loading={saving} onClick={submit}>
              Save private note
            </Button>
          </div>
        </div>
      ) : null}

      <div className="mt-3 space-y-2">
        {feedback.loading && !feedback.data ? (
          <p className="py-3 text-xs text-muted">Loading notes…</p>
        ) : feedback.data && feedback.data.length ? (
          feedback.data.map((item) => (
            <div key={item.id} className="rounded-xl border border-line/60 bg-midnight/20 p-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-ink">{item.title}</p>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    <Badge tone="outline">
                      {formatDate(item.updated_at)}
                    </Badge>
                    {item.difficulty ? (
                      <Badge tone="warning">
                        <Star size={9} /> {item.difficulty}/5 difficulty
                      </Badge>
                    ) : null}
                    {item.workload_hours != null ? (
                      <Badge tone="neutral">
                        <Clock size={9} /> {item.workload_hours} h/week
                      </Badge>
                    ) : null}
                    <Badge tone="info">private</Badge>
                  </div>
                </div>
                <IconButton label="Delete note" onClick={() => remove(item)}>
                  <Trash2 size={13} />
                </IconButton>
              </div>
              {item.personal_notes ? (
                <p className="mt-2 whitespace-pre-wrap text-[11.5px] leading-5 text-ink/80">{item.personal_notes}</p>
              ) : null}
              {item.recommendation ? (
                <p className="mt-1.5 rounded-md border border-sky-500/20 bg-sky-500/5 px-2 py-1 text-[11px] text-sky-200/90">
                  Recommendation: {item.recommendation}
                </p>
              ) : null}
            </div>
          ))
        ) : (
          <EmptyState
            compact
            icon={<NotebookPen size={16} />}
            title="No personal notes yet"
            description="Add a private note to remember context that published grade data cannot capture."
          />
        )}
      </div>

      <InlineNote tone="info" className="mt-3">
        CampusIQ never merges these notes into aggregate ratings. AGP is derived from recorded grades,
        not from your opinion.
      </InlineNote>
    </div>
  );
}
