import { useEffect, useState, type FormEvent } from "react";
import { api } from "../lib/api";
import { useApi } from "../lib/hooks";
import { useNavigate } from "react-router-dom";
import { Button, Card, Field, PageHeader, SelectInput, TextInput } from "../components/ui";
import { useToast } from "../lib/contexts";

interface AccountData {
  name: string;
  email: string;
  theme: "light" | "dark" | "system";
  profile: { department: string; program: string; roll_number: string };
}

export function AccountSettings() {
  const navigate = useNavigate();
  const { data, loading, reload } = useApi<AccountData>("/api/me");
  const { notify } = useToast();
  const [name, setName] = useState("");
  const [department, setDepartment] = useState("");
  const [program, setProgram] = useState("");
  const [rollNumber, setRollNumber] = useState("");
  const [theme, setTheme] = useState<AccountData["theme"]>("system");
  const [note, setNote] = useState("");
  const [scheduleTitle, setScheduleTitle] = useState("");
  const [scheduleDate, setScheduleDate] = useState(new Date().toISOString().slice(0, 10));
  const [scheduleStart, setScheduleStart] = useState("09:00");
  const [scheduleEnd, setScheduleEnd] = useState("10:00");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!data) return;
    setName(data.name);
    setDepartment(data.profile.department);
    setProgram(data.profile.program);
    setRollNumber(data.profile.roll_number);
    setTheme(data.theme);
  }, [data]);

  if (loading && !data) return <p className="py-12 text-center text-sm text-muted">Loading your settings…</p>;
  if (!data) return <p className="text-sm text-muted">Could not load account settings.</p>;

  const saveProfile = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      await api("/api/me/profile", { method: "PUT", body: JSON.stringify({ name, department, program, roll_number: rollNumber }) });
      notify({ type: "success", title: "Profile updated" });
      reload();
    } catch (error) {
      notify({ type: "error", title: "Could not update profile", message: error instanceof Error ? error.message : undefined });
    } finally { setBusy(false); }
  };

  const saveTheme = async (value: AccountData["theme"]) => {
    setTheme(value);
    await api("/api/me/preferences", { method: "PUT", body: JSON.stringify({ theme: value }) });
    const actual = value === "system" ? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light") : value;
    document.documentElement.dataset.theme = actual;
    document.documentElement.style.colorScheme = actual;
  };

  const createNote = async (event: FormEvent) => {
    event.preventDefault();
    if (!note.trim()) return;
    await api("/api/me/notes", { method: "POST", body: JSON.stringify({ title: note.trim().slice(0, 80), content: note.trim() }) });
    setNote("");
    notify({ type: "success", title: "Personal note saved" });
    reload();
  };

  const createSchedule = async (event: FormEvent) => {
    event.preventDefault();
    if (!scheduleTitle.trim()) return;
    await api("/api/me/schedule", {
      method: "POST",
      body: JSON.stringify({ title: scheduleTitle.trim(), schedule_date: scheduleDate, start_time: scheduleStart, end_time: scheduleEnd }),
    });
    setScheduleTitle("");
    notify({ type: "success", title: "Study block added" });
    reload();
  };

  return (
    <div className="space-y-5">
      <PageHeader eyebrow="Account" title="Your profile & preferences" description={data.email} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="p-5">
          <h2 className="mb-4 font-semibold text-ink">Profile details</h2>
          <form onSubmit={saveProfile} className="space-y-3">
            <Field label="Name"><TextInput required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} /></Field>
            <Field label="Department"><TextInput maxLength={120} value={department} onChange={(e) => setDepartment(e.target.value)} /></Field>
            <Field label="Program"><TextInput maxLength={120} value={program} onChange={(e) => setProgram(e.target.value)} /></Field>
            <Field label="Roll number"><TextInput maxLength={40} value={rollNumber} onChange={(e) => setRollNumber(e.target.value)} /></Field>
            <Button type="submit" variant="primary" loading={busy}>Save profile</Button>
          </form>
        </Card>
        <div className="space-y-4">
          <Card className="p-5">
            <h2 className="mb-3 font-semibold text-ink">Appearance</h2>
            <Field label="Theme">
              <SelectInput value={theme} onChange={(e) => void saveTheme(e.target.value as AccountData["theme"])}>
                <option value="system">System appearance</option><option value="light">Premium light</option><option value="dark">Graphite dark</option>
              </SelectInput>
            </Field>
          </Card>
          <Card className="p-5">
            <h2 className="mb-3 font-semibold text-ink">Quick personal note</h2>
            <form onSubmit={createNote} className="space-y-3">
              <Field label="Note"><TextInput maxLength={20000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="A reminder or study thought…" /></Field>
              <Button type="submit" variant="secondary" disabled={!note.trim()}>Save private note</Button>
            </form>
          </Card>
          <Card className="p-5">
            <h2 className="mb-3 font-semibold text-ink">Study schedule</h2>
            <form onSubmit={createSchedule} className="space-y-3">
              <Field label="Study block"><TextInput required maxLength={255} value={scheduleTitle} onChange={(e) => setScheduleTitle(e.target.value)} placeholder="e.g. Review course notes" /></Field>
              <div className="grid grid-cols-3 gap-2">
                <Field label="Date"><TextInput type="date" required value={scheduleDate} onChange={(e) => setScheduleDate(e.target.value)} /></Field>
                <Field label="Start"><TextInput type="time" required value={scheduleStart} onChange={(e) => setScheduleStart(e.target.value)} /></Field>
                <Field label="End"><TextInput type="time" required value={scheduleEnd} onChange={(e) => setScheduleEnd(e.target.value)} /></Field>
              </div>
              <Button type="submit" variant="secondary" disabled={!scheduleTitle.trim()}>Add to schedule</Button>
            </form>
          </Card>
          <Card className="p-5">
            <h2 className="font-semibold text-ink">Security</h2>
            <p className="mt-1 text-sm text-muted">End every active CampusIQ session for this account.</p>
            <Button className="mt-3" variant="secondary" onClick={async () => {
              try {
                await api("/api/account/logout-all", { method: "POST" });
                navigate("/account", { replace: true });
              } catch (error) {
                notify({ type: "error", title: "Could not sign out other sessions", message: error instanceof Error ? error.message : undefined });
              }
            }}>Sign out all sessions</Button>
          </Card>
        </div>
      </div>
    </div>
  );
}
