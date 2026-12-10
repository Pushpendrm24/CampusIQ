import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  api,
  setAccountCsrfToken,
  setAdminAuthenticationState,
  setAdminCsrfToken,
  setWorkspaceAccount,
} from "./api";

interface SessionResponse {
  authenticated: boolean;
  csrf_token: string | null;
  expires_at?: string;
}

export interface PublicAccount {
  id: number;
  email: string;
  name: string;
  role: "USER";
  csrf_token: string | null;
}

interface AuthValue {
  authenticated: boolean;
  account: PublicAccount | null;
  loading: boolean;
  expiresAt: string | null;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
  accountLogin: (email: string, password: string) => Promise<void>;
  accountLogout: () => Promise<void>;
}

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [authenticated, setAuthenticated] = useState(false);
  const [loading, setLoading] = useState(true);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [account, setAccount] = useState<PublicAccount | null>(null);

  const refresh = useCallback(async () => {
    try {
      const session = await api<SessionResponse>("/api/auth/session");
      setAuthenticated(session.authenticated);
      const publicSession = await api<PublicAccount & { authenticated: boolean }>("/api/account/session");
      setAccount(publicSession.authenticated ? publicSession : null);
      setWorkspaceAccount(publicSession.authenticated ? publicSession.id : null);
      // Admin and account sessions are distinct identities with distinct CSRF
      // tokens. The owner session uses server APIs; account/guest workspaces use
      // the browser adapter with an account-specific storage namespace.
      setAdminAuthenticationState(session.authenticated);
      setAdminCsrfToken(session.authenticated ? session.csrf_token : null);
      setAccountCsrfToken(publicSession.authenticated ? publicSession.csrf_token : null);
      setExpiresAt(session.expires_at ?? null);
    } catch {
      setAuthenticated(false);
      setAccount(null);
      setWorkspaceAccount(null);
      setAdminAuthenticationState(false);
      setAdminCsrfToken(null);
      setAccountCsrfToken(null);
      setExpiresAt(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    // A 401 may belong to either identity. Re-read both sessions instead of
    // assuming that the account and the owner session expired together.
    const expired = () => {
      void refresh();
    };
    window.addEventListener("campiq:unauthorized", expired);
    return () => window.removeEventListener("campiq:unauthorized", expired);
  }, [refresh]);

  const login = useCallback(async (username: string, password: string) => {
    const session = await api<SessionResponse>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    });
    setAdminCsrfToken(session.csrf_token);
    setAuthenticated(session.authenticated);
    setAdminAuthenticationState(session.authenticated);
    setExpiresAt(session.expires_at ?? null);
  }, []);

  const logout = useCallback(async () => {
    try {
      await api("/api/auth/logout", { method: "POST" });
    } finally {
      setAdminCsrfToken(null);
      setAuthenticated(false);
      setAdminAuthenticationState(false);
      setExpiresAt(null);
    }
    await refresh();
  }, [refresh]);

  const accountLogin = useCallback(async (email: string, password: string) => {
    const session = await api<PublicAccount>("/api/account/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });
    setAccount(session);
    setWorkspaceAccount(session.id);
    setAccountCsrfToken(session.csrf_token);
  }, []);

  const accountLogout = useCallback(async () => {
    try {
      await api("/api/account/logout", { method: "POST" });
    } finally {
      setAccount(null);
      setWorkspaceAccount(null);
      setAccountCsrfToken(null);
    }
    await refresh();
  }, [refresh]);

  const value = useMemo(
    () => ({ authenticated, account, loading, expiresAt, login, logout, refresh, accountLogin, accountLogout }),
    [authenticated, account, loading, expiresAt, login, logout, refresh, accountLogin, accountLogout],
  );
  if (loading) {
    return (
      <div className="mx-auto max-w-3xl py-16 text-center text-sm text-muted">
        Loading CampusIQ…
      </div>
    );
  }
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside AuthProvider");
  return value;
}
