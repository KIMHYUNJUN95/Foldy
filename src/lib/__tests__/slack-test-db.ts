/**
 * Slack 연동 시험용 메모리 DB — service 클라이언트의 모양(from · rpc)만 흉내 낸다.
 * 표: organization_integrations · organization_slack_targets · organization_secret_refs(+ 비밀 값).
 * 부분 유니크 두 개(회사 · 공급자 · 용도 / Slack 팀)는 23505 로 흉내 낸다. 시험 파일이 아니라 도우미(*.test.ts 아님).
 * upsert `ignoreDuplicates` = 충돌 줄은 그대로 두고 결과에서 뺌(ON CONFLICT DO NOTHING), `order` = 실제로 정렬(null 은 뒤).
 * 다른 rpc 는 `rpcHandlers` 에 시험이 직접 넣는다(없으면 PGRST202).
 */

type Row = Record<string, unknown>;
type Filter = (row: Row) => boolean;

export type FakeDb = ReturnType<typeof createFakeSlackDb>;

export function createFakeSlackDb() {
  const tables: Record<string, Row[]> = {
    organization_integrations: [],
    organization_slack_targets: [],
    organization_secret_refs: [],
  };
  const secrets = new Map<string, string>(); // `${org}|${purpose}` → 값
  const failTables = new Set<string>();
  const failRpc = new Set<string>();
  const failWrites = new Set<string>(); // 이 표의 쓰기(update · insert · upsert · delete)만 실패
  const writeErrors = new Map<string, { code: string; message: string }>(); // 이 표의 쓰기가 이 오류로 실패(유니크 23505 흉내)
  const calls: string[] = [];
  const rpcHandlers = new Map<string, (args: Record<string, unknown>) => { data: unknown; error: { code: string; message: string } | null }>();
  let seq = 0;

  function uniqueViolation(table: string, candidate: Row, ignore?: Row): boolean {
    if (table !== "organization_integrations") return false;
    const live = (r: Row) => r.status !== "disconnected";
    if (!live(candidate)) return false;
    return tables[table].some(
      (r) =>
        r !== ignore &&
        live(r) &&
        ((r.organization_id === candidate.organization_id && r.provider === candidate.provider && r.purpose === candidate.purpose) ||
          (candidate.provider === "slack" &&
            r.provider === "slack" &&
            r.purpose === "workspace" &&
            candidate.purpose === "workspace" &&
            candidate.external_account_id != null &&
            r.external_account_id === candidate.external_account_id)),
    );
  }

  function builder(table: string) {
    const filters: Filter[] = [];
    let op: "select" | "update" | "insert" | "upsert" | "delete" = "select";
    let payload: Row | Row[] | null = null;
    let conflict: string[] = [];
    let ignoreDuplicates = false;
    const orders: Array<{ column: string; ascending: boolean }> = [];
    let single: "single" | "maybe" | null = null;
    let limitN: number | null = null;

    const run = (): { data: unknown; error: { code: string; message: string } | null } => {
      calls.push(`${table}.${op}`);
      if (failTables.has(table)) return { data: null, error: { code: "XX000", message: "boom" } };
      if (op !== "select" && failWrites.has(table)) return { data: null, error: { code: "XX000", message: "write boom" } };
      if (op !== "select" && writeErrors.has(table)) return { data: null, error: writeErrors.get(table)! };
      const rows = tables[table];
      if (!rows) return { data: null, error: { code: "42P01", message: "missing" } };
      const match = (r: Row) => filters.every((f) => f(r));
      let result: Row[] = [];
      if (op === "select") result = rows.filter(match);
      if (op === "update") {
        for (const r of rows.filter(match)) {
          const next = { ...r, ...(payload as Row) };
          if (uniqueViolation(table, next, r)) return { data: null, error: { code: "23505", message: "duplicate" } };
          Object.assign(r, payload as Row);
          result.push(r);
        }
      }
      if (op === "insert" || op === "upsert") {
        for (const raw of Array.isArray(payload) ? payload : [payload as Row]) {
          const existing =
            op === "upsert" && conflict.length > 0 ? rows.find((r) => conflict.every((c) => r[c] === raw[c])) : undefined;
          if (existing && ignoreDuplicates) continue;
          if (existing) {
            Object.assign(existing, raw);
            result.push(existing);
            continue;
          }
          const row: Row = { id: `id-${++seq}`, ...defaults(table), ...raw };
          if (uniqueViolation(table, row)) return { data: null, error: { code: "23505", message: "duplicate" } };
          rows.push(row);
          result.push(row);
        }
      }
      if (op === "delete") {
        result = rows.filter(match);
        tables[table] = rows.filter((r) => !match(r));
      }
      if (orders.length > 0) {
        result = [...result].sort((a, b) => {
          for (const { column, ascending } of orders) {
            const x = a[column];
            const y = b[column];
            if (x === y) continue;
            if (x == null) return 1;
            if (y == null) return -1;
            return (x < y ? -1 : 1) * (ascending ? 1 : -1);
          }
          return 0;
        });
      }
      if (limitN !== null) result = result.slice(0, limitN);
      if (single) {
        if (result.length === 0) return single === "maybe" ? { data: null, error: null } : { data: null, error: { code: "PGRST116", message: "none" } };
        return { data: { ...result[0] }, error: null };
      }
      return { data: result.map((r) => ({ ...r })), error: null };
    };

    const node: Record<string, unknown> = {
      select: () => node,
      insert: (p: Row | Row[]) => ((op = "insert"), (payload = p), node),
      upsert: (p: Row | Row[], opts?: { onConflict?: string; ignoreDuplicates?: boolean }) => (
        (op = "upsert"),
        (payload = p),
        (ignoreDuplicates = opts?.ignoreDuplicates === true),
        (conflict = (opts?.onConflict ?? "").split(",").map((s) => s.trim()).filter(Boolean)),
        node
      ),
      update: (p: Row) => ((op = "update"), (payload = p), node),
      delete: () => ((op = "delete"), node),
      eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), node),
      neq: (c: string, v: unknown) => (filters.push((r) => r[c] !== v), node),
      gt: (c: string, v: string | number) => (filters.push((r) => r[c] != null && (r[c] as string | number) > v), node),
      lte: (c: string, v: string | number) => (filters.push((r) => r[c] != null && (r[c] as string | number) <= v), node),
      in: (c: string, v: unknown[]) => (filters.push((r) => v.includes(r[c])), node),
      like: (c: string, pattern: string) => {
        const re = new RegExp(`^${pattern.replace(/[.]/g, "\\.").replace(/%/g, ".*")}$`);
        filters.push((r) => typeof r[c] === "string" && re.test(r[c] as string));
        return node;
      },
      order: (column: string, opts?: { ascending?: boolean }) => (orders.push({ column, ascending: opts?.ascending !== false }), node),
      limit: (n: number) => ((limitN = n), node),
      maybeSingle: () => ((single = "maybe"), node),
      single: () => ((single = "single"), node),
      then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) => Promise.resolve(run()).then(resolve, reject),
    };
    return node;
  }

  function defaults(table: string): Row {
    if (table === "organization_slack_targets")
      return { channel_id: null, channel_name: null, is_private: false, enabled: true, status: "unchecked", last_success_at: null, last_error_at: null, last_error_code: null };
    if (table === "organization_integrations")
      return { status: "connected", scopes: [], metadata: {}, last_success_at: null, last_error_at: null, last_error_code: null, external_account_id: null };
    if (table === "notification_slack_queue")
      return { payload: {}, href: null, status: "queued", attempts: 0, next_attempt_at: "2026-12-15T01:00:00.000Z", locked_at: null, last_error: null, sent_at: null, created_at: "2026-12-15T01:00:00.000Z" };
    return {};
  }

  async function rpc(name: string, args: Record<string, unknown>) {
    calls.push(`rpc.${name}`);
    if (failRpc.has(name)) return { data: null, error: { code: "XX000", message: "rpc boom" } };
    const key = `${args.p_organization_id}|${args.p_purpose}`;
    if (name === "write_org_secret") {
      if (!args.p_secret) return { data: null, error: { code: "22023", message: "empty_secret" } };
      secrets.set(key, String(args.p_secret));
      const refs = tables.organization_secret_refs;
      const ref = refs.find((r) => r.organization_id === args.p_organization_id && r.purpose === args.p_purpose);
      const next = { organization_id: args.p_organization_id, purpose: args.p_purpose, last4: args.p_last4, updated_by: args.p_actor, updated_at: "2026-12-02T00:00:00Z" };
      if (ref) Object.assign(ref, next);
      else refs.push(next);
      return { data: "vault-id", error: null };
    }
    if (name === "read_org_secret") return { data: secrets.get(key) ?? null, error: null };
    if (name === "delete_org_secret") {
      const had = secrets.delete(key);
      tables.organization_secret_refs = tables.organization_secret_refs.filter(
        (r) => !(r.organization_id === args.p_organization_id && r.purpose === args.p_purpose),
      );
      return { data: had, error: null };
    }
    const handler = rpcHandlers.get(name);
    if (handler) return handler(args);
    return { data: null, error: { code: "PGRST202", message: "no function" } };
  }

  const client = { from: (table: string) => builder(table), rpc };

  return {
    client,
    tables,
    secrets,
    failTables,
    failRpc,
    failWrites,
    writeErrors,
    calls,
    rpcHandlers,
    putSecret(org: string, purpose: string, value: string) {
      secrets.set(`${org}|${purpose}`, value);
      tables.organization_secret_refs.push({ organization_id: org, purpose, last4: value.slice(-4), updated_at: "2026-12-01T00:00:00Z" });
    },
    reset() {
      for (const name of Object.keys(tables)) tables[name] = [];
      secrets.clear();
      failTables.clear();
      failRpc.clear();
      failWrites.clear();
      writeErrors.clear();
      calls.length = 0;
    },
  };
}

