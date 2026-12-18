import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * 0-J J6c 1단계 가드 (docs/engineering/17-appendix/17g-J6c-role-removal.md §4 · §5).
 *
 * 두 마이그레이션의 모양만 본다(실제 DB 동작은 scripts/dev/j6c-1-role-sim.sql — 로컬 전용).
 * ① 아무것도 지우지 않는다: 표 · 칸 · enum · 타입 drop 없음(옛 함수 판 하나만 지우고 같은 이름으로 다시 만든다).
 * ② 다시 돌려도 안전: 데이터 넣기는 on conflict / not exists, 함수는 create or replace, 트리거는 drop if exists 뒤 만들기.
 * ③ 회사 · 사람을 이름이나 id 로 고르지 않는다(규칙 11) — uuid 글자 · 회사 이름 없음.
 * ④ 호환 트리거가 이름 순으로 memberships_default_team · memberships_fill_tier 보다 먼저 돈다.
 * ⑤ 연차 승인 p_approved_role 기본 null · apply_membership_change 옛 6인자 판 지움 · 권한은 서비스 키만.
 * ⑥ member_employment_type 은 역할로 짐작하지 않는다.
 * ⑦ 되돌리기 파일이 바꾼 것을 모두 이전 정의로 돌린다.
 * ⑧ 아르바이트 이력: 0101 은 활성 · 초대됨 · 정지를 채우고, 회사 날짜 오늘을 덮는 줄이 없으면 멈춘다. 0201 은 처음에 같은 것을
 *    보고 0101 이 안 됐으면 멈춘다. 역할 시뮬레이션의 두 덩어리는 마이그레이션 글자 그대로다.
 */
const DATA = "supabase/migrations/202701180101_j6c_trainer_employment_data.sql";
const FUNCS = "supabase/migrations/202701180201_j6c_role_free_functions.sql";
const ROLLBACK = "scripts/dev/j6c-1-rollback.sql";
const SIM = "scripts/dev/j6c-1-role-sim.sql";

function stripComments(sql: string): string {
  return sql
    .split("\n")
    .map((line) => line.replace(/--.*$/, ""))
    .join("\n")
    .replace(/\s+/g, " ")
    .toLowerCase();
}

const data = stripComments(readFileSync(DATA, "utf8"));
const funcs = stripComments(readFileSync(FUNCS, "utf8"));
const rollback = stripComments(readFileSync(ROLLBACK, "utf8"));
const sim = stripComments(readFileSync(SIM, "utf8"));

/** 회사 날짜 오늘을 덮는 이력 줄 조건(0101 끝 확인 · 0201 처음 확인이 같은 글자). */
const COVER_TODAY =
  "and h.effective_from <= (now() at time zone coalesce(o.timezone, 'utc'))::date " +
  "and (h.effective_to is null or h.effective_to >= (now() at time zone coalesce(o.timezone, 'utc'))::date)";
const PT_STATUSES =
  "m.status in ('active'::public.membership_status, 'invited'::public.membership_status, 'suspended'::public.membership_status)";

/** `function public.<name>(` 부터 그 함수 끝(`$function$;` 또는 `$$;`)까지. */
function fnBody(code: string, name: string): string {
  const start = code.indexOf(`function public.${name}(`);
  if (start < 0) throw new Error(`${name} 정의가 없다`);
  const ends = ["$function$;", "$$;"].map((m) => code.indexOf(m, start)).filter((i) => i >= 0);
  return code.slice(start, Math.min(...ends));
}

describe("J6c 1단계 — 아무것도 지우지 않음", () => {
  it.each([
    ["data", data],
    ["funcs", funcs],
  ])("%s: 표 · 칸 · enum · 타입 · 정책 drop 없음, 줄 지우기 없음", (_name, code) => {
    expect(code).not.toMatch(/drop (table|type|schema|policy|index)/);
    expect(code).not.toMatch(/drop column/);
    expect(code).not.toMatch(/alter type .* (drop|rename)/);
    expect(code).not.toMatch(/\bdelete from\b/);
    expect(code).not.toMatch(/\btruncate\b/);
  });

  it("지우는 함수는 apply_membership_change 옛 6인자 판 하나뿐(같은 이름으로 다시 만든다)", () => {
    const drops = funcs.match(/drop function[^;]*;/g) ?? [];
    expect(drops).toHaveLength(1);
    expect(drops[0]).toContain("public.apply_membership_change(");
    expect(drops[0]).toContain("if exists");
    expect(funcs).toContain("create or replace function public.apply_membership_change(");
  });
});

