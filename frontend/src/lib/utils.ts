import clsx, { type ClassValue } from "clsx";

export function cx(...values: ClassValue[]): string {
  return clsx(values);
}

export function formatNumber(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  return value.toLocaleString("en-IN", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function formatInteger(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  return value.toLocaleString("en-IN");
}

export function formatBytes(bytes: number | null | undefined): string {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let index = 0;
  let value = bytes;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  return `${value.toFixed(value >= 10 || index === 0 ? 0 : 1)} ${units[index]}`;
}

export function formatDate(value: string | null | undefined, style: "short" | "long" = "short"): string {
  if (!value) return "—";
  const date = new Date(value.length === 10 ? `${value}T00:00:00` : value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("en-IN", {
    day: "numeric",
    month: style === "long" ? "long" : "short",
    year: "numeric",
  });
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function relativeTime(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  const diff = Date.now() - date.getTime();
  const minutes = Math.round(diff / 60000);
  if (Math.abs(minutes) < 1) return "just now";
  if (Math.abs(minutes) < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 24) return `${hours} hr ago`;
  const days = Math.round(hours / 24);
  if (Math.abs(days) < 30) return `${days} day${Math.abs(days) === 1 ? "" : "s"} ago`;
  return formatDate(value);
}

export function formatMinutes(minutes: number): string {
  if (!minutes) return "0m";
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  if (!hours) return `${mins}m`;
  return mins ? `${hours}h ${mins}m` : `${hours}h`;
}

export function todayISO(): string {
  return new Date().toLocaleDateString("en-CA");
}

export function addDaysISO(iso: string, days: number): string {
  const date = new Date(`${iso}T00:00:00`);
  date.setDate(date.getDate() + days);
  return date.toLocaleDateString("en-CA");
}

export function startOfWeekISO(iso: string): string {
  const date = new Date(`${iso}T00:00:00`);
  const day = date.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  date.setDate(date.getDate() + diff);
  return date.toLocaleDateString("en-CA");
}

export function dayName(iso: string): string {
  return new Date(`${iso}T00:00:00`).toLocaleDateString("en-US", { weekday: "short" });
}

export function monthLabel(date: Date): string {
  return date.toLocaleDateString("en-IN", { month: "long", year: "numeric" });
}

export function monthGrid(year: number, month: number): (string | null)[] {
  const first = new Date(year, month, 1);
  const startOffset = (first.getDay() + 6) % 7;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells: (string | null)[] = [];
  for (let i = 0; i < startOffset; i += 1) cells.push(null);
  for (let day = 1; day <= daysInMonth; day += 1) {
    cells.push(new Date(year, month, day).toLocaleDateString("en-CA"));
  }
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

export const GRADE_COLORS: Record<string, string> = {
  "A*": "#64D2FF",
  A: "#2997FF",
  "B+": "#2586E8",
  B: "#2472C8",
  "C+": "#456FA8",
  C: "#586C91",
  "D+": "#6B7182",
  D: "#777986",
  F: "#8A6A78",
};

const FALLBACK_COLORS = [
  "#64D2FF",
  "#2997FF",
  "#2586E8",
  "#2472C8",
  "#456FA8",
  "#586C91",
  "#6B7182",
];

export function gradeColor(label: string, index = 0): string {
  return GRADE_COLORS[label] ?? FALLBACK_COLORS[index % FALLBACK_COLORS.length];
}

export const CLASSIFICATION_STYLES: Record<string, string> = {
  insufficient_data: "border-slate-500/30 bg-slate-500/10 text-slate-300",
  low_average: "border-amber-500/30 bg-amber-500/10 text-amber-300",
  top_heavy: "border-sky-500/30 bg-sky-500/10 text-sky-300",
  b_dominated: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
  strict: "border-red-500/30 bg-red-500/10 text-red-300",
  normal: "border-blue-500/30 bg-blue-500/10 text-blue-300",
  unavailable: "border-line bg-elevated text-muted",
  very_consistent: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
  consistent: "border-sky-500/30 bg-sky-500/10 text-sky-300",
  moderate: "border-amber-500/30 bg-amber-500/10 text-amber-300",
  high_variation: "border-red-500/30 bg-red-500/10 text-red-300",
};

export function ordinal(value: number): string {
  const remainder = value % 100;
  if (remainder >= 11 && remainder <= 13) return `${value}th`;
  switch (value % 10) {
    case 1:
      return `${value}st`;
    case 2:
      return `${value}nd`;
    case 3:
      return `${value}rd`;
    default:
      return `${value}th`;
  }
}

export function csvEscape(value: unknown): string {
  const text = String(value ?? "");
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function stripEmpty<T extends Record<string, unknown>>(value: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(value).filter(([, item]) => item !== "" && item !== undefined && item !== null),
  ) as Partial<T>;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
