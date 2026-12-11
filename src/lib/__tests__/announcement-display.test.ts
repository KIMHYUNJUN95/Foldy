import { describe, expect, it } from "vitest";
import {
  announcementPickerRecipientCounts,
  announcementPickerTargets,
  announcementRecipientCount,
  announcementTargetFromPicker,
  announcementTargetKey,
} from "@/lib/announcement-target";
import {
  annDate,
  annDateTime,
  annDayKey,
  annDayLabel,
  tokyoDateKey,
  tokyoTimeHm,
  countsTowardRead,
  announcementPanelHref,
  pickInitialAnnouncementOrg,
  readAnnouncementPanelId,
} from "@/lib/announcement-display";

// 공지 날짜 표기 하나로(2026-11-20, 공지 unslop A2) — PC · 모바일 · 팝업이 모두 이 함수를 쓴다.
describe("annDate — 도쿄 날짜 「2026.11.18」", () => {
  it("UTC 오후는 도쿄 다음 날로 넘어간다", () => {
    // 2026-11-17 15:30 UTC = 2026-11-18 00:30 JST
    expect(annDate("2026-11-17T15:30:00Z")).toBe("2026.11.18");
  });
  it("UTC 자정 전 도쿄 아침", () => {
    expect(annDate("2026-11-18T08:59:00Z")).toBe("2026.11.18");
  });
  it("비었거나 잘못된 값은 빈 문자열", () => {
    expect(annDate(null)).toBe("");
    expect(annDate("not-a-date")).toBe("");
  });
});

describe("annDateTime — 「2026.11.18 09:05」", () => {
  it("도쿄 시각 24시간", () => {
    expect(annDateTime("2026-11-18T00:05:00Z")).toBe("2026.11.18 09:05");
  });
  it("도쿄 자정은 00 시", () => {
    expect(annDateTime("2026-11-17T15:00:00Z")).toBe("2026.11.18 00:00");
  });
  it("빈 값은 빈 문자열", () => {
    expect(annDateTime(null)).toBe("");
  });
});

describe("annDayLabel — 묶음 머리 「2026.11.14 (토)」", () => {
  it("요일은 언어별", () => {
    // 2026-11-14 은 토요일
    expect(annDayLabel("2026-11-14T03:00:00Z", "ko")).toBe("2026.11.14 (토)");
    expect(annDayLabel("2026-11-14T03:00:00Z", "ja")).toBe("2026.11.14 (土)");
    expect(annDayLabel("2026-11-14T03:00:00Z", "en")).toBe("2026.11.14 (Sat)");
  });
  it("요일도 도쿄 기준 — UTC 금요일 밤은 도쿄 토요일", () => {
    expect(annDayLabel("2026-11-13T16:00:00Z", "ko")).toBe("2026.11.14 (토)");
  });
});

// 쓴 사람은 「안 읽음」 목록과 읽음 분모에서 빠진다(공지 unslop B3).
describe("countsTowardRead — 읽음 판정 대상", () => {
  it("쓴 사람은 대상이 아니다", () => {
    expect(countsTowardRead("u-author", "u-author")).toBe(false);
  });
  it("다른 사람은 대상", () => {
    expect(countsTowardRead("u-staff", "u-author")).toBe(true);
  });
  it("쓴 사람을 모르면(삭제된 계정) 모두 대상", () => {
    expect(countsTowardRead("u-staff", null)).toBe(true);
  });
});

// 새 공지의 처음 조직 = 지금 보고 있는 조직(공지 unslop B1).
describe("pickInitialAnnouncementOrg", () => {
  const orgs = [{ id: "o-1" }, { id: "o-2" }];
  it("지금 보고 있는 조직", () => {
    expect(pickInitialAnnouncementOrg(orgs, "o-2")).toBe("o-2");
  });
  it("지금 조직이 없으면(플랫폼 관리자) 비워 두고 고르게 한다", () => {
    expect(pickInitialAnnouncementOrg(orgs, null)).toBe("");
  });
  it("지금 조직을 관리할 수 없으면 비워 둔다", () => {
    expect(pickInitialAnnouncementOrg(orgs, "o-9")).toBe("");
  });
  it("조직이 하나뿐이면 그 조직(고르는 칸이 안 보인다)", () => {
    expect(pickInitialAnnouncementOrg([{ id: "o-1" }], null)).toBe("o-1");
  });
});

