// 0-J J3c — 어드민 혼자인 회사의 연차 본인 승인(2026-12-10 사용자 결정 — 추천안).
// 순수 함수(길 고르기 · 결과 → 오류 글자 · 칸 값 좁히기) + 소스 가드(DB 함수가 세고 · 잠그고 · 운영자를 빼는지, 앱이 자기 신청을
// 일반 승인 함수나 예전 방식으로 보내지 않는지). 실제 세기 · 동시성은 scripts/dev/0j-j3c-sole-admin-sim.sql(로컬 DB)에서 본다.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  LEAVE_APPROVAL_KIND_SOLE_ADMIN,
  leaveApprovalRoute,
  parseLeaveApprovalKind,
  shouldTrySoleAdminSelfApproval,
  soleAdminResultToError,
} from "@/lib/leave-sole-admin";

const root = process.cwd();
const read = (p: string) => readFileSync(join(root, p), "utf8");
const migration = read("supabase/migrations/202612150101_j3c_last_owner_excludes_operators.sql");
const fnStart = migration.indexOf("create or replace function public.approve_annual_leave_request_sole_admin");
const fnBody = migration.slice(fnStart, migration.indexOf("$function$;", fnStart));

describe("leaveApprovalRoute — 승인 버튼의 길", () => {
  it.each([
    ["admin-1", "admin-1", "sole_admin_self"],
    ["admin-1", "staff-1", "approver"],
    ["admin-2", "admin-1", "approver"],
  ] as const)("actor %s · 신청자 %s → %s", (actor, applicant, route) => {
    expect(leaveApprovalRoute(actor, applicant)).toBe(route);
  });
});

describe("shouldTrySoleAdminSelfApproval — 본인이 낸 본인 신청만(수정 1차)", () => {
  it.each([
    ["본인이 낸 본인 신청", "admin-1", "admin-1", false, true],
    ["대신 신청(남이 낸 것)", "admin-1", "staff-1", false, false],
    ["관리자가 혼자 어드민의 이름으로 대신 낸 것", "manager-1", "admin-1", false, false],
    ["활성 운영자 본인 신청", "op-1", "op-1", true, false],
  ] as const)("%s → %s", (_label, actor, applicant, op, expected) => {
    expect(shouldTrySoleAdminSelfApproval({ actorUserId: actor, applicantUserId: applicant, actorPlatformOperator: op })).toBe(expected);
  });
});

describe("soleAdminResultToError — 자기 승인 금지는 다른 결재자가 있을 때 그대로", () => {
  it.each([
    ["not_self", "forbidden"],
    ["not_sole", "self_approval"],
    ["not_approver", "self_approval"],
    ["overlap", "overlap"],
    ["stale", "stale"],
    ["not_requested", "not_requested"],
    ["not_found", "not_found"],
  ])("%s → %s", (result, error) => {
    expect(soleAdminResultToError(result)).toBe(error);
  });
});

describe("parseLeaveApprovalKind — 표시 칸", () => {
  it("sole_admin_self 만 본인 승인, 나머지는 보통 승인", () => {
    expect(parseLeaveApprovalKind("sole_admin_self")).toBe(LEAVE_APPROVAL_KIND_SOLE_ADMIN);
    expect(parseLeaveApprovalKind(null)).toBeNull();
    expect(parseLeaveApprovalKind(undefined)).toBeNull();
    expect(parseLeaveApprovalKind("owner")).toBeNull();
  });
});

