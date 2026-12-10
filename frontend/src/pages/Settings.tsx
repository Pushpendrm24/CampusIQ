import { useEffect, useMemo, useState } from "react";
import {
  BookOpenCheck,
  CheckCircle2,
  Database,
  Info,
  LayoutPanelLeft,
  Lock,
  Moon,
  Palette,
  RotateCcw,
  Save,
  ShieldCheck,
  Sparkles,
  User,
} from "lucide-react";
import { api } from "../lib/api";
import { useApi } from "../lib/hooks";
import { useSettings, useToast } from "../lib/contexts";
import type { GradeScaleItem, SettingsPayload } from "../lib/types";
import { cx, formatDateTime } from "../lib/utils";
import {
  Badge,
  Button,
  Card,
  DefinitionRow,
  Disclaimer,
  Field,
  IconButton,
  InlineNote,
  LoadingState,
  PageHeader,
  SectionHeading,
  SelectInput,
  TextInput,
  Toggle,
} from "../components/ui";

const GROUPS: { value: GradeScaleItem["group"]; label: string }[] = [
  { value: "top", label: "Top (A*/A)" },
  { value: "b_range", label: "B range (B+/B)" },
  { value: "low", label: "C/D range" },
  { value: "fail", label: "Fail" },
];

interface ClassificationRules {
  version: string;
  thresholds: Record<string, number>;
  ordered_rules: { code: string; label: string; rule: string }[];
  note: string;
}

export function Settings() {
  const { settings, loading, error, reload } = useSettings();

  if (loading && !settings) return <LoadingState cards={3} label="Loading settings…" />;
  if (error && !settings) {
    return (
      <div className="space-y-4">
        <PageHeader eyebrow="Settings" title="Preferences" />
        <InlineNote tone="danger">{error}</InlineNote>
        <Button variant="secondary" onClick={reload}>
          Try again
        </Button>
      </div>
    );
  }
  if (!settings) return null;

  return (
    <div className="space-y-5 animate-fade-in">
      <PageHeader
        eyebrow="Settings"
        title="Preferences & data policy"
        description="Owner-only profile, appearance, grade-point mapping and classification settings."
      />

      <div className="grid gap-4 xl:grid-cols-[1.1fr_1fr]">
        <div className="space-y-4">
          <ProfileCard settings={settings} onSaved={reload} />
          <AppearanceCard settings={settings} />
        </div>
        <div className="space-y-4">
          <GradeScaleCard settings={settings} onSaved={reload} />
          <AboutCard settings={settings} />
        </div>
      </div>
    </div>
  );
}

function ProfileCard({ settings, onSaved }: { settings: SettingsPayload; onSaved: () => void }) {
  const { notify } = useToast();
  const [name, setName] = useState(settings.profile.name);
  const [roll, setRoll] = useState(settings.profile.roll_number);
  const [department, setDepartment] = useState(settings.profile.department);
  const [program, setProgram] = useState(settings.profile.program);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setName(settings.profile.name);
    setRoll(settings.profile.roll_number);
    setDepartment(settings.profile.department);
    setProgram(settings.profile.program);
  }, [settings.profile]);

  const submit = async () => {
    setSaving(true);
    setError(null);
    try {
      await api("/api/settings/profile", {
        method: "PUT",
        body: JSON.stringify({
          name: name.trim(),
          roll_number: roll.trim(),
          department: department.trim(),
          program: program.trim() || "IIT Kanpur",
        }),
      });
      notify({ type: "success", title: "Profile saved" });
      onSaved();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save the profile.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="p-4">
      <SectionHeading
        title="Profile"
        description="Shown only in this app. This is not an institute login and is not verified by IITK."
        actions={<User size={16} className="text-sky" />}
      />
      <div className="mt-3 space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name">
            <TextInput value={name} onChange={(event) => setName(event.target.value)} placeholder="Your name" />
          </Field>
          <Field label="Roll number">
            <TextInput
              value={roll}
              onChange={(event) => setRoll(event.target.value)}
              placeholder="e.g. 230123"
            />
          </Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Department">
            <TextInput
              value={department}
              onChange={(event) => setDepartment(event.target.value)}
              placeholder="e.g. Computer Science"
            />
          </Field>
          <Field label="Program">
            <TextInput value={program} onChange={(event) => setProgram(event.target.value)} />
          </Field>
        </div>
        {error ? (
          <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
            {error}
          </p>
        ) : null}
        <div className="flex justify-end">
          <Button variant="primary" loading={saving} icon={<Save size={14} />} onClick={submit}>
            Save profile
          </Button>
        </div>
      </div>
    </Card>
  );
}

