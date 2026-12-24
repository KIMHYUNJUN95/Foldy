import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { consentAllows, consentStates, type ConsentRow } from "@/lib/ai/setup-model";
import { AI_CONSENT_VERSIONS } from "@/lib/ai/setup-types";

/**
 * 회사 AI 다시 켜기는 살아 있는 해외 처리 동의가 있어야 한다 — DB 쪽(마이그레이션 202702050102).
 * 문서: docs/product/51a §12-4. 앱의 같은 규칙: src/actions/ai-setup.ts setAiPaused → consentAllows(…, "live").
 *
 * (a) 마이그레이션 모양 — 앞선 정의(202701120101)에서 다시 켜기의 판정 한 줄만 바뀌었다(권한 · 잠금 · 멈추기 · grant 그대로).
 * (b) 실제 Postgres(PGlite)로 — 동의 없음 · 거둠 · 지금 판 · 옛 판 · 거둔 뒤 다시 서명 × 멈추기 · 켜기, 권한 없는 사람.
 *     같은 동의 줄을 앱 규칙에 넣은 결과와 DB 결과가 같은지도 본다.
 *
 *   FOLDY_PGLITE_DIR=/path/to/pglite-install npx vitest run src/lib/__tests__/ai-unpause-consent-db.test.ts
 */

const ROOT = process.cwd();
const MIGRATIONS_DIR = join(ROOT, "supabase/migrations");
/** 앞선 정의(멈추기 · 다시 켜기 · 세팅 끝내기 · 거둠 판정). */
const PREVIOUS_FILE = "202701120101_ai_consent_revoke.sql";
const FILE = "202702050102_ai_unpause_requires_consent.sql";
/** 머리말 읽기 · 지금의 selected_organization_ids() — selected-org-rls-tasks.test.ts 와 같은 파일에서 꺼낸다. */
const HELPER_FILE = "202612080201_selected_org_helper.sql";
const CURRENT_HELPER_FILE = "202612100101_g3_platform_access_grants.sql";
const PGLITE_DIR = process.env.FOLDY_PGLITE_DIR;

const readRaw = (file: string) => readFileSync(join(MIGRATIONS_DIR, file), "utf8");
const stripComments = (sql: string) => sql.replace(/--.*$/gm, "");

/** `create or replace function public.<name>( … $$;` + 바로 뒤의 revoke · grant 줄까지 그대로 꺼낸다. */
function functionWithGrants(file: string, name: string): string {
  const raw = readRaw(file);
  // 줄 맨 앞에서 시작하는 것만 — 머리말 주석 속 되돌리기 SQL(「--   create or replace …」)은 잡지 않는다.
  const match = raw.match(new RegExp(`^create or replace function public\\.${name}\\([\\s\\S]*?\\n\\$\\$;\\n(?:(?:revoke|grant) [^\\n]*\\n)*`, "m"));
  if (!match) throw new Error(`${file}: public.${name}() 를 찾지 못했다`);
  return match[0];
}

function helperSql(file: string, name: string): string {
  const match = readRaw(file).match(new RegExp(`create or replace function public\\.${name}\\(\\)[\\s\\S]*?\\$function\\$;`));
  if (!match) throw new Error(`${file}: public.${name}() 를 찾지 못했다`);
  return match[0];
}

const OLD_CHECK = "    if public.ai_consent_withdrawn(p_organization_id, 'overseas_processing') then\n";
const NEW_CHECK =
  "    if not exists (\n" +
  "         select 1 from public.ai_consents c\n" +
  "          where c.organization_id = p_organization_id and c.kind = 'overseas_processing' and c.revoked_at is null)\n" +
  "    then\n";

