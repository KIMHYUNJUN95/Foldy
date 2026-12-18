import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_EMPLOYMENT_TYPE,
  groupEmploymentHistoryByUser,
  isHourlyOn,
  isHourlyOnAllDates,
  resolveEmploymentType,
  resolveEmploymentWithSince,
} from "../employment-type";

// 0-J J3d → J6c 2단계 — 「시급이냐」는 고용 형태(`employment_type_history`)로, **그 날짜에 유효한 줄**로 정한다.
// 줄이 없으면 정직원(salaried) — 옛 역할로 기본값을 정하지 않는다(17g, DB `member_employment_type` 과 같은 규칙).

const row = (employment_type: string, effective_from: string, effective_to: string | null = null) => ({
  employment_type,
  effective_from,
  effective_to,
});

describe("resolveEmploymentType — 그 날짜에 유효한 줄", () => {
  const rows = [row("hourly", "2026-03-01", "2026-03-15"), row("salaried", "2026-03-16")];

  it("줄 시작 전 날짜 → 정직원", () => {
    expect(resolveEmploymentType(rows, "2026-02-28")).toBe("salaried");
  });

  it("줄 안의 날짜 → 그 줄(시작일 · 끝일 포함)", () => {
    expect(resolveEmploymentType(rows, "2026-03-01")).toBe("hourly");
    expect(resolveEmploymentType(rows, "2026-03-15")).toBe("hourly");
    expect(resolveEmploymentType(rows, "2026-03-16")).toBe("salaried");
  });

  it("끝난 줄 뒤 날짜 → 정직원(이어지는 줄이 없으면)", () => {
    const closed = [row("hourly", "2026-01-01", "2026-01-31")];
    expect(resolveEmploymentType(closed, "2026-02-01")).toBe("salaried");
  });

  it("여러 줄이 겹치면 가장 최근에 시작한 줄", () => {
    const overlap = [row("salaried", "2026-01-01"), row("hourly", "2026-04-01")];
    expect(resolveEmploymentType(overlap, "2026-03-31")).toBe("salaried");
    expect(resolveEmploymentType(overlap, "2026-04-01")).toBe("hourly");
  });

  it("줄이 없으면 정직원 — 기본값은 DEFAULT_EMPLOYMENT_TYPE 하나", () => {
    expect(DEFAULT_EMPLOYMENT_TYPE).toBe("salaried");
    expect(resolveEmploymentType([], "2026-03-01")).toBe("salaried");
    expect(isHourlyOn([], "2026-03-01")).toBe(false);
  });

  it("since — 줄이 없으면 시작일 없음", () => {
    expect(resolveEmploymentWithSince([], "2026-03-01")).toEqual({ type: "salaried", since: null });
  });
});

describe("빈 회사 · 여러 사람", () => {
  it("이력 0줄인 회사 — 모두 정직원으로 동작", () => {
    const byUser = groupEmploymentHistoryByUser([]);
    expect(byUser.size).toBe(0);
    expect(isHourlyOn(byUser.get("u1") ?? [], "2026-03-01")).toBe(false);
  });

  it("사람별로 묶는다(한 번 읽은 회사 이력)", () => {
    const byUser = groupEmploymentHistoryByUser([
      { user_id: "a", ...row("hourly", "2026-01-01") },
      { user_id: "b", ...row("salaried", "2026-01-01") },
      { user_id: "a", ...row("salaried", "2026-05-01") },
    ]);
    expect(byUser.get("a")).toHaveLength(2);
    expect(isHourlyOn(byUser.get("a") ?? [], "2026-04-30")).toBe(true);
    expect(isHourlyOn(byUser.get("a") ?? [], "2026-05-01")).toBe(false);
    expect(isHourlyOn(byUser.get("b") ?? [], "2026-03-01")).toBe(false);
  });
});

describe("isHourlyOnAllDates — 그 달 일한 날 모두 시급인가(청소 비교표)", () => {
  it("달 중간에 계약이 바뀐 사람은 일한 날짜로 판정", () => {
    const rows = [row("hourly", "2026-01-01", "2026-03-15"), row("salaried", "2026-03-16")];
    expect(isHourlyOnAllDates(rows, ["2026-03-02", "2026-03-10"])).toBe(true);
    expect(isHourlyOnAllDates(rows, ["2026-03-10", "2026-03-20"])).toBe(false);
  });
  it("날짜가 없으면 시급으로 보지 않는다", () => {
    expect(isHourlyOnAllDates([], [])).toBe(false);
  });
  it("이력이 없으면 시급 아님(옛 아르바이트 역할이어도)", () => {
    expect(isHourlyOnAllDates([], ["2026-03-02"])).toBe(false);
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

  it("고용 형태를 옛 역할로 정하지 않는다 — part_time_staff → 시급 기본값이 src 어디에도 없다", () => {
    const hits = walk("src").filter((file) =>
      /part_time_staff"\s*\?\s*"hourly"|defaultEmploymentTypeForRole/.test(readFileSync(file, "utf8")),
    );
    expect(hits).toEqual([]);
  });
});
