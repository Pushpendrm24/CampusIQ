/**
 * Anonymous workspace state lives only in this browser. These API-compatible
 * handlers keep the existing planner/productivity UI usable without writing
 * visitor data to CampusIQ's shared database.
 *
 * Account sessions use a separate key for every account ID. The old shared key
 * is deliberately preserved as the guest workspace and is never copied into an
 * account automatically, because its ownership cannot be established safely.
 */
const GUEST_STORAGE_KEY = "campiq.public-workspace.v1";
const ACCOUNT_STORAGE_PREFIX = "campiq.account-workspace.v1";

let workspaceAccountId: number | null = null;

/**
 * Selects the browser workspace namespace. `null` means the anonymous guest
 * workspace. This is called by the auth provider before account data is loaded.
 */
export function setWorkspaceAccountId(value: number | null): void {
  workspaceAccountId =
    typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : null;
}

function storageKey(): string {
  return workspaceAccountId === null
    ? GUEST_STORAGE_KEY
    : `${ACCOUNT_STORAGE_PREFIX}:${workspaceAccountId}`;
}

type Row = Record<string, any>;
type Store = Record<string, Row[]>;

const DEFAULT_GRADE_SCALE = [
  { label: "A*", points: 10 },
  { label: "A", points: 10 },
  { label: "B+", points: 9 },
  { label: "B", points: 8 },
  { label: "C+", points: 7 },
  { label: "C", points: 6 },
  { label: "D+", points: 5 },
  { label: "D", points: 4 },
  { label: "F", points: 0 },
];

const EMPTY_STORE: Store = {
  notes: [],
  tasks: [],
  blocks: [],
  study: [],
  pomodoro: [],
  planned: [],
  timetable: [],
  attendance: [],
  records: [],
  calculations: [],
  searches: [],
  activity: [],
};

function readStore(): Store {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(storageKey()) ?? "{}") as Store;
    return Object.fromEntries(
      Object.keys(EMPTY_STORE).map((key) => [key, Array.isArray(parsed[key]) ? parsed[key] : []]),
    );
  } catch {
    return structuredClone(EMPTY_STORE);
  }
}

function writeStore(store: Store): void {
  try {
    window.localStorage.setItem(storageKey(), JSON.stringify(store));
  } catch {
    throw new Error("Browser storage is unavailable. Enable local storage to save this workspace.");
  }
}

function nextId(rows: Row[]): number {
  return rows.reduce((max, row) => Math.max(max, Number(row.id) || 0), 0) + 1;
}

function now(): string {
  return new Date().toISOString();
}

function readBody(init?: RequestInit): Row {
  if (typeof init?.body !== "string") return {};
  try {
    return JSON.parse(init.body) as Row;
  } catch {
    return {};
  }
}

function gradeScale(): { label: string; points: number }[] {
  try {
    const cached = JSON.parse(
      window.localStorage.getItem("campiq.public-grade-scale") ?? "null",
    ) as { grade_scale?: { label: string; points: number }[] } | null;
    return cached?.grade_scale?.length ? cached.grade_scale : DEFAULT_GRADE_SCALE;
  } catch {
    return DEFAULT_GRADE_SCALE;
  }
}

export function cachePublicApiResponse(path: string, value: unknown): void {
  if (!new URL(path, window.location.origin).pathname.endsWith("/api/academic/scale")) return;
  try {
    window.localStorage.setItem("campiq.public-grade-scale", JSON.stringify(value));
  } catch {
    // The public calculator can fall back to the built-in editable template.
  }
}

function dayDifference(date: string | null | undefined): number | null {
  if (!date) return null;
  const today = new Date();
  const target = new Date(`${date}T00:00:00`);
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((target.getTime() - start.getTime()) / 86_400_000);
}

function taskJson(row: Row): Row {
  return { ...row, days_left: dayDifference(row.due_date) };
}

function attendanceJson(row: Row): Row {
  const held = Number(row.held) || 0;
  const attended = Number(row.attended) || 0;
  const target = Number(row.target_percentage ?? 80);
  const percentage = held ? Math.round((attended / held) * 10000) / 100 : null;
  const safeBunks = held && target > 0
    ? Math.max(0, Math.floor((attended * 100) / target) - held)
    : null;
  const classesNeeded = percentage !== null && percentage < target && target < 100
    ? Math.max(0, Math.ceil(((target / 100) * held - attended) / (1 - target / 100)))
    : null;
  return {
    ...row,
    percentage,
    safe_bunks: safeBunks,
    classes_needed: classesNeeded,
    below_target: percentage !== null && percentage < target,
  };
}

