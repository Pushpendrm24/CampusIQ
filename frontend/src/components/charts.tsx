import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { ReactNode } from "react";
import type { GradeRow } from "../lib/types";
import { gradeColor } from "../lib/utils";

const TOOLTIP_STYLE = {
  backgroundColor: "#111B2B",
  border: "1px solid #2B394C",
  borderRadius: 10,
  fontSize: 12,
  color: "#F5F5F7",
  boxShadow: "0 10px 30px -15px rgba(0,0,0,0.8)",
} as const;

const AXIS_TICK = { fill: "#A1A1AA", fontSize: 11 } as const;

export function ChartFrame({
  title,
  description,
  actions,
  children,
  height = 260,
  empty,
  emptyLabel = "No chart data recorded.",
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  height?: number;
  empty?: boolean;
  emptyLabel?: string;
}) {
  return (
    <div className="card glass-card flex flex-col p-4">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-[13px] font-semibold text-ink">{title}</h3>
          {description ? <p className="mt-0.5 text-[11px] leading-4 text-muted">{description}</p> : null}
        </div>
        {actions}
      </div>
      {empty ? (
        <div
          className="flex items-center justify-center rounded-lg border border-dashed border-line/70 text-xs text-muted"
          style={{ height }}
        >
          {emptyLabel}
        </div>
      ) : (
        <div style={{ height, width: "100%" }}>{children}</div>
      )}
    </div>
  );
}

