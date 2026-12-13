import { describe, expect, it } from "vitest";
import { getAnnouncementDictionary } from "@/lib/announcement-i18n";
import { dictionaries, type Locale } from "@/lib/i18n";
import { announcementTargetFromInput, announcementTargetsEqual, type AnnouncementTarget } from "@/lib/announcement-target";
import {
  announcementTargetRule,
  announcementTargetText,
  parseTeamSnapshot,
  targetTeamLabels,
  type TargetLabelCopy,
} from "@/lib/announcement-target-label";
import { multiSelectSummary, toggleMultiValue } from "@/components/shared/multi-select-menu";

/** J5 ⑤⑥ — 대상 글자 · 규칙 문장 · 입력 정리 · 고르기 메뉴 도우미. 서버 · 화면이 같은 함수를 쓴다. */
function copyFor(locale: Locale): TargetLabelCopy {
  const users = dictionaries[locale].admin.users.console;
  return { ...getAnnouncementDictionary(locale).white, teamFieldOption: users.teamFieldOption, teamOfficeOption: users.teamOfficeOption };
}

const T1 = "5a5a5a5a-0000-4000-8000-0000000005a1";
const T2 = "6b6b6b6b-0000-4000-8000-0000000006b1";
const live = new Map([[T1, { name: "Housekeeping", default_kind: null, name_is_default: false }]]);
const snapshot = parseTeamSnapshot([
  { id: T1, name: "Housekeeping", kind: "field", default_kind: null, name_is_default: false },
  { id: T2, name: "Night shift", kind: "field", default_kind: null, name_is_default: false },
  { bad: true },
]);

describe("announcementTargetText — 목록 · 상세 글자", () => {
  it("ko: 「매니저, 스태프 (아르바이트) · 팀」 모양, 지워진 팀은 「(삭제됨) 이름」", () => {
    const copy = copyFor("ko");
    const target = announcementTargetFromInput({ scope: "roles", tiers: ["staff", "manager"], employmentTypes: ["hourly"], teamIds: [T1, T2] })!;
    const teams = targetTeamLabels(target.teamIds, snapshot, live, copy);
    expect(teams.map((t) => t.deleted)).toEqual([false, true]);
    const text = announcementTargetText(target, teams, copy);
    expect(text.startsWith(`${copy.lTierManager}, ${copy.lTierStaff}`)).toBe(true);
    expect(text).toContain(copy.lEmpHourly);
    expect(text).toContain("Housekeeping");
    expect(text).toContain(copy.tgtDeletedTeam.replace("{name}", "Night shift"));
  });

  it("전체면 「전체」, 세 언어 모두 자리표시가 남지 않는다", () => {
    for (const locale of ["ko", "ja", "en"] as const) {
      const copy = copyFor(locale);
      expect(announcementTargetText({ scope: "everyone", tiers: [], employmentTypes: [], teamIds: [] }, [], copy)).toBe(copy.everyone);
      const target = announcementTargetFromInput({ scope: "roles", tiers: ["admin"], employmentTypes: ["salaried"], teamIds: [T1] })!;
      const text = announcementTargetText(target, targetTeamLabels(target.teamIds, snapshot, live, copy), copy);
      expect(text, locale).not.toMatch(/\{\w+\}/);
      const rule = announcementTargetRule(target, targetTeamLabels(target.teamIds, snapshot, live, copy), copy);
      expect(rule, locale).not.toMatch(/\{\w+\}/);
      expect(rule.length, locale).toBeGreaterThan(0);
    }
  });

  it("스냅숏에도 없는 팀 id 는 버리지 않고 「(삭제된 팀)」 · 팀 이름의 $& 는 그대로", () => {
    for (const locale of ["ko", "ja", "en"] as const) {
      const copy = copyFor(locale);
      const snap = parseTeamSnapshot([{ id: T2, name: "A $& B", default_kind: null, name_is_default: false }]);
      const teams = targetTeamLabels([T2, "99999999-0000-4000-8000-000000000000"], snap, new Map(), copy);
      expect(teams, locale).toHaveLength(2);
      expect(teams[0].label).toContain("A $& B");
      expect(teams[1]).toMatchObject({ label: copy.tgtDeletedTeamNoName, deleted: true });
      // 같은 말을 두 번 쓰지 않는다 — 「(삭제됨) (삭제된 팀)」 모양이 아님.
      const prefix = copy.tgtDeletedTeam.replace("{name}", "").trim();
      expect(teams[1].label.startsWith(prefix), locale).toBe(false);
    }
    expect(copyFor("ko").tgtDeletedTeamNoName).toBe("(삭제된 팀)");
    expect(copyFor("en").tgtDeletedTeamNoName).toBe("(deleted team)");
  });
});

