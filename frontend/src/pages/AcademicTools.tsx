import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import {
  Calculator,
  Copy,
  FlaskConical,
  FunctionSquare,
  Grid3X3,
  Percent,
  Plus,
  Ruler,
  Save,
  Sigma,
  Trash2,
  X,
} from "lucide-react";
import { api } from "../lib/api";
import { useApi } from "../lib/hooks";
import { useToast } from "../lib/contexts";
import { useAuth } from "../lib/auth";
import type { CalculationResult, GradeScaleItem, SavedCalculation } from "../lib/types";
import { formatDateTime, formatNumber } from "../lib/utils";
import {
  Badge,
  Button,
  Card,
  Disclaimer,
  EmptyState,
  ErrorState,
  Field,
  IconButton,
  InlineNote,
  LoadingState,
  PageHeader,
  SelectInput,
  Tabs,
  TextArea,
  TextInput,
} from "../components/ui";

type Tab = "spi" | "scientific" | "matrix" | "percentage" | "units" | "equations" | "saved";

const TAB_ITEMS: { id: Tab; label: string; icon: ReactNode }[] = [
  { id: "spi", label: "SPI / CPI", icon: <Sigma size={14} /> },
  { id: "scientific", label: "Scientific", icon: <Calculator size={14} /> },
  { id: "matrix", label: "Matrix", icon: <Grid3X3 size={14} /> },
  { id: "percentage", label: "Percentage", icon: <Percent size={14} /> },
  { id: "units", label: "Units", icon: <Ruler size={14} /> },
  { id: "equations", label: "Equations", icon: <FunctionSquare size={14} /> },
  { id: "saved", label: "Saved results", icon: <Save size={14} /> },
];

interface AcademicScale {
  grade_scale: GradeScaleItem[];
  disclaimer: string;
}

export function AcademicTools() {
  const { authenticated } = useAuth();
  const [params, setParams] = useSearchParams();
  const requested = params.get("tab") as Tab | null;
  const tab: Tab = TAB_ITEMS.some((item) => item.id === requested) ? (requested as Tab) : "spi";
  const setTab = (next: Tab) => {
    const search = new URLSearchParams(params);
    search.set("tab", next);
    setParams(search, { replace: true });
  };

  const scale = useApi<AcademicScale>("/api/academic/scale");
  const saved = useApi<SavedCalculation[]>("/api/academic/calculations", []);

  return (
    <div className="space-y-5 animate-fade-in">
      <PageHeader
        eyebrow="Academic tools"
        title="Calculators & utilities"
        description="Use the calculators and utilities freely. Unsaved calculations are temporary; public saved results stay in this browser, not the CampusIQ database."
      />

      <Tabs items={TAB_ITEMS} active={tab} onChange={setTab} />

      {tab === "spi" ? (
        <SpiCpiTool
          scale={scale.data?.grade_scale ?? []}
          disclaimer={scale.data?.disclaimer}
          loading={scale.loading}
          authenticated={authenticated}
          onSaved={saved.reload}
        />
      ) : null}
      {tab === "scientific" ? <ScientificCalculator /> : null}
      {tab === "matrix" ? <MatrixTool /> : null}
      {tab === "percentage" ? <PercentageTool /> : null}
      {tab === "units" ? <UnitConverter /> : null}
      {tab === "equations" ? <EquationTool /> : null}
      {tab === "saved" ? <SavedResults data={saved} authenticated={authenticated} /> : null}
    </div>
  );
}

// ------------------------------ SPI / CPI ------------------------------

interface EntryRow {
  name: string;
  credits: string;
  grade: string;
}