describe("J6c 1단계 — 다시 돌려도 안전 · 회사에 기대지 않음", () => {
  it("데이터: 교육 담당은 on conflict 로 켜기만 · 시급 이력은 이력 없는 사람만", () => {
    expect(data).toMatch(
      /insert into public\.cleaning_staff_profiles .*on conflict \(organization_id, owner_id, user_id\) do update set trainer = true/,
    );
    expect(data).toContain("where p.trainer is distinct from true");
    const history = data.slice(data.indexOf("insert into public.employment_type_history"));
    expect(history).toMatch(/not exists \( select 1 from public\.employment_type_history/);
    expect(history).toContain("'hourly'");
  });

  it("데이터: 고르는 조건은 역할 · 상태로만 — uuid · 회사 이름 없음", () => {
    expect(data).toContain("'field_manager'");
    expect(data).toContain("'part_time_staff'");
    for (const code of [data, funcs]) {
      expect(code).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/);
      expect(code).not.toMatch(/haru|demo stay|foldy demo/);
    }
    // 시급 이력 시작일은 회사 시간대로(연차 문서 번호의 도쿄 고정은 이전 정의 그대로 복사한 것 — 이 단계 범위 밖)
    expect(data).not.toContain("asia/tokyo");
    expect(data).toContain("o.timezone");
  });

  it("함수는 create or replace · 트리거는 drop if exists 뒤 만들기 · 거래 하나", () => {
    expect(funcs).not.toMatch(/(^|;)\s*create function/);
    expect(funcs).toContain("drop trigger if exists memberships_a_fill_role_tier on public.memberships");
    for (const code of [data, funcs]) {
      expect(code.trim().startsWith("begin;")).toBe(true);
      expect(code.trim().endsWith("commit;")).toBe(true);
      expect(code).toContain("set local lock_timeout");
    }
  });
});

describe("J6c 1단계 — 아르바이트 이력 · 적용 순서", () => {
  it("0101: 활성 · 초대됨 · 정지 아르바이트 중 이력 없는 사람을 채움", () => {
    const history = data.slice(data.indexOf("insert into public.employment_type_history"), data.indexOf("do $check$"));
    expect(history).toContain(PT_STATUSES);
    expect(history).toContain("m.role = 'part_time_staff'::public.organization_role");
  });

  it("0101: 채운 뒤 오늘을 덮는 줄이 없는 아르바이트가 남으면 멈춤(알리기만 하지 않음)", () => {
    const check = data.slice(data.indexOf("do $check$"));
    expect(check).toContain(PT_STATUSES);
    expect(check).toContain(COVER_TODAY);
    expect(check).toMatch(/if v_pt_left > 0 then raise exception/);
    expect(data).not.toContain("raise notice");
  });

  it("0201: begin 바로 뒤에 같은 확인 — 0101 이 안 됐으면 멈춤", () => {
    const pre = funcs.indexOf("do $precheck$");
    expect(pre).toBeGreaterThan(0);
    expect(pre).toBeLessThan(funcs.indexOf("create or replace function"));
    expect(funcs.slice(0, pre).trim()).toBe("begin; set local lock_timeout = '5s';");
    const block = funcs.slice(pre, funcs.indexOf("$precheck$;"));
    expect(block).toContain(PT_STATUSES);
    expect(block).toContain(COVER_TODAY);
    expect(block).toContain("apply 202701180101_j6c_trainer_employment_data.sql first");
    expect(block).toMatch(/raise exception/);
  });

  it("역할 시뮬레이션의 0101 채우기 · 0201 처음 확인은 마이그레이션 글자 그대로", () => {
    const fill = data.slice(data.indexOf("insert into public.employment_type_history"), data.indexOf("do $check$"));
    expect(sim).toContain(fill.trim());
    const pre = funcs.slice(funcs.indexOf("do $precheck$"), funcs.indexOf("$precheck$;") + "$precheck$".length);
    expect(sim).toContain(pre.trim());
  });
});

describe("J6c 1단계 — 호환 트리거 순서", () => {
  it("트리거 이름이 이름 순으로 기본 팀 · 단계 채우기보다 앞", () => {
    const name = funcs.match(/create trigger (\w+) before insert or update on public\.memberships/)?.[1];
    expect(name).toBe("memberships_a_fill_role_tier");
    const order = [name!, "memberships_default_team", "memberships_fill_tier"];
    expect([...order].sort()).toEqual(order);
  });

  it("확인 블록은 켜진 BEFORE ROW 트리거를 실제 불리는 순서(이름 바이트 순)로 보고 세 트리거의 앞뒤를 확인", () => {
    const check = funcs.slice(funcs.lastIndexOf("do $check$"));
    expect(check).toContain("order by t.tgname::text collate \"c\"");
    expect(check).toContain("(t.tgtype & 3) = 3");
    expect(check).toContain("t.tgenabled <> 'd'");
    expect(check).toContain(
      "array_position(v_names, 'memberships_a_fill_role_tier') > array_position(v_names, 'memberships_default_team')",
    );
    expect(check).toContain(
      "array_position(v_names, 'memberships_default_team') > array_position(v_names, 'memberships_fill_tier')",
    );
    expect(check).toContain("(t.tgtype & 4) = 4 and (t.tgtype & 16) = 16");
  });

  it("고치기에서 단계만 바뀌고 남은 역할이 새 단계와 안 맞으면 역할을 맞춤(맞는 역할은 그대로)", () => {
    const body = fnBody(funcs, "memberships_fill_role_tier");
    expect(body).toContain(
      "elsif tg_op = 'update' and new.tier is distinct from old.tier and new.role is not distinct from old.role " +
        "and public.default_tier_for_role(new.role) is distinct from new.tier then",
    );
    expect(body.match(/new\.role := public\.default_role_for_tier\(new\.tier, v_emp\)/g)).toHaveLength(2);
  });

  it("역할이 비면 단계에서, 단계가 비면 역할에서 — 둘 다 비면 그대로(NOT NULL 이 거절)", () => {
    const body = fnBody(funcs, "memberships_fill_role_tier");
    expect(body).toContain("if new.role is null and new.tier is not null then");
    expect(body).toContain("public.default_role_for_tier(new.tier, v_emp)");
    expect(body).toContain("elsif new.tier is null and new.role is not null then");
    expect(body).toContain("security definer set search_path = ''");
  });

  it("기본 팀은 단계로", () => {
    const body = fnBody(funcs, "memberships_default_team");
    expect(body).toContain("public.default_team_kind_for_tier(new.tier)");
    expect(body).not.toContain("default_team_kind_for_role");
  });
});

