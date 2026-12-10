import type { Mode } from "./types";
import {
  cachePublicApiResponse,
  handleLocalWorkspaceRequest,
  setWorkspaceAccountId,
} from "./localWorkspace";

const BASE = import.meta.env.VITE_API_URL ?? "";

// Admin and student accounts use different session cookies and CSRF tokens.
// Keep their request state separate so one sign-in can never authorise the other.
let adminCsrfToken: string | null = null;
let accountCsrfToken: string | null = null;
let adminAuthenticated: boolean | null = null;

export function setAdminCsrfToken(value: string | null): void {
  adminCsrfToken = value;
}

export function setAccountCsrfToken(value: string | null): void {
  accountCsrfToken = value;
}

export function setAdminAuthenticationState(value: boolean): void {
  adminAuthenticated = value;
}

/** Selects the browser workspace namespace used by the local API adapter. */
export function setWorkspaceAccount(value: number | null): void {
  setWorkspaceAccountId(value);
}

function csrfTokenFor(path: string): string | null {
  const pathname = new URL(path, window.location.origin).pathname;
  const accountPath =
    pathname === "/api/me" ||
    pathname.startsWith("/api/me/") ||
    pathname === "/api/account" ||
    pathname.startsWith("/api/account/") ||
    pathname === "/api/accounts" ||
    pathname.startsWith("/api/accounts/");
  return accountPath ? accountCsrfToken : adminCsrfToken;
}

export class ApiError extends Error {
  status: number;
  detail: unknown;

  constructor(message: string, status: number, detail?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail;
  }
}

function errorMessage(detail: unknown, fallback: string): string {
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    return detail
      .map((item) =>
        typeof item === "string"
          ? item
          : item && typeof item === "object" && "msg" in item
            ? String((item as { msg: unknown }).msg)
            : JSON.stringify(item),
      )
      .join(" · ");
  }
  if (detail && typeof detail === "object") {
    if ("message" in detail && typeof (detail as { message: unknown }).message === "string") {
      return (detail as { message: string }).message;
    }
    if ("errors" in detail && Array.isArray((detail as { errors: unknown }).errors)) {
      return ((detail as { errors: unknown[] }).errors as unknown[])
        .map((item) => String(item))
        .join(" · ");
    }
  }
  return fallback;
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  if (adminAuthenticated === false) {
    const localResult = handleLocalWorkspaceRequest(path, init);
    if (localResult !== null) return localResult as T;
  }
  const headers = new Headers(init?.headers);
  const method = (init?.method ?? "GET").toUpperCase();
  const csrfToken = csrfTokenFor(path);
  if (csrfToken && !["GET", "HEAD", "OPTIONS"].includes(method)) {
    headers.set("X-CSRF-Token", csrfToken);
  }
  if (init?.body && !(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const response = await fetch(`${BASE}${path}`, { ...init, headers, credentials: "include" });
  if (!response.ok) {
    if (response.status === 401) {
      window.dispatchEvent(new CustomEvent("campiq:unauthorized"));
    }
    let detail: unknown;
    try {
      const payload = await response.json();
      detail = payload?.detail ?? payload;
    } catch {
      detail = await response.text().catch(() => "");
    }
    throw new ApiError(
      errorMessage(detail, `Request failed with status ${response.status}.`),
      response.status,
      detail,
    );
  }
  if (response.status === 204) return undefined as T;
  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    const value = (await response.json()) as T;
    cachePublicApiResponse(path, value);
    return value;
  }
  const value = (await response.text()) as T;
  cachePublicApiResponse(path, value);
  return value;
}

export interface BlobResult {
  blob: Blob;
  filename: string | null;
  size: number;
}

export async function apiBlob(path: string, init?: RequestInit): Promise<BlobResult> {
  const headers = new Headers(init?.headers);
  const method = (init?.method ?? "GET").toUpperCase();
  const csrfToken = csrfTokenFor(path);
  if (csrfToken && !["GET", "HEAD", "OPTIONS"].includes(method)) {
    headers.set("X-CSRF-Token", csrfToken);
  }
  const response = await fetch(`${BASE}${path}`, { ...init, headers, credentials: "include" });
  if (!response.ok) {
    if (response.status === 401) {
      window.dispatchEvent(new CustomEvent("campiq:unauthorized"));
    }
    let detail: unknown;
    try {
      detail = (await response.json())?.detail;
    } catch {
      detail = await response.text().catch(() => "");
    }
    throw new ApiError(
      errorMessage(detail, `Request failed with status ${response.status}.`),
      response.status,
      detail,
    );
  }
  const blob = await response.blob();
  const disposition = response.headers.get("content-disposition");
  let filename: string | null = null;
  if (disposition) {
    const utf8 = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
    const plain = /filename="?([^";]+)"?/i.exec(disposition);
    filename = decodeURIComponent(utf8?.[1] ?? plain?.[1] ?? "") || null;
  }
  return { blob, filename, size: blob.size };
}

export function downloadBlob(result: BlobResult, fallback: string): void {
  const url = URL.createObjectURL(result.blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = result.filename ?? fallback;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function modeQuery(mode: Mode): string {
  return `mode=${mode}`;
}

export function qs(params: Record<string, string | number | boolean | null | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "") continue;
    search.set(key, String(value));
  }
  const result = search.toString();
  return result ? `?${result}` : "";
}

export function getErrorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return "Something went wrong.";
}