describe("AI 다시 켜기 동의 (a) 마이그레이션 모양", () => {
  const previous = functionWithGrants(PREVIOUS_FILE, "ai_org_set_paused");
  const next = functionWithGrants(FILE, "ai_org_set_paused");

  it("앞선 정의에서 다시 켜기의 판정 한 줄만 바뀌었다 — 나머지는 글자 그대로(권한 · 잠금 · 멈추기 · 반환 · search_path · revoke/grant)", () => {
    expect(previous.split(OLD_CHECK)).toHaveLength(2);
    expect(next).toBe(previous.replace(OLD_CHECK, NEW_CHECK));
  });

  it("판정은 세팅 끝내기(ai_setup_finish)의 해외 처리 판정과 같은 꼴 · 오류는 consent_required / 55000", () => {
    const squash = (sql: string) => sql.replace(/\s+/g, " ");
    const live =
      "not exists ( select 1 from public.ai_consents c where c.organization_id = p_organization_id and c.kind = 'overseas_processing' and c.revoked_at is null)";
    expect(squash(functionWithGrants(PREVIOUS_FILE, "ai_setup_finish"))).toContain(live);
    expect(squash(next)).toContain(`if ${live} then raise exception 'consent_required' using errcode = '55000';`);
    // 판(text_version)은 보지 않는다 — 옛 판 동의도 살아 있는 동의다.
    expect(next).not.toContain("text_version");
  });

  it("실행 권한 줄 — 넓히지 않는다(public · anon 회수, authenticated · service_role 만)", () => {
    expect(next).toContain("revoke all on function public.ai_org_set_paused(uuid, boolean) from public, anon;\n");
    expect(next).toContain("grant execute on function public.ai_org_set_paused(uuid, boolean) to authenticated, service_role;\n");
    expect(stripComments(readRaw(FILE)).match(/\b(grant|revoke)\b/g)).toHaveLength(2);
  });

  it("함수 하나만 바꾼다 — 표 · 데이터 · 정책 · 멈춤 상태를 건드리는 문장이 없다", () => {
    const body = stripComments(readRaw(FILE)).replace(next.replace(/--.*$/gm, ""), "");
    expect(stripComments(readRaw(FILE)).match(/create or replace function/g)).toHaveLength(1);
    expect(body).not.toMatch(/\b(insert|update|delete|alter|drop|truncate|create)\b/i);
    expect(body.replace(/\s+/g, " ").trim()).toBe("begin; set local lock_timeout = '5s'; commit;");
  });

  it("머리말 주석의 되돌리기 SQL 은 앞선 정의 전문과 글자 그대로 같다(대시보드에 바로 붙일 수 있다) · 본문 추출은 주석을 잡지 않는다", () => {
    const raw = readRaw(FILE);
    const commented = raw
      .split("\n")
      .filter((line) => line.startsWith("--   ") || line === "--")
      .map((line) => line.replace(/^--(?: {3})?/, ""))
      .join("\n");
    expect(commented).toContain(`begin;\nset local lock_timeout = '5s';\n${previous}commit;`);
    // 실제 문장으로는 새 판정만, 옛 판정은 주석에만 있다.
    expect(stripComments(raw)).not.toContain("ai_consent_withdrawn");
    expect(next).not.toContain("ai_consent_withdrawn");
    expect(next.startsWith("create or replace function public.ai_org_set_paused(")).toBe(true);
  });

  it("머리말 주석에 되돌리기와 읽기 전용 확인 SQL 이 있다", () => {
    const raw = readRaw(FILE);
    expect(raw).toMatch(/-- 확인\(읽기만\)/);
    expect(raw).toMatch(/-- 되돌리기\(rollback\)/);
    expect(raw).toContain("has_function_privilege('authenticated'");
  });

  it("지금 정의가 맞다 — 앞선 정의 뒤 · 이 파일 뒤에서 이 함수들을 다시 정의하지 않는다", () => {
    const latest: Record<string, string> = {};
    for (const file of readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort()) {
      const sql = stripComments(readRaw(file));
      for (const name of ["ai_org_set_paused", "ai_setup_finish", "ai_consent_withdrawn"]) {
        if (new RegExp(`create (or replace )?function public\\.${name}\\(`).test(sql)) latest[name] = file;
      }
    }
    expect(latest.ai_org_set_paused).toBe(FILE);
    expect(latest.ai_setup_finish).toBe(PREVIOUS_FILE);
    expect(latest.ai_consent_withdrawn).toBe(PREVIOUS_FILE);
    const between = readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith(".sql") && f > PREVIOUS_FILE && f < FILE)
      .filter((f) => /ai_org_set_paused/.test(stripComments(readRaw(f))));
    expect(between).toEqual([]);
  });
});

type Db = {
  query: <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<{ rows: T[] }>;
  exec: (sql: string) => Promise<unknown>;
};

