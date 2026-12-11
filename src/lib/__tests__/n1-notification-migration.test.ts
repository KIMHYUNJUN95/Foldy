import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 알림 N1 마이그레이션(202612200101) 정적 검사 — 표 · RLS · 권한 · 함수 권한 · 크론.
 * 실제 DB 동작(대기열 SKIP LOCKED · 넘기기 한 번만 · 보관 90일)은 로컬 Supabase 에서 따로 확인했다(문서 24 §8 기록).
 */

const sql = readFileSync(
  join(process.cwd(), "supabase/migrations/202612200101_n1_notification_engine.sql"),
  "utf8",
).replace(/--.*$/gm, "");

const TABLES = [
  "notification_org_settings",
  "notification_preferences",
  "notification_follows",
  "notification_scopes",
  "notification_deliveries",
  "notification_acks",
  "push_subscriptions",
  "device_push_tokens",
  "notification_usage_daily",
];

const USER_TABLES = [
  "notification_org_settings",
  "notification_preferences",
  "notification_follows",
  "notification_scopes",
  "push_subscriptions",
  "device_push_tokens",
];

const SERVICE_ONLY = ["notification_deliveries", "notification_acks", "notification_usage_daily"];

const SERVICE_FUNCTIONS = [
  "notification_member_candidates(uuid)",
  "notification_claim_deliveries(integer)",
  "notification_record_usage(uuid, text, integer)",
  "notification_finish_delivery(uuid, boolean, text, boolean)",
  "notification_advance_escalation(uuid, uuid, smallint, smallint, smallint, boolean)",
  "notification_due_escalations(integer)",
  "notification_escalation_failed(uuid, uuid, smallint)",
  "notification_ack(uuid, text, uuid)",
  "notification_retention_cleanup()",
  "notification_dispatch_cron_token_ok(text)",
  "notification_dispatch_tick()",
  "attendance_reminders_tick()",
];

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

