import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  defaultEmploymentTypeForRole,
  groupEmploymentHistoryByUser,
  isHourlyOn,
  isHourlyOnAllDates,
  resolveEmploymentType,
} from "../employment-type";

// 0-J J3d — 「시급이냐」는 역할이 아니라 고용 형태(`employment_type_history`)로, **그 날짜에 유효한 줄**로 정한다.
// 줄이 없으면 결정 6 기본값(역할 아르바이트 → 시급, 그 밖 → 시급 아님) — 이 기본값은 `defaultEmploymentTypeForRole` 한 곳뿐(17f §3-0 결정 6).

const row = (employment_type: string, effective_from: string, effective_to: string | null = null) => ({
  employment_type,
  effective_from,
  effective_to,
});

describe("resolveEmploymentType — 그 날짜에 유효한 줄", () => {
  const rows = [row("hourly", "2026-03-01", "2026-03-15"), row("salaried", "2026-03-16")];

  it("줄 시작 전 날짜 → 역할 기본값", () => {
    expect(resolveEmploymentType(rows, "field_manager", "2026-02-28")).toBe("salaried");
    expect(resolveEmploymentType(rows, "part_time_staff", "2026-02-28")).toBe("hourly");
  });

  it("줄 안의 날짜 → 그 줄(시작일 · 끝일 포함)", () => {
    expect(resolveEmploymentType(rows, "field_manager", "2026-03-01")).toBe("hourly");
    expect(resolveEmploymentType(rows, "field_manager", "2026-03-15")).toBe("hourly");
    expect(resolveEmploymentType(rows, "part_time_staff", "2026-03-16")).toBe("salaried");
  });

  it("끝난 줄 뒤 날짜 → 역할 기본값(이어지는 줄이 없으면)", () => {
    const closed = [row("salaried", "2026-01-01", "2026-01-31")];
    expect(resolveEmploymentType(closed, "part_time_staff", "2026-02-01")).toBe("hourly");
    expect(resolveEmploymentType(closed, "office_admin", "2026-02-01")).toBe("salaried");
  });

  it("여러 줄이 겹치면 가장 최근에 시작한 줄", () => {
    const overlap = [row("salaried", "2026-01-01"), row("hourly", "2026-04-01")];
    expect(resolveEmploymentType(overlap, "office_admin", "2026-03-31")).toBe("salaried");
    expect(resolveEmploymentType(overlap, "office_admin", "2026-04-01")).toBe("hourly");
  });

  it("줄이 없으면 역할 기본값 — 아르바이트만 시급", () => {
    expect(resolveEmploymentType([], "part_time_staff", "2026-03-01")).toBe("hourly");
    for (const role of ["staff", "field_manager", "cs_staff", "office_admin", "senior_managing_director", "owner"]) {
      expect(resolveEmploymentType([], role, "2026-03-01"), role).toBe("salaried");
    }
    expect(resolveEmploymentType([], null, "2026-03-01")).toBe("salaried");
  });
});

describe("기본값은 한 곳", () => {
  it("defaultEmploymentTypeForRole = 결정 6", () => {
    expect(defaultEmploymentTypeForRole("part_time_staff")).toBe("hourly");
    expect(defaultEmploymentTypeForRole("staff")).toBe("salaried");
    expect(defaultEmploymentTypeForRole(undefined)).toBe("salaried");
  });
});

describe("빈 회사 · 여러 사람", () => {
  it("이력 0줄인 회사 — 모두 역할 기본값으로 동작", () => {
    const byUser = groupEmploymentHistoryByUser([]);
    expect(byUser.size).toBe(0);
    expect(isHourlyOn(byUser.get("u1") ?? [], "part_time_staff", "2026-03-01")).toBe(true);
    expect(isHourlyOn(byUser.get("u2") ?? [], "office_admin", "2026-03-01")).toBe(false);
  });

  it("사람별로 묶는다(한 번 읽은 회사 이력)", () => {
    const byUser = groupEmploymentHistoryByUser([
      { user_id: "a", ...row("hourly", "2026-01-01") },
      { user_id: "b", ...row("salaried", "2026-01-01") },
      { user_id: "a", ...row("salaried", "2026-05-01") },
    ]);
    expect(byUser.get("a")).toHaveLength(2);
    expect(isHourlyOn(byUser.get("a") ?? [], "staff", "2026-04-30")).toBe(true);
    expect(isHourlyOn(byUser.get("a") ?? [], "staff", "2026-05-01")).toBe(false);
    expect(isHourlyOn(byUser.get("b") ?? [], "part_time_staff", "2026-03-01")).toBe(false);
  });
});

describe("isHourlyOnAllDates — 그 달 일한 날 모두 시급인가(청소 비교표)", () => {
  it("달 중간에 계약이 바뀐 사람은 일한 날짜로 판정", () => {
    const rows = [row("hourly", "2026-01-01", "2026-03-15"), row("salaried", "2026-03-16")];
    expect(isHourlyOnAllDates(rows, "part_time_staff", ["2026-03-02", "2026-03-10"])).toBe(true);
    expect(isHourlyOnAllDates(rows, "part_time_staff", ["2026-03-10", "2026-03-20"])).toBe(false);
  });
  it("날짜가 없으면 시급으로 보지 않는다", () => {
    expect(isHourlyOnAllDates([], "part_time_staff", [])).toBe(false);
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

describe("지킴이 — 역할로 시급을 정하지 않는다(J3d)", () => {
  it("isHourlyRole · hourlyRoles · isLeaveHourlyRole 가 src 에 없다", () => {
    const hits = walk("src").filter((file) => /\b(isHourlyRole|hourlyRoles|isLeaveHourlyRole)\b/.test(readFileSync(file, "utf8")));
    expect(hits).toEqual([]);
  });

  it("연차 · 청소 비교표는 고용 형태 판정을 쓴다", () => {
    expect(readFileSync("src/lib/annual-leave-server.ts", "utf8")).toMatch(/isHourlyOn\(/);
    expect(readFileSync("src/lib/annual-leave-admin-server.ts", "utf8")).toMatch(/isHourlyOn\(/);
    expect(readFileSync("src/lib/cleaning-assign/data.ts", "utf8")).toMatch(/isHourlyOnAllDates\(/);
    expect(readFileSync("src/lib/cleaning-assign/compare.ts", "utf8")).toMatch(/row\.hourly/);
  });

  it("기본값 「part_time_staff → 시급」은 employment-type.ts 한 곳에만", () => {
    const hits = walk("src").filter((file) =>
      /role\s*===\s*"part_time_staff"\s*\?\s*"hourly"/.test(readFileSync(file, "utf8")),
    );
    expect(hits).toEqual(["src/lib/employment-type.ts"]);
  });
});
