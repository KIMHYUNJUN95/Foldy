import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

/**
 * 손님 메시지 점검 수정(2026-12-03, 202612030501) — 브라우저 직접 UPDATE 칸 권한 · 정책 회수.
 * 문서: docs/engineering/05-rls-permissions.md 「손님 메시지」 · docs/product/47-guest-messaging.md §8
 *
 * PGlite 는 이 저장소의 의존성이 아니다 — 설치한 폴더를 `FOLDY_PGLITE_DIR` 로 넘기면 DB 검사가 돈다(없으면 건너뛴다).
 */

const FILE = "202612030501_guest_messages_hardening.sql";
const PATH = join(process.cwd(), "supabase/migrations", FILE);
const SQL = existsSync(PATH) ? readFileSync(PATH, "utf8") : "";
const CODE = SQL.replace(/--.*$/gm, "");
const PGLITE_DIR = process.env.FOLDY_PGLITE_DIR;

const UPDATE_POLICIES = [
  ["guest_conversations", "guest conversations: repliers can update status"],
  ["guest_message_channel_state", "guest message channel state: managers can update settings"],
] as const;
const READ_POLICIES = [
  ["guest_conversations", "guest conversations: viewers can read"],
  ["guest_message_channel_state", "guest message channel state: managers can read"],
] as const;

describe("손님 메시지 점검 수정 — 파일", () => {
  it("마이그레이션 파일이 있다", () => {
    expect(SQL.length).toBeGreaterThan(0);
  });

  it("칸 UPDATE 권한을 authenticated 에서 회수한다", () => {
    expect(CODE).toMatch(/revoke update \(status, snooze_until\) on table public\.guest_conversations from authenticated;/);
    expect(CODE).toMatch(
      /revoke update \(settings, night_pause, credit_reserve, stall_hours\) on table public\.guest_message_channel_state from authenticated;/,
    );
  });

  it("UPDATE 정책 둘을 if exists 로 지운다 — SELECT 정책 · grant 는 건드리지 않는다", () => {
    for (const [table, name] of UPDATE_POLICIES)
      expect(CODE).toContain(`drop policy if exists "${name}" on public.${table};`);
    for (const [, name] of READ_POLICIES) expect(CODE).not.toContain(name);
    expect(CODE).not.toMatch(/\bgrant\b/i);
    expect(CODE).not.toMatch(/create policy/i);
    expect(CODE).not.toMatch(/disable row level security/i);
  });
});

type Db = {
  query: <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<{ rows: T[] }>;
  exec: (sql: string) => Promise<unknown>;
};

const ORG = "00000000-0000-4000-8000-00000000000a";

/** 적용 전 모양(202611120002 의 grant · 정책을 줄인 것). 정책 조건은 시험용으로 열어 둔다 — 권한(GRANT)만 본다. */
const SCHEMA = `
  do $$ begin
    if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
    if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
    if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role bypassrls; end if;
  end $$;
  grant usage on schema public to anon, authenticated, service_role;
  create table public.guest_conversations (id uuid primary key default gen_random_uuid(), organization_id uuid not null, status text, snooze_until timestamptz);
  create table public.guest_message_channel_state (organization_id uuid primary key, settings jsonb, night_pause jsonb, credit_reserve int, stall_hours int);
  alter table public.guest_conversations enable row level security;
  alter table public.guest_message_channel_state enable row level security;
  create policy "guest conversations: viewers can read" on public.guest_conversations for select to authenticated using (true);
  create policy "guest conversations: repliers can update status" on public.guest_conversations for update to authenticated using (true) with check (true);
  create policy "guest message channel state: managers can read" on public.guest_message_channel_state for select to authenticated using (true);
  create policy "guest message channel state: managers can update settings" on public.guest_message_channel_state for update to authenticated using (true) with check (true);
  grant select on public.guest_conversations to authenticated;
  grant update (status, snooze_until) on public.guest_conversations to authenticated;
  grant select on public.guest_message_channel_state to authenticated;
  grant update (settings, night_pause, credit_reserve, stall_hours) on public.guest_message_channel_state to authenticated;
  grant all on public.guest_conversations, public.guest_message_channel_state to service_role;
  insert into public.guest_conversations (organization_id, status) values ('${ORG}', 'awaiting');
  insert into public.guest_message_channel_state (organization_id, credit_reserve) values ('${ORG}', 10);
`;

async function tryRun(db: Db, role: "authenticated" | "service_role", sql: string): Promise<string | null> {
  await db.exec("reset role");
  await db.exec(`set role ${role}`);
  await db.exec("begin");
  try {
    await db.query(sql);
    return null;
  } catch (error) {
    return (error as { code?: string }).code ?? "unknown";
  } finally {
    await db.exec("rollback");
    await db.exec("reset role");
  }
}

const UPDATES = [
  "update public.guest_conversations set status = 'done', snooze_until = null",
  "update public.guest_message_channel_state set credit_reserve = 0, stall_hours = 1, settings = '{}', night_pause = '{}'",
];
const READS = ["select count(*) from public.guest_conversations", "select count(*) from public.guest_message_channel_state"];

describe("손님 메시지 점검 수정 — PGlite(실제 역할)", () => {
  it.runIf(!PGLITE_DIR)("FOLDY_PGLITE_DIR 없음 — DB 검사를 건너뛴 것을 출력에 남긴다", () => {
    process.stderr.write("[guest-messages-hardening] FOLDY_PGLITE_DIR 가 없어 DB 검사를 건너뜁니다.\n");
  });
});

describe.skipIf(!PGLITE_DIR)("손님 메시지 점검 수정 — PGlite(실제 역할)", () => {
  let db: Db;
  const before: Array<string | null> = [];

  beforeAll(async () => {
    const base = join(PGLITE_DIR!, "node_modules/@electric-sql/pglite/dist");
    const { PGlite } = await import(pathToFileURL(join(base, "index.js")).href);
    db = new PGlite() as Db;
    await db.exec(SCHEMA);
    for (const sql of UPDATES) before.push(await tryRun(db, "authenticated", sql));
    await db.exec(SQL);
  });

  it("적용 전에는 로그인한 사람이 브라우저에서 바로 상태 · 설정을 고칠 수 있었다(빈틈 재현)", () => {
    expect(before).toEqual([null, null]);
  });

  it("적용 뒤 authenticated 의 UPDATE 는 권한 오류(42501), SELECT 는 그대로", async () => {
    for (const sql of UPDATES) expect(await tryRun(db, "authenticated", sql), sql).toBe("42501");
    for (const sql of READS) expect(await tryRun(db, "authenticated", sql), sql).toBeNull();
  });

  it("UPDATE 정책 0개 · SELECT 정책은 남는다", async () => {
    const { rows } = await db.query<{ policyname: string; cmd: string }>(
      "select policyname, cmd from pg_policies where tablename in ('guest_conversations', 'guest_message_channel_state') order by policyname",
    );
    expect(rows.filter((row) => row.cmd === "UPDATE")).toEqual([]);
    expect(rows.map((row) => row.policyname).sort()).toEqual(READ_POLICIES.map(([, name]) => name).sort());
  });

  it("service_role(서버 액션)은 그대로 고친다", async () => {
    for (const sql of UPDATES) expect(await tryRun(db, "service_role", sql), sql).toBeNull();
  });

  it("다시 적용해도 같다", async () => {
    await expect(db.exec(SQL)).resolves.toBeDefined();
  });
});
