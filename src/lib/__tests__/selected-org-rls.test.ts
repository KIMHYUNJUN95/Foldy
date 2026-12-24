import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * PMS 0-F 안 C — 「선택한 회사」 RLS 덧대기(2026-12-08) 가드.
 * 문서: docs/engineering/17-multi-tenant-foundation.md §3-4 · docs/engineering/05-rls-permissions.md 「선택한 회사 덧대기」.
 *
 * (a) 마이그레이션 202612080201(도우미) · 202612080202(1차 표 RESTRICTIVE 정책)의 모양.
 * (b) 1차에서 뺀 표(급여 · 계좌 · checkin 스키마)는 사용자 역할(authenticated · anon) 권한이 없어서 뺀 것이다 —
 *     뒤 마이그레이션이 그 권한을 다시 주면 이 덧대기 밖에서 열리므로 실패한다(넣으려면 정책도 같이).
 * (c) 1차 표를 사용자 클라이언트로 읽는 파일은 `getSessionSupabaseClient(session)` 만 쓴다(머리말 `x-foldy-org`).
 *     머리말 없는 `getSupabaseServerClient()` 는 「1차 표를 읽지 않는 도우미」 표시가 붙은 줄만 남는다.
 */

const ROOT = process.cwd();
const MIGRATIONS_DIR = join(ROOT, "supabase/migrations");
const stripSqlComments = (sql: string) => sql.replace(/--.*$/gm, "");
const readMigration = (file: string) => stripSqlComments(readFileSync(join(MIGRATIONS_DIR, file), "utf8"));

const HELPER_FILE = "202612080201_selected_org_helper.sql";
const POLICY_FILE = "202612080202_selected_org_restrictive_1.sql";

/** 1차 표 — 202612080202 와 같아야 한다(문서 17 §3-4 표). */
const SELECTED_ORG_FIRST_WAVE_TABLES = [
  "reservations",
  "reservation_internal_notes",
  "guest_conversations",
  "guest_messages",
  "guest_message_outbox",
  "customer_complaints",
  "lost_items",
  "staff_id_documents",
  "job_applications",
  "attendance_sessions",
  "attendance_breaks",
  "attendance_correction_requests",
  "attendance_month_snapshots",
  "attendance_pay_allowances",
  "hourly_rate_history",
] as const;

/** 1차에서 뺀 개인 정보 · 돈 표 — 사용자 역할 권한이 없다(202612020101 에서 회수, 서버 키로만). */
const EXCLUDED_NO_USER_GRANT_TABLES = [
  "payroll_month_approvals",
  "payroll_month_approval_events",
  "payroll_payment_checks",
  "payroll_month_inputs",
  "payroll_member_settings",
  "org_payroll_settings",
  "member_bank_accounts",
  "member_bank_account_changes",
] as const;

/** 1차 표를 사용자 클라이언트로 읽는 파일(2026-12-08 옮김). 새 파일은 (c-2) 가 잡는다. */
const MIGRATED_FILES = [
  "src/app/admin/layout.tsx",
  "src/app/admin/lost-found/actions.ts",
  "src/app/mobile/calendar/page.tsx",
  "src/app/mobile/complaints/page.tsx",
  "src/app/mobile/lost-found/new/page.tsx",
  "src/app/mobile/maintenance/new/page.tsx",
  "src/app/mobile/requests/lost-found/actions.ts",
  "src/lib/admin-building-map.ts",
  "src/lib/admin-calendar-dashboard.ts",
  "src/lib/admin-cleaning.ts",
  "src/lib/admin-lost-found.ts",
  "src/lib/admin-maintenance.ts",
  "src/lib/complaints.ts",
  "src/lib/external-reviews.ts",
  "src/lib/home.ts",
  "src/lib/lost-found.ts",
  "src/lib/lost-item-create.ts",
  "src/lib/maintenance-create.ts",
  "src/lib/nav-badges.ts",
  "src/lib/ops-calendar.ts",
  "src/lib/ops-sales-summary-server.ts",
  "src/lib/reservation-internal-notes.ts",
  "src/lib/tasks.ts",
] as const;

