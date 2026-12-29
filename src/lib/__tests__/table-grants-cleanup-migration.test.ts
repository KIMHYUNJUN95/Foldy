import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

/**
 * 쓰지 않는 표 권한 정리(마이그레이션 202702070101).
 * 문서: docs/engineering/05-rls-permissions.md 「쓰지 않는 표 권한 정리(2026-12-24)」.
 *
 * (a) 마이그레이션 모양 — 세 단계 · 한 트랜잭션 · service_role 과 SELECT 는 건드리지 않음 · 머리 주석의 확인 · 되돌리기 SQL.
 * (b) 2단계 표에 사용자 클라이언트로 쓰는 코드가 없다(쓰는 파일은 모두 service role).
 * (c) 실제 Postgres(PGlite)에서 실제 역할로 — 적용 전 되는 것 → 적용 뒤 거절, 남아야 할 것은 그대로, 새 표 · 두 번 실행 ·
 *     저장소에 없는 표가 있을 때 / 없을 때 · 회수 전 스스로 확인(정책 · 칸 권한) · 소유하지 않은 표 건너뛰기.
 *
 *   FOLDY_PGLITE_DIR=/path/to/pglite-install npx vitest run src/lib/__tests__/table-grants-cleanup-migration.test.ts
 */

const ROOT = process.cwd();
const MIGRATIONS_DIR = join(ROOT, "supabase/migrations");
const FILE = "202702070101_revoke_unused_table_grants.sql";
const PGLITE_DIR = process.env.FOLDY_PGLITE_DIR;

const raw = existsSync(join(MIGRATIONS_DIR, FILE)) ? readFileSync(join(MIGRATIONS_DIR, FILE), "utf8") : "";
const sql = raw.replace(/--.*$/gm, "");

/** 쓰기 정책이 없어 INSERT · UPDATE · DELETE 를 거두는 표(2단계). */
const NO_WRITE_POLICY_TABLES = [
  "annual_leave_baselines",
  "annual_leave_requests",
  "attendance_open_session_reminders",
  "complaint_comments",
  "customer_complaints",
  "membership_permission_overrides",
  "properties",
  "rooms",
  "transport_reimbursement_item_images",
  "transport_reimbursement_items",
  "transport_reimbursement_reports",
] as const;
/** scripts/ 에서 2단계 표에 쓰는 파일 — 모두 서비스 키로 도는 개발용. */
const SCRIPT_WRITERS = [
  "scripts/dev/deck-demo-assign-settings.js",
  "scripts/dev/deck-demo-payroll.js",
  "scripts/dev/review-demo-field.js",
  "scripts/dev/seed-attendance-demo.js",
  "scripts/dev/seed-review-demo.js",
];
const UNUSED = ["TRUNCATE", "REFERENCES", "TRIGGER", "MAINTAIN"] as const;
const BROWSER_ROLES = ["anon", "authenticated", "PUBLIC"] as const;

describe("표 권한 정리 (a) 마이그레이션 모양", () => {
  it("한 트랜잭션 · lock_timeout — 선례와 같은 틀", () => {
    expect(sql).toMatch(/^\s*begin;\s*set local lock_timeout = '5s';/);
    expect(sql.trimEnd().endsWith("commit;")).toBe(true);
    expect(sql.match(/^begin;$/gm)).toHaveLength(1);
    expect(sql.match(/^commit;$/gm)).toHaveLength(1);
  });

  it("1단계 — 표 이름 없이 카탈로그를 돈다 · 소유한 일반 · 파티션 표만 · PG17 이상이면 MAINTAIN", () => {
    expect(sql).toContain("execute format('revoke %s on table public.%I from public, anon, authenticated', v_privs, v_table.relname);");
    expect(sql).toContain("v_privs text := 'truncate, references, trigger';");
    expect(sql).toMatch(/server_version_num'\)::int >= 170000 then\s+v_privs := v_privs \|\| ', maintain';/);
    expect(sql).toContain("c.relkind in ('r', 'p')");
    expect(sql).toContain("pg_catalog.pg_has_role(current_user, c.relowner, 'USAGE')");
  });

  it("2단계 — 표 11개의 INSERT · UPDATE · DELETE 와 organizations 의 DELETE 만, anon · authenticated 에서", () => {
    const revokes = [...sql.matchAll(/^revoke ([a-z, ]+) on table\s+([\s\S]*?)\s*from ([a-z, ]+);/gm)].map((m) => ({
      privileges: m[1],
      tables: m[2].split(",").map((t) => t.trim().replace(/^public\./, "")),
      roles: m[3],
    }));
    expect(revokes).toEqual([
      { privileges: "insert, update, delete", tables: [...NO_WRITE_POLICY_TABLES], roles: "anon, authenticated" },
      { privileges: "delete", tables: ["organizations"], roles: "anon, authenticated" },
    ]);
    // 회수 전 스스로 확인하는 표 목록이 회수 목록과 같다.
    const guarded = sql.match(/v_tables constant text\[\] := array\[([\s\S]*?)\];/)?.[1] ?? "";
    expect([...guarded.matchAll(/'(\w+)'/g)].map((m) => m[1])).toEqual([...NO_WRITE_POLICY_TABLES]);
  });

  it("3단계 — postgres 가 만드는 표의 기본 권한만 · for role 명시 · supabase_admin 은 건드리지 않는다", () => {
    expect(sql).toContain(
      "'alter default privileges for role postgres in schema public revoke %s on tables from anon, authenticated'",
    );
    expect(sql.match(/alter default privileges/g)).toHaveLength(1);
    expect(sql).not.toMatch(/supabase_admin/);
  });

  it("거두기만 한다 — grant · service_role · SELECT · 표 지우기 · 정책 변경 없음", () => {
    expect(sql).not.toMatch(/\bgrant\s+[a-z, ()]+\s+on\b/i);
    expect(sql).not.toMatch(/alter default privileges[^;]*\bgrant\b/i);
    expect(sql).not.toMatch(/service_role/);
    expect(sql).not.toMatch(/revoke[^;]*\b(select|all)\b/i);
    expect(sql).not.toMatch(/\b(drop|delete from|truncate table|alter table|create policy|drop policy)\b/i);
    expect(sql).not.toMatch(/create (or replace )?function/i);
  });

  it("특정 회사 · 환경에만 있는 표 이름을 적지 않는다(저장소 마이그레이션이 만든 표만 이름으로)", () => {
    const created = new Set<string>();
    for (const file of readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql"))) {
      const text = readFileSync(join(MIGRATIONS_DIR, file), "utf8");
      for (const m of text.matchAll(/create table (?:if not exists )?(?:public\.)?"?(\w+)"?/gi)) created.add(m[1]);
    }
    const named = [...sql.matchAll(/public\.(\w+)/g)].map((m) => m[1]).filter((name) => name !== "%I");
    expect(named.length).toBeGreaterThan(0);
    for (const name of named) expect(created.has(name), name).toBe(true);
    expect(raw).not.toMatch(/_backup_/);
  });

  it("머리 주석 — 왜 · 적용 전 · 뒤 확인 쿼리 · 되돌리기 SQL", () => {
    expect(raw).toMatch(/^-- 왜$/m);
    expect(raw).toMatch(/^-- 적용 전 확인\(읽기만\)/m);
    expect(raw).toMatch(/^-- 적용 전 저장\(읽기만\)/m);
    expect(raw).toMatch(/^-- 적용 뒤 확인\(읽기만\)/m);
    expect(raw).toMatch(/^-- 되돌리기/m);
    expect(raw).toContain("--   alter default privileges for role postgres in schema public");
    expect(raw).toContain("--     grant truncate, references, trigger, maintain on tables to anon, authenticated;");
    expect(raw).toContain("--   grant delete on table public.organizations to authenticated;");
    for (const table of NO_WRITE_POLICY_TABLES) expect(raw, table).toMatch(new RegExp(`^--\\s.*public\\.${table}\\b`, "m"));
  });

  it("뒤 마이그레이션이 브라우저 역할에 이 권한들을 다시 주지 않는다", () => {
    const later = readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith(".sql") && f > FILE)
      .sort();
    for (const file of later) {
      const text = readFileSync(join(MIGRATIONS_DIR, file), "utf8").replace(/--.*$/gm, "");
      for (const stmt of text.split(";")) {
        if (!/\bgrant\b/i.test(stmt) || !/\bto\b[^;]*\b(authenticated|anon|public)\b/i.test(stmt)) continue;
        if (/\bon\s+(function|schema|sequence|all functions|all sequences)\b/i.test(stmt)) continue;
        expect(stmt, file).not.toMatch(/\b(all|truncate|references|trigger|maintain)\b[^;]*\bon\b/i);
        if (/\b(insert|update|delete)\b[^;]*\bon\b/i.test(stmt) && !/update\s*\(/i.test(stmt)) {
          for (const table of NO_WRITE_POLICY_TABLES) {
            expect(stmt, `${file}: ${table}`).not.toMatch(new RegExp(`public\\.${table}\\b`, "i"));
          }
        }
      }
    }
  });
});

function listSourceFiles(dir: string, out: string[] = [], ext = /\.(ts|tsx)$/): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (["__tests__", "node_modules", ".next", "dist", ".expo", "ios", "android"].includes(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) listSourceFiles(full, out, ext);
    else if (ext.test(entry.name)) out.push(full);
  }
  return out;
}