function semesterData(rows: Row[]): Row {
  const points = Object.fromEntries(gradeScale().map((item) => [item.label, Number(item.points)]));
  const unknown = new Set<string>();
  let totalCredits = 0;
  let totalPoints = 0;
  const byTerm = new Map<string, Row[]>();
  const items = rows.map((row) => {
    const point = points[row.grade];
    if (point === undefined) unknown.add(row.grade);
    const quality = point === undefined ? null : Math.round(Number(row.credits) * point * 1000) / 1000;
    const item = {
      ...row,
      grade_point: point ?? null,
      quality_points: quality,
    };
    if (row.include_in_cpi && point !== undefined) {
      totalCredits += Number(row.credits);
      totalPoints += quality ?? 0;
      const key = `${row.academic_year}\u0000${row.semester}`;
      byTerm.set(key, [...(byTerm.get(key) ?? []), item]);
    }
    return item;
  });
  const terms = Array.from(byTerm.entries()).map(([key, termRows]) => {
    const [academic_year, semester] = key.split("\u0000");
    const credits = termRows.reduce((sum, row) => sum + Number(row.credits), 0);
    const qualityPoints = termRows.reduce((sum, row) => sum + Number(row.quality_points ?? 0), 0);
    return {
      academic_year,
      semester,
      term: `${academic_year} · ${semester}`,
      courses: termRows.length,
      credits: Math.round(credits * 100) / 100,
      spi: credits ? Math.round((qualityPoints / credits) * 1000) / 1000 : null,
      quality_points: Math.round(qualityPoints * 1000) / 1000,
    };
  });
  return {
    items,
    terms,
    summary: {
      cpi: totalCredits ? Math.round((totalPoints / totalCredits) * 1000) / 1000 : null,
      total_credits: Math.round(totalCredits * 100) / 100,
      total_quality_points: Math.round(totalPoints * 1000) / 1000,
      courses: rows.length,
      unknown_grades: Array.from(unknown).sort(),
      method: "Credit-weighted CPI using the active public grade scale.",
    },
  };
}

function studyData(rows: Row[], days: number): Row {
  const today = new Date();
  const dateKey = (offset: number) => {
    const value = new Date(today);
    value.setDate(value.getDate() - offset);
    return value.toISOString().slice(0, 10);
  };
  const from = dateKey(days - 1);
  const items = rows
    .filter((row) => row.session_date >= from)
    .sort((a, b) => b.session_date.localeCompare(a.session_date) || b.created_at.localeCompare(a.created_at));
  const byDay = new Map<string, number>();
  const bySubject = new Map<string, number>();
  for (const row of items) {
    byDay.set(row.session_date, (byDay.get(row.session_date) ?? 0) + Number(row.minutes));
    const subject = row.course_code || row.subject;
    bySubject.set(subject, (bySubject.get(subject) ?? 0) + Number(row.minutes));
  }
  const todayKey = dateKey(0);
  const todayMinutes = byDay.get(todayKey) ?? 0;
  const weekMinutes = Array.from(byDay.entries())
    .filter(([date]) => date >= dateKey(6))
    .reduce((sum, [, minutes]) => sum + minutes, 0);
  let streak = 0;
  let offset = todayMinutes ? 0 : 1;
  while ((byDay.get(dateKey(offset)) ?? 0) > 0) {
    streak++;
    offset++;
  }
  return {
    items,
    summary: {
      today_minutes: todayMinutes,
      week_minutes: weekMinutes,
      period_minutes: Array.from(byDay.values()).reduce((sum, minutes) => sum + minutes, 0),
      session_count: items.length,
      streak_days: streak,
    },
    chart: Array.from({ length: Math.min(days, 90) }, (_, index) => {
      const offset = Math.min(days, 90) - 1 - index;
      const date = dateKey(offset);
      return { date, minutes: byDay.get(date) ?? 0 };
    }),
    by_subject: Array.from(bySubject.entries())
      .map(([subject, minutes]) => ({ subject, minutes }))
      .sort((a, b) => b.minutes - a.minutes),
  };
}

function pomodoroData(rows: Row[]): Row {
  const today = new Date().toISOString().slice(0, 10);
  const weekStart = new Date();
  weekStart.setDate(weekStart.getDate() - 6);
  const items = [...rows].sort((a, b) => b.completed_at.localeCompare(a.completed_at));
  const todayItems = items.filter((row) => row.completed_at.slice(0, 10) === today);
  const weekItems = items.filter((row) => new Date(row.completed_at) >= weekStart);
  return {
    items: items.slice(0, 30),
    summary: {
      today_count: todayItems.length,
      today_minutes: todayItems.reduce((sum, row) => sum + Number(row.minutes), 0),
      week_count: weekItems.length,
      week_minutes: weekItems.reduce((sum, row) => sum + Number(row.minutes), 0),
      total_count: items.length,
    },
  };
}

