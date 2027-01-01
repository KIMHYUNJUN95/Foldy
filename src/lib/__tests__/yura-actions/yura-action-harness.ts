import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { YuraProposalRow, YuraProposalStore } from "@/lib/ai-yura/actions/proposal-store";
import { YURA_BUNDLES } from "@/lib/ai-yura/tools/registry";
import type { YuraCardContent } from "@/lib/ai-yura/actions/proposal-model";
import { yuraWriteTool, type YuraBundle, type YuraToolWrite, type YuraWriteOutcome } from "@/lib/ai-yura/tools/types";

/** 유라 확인 카드 시험의 공용 준비 — 시험에서만 등록하는 가짜 쓰기 도구 · 제안 저장소 둘(메모리 · 진짜 SQL). */

export const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
export const ORG_B = "bbbbbbbb-0000-4000-8000-000000000002";
export const ANNA = "a1a1a1a1-0000-4000-8000-00000000000a";
export const BEN = "b1b1b1b1-0000-4000-8000-00000000000b";
export const CHAT = "c0c0c0c0-0000-4000-8000-000000000001";

/** 가짜 업무 — 값 하나(due)와 여러 건(rows). 시험이 결과를 바꿔 끼운다. */
export const world = {
  calls: [] as string[],
  /** 카드에 덮어쓸 칸. */
  card: {} as Partial<YuraCardContent>,
  due: "2027-01-02",
  execute: null as null | (() => Promise<YuraWriteOutcome>),
  gone: false,
  /** 카드를 만들 때 걸리는 도구만의 까닭. */
  refuse: null as null | string,
  undo: null as null | (() => Promise<YuraWriteOutcome>),
};
export const resetWorld = () => Object.assign(world, { calls: [], card: {}, due: "2027-01-02", execute: null, gone: false, refuse: null, undo: null });

const write = (name: string, over: Partial<YuraToolWrite> = {}): YuraToolWrite => ({
  execute: async (input, ctx) => {
    world.calls.push(`${name}:${String(input.title)}`);
    if (world.execute) return world.execute();
    return { ok: true, undo: { by: name, proposal: ctx.proposalId } };
  },
  parse: ({ title }) => (typeof title === "string" && title.trim() ? { title: title.trim() } : null),
  prepare: async (input) =>
    world.gone || world.refuse
      ? world.refuse ? { error: "failed", ok: false, why: world.refuse } : { error: "not_found", ok: false }
      : {
          before: { due: world.due },
          card: {
            body: name === "demo_send" ? { editable: true, maxLength: 50, text: String(input.title) } : undefined,
            copy: name,
            fields: [{ label: "due", log: true, value: { t: "date", v: world.due } }, { label: "title", value: { t: "text", v: String(input.title) } }],
            notify: { kind: "none" },
            table: { columns: ["who", "before", "after"], rows: [{ after: { t: "text", v: "new" }, before: { t: "date", v: world.due }, id: "1", label: { t: "text", v: "one" } }] },
            ...world.card,
          },
          ok: true,
        },
  press: "tap",
  undo: async (data) => {
    world.calls.push(`undo:${JSON.stringify(data)}`);
    return world.undo ? world.undo() : { ok: true };
  },
  ...over,
});
const tool = (name: string, risk: "low" | "medium" | "high", spec: YuraToolWrite = write(name)) =>
  yuraWriteTool({
    action: `src/lib/demo.ts#${name}`,
    capability: ["ops_admin.access"],
    description: `${name}.`,
    guard: "in-action",
    input_schema: { additionalProperties: false, properties: { title: { type: "string" } }, required: ["title"], type: "object" },
    name,
    outside: risk === "high" ? "guest" : "none",
    permissionSource: "session",
    risk,
    secretOutput: false,
    write: spec,
  });
export const DEMO: YuraBundle = {
  anyCapability: [],
  defaultLevel: "high",
  featureKey: "tasks",
  key: "demo",
  keywords: { en: ["demo"], ja: [], ko: ["데모"] },
  summary: "Demo.",
  surfaces: ["admin", "mobile"],
  tools: [
    tool("demo_create", "low"),
    tool("demo_assign", "medium", write("demo_assign", { press: "hold" })),
    tool("demo_send", "high", write("demo_send", { editText: (input, text) => ({ ...input, title: text }), undo: undefined })),
  ],
};
export const BUNDLES = [YURA_BUNDLES[0], DEMO];

export type StoreKit = {
  store: (org?: string, user?: string) => YuraProposalStore;
  /** 답 하나 + 제안(채팅이 저장하는 길). */
  turn: (draft: Record<string, unknown>) => Promise<YuraProposalRow>;
  row: (id: string) => Promise<YuraProposalRow>;
  /** 시계를 돌리는 대신 줄의 시각을 옮긴다. */
  patch: (id: string, columns: Record<string, string>) => Promise<void>;
  reset: () => Promise<void>;
};

