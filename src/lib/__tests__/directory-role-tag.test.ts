import { describe, expect, it } from "vitest";
import {
  directoryDetailLabel,
  directoryGroupOf,
  directoryNameTag,
  directoryTierRank,
} from "@/lib/directory-role-tag";
import { getDictionary } from "@/lib/i18n";
import { EMPTY_MEMBER_DESCRIPTOR, type MemberDescriptor } from "@/lib/member-descriptor";

const person = (over: Partial<MemberDescriptor>): MemberDescriptor => ({ ...EMPTY_MEMBER_DESCRIPTOR, ...over });

describe("직원 목록 묶음 · 글자 — 0-J J6c(17g §7-1)", () => {
  it("아르바이트는 팀과 상관없이 아르바이트 묶음", () => {
    expect(directoryGroupOf(person({ employmentType: "hourly", teamKind: "office" }))).toBe("part");
    expect(directoryGroupOf(person({ employmentType: "hourly", teamKind: null }))).toBe("part");
  });

  it("정직원 · 고용 이력 모름은 팀 종류로, 팀도 없으면 팀 없음(아르바이트로 짐작하지 않음)", () => {
    expect(directoryGroupOf(person({ employmentType: "salaried", teamKind: "office" }))).toBe("office");
    expect(directoryGroupOf(person({ employmentType: "salaried", teamKind: "field" }))).toBe("field");
    expect(directoryGroupOf(person({ employmentType: null, teamKind: "field" }))).toBe("field");
    expect(directoryGroupOf(person({ employmentType: null, teamKind: null }))).toBe("noTeam");
  });

  it("묶음 안 순서 — 어드민 · 매니저 · 스태프 · 모름, 개발자 표시는 순서에 안 섞음(J-D7)", () => {
    const ranks = [person({ tier: "admin" }), person({ tier: "manager" }), person({ tier: "staff" }), person({})].map(
      directoryTierRank,
    );
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    expect(new Set(ranks).size).toBe(4);
    expect(directoryTierRank(person({ tier: "staff", isDeveloper: true }))).toBe(directoryTierRank(person({ tier: "staff" })));
  });

  for (const locale of ["ko", "ja", "en"] as const) {
    const c = getDictionary(locale).admin.users.console;

    it(`${locale}: 이름 옆 글자는 어드민 · 매니저 · 개발자만`, () => {
      expect(directoryNameTag(person({ tier: "admin" }), c)).toBe(c.wTierAdmin);
      expect(directoryNameTag(person({ tier: "manager" }), c)).toBe(c.wTierManager);
      expect(directoryNameTag(person({ tier: "staff", isDeveloper: true }), c)).toBe(c.wTierDeveloper);
      expect(directoryNameTag(person({ tier: "staff" }), c)).toBe("");
    });

    it(`${locale}: 태블릿 상세 = 단계 · 고용 형태 · 팀`, () => {
      const d = person({ tier: "manager", employmentType: "salaried", teamKind: "field" });
      expect(directoryDetailLabel(d, c)).toBe(`${c.wTierManager} · ${c.empSalaried} · ${c.teamFieldOption}`);
      expect(directoryDetailLabel(person({ tier: "staff" }), c)).toBe(`${c.wTierStaff} · ${c.teamUnassigned}`);
    });
  }

  it("ko 글자 — 팀 없음", () => {
    expect(getDictionary("ko").admin.users.console.teamUnassigned).toBe("팀 없음");
  });
});