export function GradeBarChart({ data, height = 220 }: { data: GradeRow[]; height?: number }) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} margin={{ top: 8, right: 4, left: -24, bottom: 0 }}>
        <CartesianGrid stroke="#2B394C" strokeDasharray="3 3" vertical={false} />
        <XAxis dataKey="label" tick={AXIS_TICK} axisLine={false} tickLine={false} interval={0} />
        <YAxis
          tick={AXIS_TICK}
          axisLine={false}
          tickLine={false}
          tickFormatter={(value) => `${Number(value)}%`}
        />
        <Tooltip
          contentStyle={TOOLTIP_STYLE}
          cursor={{ fill: "rgba(41,151,255,0.06)" }}
          formatter={(value) => [`${Number(value).toFixed(1)}%`, "Share"]}
        />
        <Bar dataKey="percentage" radius={[5, 5, 0, 0]} maxBarSize={42}>
          {data.map((row, index) => (
            <Cell key={row.label} fill={gradeColor(row.label, index)} fillOpacity={0.9} />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

export function GradeDonut({ data, height = 220 }: { data: GradeRow[]; height?: number }) {
  const rows = data.filter((row) => row.count > 0);
  const total = rows.reduce((sum, row) => sum + row.count, 0);
  return (
    <div className="flex flex-col items-center gap-2 sm:flex-row">
      <div style={{ height, width: "100%", maxWidth: 240 }}>
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={rows}
              dataKey="count"
              nameKey="label"
              innerRadius="58%"
              outerRadius="88%"
              paddingAngle={1.5}
              stroke="#0B1220"
              strokeWidth={2}
            >
              {rows.map((row, index) => (
                <Cell key={row.label} fill={gradeColor(row.label, index)} />
              ))}
            </Pie>
            <Tooltip
              contentStyle={TOOLTIP_STYLE}
              formatter={(value, name) => {
                const count = Number(value);
                return [
                  `${count} students (${total ? ((count / total) * 100).toFixed(1) : "0.0"}%)`,
                  String(name),
                ];
              }}
            />
          </PieChart>
        </ResponsiveContainer>
      </div>
      <div className="grid w-full grid-cols-3 gap-1.5 text-[11px] sm:grid-cols-2">
        {rows.map((row, index) => (
          <div key={row.label} className="flex items-center gap-1.5">
            <span
              className="h-2 w-2 shrink-0 rounded-full"
              style={{ backgroundColor: gradeColor(row.label, index) }}
            />
            <span className="text-muted">{row.label}</span>
            <span className="num ml-auto text-ink/90">{row.percentage.toFixed(1)}%</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export interface TrendPoint {
  label: string;
  agp: number | null;
  [key: string]: unknown;
}

export function AgpTrendChart({
  data,
  height = 240,
  domainMax = 10,
}: {
  data: TrendPoint[];
  height?: number;
  domainMax?: number;
}) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <LineChart data={data} margin={{ top: 10, right: 12, left: -22, bottom: 0 }}>
        <CartesianGrid stroke="#2B394C" strokeDasharray="3 3" vertical={false} />
        <XAxis dataKey="label" tick={AXIS_TICK} axisLine={false} tickLine={false} minTickGap={12} />
        <YAxis
          domain={[0, domainMax]}
          tick={AXIS_TICK}
          axisLine={false}
          tickLine={false}
          tickFormatter={(value) => Number(value).toFixed(0)}
        />
        <Tooltip
          contentStyle={TOOLTIP_STYLE}
          formatter={(value) => [Number(value).toFixed(2), "AGP"]}
        />
        <ReferenceLine y={domainMax} stroke="#2B394C" strokeDasharray="2 4" />
        <Line
          type="monotone"
          dataKey="agp"
          stroke="#2997FF"
          strokeWidth={2.2}
          dot={{ r: 3, fill: "#2997FF", strokeWidth: 0 }}
          activeDot={{ r: 5, fill: "#0A84FF", stroke: "#D6EDFF", strokeWidth: 2 }}
          connectNulls={false}
          isAnimationActive={false}
        />
      </LineChart>
    </ResponsiveContainer>
  );
}

export function ComparisonBarChart({
  data,
  height = 260,
}: {
  data: { name: string; value: number | null }[];
  height?: number;
}) {
  const heightPerRow = 40;
  const computed = Math.max(180, data.length * heightPerRow + 30);
  return (
    <ResponsiveContainer width="100%" height={Math.min(height, computed)}>
      <BarChart
        data={data}
        layout="vertical"
        margin={{ top: 4, right: 24, left: 4, bottom: 0 }}
      >
        <CartesianGrid stroke="#2B394C" strokeDasharray="3 3" horizontal={false} />
        <XAxis
          type="number"
          domain={[0, 10]}
          tick={AXIS_TICK}
          axisLine={false}
          tickLine={false}
        />
        <YAxis
          type="category"
          dataKey="name"
          tick={AXIS_TICK}
          axisLine={false}
          tickLine={false}
          width={132}
        />
        <Tooltip
          contentStyle={TOOLTIP_STYLE}
          cursor={{ fill: "rgba(41,151,255,0.06)" }}
          formatter={(value) => [Number(value).toFixed(2), "Average AGP"]}
        />
        <Bar dataKey="value" fill="#0A84FF" radius={[0, 5, 5, 0]} maxBarSize={20} />
      </BarChart>
    </ResponsiveContainer>
  );
}

export function StudyAreaChart({
  data,
  height = 220,
}: {
  data: { date: string; minutes: number }[];
  height?: number;
}) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <AreaChart data={data} margin={{ top: 8, right: 8, left: -26, bottom: 0 }}>
        <defs>
          <linearGradient id="studyFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#0A84FF" stopOpacity={0.32} />
            <stop offset="100%" stopColor="#0A84FF" stopOpacity={0.015} />
          </linearGradient>
        </defs>
        <CartesianGrid stroke="#2B394C" strokeDasharray="3 3" vertical={false} />
        <XAxis
          dataKey="date"
          tick={AXIS_TICK}
          axisLine={false}
          tickLine={false}
          minTickGap={22}
          tickFormatter={(value) => String(value).slice(5)}
        />
        <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} allowDecimals={false} />
        <Tooltip
          contentStyle={TOOLTIP_STYLE}
          formatter={(value) => [`${Number(value)} min`, "Studied"]}
        />
        <Area
          type="monotone"
          dataKey="minutes"
          stroke="#2997FF"
          strokeWidth={2}
          fill="url(#studyFill)"
          isAnimationActive={false}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}

export function DepartmentBarChart({
  data,
  height = 220,
}: {
  data: { department: string; average_agp: number | null; offerings: number }[];
  height?: number;
}) {
  const rows = data
    .filter((item) => item.average_agp !== null)
    .map((item) => ({ ...item, short: item.department.split(" ")[0] }));
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={rows} margin={{ top: 8, right: 8, left: -24, bottom: 0 }}>
        <CartesianGrid stroke="#2B394C" strokeDasharray="3 3" vertical={false} />
        <XAxis dataKey="short" tick={AXIS_TICK} axisLine={false} tickLine={false} interval={0} />
        <YAxis
          domain={[0, 10]}
          tick={AXIS_TICK}
          axisLine={false}
          tickLine={false}
          tickFormatter={(value) => Number(value).toFixed(0)}
        />
        <Tooltip
          contentStyle={TOOLTIP_STYLE}
          cursor={{ fill: "rgba(96,165,250,0.06)" }}
          formatter={(value, _name, item) => [
            `${Number(value).toFixed(2)} AGP · ${(item?.payload as { offerings?: number })?.offerings ?? 0} offerings`,
            "Reported average",
          ]}
        />
        <Bar dataKey="average_agp" fill="#3B82F6" radius={[5, 5, 0, 0]} maxBarSize={36} />
      </BarChart>
    </ResponsiveContainer>
  );
}