describe("DB 함수 approve_annual_leave_request_sole_admin — 소스 가드", () => {
  it("security definer · search_path '' · 서비스 키만 실행", () => {
    expect(fnStart).toBeGreaterThan(0);
    expect(fnBody).toMatch(/security definer/);
    expect(fnBody).toMatch(/set search_path = ''/);
    expect(migration).toMatch(
      /revoke all on function public\.approve_annual_leave_request_sole_admin\(uuid, uuid, uuid, text, numeric\) from public, anon, authenticated;/,
    );
    expect(migration).toMatch(
      /grant execute on function public\.approve_annual_leave_request_sole_admin\(uuid, uuid, uuid, text, numeric\) to service_role;/,
    );
  });

  it("잠금 순서: 신청 줄 FOR UPDATE → 회사 멤버십 FOR SHARE → 회사 줄 FOR UPDATE → 그다음 세기", () => {
    const req = fnBody.indexOf("for update;");
    const mem = fnBody.indexOf("from public.memberships m where m.organization_id = p_organization_id for share");
    const org = fnBody.indexOf("from public.organizations o where o.id = p_organization_id for update");
    const count = fnBody.indexOf("select count(*) into v_others");
    expect(req).toBeGreaterThan(0);
    expect(mem).toBeGreaterThan(req);
    expect(org).toBeGreaterThan(mem);
    expect(count).toBeGreaterThan(org);
  });

  it("세기는 신청자 말고 · 활성 · 단계에 leave.approve · 활성 운영자 빼기 — 역할 이름은 보지 않는다", () => {
    const counting = fnBody.slice(fnBody.indexOf("select count(*) into v_others"), fnBody.indexOf("if v_others > 0"));
    expect(counting).toMatch(/m\.user_id <> v_row\.user_id/);
    expect(counting).toMatch(/m\.status = 'active'/);
    expect(counting).toMatch(/ct\.capability = 'leave\.approve' and ct\.tier = m\.tier/);
    expect(counting).toMatch(/not exists \([\s\S]*platform_admins pa[\s\S]*pa\.is_active = true/);
    expect(counting).not.toMatch(/m\.role/);
    expect(fnBody).toMatch(/if v_others > 0 then return 'not_sole'; end if;/);
  });

  it("낸 · 누른 사람(p_actor_user_id)이 신청자와 같아야 한다 — 다르면 not_self(대신 신청은 대기 그대로)", () => {
    expect(fnBody).toMatch(/p_actor_user_id uuid/);
    expect(fnBody).toMatch(/if p_actor_user_id is null or p_actor_user_id <> v_row\.user_id then return 'not_self'; end if;/);
    expect(migration).toMatch(/drop function if exists public\.approve_annual_leave_request_sole_admin\(uuid, uuid, text, numeric\);/);
  });

  it("신청자 본인도 승인 권한(단계)이 있어야 하고 운영자면 안 된다", () => {
    expect(fnBody).toMatch(/if not v_applicant_ok then return 'not_approver'; end if;/);
  });

  it("쓰기: 승인자 = 신청자 · approved_role null · approval_kind 'sole_admin_self' · 겹침 · 잔여 경합 확인 그대로", () => {
    expect(fnBody).toMatch(/approved_by_user_id = v_row\.user_id/);
    expect(fnBody).toMatch(/approved_role = null/);
    expect(fnBody).toMatch(/approval_kind = 'sole_admin_self'/);
    expect(fnBody).toMatch(/return 'overlap'/);
    expect(fnBody).toMatch(/return 'stale'/);
  });

  it("표시 칸은 null 또는 'sole_admin_self' 만", () => {
    expect(migration).toMatch(/check \(approval_kind is null or approval_kind = 'sole_admin_self'\)/);
  });
});

describe("앱 — 자기 신청은 어드민 혼자 함수로만", () => {
  const server = read("src/lib/annual-leave-approvals-server.ts");

  it("승인 버튼: 자기 신청은 leaveApprovalRoute → 혼자 함수, 결과는 soleAdminResultToError", () => {
    expect(server).toMatch(/leaveApprovalRoute\(session\.user\.id, row\.user_id\) === "sole_admin_self"/);
    expect(server).toMatch(/soleAdminResultToError/);
  });

  it("혼자 함수가 없으면 예전 방식(legacy)으로 승인하지 않는다", () => {
    const fn = server.slice(server.indexOf("async function approveAsSoleAdmin"), server.indexOf("export async function trySoleAdminSelfApproval"));
    expect(fn).toMatch(/approve_annual_leave_request_sole_admin/);
    expect(fn).not.toMatch(/legacyApproveWithoutRpc/);
    expect(fn).not.toMatch(/approve_annual_leave_request_atomic/);
  });

  it("제출 두 곳(모바일 · 관리자) 모두 본인이 낸 본인 신청일 때만 trySoleAdminSelfApproval 을 부른다(초안 · 대신 신청 · 운영자 빼고)", () => {
    const mobile = read("src/app/mobile/attendance/leave/actions.ts");
    expect(mobile).toMatch(/!input\.asDraft &&\s*shouldTrySoleAdminSelfApproval\(/);
    expect(mobile).toMatch(/trySoleAdminSelfApproval\(service, session\.organization\.id, result\.id, session\.user\.id\)/);
    expect(mobile).toMatch(/action: "attendance_leave_self_approve"/);
    const admin = read("src/lib/annual-leave-admin-server.ts");
    expect(admin).toMatch(/const trySelf = shouldTrySoleAdminSelfApproval\(\{\s*actorUserId: session\.user\.id,\s*applicantUserId: input\.targetUserId,\s*actorPlatformOperator: session\.user\.platformOperator,/);
    expect(admin).toMatch(/trySelf\s*\? await trySoleAdminSelfApproval\(service, organizationId, result\.id, session\.user\.id\)/);
    // 대신 신청 기록 갈래는 없다 — 본인 승인은 본인 신청에서만 난다.
    expect(read("src/app/admin/attendance/leave/actions.ts")).not.toMatch(/submitted_via: input\.targetUserId === session\.user\.id \? "admin" : "admin_proxy",\s*\}\);\s*\}/);
  });

  it("활동 기록 키 · 문구 · 휴가계 표시가 연결돼 있다", () => {
    expect(read("src/config/activity-log-features.ts")).toMatch(/"attendance_leave_self_approve"/);
    const i18n = read("src/lib/i18n.ts");
    expect(i18n.match(/attendance_leave_self_approve:/g)?.length).toBe(3);
    expect(i18n.match(/docsSelfApproved:/g)?.length).toBe(3);
    expect(i18n.match(/formDoneSelfApproved:/g)?.length).toBe(3);
    expect(i18n.match(/doneSoleAdminS:/g)?.length).toBe(3);
    expect(i18n.match(/ap2SoleAdmin:/g)?.length).toBe(3);
    const view = read("src/components/admin/attendance/leave-documents-view.tsx");
    expect(view).toMatch(/doc\.selfApproved \? <span className="jp__selfok">\{selfApprovedLabel\}<\/span> : null/);
    // 일본 서식 머리글은 그대로.
    expect(view).toMatch(/<th>本人<\/th>\s*<th>部署長<\/th>\s*<th>承認<\/th>/);
  });
});