describe("announcementTargetRule — 작성 창 규칙 문장", () => {
  it("고른 칸이 없으면 빈 글자", () => {
    expect(announcementTargetRule({ tiers: [], employmentTypes: [] }, [], copyFor("ko"))).toBe("");
  });
  it("팀만 골랐으면 칸 이름 없이 「{팀}인 사람」 — en 은 「People in …」(L5)", () => {
    const en = copyFor("en");
    const teams = targetTeamLabels([T1], snapshot, live, en);
    expect(announcementTargetRule({ tiers: [], employmentTypes: [] }, teams, en)).toBe("People in Housekeeping");
    const ko = copyFor("ko");
    expect(announcementTargetRule({ tiers: [], employmentTypes: [] }, targetTeamLabels([T1], snapshot, live, ko), ko)).toBe("Housekeeping인 사람");
  });
  it("en 칸 이름 · 0명 글자(L5)", () => {
    const en = getAnnouncementDictionary("en").white;
    expect(en.tgtTier).toBe("Tier");
    expect(en.tgtNobody).toBe("No recipients");
  });
  it("칸 안은 「또는」으로 잇는다", () => {
    const copy = copyFor("ko");
    const rule = announcementTargetRule({ tiers: ["manager", "staff"], employmentTypes: [] }, [], copy);
    expect(rule).toContain(`${copy.lTierManager}${copy.tgtOr}${copy.lTierStaff}`);
  });
});

describe("announcementTargetFromInput — 입력 정리", () => {
  it("골라서인데 세 칸이 비면 null", () => {
    expect(announcementTargetFromInput({ scope: "roles", tiers: [], employmentTypes: [], teamIds: [] })).toBeNull();
  });
  it("모르는 값 · 잘못된 팀 id 는 null", () => {
    expect(announcementTargetFromInput({ scope: "roles", tiers: ["owner"], employmentTypes: [], teamIds: [] })).toBeNull();
    expect(announcementTargetFromInput({ scope: "roles", tiers: [], employmentTypes: [], teamIds: ["x"] })).toBeNull();
    expect(announcementTargetFromInput({ scope: "nope" as never, tiers: [], employmentTypes: [], teamIds: [] })).toBeNull();
  });
  it("모양이 깨진 입력(배열 아님 · 글자 아님 · 객체 아님)은 null", () => {
    const bad: unknown[] = [
      null,
      "roles",
      { scope: "roles", tiers: "staff", employmentTypes: [], teamIds: [] },
      { scope: "roles", tiers: [], employmentTypes: { 0: "hourly" }, teamIds: [] },
      { scope: "roles", tiers: [], employmentTypes: [], teamIds: [123] },
      { scope: "roles", tiers: ["staff"], employmentTypes: [], teamIds: Array.from({ length: 500 }, () => T1) },
      { scope: 7, tiers: [], employmentTypes: [], teamIds: [] },
    ];
    for (const input of bad) expect(announcementTargetFromInput(input as never)).toBeNull();
  });
  it("순서를 고정하고 팀 중복을 없앤다 · 전체면 칸을 비운다", () => {
    expect(announcementTargetFromInput({ scope: "roles", tiers: ["staff", "admin"], employmentTypes: ["salaried", "hourly"], teamIds: [T1, T1] })).toEqual({
      scope: "roles",
      tiers: ["admin", "staff"],
      employmentTypes: ["hourly", "salaried"],
      teamIds: [T1],
    });
    expect(announcementTargetFromInput({ scope: "everyone", tiers: ["staff"], employmentTypes: [], teamIds: [T1] })).toEqual({
      scope: "everyone",
      tiers: [],
      employmentTypes: [],
      teamIds: [],
    });
  });
});

