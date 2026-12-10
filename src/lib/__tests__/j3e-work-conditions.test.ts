import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { timeToMinutes } from "../cleaning-assign/day-state";
import {
  buildWorkConditions,
  FALLBACK_FIRST_START_MINUTES,
  resolveFirstStart,
  resolveFirstStartMinutes,
  type WorkConditionRow,
} from "../work-conditions";

// 0-J J3e — 청소 「처음 출근 시각」 기본값은 역할이 아니라 근무 조건(17f §3-5).
// 순서(이 한 곳): ① 사람별 값(배정 담당마다) → ② 소속 지점 × 팀 종류 → ③ 회사 기본 × 팀 종류 → ④ 09:00.
// 팀이 없는 사람은 팀 종류가 없다 → 지점 · 회사 줄을 읽지 않고 09:00. 미리 채우기(백필) 없음 — 배포 직후엔 모두 09:00.

vi.mock("server-only", () => ({}));

const NINE = 9 * 60;
const SITE_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SITE_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const rows: WorkConditionRow[] = [
  { first_start_time: "09:45:00", site_id: null, team_kind: "field" },
  { first_start_time: "08:30:00", site_id: null, team_kind: "office" },
  { first_start_time: "07:00:00", site_id: SITE_A, team_kind: "field" },
];
const conditions = buildWorkConditions(rows);

describe("buildWorkConditions", () => {
  it("회사 줄 · 지점 줄을 나눠 팀 종류별 분으로", () => {
    expect(conditions).toEqual({ company: { field: 585, office: 510 }, sites: { [SITE_A]: { field: 420 } } });
  });
  it("모르는 팀 종류 · 읽을 수 없는 시각은 버린다", () => {
    expect(buildWorkConditions([{ first_start_time: "bad", site_id: null, team_kind: "field" }, { first_start_time: "09:00:00", site_id: null, team_kind: "boss" }])).toEqual({ company: {}, sites: {} });
  });
});

describe("resolveFirstStart — 4단계 + 어디서 온 값인가", () => {
  it("① 사람별 값이 있으면 그것(지점 · 회사와 상관없이), 0(자정)도 값", () => {
    expect(resolveFirstStart({ conditions, homeSiteId: SITE_A, personMinutes: 600, teamKind: "field" })).toEqual({ minutes: 600, source: "person" });
    expect(resolveFirstStart({ conditions, homeSiteId: null, personMinutes: 0, teamKind: null })).toEqual({ minutes: 0, source: "person" });
  });
  it("② 사람별 값이 없으면 소속 지점 × 팀 종류", () => {
    expect(resolveFirstStart({ conditions, homeSiteId: SITE_A, personMinutes: null, teamKind: "field" })).toEqual({ minutes: 420, source: "site" });
  });
  it("③ 지점 칸이 비었거나 지점이 없으면 회사 기본 × 팀 종류", () => {
    expect(resolveFirstStart({ conditions, homeSiteId: SITE_A, personMinutes: null, teamKind: "office" })).toEqual({ minutes: 510, source: "company" });
    expect(resolveFirstStart({ conditions, homeSiteId: SITE_B, personMinutes: null, teamKind: "field" })).toEqual({ minutes: 585, source: "company" });
    expect(resolveFirstStart({ conditions, homeSiteId: null, personMinutes: null, teamKind: "field" })).toEqual({ minutes: 585, source: "company" });
  });
  it("④ 팀이 없거나 회사 줄도 없으면 09:00", () => {
    expect(resolveFirstStart({ conditions, homeSiteId: SITE_A, personMinutes: null, teamKind: null })).toEqual({ minutes: NINE, source: "default" });
    const onlySite = buildWorkConditions([{ first_start_time: "07:00:00", site_id: SITE_A, team_kind: "field" }]);
    expect(resolveFirstStart({ conditions: onlySite, homeSiteId: SITE_B, personMinutes: null, teamKind: "field" })).toEqual({ minutes: NINE, source: "default" });
  });
  it("빈 회사(근무 조건 0줄 · 미리 채우기 없음) → 누구든 09:00", () => {
    expect(FALLBACK_FIRST_START_MINUTES).toBe(NINE);
    const empty = buildWorkConditions([]);
    for (const teamKind of ["field", "office", null] as const) {
      expect(resolveFirstStartMinutes({ conditions: empty, homeSiteId: SITE_A, personMinutes: null, teamKind })).toBe(NINE);
    }
  });
});

describe("시각 검사 — 분 60 이상은 거절", () => {
  it("timeToMinutes", () => {
    expect(timeToMinutes("09:59")).toBe(599);
    expect(timeToMinutes("09:60")).toBeNull();
    expect(timeToMinutes("09:99")).toBeNull();
  });
});

