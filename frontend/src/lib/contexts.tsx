import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from "lucide-react";
import { api, getErrorMessage } from "../lib/api";
import { useAuth } from "./auth";
import type { Mode, SettingsPayload } from "../lib/types";
import { cx } from "../lib/utils";

// -------------------- data mode --------------------

interface ModeContextValue {
  mode: Mode;
  setMode: (mode: Mode) => void;
  isDemo: boolean;
}

const ModeContext = createContext<ModeContextValue | null>(null);

export function ModeProvider({ children }: { children: ReactNode }) {
  const { authenticated } = useAuth();
  const [mode, setModeState] = useState<Mode>(() => {
    const stored = window.localStorage.getItem("campiq.dataMode");
    return authenticated && stored === "demo" ? "demo" : "real";
  });

  const setMode = useCallback((next: Mode) => {
    const allowedMode = authenticated ? next : "real";
    setModeState(allowedMode);
    window.localStorage.setItem("campiq.dataMode", allowedMode);
  }, [authenticated]);

  useEffect(() => {
    if (!authenticated && mode !== "real") setMode("real");
  }, [authenticated, mode, setMode]);

  const visibleMode = authenticated ? mode : "real";
  const value = useMemo(
    () => ({ mode: visibleMode, setMode, isDemo: visibleMode === "demo" }),
    [visibleMode, setMode],
  );

  return <ModeContext.Provider value={value}>{children}</ModeContext.Provider>;
}

export function useMode(): ModeContextValue {
  const context = useContext(ModeContext);
  if (!context) throw new Error("useMode must be used inside ModeProvider");
  return context;
}

// -------------------- toasts --------------------

type ToastType = "success" | "error" | "info" | "warning";

interface ToastItem {
  id: number;
  type: ToastType;
  title: string;
  message?: string;
}

