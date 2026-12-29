/**
 * 유라 로더 시험용 가짜 DB(할 일 · 프로젝트 · 제안함) — 화면 본체를 대역하지 않고 그 아래만 바꾼다.
 * 쓰기 · RPC · 저장소 호출은 `writes` 에 남고, 모르는 연산은 `unknownOps` 에 남는다(둘 다 비어 있어야 한다).
 * 읽기만 하는 RPC 는 시험이 `db.rpcs` 에 답을 적어 두면 표 `rpc.<이름>` 의 읽기로 남는다(적지 않은 RPC 는 쓰기로 본다).
 * **없는 칸을 고르거나 거르면 진짜 DB 처럼 오류를 낸다**(칸 목록은 `src/types/database.ts` 의 Row). 거기 없는 표는 던진다.
 * **고르지 않은 칸은 결과에 없다.** `maybeSingle` 에 여러 줄이 오면 오류다.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const DATABASE_TS = readFileSync(join(process.cwd(), "src/types/database.ts"), "utf8").split("\n");
/** null 이 올 수 있는 칸(「표.칸」). */
export const DB_NULLABLE: ReadonlySet<string> = new Set<string>();
/** 표(뷰 포함) → 칸 이름. 시험 파일마다 한 번 읽는다. */
export const DB_COLUMNS: ReadonlyMap<string, ReadonlySet<string>> = (() => {
  const out = new Map<string, Set<string>>();
  let table = "";
  let columns: Set<string> | null = null;
  for (const line of DATABASE_TS) {
    const name = /^ {6}([a-z0-9_]+): \{$/.exec(line)?.[1];
    if (name) table = name;
    else if (/^ {8}Row: \{$/.test(line)) out.set(table, (columns = out.get(table) ?? new Set()));
    else if (/^ {8}\}/.test(line)) columns = null;
    else {
      const column = columns && /^ {10}([a-z0-9_]+)\??:/.exec(line)?.[1];
      if (column) columns!.add(column);
      if (column && /\| null\b/.test(line)) (DB_NULLABLE as Set<string>).add(`${table}.${column}`);
    }
  }
  return out;
})();

/** 마이그레이션에서 `uuid` 로 만든 칸(「표.칸」) — `database.ts` 에는 글자로만 보인다. 배열 칸은 뺀다. */
export const UUID_COLUMNS: ReadonlySet<string> = (() => {
  const out = new Set<string>();
  const dir = join(process.cwd(), "supabase/migrations");
  for (const file of readdirSync(dir).filter((name) => name.endsWith(".sql")).sort()) {
    let table = "";
    for (const line of readFileSync(join(dir, file), "utf8").split("\n")) {
      table = /^\s*(?:create table(?: if not exists)?|alter table(?: only)?(?: if exists)?)\s+(?:"?[a-z_]+"?\.)?"?([a-z0-9_]+)"?/i.exec(line)?.[1] ?? table;
      const [, column, type] = /^\s*(?:.*\badd column(?: if not exists)?\s+)?"?([a-z0-9_]+)"?\s+([a-z]+(?:\[\])?)(?![a-z(])/i.exec(line) ?? [];
      if (column && type?.toLowerCase() === "uuid" && !/uuid\s*\[\]/i.test(line)) out.add(`${table}.${column}`);
    }
  }
  return out;
})();
const IS_UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** uuid 칸에 uuid 아닌 값을 견주면 진짜 DB 는 22P02 를 낸다. */
function badUuid(table: string, ops: Ops): string | null {
  for (const [op, column, raw] of ops) {
    if (!["eq", "neq", "in"].includes(op) || !UUID_COLUMNS.has(`${table}.${String(column)}`)) continue;
    const wrong = (Array.isArray(raw) ? raw : [raw]).find((value) => !IS_UUID.test(String(value)));
    if (wrong !== undefined) return String(wrong);
  }
  return null;
}

/** 표 → 외래키(이름 · 칸 · 가리키는 표). */
const DB_LINKS: ReadonlyMap<string, readonly { column: string; name: string; to: string }[]> = (() => {
  const out = new Map<string, { column: string; name: string; to: string }[]>();
  let table = "";
  let [name, column] = ["", ""];
  for (const line of DATABASE_TS) {
    table = /^ {6}([a-z0-9_]+): \{$/.exec(line)?.[1] ?? table;
    name = /^ +foreignKeyName: "([^"]+)"/.exec(line)?.[1] ?? name;
    column = /^ +columns: \["([^"]+)"/.exec(line)?.[1] ?? column;
    const to = /^ +referencedRelation: "([^"]+)"/.exec(line)?.[1];
    if (to) out.set(table, [...(out.get(table) ?? []), { column, name, to }]);
  }
  return out;
})();