function localCalculation(payload: Row, store: Store): Row {
  const points = Object.fromEntries(gradeScale().map((item) => [item.label, Number(item.points)]));
  const entries = (Array.isArray(payload.entries) ? payload.entries : []).map((entry: Row, index: number) => {
    const credits = Number(entry.credits);
    const grade = String(entry.grade ?? "").trim();
    const point = points[grade];
    if (!Number.isFinite(credits) || credits <= 0 || point === undefined) {
      throw new Error(`Check course ${index + 1}: credits must be positive and the grade must be in the active scale.`);
    }
    return {
      name: String(entry.name || `Course ${index + 1}`).trim(),
      credits,
      grade,
      grade_point: point,
      quality_points: Math.round(credits * point * 1000) / 1000,
    };
  });
  if (!entries.length) throw new Error("Add at least one valid course entry.");
  const credits = entries.reduce((sum: number, row: Row) => sum + row.credits, 0);
  const qualityPoints = entries.reduce((sum: number, row: Row) => sum + row.quality_points, 0);
  const semesterSpi = qualityPoints / credits;
  const previousCredits = Number(payload.previous_credits) || 0;
  const previousCpi = payload.previous_cpi == null ? null : Number(payload.previous_cpi);
  const cumulative = ["cpi", "weighted"].includes(String(payload.kind)) && previousCpi !== null && previousCredits > 0;
  const resultValue = cumulative
    ? ((previousCredits * (previousCpi ?? 0)) + qualityPoints) / (previousCredits + credits)
    : semesterSpi;
  const response: Row = {
    kind: payload.kind,
    entries,
    semester_spi: Math.round(semesterSpi * 1000) / 1000,
    result: Math.round(resultValue * 1000) / 1000,
    credits: Math.round(credits * 100) / 100,
    quality_points: Math.round(qualityPoints * 1000) / 1000,
    previous_credits: previousCredits,
    previous_cpi: previousCpi,
    formula: cumulative
      ? "Σ(previous credits × previous CPI + current quality points) ÷ Σ(previous credits + current credits)"
      : "Σ(credits × grade point) ÷ Σ(credits)",
    steps: entries.map((row: Row) =>
      `${row.name}: ${row.credits} credits × ${row.grade_point} (${row.grade}) = ${row.quality_points} quality points`,
    ),
    grade_scale_used: points,
    saved_id: null,
  };
  response.steps.push(
    `Semester total: ${qualityPoints} quality points ÷ ${credits} credits = ${semesterSpi.toFixed(3)}`,
  );
  if (payload.save) {
    const saved = {
      id: nextId(store.calculations),
      kind: String(payload.kind ?? "spi"),
      title: String(payload.title || `${String(payload.kind ?? "spi").toUpperCase()} calculation`),
      inputs: payload,
      result: response,
      created_at: now(),
    };
    store.calculations.unshift(saved);
    response.saved_id = saved.id;
  }
  return response;
}

const DAY_ORDER: Record<string, number> = {
  Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6,
};

const ROUTE_TABLES: Record<string, string> = {
  notes: "notes",
  tasks: "tasks",
  blocks: "blocks",
  "study-sessions": "study",
  pomodoro: "pomodoro",
  "planned-courses": "planned",
  timetable: "timetable",
  attendance: "attendance",
  "semester-records": "records",
};

/**
 * Return a local API-compatible result for anonymous browser workspace routes.
 * `null` means the route is not one of the supported browser-local features.
 */