function AppearanceCard({ settings }: { settings: SettingsPayload }) {
  const { updateAppearance } = useSettings();
  const { notify } = useToast();
  const [busy, setBusy] = useState(false);

  const change = async (partial: Partial<SettingsPayload["appearance"]>) => {
    setBusy(true);
    try {
      await updateAppearance(partial);
    } catch (caught) {
      notify({
        type: "error",
        title: "Could not save appearance",
        message: caught instanceof Error ? caught.message : undefined,
      });
    } finally {
      setBusy(false);
    }
  };

  const appearance = settings.appearance;

  return (
    <Card className="p-4">
      <SectionHeading
        title="Appearance"
        description="Theme and layout preferences. The light theme is a convenience; the default is the dark design."
        actions={<Palette size={16} className="text-sky" />}
      />
      <div className="mt-3 space-y-3">
        <Field label="Theme">
          <div className="grid grid-cols-3 gap-2">
            {(["dark", "light", "system"] as const).map((theme) => (
              <button
                key={theme}
                disabled={busy}
                onClick={() => void change({ theme })}
                className={cx(
                  "flex flex-col items-center gap-1.5 rounded-xl border px-2 py-2.5 text-[11px] capitalize transition-colors",
                  appearance.theme === theme
                    ? "border-electric/50 bg-electric/10 text-ink"
                    : "border-line text-muted hover:border-sky/30 hover:text-ink",
                )}
              >
                {theme === "dark" ? <Moon size={15} /> : theme === "light" ? <Sparkles size={15} /> : <LayoutPanelLeft size={15} />}
                {theme}
              </button>
            ))}
          </div>
        </Field>

        <Field label="Sidebar">
          <div className="grid grid-cols-2 gap-2">
            {(["expanded", "collapsed"] as const).map((mode) => (
              <button
                key={mode}
                disabled={busy}
                onClick={() => void change({ sidebar_mode: mode })}
                className={cx(
                  "rounded-xl border px-3 py-2 text-[11px] capitalize transition-colors",
                  appearance.sidebar_mode === mode
                    ? "border-electric/50 bg-electric/10 text-ink"
                    : "border-line text-muted hover:border-sky/30 hover:text-ink",
                )}
              >
                {mode}
              </button>
            ))}
          </div>
        </Field>

        <Toggle
          checked={appearance.reduce_motion}
          onChange={(value) => void change({ reduce_motion: value })}
          label="Reduce motion"
          description="Disable entrance animations and transitions for a calmer interface."
        />
      </div>
    </Card>
  );
}