function SpiCpiTool({
  scale,
  disclaimer,
  loading,
  onSaved,
  authenticated,
}: {
  scale: GradeScaleItem[];
  disclaimer?: string;
  loading: boolean;
  onSaved: () => void;
  authenticated: boolean;
}) {
  const { notify } = useToast();
  const [kind, setKind] = useState<"spi" | "cpi">("spi");
  const [entries, setEntries] = useState<EntryRow[]>([
    { name: "", credits: "9", grade: "" },
    { name: "", credits: "9", grade: "" },
    { name: "", credits: "9", grade: "" },
  ]);
  const [previousCredits, setPreviousCredits] = useState("");
  const [previousCpi, setPreviousCpi] = useState("");
  const [title, setTitle] = useState("");
  const [save, setSave] = useState(false);
  const [result, setResult] = useState<CalculationResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const update = (index: number, patch: Partial<EntryRow>) => {
    setEntries((rows) => rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  };

  const calculate = async () => {
    setError(null);
    setBusy(true);
    try {
      const payload = {
        kind,
        title: title.trim() || null,
        entries: entries
          .filter((row) => row.grade.trim() && row.credits.trim())
          .map((row, index) => ({
            name: row.name.trim() || `Course ${index + 1}`,
            credits: row.credits,
            grade: row.grade,
          })),
        previous_credits: previousCredits ? Number(previousCredits) : null,
        previous_cpi: previousCpi ? Number(previousCpi) : null,
        save,
      };
      const response = await api<CalculationResult>("/api/academic/calculate", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      setResult(response);
      if (save) {
        notify({ type: "success", title: "Calculation saved" });
        onSaved();
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not calculate.");
    } finally {
      setBusy(false);
    }
  };

  if (loading) return <LoadingState cards={2} label="Loading the active grade scale…" />;

  return (
    <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
      <Card className="p-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-[15px] font-semibold text-ink">Semester / cumulative index</h2>
            <p className="mt-0.5 text-[11px] text-muted">
              Enter credits and grades. Quality points use the grade scale configured in Settings.
            </p>
          </div>
          <div className="flex rounded-lg border border-line bg-midnight/40 p-0.5">
            {(["spi", "cpi"] as const).map((value) => (
              <button
                key={value}
                onClick={() => setKind(value)}
                className={
                  kind === value
                    ? "rounded-[7px] bg-elevated px-3 py-1.5 text-[11px] font-medium text-ink"
                    : "rounded-[7px] px-3 py-1.5 text-[11px] text-muted hover:text-ink"
                }
              >
                {value.toUpperCase()}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-3 space-y-2">
          <div className="grid grid-cols-[1fr_76px_96px_28px] gap-1.5 px-1 text-[9.5px] uppercase tracking-wide text-muted">
            <span>Course (optional)</span>
            <span>Credits</span>
            <span>Grade</span>
            <span />
          </div>
          {entries.map((row, index) => (
            <div key={index} className="grid grid-cols-[1fr_76px_96px_28px] items-center gap-1.5">
              <TextInput
                value={row.name}
                onChange={(event) => update(index, { name: event.target.value })}
                placeholder={`Course ${index + 1}`}
                className="h-9 py-0"
                aria-label={`Course name row ${index + 1}`}
              />
              <TextInput
                type="number"
                min={0}
                step="0.5"
                value={row.credits}
                onChange={(event) => update(index, { credits: event.target.value })}
                className="h-9 py-0 text-right"
                aria-label={`Credits row ${index + 1}`}
              />
              <SelectInput
                value={row.grade}
                onChange={(event) => update(index, { grade: event.target.value })}
                className="h-9 py-0"
                aria-label={`Grade row ${index + 1}`}
              >
                <option value="">Grade…</option>
                {scale.map((item) => (
                  <option key={item.label} value={item.label}>
                    {item.label} ({item.points})
                  </option>
                ))}
              </SelectInput>
              <IconButton
                label={`Remove row ${index + 1}`}
                onClick={() => setEntries((rows) => rows.filter((_, i) => i !== index))}
                disabled={entries.length === 1}
              >
                <X size={14} />
              </IconButton>
            </div>
          ))}
          <Button
            size="sm"
            variant="ghost"
            icon={<Plus size={13} />}
            onClick={() => setEntries((rows) => [...rows, { name: "", credits: "9", grade: "" }])}
          >
            Add course row
          </Button>
        </div>

        {kind === "cpi" ? (
          <div className="mt-3 grid gap-3 rounded-xl border border-line/60 bg-midnight/30 p-3 sm:grid-cols-2">
            <Field label="Previously completed credits">
              <TextInput
                type="number"
                min={0}
                step="0.5"
                value={previousCredits}
                onChange={(event) => setPreviousCredits(event.target.value)}
                placeholder="0"
              />
            </Field>
            <Field label="Previous CPI">
              <TextInput
                type="number"
                min={0}
                max={10}
                step="0.01"
                value={previousCpi}
                onChange={(event) => setPreviousCpi(event.target.value)}
                placeholder="0.00"
              />
            </Field>
          </div>
        ) : null}

        <div className="mt-3 flex flex-wrap items-end gap-2">
          <Field label="Save as (optional)" className="min-w-[180px] flex-1">
            <TextInput
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder={kind === "cpi" ? "My CPI so far" : "Odd 2025 SPI"}
            />
          </Field>
          <label className="flex h-9 items-center gap-1.5 text-[11px] text-muted">
            <input
              type="checkbox"
              checked={save}
              onChange={(event) => setSave(event.target.checked)}
              className="accent-electric"
            />
            {authenticated ? "Save result" : "Save in this browser"}
          </label>
          <Button variant="primary" loading={busy} icon={<Calculator size={14} />} onClick={calculate}>
            Calculate
          </Button>
        </div>

        {error ? (
          <p className="mt-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs leading-5 text-red-300">
            {error}
          </p>
        ) : null}
      </Card>

      <div className="space-y-4">
        <Card className="p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-[15px] font-semibold text-ink">Result</h2>
            {result ? (
              <button
                onClick={() => {
                  navigator.clipboard?.writeText(String(result.result ?? ""));
                  notify({ type: "info", title: "Result copied" });
                }}
                className="flex items-center gap-1 text-[10px] text-muted hover:text-ink"
              >
                <Copy size={11} /> Copy
              </button>
            ) : null}
          </div>
          {result ? (
            <>
              <div className="mt-3 rounded-xl border border-electric/25 bg-electric/[0.07] px-4 py-3 text-center">
                <p className="text-[10px] uppercase tracking-[0.14em] text-sky">
                  {result.kind === "cpi" ? "Cumulative index" : "Semester index"}
                </p>
                <p className="num mt-1 text-4xl font-semibold text-ink">
                  {formatNumber(result.result, 3)}
                </p>
                <p className="num mt-1 text-[10.5px] text-muted">
                  {formatNumber(result.credits, 2)} credits · {formatNumber(result.quality_points, 2)} quality
                  points
                </p>
              </div>
              <div className="mt-3 space-y-1">
                {result.entries.map((entry) => (
                  <div
                    key={`${entry.name}-${entry.grade}`}
                    className="flex items-center justify-between gap-2 border-b border-line/40 py-1.5 text-[11px] last:border-0"
                  >
                    <span className="min-w-0 truncate text-ink/85">{entry.name}</span>
                    <span className="num shrink-0 text-muted">
                      {entry.credits} × {entry.grade_point} = {entry.quality_points}
                    </span>
                  </div>
                ))}
              </div>
              <p className="mt-3 rounded-lg border border-line/60 bg-midnight/30 px-2.5 py-2 font-mono text-[10.5px] leading-5 text-muted">
                {result.formula}
              </p>
            </>
          ) : (
            <EmptyState
              compact
              icon={<Sigma size={16} />}
              title="No calculation yet"
              description="Fill the grade rows and press Calculate. Invalid grades are rejected rather than assumed."
            />
          )}
        </Card>

        <InlineNote tone="warning">
          {disclaimer ??
            "The grade-point mapping is an editable template. Verify your official grade points before relying on any result."}
        </InlineNote>
      </div>
    </div>
  );
}

// ------------------------------ scientific ------------------------------

function tokenize(input: string): string[] {
  const tokens: string[] = [];
  let index = 0;
  while (index < input.length) {
    const char = input[index];
    if (/\s/.test(char)) {
      index += 1;
      continue;
    }
    if (/[0-9.]/.test(char)) {
      let number = "";
      while (index < input.length && /[0-9.]/.test(input[index])) {
        number += input[index];
        index += 1;
      }
      if ((number.match(/\./g) ?? []).length > 1) throw new Error("Malformed number.");
      tokens.push(number);
      continue;
    }
    if (/[A-Za-z]/.test(char)) {
      let name = "";
      while (index < input.length && /[A-Za-z0-9_]/.test(input[index])) {
        name += input[index];
        index += 1;
      }
      tokens.push(name.toLowerCase());
      continue;
    }
    if ("+-*/^(),!".includes(char)) {
      tokens.push(char);
      index += 1;
      continue;
    }
    throw new Error(`Unexpected character “${char}”.`);
  }
  return tokens;
}

function factorial(value: number): number {
  if (value < 0 || !Number.isInteger(value)) throw new Error("Factorial needs a non-negative integer.");
  if (value > 170) return Infinity;
  let result = 1;
  for (let index = 2; index <= value; index += 1) result *= index;
  return result;
}

function evaluateExpression(input: string, degrees: boolean): number {
  const tokens = tokenize(input);
  if (!tokens.length) throw new Error("Enter an expression.");
  let position = 0;

  const peek = () => tokens[position];
  const next = () => tokens[position++];

  const functionValue = (name: string, argument: number): number => {
    const toRadians = (value: number) => (degrees ? (value * Math.PI) / 180 : value);
    const fromRadians = (value: number) => (degrees ? (value * 180) / Math.PI : value);
    switch (name) {
      case "sin":
        return Math.sin(toRadians(argument));
      case "cos":
        return Math.cos(toRadians(argument));
      case "tan":
        return Math.tan(toRadians(argument));
      case "asin":
        return fromRadians(Math.asin(argument));
      case "acos":
        return fromRadians(Math.acos(argument));
      case "atan":
        return fromRadians(Math.atan(argument));
      case "sqrt":
        return Math.sqrt(argument);
      case "abs":
        return Math.abs(argument);
      case "ln":
        return Math.log(argument);
      case "log":
        return Math.log10(argument);
      case "exp":
        return Math.exp(argument);
      case "floor":
        return Math.floor(argument);
      case "ceil":
        return Math.ceil(argument);
      case "round":
        return Math.round(argument);
      default:
        throw new Error(`Unknown function “${name}”.`);
    }
  };

  const parsePrimary = (): number => {
    const token = peek();
    if (token === undefined) throw new Error("Expression ended unexpectedly.");
    if (token === "(") {
      next();
      const value = parseExpression();
      if (peek() !== ")") throw new Error("Missing closing parenthesis.");
      next();
      return value;
    }
    if (/^[0-9.]/.test(token)) {
      next();
      return Number(token);
    }
    if (/^[a-z]/.test(token)) {
      next();
      if (token === "pi") return Math.PI;
      if (token === "e") return Math.E;
      if (peek() === "(") {
        next();
        const argument = parseExpression();
        if (peek() !== ")") throw new Error("Missing closing parenthesis after function.");
        next();
        return functionValue(token, argument);
      }
      throw new Error(`“${token}” is not a value.`);
    }
    throw new Error(`Unexpected token “${token}”.`);
  };

  const parsePostfix = (): number => {
    let value = parsePrimary();
    while (peek() === "!") {
      next();
      value = factorial(value);
    }
    return value;
  };

  const parsePower = (): number => {
    const base = parsePostfix();
    if (peek() === "^") {
      next();
      return Math.pow(base, parseFactor());
    }
    return base;
  };

  const parseFactor = (): number => {
    if (peek() === "+") {
      next();
      return parseFactor();
    }
    if (peek() === "-") {
      next();
      return -parseFactor();
    }
    return parsePower();
  };

  const parseTerm = (): number => {
    let value = parseFactor();
    while (peek() === "*" || peek() === "/") {
      const operator = next();
      const right = parseFactor();
      value = operator === "*" ? value * right : value / right;
    }
    return value;
  };

  const parseExpression = (): number => {
    let value = parseTerm();
    while (peek() === "+" || peek() === "-") {
      const operator = next();
      const right = parseTerm();
      value = operator === "+" ? value + right : value - right;
    }
    return value;
  };

  const result = parseExpression();
  if (position < tokens.length) throw new Error(`Unexpected token “${tokens[position]}”.`);
  if (!Number.isFinite(result)) throw new Error("The result is not a finite number.");
  return result;
}

const SCIENTIFIC_KEYS: { label: string; insert: string; kind?: "fn" | "op" | "danger" }[] = [
  { label: "7", insert: "7" },
  { label: "8", insert: "8" },
  { label: "9", insert: "9" },
  { label: "÷", insert: "/", kind: "op" },
  { label: "sin", insert: "sin(", kind: "fn" },
  { label: "cos", insert: "cos(", kind: "fn" },
  { label: "tan", insert: "tan(", kind: "fn" },
  { label: "√", insert: "sqrt(", kind: "fn" },
  { label: "4", insert: "4" },
  { label: "5", insert: "5" },
  { label: "6", insert: "6" },
  { label: "×", insert: "*", kind: "op" },
  { label: "ln", insert: "ln(", kind: "fn" },
  { label: "log", insert: "log(", kind: "fn" },
  { label: "π", insert: "pi", kind: "fn" },
  { label: "e", insert: "e", kind: "fn" },
  { label: "1", insert: "1" },
  { label: "2", insert: "2" },
  { label: "3", insert: "3" },
  { label: "−", insert: "-", kind: "op" },
  { label: "(", insert: "(", kind: "op" },
  { label: ")", insert: ")", kind: "op" },
  { label: "x²", insert: "^2", kind: "op" },
  { label: "xʸ", insert: "^", kind: "op" },
  { label: "0", insert: "0" },
  { label: ".", insert: "." },
  { label: "!", insert: "!", kind: "op" },
  { label: "+", insert: "+", kind: "op" },
  { label: "π", insert: "pi", kind: "fn" },
  { label: "AC", insert: "", kind: "danger" },
  { label: "⌫", insert: "back", kind: "danger" },
  { label: "=", insert: "=", kind: "op" },
];

function ScientificCalculator() {
  const [expression, setExpression] = useState("");
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [degrees, setDegrees] = useState(true);
  const [history, setHistory] = useState<{ expression: string; result: string }[]>([]);

  const compute = () => {
    if (!expression.trim()) return;
    try {
      const value = evaluateExpression(expression, degrees);
      const formatted = Number(value.toFixed(10)).toString();
      setResult(formatted);
      setError(null);
      setHistory((items) => [{ expression, result: formatted }, ...items].slice(0, 8));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Invalid expression.");
      setResult(null);
    }
  };

  const press = (key: (typeof SCIENTIFIC_KEYS)[number]) => {
    if (key.insert === "=") {
      compute();
      return;
    }
    if (key.insert === "back") {
      setExpression((value) => value.slice(0, -1));
      return;
    }
    if (key.insert === "") {
      setExpression("");
      setResult(null);
      setError(null);
      return;
    }
    setExpression((value) => value + key.insert);
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
      <Card className="p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[15px] font-semibold text-ink">Scientific calculator</h2>
            <p className="text-[11px] text-muted">
              Supports + − × ÷ ^, parentheses, factorial and common functions.
            </p>
          </div>
          <button
            onClick={() => setDegrees((value) => !value)}
            className="rounded-lg border border-line bg-elevated/60 px-2.5 py-1.5 text-[10.5px] font-medium text-muted transition-colors hover:text-ink"
          >
            Angle: {degrees ? "degrees" : "radians"}
          </button>
        </div>

        <div className="mt-3 rounded-xl border border-line bg-midnight/50 p-3">
          <input
            value={expression}
            onChange={(event) => setExpression(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                compute();
              }
            }}
            placeholder="e.g. sin(30) + sqrt(16) / 2"
            className="w-full bg-transparent text-right font-mono text-lg text-ink placeholder:text-muted/50 focus:outline-none"
            aria-label="Expression"
            spellCheck={false}
          />
          <div className="mt-2 flex items-baseline justify-end gap-2 border-t border-line/60 pt-2">
            <span className="text-[10px] uppercase tracking-wide text-muted">Result</span>
            <span className="num text-2xl font-semibold text-sky">{error ? "—" : result ?? "0"}</span>
          </div>
        </div>
        {error ? <p className="mt-2 text-[11px] text-red-300">{error}</p> : null}

        <div className="mt-3 grid grid-cols-4 gap-1.5">
          {SCIENTIFIC_KEYS.map((key, index) => (
            <button
              key={`${key.label}-${index}`}
              onClick={() => press(key)}
              className={
                key.kind === "danger"
                  ? "h-10 rounded-lg border border-red-500/20 bg-red-500/5 text-sm text-red-300 transition-colors hover:bg-red-500/10"
                  : key.kind === "fn"
                    ? "h-10 rounded-lg border border-line bg-midnight/40 text-[12px] text-sky transition-colors hover:border-sky/30 hover:bg-elevated"
                    : key.kind === "op"
                      ? "h-10 rounded-lg bg-electric/15 text-sm text-sky-200 transition-colors hover:bg-electric/25"
                      : "h-10 rounded-lg border border-line bg-elevated/50 text-sm text-ink transition-colors hover:bg-elevated"
              }
            >
              {key.label}
            </button>
          ))}
        </div>
      </Card>

      <div className="space-y-4">
        <Card className="p-4">
          <h2 className="text-[15px] font-semibold text-ink">History</h2>
          <div className="mt-2 space-y-1.5">
            {history.length ? (
              history.map((item, index) => (
                <button
                  key={`${item.expression}-${index}`}
                  onClick={() => setExpression(item.expression)}
                  className="flex w-full items-center justify-between gap-2 rounded-lg border border-line/50 px-2.5 py-1.5 text-left text-[11px] transition-colors hover:border-sky/30 hover:bg-elevated/50"
                >
                  <span className="min-w-0 truncate font-mono text-muted">{item.expression}</span>
                  <span className="num shrink-0 text-ink">{item.result}</span>
                </button>
              ))
            ) : (
              <p className="py-4 text-center text-xs text-muted">Calculations appear here.</p>
            )}
          </div>
        </Card>
        <InlineNote tone="info">
          Scientific functions use the angle mode shown above. This is a general-purpose calculator
          and does not make academic claims.
        </InlineNote>
      </div>
    </div>
  );
}

// ------------------------------ matrix ------------------------------

function parseMatrix(text: string): number[][] {
  const rows = text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) =>
      line
        .split(/[\s,]+/)
        .filter(Boolean)
        .map((cell) => {
          const value = Number(cell);
          if (!Number.isFinite(value)) throw new Error(`“${cell}” is not a number.`);
          return value;
        }),
    );
  if (!rows.length) throw new Error("Matrix is empty.");
  const width = rows[0].length;
  if (!width) throw new Error("Each row needs at least one value.");
  if (rows.some((row) => row.length !== width)) throw new Error("All rows must have the same length.");
  return rows;
}

function formatMatrix(matrix: number[][]): string {
  const width = Math.max(
    ...matrix.flat().map((value) => {
      const rounded = Math.abs(value) < 1e-12 ? 0 : value;
      return Number(rounded.toFixed(4)).toString().length;
    }),
  );
  return matrix
    .map((row) =>
      row
        .map((value) => {
          const rounded = Math.abs(value) < 1e-12 ? 0 : value;
          return Number(rounded.toFixed(4)).toString().padStart(width);
        })
        .join("  "),
    )
    .join("\n");
}

function determinant(matrix: number[][]): number {
  const size = matrix.length;
  if (matrix.some((row) => row.length !== size)) throw new Error("Determinant needs a square matrix.");
  const work = matrix.map((row) => [...row]);
  let result = 1;
  for (let column = 0; column < size; column += 1) {
    let pivot = column;
    for (let row = column + 1; row < size; row += 1) {
      if (Math.abs(work[row][column]) > Math.abs(work[pivot][column])) pivot = row;
    }
    if (Math.abs(work[pivot][column]) < 1e-12) return 0;
    if (pivot !== column) {
      [work[pivot], work[column]] = [work[column], work[pivot]];
      result *= -1;
    }
    result *= work[column][column];
    for (let row = column + 1; row < size; row += 1) {
      const factor = work[row][column] / work[column][column];
      for (let index = column; index < size; index += 1) {
        work[row][index] -= factor * work[column][index];
      }
    }
  }
  return result;
}

function inverse(matrix: number[][]): number[][] {
  const size = matrix.length;
  if (matrix.some((row) => row.length !== size)) throw new Error("Inverse needs a square matrix.");
  const work = matrix.map((row, rowIndex) => [
    ...row,
    ...Array.from({ length: size }, (_, columnIndex) => (rowIndex === columnIndex ? 1 : 0)),
  ]);
  for (let column = 0; column < size; column += 1) {
    let pivot = column;
    for (let row = column + 1; row < size; row += 1) {
      if (Math.abs(work[row][column]) > Math.abs(work[pivot][column])) pivot = row;
    }
    if (Math.abs(work[pivot][column]) < 1e-12) throw new Error("Matrix is singular; no inverse exists.");
    [work[pivot], work[column]] = [work[column], work[pivot]];
    const divisor = work[column][column];
    for (let index = 0; index < size * 2; index += 1) work[column][index] /= divisor;
    for (let row = 0; row < size; row += 1) {
      if (row === column) continue;
      const factor = work[row][column];
      for (let index = 0; index < size * 2; index += 1) {
        work[row][index] -= factor * work[column][index];
      }
    }
  }
  return work.map((row) => row.slice(size));
}

function MatrixTool() {
  const [a, setA] = useState("1 2\n3 4");
  const [b, setB] = useState("5 6\n7 8");
  const [operation, setOperation] = useState("multiply");
  const [output, setOutput] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const compute = () => {
    setError(null);
    setOutput(null);
    try {
      const left = parseMatrix(a);
      const right = (): number[][] => parseMatrix(b);
      let result: number[][];
      if (operation === "transpose") {
        result = left[0].map((_, column) => left.map((row) => row[column]));
      } else if (operation === "determinant") {
        if (left.length !== left[0].length) throw new Error("Determinant requires a square matrix.");
        setOutput(`det(A) = ${Number(determinant(left).toFixed(6))}`);
        return;
      } else if (operation === "inverse") {
        result = inverse(left);
      } else if (operation === "add" || operation === "subtract") {
        const other = right();
        if (left.length !== other.length || left[0].length !== other[0].length) {
          throw new Error("Matrices must have identical dimensions.");
        }
        result = left.map((row, rowIndex) =>
          row.map((value, columnIndex) =>
            operation === "add" ? value + other[rowIndex][columnIndex] : value - other[rowIndex][columnIndex],
          ),
        );
      } else {
        const other = right();
        if (left[0].length !== other.length) {
          throw new Error("Columns of A must equal rows of B for multiplication.");
        }
        result = left.map((row) =>
          other[0].map((_, columnIndex) =>
            row.reduce((sum, value, index) => sum + value * other[index][columnIndex], 0),
          ),
        );
      }
      setOutput(formatMatrix(result));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not compute the matrix.");
    }
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
      <Card className="p-4">
        <h2 className="text-[15px] font-semibold text-ink">Matrix toolkit</h2>
        <p className="text-[11px] text-muted">
          Enter one row per line, separated by spaces or commas. Supports A, B and common operations.
        </p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <Field label="Matrix A">
            <TextArea
              value={a}
              onChange={(event) => setA(event.target.value)}
              className="min-h-[120px] font-mono text-xs"
              spellCheck={false}
            />
          </Field>
          <Field label="Matrix B" hint="Unused for transpose, determinant and inverse.">
            <TextArea
              value={b}
              onChange={(event) => setB(event.target.value)}
              className="min-h-[120px] font-mono text-xs"
              spellCheck={false}
            />
          </Field>
        </div>
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <Field label="Operation" className="min-w-[180px] flex-1">
            <SelectInput value={operation} onChange={(event) => setOperation(event.target.value)}>
              <option value="add">A + B</option>
              <option value="subtract">A − B</option>
              <option value="multiply">A × B</option>
              <option value="transpose">Transpose A</option>
              <option value="determinant">Determinant A</option>
              <option value="inverse">Inverse A</option>
            </SelectInput>
          </Field>
          <Button variant="primary" icon={<Grid3X3 size={14} />} onClick={compute}>
            Compute
          </Button>
        </div>
        {error ? (
          <p className="mt-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
            {error}
          </p>
        ) : null}
      </Card>

      <Card className="p-4">
        <h2 className="text-[15px] font-semibold text-ink">Result</h2>
        {output ? (
          <div className="mt-3 rounded-xl border border-line bg-midnight/50 p-3">
            <pre className="overflow-x-auto font-mono text-xs leading-6 text-sky">{output}</pre>
          </div>
        ) : (
          <EmptyState
            compact
            icon={<Grid3X3 size={16} />}
            title="No matrix result"
            description="Choose an operation and press Compute. Invalid dimensions are reported explicitly."
          />
        )}
        <InlineNote tone="info" className="mt-3">
          Numerical results are rounded for display. Determinants near zero may indicate a singular
          matrix.
        </InlineNote>
      </Card>
    </div>
  );
}

// ------------------------------ percentage ------------------------------

const PERCENT_MODES = [
  { value: "of", label: "X% of Y", template: "x % of y" },
  { value: "is", label: "X is what % of Y", template: "x is ?% of y" },
  { value: "change", label: "Percentage change", template: "from x to y" },
  { value: "add", label: "Increase Y by X%", template: "y + x%" },
  { value: "subtract", label: "Decrease Y by X%", template: "y − x%" },
] as const;

function PercentageTool() {
  const [mode, setMode] = useState<(typeof PERCENT_MODES)[number]["value"]>("of");
  const [x, setX] = useState("25");
  const [y, setY] = useState("200");

  const computation = useMemo(() => {
    const xValue = Number(x);
    const yValue = Number(y);
    if (!Number.isFinite(xValue) || !Number.isFinite(yValue)) {
      return { result: null as number | null, formula: "Enter two numbers.", note: "" };
    }
    switch (mode) {
      case "is":
        return yValue === 0
          ? { result: null, formula: "Cannot divide by zero.", note: "" }
          : {
              result: (xValue / yValue) * 100,
              formula: `(${xValue} ÷ ${yValue}) × 100`,
              note: `${xValue} is this percentage of ${yValue}.`,
            };
      case "change":
        return yValue === 0
          ? { result: null, formula: "Cannot divide by zero.", note: "" }
          : {
              result: ((xValue - yValue) / yValue) * 100,
              formula: `((${xValue} − ${yValue}) ÷ ${yValue}) × 100`,
              note: xValue >= yValue ? "This is an increase." : "This is a decrease.",
            };
      case "add":
        return {
          result: yValue * (1 + xValue / 100),
          formula: `${yValue} × (1 + ${xValue} ÷ 100)`,
          note: `${yValue} increased by ${xValue}%.`,
        };
      case "subtract":
        return {
          result: yValue * (1 - xValue / 100),
          formula: `${yValue} × (1 − ${xValue} ÷ 100)`,
          note: `${yValue} decreased by ${xValue}%.`,
        };
      default:
        return {
          result: (xValue / 100) * yValue,
          formula: `(${xValue} ÷ 100) × ${yValue}`,
          note: `${xValue}% of ${yValue}.`,
        };
    }
  }, [mode, x, y]);

  const isChange = mode === "change";

  return (
    <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
      <Card className="p-4">
        <h2 className="text-[15px] font-semibold text-ink">Percentage helpers</h2>
        <p className="text-[11px] text-muted">Pick a question shape and enter the two known values.</p>
        <Field label="Calculation" className="mt-3">
          <SelectInput value={mode} onChange={(event) => setMode(event.target.value as typeof mode)}>
            {PERCENT_MODES.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </SelectInput>
        </Field>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <Field label={isChange ? "Starting value" : mode === "is" ? "Value X" : "Percentage X"}>
            <TextInput
              type="number"
              value={x}
              onChange={(event) => setX(event.target.value)}
              placeholder="0"
            />
          </Field>
          <Field label={isChange ? "Ending value" : "Total value Y"}>
            <TextInput
              type="number"
              value={y}
              onChange={(event) => setY(event.target.value)}
              placeholder="0"
            />
          </Field>
        </div>
      </Card>
      <Card className="flex flex-col p-4">
        <h2 className="text-[15px] font-semibold text-ink">Result</h2>
        <div className="mt-3 rounded-xl border border-electric/25 bg-electric/[0.07] px-4 py-5 text-center">
          <p className="num text-4xl font-semibold text-ink">
            {computation.result === null ? "—" : `${formatNumber(computation.result, 2)}${mode === "is" || mode === "change" ? "%" : ""}`}
          </p>
          <p className="mt-1 text-[11px] text-muted">{computation.note}</p>
        </div>
        <p className="mt-3 rounded-lg border border-line/60 bg-midnight/30 px-2.5 py-2 font-mono text-[10.5px] text-muted">
          {computation.formula}
        </p>
        {mode === "change" && computation.result !== null ? (
          <InlineNote tone={computation.result >= 0 ? "success" : "warning"} className="mt-3">
            {computation.result >= 0 ? "Increase" : "Decrease"} of{" "}
            {formatNumber(Math.abs(computation.result), 2)}%.
          </InlineNote>
        ) : null}
      </Card>
    </div>
  );
}

// ------------------------------ units ------------------------------

type UnitCategory = "length" | "mass" | "temperature" | "area" | "volume" | "time" | "data" | "speed";

interface UnitDefinition {
  label: string;
  factor?: number;
}

const UNIT_CATEGORIES: Record<
  UnitCategory,
  { label: string; units: Record<string, UnitDefinition>; special?: (value: number, from: string, to: string) => number }
> = {
  length: {
    label: "Length",
    units: {
      m: { label: "metres", factor: 1 },
      km: { label: "kilometres", factor: 1000 },
      cm: { label: "centimetres", factor: 0.01 },
      mm: { label: "millimetres", factor: 0.001 },
      mi: { label: "miles", factor: 1609.344 },
      yd: { label: "yards", factor: 0.9144 },
      ft: { label: "feet", factor: 0.3048 },
      in: { label: "inches", factor: 0.0254 },
    },
  },
  mass: {
    label: "Mass",
    units: {
      kg: { label: "kilograms", factor: 1 },
      g: { label: "grams", factor: 0.001 },
      mg: { label: "milligrams", factor: 0.000001 },
      t: { label: "tonnes", factor: 1000 },
      lb: { label: "pounds", factor: 0.45359237 },
      oz: { label: "ounces", factor: 0.028349523125 },
    },
  },
  temperature: {
    label: "Temperature",
    units: {
      C: { label: "Celsius" },
      F: { label: "Fahrenheit" },
      K: { label: "Kelvin" },
    },
    special: (value, from, to) => {
      const celsius =
        from === "C" ? value : from === "F" ? ((value - 32) * 5) / 9 : value - 273.15;
      return to === "C" ? celsius : to === "F" ? (celsius * 9) / 5 + 32 : celsius + 273.15;
    },
  },
  area: {
    label: "Area",
    units: {
      "m²": { label: "square metres", factor: 1 },
      "km²": { label: "square kilometres", factor: 1_000_000 },
      "cm²": { label: "square centimetres", factor: 0.0001 },
      ha: { label: "hectares", factor: 10_000 },
      acre: { label: "acres", factor: 4046.8564224 },
      "ft²": { label: "square feet", factor: 0.09290304 },
    },
  },
  volume: {
    label: "Volume",
    units: {
      L: { label: "litres", factor: 1 },
      mL: { label: "millilitres", factor: 0.001 },
      "m³": { label: "cubic metres", factor: 1000 },
      gal: { label: "US gallons", factor: 3.785411784 },
      cup: { label: "US cups", factor: 0.2365882365 },
    },
  },
  time: {
    label: "Time",
    units: {
      s: { label: "seconds", factor: 1 },
      min: { label: "minutes", factor: 60 },
      h: { label: "hours", factor: 3600 },
      day: { label: "days", factor: 86400 },
      week: { label: "weeks", factor: 604800 },
    },
  },
  data: {
    label: "Digital storage",
    units: {
      B: { label: "bytes", factor: 1 },
      KB: { label: "kibibytes (1024 B)", factor: 1024 },
      MB: { label: "mebibytes", factor: 1024 ** 2 },
      GB: { label: "gibibytes", factor: 1024 ** 3 },
      TB: { label: "tebibytes", factor: 1024 ** 4 },
    },
  },
  speed: {
    label: "Speed",
    units: {
      "m/s": { label: "metres/second", factor: 1 },
      "km/h": { label: "kilometres/hour", factor: 1 / 3.6 },
      mph: { label: "miles/hour", factor: 0.44704 },
      knot: { label: "knots", factor: 0.514444444 },
    },
  },
};

function UnitConverter() {
  const [category, setCategory] = useState<UnitCategory>("length");
  const [from, setFrom] = useState("m");
  const [to, setTo] = useState("ft");
  const [value, setValue] = useState("1");

  const definition = UNIT_CATEGORIES[category];
  const units = Object.keys(definition.units);

  useEffect(() => {
    const available = Object.keys(UNIT_CATEGORIES[category].units);
    setFrom(available[0]);
    setTo(available[1] ?? available[0]);
  }, [category]);

  const result = useMemo(() => {
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return null;
    if (definition.special) return definition.special(numeric, from, to);
    const fromFactor = definition.units[from]?.factor;
    const toFactor = definition.units[to]?.factor;
    if (!fromFactor || !toFactor) return null;
    return (numeric * fromFactor) / toFactor;
  }, [definition, value, from, to]);

  return (
    <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
      <Card className="p-4">
        <h2 className="text-[15px] font-semibold text-ink">Unit converter</h2>
        <p className="text-[11px] text-muted">
          Uses fixed definitions. Digital storage uses binary (1024) units.
        </p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <Field label="Category">
            <SelectInput
              value={category}
              onChange={(event) => setCategory(event.target.value as UnitCategory)}
            >
              {(Object.keys(UNIT_CATEGORIES) as UnitCategory[]).map((key) => (
                <option key={key} value={key}>
                  {UNIT_CATEGORIES[key].label}
                </option>
              ))}
            </SelectInput>
          </Field>
          <Field label="Value">
            <TextInput type="number" value={value} onChange={(event) => setValue(event.target.value)} />
          </Field>
          <Field label="From">
            <SelectInput value={from} onChange={(event) => setFrom(event.target.value)}>
              {units.map((unit) => (
                <option key={unit} value={unit}>
                  {definition.units[unit].label} ({unit})
                </option>
              ))}
            </SelectInput>
          </Field>
          <Field label="To">
            <SelectInput value={to} onChange={(event) => setTo(event.target.value)}>
              {units.map((unit) => (
                <option key={unit} value={unit}>
                  {definition.units[unit].label} ({unit})
                </option>
              ))}
            </SelectInput>
          </Field>
        </div>
      </Card>
      <Card className="flex flex-col justify-center p-4">
        <p className="text-[10px] uppercase tracking-[0.14em] text-muted">Converted value</p>
        <p className="num mt-2 text-3xl font-semibold text-ink">
          {result === null ? "—" : formatNumber(result, 4)}
        </p>
        <p className="mt-1 text-xs text-muted">
          {value} {from} → {to}
        </p>
        <p className="mt-3 rounded-lg border border-line/60 bg-midnight/30 px-2.5 py-2 text-[10.5px] text-muted">
          {definition.label} conversion is deterministic; no network lookup is used.
        </p>
      </Card>
    </div>
  );
}

// ------------------------------ equations ------------------------------

type EquationMode = "quadratic" | "linear" | "system";

function EquationTool() {
  const [mode, setMode] = useState<EquationMode>("quadratic");
  const [a, setA] = useState("1");
  const [b, setB] = useState("-3");
  const [c, setC] = useState("2");
  const [a1, setA1] = useState("2");
  const [b1, setB1] = useState("1");
  const [c1, setC1] = useState("5");
  const [a2, setA2] = useState("1");
  const [b2, setB2] = useState("-1");
  const [c2, setC2] = useState("1");

  const solution = useMemo(() => {
    const number = (value: string) => Number(value);
    if (mode === "linear") {
      const av = number(a);
      const bv = number(b);
      if (![av, bv].every(Number.isFinite)) return { lines: ["Enter numeric coefficients."] };
      if (av === 0) return { lines: [bv === 0 ? "Every x is a solution (0 = 0)." : "No solution (equation is inconsistent)."] };
      return { lines: [`x = −b ÷ a = ${formatNumber(-bv / av, 6)}`] };
    }
    if (mode === "quadratic") {
      const av = number(a);
      const bv = number(b);
      const cv = number(c);
      if (![av, bv, cv].every(Number.isFinite)) return { lines: ["Enter numeric coefficients."] };
      if (av === 0) return { lines: ["a cannot be zero in a quadratic equation."] };
      const discriminant = bv * bv - 4 * av * cv;
      const lines = [
        `Discriminant Δ = b² − 4ac = ${formatNumber(discriminant, 6)}`,
      ];
      if (discriminant >= 0) {
        const root = Math.sqrt(discriminant);
        const x1 = (-bv + root) / (2 * av);
        const x2 = (-bv - root) / (2 * av);
        lines.push(`x₁ = ${formatNumber(x1, 6)}`);
        lines.push(`x₂ = ${formatNumber(x2, 6)}`);
        if (discriminant === 0) lines.push("Both roots are equal (repeated root).");
      } else {
        const real = -bv / (2 * av);
        const imaginary = Math.sqrt(-discriminant) / (2 * av);
        lines.push(`x₁ = ${formatNumber(real, 6)} + ${formatNumber(Math.abs(imaginary), 6)}i`);
        lines.push(`x₂ = ${formatNumber(real, 6)} − ${formatNumber(Math.abs(imaginary), 6)}i`);
        lines.push("Roots are complex conjugates.");
      }
      return { lines };
    }
    const values = [a1, b1, c1, a2, b2, c2].map(number);
    if (!values.every(Number.isFinite)) return { lines: ["Enter numeric coefficients."] };
    const [av1, bv1, cv1, av2, bv2, cv2] = values;
    const det = av1 * bv2 - av2 * bv1;
    if (Math.abs(det) < 1e-12) {
      return { lines: ["The system has no unique solution (determinant is zero)."] };
    }
    const x = (cv1 * bv2 - cv2 * bv1) / det;
    const y = (av1 * cv2 - av2 * cv1) / det;
    return {
      lines: [
        `Determinant = ${formatNumber(det, 6)}`,
        `x = ${formatNumber(x, 6)}`,
        `y = ${formatNumber(y, 6)}`,
      ],
    };
  }, [mode, a, b, c, a1, b1, c1, a2, b2, c2]);

  return (
    <div className="grid gap-4 lg:grid-cols-[1.3fr_1fr]">
      <Card className="p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[15px] font-semibold text-ink">Equation solver</h2>
            <p className="text-[11px] text-muted">Quadratic, linear and 2×2 systems with worked steps.</p>
          </div>
          <SelectInput
            value={mode}
            onChange={(event) => setMode(event.target.value as EquationMode)}
            className="w-[190px]"
          >
            <option value="quadratic">Quadratic ax² + bx + c = 0</option>
            <option value="linear">Linear ax + b = 0</option>
            <option value="system">System of two equations</option>
          </SelectInput>
        </div>

        {mode === "system" ? (
          <div className="mt-3 space-y-2">
            <p className="text-[10.5px] uppercase tracking-wide text-muted">Equation 1: a₁x + b₁y = c₁</p>
            <div className="grid grid-cols-3 gap-2">
              <Field label="a₁"><TextInput value={a1} onChange={(e) => setA1(e.target.value)} /></Field>
              <Field label="b₁"><TextInput value={b1} onChange={(e) => setB1(e.target.value)} /></Field>
              <Field label="c₁"><TextInput value={c1} onChange={(e) => setC1(e.target.value)} /></Field>
            </div>
            <p className="pt-1 text-[10.5px] uppercase tracking-wide text-muted">Equation 2: a₂x + b₂y = c₂</p>
            <div className="grid grid-cols-3 gap-2">
              <Field label="a₂"><TextInput value={a2} onChange={(e) => setA2(e.target.value)} /></Field>
              <Field label="b₂"><TextInput value={b2} onChange={(e) => setB2(e.target.value)} /></Field>
              <Field label="c₂"><TextInput value={c2} onChange={(e) => setC2(e.target.value)} /></Field>
            </div>
          </div>
        ) : (
          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            <Field label={mode === "quadratic" ? "a (x²)" : "a (x)"}>
              <TextInput value={a} onChange={(event) => setA(event.target.value)} />
            </Field>
            <Field label={mode === "quadratic" ? "b (x)" : "b (constant)"}>
              <TextInput value={b} onChange={(event) => setB(event.target.value)} />
            </Field>
            {mode === "quadratic" ? (
              <Field label="c (constant)">
                <TextInput value={c} onChange={(event) => setC(event.target.value)} />
              </Field>
            ) : null}
          </div>
        )}
      </Card>

      <Card className="p-4">
        <h2 className="text-[15px] font-semibold text-ink">Solution</h2>
        <div className="mt-3 space-y-1.5">
          {solution.lines.map((line, index) => (
            <p
              key={index}
              className={
                index === 0
                  ? "rounded-lg border border-electric/20 bg-electric/[0.06] px-2.5 py-2 font-mono text-xs text-sky"
                  : "rounded-lg border border-line/60 bg-midnight/30 px-2.5 py-2 font-mono text-xs text-ink/85"
              }
            >
              {line}
            </p>
          ))}
        </div>
        <InlineNote tone="info" className="mt-3">
          Calculations are numeric and local. For symbolic or higher-degree equations, use a
          dedicated tool.
        </InlineNote>
      </Card>
    </div>
  );
}

// ------------------------------ saved ------------------------------

function SavedResults({
  data,
  authenticated,
}: {
  data: ReturnType<typeof useApi<SavedCalculation[]>>;
  authenticated: boolean;
}) {
  const { notify } = useToast();
  const remove = async (item: SavedCalculation) => {
    try {
      await api(`/api/academic/calculations/${item.id}`, { method: "DELETE" });
      data.reload();
    } catch (caught) {
      notify({
        type: "error",
        title: "Could not delete the saved result",
        message: caught instanceof Error ? caught.message : undefined,
      });
    }
  };

  if (data.loading && !data.data) return <LoadingState cards={2} label="Loading saved results…" />;
  if (data.error) return <ErrorState message={data.error} onRetry={data.reload} />;

  const items = data.data ?? [];
  return (
    <Card className="p-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-[15px] font-semibold text-ink">Saved calculations</h2>
          <p className="text-[11px] text-muted">
            Saved SPI/CPI results stay in {authenticated ? "the CampusIQ database" : "this browser"} and can be removed at any time.
          </p>
        </div>
        <Badge tone="neutral">{items.length} saved</Badge>
      </div>
      <div className="mt-3 space-y-2">
        {items.length ? (
          items.map((item) => {
            const value =
              item.result && typeof item.result === "object" && "result" in item.result
                ? Number((item.result as { result?: unknown }).result)
                : null;
            return (
              <div
                key={item.id}
                className="flex flex-wrap items-center gap-3 rounded-xl border border-line/60 bg-midnight/30 px-3 py-2.5"
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-electric/10 text-sky">
                  <Save size={14} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-medium text-ink">{item.title}</p>
                  <p className="text-[10px] text-muted">
                    {item.kind.toUpperCase()} · {formatDateTime(item.created_at)}
                  </p>
                </div>
                <span className="num text-sm font-semibold text-sky">
                  {Number.isFinite(value) ? formatNumber(value, 3) : "—"}
                </span>
                <IconButton label="Delete saved result" onClick={() => remove(item)}>
                  <Trash2 size={14} />
                </IconButton>
              </div>
            );
          })
        ) : (
          <EmptyState
            compact
            icon={<FlaskConical size={16} />}
            title="No saved results"
            description="Tick “Save result” in the SPI/CPI calculator to keep a calculation."
          />
        )}
      </div>
      <Disclaimer className="mt-3">
        Saved results record the grade scale values used when they were calculated. Changing the
        scale later does not rewrite past results.
      </Disclaimer>
    </Card>
  );
}
