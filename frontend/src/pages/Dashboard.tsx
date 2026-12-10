import { useNavigate } from "react-router-dom";
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Beaker,
  CalendarDays,
  CheckCircle2,
  Database,
  FileSpreadsheet,
  Gauge,
  GraduationCap,
  HardDrive,
  Search,
  ShieldAlert,
  Sparkles,
  Upload,
  Users,
} from "lucide-react";
import { useApi } from "../lib/hooks";
import { useMode, useSettings, useToast } from "../lib/contexts";
import { useAuth } from "../lib/auth";
import { api } from "../lib/api";
import type { DashboardData } from "../lib/types";
import {
  formatBytes,
  formatNumber,
  formatInteger,
  relativeTime,
} from "../lib/utils";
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
  ProgressBar,
  SectionHeading,
  StatCard,
} from "../components/ui";
import { ChartFrame, DepartmentBarChart } from "../components/charts";
import { useState } from "react";

export function Dashboard() {
  const { authenticated } = useAuth();
  const { mode } = useMode();
  const { settings } = useSettings();
  const navigate = useNavigate();
  const { notify } = useToast();
  const [loadingDemo, setLoadingDemo] = useState(false);
  const dashboard = useApi<DashboardData>(`/api/dashboard?mode=${mode}`);

  if (dashboard.loading && !dashboard.data) {
    return <LoadingState cards={4} label="Reading your local academic records…" />;
  }
  if (dashboard.error && !dashboard.data) {
    return <ErrorState message={dashboard.error} onRetry={dashboard.reload} />;
  }
  if (!dashboard.data) return null;

  const data = dashboard.data;
  const counters = data.counters;
  const isEmpty = counters.courses === 0 && counters.offerings === 0;
  const firstName = settings?.profile.name?.trim().split(" ")[0];
  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";

  const loadDemo = async () => {
    setLoadingDemo(true);
    try {
      await api("/api/data/demo/load", { method: "POST" });
      notify({ type: "success", title: "Demo sandbox loaded", message: "Illustrative records are kept separate from real data." });
      dashboard.reload();
    } catch (caught) {
      notify({ type: "error", title: "Could not load demo data", message: String(caught) });
    } finally {
      setLoadingDemo(false);
    }
  };

  return (
    <div className="space-y-5 animate-fade-in">
      <section className="glass-panel relative overflow-hidden rounded-3xl p-5 sm:p-7">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-24 -top-36 h-80 w-80 rounded-full bg-electric/10 blur-3xl"
        />
        <div className="relative z-10">
          <PageHeader
            eyebrow="Academic Intelligence for IIT Kanpur"
            title={
              <span className="flex flex-wrap items-baseline gap-x-2">
                {greeting}{firstName ? <span className="text-sky">, {firstName}</span> : null}
                <span className="text-ink">. Your academic workspace.</span>
              </span>
            }
            description={
              <span className="flex flex-wrap items-center gap-2">
                <span>
                  A single view of the {mode === "demo" ? "illustrative demo sandbox" : "records you have imported"}.
                  Missing values are shown as unavailable and never estimated.
                </span>
                <span className="chip">
                  <CalendarDays size={11} />
                  {new Date().toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "long", year: "numeric" })}
                </span>
              </span>
            }
            actions={
              <>
                <Button variant="secondary" icon={<Search size={14} />} onClick={() => navigate("/courses")}>
                  Browse courses
                </Button>
                {authenticated ? (
                  <Button variant="primary" icon={<Upload size={14} />} onClick={() => navigate("/admin?tab=import")}>
                    Import data
                  </Button>
                ) : (
                  <Button variant="primary" onClick={() => navigate("/account")}>
                    Sign up for your workspace
                  </Button>
                )}
              </>
            }
          />
        </div>
      </section>

      <section aria-label="Explore CampusIQ" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {[
          {
            title: "Course Intelligence",
            detail: "Explore recorded courses, offerings and grade history.",
            icon: <BookOpen size={16} />,
            path: "/courses",
          },
          {
            title: "Professor Intelligence",
            detail: "Review teaching records and compare available data.",
            icon: <Users size={16} />,
            path: "/professors",
          },
          {
            title: "Academic Tools",
            detail: "SPI/CPI, scientific, matrix and equation utilities.",
            icon: <GraduationCap size={16} />,
            path: "/tools/academic",
          },
          {
            title: "Student Tools",
            detail: "Personal course plans, timetable and attendance tracking.",
            icon: <BookOpen size={16} />,
            path: "/tools/student",
          },
          {
            title: "PDF & File Tools",
            detail: "Merge, split and convert files with temporary processing.",
            icon: <FileSpreadsheet size={16} />,
            path: "/tools/files",
          },
          {
            title: "Productivity",
            detail: "Personal tasks, notes, day planner and focus tools.",
            icon: <CalendarDays size={16} />,
            path: "/productivity",
          },
          {
            title: "Academic Calendar",
            detail: "Open your personal planner. Entries are manual, not official IITK dates.",
            icon: <CalendarDays size={16} />,
            path: "/productivity?tab=planner",
          },
          ...(authenticated
            ? [{
                title: "Resources & Templates",
                detail: "Download CSV and Excel templates from the admin import workflow.",
                icon: <FileSpreadsheet size={16} />,
                path: "/admin?tab=import",
              }]
            : []),
        ].map((item) => (
          <button
            key={item.title}
            onClick={() => navigate(item.path)}
            className="card glass-card card-hover group flex min-h-[112px] items-start gap-3 p-4 text-left"
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-sky/15 bg-electric/10 text-sky">
              {item.icon}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] font-semibold text-ink">{item.title}</span>
              <span className="mt-1 block text-[11px] leading-4 text-muted">{item.detail}</span>
            </span>
            <ArrowUpRight size={14} className="mt-0.5 shrink-0 text-muted transition-colors group-hover:text-sky" />
          </button>
        ))}
      </section>

      {isEmpty && authenticated ? (
        <Card className="overflow-hidden">
          <div className="grid gap-5 p-5 lg:grid-cols-[1.3fr_1fr] lg:items-center">
            <div>
              <Badge tone="info">Getting started</Badge>
              <h2 className="mt-3 text-xl font-semibold text-ink">Your academic workspace is ready.</h2>
              <p className="mt-2 max-w-xl text-sm leading-6 text-muted">
                CampusIQ does not ship with fabricated IITK records. Import your own verified
                course and grade data, or explore the clearly-labelled demo sandbox first.
              </p>
              {authenticated ? <div className="mt-4 flex flex-wrap gap-2">
                <Button variant="primary" icon={<FileSpreadsheet size={14} />} onClick={() => navigate("/admin?tab=import")}>
                  Start an import
                </Button>
                <Button
                  variant="secondary"
                  icon={<Beaker size={14} />}
                  loading={loadingDemo}
                  onClick={loadDemo}
                  disabled={mode === "real" && counters.offerings > 0}
                >
                  {mode === "demo" ? "Load demo sandbox" : "Try demo sandbox"}
                </Button>
                <Button variant="ghost" icon={<Gauge size={14} />} onClick={() => navigate("/settings")}>
                  Configure grade scale
                </Button>
              </div> : null}
            </div>
            <div className="space-y-2 rounded-xl border border-line/70 bg-midnight/40 p-4">
              {[
                ["1", "Import or load demo", "CSV / Excel with duplicate detection and reconciliation", "/admin?tab=import"],
                ["2", "Review records", "Search courses, inspect grade history and warnings", "/courses"],
                ["3", "Calculate and plan", "SPI/CPI, attendance, timetable and personal notes", "/tools/academic"],
              ].map(([step, title, detail, path]) => (
                <button
                  key={step}
                  onClick={() => navigate(path)}
                  className="flex w-full items-start gap-3 rounded-lg px-2 py-2 text-left transition-colors hover:bg-elevated/60"
                >
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-electric/15 text-[11px] font-semibold text-sky">
                    {step}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs font-medium text-ink">{title}</span>
                    <span className="block text-[11px] leading-4 text-muted">{detail}</span>
                  </span>
                  <ArrowRight size={13} className="mt-1 shrink-0 text-muted" />
                </button>
              ))}
            </div>
          </div>
        </Card>
      ) : null}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          label="Courses"
          value={formatInteger(counters.courses)}
          hint={`${formatInteger(counters.departments)} departments recorded`}
          icon={<BookOpen size={16} />}
          onClick={() => navigate("/courses")}
        />
        <StatCard
          label="Offerings"
          value={formatInteger(counters.offerings)}
          hint={`${formatInteger(counters.with_grades)} with grade distributions`}
          icon={<CalendarDays size={16} />}
          onClick={() => navigate(authenticated ? "/admin?tab=records" : "/courses")}
        />
        <StatCard
          label="Professors"
          value={formatInteger(counters.professors)}
          hint="Linked through recorded offerings"
          icon={<Users size={16} />}
          tone="accent"
          onClick={() => navigate("/professors")}
        />
        <StatCard
          label="Students graded"
          value={formatInteger(counters.students)}
          hint={`${formatInteger(counters.grade_records)} recorded grade entries`}
          icon={<GraduationCap size={16} />}
          tone="success"
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <ChartFrame
            title="Department snapshot"
            description="Average reported AGP per department, using recorded offerings only."
            empty={data.departments.filter((item) => item.average_agp !== null).length === 0}
            emptyLabel="No AGP values recorded yet."
            actions={
              <Button size="sm" variant="ghost" onClick={() => navigate("/courses")}>
                All courses <ArrowUpRight size={13} />
              </Button>
            }
          >
            <DepartmentBarChart data={data.departments} height={236} />
          </ChartFrame>
        </div>

        <Card className="flex flex-col p-4">
          <SectionHeading
            title="Record completeness"
            description="Derived from stored records; nothing is inferred."
          />
          <div className="mt-4 space-y-4">
            <div>
              <div className="mb-1.5 flex items-baseline justify-between text-xs">
                <span className="text-muted">Grade distribution coverage</span>
                <span className="num text-ink">{formatNumber(counters.coverage_percentage, 1)}%</span>
              </div>
              <ProgressBar value={counters.coverage_percentage} tone={counters.coverage_percentage >= 75 ? "success" : "warning"} />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-lg border border-emerald-500/20 bg-emerald-500/5 px-2 py-2 text-center">
                <p className="num text-lg font-semibold text-emerald-300">{counters.verified_offerings}</p>
                <p className="text-[9.5px] uppercase tracking-wide text-emerald-200/60">Verified</p>
              </div>
              <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 px-2 py-2 text-center">
                <p className="num text-lg font-semibold text-amber-300">{counters.partial_offerings}</p>
                <p className="text-[9.5px] uppercase tracking-wide text-amber-200/60">Partial</p>
              </div>
              <div className="rounded-lg border border-line bg-elevated/40 px-2 py-2 text-center">
                <p className="num text-lg font-semibold text-muted">{counters.unverified_offerings}</p>
                <p className="text-[9.5px] uppercase tracking-wide text-muted/70">Unverified</p>
              </div>
            </div>
            <div className="space-y-1.5 text-[11.5px]">
              <div className="flex justify-between text-muted">
                <span>Offerings missing AGP</span>
                <span className="num text-ink">{counters.missing_agp}</span>
              </div>
              <div className="flex justify-between text-muted">
                <span>Offerings missing grades</span>
                <span className="num text-ink">{counters.missing_grades}</span>
              </div>
              <div className="flex justify-between text-muted">
                <span>Grade reconciliation warnings</span>
                <span className={`num ${counters.discrepancies ? "text-amber-300" : "text-ink"}`}>{counters.discrepancies}</span>
              </div>
            </div>
            {counters.discrepancies > 0 ? (
              <InlineNote tone="warning">
                {counters.discrepancies} offering{counters.discrepancies === 1 ? "" : "s"} have grade counts
                that do not reconcile with the recorded students graded. Open {" "}
                <button className="underline decoration-dotted" onClick={() => navigate("/admin?tab=audit")}>
                  the data audit
                </button>
                .
              </InlineNote>
            ) : (
              <div className="flex items-center gap-1.5 text-[11px] text-emerald-300/90">
                <CheckCircle2 size={13} /> No grade-count discrepancies detected.
              </div>
            )}
          </div>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="p-4">
          <SectionHeading
            title="Recently viewed courses"
            actions={<Activity size={14} className="text-muted" />}
          />
          <div className="mt-3 space-y-1">
            {data.recent.courses.length ? (
              data.recent.courses.map((item) => (
                <button
                  key={item.id}
                  onClick={() => navigate(`/courses/${item.id}`)}
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left transition-colors hover:bg-elevated/60"
                >
                  <BookOpen size={13} className="shrink-0 text-sky" />
                  <span className="min-w-0 flex-1 truncate text-xs text-ink/90">{item.label}</span>
                  <span className="shrink-0 text-[10px] text-muted">{relativeTime(item.viewed_at)}</span>
                </button>
              ))
            ) : (
              <p className="px-2 py-4 text-[11px] text-muted">Courses you open will appear here.</p>
            )}
          </div>
        </Card>

        <Card className="p-4">
          <SectionHeading
            title="Recently viewed professors"
            actions={<Users size={14} className="text-muted" />}
          />
          <div className="mt-3 space-y-1">
            {data.recent.professors.length ? (
              data.recent.professors.map((item) => (
                <button
                  key={item.id}
                  onClick={() => navigate(`/professors/${item.id}`)}
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left transition-colors hover:bg-elevated/60"
                >
                  <Users size={13} className="shrink-0 text-sky" />
                  <span className="min-w-0 flex-1 truncate text-xs text-ink/90">{item.label}</span>
                  <span className="shrink-0 text-[10px] text-muted">{relativeTime(item.viewed_at)}</span>
                </button>
              ))
            ) : (
              <p className="px-2 py-4 text-[11px] text-muted">Professor pages you open will appear here.</p>
            )}
          </div>
        </Card>

        {authenticated ? <Card className="p-4">
          <SectionHeading title="Recent imports" actions={<Database size={14} className="text-muted" />} />
          <div className="mt-3 space-y-1">
            {data.recent.imports.length ? (
              data.recent.imports.map((item) => (
                <button
                  key={item.id}
                  onClick={() => navigate("/admin?tab=history")}
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left transition-colors hover:bg-elevated/60"
                >
                  <FileSpreadsheet size={13} className="shrink-0 text-sky" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs text-ink/90">{item.filename}</span>
                    <span className="block text-[10px] text-muted">
                      {item.rows_imported} imported · {item.rows_updated} updated · {relativeTime(item.created_at)}
                    </span>
                  </span>
                  <Badge tone={item.status === "completed" ? "success" : item.status === "reverted" ? "warning" : "neutral"}>
                    {item.status}
                  </Badge>
                </button>
              ))
            ) : (
              <p className="px-2 py-4 text-[11px] text-muted">No imports recorded in this dataset.</p>
            )}
          </div>
        </Card> : null}
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <Card className="p-4">
          <SectionHeading
            title="Data health"
            description="Academic data health and coverage."
            actions={authenticated ? (
              <Button size="sm" variant="ghost" onClick={() => navigate("/admin?tab=backups")}>
                Backups <ArrowUpRight size={13} />
              </Button>
            ) : undefined}
          />
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div className="rounded-lg border border-line/60 bg-midnight/30 p-3">
              <div className="flex items-center gap-2 text-[11px] text-muted">
                <HardDrive size={13} /> Academic records
              </div>
              <p className="num mt-1 text-sm text-ink">
                {authenticated ? formatBytes(data.data_health.database_size_bytes) : `${counters.courses} courses`}
              </p>
              <p className="mt-0.5 text-[10px] text-muted">
                Latest record update {relativeTime(data.data_health.latest_update)}
              </p>
            </div>
            {authenticated ? <div className="rounded-lg border border-line/60 bg-midnight/30 p-3">
              <div className="flex items-center gap-2 text-[11px] text-muted">
                <ShieldAlert size={13} /> Backups
              </div>
              <p className="num mt-1 text-sm text-ink">{data.data_health.backup_count} snapshot(s)</p>
              <p className="mt-0.5 text-[10px] text-muted">
                {data.data_health.last_backup_at
                  ? `Last backup ${relativeTime(data.data_health.last_backup_at)}`
                  : "No backup recorded yet"}
              </p>
            </div> : null}
            <div className="rounded-lg border border-line/60 bg-midnight/30 p-3">
              <div className="flex items-center gap-2 text-[11px] text-muted">
                <CalendarDays size={13} /> Academic years
              </div>
              <p className="mt-1 text-xs text-ink">
                {data.data_health.years.length ? data.data_health.years.join(", ") : "No years recorded"}
              </p>
            </div>
            <div className="rounded-lg border border-line/60 bg-midnight/30 p-3">
              <div className="flex items-center gap-2 text-[11px] text-muted">
                <Gauge size={13} /> Grade scale
              </div>
              <p className="mt-1 flex items-center gap-1.5 text-xs text-ink">
                {data.data_health.grade_scale_configured ? (
                  <>
                    <CheckCircle2 size={12} className="text-emerald-300" /> Configured
                  </>
                ) : (
                  <>
                    <Sparkles size={12} className="text-amber-300" /> Needs verification
                  </>
                )}
              </p>
              {authenticated ? <button onClick={() => navigate("/settings")} className="mt-0.5 text-[10px] text-sky hover:underline">
                Review mapping
              </button> : null}
            </div>
          </div>
        </Card>

        <Card className="p-4">
          <SectionHeading title="Recent searches" actions={<Search size={14} className="text-muted" />} />
          <div className="mt-3 flex flex-wrap gap-1.5">
            {data.recent.searches.length ? (
              data.recent.searches.map((term) => (
                <button
                  key={term}
                  onClick={() => navigate(`/courses?q=${encodeURIComponent(term)}`)}
                  className="rounded-full border border-line bg-elevated/50 px-2.5 py-1 text-[11px] text-muted hover:border-sky/30 hover:text-ink"
                >
                  {term}
                </button>
              ))
            ) : (
              <p className="text-[11px] text-muted">No searches recorded yet.</p>
            )}
          </div>
          {authenticated ? <div className="mt-4 space-y-2">
            <Button size="sm" variant="secondary" className="w-full justify-between" onClick={() => navigate("/admin?tab=audit")}>
              Run a data audit <ArrowRight size={13} />
            </Button>
            <Button size="sm" variant="ghost" className="w-full justify-between" onClick={() => navigate("/settings")}>
              Review grade scale & thresholds <ArrowRight size={13} />
            </Button>
          </div> : null}
        </Card>
      </div>

      <EmptyState
        compact
        icon={<FileSpreadsheet size={18} />}
        title={authenticated ? "Data management has the full picture." : "Explore the academic records."}
        description={data.disclaimer}
        action={authenticated ? (
          <Button size="sm" variant="ghost" icon={<Database size={13} />} onClick={() => navigate("/admin")}>
            Open data management
          </Button>
        ) : undefined}
      />
      <Disclaimer>
        CampusIQ does not assign or infer professor quality ratings. AGP reflects recorded grades.
        {authenticated
          ? " Private owner notes are never public. Demo records remain isolated from real records."
          : " Private owner notes are not shown on public pages."}
      </Disclaimer>
    </div>
  );
}