describe("N1 알림 마이그레이션 — 표 · RLS", () => {
  it("표 9개 모두 organization_id 를 갖고 RLS 를 켠다", () => {
    for (const t of TABLES) {
      expect(sql).toMatch(new RegExp(`create table if not exists public\\.${t} \\([\\s\\S]*?organization_id uuid not null references public\\.organizations\\(id\\) on delete cascade`));
      expect(sql).toContain(`alter table public.${t} enable row level security;`);
    }
  });

  it("anon 권한을 모두 회수한다", () => {
    const revokeAnon = sql.match(/revoke all on ([\s\S]*?) from anon;/)?.[1] ?? "";
    for (const t of TABLES) expect(revokeAnon).toContain(`public.${t}`);
  });

  it("대기열 · 확인 · 사용량 표는 authenticated 에게 아무 권한도 주지 않는다", () => {
    for (const t of SERVICE_ONLY) {
      expect(sql).not.toMatch(new RegExp(`grant [a-z, ]+ on public\\.${t} to authenticated`));
      expect(sql).not.toMatch(new RegExp(`create policy [^;]* on public\\.${t}`));
    }
  });

  it("사용자 표 6개에는 선택 회사 제한 정책(restrictive)이 붙는다", () => {
    for (const t of USER_TABLES) {
      expect(sql).toMatch(
        new RegExp(`create policy "org selected: ${t}" on public\\.${t}\\s+as restrictive\\s+for all\\s+to authenticated`),
      );
    }
  });

  it("M4 — 설정 · 따라가기 · 줄이기 표는 authenticated 에게 읽기만(쓰기는 서버 액션 · 서비스 롤)", () => {
    for (const t of ["notification_org_settings", "notification_preferences", "notification_follows", "notification_scopes"]) {
      expect(sql).toContain(`grant select on public.${t} to authenticated;`);
      expect(sql).not.toMatch(new RegExp(`grant [a-z, ]*(insert|update|delete)[a-z, ]* on public\\.${t} to authenticated`));
      // 이 표에 붙는 허용(permissive) 정책은 모두 for select.
      const permissive = [...sql.matchAll(new RegExp(`create policy "([^"]+)" on public\\.${t}\\s+for (\\w+)`, "g"))];
      expect(permissive.length).toBeGreaterThan(0);
      for (const m of permissive) expect(m[2]).toBe("select");
    }
  });

  it("본인 줄 정책(개인 설정 · 따라가기)은 user_id = auth.uid() 읽기만", () => {
    for (const t of ["notification_preferences", "notification_follows"]) {
      expect(sql).toMatch(new RegExp(`create policy "${t}: own rows" on public\\.${t}\\s+for select[\\s\\S]*?using \\(user_id = \\(select auth\\.uid\\(\\)\\)`));
    }
  });

  it("본인 줄 정책(구독 · 토큰)은 user_id = auth.uid() 를 using · with check 둘 다에 건다", () => {
    for (const t of ["push_subscriptions", "device_push_tokens"]) {
      expect(sql).toMatch(
        new RegExp(`create policy "${t}: own rows" on public\\.${t}[\\s\\S]*?using \\(user_id = \\(select auth\\.uid\\(\\)\\)[\\s\\S]*?with check \\(user_id = \\(select auth\\.uid\\(\\)\\)`),
      );
    }
  });

  it("회사 설정 읽기는 회사 멤버", () => {
    expect(sql).toMatch(/"notification_org_settings: members read"[\s\S]*?for select[\s\S]*?has_active_membership\(organization_id\)/);
  });

  it("M5 — 열린 사건은 (회사, 키) 하나 · 확인 뒤 같은 키로 새 사건", () => {
    expect(sql).not.toMatch(/unique \(incident_key\)/);
    expect(sql).toMatch(
      /create unique index if not exists notification_acks_open_incident_unique\s+on public\.notification_acks \(organization_id, incident_key\) where acked_at is null;/,
    );
  });

  it("L1 — 줄이기 줄의 건물 · 사람은 같은 회사(트리거, 모든 쓰기)", () => {
    const body = sql.match(/function public\.notification_scopes_same_org\(\)[\s\S]*?\$\$([\s\S]*?)\$\$/)?.[1] ?? "";
    expect(body).toMatch(/b\.id = new\.building_id and b\.organization_id = new\.organization_id/);
    expect(body).toMatch(/m\.user_id = new\.user_id and m\.organization_id = new\.organization_id/);
    expect(sql).toMatch(/before insert or update of organization_id, user_id, building_id on public\.notification_scopes/);
  });

  it("모든 표 권한 일괄 부여(on all tables) 없음", () => {
    expect(sql).not.toMatch(/on all tables in schema/i);
  });
});

