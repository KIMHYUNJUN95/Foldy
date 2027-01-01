import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { YURA_FAIL_REASONS, YURA_PROPOSAL_MINUTES, YURA_PROPOSAL_STATUSES, YURA_UNDO_MINUTES } from "@/lib/ai-yura/actions/proposal-model";

vi.mock("server-only", () => ({}));

/**
 * 유라 확인 카드의 제안 표(202702160101) · 활동 로그 via 칸(202702160102) — 파일 검사 + 실제 Postgres(PGlite)의 역할별 읽기 · 쓰기. 문서 51c §3 · §6-3.
 *   FOLDY_PGLITE_DIR=/path/to/pglite-install npx vitest run src/lib/__tests__/yura-actions
 */

const read = (name: string) => readFileSync(join(process.cwd(), "supabase/migrations", name), "utf8");
const SQL = read("202702160101_yura_action_proposals.sql");
const VIA_SQL = read("202702160102_audit_logs_via.sql");
const code = (sql: string) => sql.replace(/--.*$/gm, "");
const PGLITE_DIR = process.env.FOLDY_PGLITE_DIR;

function functionFrom(file: string, name: string): string {
  const found = read(file).match(new RegExp(`create or replace function public\\.${name}\\([^)]*\\)[\\s\\S]*?as (\\$\\w*\\$)[\\s\\S]*?\\1;`));
  if (!found) throw new Error(`${name} not found in ${file}`);
  return found[0];
}
function tableFrom(file: string, name: string): string {
  const found = read(file).match(new RegExp(`create table if not exists public\\.${name} \\([\\s\\S]*?\\n\\);`));
  if (!found) throw new Error(`${name} not found in ${file}`);
  return found[0];
}
const quoted = (text: string | undefined) => (text?.match(/'(\w+)'/g) ?? []).map((item) => item.slice(1, -1));

describe("제안 표 — 파일", () => {
  it("상태 · 까닭 · 시간이 앱과 같다", () => {
    expect(quoted(code(SQL).match(/check \(status in \(([^)]*)\)\)/)?.[1])).toEqual([...YURA_PROPOSAL_STATUSES]);
    expect(quoted(code(SQL).match(/reason in \(([^)]*)\)/)?.[1])).toEqual([...YURA_FAIL_REASONS]);
    expect(SQL).toContain(`case when v_risk = 'high' then interval '${YURA_PROPOSAL_MINUTES.high} minutes' else interval '${YURA_PROPOSAL_MINUTES.low} minutes' end`);
    expect(YURA_PROPOSAL_MINUTES.medium).toBe(YURA_PROPOSAL_MINUTES.low);
    expect(SQL).toContain(`now() + interval '${YURA_UNDO_MINUTES} minutes'`);
  });
  it("회사 데이터를 넣지 않고 넓은 권한을 주지 않는다", () => {
    for (const sql of [SQL, VIA_SQL]) expect(code(sql)).not.toMatch(/grant all|security definer|to anon/i);
  });
  it("활동 로그의 새 칸은 기본값이 없다(모든 줄을 다시 쓰지 않고, 옛 앱의 넣기가 그대로 된다)", () => {
    expect(code(VIA_SQL)).toMatch(/add column if not exists via text,/);
    expect(code(VIA_SQL)).not.toMatch(/not null|default|update public/i);
  });
});

type Rows<T> = { affectedRows?: number; rows: T[] };
type Db = { exec: (sql: string) => Promise<unknown>; query: <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<Rows<T>> };
const A = "aaaaaaaa-0000-4000-8000-000000000001";
const B = "bbbbbbbb-0000-4000-8000-000000000002";
const ANNA = "a1a1a1a1-0000-4000-8000-00000000000a";
const BEN = "b1b1b1b1-0000-4000-8000-00000000000b";
const CHAT = "c0c0c0c0-0000-4000-8000-000000000001";
const CHAT2 = "c0c0c0c0-0000-4000-8000-000000000002";
const T = "public.yura_action_proposals";
const CHATS = "202701250101_yura_chat_y1.sql";

