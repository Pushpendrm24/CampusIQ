import assert from "node:assert/strict";
import test from "node:test";

class MemoryStorage {
  private values = new Map<string, string>();

  get length(): number {
    return this.values.size;
  }

  clear(): void {
    this.values.clear();
  }

  getItem(key: string): string | null {
    return this.values.get(String(key)) ?? null;
  }

  key(index: number): string | null {
    return Array.from(this.values.keys())[index] ?? null;
  }

  removeItem(key: string): void {
    this.values.delete(String(key));
  }

  setItem(key: string, value: string): void {
    this.values.set(String(key), String(value));
  }
}

const storage = new MemoryStorage();
(globalThis as any).window = {
  location: { origin: "http://campus.test" },
  localStorage: storage,
};

import {
  handleLocalWorkspaceRequest,
  setWorkspaceAccountId,
} from "../src/lib/localWorkspace.ts";

const GUEST_KEY = "campiq.public-workspace.v1";

function call(path: string, method = "GET", body?: unknown): unknown {
  return handleLocalWorkspaceRequest(path, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function notes(): Array<{ title: string }> {
  return call("/api/notes") as Array<{ title: string }>;
}

test("guest and account browser workspaces are isolated", () => {
  setWorkspaceAccountId(null);
  storage.clear();

  call("/api/notes", "POST", { title: "Guest note", content: "guest-only" });
  assert.deepEqual(notes().map((note) => note.title), ["Guest note"]);
  const guestSnapshot = storage.getItem(GUEST_KEY);

  setWorkspaceAccountId(101);
  assert.deepEqual(notes(), []);
  call("/api/notes", "POST", { title: "Account 101 note", content: "private to 101" });
  assert.deepEqual(notes().map((note) => note.title), ["Account 101 note"]);

  setWorkspaceAccountId(202);
  assert.deepEqual(notes(), []);
  call("/api/notes", "POST", { title: "Account 202 note", content: "private to 202" });
  assert.deepEqual(notes().map((note) => note.title), ["Account 202 note"]);

  setWorkspaceAccountId(101);
  assert.deepEqual(notes().map((note) => note.title), ["Account 101 note"]);

  setWorkspaceAccountId(null);
  assert.deepEqual(notes().map((note) => note.title), ["Guest note"]);
  assert.equal(storage.getItem(GUEST_KEY), guestSnapshot);

  const account101 = JSON.parse(
    storage.getItem("campiq.account-workspace.v1:101") ?? "{}",
  );
  const account202 = JSON.parse(
    storage.getItem("campiq.account-workspace.v1:202") ?? "{}",
  );
  assert.deepEqual(
    account101.notes.map((note: { title: string }) => note.title),
    ["Account 101 note"],
  );
  assert.deepEqual(
    account202.notes.map((note: { title: string }) => note.title),
    ["Account 202 note"],
  );
});