export function handleLocalWorkspaceRequest(path: string, init?: RequestInit): unknown | null {
  const url = new URL(path, window.location.origin);
  const pathname = url.pathname;
  const method = (init?.method ?? "GET").toUpperCase();
  const store = readStore();

  if (pathname === "/api/academic/calculate" && method === "POST") {
    const payload = readBody(init);
    if (!payload.save) return null;
    const result = localCalculation(payload, store);
    writeStore(store);
    return result;
  }

  if (pathname === "/api/search/recent") {
    if (method === "GET") return store.searches;
    if (method === "POST") {
      const query = String(readBody(init).query ?? "").trim();
      if (!query) return { id: 0, query: "" };
      store.searches = store.searches.filter((item) => item.query !== query);
      const item = { id: nextId(store.searches), query, searched_at: now() };
      store.searches.unshift(item);
      store.searches = store.searches.slice(0, 8);
      writeStore(store);
      return { id: item.id, query };
    }
    if (method === "DELETE") {
      store.searches = [];
      writeStore(store);
      return { status: "cleared" };
    }
  }

  if (pathname === "/api/activity/recent" && method === "GET") {
    const mode = url.searchParams.get("mode") ?? "real";
    return { items: store.activity.filter((item) => item.mode === mode).slice(0, 12) };
  }
  if (pathname === "/api/activity/view" && method === "POST") {
    const payload = readBody(init);
    const item = {
      id: nextId(store.activity),
      kind: payload.kind,
      ref_id: payload.ref_id,
      label: payload.label,
      mode: payload.mode ?? "real",
      viewed_at: now(),
    };
    store.activity = [
      item,
      ...store.activity.filter((row) => row.kind !== item.kind || row.ref_id !== item.ref_id),
    ].slice(0, 30);
    writeStore(store);
    return { status: "tracked", id: item.id };
  }

  if (pathname === "/api/academic/calculations" && method === "GET") {
    return store.calculations.slice(0, 50);
  }
  const savedCalculationId = pathname.match(/^\/api\/academic\/calculations\/(\d+)$/);
  if (savedCalculationId && method === "DELETE") {
    store.calculations = store.calculations.filter((row) => row.id !== Number(savedCalculationId[1]));
    writeStore(store);
    return { status: "deleted" };
  }

  const match = pathname.match(
    /^\/api\/(notes|tasks|blocks|study-sessions|pomodoro|planned-courses|timetable|attendance|semester-records)(?:\/(\d+))?$/,
  );
  if (!match) return null;

  const tableName = ROUTE_TABLES[match[1]];
  const rows = store[tableName] ?? [];
  const id = match[2] ? Number(match[2]) : null;
  const payload = readBody(init);

  if (method === "GET" && id === null) {
    if (tableName === "planned") {
      const terms = new Map<string, { term: string; credits: number; courses: number }>();
      for (const row of rows) {
        const term = terms.get(row.term) ?? { term: row.term, credits: 0, courses: 0 };
        term.credits += Number(row.credits);
        term.courses++;
        terms.set(row.term, term);
      }
      return {
        items: rows,
        terms: Array.from(terms.values()).sort((a, b) => a.term.localeCompare(b.term)),
        total_credits: Math.round(rows.reduce((sum, row) => sum + Number(row.credits), 0) * 100) / 100,
      };
    }
    if (tableName === "attendance") {
      const items = rows.map(attendanceJson).sort((a, b) => a.course_code.localeCompare(b.course_code));
      const held = rows.reduce((sum, row) => sum + Number(row.held), 0);
      const attended = rows.reduce((sum, row) => sum + Number(row.attended), 0);
      return {
        items,
        summary: {
          courses: rows.length,
          total_held: held,
          total_attended: attended,
          overall_percentage: held ? Math.round((attended / held) * 10000) / 100 : null,
          below_target: items.filter((row) => row.below_target).length,
        },
      };
    }
    if (tableName === "records") return semesterData(rows);
    if (tableName === "study") {
      return studyData(rows, Math.max(1, Math.min(3650, Number(url.searchParams.get("days")) || 90)));
    }
    if (tableName === "pomodoro") return pomodoroData(rows);
    if (tableName === "timetable") {
      return [...rows].sort((a, b) =>
        (DAY_ORDER[a.day] ?? 9) - (DAY_ORDER[b.day] ?? 9) || a.start_time.localeCompare(b.start_time),
      );
    }
    let filtered = [...rows];
    if (tableName === "tasks") {
      const done = url.searchParams.get("done");
      const category = url.searchParams.get("category");
      const query = (url.searchParams.get("q") ?? "").toLowerCase();
      const start = url.searchParams.get("start");
      const end = url.searchParams.get("end");
      if (done !== null) filtered = filtered.filter((row) => row.done === (done === "true"));
      if (category) filtered = filtered.filter((row) => row.category === category);
      if (query) filtered = filtered.filter((row) =>
        `${row.title} ${row.description ?? ""} ${row.course_code ?? ""}`.toLowerCase().includes(query),
      );
      if (start) filtered = filtered.filter((row) => row.due_date && row.due_date >= start);
      if (end) filtered = filtered.filter((row) => row.due_date && row.due_date <= end);
      return filtered
        .sort((a, b) => Number(a.done) - Number(b.done)
          || Number(!a.due_date) - Number(!b.due_date)
          || String(a.due_date ?? "9999").localeCompare(String(b.due_date ?? "9999")))
        .map(taskJson);
    }
    if (tableName === "notes") {
      const query = (url.searchParams.get("q") ?? "").toLowerCase();
      if (query) filtered = filtered.filter((row) =>
        `${row.title} ${row.content} ${row.tags ?? ""}`.toLowerCase().includes(query),
      );
      return filtered.sort((a, b) => Number(b.pinned) - Number(a.pinned)
        || b.updated_at.localeCompare(a.updated_at));
    }
    if (tableName === "blocks") {
      const start = url.searchParams.get("start");
      const end = url.searchParams.get("end");
      if (start) filtered = filtered.filter((row) => row.block_date >= start);
      if (end) filtered = filtered.filter((row) => row.block_date <= end);
      return filtered.sort((a, b) =>
        a.block_date.localeCompare(b.block_date) || a.start_time.localeCompare(b.start_time),
      );
    }
    return filtered;
  }

  if (method === "POST" && id === null) {
    const createdAt = now();
    const row: Row = { ...payload, id: nextId(rows) };
    if (["notes", "tasks", "planned", "blocks"].includes(tableName)) {
      row.created_at ??= createdAt;
      row.updated_at ??= createdAt;
    }
    if (tableName === "notes") {
      row.content ??= "";
      row.tags ??= null;
      row.pinned ??= false;
      row.excerpt = String(row.content).slice(0, 160);
    } else if (tableName === "tasks") {
      row.category ??= "task";
      row.priority ??= "medium";
      row.done ??= false;
      row.completed_at = row.done ? createdAt : null;
      return storeRow(store, tableName, rows, row, taskJson(row));
    } else if (tableName === "blocks") {
      row.color ??= null;
    } else if (tableName === "planned") {
      row.course_name ??= null;
      row.notes ??= null;
      row.credits ??= 9;
      row.category ??= "core";
    } else if (tableName === "timetable") {
      row.course_name ??= null;
      row.location ??= null;
      row.kind ??= "lecture";
    } else if (tableName === "attendance") {
      row.course_name ??= null;
      row.held ??= 0;
      row.attended ??= 0;
      row.target_percentage ??= 80;
      if (row.attended > row.held) throw new Error("Classes attended cannot exceed classes held.");
      return storeRow(store, tableName, rows, row, attendanceJson(row));
    } else if (tableName === "records") {
      row.course_name ??= null;
      row.credits ??= 9;
      row.include_in_cpi ??= true;
      store.records = [...rows, row];
      writeStore(store);
      return { id: row.id, status: "created" };
    } else if (tableName === "study") {
      row.session_date ??= new Date().toISOString().slice(0, 10);
      row.created_at = createdAt;
      row.course_code ??= null;
      row.notes ??= null;
      return storeRow(store, tableName, rows, row, {
        id: row.id, subject: row.subject, minutes: row.minutes, session_date: row.session_date,
      });
    } else if (tableName === "pomodoro") {
      row.label ??= "Focus session";
      row.minutes ??= 25;
      row.completed_at ??= createdAt;
      return storeRow(store, tableName, rows, row, row);
    }
    return storeRow(store, tableName, rows, row, row);
  }

  if (method === "PUT" && id !== null) {
    const index = rows.findIndex((row) => row.id === id);
    if (index < 0) throw new Error("This browser-local item no longer exists.");
    const updated: Row = { ...rows[index], ...payload, updated_at: now() };
    if (tableName === "tasks" && "done" in payload && payload.done !== rows[index].done) {
      updated.completed_at = payload.done ? now() : null;
      return replaceRow(store, tableName, rows, index, updated, taskJson(updated));
    }
    if (tableName === "attendance") {
      if (updated.attended > updated.held) throw new Error("Classes attended cannot exceed classes held.");
      return replaceRow(store, tableName, rows, index, updated, attendanceJson(updated));
    }
    if (tableName === "records") {
      replaceRow(store, tableName, rows, index, updated, { id, status: "updated" });
      return { id, status: "updated" };
    }
    return replaceRow(store, tableName, rows, index, updated, updated);
  }

  if (method === "DELETE" && id !== null) {
    if (!rows.some((row) => row.id === id)) throw new Error("This browser-local item no longer exists.");
    store[tableName] = rows.filter((row) => row.id !== id);
    writeStore(store);
    return { status: "deleted" };
  }
  return null;
}

function storeRow(store: Store, tableName: string, rows: Row[], row: Row, result: unknown): unknown {
  store[tableName] = [...rows, row];
  writeStore(store);
  return result;
}

function replaceRow(
  store: Store,
  tableName: string,
  rows: Row[],
  index: number,
  row: Row,
  result: unknown,
): unknown {
  store[tableName] = rows.map((item, i) => i === index ? row : item);
  writeStore(store);
  return result;
}
