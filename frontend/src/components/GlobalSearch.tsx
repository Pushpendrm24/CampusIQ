import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  ArrowRight,
  BookOpen,
  Calculator,
  Clock,
  CornerDownLeft,
  ListChecks,
  Search,
  Users,
  X,
} from "lucide-react";
import { api } from "../lib/api";
import { useApi, useDebounce } from "../lib/hooks";
import { useMode, useToast } from "../lib/contexts";
import { useAuth } from "../lib/auth";
import type { SearchResults } from "../lib/types";
import { ALL_NAV_ITEMS } from "./navigation";
import { IconButton } from "./ui";

interface SearchEntry {
  key: string;
  group: string;
  label: string;
  sublabel?: string;
  path: string;
  icon: React.ReactNode;
}

interface RecentSearchItem {
  id: number;
  query: string;
  searched_at: string;
}

export function GlobalSearch({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const debounced = useDebounce(query, 220);
  const { mode } = useMode();
  const { authenticated, account } = useAuth();
  const { notify } = useToast();
  const navigate = useNavigate();
  const inputRef = useRef<HTMLInputElement>(null);

  const resultsUrl = open && debounced.trim()
    ? `/api/search?q=${encodeURIComponent(debounced.trim())}&mode=${mode}`
    : null;
  const { data, loading } = useApi<SearchResults>(resultsUrl);
  const recent = useApi<RecentSearchItem[]>(
    open && !account ? "/api/search/recent" : null,
    [],
  );

  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIndex(0);
      window.setTimeout(() => inputRef.current?.focus(), 30);
    }
  }, [open]);

  const fresh = Boolean(
    data && debounced.trim() && data.query.toLowerCase() === debounced.trim().toLowerCase(),
  );

  const entries = useMemo<SearchEntry[]>(() => {
    if (!fresh || !data) return [];
    const items: SearchEntry[] = [];
    for (const course of data.courses) {
      items.push({
        key: `course-${course.id}`,
        group: "Courses",
        label: `${course.code} · ${course.title}`,
        sublabel: [
          course.department,
          course.latest_term,
          course.latest_agp !== null ? `AGP ${course.latest_agp.toFixed(2)}` : "AGP unavailable",
        ]
          .filter(Boolean)
          .join(" · "),
        path: `/courses/${course.id}`,
        icon: <BookOpen size={15} />,
      });
    }
    for (const professor of data.professors) {
      items.push({
        key: `professor-${professor.id}`,
        group: "Professors",
        label: professor.name,
        sublabel: professor.department ?? undefined,
        path: `/professors/${professor.id}`,
        icon: <Users size={15} />,
      });
    }
    for (const note of data.notes) {
      items.push({
        key: `note-${note.id}`,
        group: "Notes",
        label: note.title,
        sublabel: note.excerpt || note.tags || undefined,
        path: "/productivity?tab=notes",
        icon: <ListChecks size={15} />,
      });
    }
    for (const calc of data.calculations) {
      items.push({
        key: `calc-${calc.id}`,
        group: "Calculations",
        label: calc.title,
        sublabel: calc.kind.toUpperCase(),
        path: "/tools/academic?tab=spi",
        icon: <Calculator size={15} />,
      });
    }
    for (const tool of data.tools) {
      items.push({
        key: `tool-${tool.id}`,
        group: tool.group,
        label: tool.label,
        sublabel: "Open tool",
        path: tool.path,
        icon: <Calculator size={15} />,
      });
    }
    return items;
  }, [data, fresh]);

  useEffect(() => {
    setActiveIndex(0);
  }, [debounced]);

  const choose = (entry: SearchEntry) => {
    if (query.trim() && !account) {
      api("/api/search/recent", {
        method: "POST",
        body: JSON.stringify({ query: query.trim() }),
      }).catch(() => {
        // Search history is non-critical.
      });
    }
    navigate(entry.path);
    onClose();
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((index) => Math.min(entries.length - 1, index + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((index) => Math.max(0, index - 1));
    } else if (event.key === "Enter" && entries.length) {
      event.preventDefault();
      choose(entries[Math.min(activeIndex, entries.length - 1)]);
    } else if (event.key === "Escape") {
      onClose();
    }
  };

  if (!open) return null;

  const grouped = entries.reduce<Record<string, SearchEntry[]>>((accumulator, entry) => {
    (accumulator[entry.group] ??= []).push(entry);
    return accumulator;
  }, {});

  const clearRecent = async () => {
    try {
      await api("/api/search/recent", { method: "DELETE" });
      recent.reload();
    } catch {
      notify({ type: "error", title: "Could not clear recent searches" });
    }
  };

  return (
    <div className="fixed inset-0 z-[95] flex items-start justify-center p-4 pt-[9vh]">
      <button aria-label="Close search" onClick={onClose} className="fixed inset-0 bg-black/65 backdrop-blur-sm" />
      <div className="glass-panel relative w-full max-w-2xl overflow-hidden rounded-2xl shadow-2xl">
        <div className="flex items-center gap-3 border-b border-line/70 px-4 py-3">
          <Search size={18} className="shrink-0 text-sky" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Search courses, professors, notes, tools…"
            className="h-8 min-w-0 flex-1 bg-transparent text-sm text-ink placeholder:text-muted/60 focus:outline-none"
            aria-label="Global search"
          />
          {loading && query.trim() ? (
            <span className="text-[10px] uppercase tracking-wider text-muted">Searching…</span>
          ) : (
            <IconButton label="Close search" onClick={onClose}>
              <X size={15} />
            </IconButton>
          )}
        </div>

        <div className="max-h-[58vh] overflow-y-auto p-2">
          {!query.trim() ? (
            <div className="space-y-4 p-2">
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted">
                    Recent searches
                  </span>
                  {recent.data && recent.data.length > 0 ? (
                    <button onClick={clearRecent} className="text-[10px] text-muted hover:text-ink">
                      Clear
                    </button>
                  ) : null}
                </div>
                {recent.data && recent.data.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {recent.data.map((item) => (
                      <button
                        key={item.id}
                        onClick={() => setQuery(item.query)}
                        className="inline-flex items-center gap-1.5 rounded-full border border-line bg-elevated/60 px-2.5 py-1 text-[11px] text-muted transition-colors hover:border-sky/30 hover:text-ink"
                      >
                        <Clock size={11} />
                        {item.query}
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-muted">No searches yet. Try a course code or professor name.</p>
                )}
              </div>
              <div>
                <span className="mb-2 block text-[10px] font-semibold uppercase tracking-[0.12em] text-muted">
                  Jump to
                </span>
                <div className="grid gap-1 sm:grid-cols-2">
                  {ALL_NAV_ITEMS.filter((item) =>
                    authenticated || !item.path.startsWith("/admin") && !["/data", "/settings"].includes(item.path),
                  ).map((item) => (
                    <button
                      key={item.path}
                      onClick={() => {
                        navigate(item.path);
                        onClose();
                      }}
                      className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-muted transition-colors hover:bg-elevated/70 hover:text-ink"
                    >
                      <span className="text-sky">{item.icon}</span>
                      <span className="min-w-0 flex-1 truncate">{item.label}</span>
                      <ArrowRight size={12} />
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : !fresh ? (
            <div className="px-4 py-10 text-center text-xs text-muted">
              {loading ? "Searching…" : "Type to search across your records and tools."}
            </div>
          ) : entries.length === 0 ? (
            <div className="px-4 py-10 text-center">
              <p className="text-sm text-ink">No matches for “{query.trim()}”</p>
              <p className="mt-1 text-xs text-muted">
                Search checks courses, professors, notes, saved calculations and tools.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {Object.entries(grouped).map(([group, groupEntries]) => (
                <div key={group}>
                  <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-muted">
                    {group}
                  </div>
                  {groupEntries.map((entry) => {
                    const index = entries.findIndex((item) => item.key === entry.key);
                    return (
                      <button
                        key={entry.key}
                        onMouseEnter={() => setActiveIndex(index)}
                        onClick={() => choose(entry)}
                        className={`flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left transition-colors ${
                          index === activeIndex ? "bg-electric/15 text-ink" : "text-muted hover:bg-elevated/60"
                        }`}
                      >
                        <span className="text-sky">{entry.icon}</span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-xs font-medium text-ink">{entry.label}</span>
                          {entry.sublabel ? (
                            <span className="block truncate text-[10.5px] text-muted">{entry.sublabel}</span>
                          ) : null}
                        </span>
                        {index === activeIndex ? <CornerDownLeft size={12} className="text-sky" /> : null}
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-line/70 px-4 py-2 text-[10px] text-muted">
          <span className="flex items-center gap-2">
            <kbd className="rounded border border-line bg-elevated px-1.5 py-0.5">↑</kbd>
            <kbd className="rounded border border-line bg-elevated px-1.5 py-0.5">↓</kbd>
            to navigate
            <kbd className="ml-1 rounded border border-line bg-elevated px-1.5 py-0.5">↵</kbd>
            to open
          </span>
          <span>{authenticated ? "Real and demo datasets are kept separate" : "Searching public academic records"}</span>
        </div>
      </div>
    </div>
  );
}
