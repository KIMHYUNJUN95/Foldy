import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { isNotApplied } from "@/lib/cleaning-assign/data";

// 0-J J3c · R-J14(2026-12-10 승인) — 청소 「미신청」은 서버 한 곳(`isNotApplied`, src/lib/cleaning-assign/data.ts)에서만 정한다.
// 기준 = 신청 안 함 + 소속 팀 종류가 현장. 팀이 없는 멤버는 빠진다. 역할 · 근무 형태는 보지 않는다.
describe("isNotApplied — 신청 안 한 현장 팀 사람", () => {
  it("현장 팀 + 신청 안 함 → 넣는다", () => {
    expect(isNotApplied({ applied: false, fieldTeam: true })).toBe(true);
  });
  it("신청했으면 → 뺀다", () => {
    expect(isNotApplied({ applied: true, fieldTeam: true })).toBe(false);
  });
  it("사무 팀이거나 팀이 없으면 → 뺀다", () => {
    expect(isNotApplied({ applied: false, fieldTeam: false })).toBe(false);
  });
});

const ROLES = "owner|senior_managing_director|office_admin|field_manager|cs_staff|staff|part_time_staff";
const ROLE_COMPARE = new RegExp(`(role|Role)[A-Za-z_.?]*\\s*(===|!==)\\s*"(${ROLES})"|"(${ROLES})"\\s*(===|!==)|\\.includes\\(\\s*[A-Za-z_.]*role`, "g");
/** 남는 역할 비교 — 「미신청」과 상관없는 곳만, 개수 고정. 교육 담당 기본값(현장 관리자)은 J3d 에서 근무 유형으로 바꾼다. */
const KEPT: Record<string, number> = { "assign-settings.tsx": 2 };

describe("청소 배정 화면은 서버가 준 「미신청」만 그린다", () => {
  const dir = "src/components/admin/cleaning-assign";
  const files = readdirSync(dir).filter((name) => /\.(ts|tsx)$/.test(name));

  it("화면 파일은 역할 값을 비교하지 않는다(표시 이름표 roleLabel · J3d 교육 담당 기본값만 예외)", () => {
    for (const name of files) {
      const src = readFileSync(join(dir, name), "utf8");
      const withoutLabel = name === "format.ts" ? src.replace(/export function roleLabel[\s\S]*?\n}\n/, "") : src;
      expect((withoutLabel.match(ROLE_COMPARE) ?? []).length, name).toBe(KEPT[name] ?? 0);
    }
  });

  it("화면 파일은 「미신청」을 다시 계산하지 않는다 — 서버 값 p.notApplied 만", () => {
    for (const name of files) {
      const src = readFileSync(join(dir, name), "utf8");
      expect(src, name).not.toMatch(/fieldTeam|isNotApplied|notAppliedPeople/);
      expect(src, name).not.toMatch(/!\s*p\.applied\s*&&/);
    }
    expect(readFileSync(join(dir, "assign-day-board.tsx"), "utf8")).toMatch(/people\.filter\(\(p\) => p\.notApplied\)/);
  });
});