describe("J6c 1단계 — 함수 모양 · 권한", () => {
  it("member_employment_type: 이력 없으면 salaried, 역할 안 봄", () => {
    const body = fnBody(funcs, "member_employment_type");
    expect(body).toContain("'salaried'");
    expect(body).not.toContain("memberships");
    expect(body).not.toContain("part_time_staff");
  });

  it("연차 승인: p_approved_role 기본 null · 인자 목록 그대로 · 서비스 키만", () => {
    expect(funcs).toContain("p_approved_role text default null");
    expect(funcs).toContain(
      "revoke all on function public.approve_annual_leave_request_atomic(uuid, uuid, uuid, text, text, numeric) from public, anon, authenticated",
    );
    expect(funcs).toContain(
      "grant execute on function public.approve_annual_leave_request_atomic(uuid, uuid, uuid, text, text, numeric) to service_role",
    );
    expect(funcs).not.toMatch(/approve_annual_leave_request_atomic\([^)]*p_approved_role text,/);
  });

  it("apply_membership_change: 옛 역할 확인은 생략 가능 · 단계 · 상태 확인 · 서비스 키만", () => {
    const body = fnBody(funcs, "apply_membership_change");
    expect(body).toContain("p_expected_role public.organization_role default null");
    expect(body).toContain("p_expected_tier public.org_tier default null");
    expect(body).toContain("p_expected_status public.membership_status default null");
    expect(body).toContain("v_m.tier is distinct from p_expected_tier");
    expect(body).toContain("v_m.status is distinct from p_expected_status");
    expect(funcs).toMatch(
      /revoke all on function public\.apply_membership_change\( uuid, uuid, public\.organization_role, public\.organization_role, public\.membership_status, public\.org_tier, public\.org_tier, public\.membership_status \) from public, anon, authenticated/,
    );
  });

  it("가입 · 초대 판정: 역할이 비면 단계 + 고용 형태에서", () => {
    expect(fnBody(funcs, "join_organization_with_invite_code")).toContain(
      "coalesce(v_invite.default_role, public.default_role_for_tier(v_join_tier, v_invite.employment_type))",
    );
    expect(fnBody(funcs, "invite_codes_tier_guard")).toContain(
      "new.default_role := public.default_role_for_tier(new.tier, new.employment_type)",
    );
  });

  it("새 도우미는 서비스 키만 · search_path ''", () => {
    for (const sig of ["default_role_for_tier(public.org_tier, text)", "default_team_kind_for_tier(public.org_tier)"]) {
      expect(funcs).toContain(`revoke all on function public.${sig} from public, anon, authenticated`);
      expect(funcs).toContain(`grant execute on function public.${sig} to service_role`);
    }
    expect(fnBody(funcs, "default_role_for_tier")).toContain("set search_path = ''");
  });
});

describe("J6c 1단계 — 되돌리기 파일", () => {
  it("새로 만든 것을 지우고 바꾼 함수를 모두 다시 정의", () => {
    expect(rollback).toContain("drop trigger if exists memberships_a_fill_role_tier on public.memberships");
    expect(rollback).toContain("drop function if exists public.memberships_fill_role_tier()");
    expect(rollback).toContain("drop function if exists public.default_role_for_tier(public.org_tier, text)");
    expect(rollback).toContain("drop function if exists public.default_team_kind_for_tier(public.org_tier)");
    for (const name of [
      "member_employment_type",
      "invite_codes_tier_guard",
      "join_organization_with_invite_code",
      "memberships_default_team",
      "apply_membership_change",
      "approve_annual_leave_request_atomic",
    ]) {
      expect(rollback).toContain(`create or replace function public.${name}(`);
    }
    expect(fnBody(rollback, "memberships_default_team")).toContain("default_team_kind_for_role");
    expect(rollback).toContain("drop function if exists public.approve_annual_leave_request_atomic(uuid, uuid, uuid, text, text, numeric)");
    expect(fnBody(rollback, "approve_annual_leave_request_atomic")).not.toContain("default null");
  });
});