const ORG = "00000000-0000-4000-8000-00000000000a";
const OTHER_ORG = "00000000-0000-4000-8000-00000000000b";
const ADMIN = "10000000-0000-4000-8000-000000000001"; // ORG 어드민 — 관리(manage) + 답장(reply). OTHER_ORG 에도 어드민으로 소속
const REPLIER = "10000000-0000-4000-8000-000000000002"; // ORG — 답장만
const STAFF = "10000000-0000-4000-8000-000000000003"; // ORG — 권한 없음
const OTHER_ADMIN = "10000000-0000-4000-8000-000000000004"; // OTHER_ORG 어드민 — ORG 소속 아님
const CURRENT = AI_CONSENT_VERSIONS.overseas_processing;
const OLD_VERSION = "2026-01-01";

// 표는 이 함수들이 읽고 쓰는 칸만(줄여서). 권한 판정(has_capability)은 표 한 장으로 줄였다 — 이름 · 인자 · 반환은 같다.
// selected_organization_ids() · ai_consent_withdrawn · ai_org_set_paused · ai_setup_finish 는 마이그레이션에서 그대로 꺼내 싣는다.
const SCHEMA = `
  do $$ begin
    if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
    if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
    if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role bypassrls; end if;
  end $$;
  create schema auth;
  create function auth.uid() returns uuid language sql stable as
    $f$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $f$;
  grant usage on schema auth to authenticated, anon, service_role;
  grant usage on schema public to authenticated, anon, service_role;

  create table public.organizations (id uuid primary key);
  create table public.memberships (organization_id uuid not null, user_id uuid not null, status text not null default 'active');
  create table public.platform_admins (user_id uuid primary key, is_active boolean not null default true);
  create table public.platform_access_grants (
    organization_id uuid not null, operator_user_id uuid not null, status text not null, expires_at timestamptz, revoked_at timestamptz);
  create function public.is_platform_admin() returns boolean
    language sql stable security definer set search_path = '' as
    $f$ select exists (select 1 from public.platform_admins pa where pa.user_id = auth.uid() and pa.is_active = true) $f$;
  create table public.test_capabilities (organization_id uuid not null, user_id uuid not null, capability text not null);
  create function public.current_user_active_organization_ids() returns uuid[]
    language sql stable security definer set search_path = '' as
    $f$ select coalesce(array_agg(m.organization_id), '{}'::uuid[]) from public.memberships m
        where m.user_id = auth.uid() and m.status = 'active' $f$;
  create function public.has_capability(target_organization_id uuid, target_user_id uuid, target_capability text) returns boolean
    language sql stable security definer set search_path = '' as
    $f$ select exists (select 1 from public.test_capabilities c
                        where c.organization_id = target_organization_id and c.user_id = target_user_id and c.capability = target_capability) $f$;

  create table public.ai_org_settings (
    organization_id uuid primary key references public.organizations(id),
    enabled boolean not null default false,
    paused_at timestamptz,
    paused_by uuid,
    setup_step integer not null default 0,
    setup_completed_at timestamptz,
    profile_saved_at timestamptz
  );
  create table public.ai_consents (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id),
    kind text not null,
    text_version text not null,
    signed_by uuid,
    signed_at timestamptz not null default now(),
    revoked_at timestamptz,
    revoked_by uuid
  );
  alter table public.ai_org_settings enable row level security;
  alter table public.ai_consents enable row level security;
  grant all on public.ai_org_settings, public.ai_consents to service_role;
`;

const SEED = `
  insert into public.organizations (id) values ('${ORG}'), ('${OTHER_ORG}');
  insert into public.memberships (organization_id, user_id) values
    ('${ORG}', '${ADMIN}'), ('${OTHER_ORG}', '${ADMIN}'), ('${ORG}', '${REPLIER}'), ('${ORG}', '${STAFF}'), ('${OTHER_ORG}', '${OTHER_ADMIN}');
  insert into public.test_capabilities (organization_id, user_id, capability) values
    ('${ORG}', '${ADMIN}', 'guest_messages.manage'), ('${ORG}', '${ADMIN}', 'guest_messages.reply'),
    ('${OTHER_ORG}', '${ADMIN}', 'guest_messages.manage'), ('${OTHER_ORG}', '${ADMIN}', 'guest_messages.reply'),
    ('${ORG}', '${REPLIER}', 'guest_messages.reply'),
    ('${OTHER_ORG}', '${OTHER_ADMIN}', 'guest_messages.manage'), ('${OTHER_ORG}', '${OTHER_ADMIN}', 'guest_messages.reply');
`;

type ConsentSeed = { version: string; revoked: boolean; kind?: string; org?: string };

