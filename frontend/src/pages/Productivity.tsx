import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import {
  AlarmClock,
  BookOpen,
  CalendarDays,
  Check,
  CheckCircle2,
  ClipboardList,
  Clock3,
  Flame,
  ListChecks,
  NotebookPen,
  Pause,
  Pencil,
  Pin,
  Play,
  Plus,
  RotateCcw,
  Search,
  Square,
  StickyNote,
  Timer,
  Trash2,
  TrendingUp,
} from "lucide-react";
import { api, qs } from "../lib/api";
import { useApi, useDebounce, useInterval } from "../lib/hooks";
import { useConfirm, useToast } from "../lib/contexts";
import type { Note, PlannerBlock, PomodoroData, StudyData, Task } from "../lib/types";
import { formatDateTime, formatMinutes, todayISO } from "../lib/utils";
import {
  Badge,
  Button,
  Card,
  DefinitionRow,
  Disclaimer,
  EmptyState,
  ErrorState,
  Field,
  IconButton,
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
import { ChartFrame, StudyAreaChart } from "../components/charts";

type Tab = "tasks" | "notes" | "planner" | "study" | "timer";

const TABS: { id: Tab; label: string; icon: ReactNode }[] = [
  { id: "tasks", label: "Tasks & deadlines", icon: <ListChecks size={14} /> },
  { id: "notes", label: "Notes", icon: <StickyNote size={14} /> },
  { id: "planner", label: "Day planner", icon: <CalendarDays size={14} /> },
  { id: "study", label: "Study log", icon: <BookOpen size={14} /> },
  { id: "timer", label: "Focus timer", icon: <Timer size={14} /> },
];

export function Productivity() {
  const location = useLocation();
  const getRequestedTab = (search: string): Tab => {
    const requested = new URLSearchParams(search).get("tab");
    const normalized = requested === "todo" ? "tasks"
      : requested === "calendar" ? "planner"
        : requested === "pomodoro" ? "timer" : requested;
    return TABS.some((item) => item.id === normalized) ? normalized as Tab : "tasks";
  };
  const [tab, setTab] = useState<Tab>(() => {
    return getRequestedTab(window.location.search);
  });

  useEffect(() => {
    setTab(getRequestedTab(location.search));
  }, [location.search]);

  return (
    <div className="space-y-5 animate-fade-in">
      <PageHeader
        eyebrow="Productivity"
        title="Your private workflow"
        description="Manage deadlines, notes, planning blocks and study time. As a visitor, your workspace is saved only in this browser—not in the shared CampusIQ database."
      />

      <Tabs items={TABS} active={tab} onChange={setTab} />

      {tab === "tasks" ? <Tasks /> : null}
      {tab === "notes" ? <Notes /> : null}
      {tab === "planner" ? <Planner /> : null}
      {tab === "study" ? <Study /> : null}
      {tab === "timer" ? <FocusTimer /> : null}
    </div>
  );
}

// ----------------------------- tasks -----------------------------

const PRIORITY_TONES = {
  high: "danger",
  medium: "warning",
  low: "neutral",
} as const;

function Tasks() {
  const { notify } = useToast();
  const { confirm } = useConfirm();
  const [filter, setFilter] = useState<"all" | "open" | "done">("open");
  const [category, setCategory] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Task | null>(null);

  const url = useMemo(
    () =>
      `/api/tasks${qs({
        done: filter === "all" ? undefined : filter === "done",
        category: category || undefined,
      })}`,
    [filter, category],
  );
  const data = useApi<Task[]>(url, []);

  const toggle = async (task: Task) => {
    try {
      await api(`/api/tasks/${task.id}`, {
        method: "PUT",
        body: JSON.stringify({ done: !task.done }),
      });
      data.reload();
    } catch (caught) {
      notify({
        type: "error",
        title: "Could not update the task",
        message: caught instanceof Error ? caught.message : undefined,
      });
    }
  };

  const remove = async (task: Task) => {
    const approved = await confirm({
      title: `Delete “${task.title}”?`,
      description: "The task is removed permanently.",
      confirmLabel: "Delete task",
      tone: "danger",
    });
    if (!approved) return;
    try {
      await api(`/api/tasks/${task.id}`, { method: "DELETE" });
      notify({ type: "success", title: "Task deleted" });
      data.reload();
    } catch (caught) {
      notify({
        type: "error",
        title: "Could not delete the task",
        message: caught instanceof Error ? caught.message : undefined,
      });
    }
  };

  const tasks = data.data ?? [];
  const openCount = tasks.filter((task) => !task.done).length;
  const overdue = tasks.filter(
    (task) => !task.done && task.days_left !== null && task.days_left < 0,
  ).length;
  const dueSoon = tasks.filter(
    (task) => !task.done && task.days_left !== null && task.days_left >= 0 && task.days_left <= 3,
  ).length;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          label="Open tasks"
          value={openCount}
          hint="Visible in the current filter list"
          icon={<ClipboardList size={16} />}
          tone="accent"
        />
        <StatCard
          label="Due within 3 days"
          value={dueSoon}
          hint="Open items only"
          icon={<AlarmClock size={16} />}
          tone="warning"
        />
        <StatCard
          label="Overdue"
          value={overdue}
          hint="Open items past their due date"
          icon={<Flame size={16} />}
          tone={overdue ? "danger" : "default"}
        />
        <StatCard
          label="Completed in view"
          value={tasks.length - openCount}
          hint="Shown under this filter"
          icon={<CheckCircle2 size={16} />}
          tone="success"
        />
      </div>

      <Card className="p-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg border border-line bg-midnight/40 p-0.5">
            {(["open", "all", "done"] as const).map((value) => (
              <button
                key={value}
                onClick={() => setFilter(value)}
                className={
                  filter === value
                    ? "rounded-[7px] bg-elevated px-3 py-1.5 text-[11px] font-medium capitalize text-ink"
                    : "rounded-[7px] px-3 py-1.5 text-[11px] capitalize text-muted hover:text-ink"
                }
              >
                {value}
              </button>
            ))}
          </div>
          <SelectInput
            value={category}
            onChange={(event) => setCategory(event.target.value)}
            className="w-[160px]"
            aria-label="Filter by category"
          >
            <option value="">All categories</option>
            <option value="task">Task</option>
            <option value="assignment">Assignment</option>
            <option value="exam">Exam</option>
          </SelectInput>
          <Button
            variant="primary"
            size="sm"
            icon={<Plus size={14} />}
            className="ml-auto"
            onClick={() => {
              setEditing(null);
              setFormOpen(true);
            }}
          >
            Add task
          </Button>
        </div>
      </Card>

      {data.loading && !data.data ? (
        <LoadingState cards={3} label="Loading tasks…" />
      ) : data.error ? (
        <ErrorState message={data.error} onRetry={data.reload} />
      ) : tasks.length === 0 ? (
        <Card className="p-4">
          <EmptyState
            icon={<CheckCircle2 size={18} />}
            title={filter === "done" ? "No completed tasks" : "No tasks in this view"}
            description="Add assignments, exams and reminders with due dates. Overdue items are highlighted rather than hidden."
            action={
              <Button
                size="sm"
                variant="primary"
                onClick={() => {
                  setEditing(null);
                  setFormOpen(true);
                }}
              >
                Add your first task
              </Button>
            }
          />
        </Card>
      ) : (
        <div className="space-y-2">
          {tasks.map((task) => {
            const overdueTask = !task.done && task.days_left !== null && task.days_left < 0;
            return (
              <Card
                key={task.id}
                className={
                  overdueTask
                    ? "flex flex-wrap items-center gap-3 border-red-500/25 p-3"
                    : "flex flex-wrap items-center gap-3 p-3"
                }
              >
                <button
                  onClick={() => toggle(task)}
                  aria-label={task.done ? "Mark as open" : "Mark as complete"}
                  className={
                    task.done
                      ? "flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-emerald-500/20 text-emerald-300"
                      : "flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-line text-transparent transition-colors hover:border-sky/50 hover:text-sky/60"
                  }
                >
                  <Check size={14} />
                </button>
                <div className="min-w-0 flex-1">
                  <p
                    className={
                      task.done
                        ? "truncate text-sm text-muted line-through"
                        : "truncate text-sm font-medium text-ink"
                    }
                  >
                    {task.title}
                  </p>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-muted">
                    <Badge tone={PRIORITY_TONES[task.priority]}>{task.priority}</Badge>
                    <Badge tone="neutral">{task.category}</Badge>
                    {task.course_code ? <span className="font-mono text-sky">{task.course_code}</span> : null}
                    {task.due_date ? (
                      <span className={overdueTask ? "text-red-300" : ""}>
                        {overdueTask
                          ? `Overdue by ${Math.abs(task.days_left ?? 0)} day${Math.abs(task.days_left ?? 0) === 1 ? "" : "s"}`
                          : task.days_left === 0
                            ? "Due today"
                            : task.days_left === 1
                              ? "Due tomorrow"
                              : `Due in ${task.days_left} days`}
                        {task.due_time ? ` · ${task.due_time}` : ""}
                      </span>
                    ) : (
                      <span>No due date</span>
                    )}
                  </div>
                  {task.description ? (
                    <p className="mt-1 line-clamp-2 text-[11px] leading-5 text-muted">{task.description}</p>
                  ) : null}
                </div>
                <div className="flex items-center gap-1">
                  <IconButton
                    label="Edit task"
                    onClick={() => {
                      setEditing(task);
                      setFormOpen(true);
                    }}
                  >
                    <Pencil size={13} />
                  </IconButton>
                  <IconButton label="Delete task" onClick={() => remove(task)}>
                    <Trash2 size={13} />
                  </IconButton>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <TaskModal
        open={formOpen}
        task={editing}
        onClose={() => setFormOpen(false)}
        onSaved={() => {
          setFormOpen(false);
          data.reload();
        }}
      />
    </div>
  );
}

function TaskModal({
  open,
  task,
  onClose,
  onSaved,
}: {
  open: boolean;
  task: Task | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { notify } = useToast();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState<Task["category"]>("task");
  const [courseCode, setCourseCode] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [dueTime, setDueTime] = useState("");
  const [priority, setPriority] = useState<Task["priority"]>("medium");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setTitle(task?.title ?? "");
    setDescription(task?.description ?? "");
    setCategory(task?.category ?? "task");
    setCourseCode(task?.course_code ?? "");
    setDueDate(task?.due_date ?? "");
    setDueTime(task?.due_time ?? "");
    setPriority(task?.priority ?? "medium");
    setError(null);
  }, [open, task]);

  const submit = async () => {
    if (!title.trim()) {
      setError("Task title is required.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const body = {
        title: title.trim(),
        description: description.trim() || null,
        category,
        course_code: courseCode.trim().toUpperCase() || null,
        due_date: dueDate || null,
        due_time: dueTime.trim() || null,
        priority,
      };
      if (task) {
        await api(`/api/tasks/${task.id}`, { method: "PUT", body: JSON.stringify(body) });
        notify({ type: "success", title: "Task updated" });
      } else {
        await api("/api/tasks", { method: "POST", body: JSON.stringify(body) });
        notify({ type: "success", title: "Task created" });
      }
      onSaved();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save the task.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={task ? "Edit task" : "Add task"}
      description="Due dates are optional. When set, remaining days are calculated from the local date."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={saving} onClick={submit}>
            {task ? "Save changes" : "Create task"}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Title" required>
          <TextInput
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="e.g. Submit CS101 assignment"
            autoFocus
          />
        </Field>
        <Field label="Description">
          <TextArea
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="Details, links, submission notes…"
          />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Category">
            <SelectInput
              value={category}
              onChange={(event) => setCategory(event.target.value as Task["category"])}
            >
              <option value="task">Task</option>
              <option value="assignment">Assignment</option>
              <option value="exam">Exam</option>
            </SelectInput>
          </Field>
          <Field label="Course code">
            <TextInput
              value={courseCode}
              onChange={(event) => setCourseCode(event.target.value)}
              placeholder="Optional"
            />
          </Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Due date">
            <TextInput type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} />
          </Field>
          <Field label="Due time">
            <TextInput
              value={dueTime}
              onChange={(event) => setDueTime(event.target.value)}
              placeholder="23:59"
            />
          </Field>
          <Field label="Priority">
            <SelectInput
              value={priority}
              onChange={(event) => setPriority(event.target.value as Task["priority"])}
            >
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
            </SelectInput>
          </Field>
        </div>
        {error ? (
          <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
            {error}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}

// ----------------------------- notes -----------------------------

function Notes() {
  const { notify } = useToast();
  const { confirm } = useConfirm();
  const [search, setSearch] = useState("");
  const debounced = useDebounce(search, 250);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Note | null>(null);

  const url = useMemo(() => `/api/notes${qs({ q: debounced.trim() || undefined })}`, [debounced]);
  const data = useApi<Note[]>(url, []);

  const remove = async (note: Note) => {
    const approved = await confirm({
      title: `Delete “${note.title}”?`,
      description: "The note is removed from your workspace.",
      confirmLabel: "Delete note",
      tone: "danger",
    });
    if (!approved) return;
    try {
      await api(`/api/notes/${note.id}`, { method: "DELETE" });
      notify({ type: "success", title: "Note deleted" });
      data.reload();
    } catch (caught) {
      notify({
        type: "error",
        title: "Could not delete the note",
        message: caught instanceof Error ? caught.message : undefined,
      });
    }
  };

  const togglePin = async (note: Note) => {
    try {
      await api(`/api/notes/${note.id}`, {
        method: "PUT",
        body: JSON.stringify({ pinned: !note.pinned }),
      });
      data.reload();
    } catch (caught) {
      notify({
        type: "error",
        title: "Could not update the note",
        message: caught instanceof Error ? caught.message : undefined,
      });
    }
  };

  const notes = data.data ?? [];

  return (
    <div className="space-y-4">
      <Card className="p-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[220px] flex-1">
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <TextInput
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search titles, content and tags…"
              className="pl-9"
              aria-label="Search notes"
            />
          </div>
          <Button
            variant="primary"
            size="sm"
            icon={<Plus size={14} />}
            onClick={() => {
              setEditing(null);
              setFormOpen(true);
            }}
          >
            New note
          </Button>
        </div>
      </Card>

      {data.loading && !data.data ? (
        <LoadingState cards={4} label="Loading notes…" />
      ) : data.error ? (
        <ErrorState message={data.error} onRetry={data.reload} />
      ) : notes.length === 0 ? (
        <Card className="p-4">
          <EmptyState
            icon={<NotebookPen size={18} />}
            title={debounced ? "No notes match this search" : "No notes yet"}
            description={
              debounced
                ? "Try a shorter phrase or clear the search."
                : "Keep private study notes, course observations and reminders. Notes are never merged into any score."
            }
            action={
              <Button
                size="sm"
                variant="primary"
                onClick={() => {
                  setEditing(null);
                  setFormOpen(true);
                }}
              >
                Write a note
              </Button>
            }
          />
        </Card>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {notes.map((note) => (
            <Card key={note.id} className="flex flex-col p-4 transition-colors hover:border-sky/25">
              <div className="flex items-start gap-2">
                <button
                  onClick={() => {
                    setEditing(note);
                    setFormOpen(true);
                  }}
                  className="min-w-0 flex-1 text-left"
                >
                  <p className="truncate text-sm font-semibold text-ink">{note.title}</p>
                  <p className="mt-1 line-clamp-4 whitespace-pre-wrap text-[11px] leading-5 text-muted">
                    {note.excerpt || "Empty note"}
                  </p>
                </button>
                <IconButton
                  label={note.pinned ? "Unpin note" : "Pin note"}
                  className={note.pinned ? "text-amber-300" : undefined}
                  onClick={() => togglePin(note)}
                >
                  <Pin size={13} />
                </IconButton>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-line/40 pt-2">
                {note.tags
                  ? note.tags
                      .split(",")
                      .map((tag) => tag.trim())
                      .filter(Boolean)
                      .slice(0, 4)
                      .map((tag) => (
                        <Badge key={tag} tone="neutral">
                          {tag}
                        </Badge>
                      ))
                  : null}
                <span className="ml-auto text-[9.5px] text-muted">{formatDateTime(note.updated_at)}</span>
              </div>
              <div className="mt-2 flex justify-end gap-1">
                <Button
                  size="sm"
                  variant="ghost"
                  icon={<Pencil size={11} />}
                  onClick={() => {
                    setEditing(note);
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
                  onClick={() => remove(note)}
                >
                  Delete
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}

      <NoteModal
        open={formOpen}
        note={editing}
        onClose={() => setFormOpen(false)}
        onSaved={() => {
          setFormOpen(false);
          data.reload();
        }}
      />
    </div>
  );
}

function NoteModal({
  open,
  note,
  onClose,
  onSaved,
}: {
  open: boolean;
  note: Note | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { notify } = useToast();
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [tags, setTags] = useState("");
  const [pinned, setPinned] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setTitle(note?.title ?? "");
    setContent(note?.content ?? "");
    setTags(note?.tags ?? "");
    setPinned(note?.pinned ?? false);
    setError(null);
  }, [open, note]);

  const submit = async () => {
    if (!title.trim()) {
      setError("Note title is required.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const body = {
        title: title.trim(),
        content,
        tags: tags.trim() || null,
        pinned,
      };
      if (note) {
        await api(`/api/notes/${note.id}`, { method: "PUT", body: JSON.stringify(body) });
        notify({ type: "success", title: "Note updated" });
      } else {
        await api("/api/notes", { method: "POST", body: JSON.stringify(body) });
        notify({ type: "success", title: "Note created" });
      }
      onSaved();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save the note.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={note ? "Edit note" : "New note"}
          description="Use tags to keep notes searchable in your workspace."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={saving} onClick={submit}>
            {note ? "Save changes" : "Create note"}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Title" required>
          <TextInput
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="e.g. CS101 mid-sem observations"
            autoFocus
          />
        </Field>
        <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
          <Field label="Tags" hint="Comma-separated, for example: CS101, mid-sem, revision.">
            <TextInput
              value={tags}
              onChange={(event) => setTags(event.target.value)}
              placeholder="CS101, revision"
            />
          </Field>
          <label className="flex items-end gap-2 pb-2 text-xs text-muted">
            <input
              type="checkbox"
              checked={pinned}
              onChange={(event) => setPinned(event.target.checked)}
              className="accent-electric"
            />
            Pin to top
          </label>
        </div>
        <Field label="Content">
          <TextArea
            value={content}
            onChange={(event) => setContent(event.target.value)}
            className="min-h-[220px] font-mono text-xs leading-6"
            placeholder="Write freely. Markdown is stored as plain text."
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

// ----------------------------- planner -----------------------------

const BLOCK_COLORS: Record<string, string> = {
  study: "border-sky-500/30 bg-sky-500/5",
  class: "border-electric/30 bg-electric/5",
  personal: "border-emerald-500/25 bg-emerald-500/5",
  break: "border-amber-500/25 bg-amber-500/5",
  other: "border-line bg-elevated/30",
};

function Planner() {
  const { notify } = useToast();
  const { confirm } = useConfirm();
  const [date, setDate] = useState(todayISO());
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<PlannerBlock | null>(null);

  const data = useApi<PlannerBlock[]>(`/api/blocks?start=${date}&end=${date}`, []);

  const remove = async (block: PlannerBlock) => {
    const approved = await confirm({
      title: `Delete “${block.title}”?`,
      description: "The planning block is removed permanently.",
      confirmLabel: "Delete block",
      tone: "danger",
    });
    if (!approved) return;
    try {
      await api(`/api/blocks/${block.id}`, { method: "DELETE" });
      notify({ type: "success", title: "Planning block deleted" });
      data.reload();
    } catch (caught) {
      notify({
        type: "error",
        title: "Could not delete the block",
        message: caught instanceof Error ? caught.message : undefined,
      });
    }
  };

  const blocks = data.data ?? [];
  const totalMinutes = blocks.reduce((sum, block) => {
    const [startH, startM] = block.start_time.split(":").map(Number);
    const [endH, endM] = block.end_time.split(":").map(Number);
    if ([startH, startM, endH, endM].some((value) => !Number.isFinite(value))) return sum;
    return sum + Math.max(0, endH * 60 + endM - (startH * 60 + startM));
  }, 0);

  return (
    <div className="space-y-4">
      <div className="grid gap-3 md:grid-cols-[1fr_2fr]">
        <Card className="p-4">
          <SectionHeading title="Choose a day" description="Blocks are grouped by calendar date." />
          <div className="mt-3 space-y-3">
            <Field label="Date">
              <TextInput type="date" value={date} onChange={(event) => setDate(event.target.value)} />
            </Field>
            <div className="rounded-xl border border-line/60 bg-midnight/30 p-3">
              <p className="text-[10px] uppercase tracking-wide text-muted">Planned time</p>
              <p className="num mt-1 text-2xl font-semibold text-ink">{formatMinutes(totalMinutes)}</p>
              <p className="mt-0.5 text-[10.5px] text-muted">
                {blocks.length} block{blocks.length === 1 ? "" : "s"} for this date
              </p>
            </div>
            <Button
              variant="primary"
              icon={<Plus size={14} />}
              className="w-full"
              onClick={() => {
                setEditing(null);
                setFormOpen(true);
              }}
            >
              Add planning block
            </Button>
          </div>
        </Card>

        <Card className="p-4">
          <SectionHeading
            title="Day plan"
            description="Blocks are manual; nothing is synced from an external calendar."
          />
          {data.loading && !data.data ? (
            <p className="mt-4 text-xs text-muted">Loading blocks…</p>
          ) : data.error ? (
            <ErrorState message={data.error} onRetry={data.reload} />
          ) : blocks.length === 0 ? (
            <EmptyState
              compact
              icon={<CalendarDays size={16} />}
              title="No blocks for this date"
              description="Add study, class, break or personal blocks to sketch the day."
            />
          ) : (
            <div className="mt-4 space-y-2">
              {blocks.map((block) => (
                <div
                  key={block.id}
                  className={`flex flex-wrap items-center gap-3 rounded-xl border px-3 py-2.5 ${BLOCK_COLORS[block.category] ?? BLOCK_COLORS.other}`}
                >
                  <span className="num w-24 shrink-0 text-[11px] font-medium text-ink">
                    {block.start_time}–{block.end_time}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-medium text-ink">{block.title}</span>
                    <span className="text-[10px] capitalize text-muted">{block.category}</span>
                  </span>
                  <IconButton
                    label="Edit block"
                    onClick={() => {
                      setEditing(block);
                      setFormOpen(true);
                    }}
                  >
                    <Pencil size={13} />
                  </IconButton>
                  <IconButton label="Delete block" onClick={() => remove(block)}>
                    <Trash2 size={13} />
                  </IconButton>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      <Disclaimer>
        Planning blocks are a personal sketch. They do not verify attendance, class schedules or official
        timings.
      </Disclaimer>

      <BlockModal
        open={formOpen}
        block={editing}
        date={date}
        onClose={() => setFormOpen(false)}
        onSaved={() => {
          setFormOpen(false);
          data.reload();
        }}
      />
    </div>
  );
}

function BlockModal({
  open,
  block,
  date,
  onClose,
  onSaved,
}: {
  open: boolean;
  block: PlannerBlock | null;
  date: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { notify } = useToast();
  const [title, setTitle] = useState("");
  const [blockDate, setBlockDate] = useState(date);
  const [start, setStart] = useState("09:00");
  const [end, setEnd] = useState("10:00");
  const [category, setCategory] = useState<PlannerBlock["category"]>("study");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setTitle(block?.title ?? "");
    setBlockDate(block?.block_date ?? date);
    setStart(block?.start_time ?? "09:00");
    setEnd(block?.end_time ?? "10:00");
    setCategory(block?.category ?? "study");
    setError(null);
  }, [open, block, date]);

  const submit = async () => {
    if (!title.trim()) {
      setError("Block title is required.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const body = {
        title: title.trim(),
        block_date: blockDate,
        start_time: start.trim(),
        end_time: end.trim(),
        category,
      };
      if (block) {
        await api(`/api/blocks/${block.id}`, { method: "PUT", body: JSON.stringify(body) });
        notify({ type: "success", title: "Planning block updated" });
      } else {
        await api("/api/blocks", { method: "POST", body: JSON.stringify(body) });
        notify({ type: "success", title: "Planning block added" });
      }
      onSaved();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save the block.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={block ? "Edit planning block" : "Add planning block"}
      description="Use a short descriptive title such as “Revise linear algebra”."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={saving} onClick={submit}>
            {block ? "Save changes" : "Add block"}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Title" required>
          <TextInput
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="e.g. Revise linear algebra"
            autoFocus
          />
        </Field>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Date">
            <TextInput
              type="date"
              value={blockDate}
              onChange={(event) => setBlockDate(event.target.value)}
            />
          </Field>
          <Field label="Start">
            <TextInput value={start} onChange={(event) => setStart(event.target.value)} />
          </Field>
          <Field label="End">
            <TextInput value={end} onChange={(event) => setEnd(event.target.value)} />
          </Field>
        </div>
        <Field label="Category">
          <SelectInput
            value={category}
            onChange={(event) => setCategory(event.target.value as PlannerBlock["category"])}
          >
            <option value="study">Study</option>
            <option value="class">Class</option>
            <option value="personal">Personal</option>
            <option value="break">Break</option>
            <option value="other">Other</option>
          </SelectInput>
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

// ----------------------------- study log -----------------------------

function Study() {
  const { notify } = useToast();
  const { confirm } = useConfirm();
  const [formOpen, setFormOpen] = useState(false);
  const data = useApi<StudyData>("/api/study-sessions?days=90");

  const remove = async (id: number, subject: string) => {
    const approved = await confirm({
      title: `Delete the ${subject} session?`,
      description: "The study minutes are removed from your totals.",
      confirmLabel: "Delete session",
      tone: "danger",
    });
    if (!approved) return;
    try {
      await api(`/api/study-sessions/${id}`, { method: "DELETE" });
      notify({ type: "success", title: "Study session deleted" });
      data.reload();
    } catch (caught) {
      notify({
        type: "error",
        title: "Could not delete the session",
        message: caught instanceof Error ? caught.message : undefined,
      });
    }
  };

  if (data.loading && !data.data) return <LoadingState cards={3} label="Loading study log…" />;
  if (data.error) return <ErrorState message={data.error} onRetry={data.reload} />;
  const payload = data.data;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          label="Today"
          value={formatMinutes(payload?.summary.today_minutes ?? 0)}
          hint="Manually logged study time"
          icon={<Clock3 size={16} />}
          tone="accent"
        />
        <StatCard
          label="Last 7 days"
          value={formatMinutes(payload?.summary.week_minutes ?? 0)}
          hint="Rolling seven-day total"
          icon={<TrendingUp size={16} />}
        />
        <StatCard
          label="Streak"
          value={`${payload?.summary.streak_days ?? 0} day${(payload?.summary.streak_days ?? 0) === 1 ? "" : "s"}`}
          hint="Consecutive days with a session"
          icon={<Flame size={16} />}
          tone={(payload?.summary.streak_days ?? 0) > 0 ? "success" : "default"}
        />
        <StatCard
          label="Sessions"
          value={payload?.summary.session_count ?? 0}
          hint="In the last 90 days"
          icon={<BookOpen size={16} />}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.6fr_1fr]">
        <ChartFrame
          title="Study minutes"
          description="Last 90 days of manually logged sessions. Gaps are real zeros, not missing data."
          empty={!payload?.items.length}
          emptyLabel="Log a study session to see the trend."
          height={240}
        >
          <StudyAreaChart data={payload?.chart ?? []} height={240} />
        </ChartFrame>

        <Card className="p-4">
          <SectionHeading
            title="Log a session"
            description="Add focused minutes after they happen."
            actions={<Button size="sm" variant="primary" icon={<Plus size={13} />} onClick={() => setFormOpen(true)}>Add</Button>}
          />
          <div className="mt-3 space-y-2">
            {payload?.by_subject.length ? (
              payload.by_subject.slice(0, 8).map((row) => {
                const max = payload.by_subject[0]?.minutes || 1;
                return (
                  <div key={row.subject}>
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="min-w-0 truncate text-ink/85">{row.subject}</span>
                      <span className="num shrink-0 text-muted">{formatMinutes(row.minutes)}</span>
                    </div>
                    <ProgressBar value={(row.minutes / max) * 100} className="mt-1" />
                  </div>
                );
              })
            ) : (
              <p className="py-6 text-center text-xs text-muted">No study minutes logged yet.</p>
            )}
          </div>
        </Card>
      </div>

      <Card className="p-4">
        <SectionHeading title="Recent sessions" description="Newest first. Every row is a manual entry." />
        {!payload?.items.length ? (
          <EmptyState
            compact
            icon={<BookOpen size={16} />}
            title="Nothing logged"
            description="Study totals are built only from entries you add."
          />
        ) : (
          <div className="mt-3 space-y-1.5">
            {payload.items.slice(0, 30).map((item) => (
              <div
                key={item.id}
                className="flex flex-wrap items-center gap-3 rounded-lg border border-line/50 px-2.5 py-2"
              >
                <span className="num w-16 shrink-0 text-[10.5px] text-muted">{item.session_date}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[11.5px] font-medium text-ink">{item.subject}</span>
                  {item.course_code ? (
                    <span className="font-mono text-[9.5px] text-sky">{item.course_code}</span>
                  ) : null}
                  {item.notes ? (
                    <span className="block truncate text-[10px] text-muted">{item.notes}</span>
                  ) : null}
                </span>
                <span className="num text-[11px] text-sky">{formatMinutes(item.minutes)}</span>
                <IconButton label="Delete study session" onClick={() => remove(item.id, item.subject)}>
                  <Trash2 size={13} />
                </IconButton>
              </div>
            ))}
          </div>
        )}
        <DefinitionRow
          label="Total logged in the last 90 days"
          value={formatMinutes(payload?.summary.period_minutes ?? 0)}
        />
      </Card>

      <Disclaimer>
        Study time is self-reported. It is not verified against screen time or any institute system.
      </Disclaimer>

      <StudyModal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        onSaved={() => {
          setFormOpen(false);
          data.reload();
        }}
      />
    </div>
  );
}

function StudyModal({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: () => void }) {
  const { notify } = useToast();
  const [subject, setSubject] = useState("");
  const [courseCode, setCourseCode] = useState("");
  const [minutes, setMinutes] = useState("45");
  const [date, setDate] = useState(todayISO());
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setSubject("");
    setCourseCode("");
    setMinutes("45");
    setDate(todayISO());
    setNotes("");
    setError(null);
  }, [open]);

  const submit = async () => {
    if (!subject.trim()) {
      setError("Subject is required.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await api("/api/study-sessions", {
        method: "POST",
        body: JSON.stringify({
          subject: subject.trim(),
          course_code: courseCode.trim().toUpperCase() || null,
          minutes: Number(minutes),
          session_date: date,
          notes: notes.trim() || null,
        }),
      });
      notify({ type: "success", title: "Study session logged" });
      onSaved();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not log the session.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Log study time"
      description="Enter actual focused minutes. You can remove an entry later."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={saving} onClick={submit}>
            Log session
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Subject" required>
            <TextInput
              value={subject}
              onChange={(event) => setSubject(event.target.value)}
              placeholder="e.g. Linear algebra revision"
              autoFocus
            />
          </Field>
          <Field label="Course code">
            <TextInput
              value={courseCode}
              onChange={(event) => setCourseCode(event.target.value)}
              placeholder="Optional"
            />
          </Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Minutes" hint="1–1440 minutes per session.">
            <TextInput
              type="number"
              min={1}
              max={1440}
              value={minutes}
              onChange={(event) => setMinutes(event.target.value)}
            />
          </Field>
          <Field label="Date">
            <TextInput type="date" value={date} onChange={(event) => setDate(event.target.value)} />
          </Field>
        </div>
        <Field label="Notes">
          <TextArea
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            placeholder="What did you cover?"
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

// ----------------------------- focus timer -----------------------------

const FOCUS_PRESETS = [25, 45, 60, 5];

function FocusTimer() {
  const { notify } = useToast();
  const data = useApi<PomodoroData>("/api/pomodoro");
  const [minutes, setMinutes] = useState(25);
  const [remaining, setRemaining] = useState(25 * 60);
  const [running, setRunning] = useState(false);
  const [label, setLabel] = useState("Focus session");

  const totalSeconds = minutes * 60;
  const progress = totalSeconds ? ((totalSeconds - remaining) / totalSeconds) * 100 : 0;

  useInterval(() => {
    setRemaining((value) => Math.max(0, value - 1));
  }, running ? 1000 : null);

  useEffect(() => {
    if (!running || remaining > 0) return;
    setRunning(false);
    void (async () => {
      try {
        await api("/api/pomodoro", {
          method: "POST",
          body: JSON.stringify({ label: label.trim() || "Focus session", minutes }),
        });
        notify({ type: "success", title: "Focus session logged", message: `${minutes} minutes recorded.` });
        data.reload();
      } catch (caught) {
        notify({
          type: "error",
          title: "Timer finished but could not be logged",
          message: caught instanceof Error ? caught.message : undefined,
        });
      }
    })();
    // The effect intentionally runs only when the countdown reaches zero.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remaining, running]);

  const choosePreset = (value: number) => {
    setMinutes(value);
    setRemaining(value * 60);
    setRunning(false);
  };

  const reset = () => {
    setRemaining(minutes * 60);
    setRunning(false);
  };

  const logManually = async () => {
    try {
      await api("/api/pomodoro", {
        method: "POST",
        body: JSON.stringify({ label: label.trim() || "Focus session", minutes }),
      });
      notify({ type: "success", title: "Focus session logged" });
      data.reload();
    } catch (caught) {
      notify({
        type: "error",
        title: "Could not log the session",
        message: caught instanceof Error ? caught.message : undefined,
      });
    }
  };

  const remove = async (id: number) => {
    try {
      await api(`/api/pomodoro/${id}`, { method: "DELETE" });
      data.reload();
    } catch (caught) {
      notify({
        type: "error",
        title: "Could not delete the focus session",
        message: caught instanceof Error ? caught.message : undefined,
      });
    }
  };

  const displayMinutes = Math.floor(remaining / 60);
  const displaySeconds = remaining % 60;

  return (
    <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
      <Card className="flex flex-col items-center p-6">
        <Badge tone={running ? "success" : "neutral"} dot>
          {running ? "Running" : remaining === 0 ? "Finished" : "Ready"}
        </Badge>
        <p className="num mt-4 text-[64px] font-semibold leading-none tracking-tight text-ink">
          {String(displayMinutes).padStart(2, "0")}:{String(displaySeconds).padStart(2, "0")}
        </p>
        <ProgressBar
          value={progress}
          tone={remaining === 0 ? "success" : "accent"}
          className="mt-4 w-full max-w-sm"
        />
        <p className="mt-2 text-[11px] text-muted">
          {minutes} minute block · {running ? "stay with it" : "start when ready"}
        </p>

        <div className="mt-4 flex flex-wrap justify-center gap-2">
          {FOCUS_PRESETS.map((value) => (
            <button
              key={value}
              onClick={() => choosePreset(value)}
              className={
                minutes === value
                  ? "rounded-lg border border-electric/40 bg-electric/15 px-3 py-1.5 text-[11px] font-medium text-sky"
                  : "rounded-lg border border-line px-3 py-1.5 text-[11px] text-muted transition-colors hover:text-ink"
              }
            >
              {value} min
            </button>
          ))}
        </div>

        <div className="mt-4 w-full max-w-sm">
          <Field label="Session label">
            <TextInput
              value={label}
              onChange={(event) => setLabel(event.target.value)}
              placeholder="e.g. MA101 problem set"
            />
          </Field>
        </div>

        <div className="mt-4 flex flex-wrap justify-center gap-2">
          {running ? (
            <Button variant="secondary" icon={<Pause size={14} />} onClick={() => setRunning(false)}>
              Pause
            </Button>
          ) : (
            <Button
              variant="primary"
              icon={<Play size={14} />}
              onClick={() => {
                if (remaining === 0) setRemaining(minutes * 60);
                setRunning(true);
              }}
            >
              {remaining === 0 ? "Restart" : "Start"}
            </Button>
          )}
          <Button variant="ghost" icon={<RotateCcw size={14} />} onClick={reset}>
            Reset
          </Button>
          <Button variant="ghost" icon={<Square size={13} />} onClick={logManually}>
            Log block
          </Button>
        </div>

        <InlineNote tone="info" className="mt-4 w-full max-w-sm">
          The timer runs in this browser tab. Completed blocks are recorded locally when the countdown
          reaches zero.
        </InlineNote>
      </Card>

      <div className="space-y-4">
        <Card className="p-4">
          <SectionHeading
            title="Focus stats"
            description="Completed blocks recorded on this device."
          />
          {data.loading && !data.data ? (
            <p className="mt-3 text-xs text-muted">Loading focus stats…</p>
          ) : (
            <div className="mt-3 grid grid-cols-2 gap-2">
              <StatCard
                label="Today"
                value={`${data.data?.summary.today_count ?? 0} blocks`}
                hint={formatMinutes(data.data?.summary.today_minutes ?? 0)}
                icon={<Timer size={15} />}
                tone="accent"
              />
              <StatCard
                label="This week"
                value={`${data.data?.summary.week_count ?? 0} blocks`}
                hint={formatMinutes(data.data?.summary.week_minutes ?? 0)}
                icon={<CalendarDays size={15} />}
              />
            </div>
          )}
        </Card>

        <Card className="p-4">
          <SectionHeading title="Recent blocks" description="Up to 30 most recent entries." />
          <div className="mt-2 space-y-1.5">
            {data.data?.items.length ? (
              data.data.items.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center gap-2 rounded-lg border border-line/50 px-2.5 py-1.5"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[11px] text-ink/85">{item.label}</span>
                    <span className="text-[9.5px] text-muted">{formatDateTime(item.completed_at)}</span>
                  </span>
                  <span className="num text-[11px] text-sky">{formatMinutes(item.minutes)}</span>
                  <IconButton label="Delete focus session" onClick={() => remove(item.id)}>
                    <Trash2 size={12} />
                  </IconButton>
                </div>
              ))
            ) : (
              <p className="py-6 text-center text-xs text-muted">No completed focus blocks yet.</p>
            )}
          </div>
        </Card>

        <Disclaimer>
          Focus timing is a productivity aid, not a measured or verified study metric. Use it however helps
          you.
        </Disclaimer>
      </div>
    </div>
  );
}