const NO_FIRST_WAVE_MARK = "selected-org: 1차 표를 읽지 않는 도우미";

function listSourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "__tests__" || entry.name === "node_modules") continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) listSourceFiles(full, out);
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

describe("selected-org RLS (a) 마이그레이션 모양", () => {
  const helper = readMigration(HELPER_FILE);
  const policies = readMigration(POLICY_FILE);

  it("도우미는 SECURITY DEFINER · 빈 search_path · 머리말 x-foldy-org · 소속 안에서만 좁힘", () => {
    expect(helper).toMatch(/create or replace function public\.selected_organization_ids\(\)\s+returns uuid\[\]/);
    expect(helper).toMatch(/security definer/);
    expect(helper).toMatch(/set search_path = ''/);
    expect(helper).toMatch(/current_setting\('request\.headers', true\)/);
    expect(helper).toContain("'x-foldy-org'");
    expect(helper).toMatch(/v_member uuid\[\] := public\.current_user_active_organization_ids\(\)/);
    expect(helper).toMatch(/if v_org = any \(v_member\) then\s+return array\[v_org\];/);
    // 플랫폼 관리자도 머리말이 있으면 그 회사 하나 — 있는 회사일 때만(2026-12-08 독립 검사).
    expect(helper).toMatch(
      /if public\.is_platform_admin\(\) and exists \(select 1 from public\.organizations o where o\.id = v_org\) then\s+return array\[v_org\];/,
    );
    // 머리말 판정은 한 함수(header_raw)에서만 — ids 와 header_present 가 같은 규칙을 쓴다.
    expect(helper).toMatch(/v_raw text := public\.selected_organization_header_raw\(\);/);
    expect(helper).toMatch(/select public\.selected_organization_header_raw\(\) is not null;/);
    expect(helper.match(/current_setting\('request\.headers', true\)/g)).toHaveLength(1);
    for (const fn of ["selected_organization_ids", "selected_organization_header_present", "selected_organization_header_raw"]) {
      expect(helper).toContain(`revoke all on function public.${fn}() from public, anon;`);
      expect(helper).toContain(`grant execute on function public.${fn}() to authenticated, service_role;`);
    }
    expect(helper).not.toMatch(/to anon/);
  });

  it("1차 표마다 RESTRICTIVE · for all · to authenticated · using 과 with check 둘 다 같은 조건(InitPlan 감싸기)", () => {
    const cond =
      "((organization_id = any ((select public.selected_organization_ids())::uuid[])) or ((select public.is_platform_admin()) and not (select public.selected_organization_header_present())))";
    for (const table of SELECTED_ORG_FIRST_WAVE_TABLES) {
      const expected =
        `create policy "org selected: ${table}" on public.${table}\n` +
        `  as restrictive\n` +
        `  for all\n` +
        `  to authenticated\n` +
        `  using ${cond}\n` +
        `  with check ${cond};`;
      expect(policies, table).toContain(expected);
    }
    const created = [...policies.matchAll(/create policy "org selected: (\w+)"/g)].map((m) => m[1]);
    expect(created.sort()).toEqual([...SELECTED_ORG_FIRST_WAVE_TABLES].sort());
    expect(policies).not.toMatch(/as permissive/);
    // 플랫폼 관리자 예외는 머리말이 없을 때만 — 맨 `or (select public.is_platform_admin()))` 로 돌아가면 실패.
    expect(policies).not.toMatch(/or \(select public\.is_platform_admin\(\)\)\)/);
  });
});