interface ToastContextValue {
  notify: (toast: { type?: ToastType; title: string; message?: string }) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

const TOAST_ICONS = {
  success: CheckCircle2,
  error: XCircle,
  info: Info,
  warning: AlertTriangle,
};

const TOAST_STYLES = {
  success: "border-emerald-500/30 text-emerald-300",
  error: "border-red-500/30 text-red-300",
  info: "border-sky-500/30 text-sky-300",
  warning: "border-amber-500/30 text-amber-300",
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const counter = useRef(0);

  const dismiss = useCallback((id: number) => {
    setToasts((items) => items.filter((item) => item.id !== id));
  }, []);

  const notify = useCallback<ToastContextValue["notify"]>(
    ({ type = "success", title, message }) => {
      counter.current += 1;
      const id = counter.current;
      setToasts((items) => [...items.slice(-3), { id, type, title, message }]);
      window.setTimeout(() => dismiss(id), 4800);
    },
    [dismiss],
  );

  return (
    <ToastContext.Provider value={{ notify }}>
      {children}
      <div className="pointer-events-none fixed bottom-5 right-5 z-[100] flex w-[min(92vw,380px)] flex-col gap-2">
        {toasts.map((toast) => {
          const Icon = TOAST_ICONS[toast.type];
          return (
            <div
              key={toast.id}
              className={cx(
                "glass-panel pointer-events-auto flex animate-fade-in items-start gap-3 rounded-xl p-3.5 shadow-2xl",
                TOAST_STYLES[toast.type],
              )}
            >
              <Icon size={18} className="mt-0.5 shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-ink">{toast.title}</p>
                {toast.message ? (
                  <p className="mt-0.5 text-xs leading-5 text-muted">{toast.message}</p>
                ) : null}
              </div>
              <button
                onClick={() => dismiss(toast.id)}
                className="rounded-md p-1 text-muted transition-colors hover:bg-elevated hover:text-ink"
                aria-label="Dismiss notification"
              >
                <X size={14} />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const context = useContext(ToastContext);
  if (!context) throw new Error("useToast must be used inside ToastProvider");
  return context;
}

// -------------------- settings --------------------

interface SettingsContextValue {
  settings: SettingsPayload | null;
  loading: boolean;
  error: string | null;
  reload: () => void;
  mergeSettings: (settings: SettingsPayload) => void;
  updateAppearance: (partial: Partial<SettingsPayload["appearance"]>) => Promise<void>;
}

const SettingsContext = createContext<SettingsContextValue | null>(null);

function applyTheme(theme: SettingsPayload["appearance"]["theme"], reduceMotion: boolean) {
  const systemDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
  const effective = theme === "system" ? (systemDark ? "dark" : "light") : theme;
  document.documentElement.dataset.theme = effective;
  document.documentElement.style.colorScheme = effective;
  document.documentElement.dataset.reduceMotion = String(reduceMotion);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", effective === "dark" ? "#1B1C1F" : "#F5F5F7");
}

export function SettingsProvider({ children }: { children: ReactNode }) {
  const { account } = useAuth();
  const [settings, setSettings] = useState<SettingsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    api<SettingsPayload>("/api/settings", { signal: controller.signal })
      .then((payload) => {
        if (controller.signal.aborted) return;
        setSettings(payload);
        setError(null);
        applyTheme(payload.appearance.theme, payload.appearance.reduce_motion);
        if (account) {
          api<{ theme: "light" | "dark" | "system" }>("/api/me")
            .then((personal) => applyTheme(personal.theme, payload.appearance.reduce_motion))
            .catch(() => undefined);
        }
        if (payload.appearance.sidebar_mode === "collapsed") {
          window.localStorage.setItem("campiq.sidebar", "collapsed");
        }
      })
      .catch((caught: unknown) => {
        if (!controller.signal.aborted) setError(getErrorMessage(caught));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [nonce, account]);

  useEffect(() => {
    if (!settings) return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const listener = () => {
      if (settings.appearance.theme === "system") {
        applyTheme("system", settings.appearance.reduce_motion);
      }
    };
    media.addEventListener("change", listener);
    return () => media.removeEventListener("change", listener);
  }, [settings]);

  const reload = useCallback(() => setNonce((value) => value + 1), []);

  const updateAppearance = useCallback(
    async (partial: Partial<SettingsPayload["appearance"]>) => {
      if (!settings) return;
      const next = { ...settings.appearance, ...partial };
      setSettings({ ...settings, appearance: next });
      applyTheme(next.theme, next.reduce_motion);
      try {
        await api("/api/settings/appearance", {
          method: "PUT",
          body: JSON.stringify(next),
        });
      } catch (caught) {
        setSettings(settings);
        applyTheme(settings.appearance.theme, settings.appearance.reduce_motion);
        throw caught;
      }
    },
    [settings],
  );

  const value = useMemo(
    () => ({ settings, loading, error, reload, mergeSettings: setSettings, updateAppearance }),
    [settings, loading, error, reload, updateAppearance],
  );

  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export function useSettings(): SettingsContextValue {
  const context = useContext(SettingsContext);
  if (!context) throw new Error("useSettings must be used inside SettingsProvider");
  return context;
}

// -------------------- confirm dialog --------------------

interface ConfirmOptions {
  title: string;
  description?: string;
  confirmLabel?: string;
  tone?: "danger" | "primary";
}

interface ConfirmContextValue {
  confirm: (options: ConfirmOptions) => Promise<boolean>;
}

const ConfirmContext = createContext<ConfirmContextValue | null>(null);

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{
    options: ConfirmOptions;
    resolve: (value: boolean) => void;
  } | null>(null);

  const confirm = useCallback((options: ConfirmOptions) => {
    return new Promise<boolean>((resolve) => setState({ options, resolve }));
  }, []);

  const settle = (value: boolean) => {
    state?.resolve(value);
    setState(null);
  };

  return (
    <ConfirmContext.Provider value={{ confirm }}>
      {children}
      {state ? (
        <div className="fixed inset-0 z-[110] flex items-center justify-center p-4">
          <button
            className="absolute inset-0 bg-black/65 backdrop-blur-sm"
            onClick={() => settle(false)}
            aria-label="Close confirmation"
          />
          <div className="relative w-full max-w-md animate-scale-in rounded-2xl border border-line bg-surface p-5 shadow-2xl">
            <div className="flex items-start gap-3">
              <div
                className={cx(
                  "mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full",
                  state.options.tone === "danger"
                    ? "bg-red-500/10 text-red-300"
                    : "bg-electric/10 text-sky-300",
                )}
              >
                <AlertTriangle size={18} />
              </div>
              <div className="min-w-0">
                <h3 className="text-base font-semibold">{state.options.title}</h3>
                {state.options.description ? (
                  <p className="mt-1.5 text-sm leading-6 text-muted">{state.options.description}</p>
                ) : null}
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                onClick={() => settle(false)}
                className="rounded-lg border border-line px-3.5 py-2 text-sm text-muted transition-colors hover:bg-elevated hover:text-ink"
              >
                Cancel
              </button>
              <button
                onClick={() => settle(true)}
                autoFocus
                className={cx(
                  "rounded-lg px-3.5 py-2 text-sm font-medium text-white transition-colors",
                  state.options.tone === "danger"
                    ? "bg-red-600 hover:bg-red-500"
                    : "bg-electric hover:bg-blue-500",
                )}
              >
                {state.options.confirmLabel ?? "Confirm"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </ConfirmContext.Provider>
  );
}

export function useConfirm(): ConfirmContextValue {
  const context = useContext(ConfirmContext);
  if (!context) throw new Error("useConfirm must be used inside ConfirmProvider");
  return context;
}
