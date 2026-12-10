import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  AlertTriangle,
  ArchiveRestore,
  CheckCircle2,
  CircleHelp,
  Database,
  Download,
  FileSpreadsheet,
  FileUp,
  Filter,
  History,
  Info,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Table2,
  Trash2,
  Upload,
  XCircle,
} from "lucide-react";
import { api, apiBlob, downloadBlob, qs } from "../lib/api";
import { useApi } from "../lib/hooks";
import { useConfirm, useMode, useSettings, useToast } from "../lib/contexts";
import type {
  AuditReport,
  BackupItem,
  ImportBatchItem,
  ImportCommitResult,
  ImportPreview,
  PageResult,
  SettingsPayload,
  UploadPayload,
} from "../lib/types";
import { formatBytes, formatDateTime, formatInteger } from "../lib/utils";
import {
  Badge,
  Button,
  Card,
  DefinitionRow,
  Disclaimer,
  EmptyState,
  ErrorState,
  Field,
  InlineNote,
  LoadingState,
  PageHeader,
  Pagination,
  SectionHeading,
  SelectInput,
  StatCard,
  Tabs,
  TextInput,
  Toggle,
} from "../components/ui";

type Tab = "import" | "history" | "audit" | "backups" | "sandbox";

const TABS: { id: Tab; label: string; icon: ReactNode }[] = [
  { id: "import", label: "Import wizard", icon: <FileUp size={14} /> },
  { id: "history", label: "Import history", icon: <History size={14} /> },
  { id: "audit", label: "Data audit", icon: <ShieldCheck size={14} /> },
  { id: "backups", label: "Backups", icon: <ArchiveRestore size={14} /> },
  { id: "sandbox", label: "Demo & export", icon: <Sparkles size={14} /> },
];

interface BackupList {
  items: BackupItem[];
  backup_dir: string;
  instructions: string;
  count: number;
}

export function DataManagement() {
  const [tab, setTab] = useState<Tab>("import");

  return (
    <div className="space-y-5 animate-fade-in">
      <PageHeader
        eyebrow="Data management"
        title="Your records, under your control"
        description="Import CSV or Excel files with validation, review every error, audit recorded data, and keep complete local backups. Demo data remains isolated from real data."
      />

      <Tabs items={TABS} active={tab} onChange={setTab} />

      {tab === "import" ? <ImportWizard /> : null}
      {tab === "history" ? <ImportHistory /> : null}
      {tab === "audit" ? <DataAudit /> : null}
      {tab === "backups" ? <Backups /> : null}
      {tab === "sandbox" ? <SandboxAndExport /> : null}
    </div>
  );
}

// ----------------------------- import wizard -----------------------------

const IMPORT_TYPES = [
  { value: "offerings", label: "Course offerings" },
  { value: "courses", label: "Courses" },
  { value: "professors", label: "Professors" },
] as const;