const schema = () => `
  create role anon; create role authenticated; create role service_role bypassrls;
  create schema auth; create schema cron;
  create table cron.job (jobname text primary key, schedule text, command text);
  create function cron.schedule(text, text, text) returns bigint language sql as $f$ insert into cron.job values ($1, $2, $3) on conflict (jobname) do update set schedule = $2, command = $3; select 1::bigint $f$;
  create function cron.unschedule(text) returns boolean language sql as $f$ delete from cron.job where jobname = $1; select true $f$;
  grant usage on schema public, auth to anon, authenticated, service_role;
  create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable as $f$ select nullif(current_setting('test.uid', true), '')::uuid $f$;
  create table public.organizations (id uuid primary key);
  -- 고른 회사 흉내: 시험이 정한 회사 하나.
  create function public.selected_organization_ids() returns uuid[] language sql stable as $f$ select array[nullif(current_setting('test.org', true), '')::uuid] $f$;
  create table public.ai_runs (id uuid primary key, organization_id uuid, unique (id, organization_id));
  ${functionFrom("202605090001_initial_foundation.sql", "set_updated_at")}
  ${functionFrom("202610280002_security_hardening.sql", "forbid_organization_id_change")}
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
  ${tableFrom(CHATS, "yura_conversations")}
  ${tableFrom(CHATS, "yura_messages")}
  revoke all on public.yura_conversations, public.yura_messages from anon, authenticated, service_role;
  grant select, insert, delete on public.yura_conversations to service_role;
  grant update (title, archived_at) on public.yura_conversations to service_role;
  grant select, insert on public.yura_messages to service_role;
  -- 활동 로그 — 칸과 넣기 전 트리거 · 고침 방지는 실제 파일의 것.
  create table public.profiles (id uuid primary key, name text);
  create table public.audit_logs (
    id uuid primary key default gen_random_uuid(), organization_id uuid references public.organizations(id) on delete cascade,
    actor_user_id uuid references public.profiles(id) on delete set null, action text not null, target_label text, metadata jsonb not null default '{}', expires_at timestamptz default now() + interval '1 year', created_at timestamptz not null default now()
  );
  ${functionFrom("202612070101_activity_log_foundation.sql", "audit_logs_guard_immutable")}
  create trigger audit_logs_immutable before update or delete on public.audit_logs for each row execute function public.audit_logs_guard_immutable();
  revoke all on public.audit_logs from anon, authenticated, service_role;
  grant select, insert on public.audit_logs to service_role;
  grant select (id, action) on public.audit_logs to authenticated;
  insert into public.organizations values ('${A}'), ('${B}');
  insert into auth.users values ('${ANNA}'), ('${BEN}');
  insert into public.profiles values ('${ANNA}', 'Anna');
`;

const proposal = (over: Record<string, unknown> = {}) => ({ before: null, bundle_key: "demo", card: { copy: "demo" }, input: { title: "x" }, input_hash: "h1", risk: "low", surface: "admin", tool_name: "demo_create", ...over });