const minutes = (n: number) => new Date(Date.now() + n * 60_000).toISOString();

/** SQL(202702160101)과 같은 규칙의 메모리 저장소 — PGlite 가 없는 곳(CI)에서도 틀의 시험이 돈다. 규칙 자체는 SQL 시험이 본다. */
export function memoryKit(): StoreKit {
  let rows: YuraProposalRow[] = [];
  const add = (org: string, user: string, message: string, draft: Record<string, unknown>) => {
    const closed = rows.find((r) => r.status === "pending");
    const row = {
      claimed_at: null, conversation_id: CHAT, created_at: new Date().toISOString(), expires_at: minutes(draft.risk === "high" ? 5 : 10), finished_at: null, id: crypto.randomUUID(), message_id: message,
      organization_id: org, reason: null, replaced_by: null, result: null, reviewed_hash: null, status: "pending", undo_data: null, undo_until: null, user_id: user, ...structuredClone(draft),
    } as unknown as YuraProposalRow;
    if (closed) {
      const late = Date.parse(closed.expires_at) <= Date.now();
      Object.assign(closed, late ? { status: "expired" } : { reason: "new_card", replaced_by: row.id, status: "cancelled" });
    }
    rows.push(row);
    return { closed_id: closed?.status === "cancelled" ? closed.id : null, proposal: structuredClone(row) };
  };
  return {
    patch: async (id, columns) => void Object.assign(rows.find((r) => r.id === id)!, columns),
    reset: async () => void (rows = []),
    row: async (id) => structuredClone(rows.find((r) => r.id === id)!),
    store: (org = ORG, user = ANNA) => {
      const own = (id: string) => rows.find((r) => r.id === id && r.organization_id === org && r.user_id === user);
      const out = (row: YuraProposalRow) => structuredClone(row);
      return {
        cancel: async (id) => {
          const row = own(id);
          if (row?.status !== "pending") return null;
          return out(Object.assign(row, { status: "cancelled" }));
        },
        claim: async (id, action, hash) => {
          const row = own(id);
          const ok = action === "undo" ? row && ["executed", "partial"].includes(row.status) && row.undo_until && Date.parse(row.undo_until) > Date.now()
            : row && row.status === "pending" && Date.parse(row.expires_at) > Date.now() && row.input_hash === hash && (row.risk !== "high" || row.reviewed_hash === row.input_hash);
          return ok ? out(Object.assign(row!, { claimed_at: new Date().toISOString(), status: action === "undo" ? "undoing" : "executing" })) : null;
        },
        elsewhere: async (id) => rows.some((r) => r.id === id && r.user_id === user && r.organization_id !== org),
        finish: async (id, end) => {
          const row = own(id);
          if (!row || !["executing", "undoing"].includes(row.status)) return null;
          const first = row.status === "executing";
          return out(Object.assign(row, { finished_at: row.finished_at ?? new Date().toISOString(), reason: end.reason, result: end.result, status: end.status }, first ? { undo_data: end.undo ?? null, undo_until: end.undo != null && ["executed", "partial"].includes(end.status) ? minutes(10) : null } : {}));
        },
        load: async (id) => (own(id) ? out(own(id)!) : null),
        replace: async (id, kind, draft) => {
          const row = own(id);
          if (!row || row.replaced_by) return null;
          const late = Date.parse(row.expires_at) <= Date.now();
          if (kind === "changed" && row.status === "pending" && !late) Object.assign(row, { reason: "changed", status: "failed" });
          else if (kind === "recheck" && row.status === "pending" && late) row.status = "expired";
          else if (!(kind === "recheck" && (row.status === "expired" || (row.status === "failed" && ["failed", "send_failed", "company_changed"].includes(row.reason ?? ""))))) return null;
          const made = add(org, user, row.message_id, draft as never);
          row.replaced_by = made.proposal.id;
          return made;
        },
        review: async (id, hash, next) => {
          const row = own(id);
          if (row?.status !== "pending" || row.input_hash !== hash) return null;
          return out(Object.assign(row, structuredClone(next), { reviewed_hash: next.input_hash }));
        },
      };
    },
    turn: async (draft) => add(ORG, ANNA, crypto.randomUUID(), draft).proposal,
  };
}

const read = (name: string) => readFileSync(join(process.cwd(), "supabase/migrations", name), "utf8");
const pick = (file: string, pattern: RegExp) => read(file).match(pattern)![0];
const tableOf = (name: string) => pick("202701250101_yura_chat_y1.sql", new RegExp(`create table if not exists public\\.${name} \\([\\s\\S]*?\\n\\);`));
type Pg = { exec: (sql: string) => Promise<unknown>; query: <T>(sql: string, params?: unknown[]) => Promise<{ rows: T[] }> };