describe("표 권한 정리 (b) 2단계 표에 쓰는 코드는 service role 뿐", () => {
  const fromTable = new RegExp(`\\.from\\(\\s*["'\`](${[...NO_WRITE_POLICY_TABLES, "organizations"].join("|")})["'\`]`);
  // 사용자 권한으로 도는 클라이언트를 만드는 곳 — 웹(세션 · 서버 · 브라우저)과 직원 앱 API(src/lib/app-api/supabase.ts).
  const userClient =
    /getSessionSupabaseClient\(|getSupabase(Server|Browser)Client\(|createBrowserClient\(|createServerClient\(|createAppUserClient\(|createAppAuthClient\(/;

  /** 표를 쓰는 문장 — `.from("표")` 부터 그 문장 끝(`;`)까지에 쓰기 호출이 있는 것. */
  const findWrites = (dirs: string[], ext?: RegExp) => dirs.flatMap((dir) =>
    listSourceFiles(dir, [], ext).flatMap((full) => {
      const lines = readFileSync(full, "utf8").split("\n");
      const out: Array<{ rel: string; line: number; table: string; receiver: string; ops: string[] }> = [];
      lines.forEach((line, i) => {
        const table = /^\s*(\*|\/\/)/.test(line) ? undefined : line.match(fromTable)?.[1];
        if (!table) return;
        let statement = "";
        for (let j = i; j < Math.min(lines.length, i + 25); j += 1) {
          statement += `${lines[j]}\n`;
          if (/;\s*$/.test(lines[j])) break;
        }
        const ops = [...statement.matchAll(/\.(insert|update|delete|upsert)\(/g)].map((m) => m[1]);
        if (table === "organizations" && !ops.includes("delete")) return;
        if (ops.length === 0) return;
        // `.from(` 앞의 받는 쪽 — 같은 줄에 없으면 바로 윗줄.
        const before = `${lines[i - 1] ?? ""} ${line.slice(0, line.indexOf(".from("))}`;
        const receiver = before.match(/([\w.]+(?:\([\w., ]*\))?)\s*$/)?.[1] ?? "";
        out.push({ rel: full.slice(ROOT.length + 1), line: i + 1, table, receiver, ops });
      });
      return out;
    }),
  );
  const writes = findWrites([join(ROOT, "src"), join(ROOT, "apps")]);
  const scriptWrites = findWrites([join(ROOT, "scripts")], /\.(ts|tsx|js|mjs|cjs)$/);

  it("쓰는 파일은 확인한 목록 그대로다(새 파일이 생기면 클라이언트를 확인하고 더한다)", () => {
    expect([...new Set(writes.map((w) => w.rel))].sort()).toEqual([
      "src/app/admin/attendance/actions.ts",
      "src/app/admin/settings/properties/actions.ts",
      "src/app/admin/settings/sales-calendar/actions.ts",
      "src/app/mobile/attendance/transport/actions.ts",
      "src/app/ops/console-actions.ts",
      "src/lib/annual-leave-admin-server.ts",
      "src/lib/annual-leave-approvals-server.ts",
      "src/lib/annual-leave-requests-server.ts",
      "src/lib/annual-leave-server.ts",
      "src/lib/attendance/reminder-core.ts",
      "src/lib/beds24/inventory-sync.ts",
      "src/lib/beds24/room-sync.ts",
      "src/lib/complaints.ts",
      "src/lib/external-reviews.ts",
      "src/lib/transport-reimbursement.ts",
    ]);
    // 사용자 앱(apps/*)에는 이 표들에 쓰는 코드가 없다.
    expect(writes.filter((w) => w.rel.startsWith("apps/"))).toEqual([]);
  });

  it("받는 쪽은 service 클라이언트 변수다(사용자 클라이언트 변수 이름으로 쓰는 곳 없음)", () => {
    const receivers = [...new Set(writes.map((w) => w.receiver))].sort();
    // service = getSupabaseServiceClient() · untyped(service) · ctx.supabase(판매 캘린더 설정 — service) ·
    // scopedDb(ctx)(건물 설정 — orgScoped(getSupabaseServiceClient(), …)) · supabase(Beds24 동기화 — 호출처가 모두 service 를 넘긴다, 아래).
    for (const receiver of receivers) {
      expect(["service", "untyped(service)", "ctx.supabase", "scopedDb(ctx)", "supabase"], receiver).toContain(
        receiver.replace(/^await\s+/, ""),
      );
    }
    const text = (rel: string) => readFileSync(join(ROOT, rel), "utf8");
    // 클라이언트를 인자로 받는 Beds24 동기화 — 이 파일들은 사용자 클라이언트를 만들지 않는다.
    for (const rel of ["src/lib/beds24/room-sync.ts", "src/lib/beds24/inventory-sync.ts", "src/lib/beds24/process-webhook-booking.ts", "src/lib/beds24/properties-room-master-sync.ts", "src/lib/beds24/webhook-handler.ts", "src/actions/ops-calendar.ts"]) {
      expect(userClient.test(text(rel)), rel).toBe(false);
    }
    // service 를 인자로 받는 곳은 타입이 service 클라이언트다.
    for (const rel of ["src/lib/annual-leave-server.ts", "src/lib/annual-leave-requests-server.ts", "src/lib/transport-reimbursement.ts"]) {
      expect(text(rel), rel).toContain("type Service = ReturnType<typeof getSupabaseServiceClient>;");
      expect(userClient.test(text(rel)), rel).toBe(false);
    }
    expect(text("src/app/admin/settings/sales-calendar/actions.ts")).toMatch(/supabase: getSupabaseServiceClient\(\)/);
    expect(text("src/app/admin/settings/properties/actions.ts")).toMatch(/function scopedDb\([^)]*\)[^{]*\{\s*return orgScoped\(getSupabaseServiceClient\(\), ctx\.organizationId\);/);
  });

  it("근태 본체(src/lib/attendance) — 모든 표 접근이 service 클라이언트다(세션 · 앱 사용자 클라이언트 없음)", () => {
    const files = listSourceFiles(join(ROOT, "src/lib/attendance"));
    const names = files.map((full) => full.slice(ROOT.length + 1));
    for (const core of ["break-core", "punch-core", "reminder-core"]) expect(names).toContain(`src/lib/attendance/${core}.ts`);
    for (const full of files) {
      const source = readFileSync(full, "utf8");
      expect(userClient.test(source), full).toBe(false);
      // `.from("표")` 의 받는 쪽은 모두 `service`.
      const receivers = [...source.matchAll(/([\w.()]+)\s*\.from\(\s*["'`]/g)].map((m) => m[1]);
      expect(receivers.length, full).toBe(source.split(/\.from\(\s*["'`]/).length - 1);
      expect(receivers.filter((receiver) => receiver !== "service"), full).toEqual([]);
      // 그 `service` 는 여기서 만든 서비스 클라이언트이거나, 타입이 서비스 클라이언트인 인자다.
      for (const [, made] of source.matchAll(/\bservice\s*=\s*([^;]+);/g)) expect(made.trim(), full).toBe("getSupabaseServiceClient()");
      for (const [, type] of source.matchAll(/\bservice:\s*([^,)\n]+(?:\(\))?)/g)) {
        expect(["ReturnType<typeof getSupabaseServiceClient>", "Service"], full).toContain(type.trim());
      }
      if (/\bservice: Service\b/.test(source)) expect(source, full).toContain("type Service = ReturnType<typeof getSupabaseServiceClient>;");
      expect(source, full).toMatch(/import (?:type )?\{ getSupabaseServiceClient \} from "@\/lib\/supabase\/service";/);
    }
  });

  it("사용자 클라이언트도 만드는 파일 — 쓰는 줄의 받는 쪽은 service 뿐", () => {
    const mixed = writes.filter((w) => userClient.test(readFileSync(join(ROOT, w.rel), "utf8")));
    expect([...new Set(mixed.map((w) => w.rel))].sort()).toEqual([
      "src/app/ops/console-actions.ts",
      "src/lib/complaints.ts",
      "src/lib/external-reviews.ts",
    ]);
    for (const w of mixed) expect(["service", "untyped(service)"], `${w.rel}:${w.line}`).toContain(w.receiver.replace(/^await\s+/, ""));
  });

  it("직원 앱 API 의 사용자 클라이언트를 쓰는 파일은 이 표들에 쓰지 않는다", () => {
    const appClientFiles = listSourceFiles(join(ROOT, "src")).filter((full) =>
      /createAppUserClient\(|createAppAuthClient\(/.test(readFileSync(full, "utf8")),
    );
    expect(appClientFiles.map((full) => full.slice(ROOT.length + 1))).toContain("src/lib/app-api/supabase.ts");
    const writers = new Set(writes.map((w) => w.rel));
    for (const full of appClientFiles) expect(writers.has(full.slice(ROOT.length + 1)), full).toBe(false);
  });

  it("scripts/ — 이 표들에 쓰는 것은 서비스 키로 도는 개발용 시드 · 정리 스크립트뿐이다", () => {
    const text = (rel: string) => readFileSync(join(ROOT, rel), "utf8");
    // 새 스크립트가 생기면 서비스 키로 도는지 확인하고 더한다.
    expect([...new Set(scriptWrites.map((w) => w.rel))].sort()).toEqual(SCRIPT_WRITERS);
    for (const rel of SCRIPT_WRITERS) {
      const body = text(rel);
      // 서비스 키를 직접 읽거나, 서비스 키 클라이언트를 만드는 같은 폴더의 공용 파일을 불러 쓴다.
      const helpers = [...body.matchAll(/(?:require\(|from\s+)["'](\.\/[\w.-]+)["']/g)]
        .map((m) => join("scripts/dev", m[1]))
        .flatMap((base) => ["", ".js", ".mjs", ".ts"].map((suffix) => base + suffix))
        .filter((candidate) => existsSync(join(ROOT, candidate)) && !candidate.endsWith("/dev"));
      const sources = [body, ...helpers.map(text)];
      expect(sources.some((source) => /SUPABASE_SERVICE_ROLE_KEY/.test(source)), rel).toBe(true);
      // 사용자 권한 키(anon · publishable)로는 클라이언트를 만들지 않는다.
      for (const source of sources) expect(source, rel).not.toMatch(/createClient\([^)]*(ANON_KEY|PUBLISHABLE)/);
    }
  });
});

type Db = {
  query: <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<{ rows: T[] }>;
  exec: (sql: string) => Promise<unknown>;
};

const ORG = "00000000-0000-4000-8000-00000000000a";
const USER = "10000000-0000-4000-8000-000000000001";
const ROOM = "30000000-0000-4000-8000-000000000001";
/** 저장소 마이그레이션에 없는(환경에만 있는) 표 — 이름은 지어낸 것. RLS 꺼짐 · 읽기 권한 없음. */
const STRAY_TABLE = "_stray_copy_20260101";

/** 칸 단위 REFERENCES 만 있는 표(지어낸 이름) — 1단계가 칸 acl 도 보는지 확인한다. */
const COLUMN_REFS_TABLE = "column_refs_only";

const COLUMN_REFS_LINE = `C|${COLUMN_REFS_TABLE}.id|authenticated|REFERENCES`;

type Defaults = "local" | "minimal";

/**
 * Supabase 에 원래 있는 것(역할 · auth.uid · 기본 권한) + 표를 줄인 모양.
 * 기본 권한: local = 로컬 Supabase(브라우저 역할에 전부), minimal = 쓰지 않는 네 권한만 붙는 환경.
 */
const schema = (defaults: Defaults, withStray: boolean) => `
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
  alter default privileges for role postgres in schema public
    grant ${defaults === "local" ? "all" : "truncate, references, trigger, maintain"} on tables to anon, authenticated, service_role;

  create table public.organizations (id uuid primary key, name text not null default 'org');
  create table public.properties (id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations(id), name text);
  create table public.rooms (id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations(id), label text);
  create table public.annual_leave_baselines (id uuid primary key default gen_random_uuid(), organization_id uuid not null, user_id uuid, note text);
  create table public.annual_leave_requests (id uuid primary key default gen_random_uuid(), organization_id uuid not null, user_id uuid, note text);
  create table public.attendance_open_session_reminders (id uuid primary key default gen_random_uuid(), organization_id uuid not null, user_id uuid, note text);
  create table public.complaint_comments (id uuid primary key default gen_random_uuid(), organization_id uuid not null, user_id uuid, note text);
  create table public.customer_complaints (id uuid primary key default gen_random_uuid(), organization_id uuid not null, user_id uuid, note text);
  create table public.membership_permission_overrides (id uuid primary key default gen_random_uuid(), organization_id uuid not null, user_id uuid, note text);
  create table public.transport_reimbursement_reports (id uuid primary key default gen_random_uuid(), organization_id uuid not null, user_id uuid, total int not null default 0);
  create table public.transport_reimbursement_items (id uuid primary key default gen_random_uuid(), organization_id uuid not null, user_id uuid,
    report_id uuid not null references public.transport_reimbursement_reports(id) on delete cascade, amount int not null);
  create table public.transport_reimbursement_item_images (id uuid primary key default gen_random_uuid(), organization_id uuid not null, user_id uuid, note text);

  -- 정책이 받쳐 주는 쓰기가 있는 표(본인 줄) — 방을 외래 키로 가리킨다.
  create table public.lost_items (id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations(id),
    room_id uuid references public.rooms(id), user_id uuid not null, note text);
  -- 점검 모드: anon 도 읽는다 · 고치기는 칸 단위.
  create table public.platform_service_pause (id int primary key, active boolean not null default false, message_ko text, updated_by uuid);
  -- 칸 단위 SELECT 만 있는 표.
  create table public.reservations (id uuid primary key default gen_random_uuid(), organization_id uuid not null, guest_name text, secret_note text);
  -- 예전 회수(truncate · references · trigger)가 지나간 표 — PG17 의 MAINTAIN 만 남아 있다.
  create table public.beds24_price_jobs (id uuid primary key default gen_random_uuid(), organization_id uuid not null);
  -- 서비스 키만 쓰는 표.
  create table public.audit_only (id uuid primary key default gen_random_uuid(), note text);
  -- 파티션 표.
  create table public.event_log (id bigint not null, at date not null) partition by range (at);
  create table public.event_log_2026 partition of public.event_log for values from ('2026-01-01') to ('2027-01-01');
  -- PUBLIC 에 준 권한.
  create table public.public_granted (id int primary key);
  -- 표 단위 권한은 없고 칸 단위 REFERENCES 만 있는 표.
  create table public.${COLUMN_REFS_TABLE} (id int primary key, note text);
  ${withStray ? `create table public.${STRAY_TABLE} (id int primary key, note text);` : ""}

  -- 트랜잭션 안에서 도는 invoker 트리거(교통비 합계) — 쓰는 쪽 권한으로 돈다.
  create function public.sync_transport_report_total() returns trigger language plpgsql as $f$
  begin
    update public.transport_reimbursement_reports r
       set total = (select coalesce(sum(i.amount), 0) from public.transport_reimbursement_items i where i.report_id = r.id)
     where r.id = coalesce(new.report_id, old.report_id);
    return null;
  end $f$;
  create trigger transport_items_sync_total after insert or update or delete on public.transport_reimbursement_items
    for each row execute function public.sync_transport_report_total();
  -- security definer 로 쓰는 길(소유자 권한) — 호출만 authenticated.
  create function public.write_reminder_as_owner(p_org uuid) returns void language sql security definer set search_path = '' as
    $f$ insert into public.attendance_open_session_reminders (organization_id, user_id, note) values (p_org, auth.uid(), 'definer') $f$;
  revoke all on function public.write_reminder_as_owner(uuid) from public;
  grant execute on function public.write_reminder_as_owner(uuid) to authenticated;

  do $$
  declare t text;
  begin
    foreach t in array array[${[...NO_WRITE_POLICY_TABLES, "organizations", "lost_items", "platform_service_pause", "reservations", "beds24_price_jobs", "audit_only"].map((t) => `'${t}'`).join(",")}]
    loop
      execute format('alter table public.%I enable row level security', t);
      execute format('grant all on public.%I to service_role', t);
    end loop;
    -- 읽기 정책만 있는 표 11개 — 마이그레이션이 준 권한(select, insert, update, delete).
    foreach t in array array[${NO_WRITE_POLICY_TABLES.map((t) => `'${t}'`).join(",")}]
    loop
      execute format('grant select, insert, update, delete on public.%I to authenticated', t);
      execute format('create policy "members read" on public.%I for select to authenticated using (true)', t);
    end loop;
  end $$;

  grant select, insert, delete on public.organizations to authenticated;
  grant update (name) on public.organizations to authenticated;
  create policy "read" on public.organizations for select using (true);
  create policy "create" on public.organizations for insert with check (auth.uid() is not null);

  grant select, insert, update, delete on public.lost_items to authenticated;
  create policy "own rows" on public.lost_items for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

  revoke all on public.platform_service_pause from anon, authenticated;
  grant select on public.platform_service_pause to anon, authenticated;
  grant update (active, message_ko) on public.platform_service_pause to authenticated;
  create policy "read" on public.platform_service_pause for select using (true);
  create policy "edit" on public.platform_service_pause for update to authenticated using (true) with check (true);

  revoke all on public.reservations from anon, authenticated;
  grant select (id, organization_id, guest_name) on public.reservations to authenticated;
  create policy "read" on public.reservations for select to authenticated using (true);

  revoke all on public.beds24_price_jobs from anon;
  revoke insert, update, delete, truncate, references, trigger on public.beds24_price_jobs from authenticated;
  grant select on public.beds24_price_jobs to authenticated;
  grant maintain on public.beds24_price_jobs to authenticated;

  revoke all on public.audit_only from anon, authenticated;
  revoke all on public.${COLUMN_REFS_TABLE} from anon, authenticated;
  grant references (id) on public.${COLUMN_REFS_TABLE} to authenticated;
  grant truncate on public.public_granted to public;
  ${withStray ? `revoke select, insert, update, delete on public.${STRAY_TABLE} from anon, authenticated;
  grant truncate, references, trigger, maintain on public.${STRAY_TABLE} to anon, authenticated;` : ""}

  insert into public.organizations (id) values ('${ORG}');
  insert into public.rooms (id, organization_id, label) values ('${ROOM}', '${ORG}', '101');
  insert into public.properties (organization_id, name) values ('${ORG}', 'p');
  insert into public.lost_items (organization_id, room_id, user_id, note) values ('${ORG}', '${ROOM}', '${USER}', 'mine');
  insert into public.platform_service_pause (id) values (1);
  insert into public.reservations (organization_id, guest_name, secret_note) values ('${ORG}', 'guest', 'secret');
  insert into public.audit_only (note) values ('x');
  ${withStray ? `insert into public.${STRAY_TABLE} values (1, 'kept');` : ""}
`;

/** 표 · 칸 · 기본 권한을 한 줄씩(종류 | 대상 | 받는 역할 | 권한). */
const SNAPSHOT = `
  select 'T|' || c.relname || '|' || case when a.grantee = 0 then 'PUBLIC' else a.grantee::regrole::text end || '|' || a.privilege_type as line
    from pg_class c cross join lateral aclexplode(c.relacl) a
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
  union all
  select 'C|' || c.relname || '.' || att.attname || '|' || case when a.grantee = 0 then 'PUBLIC' else a.grantee::regrole::text end || '|' || a.privilege_type
    from pg_attribute att join pg_class c on c.oid = att.attrelid cross join lateral aclexplode(att.attacl) a
   where c.relnamespace = 'public'::regnamespace
  union all
  select 'D|' || d.defaclrole::regrole::text || '|' || a.grantee::regrole::text || '|' || a.privilege_type
    from pg_default_acl d cross join lateral aclexplode(d.defaclacl) a
   where d.defaclobjtype = 'r'
  order by 1`;

async function openDb(defaults: Defaults, withStray: boolean): Promise<Db> {
  const base = join(PGLITE_DIR!, "node_modules/@electric-sql/pglite/dist");
  const { PGlite } = await import(pathToFileURL(join(base, "index.js")).href);
  const db = new PGlite() as Db;
  await db.exec(schema(defaults, withStray));
  return db;
}

const snapshot = async (db: Db) => (await db.query<{ line: string }>(SNAPSHOT)).rows.map((r) => r.line);

/** 역할(과 로그인 사용자)로 한 문장을 돌린다. 되돌리는 트랜잭션 안이라 성공해도 남지 않는다. 실패면 SQLSTATE · 메시지. */
async function attempt(db: Db, role: string, statement: string, keep = false): Promise<{ ok: true; rows: Record<string, unknown>[] } | { ok: false; code: string; message: string }> {
  await db.exec("begin");
  try {
    await db.query("select set_config('request.jwt.claim.sub', $1, true)", [role === "authenticated" ? USER : ""]);
    await db.exec(`set local role ${role}`);
    const { rows } = await db.query(statement);
    await db.exec(keep ? "commit" : "rollback");
    return { ok: true, rows };
  } catch (error) {
    await db.exec("rollback");
    const e = error as { code?: string; message?: string };
    return { ok: false, code: e.code ?? "", message: e.message ?? "" };
  }
}

const DENIED = (table: string) => ({ ok: false, code: "42501", message: `permission denied for table ${table}` });

/** 마이그레이션을 그대로 돌린다(자기 begin … commit 포함). 실패하면 되돌리고 메시지를 돌려준다. */
async function apply(db: Db, text = raw): Promise<string | null> {
  try {
    await db.exec(text);
    return null;
  } catch (error) {
    await db.exec("rollback");
    return (error as { message?: string }).message ?? "error";
  }
}

describe.skipIf(!PGLITE_DIR)("표 권한 정리 (c-1) 적용 전 → 적용 뒤 — 실제 역할, PGlite", () => {
  let db: Db;
  let before: string[];
  let after: string[];
  const pre: Record<string, Awaited<ReturnType<typeof attempt>>> = {};

  beforeAll(async () => {
    db = await openDb("local", true);
    before = await snapshot(db);
    pre.authTruncate = await attempt(db, "authenticated", "truncate public.annual_leave_requests");
    pre.anonTruncate = await attempt(db, "anon", "truncate public.customer_complaints");
    pre.strayTruncate = await attempt(db, "anon", `truncate public.${STRAY_TABLE}`);
    pre.publicTruncate = await attempt(db, "anon", "truncate public.public_granted");
    pre.partitionTruncate = await attempt(db, "authenticated", "truncate public.event_log");
    pre.rlsInsert = await attempt(db, "authenticated", `insert into public.properties (organization_id, name) values ('${ORG}', 'x')`);
    pre.rlsUpdate = await attempt(db, "authenticated", "update public.rooms set label = 'x' returning id");
    pre.forUpdate = await attempt(db, "authenticated", "select id from public.rooms for update");
    expect(await apply(db)).toBeNull();
    after = await snapshot(db);
  });

  it("적용 전 — 브라우저 역할의 TRUNCATE 가 실제로 됐다(RLS 는 TRUNCATE 를 거르지 않는다)", () => {
    for (const key of ["authTruncate", "anonTruncate", "strayTruncate", "publicTruncate", "partitionTruncate"]) {
      expect(pre[key], key).toMatchObject({ ok: true });
    }
  });

  it("적용 전 — 2단계 표의 줄 쓰기는 이미 RLS 가 막고 있었다(넣기 거절 · 고치기 0줄)", () => {
    expect(pre.rlsInsert).toMatchObject({ ok: false, code: "42501" });
    expect((pre.rlsInsert as { message: string }).message).toMatch(/row-level security/);
    expect(pre.rlsUpdate).toEqual({ ok: true, rows: [] });
  });

  it("적용 뒤 — 모든 표에서 public · anon · authenticated 의 TRUNCATE · REFERENCES · TRIGGER · MAINTAIN 이 없다", () => {
    const left = after.filter((line) => {
      const [kind, , grantee, privilege] = line.split("|");
      return kind !== "D" && (BROWSER_ROLES as readonly string[]).includes(grantee) && (UNUSED as readonly string[]).includes(privilege);
    });
    expect(left).toEqual([]);
  });

  it("적용 뒤 — TRUNCATE 는 두 역할 모두 거절(일반 표 · 파티션 표 · PUBLIC 으로 받았던 표 · 저장소에 없는 표)", async () => {
    for (const role of ["anon", "authenticated"]) {
      for (const table of ["annual_leave_requests", "customer_complaints", "lost_items", "organizations", "event_log", "event_log_2026", "public_granted", "beds24_price_jobs", STRAY_TABLE]) {
        expect(await attempt(db, role, `truncate public.${table}`), `${role} ${table}`).toEqual(DENIED(table));
      }
    }
    // 저장소에 없는 표 — 줄은 그대로, 브라우저 역할 권한은 하나도 없다.
    expect((await db.query(`select note from public.${STRAY_TABLE}`)).rows).toEqual([{ note: "kept" }]);
    expect(after.filter((line) => line.startsWith(`T|${STRAY_TABLE}|`) && !line.includes("|postgres|") && !line.includes("|service_role|"))).toEqual([]);
  });

  it("적용 뒤 — 예전 회수가 놓친 MAINTAIN 도 거뒀다(읽기는 그대로)", async () => {
    expect(before).toContain("T|beds24_price_jobs|authenticated|MAINTAIN");
    expect(after).not.toContain("T|beds24_price_jobs|authenticated|MAINTAIN");
    expect(await attempt(db, "authenticated", "lock table public.beds24_price_jobs in access exclusive mode")).toEqual(DENIED("beds24_price_jobs"));
    expect(await attempt(db, "authenticated", "select count(*)::int as n from public.beds24_price_jobs")).toEqual({ ok: true, rows: [{ n: 0 }] });
  });

  it("칸 단위 REFERENCES 만 있는 표도 거둔다(표 acl 에는 안 보여도 칸 acl 을 본다)", async () => {
    expect(before).toContain(COLUMN_REFS_LINE);
    expect(before.filter((line) => line.startsWith(`T|${COLUMN_REFS_TABLE}|`) && /\|(anon|authenticated|PUBLIC)\|/.test(line))).toEqual([]);
    expect(after).not.toContain(COLUMN_REFS_LINE);
    expect(after.filter((line) => line.startsWith(`C|${COLUMN_REFS_TABLE}.`))).toEqual([]);
    expect(
      (await db.query<{ ok: boolean }>(`select has_column_privilege('authenticated', 'public.${COLUMN_REFS_TABLE}', 'id', 'REFERENCES') as ok`)).rows,
    ).toEqual([{ ok: false }]);
  });

  it("빠진 권한은 의도한 것뿐이고 새로 생긴 권한은 없다", () => {
    const afterSet = new Set(after);
    const beforeSet = new Set(before);
    expect(after.filter((line) => !beforeSet.has(line))).toEqual([]);
    const removed = before.filter((line) => !afterSet.has(line));
    const unexpected = removed.filter((line) => {
      const [kind, target, grantee, privilege] = line.split("|");
      if (!(BROWSER_ROLES as readonly string[]).includes(grantee)) return true;
      // 칸 권한은 빠지지 않는다 — 칸 단위 REFERENCES 하나만 예외(표 단위 회수가 같이 지운다 · 의도한 것).
      if ((UNUSED as readonly string[]).includes(privilege)) return kind === "C" && line !== COLUMN_REFS_LINE;
      if (kind !== "T") return true;
      if ((NO_WRITE_POLICY_TABLES as readonly string[]).includes(target)) return !["INSERT", "UPDATE", "DELETE"].includes(privilege);
      return !(target === "organizations" && privilege === "DELETE");
    });
    expect(unexpected).toEqual([]);
    // 2단계가 실제로 뺐다 — 표 11개 × 3 + organizations DELETE(authenticated).
    const stage2 = removed.filter((line) => /\|authenticated\|(INSERT|UPDATE|DELETE)$/.test(line));
    expect(stage2).toHaveLength(NO_WRITE_POLICY_TABLES.length * 3 + 1);
  });

  it("service_role 권한은 한 줄도 바뀌지 않았다 · TRUNCATE 도 그대로 된다", async () => {
    const mine = (lines: string[]) => lines.filter((line) => line.split("|")[2] === "service_role");
    expect(mine(after)).toEqual(mine(before));
    expect(mine(after)).toContain("D|postgres|service_role|TRUNCATE");
    expect(await attempt(db, "service_role", "truncate public.audit_only")).toMatchObject({ ok: true });
    expect(await attempt(db, "service_role", `insert into public.properties (organization_id, name) values ('${ORG}', 's') returning name`)).toEqual({ ok: true, rows: [{ name: "s" }] });
  });

  it("읽기는 그대로 — 2단계 표 · 칸 단위 SELECT · 점검 모드의 anon SELECT", async () => {
    for (const table of [...NO_WRITE_POLICY_TABLES, "organizations", "lost_items"]) {
      expect(await attempt(db, "authenticated", `select count(*)::int as n from public.${table}`), table).toMatchObject({ ok: true });
    }
    expect(await attempt(db, "authenticated", "select name from public.properties")).toEqual({ ok: true, rows: [{ name: "p" }] });
    expect(await attempt(db, "authenticated", "select guest_name from public.reservations")).toEqual({ ok: true, rows: [{ guest_name: "guest" }] });
    expect(await attempt(db, "authenticated", "select secret_note from public.reservations")).toEqual(DENIED("reservations"));
    expect(await attempt(db, "anon", "select active from public.platform_service_pause")).toEqual({ ok: true, rows: [{ active: false }] });
    expect(after.filter((line) => line.startsWith("T|platform_service_pause|anon|"))).toEqual(["T|platform_service_pause|anon|SELECT"]);
  });

  it("정책이 받쳐 주는 쓰기는 그대로 — 넣기 · 고치기 · 지우기, 외래 키로 가리키는 방 표의 권한을 거둬도 됨", async () => {
    const insert = await attempt(db, "authenticated", `insert into public.lost_items (organization_id, room_id, user_id, note) values ('${ORG}', '${ROOM}', '${USER}', 'new') returning note`);
    expect(insert).toEqual({ ok: true, rows: [{ note: "new" }] });
    expect(await attempt(db, "authenticated", "update public.lost_items set note = 'edited' returning note")).toEqual({ ok: true, rows: [{ note: "edited" }] });
    expect(await attempt(db, "authenticated", "delete from public.lost_items returning note")).toEqual({ ok: true, rows: [{ note: "mine" }] });
    // 회사 만들기(INSERT 정책 있음)와 organizations 의 칸 단위 UPDATE 권한은 남는다.
    expect(await attempt(db, "authenticated", "insert into public.organizations (id) values (gen_random_uuid()) returning name")).toEqual({ ok: true, rows: [{ name: "org" }] });
    expect(after).toContain("C|organizations.name|authenticated|UPDATE");
    expect(after).toContain("T|organizations|authenticated|INSERT");
    expect(after).not.toContain("T|organizations|authenticated|DELETE");
  });

  it("칸 단위 UPDATE 는 그대로 — 허용한 칸은 되고 다른 칸은 거절", async () => {
    expect(await attempt(db, "authenticated", "update public.platform_service_pause set active = true, message_ko = 'm' returning active")).toEqual({ ok: true, rows: [{ active: true }] });
    expect(await attempt(db, "authenticated", `update public.platform_service_pause set updated_by = '${USER}'`)).toEqual(DENIED("platform_service_pause"));
    expect(await attempt(db, "anon", "update public.platform_service_pause set active = true")).toEqual(DENIED("platform_service_pause"));
  });

  it("2단계 표 — 사용자 역할의 쓰기 · FOR UPDATE 는 이제 권한에서 거절(전에는 RLS 거절 · 0줄), 삭제도", async () => {
    for (const role of ["anon", "authenticated"]) {
      for (const table of NO_WRITE_POLICY_TABLES) {
        expect(await attempt(db, role, `delete from public.${table}`), `${role} ${table}`).toEqual(DENIED(table));
        expect(await attempt(db, role, `update public.${table} set organization_id = organization_id`), `${role} ${table}`).toEqual(DENIED(table));
        expect(await attempt(db, role, `insert into public.${table} default values`), `${role} ${table}`).toEqual(DENIED(table));
      }
      expect(await attempt(db, role, "delete from public.organizations"), role).toEqual(DENIED("organizations"));
    }
    // FOR UPDATE 는 UPDATE 권한이 필요하다 — 그래서 사용자 권한으로 잠그는 함수 · 코드가 없는지 먼저 확인했다((b) · 머리 주석).
    expect(pre.forUpdate).toMatchObject({ ok: true });
    expect(await attempt(db, "authenticated", "select id from public.rooms for update")).toEqual(DENIED("rooms"));
  });

  it("security definer 함수 · service_role 의 invoker 트리거로 쓰는 길은 그대로", async () => {
    const viaDefiner = await attempt(db, "authenticated", `select public.write_reminder_as_owner('${ORG}')`, true);
    expect(viaDefiner).toMatchObject({ ok: true });
    expect((await db.query("select note from public.attendance_open_session_reminders")).rows).toEqual([{ note: "definer" }]);
    const viaTrigger = await attempt(
      db,
      "service_role",
      `with r as (insert into public.transport_reimbursement_reports (organization_id) values ('${ORG}') returning id)
       insert into public.transport_reimbursement_items (organization_id, report_id, amount) select '${ORG}', r.id, 700 from r returning amount`,
      true,
    );
    expect(viaTrigger).toEqual({ ok: true, rows: [{ amount: 700 }] });
    expect((await db.query("select total from public.transport_reimbursement_reports")).rows).toEqual([{ total: 700 }]);
  });

  it("새로 만든 표 — 브라우저 역할에 네 권한이 붙지 않는다 · 다른 기본값과 service_role 은 그대로", async () => {
    await db.exec("create table public.made_after (id int primary key); create table public.made_after_p (id int, at date) partition by range (at);");
    const lines = (await snapshot(db)).filter((line) => /^T\|made_after(_p)?\|/.test(line));
    for (const table of ["made_after", "made_after_p"]) {
      for (const role of ["anon", "authenticated"]) {
        const got = lines.filter((line) => line.startsWith(`T|${table}|${role}|`)).map((line) => line.split("|")[3]).sort();
        expect(got, `${table} ${role}`).toEqual(["DELETE", "INSERT", "SELECT", "UPDATE"]);
      }
      const service = lines.filter((line) => line.startsWith(`T|${table}|service_role|`)).map((line) => line.split("|")[3]).sort();
      expect(service, table).toEqual(["DELETE", "INSERT", "MAINTAIN", "REFERENCES", "SELECT", "TRIGGER", "TRUNCATE", "UPDATE"]);
    }
    expect(await attempt(db, "authenticated", "truncate public.made_after")).toEqual(DENIED("made_after"));
    expect(await attempt(db, "anon", "truncate public.made_after")).toEqual(DENIED("made_after"));
    expect(await attempt(db, "service_role", "truncate public.made_after")).toMatchObject({ ok: true });
    await db.exec("drop table public.made_after; drop table public.made_after_p;");
  });

  it("두 번 돌려도 같다", async () => {
    const first = await snapshot(db);
    expect(await apply(db)).toBeNull();
    expect(await snapshot(db)).toEqual(first);
  });
});

describe.skipIf(!PGLITE_DIR)("표 권한 정리 (c-2) 저장소에 없는 표가 없는 환경 · 네 권한만 기본으로 붙는 환경", () => {
  let db: Db;
  let before: string[];
  let after: string[];

  beforeAll(async () => {
    db = await openDb("minimal", false);
    before = await snapshot(db);
    expect(await apply(db)).toBeNull();
    expect(await apply(db)).toBeNull();
    after = await snapshot(db);
  });

  it("그 표가 없어도 그대로 적용된다 · 남은 네 권한 없음", async () => {
    expect((await db.query("select to_regclass($1) as t", [`public.${STRAY_TABLE}`])).rows).toEqual([{ t: null }]);
    expect(before.some((line) => /\|(anon|authenticated)\|TRUNCATE$/.test(line))).toBe(true);
    expect(after.filter((line) => /^[TC]\|.*\|(anon|authenticated|PUBLIC)\|(TRUNCATE|REFERENCES|TRIGGER|MAINTAIN)$/.test(line))).toEqual([]);
  });

  it("기본 권한 — 브라우저 역할 줄이 사라지고 service_role 만 남는다 · 새 표에는 브라우저 역할 권한이 하나도 없다", async () => {
    expect(after.filter((line) => line.startsWith("D|")).sort()).toEqual(
      ["MAINTAIN", "REFERENCES", "TRIGGER", "TRUNCATE"].map((p) => `D|postgres|service_role|${p}`),
    );
    await db.exec("create table public.made_after (id int primary key)");
    const lines = (await snapshot(db)).filter((line) => line.startsWith("T|made_after|"));
    expect(lines.filter((line) => /\|(anon|authenticated|PUBLIC)\|/.test(line))).toEqual([]);
    expect(await attempt(db, "authenticated", "select 1 from public.made_after")).toEqual(DENIED("made_after"));
    // 필요한 권한은 표를 만드는 마이그레이션이 직접 준다 — 그 관행은 그대로 동작한다.
    await db.exec("grant select on public.made_after to authenticated");
    expect(await attempt(db, "authenticated", "select count(*)::int as n from public.made_after")).toEqual({ ok: true, rows: [{ n: 0 }] });
    expect(await attempt(db, "authenticated", "truncate public.made_after")).toEqual(DENIED("made_after"));
  });

  it("점검 모드의 anon SELECT 는 이 환경에서도 유일하게 남는 anon 권한이다", () => {
    expect(after.filter((line) => /^[TC]\|[^|]+\|anon\|/.test(line))).toEqual(["T|platform_service_pause|anon|SELECT"]);
  });
});

describe.skipIf(!PGLITE_DIR)("표 권한 정리 (c-3) 회수 전 스스로 확인 — 쓰이는 권한이면 멈추고 아무것도 바꾸지 않는다", () => {
  let db: Db;
  let before: string[];

  beforeAll(async () => {
    db = await openDb("local", false);
    before = await snapshot(db);
  });

  it("2단계 표에 쓰기 정책이 있으면 예외 · 전체 되돌림(1단계 회수도 남지 않는다)", async () => {
    await db.exec(`create policy "members write" on public.rooms for update to authenticated using (true) with check (true)`);
    expect(await apply(db)).toMatch(/write policy exists, grant is in use \(rooms: members write\)/);
    expect(await snapshot(db)).toEqual(before);
    await db.exec(`drop policy "members write" on public.rooms`);
  });

  it("organizations 에 DELETE 정책이 있으면 예외(INSERT 정책은 괜찮다)", async () => {
    await db.exec(`create policy "remove" on public.organizations for delete using (true)`);
    expect(await apply(db)).toMatch(/write policy exists, grant is in use \(organizations: remove\)/);
    expect(await snapshot(db)).toEqual(before);
    await db.exec(`drop policy "remove" on public.organizations`);
  });

  it("2단계 표에 칸 단위 쓰기 권한이 있으면 예외(표 단위 revoke 가 칸 권한까지 지우므로)", async () => {
    await db.exec("grant update (label) on public.rooms to authenticated");
    expect(await apply(db)).toMatch(/column-level write grant exists \(rooms\.label\)/);
    expect((await snapshot(db)).filter((line) => line !== "C|rooms.label|authenticated|UPDATE")).toEqual(before);
    await db.exec("revoke update (label) on public.rooms from authenticated");
  });

  it("읽기 정책 · RESTRICTIVE 정책만 있으면 그대로 적용된다", async () => {
    await db.exec(`create policy "org selected" on public.customer_complaints as restrictive for all to authenticated using (true) with check (true)`);
    expect(await apply(db)).toBeNull();
    expect(await attempt(db, "authenticated", "truncate public.customer_complaints")).toEqual(DENIED("customer_complaints"));
  });
});

describe.skipIf(!PGLITE_DIR)("표 권한 정리 (c-4) 슈퍼유저가 아닌 역할로 실행 — 소유하지 않은 표는 건너뛴다", () => {
  it("postgres 소속 역할로 돌리면 postgres 소유 표는 거두고, 다른 역할 소유 표는 그대로 둔 채 끝까지 간다", async () => {
    const db = await openDb("local", false);
    await db.exec(`
      create role platform_owner;
      grant create on schema public to platform_owner;
      set role platform_owner;
      create table public.owned_elsewhere (id int primary key);
      grant truncate on public.owned_elsewhere to anon;
      reset role;
      create role dashboard_runner;
      grant postgres to dashboard_runner;
    `);
    const before = await snapshot(db);
    await db.exec("set role dashboard_runner");
    const applied = await apply(db);
    await db.exec("reset role");
    expect(applied).toBeNull();
    const after = await snapshot(db);
    expect(after).toContain("T|owned_elsewhere|anon|TRUNCATE");
    const left = after.filter((line) => /^T\|.*\|(anon|authenticated|PUBLIC)\|(TRUNCATE|REFERENCES|TRIGGER|MAINTAIN)$/.test(line));
    expect(left).toEqual(["T|owned_elsewhere|anon|TRUNCATE"]);
    expect(after.filter((line) => /^D\|postgres\|(anon|authenticated)\|(TRUNCATE|REFERENCES|TRIGGER|MAINTAIN)$/.test(line))).toEqual([]);
    expect(before.filter((line) => line.split("|")[2] === "service_role")).toEqual(after.filter((line) => line.split("|")[2] === "service_role"));
  });
});
