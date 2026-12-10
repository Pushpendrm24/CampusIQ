import { useState, type FormEvent } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { LockKeyhole } from "lucide-react";
import { useAuth } from "../lib/auth";
import { Button, Card, Field, PageHeader, TextInput } from "../components/ui";

export function AdminLogin() {
  const { authenticated, loading, login } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  if (!loading && authenticated) return <Navigate to="/admin" replace />;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await login(username, password);
      const next = (location.state as { from?: string } | null)?.from;
      navigate(next?.startsWith("/") && !next.startsWith("//") ? next : "/admin", { replace: true });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not sign in.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-lg flex-col justify-center px-4 py-12">
      <PageHeader
        eyebrow="CampusIQ owner access"
        title="Admin login"
        description="Sign in to manage academic records and private workspace data."
      />
      <Card className="mt-5 p-5">
        <form className="space-y-4" onSubmit={submit}>
          <Field label="Username" required>
            <TextInput
              autoComplete="username"
              autoFocus
              value={username}
              onChange={(event) => setUsername(event.target.value)}
            />
          </Field>
          <Field label="Password" required>
            <TextInput
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </Field>
          {error ? <p role="alert" className="text-sm text-red-300">{error}</p> : null}
          <Button
            type="submit"
            variant="primary"
            loading={busy}
            icon={<LockKeyhole size={14} />}
            className="w-full justify-center"
          >
            Sign in
          </Button>
          <p className="text-center text-xs text-muted">
            Admin credentials are configured on the server. Public accounts and registration are disabled.
          </p>
        </form>
      </Card>
    </main>
  );
}