function GradeScaleCard({ settings, onSaved }: { settings: SettingsPayload; onSaved: () => void }) {
  const { notify } = useToast();
  const start = settings.grade_scale.length ? settings.grade_scale : settings.default_grade_scale;
  const [scale, setScale] = useState<GradeScaleItem[]>(start);
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setScale(settings.grade_scale.length ? settings.grade_scale : settings.default_grade_scale);
  }, [settings.grade_scale, settings.default_grade_scale]);

  const dirty = useMemo(
    () => JSON.stringify(scale) !== JSON.stringify(settings.grade_scale),
    [scale, settings.grade_scale],
  );

  const update = (index: number, patch: Partial<GradeScaleItem>) => {
    setScale((current) => current.map((item, i) => (i === index ? { ...item, ...patch } : item)));
    setError(null);
  };

  const addRow = () => {
    setScale((current) => [...current, { label: "", points: 0, group: "low" }]);
  };

  const removeRow = (index: number) => {
    setScale((current) => current.filter((_, i) => i !== index));
    setError(null);
  };

  const submit = async () => {
    setSaving(true);
    setError(null);
    try {
      await api("/api/settings/grade-scale", {
        method: "PUT",
        body: JSON.stringify({ grade_scale: scale }),
      });
      notify({
        type: "success",
        title: "Grade scale saved",
        message: "New calculations use this mapping. Existing recorded AGP values are unchanged.",
      });
      onSaved();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save the grade scale.");
    } finally {
      setSaving(false);
    }
  };

  const reset = async () => {
    setResetting(true);
    setError(null);
    try {
      const response = await api<{ grade_scale: GradeScaleItem[]; note: string }>(
        "/api/settings/grade-scale/reset",
        { method: "POST" },
      );
      setScale(response.grade_scale);
      notify({ type: "success", title: "Grade scale reset", message: response.note });
      onSaved();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not reset the grade scale.");
    } finally {
      setResetting(false);
    }
  };

  return (
    <Card className="p-4">
      <SectionHeading
        title="Grade-point mapping"
        description="Used for SPI/CPI and computed AGP. It is an editable template, not a verified IITK conversion."
        actions={<BookOpenCheck size={16} className="text-sky" />}
      />

      <div className="table-wrap mt-3">
        <table className="data-table">
          <thead>
            <tr>
              <th>Label</th>
              <th>Points</th>
              <th>Group</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {scale.map((item, index) => (
              <tr key={index}>
                <td>
                  <TextInput
                    value={item.label}
                    onChange={(event) => update(index, { label: event.target.value })}
                    className="h-8 w-[90px] py-0 text-xs"
                    aria-label={`Grade ${index + 1} label`}
                  />
                </td>
                <td>
                  <TextInput
                    type="number"
                    min={0}
                    max={10}
                    step="0.5"
                    value={String(item.points)}
                    onChange={(event) => update(index, { points: Number(event.target.value) })}
                    className="h-8 w-[80px] py-0 text-xs"
                    aria-label={`Grade ${index + 1} points`}
                  />
                </td>
                <td>
                  <SelectInput
                    value={item.group}
                    onChange={(event) =>
                      update(index, { group: event.target.value as GradeScaleItem["group"] })
                    }
                    className="h-8 w-[140px] py-0 text-xs"
                    aria-label={`Grade ${index + 1} group`}
                  >
                    {GROUPS.map((group) => (
                      <option key={group.value} value={group.value}>
                        {group.label}
                      </option>
                    ))}
                  </SelectInput>
                </td>
                <td>
                  <IconButton label="Remove grade" onClick={() => removeRow(index)}>
                    <RotateCcw size={12} />
                  </IconButton>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {error ? (
        <p className="mt-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
          {error}
        </p>
      ) : null}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button size="sm" variant="ghost" onClick={addRow}>
          Add grade row
        </Button>
        <div className="ml-auto flex flex-wrap gap-2">
          <Button size="sm" variant="ghost" loading={resetting} onClick={reset}>
            Reset template
          </Button>
          <Button
            size="sm"
            variant="primary"
            loading={saving}
            disabled={!dirty}
            icon={<Save size={13} />}
            onClick={submit}
          >
            Save mapping
          </Button>
        </div>
      </div>

      <Disclaimer className="mt-3">{settings.grade_scale_disclaimer}</Disclaimer>
    </Card>
  );
}

function AboutCard({ settings }: { settings: SettingsPayload }) {
  const rules = useApi<ClassificationRules>("/api/settings/classification-rules");

  return (
    <div className="space-y-4">
      <Card className="p-4">
        <SectionHeading
          title="Classification rules"
          description="Ordered, deterministic descriptions of grade distributions. The first matching rule wins."
          actions={<Info size={16} className="text-sky" />}
        />
        {rules.loading && !rules.data ? (
          <p className="mt-3 text-xs text-muted">Loading rules…</p>
        ) : rules.error ? (
          <InlineNote tone="danger" className="mt-3">
            {rules.error}
          </InlineNote>
        ) : (
          <div className="mt-3 space-y-2">
            {rules.data?.ordered_rules.map((rule, index) => (
              <div
                key={rule.code}
                className="flex gap-2.5 rounded-lg border border-line/60 bg-midnight/25 px-2.5 py-2"
              >
                <span className="num flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-electric/15 text-[10px] font-semibold text-sky">
                  {index + 1}
                </span>
                <div>
                  <p className="text-[11px] font-medium text-ink">{rule.label}</p>
                  <p className="text-[10.5px] leading-5 text-muted">{rule.rule}</p>
                </div>
              </div>
            ))}
            <p className="text-[10px] leading-5 text-muted">{rules.data?.note}</p>
          </div>
        )}
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
          {Object.entries(settings.classification_thresholds).map(([key, value]) => (
            <div key={key} className="rounded-lg border border-line/60 bg-midnight/25 px-2 py-1.5">
              <p className="text-[9px] uppercase tracking-wide text-muted">{key.replace(/_/g, " ")}</p>
              <p className="num text-xs font-medium text-ink">{value}</p>
            </div>
          ))}
        </div>
      </Card>

      <Card className="p-4">
        <SectionHeading
          title="Application & privacy"
          description="Restricted to the configured CampusIQ owner."
          actions={<Lock size={16} className="text-sky" />}
        />
        <div className="mt-2">
          <DefinitionRow label="Application" value={`${settings.app.name} v${settings.app.version}`} />
          <DefinitionRow label="Host" value={settings.app.host} />
          <DefinitionRow
            label="Database"
            value={`${settings.demo.counts.courses} demo courses · ${settings.demo.counts.professors} demo professors`}
          />
          <DefinitionRow
            label="Last backup"
            value={settings.last_backup_at ? formatDateTime(settings.last_backup_at) : "No backup yet"}
          />
          <DefinitionRow label="Default data mode" value={settings.default_data_mode} />
          <DefinitionRow label="Rules version" value={settings.classification_rules_version} />
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <Badge tone="success">
            <ShieldCheck size={11} /> No telemetry
          </Badge>
          <Badge tone="success">
            <Database size={11} /> Local SQLite
          </Badge>
          <Badge tone="neutral">
            <CheckCircle2 size={11} /> No cloud sync
          </Badge>
        </div>
        <p className="mt-3 text-[10.5px] leading-5 text-muted">{settings.app.privacy}</p>
        <Disclaimer className="mt-3">
          CampusIQ helps organise data you provide. It does not predict grades, evaluate teachers or
          replace official institute records. Verify anything important against the original source.
        </Disclaimer>
      </Card>
    </div>
  );
}