describe("N1 알림 마이그레이션 — 함수", () => {
  it("서비스 함수는 security definer · search_path '' · service_role 만 실행", () => {
    for (const fn of SERVICE_FUNCTIONS) {
      const name = fn.slice(0, fn.indexOf("("));
      expect(sql).toMatch(new RegExp(`function public\\.${name}\\([\\s\\S]*?security definer\\s+set search_path = ''`));
      expect(sql).toContain(`revoke all on function public.${fn} from public, anon, authenticated;`);
      expect(sql).toContain(`grant execute on function public.${fn} to service_role;`);
      expect(sql).not.toMatch(new RegExp(`grant execute on function public\\.${esc(fn)} to [^;]*authenticated`));
    }
  });

  it("받는 사람 후보는 활성 멤버 · 정지 아님 · 활성 운영자 아님", () => {
    const body = sql.match(/function public\.notification_member_candidates[\s\S]*?\$\$([\s\S]*?)\$\$/)?.[1] ?? "";
    expect(body).toMatch(/m\.status = 'active'/);
    expect(body).toMatch(/banned_until > now\(\)/);
    expect(body).toMatch(/platform_admins pa where pa\.user_id = m\.user_id and pa\.is_active = true/);
  });

  it("대기열 집기는 FOR UPDATE SKIP LOCKED", () => {
    const body = sql.match(/function public\.notification_claim_deliveries[\s\S]*?\$\$([\s\S]*?)\$\$/)?.[1] ?? "";
    expect(body).toMatch(/for update skip locked/);
    expect(body).toMatch(/attempts = d\.attempts \+ 1/);
  });

  it("넘기기는 기대 단계 · 확인 전일 때만(조건부 UPDATE)", () => {
    const body = sql.match(/function public\.notification_advance_escalation[\s\S]*?\$\$([\s\S]*?)\$\$/)?.[1] ?? "";
    expect(body).toMatch(/organization_id = p_organization_id/);
    expect(body).toMatch(/id = p_id/);
    expect(body).toMatch(/current_step = p_from/);
    expect(body).toMatch(/next_step is not null/);
    expect(body).toMatch(/acked_at is null/);
    expect(body).toMatch(/return v_count = 1/);
  });

  it("넘기기 실패 상한 — 실패 횟수 · 다음 시도 시각 칸, 다시 집기는 그 시각 뒤에만, 단계가 오르면 0으로", () => {
    const table = sql.match(/create table if not exists public\.notification_acks \(([\s\S]*?)\n\);/)?.[1] ?? "";
    expect(table).toMatch(/step_attempts smallint not null default 0/);
    expect(table).toMatch(/retry_at timestamptz/);
    const due = sql.match(/function public\.notification_due_escalations[\s\S]*?\$\$([\s\S]*?)\$\$/)?.[1] ?? "";
    expect(due).toMatch(/a\.retry_at is null or a\.retry_at <= now\(\)/);
    // 동시 틱이 같은 사건을 집지 않게 — 집는 순간 잠그고 짧게 점유(retry_at 을 앞으로)
    expect(due).toMatch(/for update skip locked/);
    expect(due).toMatch(/set retry_at = now\(\) \+ interval '2 minutes'/);
    const advance = sql.match(/function public\.notification_advance_escalation[\s\S]*?\$\$([\s\S]*?)\$\$/)?.[1] ?? "";
    expect(advance).toMatch(/step_attempts = 0/);
    expect(advance).toMatch(/retry_at = null/);
    // 받은 사람 0명으로 넘기면 다음 단계를 바로 집게(기다림 없음)
    expect(advance).toMatch(/when p_due_now then now\(\) - make_interval\(mins => coalesce\(escalation_minutes, 0\)\)/);
    const failed = sql.match(/function public\.notification_escalation_failed[\s\S]*?\$\$([\s\S]*?)\$\$/)?.[1] ?? "";
    expect(failed).toMatch(/organization_id = p_organization_id/);
    expect(failed).toMatch(/current_step = p_from/);
    expect(failed).toMatch(/acked_at is null/);
    expect(failed).toMatch(/step_attempts = a\.step_attempts \+ 1/);
  });

  it("확인은 처음 한 명만", () => {
    const body = sql.match(/function public\.notification_ack\([\s\S]*?\$\$([\s\S]*?)\$\$/)?.[1] ?? "";
    expect(body).toMatch(/organization_id = p_organization_id/);
    expect(body).toMatch(/and acked_at is null/);
  });

  it("보관은 90일", () => {
    expect(sql).toMatch(/v_cutoff timestamptz := now\(\) - interval '90 days'/);
  });

  it("크론 3개를 지운 뒤 다시 건다", () => {
    expect(sql).toMatch(/cron\.schedule\('notification-dispatch', '\* \* \* \* \*', 'select public\.notification_dispatch_tick\(\)'\)/);
    expect(sql).toMatch(/cron\.schedule\('notification-retention', '40 18 \* \* \*', 'select public\.notification_retention_cleanup\(\)'\)/);
    expect(sql).toMatch(/cron\.schedule\('attendance-reminders', '\*\/30 \* \* \* \*', 'select public\.attendance_reminders_tick\(\)'\)/);
    expect(sql.match(/perform cron\.unschedule\(/g)?.length).toBe(3);
  });

  it("크론 토큰은 없을 때만 만들고, 주소는 app_cron_base_url 에서", () => {
    expect(sql).toMatch(/if not exists \(select 1 from vault\.secrets where name = 'notification_dispatch_cron_token'\)/);
    expect(sql.match(/public\.app_cron_base_url\(\)/g)?.length).toBe(2);
    expect(sql).not.toMatch(/https:\/\/[a-z]/);
  });
});