function ImportWizard() {
  const { mode } = useMode();
  const { notify } = useToast();
  const { confirm } = useConfirm();
  const history = useApi<PageResult<ImportBatchItem>>(`/api/imports/history?mode=${mode}&page_size=1`);

  const [file, setFile] = useState<File | null>(null);
  const [payload, setPayload] = useState<UploadPayload | null>(null);
  const [importType, setImportType] = useState<(typeof IMPORT_TYPES)[number]["value"]>("offerings");
  const [sheet, setSheet] = useState<string | null>(null);
  const [mapping, setMapping] = useState<Record<string, string | null>>({});
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [result, setResult] = useState<ImportCommitResult | null>(null);
  const [uploading, setUploading] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [createCourses, setCreateCourses] = useState(true);
  const [createProfessors, setCreateProfessors] = useState(true);
  const [updateExisting, setUpdateExisting] = useState(false);
  const [reconcile, setReconcile] = useState(false);
  const [source, setSource] = useState("Imported file");
  const [verification, setVerification] = useState("unverified");
  const [department, setDepartment] = useState("");

  const fileInput = useRef<HTMLInputElement>(null);

  const targetOptions = useMemo(() => {
    if (!payload) return [] as { key: string; label: string; required: boolean }[];
    const fields = payload.target_fields[importType] ?? [];
    if (importType !== "offerings") return fields;
    return [
      ...fields,
      ...payload.grade_labels.map((label) => ({
        key: `grade:${label}`,
        label: `Grade count: ${label}`,
        required: false,
      })),
    ];
  }, [payload, importType]);

  const usedTargets = useMemo(
    () => new Set(Object.values(mapping).filter((value): value is string => Boolean(value))),
    [mapping],
  );

  const uploadFile = async (chosen: File) => {
    setUploading(true);
    setError(null);
    setPreview(null);
    setResult(null);
    try {
      const form = new FormData();
      form.append("file", chosen);
      const response = await api<UploadPayload>("/api/imports/upload", { method: "POST", body: form });
      setFile(chosen);
      setPayload(response);
      setSheet(response.sheet);
      setImportType("offerings");
      setMapping(response.detected.offerings ?? response.selected_mapping ?? {});
      notify({ type: "success", title: "File uploaded", message: `${response.row_count} rows detected.` });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not upload the file.");
    } finally {
      setUploading(false);
    }
  };

  const fetchSheet = async (nextSheet: string) => {
    if (!payload) return;
    setError(null);
    setPreview(null);
    try {
      const response = await api<UploadPayload>(
        `/api/imports/files/${payload.file_id}?${qs({
          sheet: nextSheet,
          import_type: importType,
        })}`,
      );
      setPayload(response);
      setSheet(response.sheet);
      setMapping(response.selected_mapping ?? response.detected[importType] ?? {});
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not read that worksheet.");
    }
  };

  const changeType = (nextType: (typeof IMPORT_TYPES)[number]["value"]) => {
    setImportType(nextType);
    setPreview(null);
    setResult(null);
    if (payload) {
      setMapping(payload.detected[nextType] ?? {});
    }
  };

  const setColumnTarget = (column: string, target: string) => {
    setMapping((current) => {
      const next = { ...current };
      if (target) {
        for (const [sourceColumn, value] of Object.entries(next)) {
          if (value === target && sourceColumn !== column) next[sourceColumn] = null;
        }
      }
      next[column] = target || null;
      return next;
    });
    setPreview(null);
    setResult(null);
  };

  const autoDetect = () => {
    if (!payload) return;
    setMapping(payload.detected[importType] ?? {});
    setPreview(null);
    setResult(null);
  };

  const options = {
    import_type: importType,
    mapping,
    create_missing_courses: createCourses,
    create_missing_professors: createProfessors,
    update_existing: updateExisting,
    reconcile_from_grades: reconcile,
    is_demo: mode === "demo",
    source: source.trim() || "Imported file",
    verification_status: verification,
    default_department: department.trim() || null,
  };

  const runPreview = async () => {
    if (!payload) return;
    setPreviewing(true);
    setError(null);
    setResult(null);
    try {
      const response = await api<ImportPreview>("/api/imports/preview", {
        method: "POST",
        body: JSON.stringify({ file_id: payload.file_id, options, sheet }),
      });
      setPreview(response);
      notify({
        type: response.has_errors ? "warning" : "success",
        title: response.has_errors ? "Preview found issues" : "Preview ready",
        message: `${response.summary.valid_rows} valid · ${response.summary.error_rows} error · ${response.summary.duplicate_rows} duplicate`,
      });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not preview the import.");
    } finally {
      setPreviewing(false);
    }
  };

  const runCommit = async () => {
    if (!payload || !preview) return;
    const approved = await confirm({
      title: "Commit this import?",
      description: `${preview.summary.valid_rows} valid row${preview.summary.valid_rows === 1 ? "" : "s"} will be written to the ${
        mode === "demo" ? "demo sandbox" : "real dataset"
      }. Rows with errors are skipped and listed in the result. This action can be reverted from history.`,
      confirmLabel: "Commit import",
      tone: mode === "demo" ? "primary" : "danger",
    });
    if (!approved) return;
    setCommitting(true);
    setError(null);
    try {
      const response = await api<ImportCommitResult>("/api/imports/commit", {
        method: "POST",
        body: JSON.stringify({ file_id: payload.file_id, options, sheet, confirm: true }),
      });
      setResult(response);
      setPreview(null);
      setPayload(null);
      setFile(null);
      notify({
        type: "success",
        title: "Import committed",
        message: `${response.imported} new · ${response.updated} updated · ${response.skipped} skipped`,
      });
      history.reload();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not commit the import.");
    } finally {
      setCommitting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-line bg-elevated/30 px-3 py-2">
        <Badge tone={mode === "demo" ? "warning" : "accent"} dot>
          {mode === "demo" ? "Demo sandbox" : "Real dataset"}
        </Badge>
        <span className="text-[11px] text-muted">
          {mode === "demo"
            ? "Rows will be marked as demo and never appear in real views."
            : "Rows will be written to your real records. Back up first if you are experimenting."}
        </span>
        {payload ? (
          <span className="ml-auto text-[10px] text-muted">
            {payload.filename} · {payload.row_count} rows
          </span>
        ) : null}
      </div>

      {!payload ? (
        <Card className="p-4">
          <SectionHeading
            title="Step 1 · Upload a table"
            description="CSV, XLSX or XLS up to 25 MB and 50,000 rows. Files are parsed locally."
            actions={
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="ghost"
                  icon={<FileSpreadsheet size={13} />}
                  onClick={async () => {
                    try {
                      const response = await apiBlob("/api/imports/template/offerings.xlsx");
                      downloadBlob(response, "campiq_offerings_template.xlsx");
                    } catch (caught) {
                      notify({
                        type: "error",
                        title: "Could not download the template",
                        message: caught instanceof Error ? caught.message : undefined,
                      });
                    }
                  }}
                >
                  Download template
                </Button>
              </div>
            }
          />
          <label className="mt-4 flex cursor-pointer flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-line bg-midnight/25 px-6 py-14 text-center transition-colors hover:border-sky/40 hover:bg-elevated/30">
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-electric/10 text-sky">
              <Upload size={22} />
            </span>
            <span className="text-sm font-medium text-ink">
              {uploading ? "Uploading and inspecting…" : "Choose a CSV or Excel file"}
            </span>
            <span className="max-w-md text-[11px] leading-5 text-muted">
              The first worksheet is read by default. You can choose another sheet after upload. Column
              names are auto-detected, and every row is validated before anything is written.
            </span>
            <input
              ref={fileInput}
              type="file"
              accept=".csv,.xlsx,.xls"
              className="sr-only"
              disabled={uploading}
              onChange={(event) => {
                const chosen = event.target.files?.[0];
                if (chosen) void uploadFile(chosen);
                event.target.value = "";
              }}
            />
            <Button
              variant="secondary"
              loading={uploading}
              onClick={(event) => {
                event.preventDefault();
                fileInput.current?.click();
              }}
            >
              Select file
            </Button>
          </label>
          {error ? <JobError message={error} /> : null}
          <div className="mt-3 grid gap-2 text-[10.5px] leading-5 text-muted sm:grid-cols-3">
            <p>
              <span className="font-medium text-ink/85">Never silent:</span> every rejected row and reason
              is shown.
            </p>
            <p>
              <span className="font-medium text-ink/85">Duplicates:</span> detected against existing
              offerings.
            </p>
            <p>
              <span className="font-medium text-ink/85">Reversible:</span> committed imports can be undone
              from history.
            </p>
          </div>
        </Card>
      ) : (
        <>
          <Card className="p-4">
            <SectionHeading
              title="Step 2 · Map columns"
              description="Mapping is source column → CampusIQ field. Each target can be used once."
              actions={
                <div className="flex gap-2">
                  <Button size="sm" variant="ghost" icon={<RefreshCw size={13} />} onClick={autoDetect}>
                    Re-detect
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setPayload(null);
                      setFile(null);
                      setPreview(null);
                      setResult(null);
                    }}
                  >
                    Choose another file
                  </Button>
                </div>
              }
            />
            <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <Field label="Import type">
                <SelectInput
                  value={importType}
                  onChange={(event) => changeType(event.target.value as typeof importType)}
                >
                  {IMPORT_TYPES.map((item) => (
                    <option key={item.value} value={item.value}>
                      {item.label}
                    </option>
                  ))}
                </SelectInput>
              </Field>
              {payload.sheet_names.length > 0 ? (
                <Field label="Worksheet">
                  <SelectInput
                    value={sheet ?? payload.sheet ?? ""}
                    onChange={(event) => void fetchSheet(event.target.value)}
                  >
                    {payload.sheet_names.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </SelectInput>
                </Field>
              ) : null}
              <Field label="Source label" hint="Stored on imported records for provenance.">
                <TextInput value={source} onChange={(event) => setSource(event.target.value)} />
              </Field>
            </div>

            <div className="table-wrap mt-4">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Source column</th>
                    <th>Example value</th>
                    <th>Target field</th>
                  </tr>
                </thead>
                <tbody>
                  {payload.columns.map((column) => {
                    const first = payload.preview_rows.find(
                      (row) => (row[column] ?? "").trim() !== "",
                    );
                    return (
                      <tr key={column}>
                        <td className="font-mono text-[11px] text-ink">{column}</td>
                        <td className="max-w-[220px] truncate text-[10.5px] text-muted">
                          {first?.[column] || "—"}
                        </td>
                        <td>
                          <SelectInput
                            value={mapping[column] ?? ""}
                            onChange={(event) => setColumnTarget(column, event.target.value)}
                            className="h-8 min-w-[190px] py-0 text-[11px]"
                            aria-label={`Map ${column}`}
                          >
                            <option value="">Ignore this column</option>
                            {targetOptions.map((target) => {
                              const disabled =
                                usedTargets.has(target.key) && mapping[column] !== target.key;
                              return (
                                <option key={target.key} value={target.key} disabled={disabled}>
                                  {target.label}
                                  {target.required ? " *" : ""}
                                </option>
                              );
                            })}
                          </SelectInput>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {targetOptions
                .filter((target) => target.required)
                .map((target) => {
                  const mapped = Object.values(mapping).includes(target.key);
                  return (
                    <p
                      key={target.key}
                      className={
                        mapped
                          ? "flex items-center gap-1.5 text-[10.5px] text-emerald-300"
                          : "flex items-center gap-1.5 text-[10.5px] text-amber-300"
                      }
                    >
                      {mapped ? <CheckCircle2 size={12} /> : <AlertTriangle size={12} />}
                      {target.label} {mapped ? "mapped" : "not mapped"}
                    </p>
                  );
                })}
            </div>
          </Card>

          <Card className="p-4">
            <SectionHeading
              title="Step 3 · Options and preview"
              description="Preview validates every row. Nothing is written until you commit."
            />
            <div className="mt-3 grid gap-4 lg:grid-cols-2">
              <div className="space-y-3">
                {importType === "offerings" ? (
                  <>
                    <Toggle
                      checked={createCourses}
                      onChange={setCreateCourses}
                      label="Create missing courses"
                      description="When a course code is new, create a course record from this row."
                    />
                    <Toggle
                      checked={createProfessors}
                      onChange={setCreateProfessors}
                      label="Create missing professors"
                      description="When an instructor name is new, create a professor record."
                    />
                    <Toggle
                      checked={updateExisting}
                      onChange={setUpdateExisting}
                      label="Update existing offerings"
                      description="Update the matching term and course instead of rejecting it as a duplicate."
                    />
                    <Toggle
                      checked={reconcile}
                      onChange={setReconcile}
                      label="Reconcile students graded from grade counts"
                      description="Only use this when grade counts are authoritative. The original reported total is still shown in validation."
                    />
                  </>
                ) : (
                  <InlineNote tone="info">
                    {importType === "courses"
                      ? "Course imports create or update course records. Offerings are not created by this import type."
                      : "Professor imports create or update professor records. Offerings are not created by this import type."}
                  </InlineNote>
                )}
              </div>
              <div className="space-y-3">
                <Field label="Verification status" hint="Record how confident you are in this file.">
                  <SelectInput
                    value={verification}
                    onChange={(event) => setVerification(event.target.value)}
                  >
                    <option value="unverified">Unverified</option>
                    <option value="partial">Partially verified</option>
                    <option value="verified">Verified</option>
                  </SelectInput>
                </Field>
                <Field label="Default department" hint="Used when the file omits a department.">
                  <TextInput
                    value={department}
                    onChange={(event) => setDepartment(event.target.value)}
                    placeholder="Optional"
                  />
                </Field>
                <InlineNote tone="warning">
                  {mode === "demo"
                    ? "Preview and commit will write demo records only."
                    : "Preview is read-only. Commit writes to your real dataset and can be reverted from history."}
                </InlineNote>
              </div>
            </div>

            {error ? <JobError message={error} /> : null}

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-line/60 pt-3">
              <p className="text-[10.5px] text-muted">
                {Object.values(mapping).filter(Boolean).length} of {payload.columns.length} columns mapped
              </p>
              <Button
                variant="primary"
                loading={previewing}
                icon={<Filter size={14} />}
                onClick={runPreview}
              >
                Validate and preview
              </Button>
            </div>
          </Card>
        </>
      )}

      {result ? (
        <Card className="border-emerald-500/25 p-4">
          <SectionHeading
            title="Import committed"
            description="A reversible audit record was created. You can undo this from Import history."
            actions={<Badge tone="success">batch #{result.batch_id}</Badge>}
          />
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <MiniStat label="Imported" value={result.imported} tone="success" />
            <MiniStat label="Updated" value={result.updated} tone="info" />
            <MiniStat label="Skipped" value={result.skipped} tone="warning" />
            <MiniStat label="Failed" value={result.failed} tone="danger" />
          </div>
          {result.skipped_details.length ? (
            <div className="mt-3">
              <p className="text-[10.5px] font-medium uppercase tracking-wide text-muted">
                Skipped rows ({result.skipped_details.length})
              </p>
              <div className="mt-1 max-h-48 overflow-y-auto rounded-lg border border-line/60">
                {result.skipped_details.map((row) => (
                  <div key={row.row} className="border-b border-line/40 px-2.5 py-1.5 text-[10.5px] last:border-0">
                    <span className="num text-muted">Row {row.row}</span>{" "}
                    <span className="text-ink/85">{row.reason}</span>
                    {row.details?.length ? (
                      <span className="block text-[10px] text-muted">{row.details.join(" · ")}</span>
                    ) : null}
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </Card>
      ) : null}

      {payload && preview ? (
        <PreviewPanel
          preview={preview}
          committing={committing}
          mode={mode}
          onCommit={runCommit}
          onDiscard={() => setPreview(null)}
        />
      ) : null}

      {file ? (
        <p className="text-[10px] text-muted">
          Inspecting <span className="font-medium text-ink/80">{file.name}</span> · {formatBytes(file.size)}
        </p>
      ) : null}
    </div>
  );
}

function MiniStat({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: "success" | "info" | "warning" | "danger";
}) {
  const styles = {
    success: "text-emerald-300",
    info: "text-sky",
    warning: "text-amber-300",
    danger: "text-red-300",
  }[tone];
  return (
    <div className="rounded-lg border border-line/60 bg-midnight/30 px-2.5 py-2">
      <p className="text-[9px] uppercase tracking-wide text-muted">{label}</p>
      <p className={`num text-lg font-semibold ${styles}`}>{value}</p>
    </div>
  );
}

function PreviewPanel({
  preview,
  committing,
  mode,
  onCommit,
  onDiscard,
}: {
  preview: ImportPreview;
  committing: boolean;
  mode: "real" | "demo";
  onCommit: () => void;
  onDiscard: () => void;
}) {
  return (
    <Card className="p-4">
      <SectionHeading
        title="Validation preview"
        description={`${preview.filename} · ${preview.total_rows} rows analysed`}
        actions={
          <div className="flex gap-2">
            <Button size="sm" variant="ghost" onClick={onDiscard}>
              Discard preview
            </Button>
            <Button
              size="sm"
              variant="primary"
              loading={committing}
              disabled={!preview.can_commit}
              onClick={onCommit}
            >
              Commit to {mode === "demo" ? "demo" : "real"} data
            </Button>
          </div>
        }
      />

      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <MiniStat label="Valid rows" value={preview.summary.valid_rows} tone="success" />
        <MiniStat label="Error rows" value={preview.summary.error_rows} tone="danger" />
        <MiniStat label="Duplicates" value={preview.summary.duplicate_rows} tone="warning" />
        <MiniStat label="Total rows" value={preview.summary.total_rows} tone="info" />
      </div>

      {!preview.can_commit ? (
        <InlineNote tone="danger" className="mt-3">
          No row can be committed with the current mapping and options. Fix the errors below or adjust the
          mapping. Nothing has been written.
        </InlineNote>
      ) : preview.error_rows_count ? (
        <InlineNote tone="warning" className="mt-3">
          {preview.error_rows_count} row{preview.error_rows_count === 1 ? "" : "s"} will be skipped because
          they did not validate. All errors are listed below.
        </InlineNote>
      ) : (
        <InlineNote tone="success" className="mt-3">
          Every row passed validation. Duplicate rows are marked and handled according to your update
          option.
        </InlineNote>
      )}

      {preview.summary.new_courses.length || preview.summary.new_professors.length ? (
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <div className="rounded-lg border border-line/60 bg-midnight/25 p-2.5">
            <p className="text-[10px] font-medium uppercase tracking-wide text-muted">
              New courses detected ({preview.summary.new_courses.length})
            </p>
            <p className="mt-1 line-clamp-3 text-[10.5px] leading-5 text-ink/80">
              {preview.summary.new_courses.join(", ") || "None"}
            </p>
          </div>
          <div className="rounded-lg border border-line/60 bg-midnight/25 p-2.5">
            <p className="text-[10px] font-medium uppercase tracking-wide text-muted">
              New professors detected ({preview.summary.new_professors.length})
            </p>
            <p className="mt-1 line-clamp-3 text-[10.5px] leading-5 text-ink/80">
              {preview.summary.new_professors.join(", ") || "None"}
            </p>
          </div>
        </div>
      ) : null}

      {preview.error_rows.length ? (
        <div className="mt-4">
          <p className="flex items-center gap-1.5 text-[11px] font-semibold text-red-300">
            <XCircle size={13} /> Rows with errors
          </p>
          <div className="mt-1.5 max-h-64 overflow-y-auto rounded-lg border border-red-500/20">
            {preview.error_rows.map((row) => (
              <div key={row.row_number} className="border-b border-line/40 px-2.5 py-2 text-[10.5px] last:border-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="num text-muted">Row {row.row_number}</span>
                  <Badge tone="danger">{row.status}</Badge>
                  {row.duplicate ? <Badge tone="warning">duplicate</Badge> : null}
                </div>
                <ul className="mt-1 list-inside list-disc text-red-200/90">
                  {row.errors.map((message, index) => (
                    <li key={index}>{message}</li>
                  ))}
                </ul>
                {row.warnings.length ? (
                  <p className="mt-0.5 text-[10px] text-amber-200/80">{row.warnings.join(" · ")}</p>
                ) : null}
              </div>
            ))}
            {preview.error_rows_truncated ? (
              <p className="px-2.5 py-1.5 text-[10px] text-muted">
                Showing the first {preview.error_rows.length} of {preview.error_rows_count} error rows.
              </p>
            ) : null}
          </div>
        </div>
      ) : null}

      {preview.duplicate_rows.length ? (
        <div className="mt-4">
          <p className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-300">
            <AlertTriangle size={13} /> Duplicate rows
          </p>
          <div className="mt-1.5 max-h-48 overflow-y-auto rounded-lg border border-amber-500/20">
            {preview.duplicate_rows.map((row) => (
              <div key={row.row_number} className="border-b border-line/40 px-2.5 py-1.5 text-[10.5px] last:border-0">
                <span className="num text-muted">Row {row.row_number}</span>{" "}
                <span className="text-ink/80">
                  {row.warnings.length ? row.warnings.join(" · ") : "Matches an existing record."}
                </span>
                {row.errors.length ? <span className="block text-red-300">{row.errors.join(" · ")}</span> : null}
              </div>
            ))}
            {preview.duplicate_rows_count > preview.duplicate_rows.length ? (
              <p className="px-2.5 py-1.5 text-[10px] text-muted">
                Showing {preview.duplicate_rows.length} of {preview.duplicate_rows_count} duplicates.
              </p>
            ) : null}
          </div>
        </div>
      ) : null}

      <Disclaimer className="mt-3">
        Commit writes only valid rows. Invalid rows are skipped and listed above; they are never silently
        discarded. The import can be reverted from history if your data has not changed since.
      </Disclaimer>
    </Card>
  );
}

// ----------------------------- import history -----------------------------

function ImportHistory() {
  const { mode } = useMode();
  const { notify } = useToast();
  const { confirm } = useConfirm();
  const [page, setPage] = useState(1);
  const data = useApi<PageResult<ImportBatchItem>>(
    `/api/imports/history?${qs({ mode, page, page_size: 15 })}`,
  );

  useEffect(() => {
    setPage(1);
  }, [mode]);

  const revert = async (batch: ImportBatchItem) => {
    const approved = await confirm({
      title: `Revert import “${batch.filename}”?`,
      description:
        "Records created by this batch are removed and updated values are restored where possible. If related records have changed since, the revert is refused rather than partially applied.",
      confirmLabel: "Revert import",
      tone: "danger",
    });
    if (!approved) return;
    try {
      await api(`/api/imports/history/${batch.id}/revert`, { method: "POST" });
      notify({ type: "success", title: "Import reverted" });
      data.reload();
    } catch (caught) {
      notify({
        type: "error",
        title: "Could not revert the import",
        message: caught instanceof Error ? caught.message : undefined,
      });
    }
  };

  if (data.loading && !data.data) return <LoadingState cards={2} label="Loading import history…" />;
  if (data.error) return <ErrorState message={data.error} onRetry={data.reload} />;
  const items = data.data?.items ?? [];

  return (
    <Card className="p-4">
      <SectionHeading
        title={`${mode === "demo" ? "Demo" : "Real"} import history`}
        description="Every committed batch is recorded with its outcome. Revert removes its effects."
        actions={<Badge tone="neutral">{data.data?.total ?? 0} batches</Badge>}
      />

      {items.length === 0 ? (
        <EmptyState
          icon={<History size={18} />}
          title="No imports yet"
          description="Committing an import creates a history entry here, including skipped-row details and a revert action."
        />
      ) : (
        <>
          <div className="table-wrap mt-4">
            <table className="data-table">
              <thead>
                <tr>
                  <th>File</th>
                  <th>Type</th>
                  <th>Status</th>
                  <th>New</th>
                  <th>Updated</th>
                  <th>Skipped</th>
                  <th>Failed</th>
                  <th>Committed</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {items.map((batch) => (
                  <tr key={batch.id}>
                    <td className="max-w-[220px] truncate text-[11px] text-ink">{batch.filename}</td>
                    <td className="text-[10.5px] text-muted">{batch.import_type}</td>
                    <td>
                      <Badge
                        tone={
                          batch.status === "reverted"
                            ? "neutral"
                            : batch.status === "completed"
                              ? "success"
                              : "warning"
                        }
                      >
                        {batch.status}
                      </Badge>
                    </td>
                    <td className="num text-xs">{batch.rows_imported}</td>
                    <td className="num text-xs">{batch.rows_updated}</td>
                    <td className="num text-xs">{batch.rows_skipped}</td>
                    <td className="num text-xs">{batch.rows_failed}</td>
                    <td className="whitespace-nowrap text-[10px] text-muted">{formatDateTime(batch.created_at)}</td>
                    <td>
                      {batch.can_revert ? (
                        <Button size="sm" variant="ghost" icon={<RotateCcw size={12} />} onClick={() => revert(batch)}>
                          Revert
                        </Button>
                      ) : (
                        <span className="text-[10px] text-muted">
                          {batch.reverted_at ? `reverted ${formatDateTime(batch.reverted_at)}` : "—"}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-3">
            <Pagination
              page={data.data?.page ?? 1}
              pages={data.data?.pages ?? 1}
              total={data.data?.total ?? 0}
              pageSize={data.data?.page_size ?? 15}
              onChange={setPage}
              label="batches"
            />
          </div>
        </>
      )}

      <Disclaimer className="mt-3">
        Reverting is best-effort by design: it refuses to proceed when related records have changed, so it
        cannot silently corrupt later work.
      </Disclaimer>
    </Card>
  );
}

// ----------------------------- data audit -----------------------------

const SEVERITY_TONES = {
  error: "danger",
  warning: "warning",
  info: "info",
} as const;

function DataAudit() {
  const { mode } = useMode();
  const data = useApi<AuditReport>(`/api/data/audit?mode=${mode}`);

  if (data.loading && !data.data) return <LoadingState cards={3} label="Auditing recorded data…" />;
  if (data.error) return <ErrorState message={data.error} onRetry={data.reload} />;
  const report = data.data;
  if (!report) return null;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          label="Offerings checked"
          value={report.summary.offerings_checked}
          hint={`${mode} dataset`}
          icon={<Database size={16} />}
          tone="accent"
        />
        <StatCard
          label="Severe issues"
          value={report.summary.severe_issues}
          hint="Reconciliation or range errors"
          icon={<XCircle size={16} />}
          tone={report.summary.severe_issues ? "danger" : "success"}
        />
        <StatCard
          label="Warnings"
          value={report.summary.warnings}
          hint="Missing fields or informational notes"
          icon={<AlertTriangle size={16} />}
          tone={report.summary.warnings ? "warning" : "default"}
        />
        <StatCard
          label="Courses without offerings"
          value={report.summary.courses_without_offerings}
          hint="Visible in the active dataset"
          icon={<CircleHelp size={16} />}
        />
      </div>

      <Card className="p-4">
        <SectionHeading
          title="Checks performed"
          description="These are deterministic validations, not quality scores."
          actions={
            <Button size="sm" variant="ghost" icon={<RefreshCw size={13} />} onClick={data.reload}>
              Re-run audit
            </Button>
          }
        />
        <div className="mt-3 grid gap-1.5 sm:grid-cols-2">
          {report.checks.map((check) => (
            <p key={check} className="flex items-start gap-1.5 text-[10.5px] leading-5 text-muted">
              <CheckCircle2 size={12} className="mt-0.5 shrink-0 text-emerald-300/70" />
              {check}
            </p>
          ))}
        </div>
      </Card>

      <Card className="p-4">
        <SectionHeading
          title="Issues"
          description={`Generated ${formatDateTime(report.generated_at)} · ${report.issues.length} shown`}
        />
        {report.issues.length === 0 ? (
          <EmptyState
            compact
            icon={<ShieldCheck size={16} />}
            title="No issues detected"
            description="Every recorded offering passed the current checks. That does not prove the source data is correct."
          />
        ) : (
          <div className="mt-3 space-y-1.5">
            {report.issues.map((issue, index) => (
              <div
                key={`${issue.type}-${issue.offering_id ?? issue.course_id ?? index}-${index}`}
                className="flex flex-wrap items-start gap-2 rounded-lg border border-line/50 bg-midnight/20 px-2.5 py-2"
              >
                <Badge tone={SEVERITY_TONES[issue.severity]}>{issue.severity}</Badge>
                <div className="min-w-0 flex-1">
                  <p className="text-[11px] font-medium text-ink">{issue.record}</p>
                  <p className="text-[10.5px] leading-5 text-muted">{issue.message}</p>
                </div>
                <span className="text-[9.5px] uppercase tracking-wide text-muted/70">{issue.type}</span>
              </div>
            ))}
            {report.issues_truncated ? (
              <p className="text-[10px] text-muted">Only the first 300 issues are shown.</p>
            ) : null}
          </div>
        )}
        <Disclaimer className="mt-3">
          An audit checks internal consistency. It cannot verify that imported values match the original
          source document.
        </Disclaimer>
      </Card>
    </div>
  );
}

// ----------------------------- backups -----------------------------

function Backups() {
  const { notify } = useToast();
  const { confirm } = useConfirm();
  const data = useApi<BackupList>("/api/backups");
  const [busy, setBusy] = useState(false);
  const [restoringFile, setRestoringFile] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const create = async () => {
    setBusy(true);
    try {
      const response = await api<{ filename: string; size_bytes: number; created_at: string }>(
        "/api/backups",
        { method: "POST" },
      );
      notify({
        type: "success",
        title: "Backup created",
        message: `${response.filename} · ${formatBytes(response.size_bytes)}`,
      });
      data.reload();
    } catch (caught) {
      notify({
        type: "error",
        title: "Could not create a backup",
        message: caught instanceof Error ? caught.message : undefined,
      });
    } finally {
      setBusy(false);
    }
  };

  const download = async (backup: BackupItem) => {
    try {
      const response = await apiBlob(`/api/backups/${encodeURIComponent(backup.filename)}/download`);
      downloadBlob(response, backup.filename);
    } catch (caught) {
      notify({
        type: "error",
        title: "Could not download the backup",
        message: caught instanceof Error ? caught.message : undefined,
      });
    }
  };

  const restore = async (backup: BackupItem) => {
    const approved = await confirm({
      title: `Restore ${backup.filename}?`,
      description:
        "The current database is backed up automatically first, then replaced by this backup. The page will need a refresh to show restored data.",
      confirmLabel: "Restore backup",
      tone: "danger",
    });
    if (!approved) return;
    setBusy(true);
    try {
      await api(`/api/backups/${encodeURIComponent(backup.filename)}/restore`, { method: "POST" });
      notify({
        type: "success",
        title: "Backup restored",
        message: "A pre-restore backup was created automatically. Reload the page to see restored data.",
      });
      data.reload();
    } catch (caught) {
      notify({
        type: "error",
        title: "Could not restore the backup",
        message: caught instanceof Error ? caught.message : undefined,
      });
    } finally {
      setBusy(false);
    }
  };

  const remove = async (backup: BackupItem) => {
    const approved = await confirm({
      title: `Delete ${backup.filename}?`,
      description: "The backup file is removed from disk. This cannot be undone.",
      confirmLabel: "Delete backup",
      tone: "danger",
    });
    if (!approved) return;
    try {
      await api(`/api/backups/${encodeURIComponent(backup.filename)}`, { method: "DELETE" });
      notify({ type: "success", title: "Backup deleted" });
      data.reload();
    } catch (caught) {
      notify({
        type: "error",
        title: "Could not delete the backup",
        message: caught instanceof Error ? caught.message : undefined,
      });
    }
  };

  const uploadRestore = async (file: File) => {
    setRestoringFile(true);
    try {
      const form = new FormData();
      form.append("file", file);
      await api("/api/backups/restore-upload", { method: "POST", body: form });
      notify({
        type: "success",
        title: "Backup uploaded and restored",
        message: "Reload the page to see the restored data.",
      });
      data.reload();
    } catch (caught) {
      notify({
        type: "error",
        title: "Could not restore the uploaded backup",
        message: caught instanceof Error ? caught.message : undefined,
      });
    } finally {
      setRestoringFile(false);
    }
  };

  if (data.loading && !data.data) return <LoadingState cards={2} label="Loading backups…" />;
  if (data.error) return <ErrorState message={data.error} onRetry={data.reload} />;
  const items = data.data?.items ?? [];

  return (
    <div className="space-y-4">
      <Card className="p-4">
        <SectionHeading
          title="Database backups"
          description="Engine-native database backups stored on the server. Keep an extra copy outside this folder."
          actions={
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="ghost"
                icon={<Upload size={13} />}
                loading={restoringFile}
                onClick={() => fileInput.current?.click()}
              >
                Restore file
              </Button>
              <Button size="sm" variant="primary" loading={busy} icon={<Database size={13} />} onClick={create}>
                Create backup
              </Button>
            </div>
          }
        />
        <input
          ref={fileInput}
          type="file"
          accept=".db,.dump,.sqlite,.sqlite3,application/x-sqlite3"
          className="sr-only"
          onChange={(event) => {
            const chosen = event.target.files?.[0];
            if (chosen) void uploadRestore(chosen);
            event.target.value = "";
          }}
        />
        <div className="mt-3">
          <InlineNote tone="info">{data.data?.instructions}</InlineNote>
        </div>

        {items.length === 0 ? (
          <EmptyState
            icon={<ArchiveRestore size={18} />}
            title="No backups yet"
            description="Create your first backup before importing a large or uncertain file."
            action={
              <Button size="sm" variant="primary" loading={busy} onClick={create}>
                Create backup
              </Button>
            }
          />
        ) : (
          <div className="mt-3 space-y-1.5">
            {items.map((backup) => (
              <div
                key={backup.filename}
                className="flex flex-wrap items-center gap-3 rounded-lg border border-line/50 px-3 py-2"
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-electric/10 text-sky">
                  <Database size={14} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-mono text-[11px] text-ink">{backup.filename}</span>
                  <span className="text-[10px] text-muted">
                    {formatBytes(backup.size_bytes)} · {backup.kind} · {formatDateTime(backup.created_at)}
                  </span>
                </span>
                <Button size="sm" variant="ghost" icon={<Download size={12} />} onClick={() => download(backup)}>
                  Download
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  icon={<RotateCcw size={12} />}
                  disabled={busy}
                  onClick={() => restore(backup)}
                >
                  Restore
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-red-300 hover:text-red-200"
                  icon={<Trash2 size={12} />}
                  onClick={() => remove(backup)}
                >
                  Delete
                </Button>
              </div>
            ))}
          </div>
        )}
      </Card>

      <InlineNote tone="warning">
        Restoring replaces the live database. A pre-restore backup is created automatically, so a mistaken
        restore can be undone by restoring that new backup.
      </InlineNote>
    </div>
  );
}

// ----------------------------- sandbox & export -----------------------------

function SandboxAndExport() {
  const { mode, setMode } = useMode();
  const { settings, reload: reloadSettings } = useSettings();
  const { notify } = useToast();
  const { confirm } = useConfirm();
  const status = useApi<{ counts: SettingsPayload["demo"]["counts"]; is_demo_separated: boolean }>(
    "/api/data/demo/status",
  );
  const [busy, setBusy] = useState<string | null>(null);
  const [format, setFormat] = useState<"csv" | "xlsx">("xlsx");

  const counts = status.data?.counts ?? settings?.demo.counts;
  const demoEmpty = !counts || (counts.courses === 0 && counts.professors === 0 && counts.offerings === 0);

  const loadDemo = async (reset: boolean) => {
    const approved = await confirm({
      title: reset ? "Reload the demo sandbox?" : "Load demo sandbox?",
      description: reset
        ? "All existing demo records are removed and replaced with a fresh illustrative sample. Real records are never touched."
        : "Illustrative demo courses, professors and offerings are added to a separate dataset. Real records are never touched.",
      confirmLabel: reset ? "Reset demo data" : "Load demo data",
      tone: "primary",
    });
    if (!approved) return;
    setBusy(reset ? "reset" : "load");
    try {
      await api(`/api/data/demo/load?reset=${reset}`, { method: "POST" });
      notify({ type: "success", title: reset ? "Demo sandbox reset" : "Demo sandbox loaded" });
      status.reload();
      reloadSettings();
      setMode("demo");
    } catch (caught) {
      notify({
        type: "error",
        title: "Could not load demo data",
        message: caught instanceof Error ? caught.message : undefined,
      });
    } finally {
      setBusy(null);
    }
  };

  const removeDemo = async () => {
    const approved = await confirm({
      title: "Remove all demo data?",
      description: "Every demo course, professor, offering and demo import is deleted. Real records remain.",
      confirmLabel: "Remove demo data",
      tone: "danger",
    });
    if (!approved) return;
    setBusy("remove");
    try {
      await api("/api/data/demo", { method: "DELETE" });
      notify({ type: "success", title: "Demo data removed" });
      status.reload();
      reloadSettings();
      if (mode === "demo") setMode("real");
    } catch (caught) {
      notify({
        type: "error",
        title: "Could not remove demo data",
        message: caught instanceof Error ? caught.message : undefined,
      });
    } finally {
      setBusy(null);
    }
  };

  const exportData = async (kind: "offerings" | "courses" | "professors") => {
    setBusy(`export-${kind}`);
    try {
      const response = await apiBlob(
        `/api/data/export/${kind}?${qs({ fmt: format, mode })}`,
      );
      downloadBlob(response, `campiq_${kind}_${mode}.${format}`);
      notify({ type: "success", title: "Export ready", message: `${kind} · ${format.toUpperCase()}` });
    } catch (caught) {
      notify({
        type: "error",
        title: "Could not export data",
        message: caught instanceof Error ? caught.message : undefined,
      });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-4">
      <Card className="p-4">
        <SectionHeading
          title="Demo sandbox"
          description="Illustrative records for exploring the interface. Demo data is stored separately and excluded from real views."
          actions={
            <Badge tone={mode === "demo" ? "warning" : "accent"} dot>
              viewing {mode}
            </Badge>
          }
        />
        <div className="mt-3 grid grid-cols-3 gap-2">
          <MiniStat label="Courses" value={counts?.courses ?? 0} tone="info" />
          <MiniStat label="Professors" value={counts?.professors ?? 0} tone="info" />
          <MiniStat label="Offerings" value={counts?.offerings ?? 0} tone="info" />
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button
            variant="secondary"
            icon={<Sparkles size={14} />}
            loading={busy === "load"}
            disabled={Boolean(busy)}
            onClick={() => loadDemo(false)}
          >
            Load demo data
          </Button>
          <Button
            variant="secondary"
            icon={<RefreshCw size={14} />}
            loading={busy === "reset"}
            disabled={Boolean(busy)}
            onClick={() => loadDemo(true)}
          >
            Reset demo data
          </Button>
          <Button
            variant="danger"
            icon={<Trash2 size={14} />}
            loading={busy === "remove"}
            disabled={Boolean(busy) || demoEmpty}
            onClick={removeDemo}
          >
            Remove demo data
          </Button>
        </div>
        <InlineNote tone="warning" className="mt-3">
          Demo numbers are fabricated for interface testing and must never be cited as real course or
          professor statistics. {status.data?.is_demo_separated ? "Datasets are separated by a stored flag." : ""}
        </InlineNote>
      </Card>

      <Card className="p-4">
        <SectionHeading
          title="Export"
          description="Export the active dataset. Missing values are left blank, never estimated."
          actions={
            <SelectInput
              value={format}
              onChange={(event) => setFormat(event.target.value as "csv" | "xlsx")}
              className="w-[110px]"
              aria-label="Export format"
            >
              <option value="xlsx">XLSX</option>
              <option value="csv">CSV</option>
            </SelectInput>
          }
        />
        <div className="mt-3 grid gap-2 sm:grid-cols-3">
          {(
            [
              { kind: "offerings", label: "Offerings", detail: "Term, AGP, grade counts and provenance" },
              { kind: "courses", label: "Courses", detail: "Aggregated course metrics" },
              { kind: "professors", label: "Professors", detail: "Teaching record summaries" },
            ] as const
          ).map((item) => (
            <div key={item.kind} className="rounded-xl border border-line/60 bg-midnight/25 p-3">
              <p className="flex items-center gap-1.5 text-xs font-medium text-ink">
                <Table2 size={13} className="text-sky" /> {item.label}
              </p>
              <p className="mt-1 text-[10.5px] leading-5 text-muted">{item.detail}</p>
              <Button
                size="sm"
                variant="secondary"
                className="mt-2"
                icon={<Download size={12} />}
                loading={busy === `export-${item.kind}`}
                onClick={() => exportData(item.kind)}
              >
                Export {mode}
              </Button>
            </div>
          ))}
        </div>
      </Card>

      <Card className="p-4">
        <SectionHeading title="Privacy and storage" description="Where your data lives." />
        <div className="mt-2">
          <DefinitionRow label="Database" value="Configured server database (SQLite or PostgreSQL)" />
          <DefinitionRow label="Backups" value="data/backups/" />
          <DefinitionRow label="Uploads" value="Temporary, parsed locally and cleaned up" />
          <DefinitionRow label="External services" value="None used for your records" />
          <DefinitionRow
            label="Demo dataset"
            value={`${formatInteger(counts?.courses ?? 0)} courses · ${formatInteger(counts?.professors ?? 0)} professors`}
          />
        </div>
        <Disclaimer className="mt-3">
          Public pages are read-only. Only the configured owner account can change records. Configure
          off-server backups before production use.
        </Disclaimer>
      </Card>
    </div>
  );
}

function JobError({ message }: { message: string }) {
  return (
    <p className="mt-3 flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs leading-5 text-red-300">
      <AlertTriangle size={14} className="mt-0.5 shrink-0" />
      <span>{message}</span>
    </p>
  );
}

// Kept as a named export for potential reuse in future data views.
export function DataInfoNote({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-start gap-1.5 text-[10.5px] leading-5 text-muted">
      <Info size={12} className="mt-0.5 shrink-0" />
      {children}
    </p>
  );
}