// 예전 상세 주소 → 콘솔 패널(공지 unslop B2).
describe("announcementPanelHref · readAnnouncementPanelId", () => {
  const id = "3f2b8c1e-4d5a-4b6c-9e7f-0a1b2c3d4e5f";
  it("예전 상세 주소는 콘솔 ?id= 로 넘긴다", () => {
    expect(announcementPanelHref(id)).toBe(`/admin/announcements?id=${id}`);
  });
  it("공지 번호 꼴이 아니면 목록으로만", () => {
    expect(announcementPanelHref("../../etc")).toBe("/admin/announcements");
  });
  it("?id= 는 공지 번호 꼴일 때만 연다", () => {
    expect(readAnnouncementPanelId(id)).toBe(id);
    expect(readAnnouncementPanelId([id, "x"])).toBe(id);
    expect(readAnnouncementPanelId("abc")).toBeNull();
    expect(readAnnouncementPanelId(undefined)).toBeNull();
  });
});

// 2차(2026-11-20) — 도쿄 날짜 함수 한 곳으로(A4) · 받는 사람 수 = 패널 분모(A1).
describe("annDayKey — 목록 날짜 묶음 열쇠(도쿄 YYYY-MM-DD)", () => {
  it("도쿄 00:30 은 새 날짜 묶음", () => {
    // 2026-11-17 15:30 UTC = 2026-11-18 00:30 JST
    expect(annDayKey("2026-11-17T15:30:00Z")).toBe("2026-11-18");
  });
  it("UTC 14:59 는 도쿄 그날 23:59 — 아직 앞 날짜", () => {
    expect(annDayKey("2026-11-17T14:59:00Z")).toBe("2026-11-17");
  });
  it("값이 없거나 깨지면 빈 문자열", () => {
    expect(annDayKey(null)).toBe("");
    expect(annDayKey("not-a-date")).toBe("");
  });
});

describe("tokyoDateKey · tokyoTimeHm — 입력 칸 값", () => {
  it("UTC 14:59 → 도쿄 23:59 같은 날", () => {
    expect(tokyoDateKey("2026-11-17T14:59:00Z")).toBe("2026-11-17");
    expect(tokyoTimeHm("2026-11-17T14:59:00Z")).toBe("23:59");
  });
  it("UTC 15:00 → 도쿄 다음 날 00:00(24 로 나오지 않는다)", () => {
    expect(tokyoDateKey("2026-11-17T15:00:00Z")).toBe("2026-11-18");
    expect(tokyoTimeHm("2026-11-17T15:00:00Z")).toBe("00:00");
  });
  it("값이 없으면 빈 문자열", () => {
    expect(tokyoDateKey(null)).toBe("");
    expect(tokyoTimeHm(null)).toBe("");
  });
});