describe.skipIf(!PGLITE_DIR)("제안 표 — PGlite(실제 역할)", () => {
  let db: Db;
  beforeAll(async () => {
    const { PGlite } = await import(pathToFileURL(join(PGLITE_DIR!, "node_modules/@electric-sql/pglite/dist/index.js")).href);
    db = new PGlite() as Db;
    await db.exec(schema());
    for (let i = 0; i < 2; i += 1) {
      await db.exec(SQL);
      await db.exec(VIA_SQL);
    }
  });
  beforeEach(async () => {
    await db.exec(`reset role; delete from public.yura_conversations; insert into public.yura_conversations (id, organization_id, user_id) values ('${CHAT}', '${A}', '${ANNA}'), ('${CHAT2}', '${A}', '${ANNA}')`);
  });

  async function as<R = Record<string, unknown>>(role: string, sql: string, params: unknown[] = [], uid = ANNA, org = A) {
    await db.exec(`set test.uid = '${uid}'; set test.org = '${org}'; set role ${role}`);
    try {
      const result = await db.query<R>(sql, params);
      return { changed: result.affectedRows ?? 0, code: null as string | null, rows: result.rows };
    } catch (error) {
      return { changed: 0, code: (error as { code?: string }).code ?? "unknown", rows: [] as R[] };
    } finally {
      await db.exec("reset role");
    }
  }
  type Row = { id: string; status: string; reason: string | null; replaced_by: string | null; message_id: string; input_hash: string; undo_until: string | null; finished_at: string | null };
  const call = async (name: string, params: unknown[]) => {
    const marks = params.map((_, i) => `$${i + 1}`).join(", ");
    const out = await as<{ r: never }>("service_role", `select public.${name}(${marks}) as r`, params);
    if (out.code) throw Object.assign(new Error(out.code), { code: out.code });
    return out.rows[0].r as unknown;
  };
  const turn = async (over: Record<string, unknown> = {}, chat = CHAT) =>
    (await call("yura_turn_with_proposal", [A, ANNA, chat, "질문", null, "답", "[]", null, JSON.stringify(proposal(over))])) as { user: { id: string; seq: number }; assistant: { id: string; seq: number }; proposal: Row; closed_id: string | null };
  const claim = (id: string, action = "execute", hash = "h1", org = A, user = ANNA) => call("yura_proposal_claim", [org, user, id, action, hash]) as Promise<Row | null>;
  const finish = (id: string, status = "executed", undo: unknown = { task: "t" }, reason: string | null = null) =>
    call("yura_proposal_finish", [A, ANNA, id, status, reason, JSON.stringify({ done: 1 }), undo === null ? null : JSON.stringify(undo)]) as Promise<Row | null>;
  const row = async (id: string) => (await db.query<Row>(`select * from ${T} where id = '${id}'`)).rows[0];
  const late = (id: string) => db.exec(`update ${T} set expires_at = now() where id = '${id}'`);

  it("질문 · 답 · 제안이 한 거래로 들어간다 — 제안이 틀리면 글도 남지 않는다", async () => {
    const made = await turn();
    expect(made.proposal).toMatchObject({ message_id: made.assistant.id, status: "pending" });
    expect(made.user.seq).toBeLessThan(made.assistant.seq);
    await expect(turn({ risk: "read" })).rejects.toMatchObject({ code: "23514" });
    expect((await db.query(`select 1 from public.yura_messages`)).rows).toHaveLength(2);
    // 남의 대화에는 붙지 않는다.
    await expect(call("yura_turn_with_proposal", [A, BEN, CHAT, "q", null, "a", "[]", null, JSON.stringify(proposal())])).rejects.toMatchObject({ code: "P0002" });
  });

  it("낮음 · 중간 10분, 높음 5분", async () => {
    const minutes = async (risk: string) => {
      const { proposal: p } = await turn({ risk });
      return (await db.query<{ m: number }>(`select round(extract(epoch from expires_at - created_at) / 60)::int as m from ${T} where id = '${p.id}'`)).rows[0].m;
    };
    expect([await minutes("low"), await minutes("medium"), await minutes("high")]).toEqual([10, 10, 5]);
  });

  it("새 카드는 앞 카드를 같은 거래에서 취소한다 · 이미 시간이 지난 것은 「시간 지남」으로 · 다른 대화의 카드는 그대로", async () => {
    const first = await turn();
    const other = await turn({}, CHAT2);
    const second = await turn();
    expect(second.closed_id).toBe(first.proposal.id);
    expect(await row(first.proposal.id)).toMatchObject({ reason: "new_card", replaced_by: second.proposal.id, status: "cancelled" });
    await late(second.proposal.id);
    // 시간이 지난 것은 새 카드가 닫은 것이 아니다 — 다시 확인하기가 남는다.
    expect((await turn()).closed_id).toBeNull();
    expect(await row(second.proposal.id)).toMatchObject({ reason: null, replaced_by: null, status: "expired" });
    expect((await row(other.proposal.id)).status).toBe("pending");
    // DB 가 막는 마지막 벽 — 함수를 거치지 않아도 기다리는 카드 두 개는 안 된다.
    const direct = await as("service_role", `insert into ${T} (organization_id, user_id, conversation_id, message_id, surface, bundle_key, tool_name, risk, input, input_hash, card, expires_at)
      select organization_id, user_id, conversation_id, message_id, surface, bundle_key, tool_name, risk, input, input_hash, card, expires_at from ${T} where id = '${other.proposal.id}'`);
    expect(["23505", "42501"]).toContain(direct.code);
  });

  it("두 번 누르기 — 한 번만 잡힌다 · 시간 지남 · 남의 것 · 다른 회사 · 입력값이 달라짐은 잡히지 않는다", async () => {
    const { proposal: p } = await turn();
    expect(await claim(p.id, "execute", "other")).toBeNull();
    expect(await claim(p.id, "execute", "h1", A, BEN)).toBeNull();
    expect(await claim(p.id, "execute", "h1", B)).toBeNull();
    const both = await Promise.all([claim(p.id), claim(p.id)]);
    expect(both.filter(Boolean)).toHaveLength(1);
    const next = await turn();
    // 실행 중인 카드는 새 카드가 와도 건드리지 않는다.
    expect((await row(p.id)).status).toBe("executing");
    await late(next.proposal.id);
    expect(await claim(next.proposal.id)).toBeNull();
  });

  it("높음은 둘째 확인을 마친 바로 그 입력값만 잡힌다", async () => {
    const { proposal: high } = await turn({ risk: "high" });
    expect(await claim(high.id)).toBeNull();
    await db.exec(`update ${T} set reviewed_hash = 'old' where id = '${high.id}'`);
    expect(await claim(high.id)).toBeNull();
    await db.exec(`update ${T} set reviewed_hash = 'h1' where id = '${high.id}'`);
    expect((await claim(high.id))?.status).toBe("executing");
  });

  it("끝내기는 실행 중인 줄만 · 되돌릴 자료가 있을 때만 10분 · 되돌리기도 한 번만", async () => {
    const { proposal: p } = await turn();
    expect(await finish(p.id)).toBeNull();
    await claim(p.id);
    expect(await finish(p.id)).toMatchObject({ status: "executed" });
    expect((await row(p.id)).undo_until).not.toBeNull();
    const both = await Promise.all([claim(p.id, "undo"), claim(p.id, "undo")]);
    expect(both.filter(Boolean)).toHaveLength(1);
    const executedAt = (await row(p.id)).finished_at;
    expect(await finish(p.id, "undone", null)).toMatchObject({ status: "undone" });
    expect((await row(p.id)).finished_at).toEqual(executedAt);
    expect(await claim(p.id, "undo")).toBeNull();

    const fixed = (await turn()).proposal;
    await claim(fixed.id);
    await finish(fixed.id, "executed", null);
    expect((await row(fixed.id)).undo_until).toBeNull();
    expect(await claim(fixed.id, "undo")).toBeNull();

    const old = (await turn()).proposal;
    await claim(old.id);
    await finish(old.id, "partial");
    await db.exec(`update ${T} set undo_until = now() where id = '${old.id}'`);
    expect(await claim(old.id, "undo")).toBeNull();
  });

  it("다시 만들기 — 바뀐 값(기다리는 카드만) · 다시 확인하기(시간 지남 · 실패만), 같은 답 아래 하나씩만", async () => {
    const replace = (id: string, kind: string) => call("yura_proposal_replace", [A, ANNA, id, kind, JSON.stringify(proposal({ input_hash: "h2" }))]) as Promise<{ proposal: Row; closed_id: string | null } | null>;
    const { proposal: p } = await turn();
    expect(await replace(p.id, "recheck")).toBeNull();
    const fresh = await replace(p.id, "changed");
    expect(fresh?.proposal).toMatchObject({ message_id: p.message_id, status: "pending" });
    expect(await row(p.id)).toMatchObject({ reason: "changed", replaced_by: fresh!.proposal.id, status: "failed" });
    expect(await replace(p.id, "changed")).toBeNull();
    expect(await replace(p.id, "recheck")).toBeNull();

    await late(fresh!.proposal.id);
    const again = await Promise.all([replace(fresh!.proposal.id, "recheck"), replace(fresh!.proposal.id, "recheck")]);
    expect(again.filter(Boolean)).toHaveLength(1);
    expect((await row(fresh!.proposal.id)).status).toBe("expired");

    // 됐는지 모르는 것 · 권한 없음은 다시 만들지 않는다.
    for (const [status, reason, ok] of [["unknown", null, false], ["failed", "no_permission", false], ["failed", "failed", true], ["failed", "company_changed", true]] as const) {
      const { proposal: q } = await turn();
      await claim(q.id);
      await finish(q.id, status, null, reason);
      expect((await replace(q.id, "recheck")) !== null, `${status}/${reason}`).toBe(ok);
    }
  });

  it("실행 중에 멈춘 줄은 다시 잡히지도, 다시 만들어지지도 않는다", async () => {
    const { proposal: p } = await turn();
    await claim(p.id);
    await db.exec(`update ${T} set claimed_at = now() - interval '1 hour', expires_at = now() + interval '1 hour' where id = '${p.id}'`);
    expect(await claim(p.id)).toBeNull();
    expect(await call("yura_proposal_replace", [A, ANNA, p.id, "recheck", JSON.stringify(proposal())])).toBeNull();
  });

  it("사람은 본인 · 고른 회사 줄만 읽고 쓰지 못한다 · 입력값 · 바꾸기 전 값은 열 권한이 없다 · anon 은 아무것도", async () => {
    await turn();
    const select = `select id, status, card from ${T}`;
    expect((await as("authenticated", select)).rows).toHaveLength(1);
    expect((await as("authenticated", select, [], BEN)).rows).toEqual([]);
    expect((await as("authenticated", select, [], ANNA, B)).rows).toEqual([]);
    for (const column of ["input", "before", "undo_data", "input_hash", "reviewed_hash"]) expect((await as("authenticated", `select ${column} from ${T}`)).code, column).toBe("42501");
    for (const sql of [`update ${T} set status = 'executed'`, `delete from ${T}`, `truncate ${T}`]) expect((await as("authenticated", sql)).code, sql).toBe("42501");
    for (const sql of [select, `delete from ${T}`]) expect((await as("anon", sql)).code).toBe("42501");
  });

  it("함수는 서비스 키만 부른다 · 서비스 키도 주인 · 회사 · 지우기 · TRUNCATE 는 못 한다", async () => {
    const fns = (await db.query<{ sig: string }>(`select p.oid::regprocedure::text as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'yura_%proposal%'`)).rows;
    expect(fns).toHaveLength(8);
    for (const { sig } of fns) {
      for (const role of ["anon", "authenticated"]) {
        expect((await db.query<{ ok: boolean }>(`select has_function_privilege('${role}', '${sig}', 'execute') as ok`)).rows[0].ok, `${role} ${sig}`).toBe(false);
      }
    }
    await turn();
    for (const sql of [`update ${T} set organization_id = '${B}'`, `update ${T} set user_id = '${BEN}'`, `update ${T} set expires_at = now() + interval '1 day'`, `delete from ${T}`, `truncate ${T}`]) {
      expect((await as("service_role", sql)).code, sql).toBe("42501");
    }
  });

  it("다른 회사의 내 카드인지 — 남의 카드는 알려 주지 않는다", async () => {
    const { proposal: p } = await turn();
    expect(await call("yura_proposal_elsewhere", [B, ANNA, p.id])).toBe(true);
    expect(await call("yura_proposal_elsewhere", [A, ANNA, p.id])).toBe(false);
    expect(await call("yura_proposal_elsewhere", [B, BEN, p.id])).toBe(false);
  });

  it("보관 — 모양이 이상한 줄이 있어도 멈추지 않는다: 모르는 것은 비우고, 나머지 정리와 30일 지우기는 그대로", async () => {
    const odd = [null, [], ["비밀이름"], "비밀이름", 7, true, {}, { t: "number", v: "비밀이름" }, { x: { t: "number", v: "비밀이름" } }, { x: null }, { x: ["비밀이름"] }, { kind: "비밀이름", count: "비밀이름" }];
    const keys = ["params", "notify", "link", "undo", "failed", "done", "failedCount", "why", "final", "press", "undoable"];
    for (const key of keys) {
      for (const value of odd) {
        const { rows } = await db.query<{ r: unknown }>("select public.yura_proposal_trim($1::jsonb) as r", [JSON.stringify({ [key]: value })]);
        expect(JSON.stringify(rows[0].r), `${key} ${JSON.stringify(value)}`).not.toContain("비밀이름");
      }
    }
    const old = (await turn()).proposal.id as string;
    const strange: string[] = [];
    for (const card of [{ copy: "demo", params: null }, { copy: "demo", params: ["비밀이름"] }, { copy: "demo", notify: null }, { copy: ["비밀이름"] }]) strange.push((await turn({ card })).proposal.id as string);
    const fine = (await turn()).proposal.id as string;
    await db.exec(`update ${T} set created_at = now() - interval '25 hours'; update ${T} set created_at = now() - interval '31 days' where id = '${old}'; update ${T} set result = '["비밀이름"]' where id = '${strange[0]}'`);
    await db.query("select public.yura_proposal_purge()");
    expect(await row(old)).toBeUndefined();
    for (const id of [...strange, fine]) {
      const after = (await row(id)) as Row & { card: unknown; result: unknown };
      expect(after).toMatchObject({ card: { fields: [], notify: { kind: "none" }, trimmed: true }, input: {} });
      expect(JSON.stringify([after.card, after.result])).not.toContain("비밀이름");
    }
  });

  it("보관 — 하루 뒤 입력값 · 바꾸기 전 값 · 되돌릴 자료를 비우고, 30일 뒤 줄을 지운다", async () => {
    const { proposal: p } = await turn({ before: { due: "x" } });
    const purge = () => db.query("select public.yura_proposal_purge()");
    await purge();
    expect(await row(p.id)).toMatchObject({ input: { title: "x" } });
    await db.exec(`update ${T} set created_at = now() - interval '25 hours' where id = '${p.id}'`);
    await purge();
    expect(await row(p.id)).toMatchObject({ before: null, card: { copy: "demo", trimmed: true }, input: {}, undo_data: null });

    // 카드 안의 이름 · 글도 비우고, 제목 키 · 상태 · 건수만 남긴다.
    const secret = { t: "text", v: "비밀이름" };
    const card = {
      body: { editable: true, maxLength: 9, text: "비밀이름" }, copy: "demo", fields: [{ label: "who", value: secret }], link: { href: "/admin/tasks", params: { q: "비밀이름" } }, notify: { count: 2, kind: "people", names: ["비밀이름"] },
      outside: { channel: "Airbnb", to: "비밀이름" }, params: { n: { t: "number", v: 12 }, who: secret }, press: "tap", subtitle: [secret], table: { columns: ["a", "b"], rows: [{ after: null, before: null, id: "1", label: secret }] }, undoable: true,
    };
    const { proposal: q } = await turn({ card });
    await claim(q.id);
    const counts = { done: 9, failed: [{ label: secret, reason: "failed" }], failedCount: 3 };
    await call("yura_proposal_finish", [A, ANNA, q.id, "partial", null, JSON.stringify({ ...counts, link: card.link, params: card.params, undo: counts, why: "leave_limit" }), JSON.stringify({ x: 1 })]);
    await db.exec(`update ${T} set created_at = now() - interval '25 hours' where id = '${q.id}'`);
    await purge();
    const trimmed = (await db.query<{ card: unknown; result: unknown; status: string }>(`select card, result, status from ${T} where id = '${q.id}'`)).rows[0];
    expect(JSON.stringify(trimmed)).not.toContain("비밀이름");
    expect(trimmed.status).toBe("partial");
    expect(trimmed.card).toEqual({ copy: "demo", fields: [], notify: { count: 2, kind: "people", names: [] }, params: { n: { t: "number", v: 12 } }, press: "tap", trimmed: true, undoable: true });
    const kept = { done: 9, failed: [], failedCount: 3 };
    expect(trimmed.result).toEqual({ ...kept, params: { n: { t: "number", v: 12 } }, undo: kept, why: "leave_limit" });
    // 링크 — 비운 뒤에도 그대로 열리는 것만 남는다.
    const linkOf = async (link: unknown) => (await db.query<{ link: unknown }>("select public.yura_proposal_trim($1::jsonb) -> 'link' as link", [JSON.stringify({ link })])).rows[0].link;
    expect(await linkOf({ href: "/admin/tasks" })).toEqual({ href: "/admin/tasks" });
    expect(await linkOf({ href: "/admin/tasks", params: {} })).toEqual({ href: "/admin/tasks" });
    for (const link of [{ href: "/admin/tasks", params: { task: "1" } }, { href: "/admin/tasks?q=비밀이름" }, { href: "/admin/tasks#비밀이름" }, { href: "/admin/비밀이름" }, { href: 3 }, { href: "/a", params: "x" }, "x", null]) expect(await linkOf(link)).toBeNull();

    const stamp = async () => (await db.query<{ u: string }>(`select updated_at::text as u from ${T} where id = '${q.id}'`)).rows[0].u;
    const before = await stamp();
    await purge();
    expect(await stamp()).toBe(before);
    await db.exec(`update ${T} set created_at = now() - interval '31 days' where id = '${p.id}'`);
    await purge();
    expect(await row(p.id)).toBeUndefined();
    expect((await db.query<{ n: number }>("select count(*)::int as n from cron.job")).rows[0].n).toBe(1);
  });

  it("대화를 지우면 제안도 지워지고, 활동 로그의 via_ref 는 남는다", async () => {
    const { proposal: p } = await turn();
    const log = (via: string | null) => as("service_role", `insert into public.audit_logs (organization_id, actor_user_id, action, via, via_ref) values ($1, $2, 'task.create', $3, $4)`, [A, ANNA, via, via ? p.id : null]);
    expect((await log("yura")).changed).toBe(1);
    expect((await log("yura_undo")).changed).toBe(1);
    expect((await log(null)).changed).toBe(1);
    expect((await log("robot")).code).toBe("23514");
    // 옛 앱처럼 칸을 보내지 않아도 된다.
    expect((await as("service_role", `insert into public.audit_logs (organization_id, action) values ('${A}', 'x')`)).changed).toBe(1);
    await as("service_role", `delete from public.yura_conversations where id = '${CHAT}'`);
    expect(await row(p.id)).toBeUndefined();
    expect((await db.query(`select 1 from public.audit_logs where via_ref = '${p.id}'`)).rows).toHaveLength(2);
    // 고칠 수 없음은 새 칸에도 — 사람이 지워져 비는 것만 된다.
    expect((await as("service_role", `update public.audit_logs set via = null`)).code).toBe("42501");
    await expect(db.exec(`update public.audit_logs set via = null where via is not null`)).rejects.toMatchObject({ code: "42501" });
    await db.exec(`delete from public.profiles where id = '${ANNA}'`);
    expect((await db.query(`select 1 from public.audit_logs where via = 'yura' and actor_user_id is null`)).rows).toHaveLength(1);
    expect((await db.query<{ ok: boolean }>(`select has_column_privilege('authenticated', 'public.audit_logs', 'via', 'select') and has_column_privilege('authenticated', 'public.audit_logs', 'via_ref', 'select') as ok`)).rows[0].ok).toBe(true);
  });
});