type Field = { column: string; out: string } | { fields: Field[]; inner: boolean; name: string; out: string };
/** select 글 → 고른 칸. 별칭 · JSON 길 · 형 바꾸기 · 딸린 표(`별칭:표!외래키!inner(칸)`)를 안다. */
function parseSelect(text: string): Field[] {
  const parts: string[] = [];
  let depth = 0;
  let part = "";
  for (const char of text) {
    if (char === "(") depth += 1;
    if (char === ")") depth -= 1;
    if (char === "," && depth === 0) {
      parts.push(part);
      part = "";
    } else part += char;
  }
  return [...parts, part].map((item) => item.trim()).filter(Boolean).map((item) => {
    const joined = /^(?:([A-Za-z0-9_]+):)?([a-z0-9_]+)((?:![a-z0-9_]+)*)\(([\s\S]*)\)$/.exec(item);
    if (joined) return { fields: parseSelect(joined[4]!), inner: joined[3]!.split("!").includes("inner"), name: joined[2]!, out: joined[1] ?? joined[2]! };
    const [, alias, path] = /^(?:([A-Za-z0-9_]+):(?!:))?([\s\S]+)$/.exec(item)!;
    const bare = path!.replace(/::.*$/, "");
    return { column: bare, out: alias ?? bare.split(/->>?/).at(-1)! };
  });
}
/** 딸린 표 이름 — 표 이름, 또는 외래키 칸 · 외래키 이름으로도 부를 수 있다. */
const embedTable = (table: string, name: string) => (DB_COLUMNS.has(name) ? name : (DB_LINKS.get(table)?.find((link) => link.column === name || link.name === name)?.to ?? name));
const columnsOf = (table: string) => {
  const known = DB_COLUMNS.get(table);
  if (!known) throw new Error(`fake db: database.ts 에 없는 표 — ${table}`);
  return known;
};
const missingIn = (table: string, column: string) => (column === "*" || column === "count" || columnsOf(table).has(column.replace(/->.*$/, "")) ? null : `${table}.${column}`);
function missingField(table: string, field: Field): string | null {
  if ("column" in field) return missingIn(table, field.column);
  const owner = embedTable(table, field.name);
  columnsOf(owner);
  return field.fields.map((item) => missingField(owner, item)).find(Boolean) ?? null;
}
type Ops = readonly [string, ...unknown[]][];
/** 이 호출이 고른 것 — 안 골랐으면 null. */
const selected = (ops: Ops) => {
  const op = ops.find(([name]) => name === "select");
  return op ? parseSelect(String(op[1] ?? "*")) : null;
};
const COLUMN_OPS = new Set(["eq", "neq", "is", "in", "gt", "gte", "lt", "lte", "not", "order", "ilike", "like", "contains", "overlaps"]);
/** 호출 하나에서 없는 칸(「표.칸」). 모르는 표는 던진다. 거르기 · 정렬의 앞말은 select 의 별칭일 수도 있다. */
function badColumnsIn(table: string, ops: Ops): string[] {
  const fields = selected(ops) ?? [];
  const ownerOf = (name: string) => {
    const embed = fields.find((field) => "fields" in field && (field.out === name || field.name === name));
    return embedTable(table, embed && "fields" in embed ? embed.name : name);
  };
  const check = (raw: string, base = table) => {
    const [, owner, column] = /^([A-Za-z0-9_]+)(?:\.|\()([a-z0-9_]+)\)?(?:->.*)?$/.exec(raw) ?? [];
    return owner ? missingIn(ownerOf(owner), column!) : missingIn(base, raw);
  };
  const missing = fields.map((field) => missingField(table, field));
  for (const [op, ...args] of ops) {
    const options = args.at(-1) as { foreignTable?: string; referencedTable?: string } | undefined;
    const other = typeof options === "object" ? (options?.referencedTable ?? options?.foreignTable) : undefined;
    const base = other ? ownerOf(other) : table;
    const columns = COLUMN_OPS.has(op) ? [String(args[0])] : op === "or" ? [...String(args[0]).matchAll(/(?:^|[,(])([a-z0-9_]+(?:\.(?!not\.)[a-z0-9_]+)?)\.(?:not\.)?(?:eq|neq|is|in|gt|gte|lt|lte|ilike|like)\./g)].map((hit) => hit[1]!).filter((name) => name !== "not") : [];
    missing.push(...columns.map((column) => check(column, base)));
  }
  return missing.filter((name) => name !== null);
}
/** 제 가짜 DB 를 쓰는 시험 파일용 — 지난 호출들에서 없는 칸(「표.칸」)을 모은다. */
export const missingColumnsIn = (calls: readonly { ops: Ops; table: string }[]) => [...new Set(calls.flatMap((call) => badColumnsIn(call.table, call.ops)))];

type Row = Record<string, unknown>;
type ParentOf = (table: string, name: string, row: Row) => Row | null;
function pickFields(table: string, fields: readonly Field[], row: Row, parentOf?: ParentOf): Row {
  const out: Row = {};
  for (const field of fields) {
    if ("fields" in field) {
      const parent = parentOf ? parentOf(table, field.name, row) : (row[field.out] as Row | null | undefined);
      out[field.out] = parent && !Array.isArray(parent) ? pickFields(embedTable(table, field.name), field.fields, parent, parentOf) : (parent ?? null);
    } else if (field.column === "*") Object.assign(out, row);
    else {
      const [column, ...path] = field.column.split(/->>?/) as [string, ...string[]];
      // 시험 자료에 안 적은 칸은 그대로 비워 둔다.
      if (column in row) out[field.out] = path.reduce<unknown>((value, key) => (value as Row | null | undefined)?.[key] ?? null, row[column]);
    }
  }
  return out;
}
/** 진짜처럼 — **고른 칸만** 돌려주고, `maybeSingle` 에 여러 줄이면 오류, `single` 은 한 줄이 아니면 오류. */
export function answerRows(call: { ops: Ops; table: string }, rows: readonly Row[], parentOf?: ParentOf): { data: unknown; error: null | { code: string; message: string } } {
  const fields = selected(call.ops);
  const data = rows.map((row) => (fields ? pickFields(call.table, fields, row, parentOf) : row));
  const one = call.ops.find(([name]) => name === "maybeSingle" || name === "single")?.[0];
  if (!one) return { data, error: null };
  if (data.length > 1 || (one === "single" && data.length === 0)) return { data: null, error: { code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned" } };
  return { data: data[0] ?? null, error: null };
}

export type FakeCall = { table: string; ops: [string, ...unknown[]][]; head: boolean; rls: boolean };

export const db = {
  /** 로그인한 사람(`auth.getUser`) · 계정 목록(`auth.admin.listUsers`). 읽기는 표 `auth.users` 의 호출로 남는다. */
  authUserId: null as null | string,
  authUsers: [] as { id: string; email: string }[],
  calls: [] as FakeCall[],
  /** 오류 없이 빈 줄만 온다(수는 그대로) — 이어 읽기가 끊긴 경우. */
  empty: null as null | ((call: FakeCall) => boolean),
  /** 읽기 오류 — 글자를 돌려주면 그 코드의 오류다. */
  fail: null as null | ((call: FakeCall) => boolean | string),
  /** 표가 없을 때의 `head` 읽기 — 진짜는 오류도 수도 없이 204 로 온다(본문이 없는 404). */
  lost: null as null | ((call: FakeCall) => boolean),
  maxRows: 1000,
  /** 없는 칸을 부른 자리(「표.칸」) — 비어 있어야 한다. */
  missingColumns: new Set<string>(),
  rls: {} as Record<string, (row: Row) => boolean>,
  /** 읽기만 하는 RPC 의 답 — 줄 목록이면 이어 읽기(`range`)를 따른다. */
  rpcs: {} as Record<string, (args: Row) => unknown>,
  /** uuid 칸 검사 — 자료 번호를 짧은 글자로 적은 옛 시험 파일만 끈다(`resetDb` 는 건드리지 않는다). */
  strictUuids: true,
  tables: {} as Record<string, Row[]>,
  unknownOps: new Set<string>(),
  writes: [] as string[],
};
export function resetDb() {
  db.authUserId = null;
  db.authUsers = [];
  db.calls.length = 0;
  db.empty = null;
  db.fail = null;
  db.lost = null;
  db.maxRows = 1000;
  db.missingColumns.clear();
  db.rls = {};
  db.rpcs = {};
  db.tables = {};
  db.unknownOps.clear();
  db.writes.length = 0;
}

/** 조인 — 자식 표의 어느 열이 부모 표의 어느 열을 가리키는가. */
const PARENTS: Record<string, Record<string, { from: string; to: string }>> = {
  attendance_sites: { properties: { from: "property_id", to: "id" } },
  memberships: { profiles: { from: "user_id", to: "id" } },
  project_participants: { projects: { from: "project_id", to: "id" } },
  project_sections: { projects: { from: "project_id", to: "id" } },
  staff_suggestion_references: { staff_suggestions: { from: "suggestion_id", to: "id" } },
  task_participants: { tasks: { from: "task_id", to: "id" } },
  task_updates: { tasks: { from: "task_id", to: "id" } },
};

/** 괄호 · 따옴표 밖의 쉼표에서 나눈다. */
function splitTop(text: string): string[] {
  const parts = [""];
  let [depth, quoted] = [0, false];
  for (const char of text) {
    if (char === '"') quoted = !quoted;
    else if (!quoted && char === "(") depth += 1;
    else if (!quoted && char === ")") depth -= 1;
    if (char === "," && depth === 0 && !quoted) parts.push("");
    else parts[parts.length - 1] += char;
  }
  return parts;
}
const unquoted = (value: string) => value.replace(/^"([\s\S]*)"$/, "$1");
const isTime = (value: string) => /^\d{4}-\d{2}-\d{2}T/.test(value);
/** `or()` 안의 조건 하나 — 묶음(`and(…)` · `or(…)`)도 된다. 모르는 꼴은 던진다. */
function orTest(part: string): (row: Row) => boolean {
  const group = /^(and|or)\(([\s\S]*)\)$/.exec(part);
  if (group) {
    const tests = splitTop(group[2]!).map(orTest);
    return (row) => (group[1] === "and" ? tests.every((test) => test(row)) : tests.some((test) => test(row)));
  }
  const [, col, not, op, raw] = /^([a-z_]+)\.(not\.)?(eq|gte|lt|is|in|ilike)\.([\s\S]*)$/.exec(part) ?? [];
  if (!col || !op || raw === undefined) throw new Error(`fake or(): ${part}`);
  if (op === "is") {
    if (raw !== "null") throw new Error(`fake or(): ${part}`);
    return (row) => (row[col] == null) !== Boolean(not);
  }
  const value = unquoted(raw);
  const compare = (cell: unknown) => (isTime(value) ? Date.parse(String(cell)) - Date.parse(value) : String(cell) < value ? -1 : Number(String(cell) > value));
  const list = op === "in" ? splitTop(raw.slice(1, -1)).map(unquoted) : [];
  const test = (cell: unknown) => {
    if (op === "eq") return isTime(value) ? compare(cell) === 0 : String(cell) === value;
    if (op === "gte") return compare(cell) >= 0;
    if (op === "lt") return compare(cell) < 0;
    if (op === "in") return list.includes(String(cell));
    if (!/^\*[^*%]*\*$/.test(raw)) throw new Error(`fake or(): ${part}`);
    return String(cell).toLowerCase().includes(raw.slice(1, -1).toLowerCase());
  };
  // null 과 견주면 참도 거짓도 아니다 — `not` 이어도 빠진다.
  return (row) => row[col] != null && test(row[col]) !== Boolean(not);
}

const failCode = (call: FakeCall) => {
  const code = db.fail?.(call);
  return typeof code === "string" ? code : "XX000";
};
export function fakeClient(rls: boolean) {
  const visible = (table: string) => (db.tables[table] ?? []).filter((row) => !rls || (db.rls[table]?.(row) ?? true));
  const parentOf = (table: string, name: string, row: Row) => {
    const parent = embedTable(table, name);
    const link = PARENTS[table]?.[parent];
    if (!link) throw new Error(`fake join: ${table}.${parent}`);
    return visible(parent).find((item) => item[link.to] === row[link.from]) ?? null;
  };
  const authCall = (op: string) => {
    const call: FakeCall = { head: false, ops: [[op]], rls, table: "auth.users" };
    db.calls.push(call);
    return db.fail?.(call) ? { message: "boom" } : null;
  };
  return {
    auth: {
      admin: {
        listUsers: async ({ page, perPage }: { page: number; perPage: number }) => {
          const error = authCall("listUsers");
          return { data: { users: error ? [] : db.authUsers.slice((page - 1) * perPage, page * perPage) }, error };
        },
      },
      getUser: async () => {
        const error = authCall("getUser");
        return { data: { user: error || !db.authUserId ? null : { id: db.authUserId } }, error };
      },
    },
    from(table: string) {
      if (!DB_COLUMNS.has(table)) throw new Error(`fake db: database.ts 에 없는 표 — ${table}`);
      const call: FakeCall = { head: false, ops: [], rls, table };
      db.calls.push(call);
      let rows = [...visible(table)];
      const embeds: { name: string; out: string }[] = [];
      let options: { count?: string; head?: boolean } = {};
      const orders: { col: string; dir: number }[] = [];
      let window: [number, number] | null = null;
      const cell = (row: Row, col: string) => {
        if (col.includes("->>")) {
          const [column, key] = col.split("->>") as [string, string];
          const value = (row[column] as Row | null | undefined)?.[key];
          return value == null ? null : String(value);
        }
        if (!col.includes(".")) return row[col];
        const [owner, field] = col.split(".") as [string, string];
        return parentOf(table, embeds.find((embed) => embed.out === owner)?.name ?? owner, row)?.[field];
      };
      const keep = (col: string, test: (value: unknown) => boolean) => void (rows = rows.filter((row) => test(cell(row, col))));
      const impl: Record<string, (...a: never[]) => void> = {
        select: (cols: string, opts?: { count?: string; head?: boolean }) => {
          options = opts ?? {};
          call.head = Boolean(options.head);
          for (const field of parseSelect(cols ?? "*")) {
            if (!("fields" in field)) continue;
            embeds.push(field);
            if (field.inner) rows = rows.filter((row) => parentOf(table, field.name, row));
          }
        },
        order: (col: string, opts?: { ascending?: boolean }) => void orders.push({ col, dir: (opts?.ascending ?? true) ? 1 : -1 }),
        returns: () => undefined,
        or: (filter: string) => {
          const tests = splitTop(filter).map(orTest);
          rows = rows.filter((row) => tests.some((test) => test(row)));
        },
        eq: (col: string, value: unknown) => keep(col, (v) => v === value),
        neq: (col: string, value: unknown) => keep(col, (v) => v !== value),
        is: (col: string, value: unknown) => keep(col, (v) => (value === null ? v == null : v === value)),
        like: (col: string, pattern: string) => {
          if (!/^[^%]+%$/.test(pattern)) throw new Error(`fake like(): ${pattern}`);
          keep(col, (v) => String(v).startsWith(pattern.slice(0, -1)));
        },
        in: (col: string, values: unknown[]) => keep(col, (v) => values.includes(v)),
        gt: (col: string, value: string) => keep(col, (v) => String(v) > value),
        lt: (col: string, value: string) => keep(col, (v) => v != null && (value.length > 10 ? Date.parse(String(v)) < Date.parse(value) : String(v) < value)),
        lte: (col: string, value: string) => keep(col, (v) => v != null && String(v) <= value),
        not: (col: string, op: string, value: unknown) => {
          if (op !== "eq" && op !== "is") throw new Error(`fake not(): ${op}`);
          keep(col, (v) => (value === null ? v != null : v !== value));
        },
        gte: (col: string, value: string) => keep(col, (v) => (value.length > 10 ? Date.parse(String(v)) >= Date.parse(value) : String(v) >= value)),
        range: (from: number, to: number) => void (window = [from, to]),
        limit: (count: number) => void (window = [0, count - 1]),
        maybeSingle: () => undefined,
      };
      const proxy: unknown = new Proxy({}, {
        get(_t, name: string) {
          if (name === "then") {
            return (resolve: (v: unknown) => unknown, reject: (r: unknown) => unknown) => {
              const sorted = rows
                .map((row, index) => [row, index] as const)
                .sort(([a, ai], [b, bi]) => {
                  for (const { col, dir } of orders) {
                    const [x, y] = [cell(a, col), cell(b, col)];
                    if (x === y) continue;
                    if (x == null) return 1;
                    if (y == null) return -1;
                    if (typeof x === "number" && typeof y === "number") return x < y ? -dir : dir;
                    return String(x) < String(y) ? -dir : dir;
                  }
                  return ai - bi;
                })
                .map(([row]) => row);
              const [missing] = badColumnsIn(table, call.ops);
              const paged = (window ? sorted.slice(window[0], window[1] + 1) : sorted).slice(0, db.maxRows);
              if (missing) db.missingColumns.add(missing);
              const wrongId = db.strictUuids ? badUuid(table, call.ops) : null;
              const result = wrongId !== null
                ? { count: null, data: null, error: { code: "22P02", message: `invalid input syntax for type uuid: "${wrongId}"` } }
                : missing
                ? { count: null, data: null, error: { code: "42703", message: `column ${missing} does not exist` } }
                : db.lost?.(call)
                ? { count: null, data: null, error: null, status: 204 }
                : db.fail?.(call)
                ? { count: null, data: null, error: { code: failCode(call), message: "boom" } }
                : { count: options.count ? rows.length : null, ...(options.head ? { data: null, error: null } : answerRows(call, db.empty?.(call) ? [] : paged, parentOf)) };
              return Promise.resolve(result).then(resolve, reject);
            };
          }
          if (["insert", "update", "upsert", "delete"].includes(name)) return () => (db.writes.push(`${table}.${name}`), proxy);
          return (...args: unknown[]) => {
            call.ops.push([name, ...args]);
            if (impl[name]) impl[name]!(...(args as never[]));
            else db.unknownOps.add(`${table}.${name}`);
            return proxy;
          };
        },
      });
      return proxy;
    },
    rpc: (name: string, args: Row = {}) => {
      const answer = db.rpcs[name];
      if (!answer) {
        db.writes.push(`rpc.${name}`);
        return Promise.resolve({ data: null, error: null });
      }
      const call: FakeCall = { head: false, ops: [["rpc", args]], rls, table: `rpc.${name}` };
      db.calls.push(call);
      let window: [number, number] = [0, Infinity];
      const chain = {
        order: () => chain,
        range: (from: number, to: number) => ((window = [from, to]), chain),
        then: (resolve: (v: unknown) => unknown, reject: (r: unknown) => unknown) => {
          const data = db.fail?.(call) ? null : answer(args);
          const paged = Array.isArray(data) ? data.slice(window[0], window[1] + 1).slice(0, db.maxRows) : data;
          return Promise.resolve(db.fail?.(call) ? { data: null, error: { code: "XX000", message: "boom" } } : { data: paged, error: null }).then(resolve, reject);
        },
      };
      return chain;
    },
    /** 다른 스키마의 표도 같은 규칙으로 읽는다. */
    schema: () => ({ from: (table: string) => fakeClient(rls).from(table) }),
    storage: { from: () => (db.writes.push("storage"), {}) },
  };
}
