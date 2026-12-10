import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { GitCompareArrows, Plus, Search, Users, X } from "lucide-react";
import { api } from "../lib/api";
import { useApi, useDebounce } from "../lib/hooks";
import { useMode, useToast } from "../lib/contexts";
import { useAuth } from "../lib/auth";
import type { PageResult, ProfessorListItem } from "../lib/types";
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

export function Professors() {
  const { mode } = useMode();
  const { authenticated } = useAuth();
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const debounced = useDebounce(search, 280);
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState("name");
  const [order, setOrder] = useState("asc");
  const [addOpen, setAddOpen] = useState(false);
  const [selected, setSelected] = useState<number[]>([]);

  useEffect(() => {
    setPage(1);
  }, [debounced, sort, order, mode]);

  const url = useMemo(() => {
    const params = new URLSearchParams({
      mode,
      page: String(page),
      page_size: "12",
      sort,
      order,
    });
    if (debounced.trim()) params.set("q", debounced.trim());
    return `/api/professors?${params.toString()}`;
  }, [mode, page, sort, order, debounced]);

  const professors = useApi<PageResult<ProfessorListItem>>(url);

  const toggleSelected = (id: number) => {
    setSelected((current) => {
      if (current.includes(id)) return current.filter((value) => value !== id);
      if (current.length >= 6) return current;
      return [...current, id];
    });
  };

  return (
    <div className="space-y-5 animate-fade-in">
      <PageHeader
        eyebrow="Professor intelligence"
        title="Professors"
        description="Teaching records assembled only from offerings you have recorded. No public ratings are scraped and no quality score is invented."
        actions={
          <>
            <Button
              variant="secondary"
              icon={<GitCompareArrows size={14} />}
              disabled={selected.length < 2}
              onClick={() => navigate(`/professors/compare?ids=${selected.join(",")}`)}
            >
              Compare {selected.length ? `(${selected.length})` : ""}
            </Button>
            {authenticated ? (
              <Button variant="primary" icon={<Plus size={15} />} onClick={() => setAddOpen(true)}>
                Add professor
              </Button>
            ) : null}
          </>
        }
      />

      <Card className="glass-card p-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[220px] flex-1">
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <TextInput
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search professors by name, department or course code…"
              className="pl-9 pr-8"
              aria-label="Search professors"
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
          <div className="flex items-center gap-2">
            <SelectInput
              value={sort}
              onChange={(event) => setSort(event.target.value)}
              className="w-[150px]"
              aria-label="Sort professors"
            >
              <option value="name">Name</option>
              <option value="offerings">Offerings</option>
              <option value="students">Students</option>
              <option value="agp">Average AGP</option>
            </SelectInput>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setOrder((value) => (value === "asc" ? "desc" : "asc"))}
            >
              {order === "asc" ? "Ascending" : "Descending"}
            </Button>
          </div>
        </div>
      </Card>

      {selected.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-electric/25 bg-electric/[0.06] px-3 py-2">
          <span className="text-[11px] font-medium text-sky">
            {selected.length} selected for comparison
          </span>
          <span className="text-[10px] text-muted">Select up to 6 professors from the public dataset.</span>
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setSelected([])}>
            Clear selection
          </Button>
        </div>
      ) : null}

      {professors.loading && !professors.data ? (
        <LoadingState cards={6} />
      ) : professors.error ? (
        <ErrorState message={professors.error} onRetry={professors.reload} />
      ) : !professors.data || professors.data.items.length === 0 ? (
        <Card className="p-4">
          <EmptyState
            icon={<Users size={18} />}
            title={debounced ? "No professors match this search" : "No professors in this dataset"}
            description={
              debounced
                ? "Try a shorter name, a department, or a course code."
                : mode === "demo"
                  ? "Load the demo sandbox from Data Management to explore illustrative records."
                  : "Professors are created when you add offerings, import teaching data, or add them manually."
            }
            action={authenticated ? (
              <Button variant="primary" size="sm" onClick={() => setAddOpen(true)}>
                Add professor
              </Button>
            ) : undefined}
          />
        </Card>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {professors.data.items.map((professor) => {
              const checked = selected.includes(professor.id);
              return (
                <div
                  key={professor.id}
                  className="card glass-card group relative flex flex-col p-4 transition-all hover:-translate-y-px hover:border-sky/30"
                >
                  <div className="flex items-start gap-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-electric/25 to-sky/10 text-sm font-semibold text-sky">
                      {professor.name
                        .split(" ")
                        .filter(Boolean)
                        .slice(0, 2)
                        .map((part) => part[0]?.toUpperCase())
                        .join("")}
                    </span>
                    <div className="min-w-0 flex-1">
                      <button
                        onClick={() => navigate(`/professors/${professor.id}`)}
                        className="block max-w-full truncate text-left text-sm font-semibold text-ink transition-colors hover:text-sky"
                      >
                        {professor.name}
                      </button>
                      <p className="truncate text-[11px] text-muted">
                        {professor.department ?? "Department not recorded"}
                      </p>
                      {professor.is_demo ? (
                        <Badge tone="warning" className="mt-1">
                          demo
                        </Badge>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      onClick={() => toggleSelected(professor.id)}
                      aria-label={checked ? "Remove from comparison" : "Add to comparison"}
                      aria-pressed={checked}
                      className={
                        checked
                          ? "flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-electric bg-electric text-[10px] font-bold text-white"
                          : "flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-line text-[10px] text-muted transition-colors hover:border-sky/50 hover:text-sky"
                      }
                    >
                      {checked ? selected.indexOf(professor.id) + 1 : <GitCompareArrows size={12} />}
                    </button>
                  </div>

                  <div className="mt-4 grid grid-cols-3 gap-2 text-center">
                    <div className="rounded-lg border border-line/50 bg-midnight/30 px-1 py-1.5">
                      <p className="num text-sm font-semibold text-ink">{professor.offering_count}</p>
                      <p className="text-[9px] uppercase tracking-wide text-muted">Offerings</p>
                    </div>
                    <div className="rounded-lg border border-line/50 bg-midnight/30 px-1 py-1.5">
                      <p className="num text-sm font-semibold text-ink">{professor.courses_count}</p>
                      <p className="text-[9px] uppercase tracking-wide text-muted">Courses</p>
                    </div>
                    <div className="rounded-lg border border-line/50 bg-midnight/30 px-1 py-1.5">
                      <p className="num text-sm font-semibold text-sky">
                        {formatNumber(professor.average_agp)}
                      </p>
                      <p className="text-[9px] uppercase tracking-wide text-muted">Avg AGP</p>
                    </div>
                  </div>

                  <div className="mt-3 flex items-center justify-between border-t border-line/40 pt-2 text-[10.5px] text-muted">
                    <span>{formatInteger(professor.total_students)} students graded</span>
                    <button
                      onClick={() => navigate(`/professors/${professor.id}`)}
                      className="text-sky transition-colors hover:text-sky/80"
                    >
                      Open record →
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
          <Pagination
            page={professors.data.page}
            pages={professors.data.pages}
            total={professors.data.total}
            pageSize={professors.data.page_size}
            onChange={setPage}
            label="professors"
          />
        </>
      )}

      <AddProfessorModal
        open={addOpen}
        mode={mode}
        onClose={() => setAddOpen(false)}
        onSaved={() => {
          setAddOpen(false);
          professors.reload();
        }}
      />
    </div>
  );
}

function AddProfessorModal({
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
  const [name, setName] = useState("");
  const [department, setDepartment] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setName("");
      setDepartment("");
      setNotes("");
      setError(null);
    }
  }, [open]);

  const submit = async () => {
    if (!name.trim()) {
      setError("Professor name is required.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await api("/api/professors", {
        method: "POST",
        body: JSON.stringify({
          name: name.trim(),
          department: department.trim() || null,
          notes: notes.trim() || null,
          is_demo: mode === "demo",
        }),
      });
      notify({ type: "success", title: "Professor created" });
      onSaved();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not create the professor.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add a professor"
      description={`This record will be created in the ${mode === "demo" ? "demo sandbox" : "real dataset"}.`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={saving} onClick={submit}>
            Create professor
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Full name" required>
          <TextInput
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="e.g. A. K. Sharma"
            autoFocus
          />
        </Field>
        <Field label="Department">
          <TextInput
            value={department}
            onChange={(event) => setDepartment(event.target.value)}
            placeholder="e.g. Civil Engineering"
          />
        </Field>
        <Field label="Private notes" hint="Optional context only visible to you.">
          <TextArea
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            placeholder="Office, courses taught, reminders…"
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