/** 동의 상태 다섯 가지(+ 헷갈리기 쉬운 것 둘). live = 살아 있는 해외 처리 동의가 있는가(다시 켜기가 되어야 하는가). */
const CONSENT_CASES: Array<{ name: string; rows: ConsentSeed[]; live: boolean }> = [
  { name: "동의 기록 없음", rows: [], live: false },
  { name: "거둠", rows: [{ version: CURRENT, revoked: true }], live: false },
  { name: "지금 판 동의", rows: [{ version: CURRENT, revoked: false }], live: true },
  { name: "옛 판 동의", rows: [{ version: OLD_VERSION, revoked: false }], live: true },
  { name: "거둔 뒤 다시 서명", rows: [{ version: CURRENT, revoked: true }, { version: CURRENT, revoked: false }], live: true },
  { name: "다른 종류 동의만(지난 대화)", rows: [{ version: CURRENT, revoked: false, kind: "past_conversation_use" }], live: false },
  { name: "다른 회사의 동의만", rows: [{ version: CURRENT, revoked: false, org: OTHER_ORG }], live: false },
];

describe.skipIf(!PGLITE_DIR)("AI 다시 켜기 동의 (b) 실제 역할로 — PGlite", () => {
  let db: Db;

  type Outcome = { ok: true; value: string | null } | { ok: false; code: string; message: string };

  async function callAs(userId: string | null, header: string | undefined, organizationId: string | null, paused: boolean | null, role = "authenticated"): Promise<Outcome> {
    await db.exec("reset role");
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [userId ?? ""]);
    await db.query("select set_config('request.headers', $1, false)", [header === undefined ? "" : JSON.stringify({ "x-foldy-org": header })]);
    await db.exec(`set role ${role}`);
    try {
      const { rows } = await db.query<{ v: string | null }>("select public.ai_org_set_paused($1, $2) as v", [organizationId, paused]);
      return { ok: true, value: rows[0].v };
    } catch (error) {
      const e = error as { code?: string; message?: string };
      return { ok: false, code: e.code ?? "", message: e.message ?? "" };
    } finally {
      await db.exec("reset role");
    }
  }
  const pause = (userId: string = ADMIN) => callAs(userId, ORG, ORG, true);
  const resume = (userId: string = ADMIN) => callAs(userId, ORG, ORG, false);

  const settings = async (organizationId = ORG) =>
    (await db.query<{ paused: boolean; paused_by: string | null; enabled: boolean }>(
      "select paused_at is not null as paused, paused_by, enabled from public.ai_org_settings where organization_id = $1",
      [organizationId],
    )).rows[0] ?? null;

  async function seedConsents(rows: ConsentSeed[]) {
    let minute = 0;
    for (const row of rows) {
      minute += 1;
      await db.query(
        `insert into public.ai_consents (organization_id, kind, text_version, signed_by, signed_at, revoked_at, revoked_by)
         values ($1, $2, $3, $4, now() - interval '1 day' + make_interval(mins => $5), case when $6 then now() - interval '1 hour' end, case when $6 then $4::uuid end)`,
        [row.org ?? ORG, row.kind ?? "overseas_processing", row.version, ADMIN, minute, row.revoked],
      );
    }
  }

  /** 앱의 판정 — DB 에 있는 그 회사 동의 줄을 loadAiConsents 와 같은 칸으로 읽어 consentAllows(…, "live") 에 넣는다. */
  async function appAllowsResume(): Promise<boolean> {
    const { rows } = await db.query<ConsentRow>(
      `select id::text, kind, text_version, signed_at::text, signed_by::text, revoked_at::text, revoked_by::text
         from public.ai_consents where organization_id = $1`,
      [ORG],
    );
    return consentAllows(consentStates(rows).overseas_processing, "live");
  }

  const CONSENT_REQUIRED = { ok: false, code: "55000", message: "consent_required" };
  const FORBIDDEN = { ok: false, code: "42501", message: "forbidden" };

  /** 앞선 정의(202701120101)로 돌렸을 때의 결과 — 이 마이그레이션이 막는 빈틈을 남겨 둔다. */
  const previousResume: Record<string, Outcome> = {};

  async function resetData(paused: boolean) {
    await db.exec("delete from public.ai_consents; delete from public.ai_org_settings;");
    if (paused) {
      await db.query(
        "insert into public.ai_org_settings (organization_id, enabled, paused_at, paused_by, setup_step, setup_completed_at) values ($1, true, now(), $2, 6, now())",
        [ORG, REPLIER],
      );
    }
  }

  beforeAll(async () => {
    const base = join(PGLITE_DIR!, "node_modules/@electric-sql/pglite/dist");
    const { PGlite } = await import(pathToFileURL(join(base, "index.js")).href);
    db = new PGlite() as Db;
    await db.exec(SCHEMA);
    await db.exec(readRaw(HELPER_FILE));
    await db.exec(helperSql(CURRENT_HELPER_FILE, "platform_access_organization_ids"));
    await db.exec(helperSql(CURRENT_HELPER_FILE, "selected_organization_ids"));
    await db.exec(functionWithGrants(PREVIOUS_FILE, "ai_consent_withdrawn"));
    await db.exec(functionWithGrants(PREVIOUS_FILE, "ai_org_set_paused"));
    await db.exec(functionWithGrants(PREVIOUS_FILE, "ai_setup_finish"));
    await db.exec(SEED);
    for (const c of CONSENT_CASES) {
      await resetData(true);
      await seedConsents(c.rows);
      previousResume[c.name] = await resume();
    }
    await db.exec(readRaw(FILE));
    await db.exec(readRaw(FILE)); // 다시 돌려도 안전한가.
  });

  beforeEach(async () => {
    await resetData(true);
  });

  it("빈틈 재현 — 앞선 정의는 살아 있는 동의가 없어도 「거둔 기록」만 없으면 켜 줬다", () => {
    expect(previousResume["동의 기록 없음"]).toEqual({ ok: true, value: null });
    expect(previousResume["다른 종류 동의만(지난 대화)"]).toEqual({ ok: true, value: null });
    expect(previousResume["다른 회사의 동의만"]).toEqual({ ok: true, value: null });
    // 나머지는 앞선 정의도 지금과 같았다.
    expect(previousResume["거둠"]).toEqual(CONSENT_REQUIRED);
    expect(previousResume["지금 판 동의"]).toEqual({ ok: true, value: null });
    expect(previousResume["옛 판 동의"]).toEqual({ ok: true, value: null });
    expect(previousResume["거둔 뒤 다시 서명"]).toEqual({ ok: true, value: null });
  });

  it("적용 뒤 함수 — security definer · search_path='' · 실행 권한은 authenticated · service_role 만", async () => {
    const { rows } = await db.query<{ secdef: boolean; config: string[]; a: boolean; s: boolean; anon: boolean; n: number }>(
      `select p.prosecdef as secdef, p.proconfig as config,
              has_function_privilege('authenticated', p.oid, 'execute') as a,
              has_function_privilege('service_role', p.oid, 'execute') as s,
              has_function_privilege('anon', p.oid, 'execute') as anon,
              (select count(*)::int from pg_proc q where q.proname = 'ai_org_set_paused') as n
         from pg_proc p where p.proname = 'ai_org_set_paused'`,
    );
    expect(rows).toEqual([{ secdef: true, config: ['search_path=""'], a: true, s: true, anon: false, n: 1 }]);
    expect((await callAs(ADMIN, ORG, ORG, false, "anon")).ok).toBe(false);
  });

  describe.each(CONSENT_CASES)("$name", ({ rows, live }) => {
    beforeEach(async () => {
      await seedConsents(rows);
    });

    it(`다시 켜기 — ${live ? "된다" : "consent_required / 55000 으로 거절, 멈춤 그대로"}`, async () => {
      const result = await resume();
      if (live) {
        expect(result).toEqual({ ok: true, value: null });
        expect(await settings()).toEqual({ paused: false, paused_by: null, enabled: true });
      } else {
        expect(result).toEqual(CONSENT_REQUIRED);
        expect(await settings()).toEqual({ paused: true, paused_by: REPLIER, enabled: true });
      }
    });

    it("앱 규칙(consentAllows live)과 DB 가 같은 결과를 낸다", async () => {
      expect(await appAllowsResume()).toBe(live);
      expect((await resume()).ok).toBe(await appAllowsResume());
    });

    it("멈추기 — 동의와 무관하게 언제나 된다(답장 권한만으로도) · 이미 멈춘 회사는 처음 멈춘 사람 · 시각 그대로", async () => {
      const again = await pause(ADMIN);
      expect(again.ok).toBe(true);
      expect(await settings()).toEqual({ paused: true, paused_by: REPLIER, enabled: true });
      // 켜져 있던 회사(설정 줄은 있고 멈춤 없음)도 멈출 수 있다.
      await db.exec("update public.ai_org_settings set paused_at = null, paused_by = null");
      const fresh = await pause(REPLIER);
      expect(fresh.ok && fresh.value !== null).toBe(true);
      expect(await settings()).toEqual({ paused: true, paused_by: REPLIER, enabled: true });
    });

    it("권한 없는 사람 — 동의 상태와 무관하게 forbidden / 42501 이 먼저", async () => {
      expect(await resume(REPLIER)).toEqual(FORBIDDEN); // 답장 권한만으로는 다시 켜지 못한다.
      expect(await resume(STAFF)).toEqual(FORBIDDEN);
      expect(await pause(STAFF)).toEqual(FORBIDDEN);
      expect(await resume(OTHER_ADMIN)).toEqual(FORBIDDEN); // 다른 회사 어드민.
      expect(await callAs(null, ORG, ORG, false)).toEqual(FORBIDDEN); // 로그인 없음.
      expect(await callAs(ADMIN, OTHER_ORG, ORG, false)).toEqual(FORBIDDEN); // 머리말로 다른 회사를 고른 요청.
      expect(await callAs(ADMIN, ORG, ORG, null)).toEqual(FORBIDDEN);
      expect(await callAs(ADMIN, ORG, null, false)).toEqual(FORBIDDEN);
      expect(await settings()).toEqual({ paused: true, paused_by: REPLIER, enabled: true });
    });
  });

  it("설정 줄이 없는 회사 — 동의 없이 켜기는 거절하고 줄을 만들지 않는다 · 멈추기는 줄을 만든다", async () => {
    await resetData(false);
    expect(await resume()).toEqual(CONSENT_REQUIRED);
    expect(await settings()).toBeNull();
    expect((await pause(REPLIER)).ok).toBe(true);
    expect(await settings()).toEqual({ paused: true, paused_by: REPLIER, enabled: false });
  });

  it("이미 켜져 있는 회사는 그대로 — 동의 없이 켜기를 불러도(거절) 멈춤이 생기지 않고, 마이그레이션도 멈춤 상태를 바꾸지 않는다", async () => {
    await resetData(false);
    await db.query("insert into public.ai_org_settings (organization_id, enabled, setup_step, setup_completed_at) values ($1, true, 6, now())", [ORG]);
    await db.exec(readRaw(FILE));
    expect(await settings()).toEqual({ paused: false, paused_by: null, enabled: true });
    expect(await resume()).toEqual(CONSENT_REQUIRED);
    expect(await settings()).toEqual({ paused: false, paused_by: null, enabled: true });
  });

  it("회사별 — ORG 의 동의는 다른 회사를 켜 주지 않는다", async () => {
    await seedConsents([{ version: CURRENT, revoked: false }]);
    await db.query("insert into public.ai_org_settings (organization_id, enabled, paused_at, paused_by) values ($1, true, now(), $2)", [OTHER_ORG, ADMIN]);
    expect(await callAs(ADMIN, OTHER_ORG, OTHER_ORG, false)).toEqual(CONSENT_REQUIRED);
    expect((await settings(OTHER_ORG))?.paused).toBe(true);
    expect(await resume()).toEqual({ ok: true, value: null });
  });

  it("세팅 끝내기(ai_setup_finish)와 같은 판정 — 해외 처리 동의가 살아 있는지에 대해 둘이 같은 답을 낸다", async () => {
    for (const c of CONSENT_CASES) {
      await resetData(true);
      // 세팅을 이미 마친 회사 — ai_setup_finish 는 해외 처리 동의만 본다.
      await db.exec("update public.ai_org_settings set profile_saved_at = now()");
      await seedConsents(c.rows);
      await db.exec("reset role");
      await db.query("select set_config('request.jwt.claim.sub', $1, false)", [ADMIN]);
      await db.query("select set_config('request.headers', $1, false)", [JSON.stringify({ "x-foldy-org": ORG })]);
      await db.exec("set role authenticated");
      let finish = "ok";
      try {
        await db.query("select public.ai_setup_finish($1)", [ORG]);
      } catch (error) {
        finish = (error as { code?: string }).code ?? "";
      } finally {
        await db.exec("reset role");
      }
      expect(finish, c.name).toBe(c.live ? "ok" : "55000");
      expect((await resume()).ok, c.name).toBe(c.live);
    }
  });
});
