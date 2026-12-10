import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ArrowLeft, GitCompareArrows, Search, Users, X } from "lucide-react";
import { useApi } from "../lib/hooks";
import { useMode } from "../lib/contexts";
import type { PageResult, ProfessorDetail, ProfessorListItem } from "../lib/types";
import { formatInteger, formatNumber } from "../lib/utils";
import {
  Badge,
  Button,
  Card,
  Disclaimer,
  EmptyState,
  ErrorState,
  InlineNote,
  LoadingState,
  PageHeader,
  SectionHeading,
  TextInput,
} from "../components/ui";
import { ComparisonBarChart } from "../components/charts";
import { ConsistencyBadge, FailBadge } from "../components/indicators";

interface CompareResponse {
  professors: ProfessorDetail[];
  methodology_note: string;
}

export function CompareProfessors() {
  const { mode } = useMode();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const initialIds = (params.get("ids") ?? "")
    .split(",")
    .map((value) => Number(value))
    .filter((value) => Number.isFinite(value) && value > 0);
  const [selected, setSelected] = useState<number[]>(initialIds.slice(0, 6));
  const [search, setSearch] = useState("");

  const list = useApi<PageResult<ProfessorListItem>>(
    `/api/professors?mode=${mode}&page_size=100&sort=name&order=asc`,
  );

  const ids = (params.get("ids") ?? "")
    .split(",")
    .map((value) => Number(value))
    .filter((value) => Number.isFinite(value) && value > 0)
    .slice(0, 6);
  const compare = useApi<CompareResponse>(
    ids.length >= 2 ? `/api/professors/compare?ids=${ids.join(",")}` : null,
  );

  useEffect(() => {
    const next = (params.get("ids") ?? "")
      .split(",")
      .map((value) => Number(value))
      .filter((value) => Number.isFinite(value) && value > 0)
      .slice(0, 6);
    setSelected(next);
  }, [params]);

  const filtered = useMemo(() => {
    const items = list.data?.items ?? [];
    if (!search.trim()) return items;
    const term = search.trim().toLowerCase();
    return items.filter(
      (professor) =>
        professor.name.toLowerCase().includes(term) ||
        (professor.department ?? "").toLowerCase().includes(term),
    );
  }, [list.data, search]);

  const toggle = (id: number) => {
    setSelected((current) => {
      if (current.includes(id)) return current.filter((value) => value !== id);
      if (current.length >= 6) return current;
      return [...current, id];
    });
  };

  const apply = () => {
    if (selected.length < 2) return;
    setParams({ ids: selected.join(",") });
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
        eyebrow="Professor comparison"
        title="Compare teaching records"
        description="Place 2–6 professors side by side using recorded offerings only. This is a descriptive comparison, not a ranking or quality verdict."
        actions={
          <Button
            variant="primary"
            icon={<GitCompareArrows size={14} />}
            disabled={selected.length < 2}
            onClick={apply}
          >
            Update comparison
          </Button>
        }
      />

      <Card className="p-4">
        <SectionHeading
          title="Select professors"
          description="Choose between 2 and 6 records from the active dataset."
        />
        <div className="mt-3">
          <div className="relative">
            <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <TextInput
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Filter by name or department…"
              className="pl-9"
            />
          </div>
          {list.loading && !list.data ? (
            <p className="mt-4 text-xs text-muted">Loading professors…</p>
          ) : !list.data || list.data.items.length === 0 ? (
            <EmptyState
              compact
              icon={<Users size={16} />}
              title="No professors in this dataset"
               description="Professor records will appear here when the owner adds or imports them."
            />
          ) : (
            <div className="mt-3 flex max-h-56 flex-wrap gap-1.5 overflow-y-auto pr-1">
              {filtered.map((professor) => {
                const index = selected.indexOf(professor.id);
                const checked = index !== -1;
                const disabled = !checked && selected.length >= 6;
                return (
                  <button
                    key={professor.id}
                    type="button"
                    onClick={() => toggle(professor.id)}
                    disabled={disabled}
                    className={
                      checked
                        ? "inline-flex items-center gap-1.5 rounded-full border border-electric/50 bg-electric/15 px-2.5 py-1 text-[11px] text-sky transition-colors"
                        : "inline-flex items-center gap-1.5 rounded-full border border-line bg-elevated/40 px-2.5 py-1 text-[11px] text-muted transition-colors hover:border-sky/30 hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
                    }
                  >
                    {checked ? (
                      <span className="flex h-3.5 w-3.5 items-center justify-center rounded-full bg-electric text-[8px] font-bold text-white">
                        {index + 1}
                      </span>
                    ) : (
                      <span className="h-3.5 w-3.5 rounded-full border border-line/80" />
                    )}
                    {professor.name}
                    {professor.department ? (
                      <span className="text-[9.5px] opacity-60">{professor.department.split(" ")[0]}</span>
                    ) : null}
                    {checked ? <X size={10} /> : null}
                  </button>
                );
              })}
              {filtered.length === 0 ? (
                <p className="py-3 text-xs text-muted">No professors match this filter.</p>
              ) : null}
            </div>
          )}
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line/60 pt-3">
          <p className="text-[11px] text-muted">
            {selected.length} of 6 selected. Comparison requires at least 2.
          </p>
          <div className="flex gap-2">
            <Button size="sm" variant="ghost" onClick={() => setSelected([])}>
              Clear
            </Button>
            <Button size="sm" variant="primary" disabled={selected.length < 2} onClick={apply}>
              Compare
            </Button>
          </div>
        </div>
      </Card>

      {ids.length < 2 ? (
        <Card className="p-4">
          <EmptyState
            icon={<GitCompareArrows size={18} />}
            title="Select at least two professors"
            description="Pick professors above, then update the comparison to see shared metrics and grade profiles."
          />
        </Card>
      ) : compare.loading && !compare.data ? (
        <LoadingState cards={3} label="Building the comparison…" />
      ) : compare.error ? (
        <ErrorState message={compare.error} onRetry={compare.reload} />
      ) : compare.data ? (
        <ComparisonView data={compare.data} />
      ) : null}
    </div>
  );
}