/** Slack Web API · 웹훅 fetch 목. 호출을 모두 기록하고, 메서드마다 응답을 정한다. */
export function createSlackFetchMock() {
  const requests: Array<{ url: string; method: string; headers: Record<string, string>; body: string }> = [];
  const apiReplies = new Map<string, Array<{ status?: number; json: Record<string, unknown> }>>();
  const webhookReplies: Array<{ status: number; text: string }> = [];

  const fetchMock = async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const headers = Object.fromEntries(Object.entries((init?.headers as Record<string, string>) ?? {}));
    const body = typeof init?.body === "string" ? init.body : init?.body ? String(init.body) : "";
    requests.push({ url, method: init?.method ?? "GET", headers, body });
    if (url.startsWith("https://slack.com/api/")) {
      const method = url.slice("https://slack.com/api/".length).split("?")[0];
      const queue = apiReplies.get(method) ?? [];
      const reply = queue.length > 1 ? queue.shift()! : (queue[0] ?? { json: { ok: true } });
      return new Response(JSON.stringify(reply.json), { status: reply.status ?? 200, headers: { "content-type": "application/json" } });
    }
    const reply = webhookReplies.length > 1 ? webhookReplies.shift()! : (webhookReplies[0] ?? { status: 200, text: "ok" });
    return new Response(reply.text, { status: reply.status });
  };

  return {
    fetchMock,
    requests,
    api(method: string, json: Record<string, unknown>, status?: number) {
      const queue = apiReplies.get(method) ?? [];
      queue.push({ json, status });
      apiReplies.set(method, queue);
    },
    webhook(status: number, text = status === 200 ? "ok" : "error") {
      webhookReplies.push({ status, text });
    },
    reset() {
      requests.length = 0;
      apiReplies.clear();
      webhookReplies.length = 0;
    },
    /** Slack API 로 간 요청의 form 값(application/x-www-form-urlencoded). */
    form(index: number) {
      return Object.fromEntries(new URLSearchParams(requests[index].body));
    },
  };
}
