import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 0-G G3 가드 — 비상 접근(break-glass) · 운영용 함수(ops_*) 마이그레이션 글을 본다.
 * 실제 DB 상태 확인은 scripts/dev/0g-g3-apply-check.sql(정책 수 · 반환 칸 · 갈래 위치)과 17e §12 로컬 역할 시험.
 * 근거: docs/engineering/17-appendix/17e-0G.md §4 · §6 · §12.
 */
const DIR = "supabase/migrations";
const G3_FIRST = "202612100101";
const allFiles = readdirSync(DIR)
  .filter((name) => name.endsWith(".sql"))
  .sort();
const g3Files = allFiles.filter((name) => name >= G3_FIRST);
const g3Text = g3Files.map((name) => readFileSync(path.join(DIR, name), "utf8")).join("\n");

/** `create policy … ;` 문장 하나씩(이름 · 표 · 명령 · 본문). */
function createPolicies(text: string) {
  const out: { name: string; table: string; command: string; body: string }[] = [];
  // 이름은 따옴표("…") 또는 따옴표 없는 식별자(pg_policies 에서 만든 글은 둘 다 나온다).
  const re = /create policy\s+(?:"([^"]+)"|(\w+))\s+on\s+([\w."]+)([\s\S]*?);\s*(?:\n|$)/gi;
  for (const m of text.matchAll(re)) {
    const command = /\bfor\s+(select|insert|update|delete|all)\b/i.exec(m[4])?.[1]?.toLowerCase() ?? "all";
    out.push({ name: m[1] ?? m[2], table: m[3].replace(/"/g, "").replace(/^public\./, ""), command, body: m[0] });
  }
  return out;
}

/**
 * 비상 접근 갈래 — 줄마다 함수를 부르지 않고 initplan 한 번(Q10, 2026-12-09):
 * `<회사 칸> = any ((select public.platform_access_organization_ids())::uuid[])`.
 */
const BRANCH = /=\s*any\s*\(\(select public\.platform_access_organization_ids\(\)\)::uuid\[\]\)/i;

/** 운영자 갈래로 남아도 되는 정책(KEEP 5 + G4 안내 표 4 — 2026-12-14 `platform_admins` 쓰기 정책은 202612240201 이 지움) — 운영자 전용 표 · 회사 읽기 · 회사 만들기. 17e §4-1. */
const KEEP = new Set([
  "beds24_sync_locks|platform admins can manage sync locks",
  "beds24_sync_locks|platform admins can read sync locks",
  "organizations|members can read own organization",
  "organizations|platform admins can create organizations",
  "platform_admins|platform admins can read platform admins",
  // G4 Foldy 안내 — 회사 데이터가 아닌 운영자 전용 쓰기 표(17e §7).
  "platform_notices|authenticated can read active platform notices",
  "platform_notices|platform admins can insert platform notices",
  "platform_notices|platform admins can update platform notices",
  "platform_notices|platform admins can delete platform notices",
  // 서비스 점검 — 회사 데이터가 아닌 Foldy 전체 스위치 · 그 감사 기록(17e §7-1).
  "platform_service_pause|platform admins can update service pause",
  "platform_service_pause_events|platform admins can read service pause events",
]);

/**
 * 비밀 칸 때문에 비상 갈래를 붙이지 않는 표(G3 R2) — 원래 정책 그대로, 운영자 0줄. 17e §4-5.
 * 새 표에 토큰 · 해시 · 출입 번호 같은 비밀 칸이 있으면 여기에 더하고 REMOVE · BREAKGLASS 에서 뺀다.
 */
const SECRET_EXCLUDED = ["attendance_qr_tokens", "attendance_trusted_devices", "property_operation_infos"];

/** BREAKGLASS(★ 민감) 26표 + REMOVE 41표(44 − 비밀 칸 3) — 비상 접근 중 SELECT 만 열리는 표. 17e §4-3 · §4-4 · §4-5. */
const BREAKGLASS = [
  "reservations", "reservation_internal_notes", "guest_conversations", "guest_messages", "guest_message_outbox",
  "guest_message_links", "staff_id_documents", "attendance_sessions", "attendance_breaks",
  "attendance_correction_requests", "attendance_month_snapshots", "attendance_pay_allowances",
  "attendance_session_audits", "attendance_attempt_logs", "attendance_export_logs", "hourly_rate_history",
  "employment_type_history", "annual_leave_baselines", "annual_leave_requests", "transport_reimbursement_reports",
  "transport_reimbursement_items", "transport_reimbursement_item_images", "profiles", "memberships",
  "customer_complaints", "complaint_comments",
];
const REMOVE = [
  "announcements", "announcement_comments", "announcement_reads", "announcement_popup_dismissals", "tasks",
  "task_updates", "task_participants", "task_occurrence_state", "task_occurrence_order", "projects",
  "project_sections", "project_participants", "staff_suggestions", "staff_suggestion_comments",
  "staff_suggestion_events", "staff_suggestion_references", "cleaning_sessions", "linen_items",
  "linen_return_records", "linen_return_record_items", "lost_items", "maintenance_reports", "order_requests",
  "properties", "rooms", "room_blocks", "room_block_snapshots", "room_daily_rates",
  "room_listing_links", "building_listing_links", "room_link_buildings", "room_link_rooms", "auto_message_rules",
  "guest_message_saved_replies", "attendance_sites", "attendance_open_session_reminders", "notifications", "membership_permission_overrides", "external_reviews",
  "review_translations", "job_applications",
];

/** 운영용 함수의 반환 칸 — 바꾸면 문서(17e §4-2 · 05)와 이 목록을 같이 고친다. 이름 · 연락처 · 본문 · 토큰 칸은 넣지 않는다. */
const OPS_COLUMNS: Record<string, string[]> = {
  ops_organizations_overview: [
    "organization_id uuid", "name text", "status text", "created_at timestamptz", "timezone text",
    "currency_code text", "country_code text", "active_member_count integer",
  ],
  ops_integration_health: [
    "integration_id uuid", "provider text", "purpose text", "method text", "status text",
    "last_success_at timestamptz", "last_error_at timestamptz", "last_error_code text", "last_webhook_at timestamptz",
  ],
  ops_job_health: [
    "job_kind text", "total_24h integer", "failed_24h integer", "pending integer", "last_at timestamptz",
  ],
  ops_usage_counts: ["metric text", "value bigint"],
};

/** `create or replace function public.<name>(` 부터 `$function$;` 까지(마지막 정의). */
function lastFunction(name: string): string {
  let found: string | null = null;
  for (const file of allFiles) {
    const text = readFileSync(path.join(DIR, file), "utf8");
    const re = new RegExp(`create or replace function public\\.${name}\\(([\\s\\S]*?)\\n\\$function\\$;`, "gi");
    for (const m of text.matchAll(re)) found = m[0];
  }
  if (!found) throw new Error(`함수 정의 없음: ${name}`);
  return found;
}

describe("0-G G3 비상 접근 · 운영용 함수 마이그레이션", () => {
  const policies = createPolicies(g3Text);

  it("G3 마이그레이션이 있다", () => {
    expect(g3Files.length).toBeGreaterThan(0);
  });

  it("비상 접근 갈래는 SELECT 정책에만 — INSERT · UPDATE · DELETE · ALL 정책엔 없다", () => {
    const withBranch = policies.filter((p) => BRANCH.test(p.body) || /has_platform_access/i.test(p.body));
    expect(withBranch.length).toBeGreaterThan(0);
    for (const p of withBranch) expect(`${p.table}|${p.name}|${p.command}`).toMatch(/\|select$/);
  });

  it("G3 뒤로 KEEP 5 밖에 운영자 갈래(is_platform_admin · platform_admins) 정책을 새로 만들지 않는다", () => {
    for (const p of policies) {
      if (!/is_platform_admin|platform_admins/i.test(p.body)) continue;
      expect(KEEP.has(`${p.table}|${p.name}`), `${p.table}|${p.name}`).toBe(true);
    }
  });

  it("BREAKGLASS 26 · REMOVE 41 표마다 비상 접근 SELECT 갈래가 하나 이상 있다", () => {
    const covered = new Set(
      policies.filter((p) => p.command === "select" && BRANCH.test(p.body)).map((p) => p.table),
    );
    const missing = [...BREAKGLASS, ...REMOVE].filter((t) => !covered.has(t));
    expect(missing).toEqual([]);
  });

  it("SELECT 갈래 정책 수 — 0102 28(public 26 + storage + realtime) · 0103 53, 합계 81", () => {
    const count = (file: string) =>
      createPolicies(readFileSync(path.join(DIR, file), "utf8")).filter((p) => BRANCH.test(p.body)).length;
    const f0102 = g3Files.find((n) => n.startsWith("202612100102"))!;
    const f0103 = g3Files.find((n) => n.startsWith("202612100103"))!;
    expect(count(f0102)).toBe(28);
    expect(count(f0103)).toBe(53);
  });

  it("비밀 칸 표(QR 토큰 · 신뢰 기기 · 출입 정보)에는 비상 갈래가 없다(R2)", () => {
    const leaked = policies
      .filter((p) => SECRET_EXCLUDED.includes(p.table) && (BRANCH.test(p.body) || /platform_access/i.test(p.body)))
      .map((p) => `${p.table}|${p.name}`);
    expect(leaked).toEqual([]);
    for (const t of SECRET_EXCLUDED) {
      expect(BREAKGLASS).not.toContain(t);
      expect(REMOVE).not.toContain(t);
    }
  });

  it("손님 메시지 사진(storage) · 라이브(realtime) 읽기에도 갈래가 있다", () => {
    const tables = policies.filter((p) => BRANCH.test(p.body)).map((p) => p.table);
    expect(tables).toContain("storage.objects");
    expect(tables).toContain("realtime.messages");
  });

  it("정책 식에서 has_platform_access 를 줄마다 부르지 않는다(initplan 만)", () => {
    // 마지막 정의 기준 — 같은 정책을 나중 파일이 다시 만들면 나중 것이 이긴다.
    const last = new Map<string, string>();
    for (const p of policies) last.set(`${p.table}|${p.name}`, p.body);
    const perRow = [...last.entries()].filter(([, body]) => /has_platform_access\(/i.test(body)).map(([key]) => key);
    expect(perRow).toEqual([]);
  });

  it("REPLACE 8 — 운영자 갈래 정책을 지운다(운영자는 ops_* 로만)", () => {
    for (const [table, name] of [
      ["beds24_block_logs", "platform admins can manage block logs"],
      ["beds24_price_jobs", "platform admins can manage price jobs"],
      ["beds24_webhook_events", "platform admins can manage webhook events"],
      ["beds24_webhook_events", "platform admins can read webhook events"],
      ["price_change_logs", "platform admins can manage price logs"],
    ]) {
      expect(g3Text).toContain(`drop policy if exists "${name}" on public.${table};`);
    }
    for (const name of [
      "auto message runs: viewers can read",
      "guest message backfill: managers can read",
      "guest message channel state: managers can read",
    ]) {
      const p = policies.find((x) => x.name === name);
      expect(p, name).toBeDefined();
      expect(p!.body).not.toMatch(/is_platform_admin/i);
    }
  });

  it("ops_* 반환 칸은 고정 목록 그대로 · 운영자 검사 · search_path 고정 · SECURITY DEFINER", () => {
    for (const [name, columns] of Object.entries(OPS_COLUMNS)) {
      const body = lastFunction(name);
      const returns = /returns table\s*\(([\s\S]*?)\)\s*\n/i.exec(body)?.[1] ?? "";
      const actual = returns
        .split(",")
        .map((c) => c.trim().replace(/\s+/g, " ").toLowerCase())
        .filter(Boolean);
      expect(actual, name).toEqual(columns);
      expect(body, name).toMatch(/security definer/i);
      expect(body, name).toMatch(/set search_path = ''/i);
      expect(body, name).toMatch(/public\.is_platform_admin\(\)/i);
      expect(body, name).not.toMatch(/raw_payload|booking_summary|guest_name|requested_by_name|changed_by_name|display_label|external_account_id|metadata|settings|token|secret/i);
    }
  });

  it("current_platform_access — 칸 고정(grant_id · expires_at) · 본인 · 운영자 · 승인 · 만료 전 · 닫히지 않음", () => {
    const body = lastFunction("current_platform_access");
    const returns = /returns table\s*\(([\s\S]*?)\)\s*\n/i.exec(body)?.[1] ?? "";
    expect(returns.split(",").map((c) => c.trim().replace(/\s+/g, " ").toLowerCase()).filter(Boolean)).toEqual([
      "grant_id uuid",
      "expires_at timestamptz",
    ]);
    expect(body).toMatch(/security definer/i);
    expect(body).toMatch(/set search_path = ''/i);
    expect(body).toMatch(/public\.is_platform_admin\(\)/);
    expect(body).toMatch(/operator_user_id = auth\.uid\(\)/);
    expect(body).toMatch(/status = 'approved'/);
    expect(body).toMatch(/revoked_at is null/);
    expect(body).toMatch(/now\(\) < g\.expires_at/);
  });

  it("log_platform_access_view — 운영자 · 본인 grant 확인 뒤에만 넣고 작성자는 이름만 + metadata actor_kind foldy_support", () => {
    const body = lastFunction("log_platform_access_view");
    expect(body).toMatch(/security definer/i);
    expect(body).toMatch(/set search_path = ''/i);
    expect(body).toMatch(/public\.is_platform_admin\(\)/);
    expect(body).toMatch(/g\.operator_user_id = v_uid/);
    expect(body).toMatch(/now\(\) < g\.expires_at/);
    expect(body).toContain("'actor_kind', 'foldy_support'");
    expect(body).toContain("'platform_access.view'");
    // R3 — 입력 확인(경로 · 화면 종류 · surface) · 같은 grant + 경로 10분에 한 줄.
    expect(body).toContain("char_length(v_path) > 300");
    expect(body).toContain("'^/(admin|mobile)(/[A-Za-z0-9._~/-]*)?$'");
    // 3차 — `%`(퍼센트 인코딩)는 허용하지 않는다: 같은 화면을 다른 글자로 써서 10분 중복 막기를 피하지 못하게.
    const pathRule = /v_path !~ '([^']+)'/.exec(body)?.[1] ?? "";
    expect(pathRule).not.toContain("%");
    const re = new RegExp(pathRule);
    expect(re.test("/admin/users/-%2B81-")).toBe(false);
    expect(re.test("/admin/calendar")).toBe(true);
    expect(body).toMatch(/split_part\(v_path, '\/', 2\) <> v_surface/);
    expect(body).toMatch(/not \(v_kind = any \(v_kinds\)\)/);
    expect(body).toMatch(/pg_advisory_xact_lock\(/);
    expect(body).toMatch(/interval '10 minutes'/);
    expect(g3Text).toMatch(
      /create index if not exists audit_logs_platform_access_view_dedupe_idx[\s\S]*?where feature = 'platform_access' and action = 'platform_access\.view'/,
    );
    // 운영자에게 audit_logs 직접 INSERT 정책은 만들지 않는다 — 이 함수로만.
    expect(createPolicies(g3Text).filter((p) => p.table === "audit_logs" && p.command !== "select")).toEqual([]);
  });

  it("비상 접근 함수 4개 + ops_* 4개 — public · anon 실행 회수, authenticated 만", () => {
    for (const fn of [
      "request_platform_access(uuid, text)",
      "decide_platform_access(uuid, boolean)",
      "revoke_platform_access(uuid)",
      "has_platform_access(uuid)",
      "is_organization_owner(uuid)",
      "ops_organizations_overview()",
      "ops_integration_health(uuid)",
      "ops_job_health(uuid)",
      "ops_usage_counts(uuid)",
      "current_platform_access(uuid)",
      "log_platform_access_view(uuid, uuid, text, text, text)",
    ]) {
      expect(g3Text).toContain(`revoke all on function public.${fn} from public, anon;`);
      expect(g3Text).toContain(`grant execute on function public.${fn} to authenticated;`);
    }
  });

  it("platform_access_grants — 24시간 CHECK · 열린 줄 하나 · 직접 쓰기 권한 없음", () => {
    expect(g3Text).toMatch(/expires_at <= decided_at \+ interval '24 hours'/);
    expect(g3Text).toMatch(/create unique index[\s\S]*?platform_access_grants[\s\S]*?where status in \('requested', 'approved'\)/i);
    expect(g3Text).toContain("revoke insert, update, delete, truncate on public.platform_access_grants from anon, authenticated;");
    // R5 — TRIGGER · REFERENCES 도 회수.
    expect(g3Text).toContain("revoke trigger, references on public.platform_access_grants from authenticated, anon;");
  });

  it("request_platform_access — 운영자 × 회사 24시간 5번까지, 넘으면 PA429(R3)", () => {
    const body = lastFunction("request_platform_access");
    expect(body).toMatch(/g\.requested_at > now\(\) - interval '24 hours'\) >= 5/);
    expect(body).toContain("errcode = 'PA429'");
  });

  it("log_platform_access_view 의 화면 종류 목록 = src/app/admin · src/app/mobile 첫 폴더 + home(R3)", () => {
    const body = lastFunction("log_platform_access_view");
    const listed = /v_kinds constant text\[\] := array\[([^\]]*)\]/.exec(body)?.[1];
    expect(listed).toBeTruthy();
    const kinds = new Set([...listed!.matchAll(/'([^']+)'/g)].map((m) => m[1]));
    const folders = new Set<string>(["home"]);
    // 지원 보기로는 열리지 않는다 — 그리기 전에 `/mobile` 로 보낸다(`SUPPORT_MODE_SECRET_PATH_PREFIXES`, support-mode.test.ts). 기록할 화면이 없다.
    const notScreens = new Set(["app-companion"]);
    for (const root of ["src/app/admin", "src/app/mobile"]) {
      for (const d of readdirSync(root, { withFileTypes: true })) {
        if (!d.isDirectory() || /^[([_@]/.test(d.name)) continue;
        if (!notScreens.has(d.name)) folders.add(d.name.toLowerCase());
      }
    }
    const missing = [...folders].filter((k) => !kinds.has(k)).sort();
    expect(missing, "새 화면 폴더는 0106 v_kinds 에도 더한다").toEqual([]);
  });

  it("has_platform_access 는 운영자 · 승인 · 만료 전 · 닫히지 않음을 모두 본다", () => {
    const body = lastFunction("has_platform_access");
    expect(body).toMatch(/is_platform_admin\(\)/);
    expect(body).toMatch(/status = 'approved'/);
    expect(body).toMatch(/now\(\) < g\.expires_at/);
    expect(body).toMatch(/revoked_at is null/);
  });

  it("DB 에 한국어 글을 넣지 않는다(Q9) — 주석 밖 SQL 에 한글 없음, 「Foldy 운영팀」은 화면 i18n", () => {
    const code = g3Text
      .split("\n")
      .map((line) => line.replace(/--.*$/, ""))
      .join("\n");
    expect(code).not.toMatch(/[\uac00-\ud7a3]/);
    expect(lastFunction("platform_access_log")).toContain("'actor_kind', 'foldy_support'");
  });

  it("승인 · 회사 쪽 닫기 · 회사 쪽 읽기는 owner 만(전무 안 됨 — G-D2 · §6-1, Q8)", () => {
    for (const fn of ["decide_platform_access", "revoke_platform_access"]) {
      const body = lastFunction(fn);
      expect(body, fn).not.toMatch(/has_org_role/);
      expect(body, fn).toMatch(/public\.is_organization_owner\(/);
    }
    const approver = lastFunction("is_organization_owner");
    expect(approver).toMatch(/m\.tier = 'admin'::public\.org_tier/); // 0-J J3c — 어드민 단계(대표 역할 없음)
    expect(approver).not.toMatch(/senior_managing_director/);
    const read = policies.filter((p) => p.table === "platform_access_grants" && p.command === "select").at(-1);
    expect(read?.body).toMatch(/public\.is_organization_owner\(organization_id\)/);
    expect(read?.body).not.toMatch(/has_org_role/);
  });

  it("Q7 — beds24 · 가격 표 4개: anon 모든 권한 회수, authenticated 쓰기 · TRUNCATE 회수, SELECT 는 읽기 정책 있는 표만", () => {
    const tables = ["beds24_webhook_events", "beds24_price_jobs", "beds24_block_logs", "price_change_logs"];
    for (const t of tables) {
      expect(g3Text, t).toContain(`revoke all on public.${t} from anon;`);
      expect(g3Text, t).toContain(`revoke insert, update, delete, truncate, references, trigger on public.${t} from authenticated;`);
    }
    // 웹훅 표는 정책 0 — 세션 SELECT 도 회수(service role 만).
    expect(g3Text).toContain("revoke select on public.beds24_webhook_events from authenticated;");
    for (const t of ["beds24_price_jobs", "beds24_block_logs", "price_change_logs"]) {
      expect(g3Text, t).not.toContain(`revoke select on public.${t} from authenticated;`);
    }
  });

  it("selected_organization_ids 가 비상 접근 회사를 더한다", () => {
    expect(lastFunction("selected_organization_ids")).toMatch(/platform_access_organization_ids\(\)/);
  });
});
