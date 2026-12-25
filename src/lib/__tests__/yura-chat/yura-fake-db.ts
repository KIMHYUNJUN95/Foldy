/**
 * 유라 로더 시험용 가짜 DB(할 일 · 프로젝트 · 제안함) — 화면 본체를 대역하지 않고 그 아래만 바꾼다.
 * 쓰기 · RPC · 저장소 호출은 `writes` 에 남고, 모르는 연산은 `unknownOps` 에 남는다(둘 다 비어 있어야 한다).
 */
export type FakeCall = { table: string; ops: [string, ...unknown[]][]; head: boolean; rls: boolean };
type Row = Record<string, unknown>;

export const db = {
  /** 로그인한 사람(`auth.getUser`) · 계정 목록(`auth.admin.listUsers`). 읽기는 표 `auth.users` 의 호출로 남는다. */
  authUserId: null as null | string,
  authUsers: [] as { id: string; email: string }[],
  calls: [] as FakeCall[],
  /** 오류 없이 빈 줄만 온다(수는 그대로) — 이어 읽기가 끊긴 경우. */
  empty: null as null | ((call: FakeCall) => boolean),
  fail: null as null | ((call: FakeCall) => boolean),
  maxRows: 1000,
  rls: {} as Record<string, (row: Row) => boolean>,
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
  db.maxRows = 1000;
  db.rls = {};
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

export function fakeClient(rls: boolean) {
  const visible = (table: string) => (db.tables[table] ?? []).filter((row) => !rls || (db.rls[table]?.(row) ?? true));
  const parentOf = (table: string, parent: string, row: Row) => {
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
      const call: FakeCall = { head: false, ops: [], rls, table };
      db.calls.push(call);
      let rows = [...visible(table)];
      let single = false;
      let embeds: string[] = [];
      let options: { count?: string; head?: boolean } = {};
      const orders: { col: string; dir: number }[] = [];
      let window: [number, number] | null = null;
      const cell = (row: Row, col: string) => {
        if (!col.includes(".")) return row[col];
        const [parent, field] = col.split(".") as [string, string];
        return parentOf(table, parent, row)?.[field];
      };
      const keep = (col: string, test: (value: unknown) => boolean) => void (rows = rows.filter((row) => test(cell(row, col))));
      const impl: Record<string, (...a: never[]) => void> = {
        select: (cols: string, opts?: { count?: string; head?: boolean }) => {
          options = opts ?? {};
          call.head = Boolean(options.head);
          for (const [, name, inner] of (cols ?? "").matchAll(/([a-z_]+)(!inner)?\(/g)) {
            embeds = [...embeds, name!];
            if (inner) rows = rows.filter((row) => parentOf(table, name!, row));
          }
        },
        order: (col: string, opts?: { ascending?: boolean }) => void orders.push({ col, dir: (opts?.ascending ?? true) ? 1 : -1 }),
        returns: () => undefined,
        or: (filter: string) => {
          // 꺼진 기능의 알림을 빼는 조건(알림 목록 · 안 읽은 수).
          const hidden = /^source_type\.is\.null,source_type\.not\.in\.\(([a-z_,]+)\)$/.exec(filter)?.[1]?.split(",");
          if (hidden) return void (rows = rows.filter((row) => row.source_type == null || !hidden.includes(String(row.source_type))));
          // 퇴근을 안 찍고 넘어간 근무(넘어간 것 + 오늘보다 앞날의 열린 것).
          const missed = /^status\.eq\.abandoned,and\(status\.eq\.open,operating_date\.lt\.([\d-]+)\)$/.exec(filter)?.[1];
          if (missed) return void (rows = rows.filter((row) => row.status === "abandoned" || (row.status === "open" && String(row.operating_date) < missed)));
          const tests = filter.split(",").map((part) => {
            const [, col, op, value] = /^([a-z_]+)\.(eq|gte)\.(.+)$/.exec(part) ?? [];
            if (!col || !value) throw new Error(`fake or(): ${filter}`);
            return (row: Row) => (op === "eq" ? row[col] === value : row[col] != null && Date.parse(String(row[col])) >= Date.parse(value));
          });
          rows = rows.filter((row) => tests.some((test) => test(row)));
        },
        eq: (col: string, value: unknown) => keep(col, (v) => v === value),
        neq: (col: string, value: unknown) => keep(col, (v) => v !== value),
        is: (col: string, value: unknown) => keep(col, (v) => (value === null ? v == null : v === value)),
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
        maybeSingle: () => void (single = true),
      };
      const proxy: unknown = new Proxy({}, {
        get(_t, name: string) {
          if (name === "then") {
            return (resolve: (v: unknown) => unknown, reject: (r: unknown) => unknown) => {
              const sorted = rows
                .map((row, index) => [row, index] as const)
                .sort(([a, ai], [b, bi]) => {
                  for (const { col, dir } of orders) {
                    const [x, y] = [a[col], b[col]];
                    if (x === y) continue;
                    if (x == null) return 1;
                    if (y == null) return -1;
                    if (typeof x === "number" && typeof y === "number") return x < y ? -dir : dir;
                    return String(x) < String(y) ? -dir : dir;
                  }
                  return ai - bi;
                })
                .map(([row]) => (embeds.length > 0 ? { ...row, ...Object.fromEntries(embeds.map((parent) => [parent, parentOf(table, parent, row)])) } : row));
              const paged = (window ? sorted.slice(window[0], window[1] + 1) : sorted).slice(0, db.maxRows);
              const result = db.fail?.(call)
                ? { count: null, data: null, error: { code: "XX000", message: "boom" } }
                : { count: options.count ? rows.length : null, data: options.head ? null : single ? (paged[0] ?? null) : db.empty?.(call) ? [] : paged, error: null };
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
    rpc: (name: string) => (db.writes.push(`rpc.${name}`), Promise.resolve({ data: null, error: null })),
    storage: { from: () => (db.writes.push("storage"), {}) },
  };
}