describe("MultiSelectMenu 도우미", () => {
  const options = [
    { value: "a", label: "A" },
    { value: "b", label: "B" },
    { value: "c", label: "C" },
  ];
  it("켜기는 옵션 순서로, 끄기는 빼기", () => {
    expect(toggleMultiValue(options, ["c"], "a")).toEqual(["a", "c"]);
    expect(toggleMultiValue(options, ["a", "c"], "a")).toEqual(["c"]);
  });
  it("옵션에 없는 값은 뒤에 그대로 둔다", () => {
    expect(toggleMultiValue(options, ["zzz"], "b")).toEqual(["b", "zzz"]);
  });
  it("단추 글자는 옵션 순서로 잇는다", () => {
    expect(multiSelectSummary(options, ["c", "a"], ", ")).toBe("A, C");
    expect(multiSelectSummary(options, [], ", ")).toBe("");
  });
});

describe("J5 ⑤ 고르기 메뉴 칸 이름", () => {
  it("문장 속 이름과 따로 — en 은 대문자 단수, 세 언어 모두 빈 값 없음", async () => {
    const { getAnnouncementDictionary } = await import("@/lib/announcement-i18n");
    const en = getAnnouncementDictionary("en").white;
    expect([en.oTierAdmin, en.oTierManager, en.oTierStaff, en.oEmpHourly, en.oEmpSalaried]).toEqual(["Admin", "Manager", "Staff", "Part-time", "Full-time"]);
    for (const l of ["ko", "ja", "en"] as const) {
      const w = getAnnouncementDictionary(l).white;
      for (const v of [w.oTierAdmin, w.oTierManager, w.oTierStaff, w.oEmpHourly, w.oEmpSalaried]) expect(v.trim()).not.toBe("");
    }
  });
});

describe("J5 ⑤ 고치기 2 — announcementTargetsEqual(게시 중 수정이 다시 세지 않을지)", () => {
  const T1 = "5a5a5a5a-0000-4000-8000-0000000005a1";
  const T2 = "5a5a5a5a-0000-4000-8000-0000000005a2";
  const base = { scope: "roles" as const, tiers: ["staff", "manager"] as const, employmentTypes: ["hourly"] as const, teamIds: [T1, T2] };
  const t = (patch: Partial<Record<keyof typeof base, unknown>> = {}) => ({ ...base, ...patch }) as unknown as AnnouncementTarget;

  it("순서 · 중복만 다르면 같다", () => {
    expect(announcementTargetsEqual(t(), t({ tiers: ["manager", "staff", "staff"], teamIds: [T2, T1] }))).toBe(true);
  });
  it("범위 · 단계 · 고용 형태 · 팀 중 하나라도 다르면 다르다", () => {
    expect(announcementTargetsEqual(t(), t({ scope: "everyone" }))).toBe(false);
    expect(announcementTargetsEqual(t(), t({ tiers: ["staff"] }))).toBe(false);
    expect(announcementTargetsEqual(t(), t({ employmentTypes: [] }))).toBe(false);
    expect(announcementTargetsEqual(t(), t({ teamIds: [T1] }))).toBe(false);
  });
  it("「전체」끼리는 남은 칸과 상관없이 같다", () => {
    expect(announcementTargetsEqual(t({ scope: "everyone", tiers: [] }), t({ scope: "everyone" }))).toBe(true);
  });
});
