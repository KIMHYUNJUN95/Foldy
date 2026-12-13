import { describe, expect, it } from "vitest";
import { getDictionary } from "@/lib/i18n";
import { resolveTeamName } from "@/lib/team-name";

describe("resolveTeamName (J5)", () => {
  const ko = getDictionary("ko").admin.users.console;
  const ja = getDictionary("ja").admin.users.console;
  const en = getDictionary("en").admin.users.console;

  it("기본 이름 그대로인 기본 팀은 보는 사람 언어로", () => {
    const field = { name: "현장", default_kind: "field", name_is_default: true };
    const office = { name: "사무실", default_kind: "office", name_is_default: true };
    expect(resolveTeamName(field, ko)).toBe(ko.teamFieldOption);
    expect(resolveTeamName(field, ja)).toBe(ja.teamFieldOption);
    expect(resolveTeamName(office, en)).toBe(en.teamOfficeOption);
    expect(resolveTeamName(office, ja)).toBe(ja.teamOfficeOption);
  });

  it("이름을 바꾼 기본 팀은 저장된 이름 그대로", () => {
    const renamed = { name: "신주쿠 현장팀", default_kind: "field", name_is_default: false };
    expect(resolveTeamName(renamed, ko)).toBe("신주쿠 현장팀");
    expect(resolveTeamName(renamed, en)).toBe("신주쿠 현장팀");
  });

  it("default_kind 가 없는 팀(회사가 만든 팀 · 백필에서 이름이 달랐던 팀)은 이름 그대로", () => {
    expect(resolveTeamName({ name: "Housekeeping", default_kind: null, name_is_default: false }, ja)).toBe("Housekeeping");
    expect(resolveTeamName({ name: "현장", default_kind: null, name_is_default: null }, en)).toBe("현장");
    expect(resolveTeamName({ name: "현장" }, en)).toBe("현장");
  });
});
