import { useEffect, useState, type FormEvent } from "react";
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { api, ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { Button, Card, Field, PageHeader, TextInput } from "../components/ui";

export function AccountAccess() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { account, accountLogin } = useAuth();
  const [mode, setMode] = useState<"login" | "register" | "forgot" | "reset">(
    location.pathname.endsWith("/verify") ? "login" : params.has("token") ? "reset" : "login",
  );
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [canResendVerification, setCanResendVerification] = useState(false);

  useEffect(() => {
    const token = params.get("token");
    const googleResult = params.get("google");
    if (location.pathname.endsWith("/verify") && token) {
      api<{ message: string }>("/api/account/verify", {
        method: "POST",
        body: JSON.stringify({ token }),
      }).then((result) => setMessage(result.message)).catch((caught) => setError(caught.message));
    }
    if (googleResult === "error") {
      setError("Google sign-in could not be completed. Please try again.");
    } else if (googleResult === "unavailable") {
      setError("Google sign-in is not configured on this server.");
    }
  }, [params, location.pathname]);

  if (account && mode === "login") {
    return <Navigate to="/home" replace />;
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError("");
    setMessage("");
    setCanResendVerification(false);
    setBusy(true);
    try {
      if (mode === "login") {
        await accountLogin(email, password);
        navigate("/home", { replace: true });
      } else if (mode === "register") {
        const result = await api<{ message: string }>("/api/account/register", {
          method: "POST",
          body: JSON.stringify({ email, password, name }),
        });
        setMessage(result.message);
      } else if (mode === "forgot") {
        const result = await api<{ message: string }>("/api/account/password-reset/request", {
          method: "POST",
          body: JSON.stringify({ email }),
        });
        setMessage(result.message);
      } else {
        const result = await api<{ message: string }>("/api/account/password-reset/confirm", {
          method: "POST",
          body: JSON.stringify({ token: params.get("token"), password }),
        });
        setMessage(result.message);
        setMode("login");
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to complete the request.");
      setCanResendVerification(
        mode === "login" &&
          caught instanceof ApiError &&
          caught.status === 403 &&
          caught.message === "Please verify your email before signing in.",
      );
    } finally {
      setBusy(false);
    }
  };

  const resendVerification = async () => {
    setError("");
    setMessage("");
    setBusy(true);
    try {
      const result = await api<{ message: string }>("/api/accounts/resend-verification", {
        method: "POST",
        body: JSON.stringify({ email }),
      });
      setMessage(result.message);
      setCanResendVerification(false);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to complete the request.");
    } finally {
      setBusy(false);
    }
  };

  const heading = mode === "register" ? "Create your account" : mode === "forgot" ? "Reset password" : mode === "reset" ? "Choose a new password" : "Welcome back";
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-lg flex-col justify-center px-4 py-12">
      <Link to="/" className="mb-7 text-sm font-semibold text-ink">CampusIQ</Link>
      <PageHeader eyebrow="Your academic workspace" title={heading} description="A private space for your courses, notes and study plans." />
      <Card className="mt-5 p-5">
        <form className="space-y-4" onSubmit={submit}>
          {mode === "register" ? <Field label="Name" required><TextInput autoComplete="name" required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} /></Field> : null}
          {mode !== "reset" ? <Field label="Email" required><TextInput type="email" autoComplete="email" required value={email} onChange={(e) => { setEmail(e.target.value); setCanResendVerification(false); }} /></Field> : null}
          {mode !== "forgot" ? <Field label={mode === "reset" ? "New password" : "Password"} required><TextInput type="password" autoComplete={mode === "login" ? "current-password" : "new-password"} minLength={12} required value={password} onChange={(e) => setPassword(e.target.value)} /></Field> : null}
          <p className="text-xs text-muted">Use at least 12 characters for a strong password.</p>
          {error ? <p role="alert" className="text-sm text-red-600">{error}</p> : null}
          {message ? <p role="status" className="text-sm text-emerald-700">{message}</p> : null}
          <Button type="submit" variant="primary" loading={busy} className="w-full justify-center">
            {mode === "login" ? "Sign in" : mode === "register" ? "Create account" : mode === "forgot" ? "Send reset link" : "Update password"}
          </Button>
        </form>
        <div className="mt-4 flex flex-wrap justify-center gap-x-4 gap-y-2 text-xs">
          {mode === "login" ? <>
            <button className="text-sky hover:underline" onClick={() => setMode("register")}>Create account</button>
            <button className="text-muted hover:underline" onClick={() => setMode("forgot")}>Forgot password?</button>
            <Link className="text-muted hover:underline" to="/login">Admin login</Link>
            {canResendVerification ? (
              <button type="button" disabled={busy} className="text-sky hover:underline disabled:opacity-50" onClick={resendVerification}>
                Resend verification email
              </button>
            ) : null}
          </> : <button className="text-sky hover:underline" onClick={() => setMode("login")}>Back to sign in</button>}
        </div>
        {mode === "login" || mode === "register" ? (
          <a
            className="mt-5 flex w-full justify-center rounded-lg border border-line px-4 py-3 text-sm font-semibold text-ink hover:bg-surface"
            href="/api/account/google/start"
          >
            Continue with Google
          </a>
        ) : null}
      </Card>
    </main>
  );
}