/** supabase-js 가 이 표에 쓰는 만큼만 흉내 낸 어댑터 — SQL · 권한(service_role)은 진짜다. */
function serviceClient(db: Pg) {
  const run = async <T,>(sql: string, params: unknown[]) => {
    await db.exec("set role service_role");
    try {
      return { data: (await db.query<T>(sql, params)).rows, error: null };
    } catch (error) {
      return { data: null, error: { code: (error as { code?: string }).code ?? "x" } };
    } finally {
      await db.exec("reset role");
    }
  };
  const lit = (value: unknown) => (value !== null && typeof value === "object" ? JSON.stringify(value) : value);
  return {
    from: (table: string) => {
      let columns = "*";
      let patch: Record<string, unknown> | null = null;
      const params: unknown[] = [];
      const where: string[] = [];
      const api = {
        eq: (column: string, value: unknown) => (where.push(`${column} = $${params.push(value)}`), api),
        gt: (column: string, value: unknown) => (where.push(`${column} > $${params.push(value)}`), api),
        maybeSingle: async () => {
          const set = patch ? Object.entries(patch).map(([key, value]) => `${key} = $${params.push(lit(value))}`) : [];
          const sql = patch ? `update public.${table} set ${set.join(", ")} where ${where.join(" and ")} returning ${columns}` : `select ${columns} from public.${table} where ${where.join(" and ")}`;
          const { data, error } = await run(sql, params);
          return { data: data?.[0] ?? null, error };
        },
        select: (list: string) => ((columns = list), api),
        update: (value: Record<string, unknown>) => ((patch = value), api),
      };
      return api;
    },
    rpc: async (name: string, args: Record<string, unknown>) => {
      const keys = Object.keys(args);
      const { data, error } = await run<{ r: unknown }>(`select public.${name}(${keys.map((key, i) => `${key} => $${i + 1}`).join(", ")}) as r`, keys.map((key) => lit(args[key])));
      return { data: data?.[0]?.r ?? null, error };
    },
  };
}

export async function pgliteKit(dir: string): Promise<StoreKit> {
  const { yuraProposalStore } = await import("@/lib/ai-yura/actions/proposal-store");
  const { PGlite } = await import(pathToFileURL(join(dir, "node_modules/@electric-sql/pglite/dist/index.js")).href);
  const db = new PGlite() as Pg;
  const functionOf = (file: string, name: string) => pick(file, new RegExp(`create or replace function public\\.${name}\\([^)]*\\)[\\s\\S]*?as (\\$\\w*\\$)[\\s\\S]*?\\1;`));
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create schema cron;
    create table cron.job (jobname text primary key, schedule text, command text);
    create function cron.schedule(text, text, text) returns bigint language sql as $f$ insert into cron.job values ($1, $2, $3); select 1::bigint $f$;
    create function cron.unschedule(text) returns boolean language sql as $f$ select true $f$;
    grant usage on schema public, auth to service_role;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql as $f$ select null::uuid $f$;
    create table public.organizations (id uuid primary key);
    create function public.selected_organization_ids() returns uuid[] language sql as $f$ select '{}'::uuid[] $f$;
    create table public.ai_runs (id uuid primary key, organization_id uuid, unique (id, organization_id));
    ${functionOf("202605090001_initial_foundation.sql", "set_updated_at")}
    ${functionOf("202610280002_security_hardening.sql", "forbid_organization_id_change")}
    ${tableOf("yura_conversations")} ${tableOf("yura_messages")}
    grant select, update (title) on public.yura_conversations to service_role;
    grant select, insert on public.yura_messages to service_role;
    insert into public.organizations values ('${ORG}'), ('${ORG_B}'); insert into auth.users values ('${ANNA}'), ('${BEN}');
  `);
  await db.exec(read("202702160101_yura_action_proposals.sql"));
  const client = serviceClient(db);
  const iso = (row: YuraProposalRow) => JSON.parse(JSON.stringify(row)) as YuraProposalRow;
  return {
    patch: async (id, columns) => {
      const keys = Object.keys(columns);
      await db.query(`update public.yura_action_proposals set ${keys.map((key, i) => `${key} = $${i + 2}`).join(", ")} where id = $1`, [id, ...Object.values(columns)]);
    },
    reset: async () => void (await db.exec(`delete from public.yura_conversations; insert into public.yura_conversations (id, organization_id, user_id) values ('${CHAT}', '${ORG}', '${ANNA}')`)),
    row: async (id) => iso((await db.query<YuraProposalRow>("select * from public.yura_action_proposals where id = $1", [id])).rows[0]),
    store: (org = ORG, user = ANNA) => yuraProposalStore(client as never, { organizationId: org, userId: user }),
    turn: async (draft) => {
      const { data, error } = await client.rpc("yura_turn_with_proposal", { p_ai_run: null, p_answer: "답", p_context: null, p_conversation: CHAT, p_evidence: [], p_org: ORG, p_proposal: draft, p_question: "질문", p_user: ANNA });
      if (error) throw new Error(error.code);
      return (data as { proposal: YuraProposalRow }).proposal;
    },
  };
}