describe("근무 조건 읽기 — 회사당 한 번 · 읽기 실패는 던진다", () => {
  function fakeClient(results: Record<string, { data: unknown; error: { message: string } | null }>) {
    const calls: string[] = [];
    const from = (table: string) => {
      calls.push(`from:${table}`);
      const chain = {
        eq: (column: string, value: string) => (calls.push(`eq:${column}=${value}`), chain),
        in: (column: string, values: string[]) => (calls.push(`in:${column}=${values.join(",")}`), chain),
        select: () => chain,
        then: (resolve: (value: unknown) => void) => resolve(results[table]),
      };
      return chain;
    };
    return { calls, client: { from } };
  }

  it("loadWorkConditions — 읽기 실패는 던진다(09:00 으로 조용히 내려가지 않는다)", async () => {
    const { loadWorkConditions } = await import("../work-conditions-server");
    const { client } = fakeClient({ work_conditions: { data: null, error: { message: "boom" } } });
    await expect(loadWorkConditions(client as never, "org-1")).rejects.toThrow("boom");
  });

  it("loadWorkConditions — 회사 줄 · 지점 줄을 한 번에", async () => {
    const { loadWorkConditions } = await import("../work-conditions-server");
    const { calls, client } = fakeClient({ work_conditions: { data: rows, error: null } });
    expect(await loadWorkConditions(client as never, "org-1")).toEqual(conditions);
    expect(calls).toEqual(["from:work_conditions", "eq:organization_id=org-1"]);
  });

  it("loadMemberWorkContexts — 팀 종류 · 소속 지점, 사람 없으면 읽지 않는다", async () => {
    const { loadMemberWorkContexts } = await import("../work-conditions-server");
    const empty = fakeClient({});
    expect((await loadMemberWorkContexts(empty.client as never, "org-1", [])).size).toBe(0);
    expect(empty.calls).toEqual([]);
    const { client } = fakeClient({
      memberships: { data: [{ home_site_id: SITE_A, team_id: "t1", user_id: "u1" }, { home_site_id: null, team_id: null, user_id: "u2" }], error: null },
      teams: { data: [{ id: "t1", kind: "field" }], error: null },
    });
    const map = await loadMemberWorkContexts(client as never, "org-1", ["u1", "u2", "u1"]);
    expect(map.get("u1")).toEqual({ homeSiteId: SITE_A, teamKind: "field" });
    expect(map.get("u2")).toEqual({ homeSiteId: null, teamKind: null });
  });
});

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (name !== "__tests__" && name !== "node_modules") walk(path, out);
    } else if (/\.(ts|tsx)$/.test(name)) out.push(path);
  }
  return out;
}

describe("지킴이 — 역할로 출근 시각을 정하는 길이 돌아오지 않는다", () => {
  it("src 에 LATE_START_ROLES · defaultStartMinutes(역할) 이 없다", () => {
    const hits = walk("src").filter((file) => /LATE_START_ROLES|defaultStartMinutes\(\s*(member\.)?role\b|defaultStartMinutes\(member\.role\)/.test(readFileSync(file, "utf8")));
    expect(hits).toEqual([]);
    expect(readFileSync("src/lib/cleaning-assign/day-state.ts", "utf8")).not.toMatch(/export function defaultStartMinutes/);
  });

  it("청소 배정이 출근 기본값을 고르는 곳은 resolveFirstStartMinutes 뿐", () => {
    for (const file of ["src/lib/cleaning-assign/data.ts", "src/lib/cleaning-assign/person-shift.ts"]) {
      const text = readFileSync(file, "utf8");
      expect(text, file).toMatch(/resolveFirstStartMinutes\(/);
      expect(text, file).not.toMatch(/9 \* 60 \+ 45|585/);
    }
  });
});

describe("마이그레이션 — 표 · 소속 지점 · 지킴 트리거, 미리 채우기 없음", () => {
  const MIGRATION = "supabase/migrations/202612160101_j3e_work_conditions.sql";
  const norm = (text: string) => text.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").trim();
  const body = norm(readFileSync(MIGRATION, "utf8"));

  it("거래 · 잠금 대기 · 같은 회사 지점 · 부분 유일 · RLS 쓰기 키 4곳 · 권한", () => {
    expect(body).toMatch(/^begin; set local lock_timeout = '5s';/);
    expect(body).toMatch(/commit;$/);
    expect(body).toMatch(/foreign key \(organization_id, site_id\) references public\.attendance_sites \(organization_id, id\) on delete cascade/);
    expect(body).toMatch(/on public\.work_conditions \(organization_id, team_kind\) where site_id is null/);
    expect(body).toMatch(/on public\.work_conditions \(organization_id, site_id, team_kind\) where site_id is not null/);
    expect(body.match(/has_capability\(organization_id, \(select auth\.uid\(\)\), 'work_conditions\.manage'\)/g)?.length).toBe(4);
    expect(body).toMatch(/revoke all on table public\.work_conditions from public, anon, authenticated;/);
    expect(body).toMatch(/grant select, insert, update, delete on table public\.work_conditions to authenticated;/);
    expect(body).not.toMatch(/truncate/i);
  });

  it("소속 지점 — 같은 회사 지점만, 지점을 지우면 그 칸만 비운다", () => {
    expect(body).toMatch(/alter table public\.memberships add column home_site_id uuid;/);
    expect(body).toMatch(/foreign key \(organization_id, home_site_id\) references public\.attendance_sites \(organization_id, id\) on delete set null \(home_site_id\)/);
  });

  it("지킴 트리거 — 로그인 사용자는 work_conditions.manage 가 있어야 소속 지점을 바꾼다(42501)", () => {
    expect(body).toMatch(/create trigger memberships_guard_home_site before insert or update of home_site_id on public\.memberships for each row execute function public\.memberships_guard_home_site\(\);/);
    expect(body).toMatch(/current_user not in \('authenticated', 'anon'\)/);
    expect(body).toMatch(/public\.has_capability\(new\.organization_id, \(select auth\.uid\(\)\), 'work_conditions\.manage'\)/);
    expect(body).toMatch(/errcode = '42501'/);
    expect(body).toMatch(/set search_path = ''/);
    expect(body).toMatch(/revoke all on function public\.memberships_guard_home_site\(\) from public, anon, authenticated;/);
  });

  it("미리 채우기 없음 — 근무 조건 · 사람별 시각을 넣지 않고, 회사 · 사람 id 도 없다(규칙 11)", () => {
    expect(body).not.toMatch(/insert into public\.work_conditions/i);
    expect(body).not.toMatch(/cleaning_staff_profiles/i);
    expect(body).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  });
});