describe("announcementRecipientCount — 받는 사람 수(쓴 사람 뺌, 패널 분모와 같다 · 0-J J4 단계 · 고용 형태 · 팀)", () => {
  const members = [
    { userId: "a", tier: "admin", employmentType: "salaried", teamId: null },
    { userId: "m1", tier: "manager", employmentType: "salaried", teamId: "t1" },
    { userId: "m2", tier: "manager", employmentType: "salaried", teamId: "t1" },
    { userId: "p1", tier: "staff", employmentType: "hourly", teamId: "t1" },
    { userId: "p2", tier: "staff", employmentType: "hourly", teamId: "t2" },
    { userId: "s1", tier: "staff", employmentType: "salaried", teamId: "t2" },
  ] as const;
  const everyone = announcementTargetFromPicker("everyone", []);
  it("전체 공지 — 쓴 사람이 이 조직 활성 구성원이면 1 뺀다", () => {
    expect(announcementRecipientCount(everyone, members, "m1")).toBe(5);
  });
  it("전체 공지 — 쓴 사람이 구성원이 아니면(플랫폼 관리자) 그대로", () => {
    expect(announcementRecipientCount(everyone, members, null)).toBe(6);
    expect(announcementRecipientCount(everyone, members, "not-a-member")).toBe(6);
  });
  it("고른 사람 공지 — 쓴 사람이 대상에 있으면 1 뺀다(매니저 + 아르바이트 = 매니저 · 스태프 단계, 고용 형태 제한 없음)", () => {
    expect(announcementRecipientCount(announcementTargetFromPicker("roles", ["field_manager", "part_time_staff"]), members, "m1")).toBe(4);
  });
  it("고른 사람 공지 — 쓴 사람이 대상 밖이면 그대로 · 아르바이트 = 스태프 단계이면서 시급", () => {
    expect(announcementRecipientCount(announcementTargetFromPicker("roles", ["part_time_staff"]), members, "m1")).toBe(2);
  });
  it("팀 칸은 단계 · 고용 형태와 AND", () => {
    const target = { scope: "roles" as const, tiers: ["staff" as const], employmentTypes: [], teamIds: ["t2"] };
    expect(announcementRecipientCount(target, members, null)).toBe(2);
  });
  it("멤버가 없으면 0", () => {
    expect(announcementRecipientCount(announcementTargetFromPicker("roles", ["staff"]), [], "a")).toBe(0);
  });
});

describe("announcementPickerRecipientCounts — 작성 창 숫자 표(서버에서 셈, 숫자만 · 리뷰 M2)", () => {
  const members = [
    { userId: "a", tier: "admin", employmentType: "salaried", teamId: null },
    { userId: "m1", tier: "manager", employmentType: "salaried", teamId: "t1" },
    { userId: "p1", tier: "staff", employmentType: "hourly", teamId: "t1" },
    { userId: "s1", tier: "staff", employmentType: "salaried", teamId: "t2" },
  ] as const;
  it("작성 창에서 고를 수 있는 모든 칩 조합의 대상이 표에 있다(「전체」 · 칩 없음 포함)", () => {
    const counts = announcementPickerRecipientCounts(members, "a");
    expect(counts[announcementTargetKey(announcementTargetFromPicker("everyone", []))]).toBe(3);
    expect(counts[announcementTargetKey(announcementTargetFromPicker("roles", []))]).toBe(0);
    for (let mask = 1; mask < 128; mask += 1) {
      const roles = (["owner", "senior_managing_director", "office_admin", "cs_staff", "field_manager", "staff", "part_time_staff"] as const)
        .filter((_, i) => (mask & (1 << i)) !== 0);
      const target = announcementTargetFromPicker("roles", roles);
      expect(counts[announcementTargetKey(target)], roles.join()).toBe(announcementRecipientCount(target, members, "a"));
    }
  });
  it("쓴 사람마다 다른 표 — 쓴 사람이 대상이면 1 빠진다", () => {
    const hourly = announcementTargetKey(announcementTargetFromPicker("roles", ["part_time_staff"]));
    expect(announcementPickerRecipientCounts(members, "p1")[hourly]).toBe(0);
    expect(announcementPickerRecipientCounts(members, "a")[hourly]).toBe(1);
  });
  it("표에는 숫자만 — 같은 대상은 한 번(역할 127조합이 몇 개 대상으로 겹친다)", () => {
    const counts = announcementPickerRecipientCounts(members, null);
    expect(Object.values(counts).every((value) => typeof value === "number")).toBe(true);
    expect(Object.keys(counts).length).toBe(announcementPickerTargets().length);
    expect(Object.keys(counts).length).toBeLessThan(30);
  });
});