function ComparisonView({ data }: { data: CompareResponse }) {
  const professors = data.professors;
  const chartData = professors.map((professor) => ({
    name: professor.name,
    value: professor.analytics.weighted_agp ?? professor.analytics.average_agp,
  }));

  return (
    <div className="space-y-4">
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {professors.map((professor) => (
          <Card key={professor.id} className="p-4">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-ink">{professor.name}</p>
                <p className="truncate text-[11px] text-muted">
                  {professor.department ?? "Department not recorded"}
                </p>
              </div>
              {professor.is_demo ? <Badge tone="warning">demo</Badge> : null}
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2 text-[11px]">
              <Metric label="Offerings" value={professor.analytics.offerings_count} />
              <Metric label="Courses" value={professor.analytics.courses_count} />
              <Metric
                label="Avg AGP"
                value={formatNumber(professor.analytics.average_agp)}
                accent
              />
              <Metric
                label="Weighted"
                value={formatNumber(professor.analytics.weighted_agp)}
              />
              <Metric label="Students" value={formatInteger(professor.analytics.total_students_graded)} />
              <Metric label="Std dev" value={formatNumber(professor.analytics.std_dev)} />
            </div>
            <div className="mt-3">
              <ConsistencyBadge consistency={professor.analytics.consistency} />
            </div>
          </Card>
        ))}
      </div>

      <Card className="p-4">
        <SectionHeading
          title="Average AGP comparison"
          description="Weighted AGP where available, otherwise the simple average. 0–10 scale."
        />
        <div className="mt-3">
          <ComparisonBarChart data={chartData} />
        </div>
      </Card>

      <Card className="p-4">
        <SectionHeading
          title="Metric table"
          description="Missing data appears as “—” and is not filled in for comparison."
        />
        <div className="table-wrap mt-3">
          <table className="data-table">
            <thead>
              <tr>
                <th>Professor</th>
                <th>Offerings</th>
                <th>Courses</th>
                <th>Students</th>
                <th>Avg AGP</th>
                <th>Weighted AGP</th>
                <th>Std dev</th>
                <th>Failure %</th>
              </tr>
            </thead>
            <tbody>
              {professors.map((professor) => (
                <tr key={professor.id}>
                  <td className="text-xs">
                    <span className="font-medium text-ink">{professor.name}</span>
                    <span className="block text-[10px] text-muted">
                      {professor.department ?? "—"}
                    </span>
                  </td>
                  <td className="num text-xs">{professor.analytics.offerings_count}</td>
                  <td className="num text-xs">{professor.analytics.courses_count}</td>
                  <td className="num text-xs">{formatInteger(professor.analytics.total_students_graded)}</td>
                  <td className="num text-xs font-medium text-sky">
                    {formatNumber(professor.analytics.average_agp)}
                  </td>
                  <td className="num text-xs">{formatNumber(professor.analytics.weighted_agp)}</td>
                  <td className="num text-xs">{formatNumber(professor.analytics.std_dev)}</td>
                  <td className="text-xs">
                    <FailBadge percentage={professor.analytics.failure_percentage} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {professors.map((professor) => (
          <Card key={professor.id} className="p-4">
            <SectionHeading
              title={`${professor.name}: courses`}
              description={`${professor.analytics.offerings_count} recorded offerings`}
            />
            <div className="mt-2 space-y-1">
              {professor.analytics.courses.length ? (
                professor.analytics.courses.map((course) => (
                  <div
                    key={course.course_id}
                    className="flex items-center justify-between gap-2 border-b border-line/40 py-1.5 last:border-0"
                  >
                    <span className="min-w-0 truncate text-[11px] text-ink/85">
                      <span className="font-mono text-sky">{course.course_code}</span>{" "}
                      {course.course_title}
                    </span>
                    <span className="num shrink-0 text-[11px] text-muted">
                      {course.times_taught}× · {formatNumber(course.average_agp)}
                    </span>
                  </div>
                ))
              ) : (
                <p className="text-xs text-muted">No linked courses.</p>
              )}
            </div>
          </Card>
        ))}
      </div>

      <InlineNote tone="warning">{data.methodology_note}</InlineNote>
      <Disclaimer>
        Comparison uses the same configured grade scale for every professor. Different course levels,
        cohort sizes and years are not controlled for. Do not treat this view as an official rating.
      </Disclaimer>
    </div>
  );
}

function Metric({
  label,
  value,
  accent,
}: {
  label: string;
  value: string | number;
  accent?: boolean;
}) {
  return (
    <div className="rounded-lg border border-line/50 bg-midnight/30 px-2 py-1.5">
      <p className="text-[9px] uppercase tracking-wide text-muted">{label}</p>
      <p className={accent ? "num text-sm font-semibold text-sky" : "num text-sm text-ink"}>{value}</p>
    </div>
  );
}