describe("selected-org RLS (b) 1차에서 뺀 표는 사용자 역할 권한이 계속 없다", () => {
  const later = readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql") && f > "202612020101")
    .sort();

  it("급여 · 계좌 표에 authenticated · anon 권한을 다시 주지 않는다", () => {
    for (const file of later) {
      const sql = readMigration(file);
      for (const stmt of sql.split(";")) {
        if (!/\bgrant\b/i.test(stmt) || !/\bto\b[^;]*\b(authenticated|anon|public)\b/i.test(stmt)) continue;
        expect(stmt, `${file}: 스키마 전체 GRANT`).not.toMatch(/on\s+all\s+tables\s+in\s+schema\s+public/i);
        for (const table of EXCLUDED_NO_USER_GRANT_TABLES) {
          expect(stmt, `${file}: ${table}`).not.toMatch(new RegExp(`\\b${table}\\b`, "i"));
        }
      }
    }
  });

  it("checkin 스키마는 서비스 롤에만(어느 마이그레이션도 사용자 역할에 주지 않음)", () => {
    for (const file of readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql"))) {
      for (const stmt of readMigration(file).split(";")) {
        if (!/\bgrant\b/i.test(stmt) || !/(schema\s+checkin|checkin\.)/i.test(stmt)) continue;
        expect(stmt, file).not.toMatch(/\bto\b[^;]*\b(authenticated|anon|public)\b/i);
      }
    }
  });
});

describe("selected-org RLS (c) 1차 표 사용자 클라이언트는 머리말 붙은 것만", () => {
  it("옮긴 파일에는 머리말 없는 getSupabaseServerClient() 가 표시 없이 남지 않는다", () => {
    for (const rel of MIGRATED_FILES) {
      const lines = readFileSync(join(ROOT, rel), "utf8").split("\n");
      lines.forEach((line, i) => {
        if (!line.includes("getSupabaseServerClient(")) return;
        // 세션이 손에 없는 곳(요청당 캐시 도우미)은 확인된 회사 id 를 직접 싣는다 — getSessionSupabaseClient 가 하는 일과 같다.
        // 값이 이름일 때만 — `organizationId: null` · `undefined` 는 머리말을 싣지 않으므로 받지 않는다.
        if (/getSupabaseServerClient\(\{ organizationId(?:: (?!null\b|undefined\b)[A-Za-z_$][\w$.]*(?:\([\w$., ]*\))?)? \}\)/.test(line)) return;
        const marked = line.includes(NO_FIRST_WAVE_MARK) || (lines[i - 1] ?? "").includes(NO_FIRST_WAVE_MARK);
        expect(marked, `${rel}:${i + 1} — getSessionSupabaseClient(session) 을 쓴다`).toBe(true);
      });
    }
  });

  it("1차 표를 .from() 으로 읽고 사용자 클라이언트 팩토리를 가져오는 파일은 모두 옮긴 목록에 있다", () => {
    const tableAlt = SELECTED_ORG_FIRST_WAVE_TABLES.join("|");
    const fromFirstWave = new RegExp(`\\.from\\(\\s*["'\`](${tableAlt})["'\`]`);
    const offenders = listSourceFiles(join(ROOT, "src"))
      .map((full) => ({ full, rel: full.slice(ROOT.length + 1) }))
      .filter(({ full }) => {
        const text = readFileSync(full, "utf8");
        return fromFirstWave.test(text) && /\bgetSupabaseServerClient\b/.test(text);
      })
      .map(({ rel }) => rel)
      .filter((rel) => !(MIGRATED_FILES as readonly string[]).includes(rel));
    expect(offenders).toEqual([]);
  });

  it("getSessionSupabaseClient 는 세션 조직을 머리말 x-foldy-org 로 싣는다", () => {
    const server = readFileSync(join(ROOT, "src/lib/supabase/server.ts"), "utf8");
    expect(server).toContain('export const SELECTED_ORGANIZATION_HEADER = "x-foldy-org";');
    expect(server).toMatch(/global: \{ headers: \{ \[SELECTED_ORGANIZATION_HEADER\]: organizationId \} \}/);
    expect(server).toMatch(/getSupabaseServerClient\(\{ organizationId: sessionOrganizationId\(session\) \}\)/);
  });
});
