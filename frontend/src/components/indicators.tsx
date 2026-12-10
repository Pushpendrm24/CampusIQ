import { Badge } from "./ui";
import type { Classification } from "../lib/types";
import { CLASSIFICATION_STYLES, cx } from "../lib/utils";

export function ClassificationBadge({
  classification,
  compact,
}: {
  classification: Pick<Classification, "code" | "label" | "reason">;
  compact?: boolean;
}) {
  const style = CLASSIFICATION_STYLES[classification.code] ?? "border-line bg-elevated text-muted";
  if (compact) {
    return <Badge className={cx(style)}>{classification.label}</Badge>;
  }
  return (
    <div className={cx("rounded-lg border px-2.5 py-1.5", style)}>
      <p className="text-[11px] font-semibold">{classification.label}</p>
      <p className="mt-0.5 text-[10px] leading-4 opacity-80">{classification.reason}</p>
    </div>
  );
}

export function ConsistencyBadge({
  consistency,
}: {
  consistency: { code: string; label: string; reason: string };
}) {
  return <ClassificationBadge classification={consistency} />;
}

export function VerificationBadge({ status }: { status: string }) {
  if (status === "verified") return <Badge tone="success">verified</Badge>;
  if (status === "partial") return <Badge tone="warning">partial</Badge>;
  return <Badge tone="neutral">unverified</Badge>;
}

export function AgpSourceNote({ source }: { source: string }) {
  if (source === "reported") {
    return <span className="text-[10px] text-emerald-300/80">reported value</span>;
  }
  if (source.startsWith("computed")) {
    return <span className="text-[10px] text-amber-300/80">computed from grades</span>;
  }
  return <span className="text-[10px] text-muted">unavailable</span>;
}

export function FailBadge({ percentage }: { percentage: number | null }) {
  if (percentage === null) return <span className="text-xs text-muted">—</span>;
  return (
    <Badge tone={percentage >= 20 ? "danger" : percentage > 0 ? "warning" : "success"}>
      {percentage.toFixed(1)}%
    </Badge>
  );
}
