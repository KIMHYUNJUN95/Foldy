import { describe, expect, it } from "vitest";
import { formatMemberHistory } from "@/components/admin/users/member-history";
import { getDictionary } from "@/lib/i18n";
import type { MemberHistoryItem } from "@/lib/user-audit";

/** J5 — 단계 바꿈 줄(`member.tier`) · 팀 이름(이름 바꾼 기본 팀은 그대로). */
const tierItem: MemberHistoryItem = {
  id: "a1",
  at: "2026-12-11T03:00:00Z",
  actorName: "김대표",
  action: "member.tier",
  meta: { tier_from: "manager", tier_to: "staff", user_id: "u1" },
};
const teams = [
  { id: "t1", name: "현장", kind: "field", default_kind: "field", name_is_default: true },
  { id: "t2", name: "신주쿠 현장팀", kind: "field", default_kind: "field", name_is_default: false },
];

describe("formatMemberHistory — member.tier", () => {
  it("ko: 문장형 「A 님이 B 님의 단계를 매니저에서 스태프로 바꿨어요」, 아래 줄은 날짜만", () => {
    const [line] = formatMemberHistory([tierItem], { dict: getDictionary("ko"), locale: "ko", teams, memberName: "이직원" });
    expect(line.text).toBe("김대표 님이 이직원 님의 단계를 매니저에서 스태프로 바꿨어요");
    expect(line.meta).not.toContain("김대표");
  });
  it("조사는 단계마다 따로 — 어드민으로 · 매니저로", () => {
    const up = { ...tierItem, meta: { tier_from: "staff", tier_to: "admin" } };
    const mid = { ...tierItem, meta: { tier_from: "admin", tier_to: "manager" } };
    const lines = formatMemberHistory([up, { ...mid, id: "a2" }], { dict: getDictionary("ko"), locale: "ko", teams, memberName: "B" });
    expect(lines[0].text).toBe("김대표 님이 B 님의 단계를 스태프에서 어드민으로 바꿨어요");
    expect(lines[1].text).toBe("김대표 님이 B 님의 단계를 어드민에서 매니저로 바꿨어요");
  });
  it("ja · en 도 그려진다", () => {
    const [ja] = formatMemberHistory([tierItem], { dict: getDictionary("ja"), locale: "ja", teams, memberName: "B" });
    expect(ja.text).toBe("김대표さんがBさんの段階をマネージャーからスタッフに変更しました");
    const [en] = formatMemberHistory([tierItem], { dict: getDictionary("en"), locale: "en", teams, memberName: "B" });
    expect(en.text).toBe("김대표 changed B's tier from Manager to Staff");
  });
});

describe("formatMemberHistory — member.team 이름", () => {
  it("기본 이름 그대로면 번역, 이름을 바꾼 팀은 그 이름", () => {
    const item: MemberHistoryItem = { id: "b1", at: tierItem.at, actorName: "X", action: "member.team", meta: { from: "t1", to: "t2" } };
    const [en] = formatMemberHistory([item], { dict: getDictionary("en"), locale: "en", teams });
    const c = getDictionary("en").admin.users.console;
    expect(en.text).toBe(c.histTeam.replace("{from}", c.teamFieldOption).replace("{to}", "신주쿠 현장팀"));
  });
});
