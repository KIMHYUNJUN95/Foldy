// 알림 B1 화면(문서 24b §4 · 화면 결정 ①~⑦) — 탭 제목 · 「울림」 고르기 · 미리보기 잠금 화면 상태 · 기기 줄 상태 · 잠깐 끄기.
import { describe, expect, it } from "vitest";

import {
  alertLevelOptions,
  baseTabTitle,
  companyPreviewUi,
  composeTabTitle,
  deviceCounts,
  deviceLastSeenLabel,
  deviceRowState,
  effectivePreview,
  hasBlockedRaise,
  isMuted,
  muteEndsOnAnotherDay,
  muteTimeLabel,
  styleRollback,
  osLevelPatch,
  personalPreviewUi,
  sortDevices,
  statusCardState,
  userAgentSummary,
} from "@/lib/notifications/b1-screen";

describe("탭 제목 (결정 ③)", () => {
  it("숫자를 앞에 붙이고 급하면 (!) 를 더 붙인다", () => {
    expect(composeTabTitle("Foldy", { badge: 3, urgent: false, enabled: true })).toBe("(3) Foldy");
    expect(composeTabTitle("Foldy", { badge: 3, urgent: true, enabled: true })).toBe("(!) (3) Foldy");
  });

  it("이미 붙은 앞머리는 걷어 내고 다시 붙인다(겹치지 않음)", () => {
    expect(composeTabTitle("(!) (3) Foldy", { badge: 5, urgent: false, enabled: true })).toBe("(5) Foldy");
    expect(composeTabTitle("(99+) 알림 설정 · Foldy", { badge: 1, urgent: false, enabled: true })).toBe("(1) 알림 설정 · Foldy");
    expect(baseTabTitle("(!) (12) Foldy")).toBe("Foldy");
    expect(baseTabTitle("(주) Foldy")).toBe("(주) Foldy");
  });

  it("0 · 숫자 끔 · 탭 숫자 끔이면 아무것도 안 붙는다 — 급함도 같이 사라진다", () => {
    expect(composeTabTitle("(2) Foldy", { badge: 0, urgent: true, enabled: true })).toBe("Foldy");
    expect(composeTabTitle("Foldy", { badge: 4, urgent: true, enabled: false })).toBe("Foldy");
    expect(composeTabTitle("Foldy", { badge: null, urgent: false, enabled: true })).toBe("Foldy");
    expect(composeTabTitle("Foldy", { badge: Number.NaN, urgent: false, enabled: true })).toBe("Foldy");
  });

  it("99 넘으면 99+", () => {
    expect(composeTabTitle("Foldy", { badge: 140, urgent: false, enabled: true })).toBe("(99+) Foldy");
  });
});

describe("회사 「울림」 고르기 (결정 ⑥)", () => {
  it("추천 「바로」면 급함은 막히고 바로 · 보통 · 조용히만 열린다", () => {
    const options = alertLevelOptions("immediate", ["normal", "quiet"]);
    expect(options.map((o) => [o.value, o.disabled, o.recommended])).toEqual([
      ["urgent", true, false],
      ["immediate", false, true],
      ["normal", false, false],
      ["quiet", false, false],
    ]);
    expect(hasBlockedRaise("immediate")).toBe(true);
  });

  it("추천 「급함」이면 네 칸 모두 열린다(올릴 칸이 없음)", () => {
    const options = alertLevelOptions("urgent", ["immediate", "normal", "quiet"]);
    expect(options.every((o) => !o.disabled)).toBe(true);
    expect(hasBlockedRaise("urgent")).toBe(false);
  });

  it("서버 목록에 없는 낮은 칸은 막는다 · 서버 목록이 높은 칸을 줘도 열지 않는다", () => {
    expect(alertLevelOptions("normal", ["quiet"]).filter((o) => !o.disabled).map((o) => o.value)).toEqual(["normal", "quiet"]);
    expect(alertLevelOptions("normal", []).filter((o) => !o.disabled).map((o) => o.value)).toEqual(["normal"]);
    expect(alertLevelOptions("normal", ["immediate", "quiet"]).find((o) => o.value === "immediate")?.disabled).toBe(true);
  });

  it("보낼 값 — 추천으로 돌아가면 null, 그대로면 undefined", () => {
    expect(osLevelPatch("immediate", "immediate", "quiet")).toBe("quiet");
    expect(osLevelPatch("quiet", "immediate", "immediate")).toBeNull();
    expect(osLevelPatch("normal", "immediate", "normal")).toBeUndefined();
  });
});

describe("잠금 화면 미리보기 잠금 (결정 ⑦)", () => {
  it("회사 칸 — 잠기면 어드민만 값을 바꾸고, 잠그기 스위치는 어드민만", () => {
    expect(companyPreviewUi({ locked: false, isAdmin: false })).toEqual({ canEditLevel: true, canToggleLock: false });
    expect(companyPreviewUi({ locked: true, isAdmin: false })).toEqual({ canEditLevel: false, canToggleLock: false });
    expect(companyPreviewUi({ locked: true, isAdmin: true })).toEqual({ canEditLevel: true, canToggleLock: true });
  });

  it("개인 칸 — 회사가 잠갔으면 못 바꾸고 「회사 설정」이 골라져 보인다", () => {
    expect(personalPreviewUi({ companyLevel: "title_only", companyLocked: true, myLevel: "full", effective: "title_only" })).toEqual({
      editable: false,
      selected: "company",
      overriddenByCompany: false,
    });
  });

  it("개인 칸 — 안 잠갔으면 내 값, 없으면 회사 설정, 더 보이게 골랐으면 회사 값이 쓰인다고 알린다", () => {
    expect(personalPreviewUi({ companyLevel: "safe", companyLocked: false, myLevel: null, effective: "safe" }).selected).toBe("company");
    expect(personalPreviewUi({ companyLevel: "safe", companyLocked: false, myLevel: "title_only", effective: "title_only" })).toEqual({
      editable: true,
      selected: "title_only",
      overriddenByCompany: false,
    });
    expect(personalPreviewUi({ companyLevel: "title_only", companyLocked: false, myLevel: "full", effective: "title_only" }).overriddenByCompany).toBe(true);
  });
});

describe("내 기기 줄 상태", () => {
  const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
  const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

  it("브라우저 · OS 요약", () => {
    expect(userAgentSummary(mac)).toBe("Chrome · Mac");
    expect(userAgentSummary(iphone)).toBe("Safari · iPhone");
    expect(userAgentSummary("Mozilla/5.0 (Windows NT 10.0) Edg/131.0")).toBe("Edge · Windows");
    expect(userAgentSummary(null)).toBeNull();
    expect(userAgentSummary("curl/8")).toBeNull();
  });

  it("이름이 있으면 이름 + 아래 줄 요약, 없으면 요약이 이름", () => {
    const named = deviceRowState({ id: "a", label: "  사무실 맥  ", userAgent: mac, enabled: true, levelFilter: "all", lastSeenAt: null, isThisDevice: false });
    expect([named.name, named.detail]).toEqual(["사무실 맥", "Chrome · Mac"]);
    const unnamed = deviceRowState({ id: "b", label: "", userAgent: iphone, enabled: true, levelFilter: "all", lastSeenAt: null, isThisDevice: false });
    expect([unnamed.name, unnamed.detail]).toEqual(["Safari · iPhone", null]);
    expect(deviceRowState({ id: "c", label: null, userAgent: null, enabled: true, levelFilter: "all", lastSeenAt: null, isThisDevice: false }).name).toBeNull();
  });

  it("꺼진 기기는 거르기를 못 고르고, 이 기기는 여기서 빼지 않는다", () => {
    const off = deviceRowState({ id: "a", label: null, userAgent: mac, enabled: false, levelFilter: "urgent_only", lastSeenAt: null, isThisDevice: true });
    expect(off.filterDisabled).toBe(true);
    expect(off.canRemove).toBe(false);
    const other = deviceRowState({ id: "b", label: null, userAgent: mac, enabled: true, levelFilter: "all", lastSeenAt: null, isThisDevice: false });
    expect([other.filterDisabled, other.canRemove]).toEqual([false, true]);
  });

  it("이 기기 먼저 · 나머지는 최근 순 · 켜진 수", () => {
    const list = [
      { id: "old", isThisDevice: false, lastSeenAt: "2026-12-01T00:00:00Z", enabled: false },
      { id: "me", isThisDevice: true, lastSeenAt: "2026-11-01T00:00:00Z", enabled: true },
      { id: "new", isThisDevice: false, lastSeenAt: "2026-12-14T00:00:00Z", enabled: true },
      { id: "never", isThisDevice: false, lastSeenAt: null, enabled: true },
    ];
    expect(sortDevices(list).map((d) => d.id)).toEqual(["me", "new", "old", "never"]);
    expect(deviceCounts(list)).toEqual({ total: 4, on: 3 });
  });
});

describe("잠깐 끄기", () => {
  const now = Date.parse("2026-12-15T05:00:00Z");
  it("끝 시각이 지나면 꺼짐 아님", () => {
    expect(isMuted("2026-12-15T05:20:00Z", now)).toBe(true);
    expect(isMuted("2026-12-15T04:59:00Z", now)).toBe(false);
    expect(isMuted(null, now)).toBe(false);
    expect(isMuted("not a date", now)).toBe(false);
  });

  it("다른 날에 끝나면 날을 붙인다(시간대 기준)", () => {
    expect(muteEndsOnAnotherDay("2026-12-15T09:00:00Z", now, "Asia/Tokyo")).toBe(false);
    expect(muteEndsOnAnotherDay("2026-12-15T23:00:00Z", now, "Asia/Tokyo")).toBe(true);
  });
  it("상태 카드: 이 기기가 켜져 있을 때만 「잠깐 꺼짐」 으로 바뀐다", () => {
    expect(statusCardState("on", true)).toBe("snoozed");
    expect(statusCardState("on", false)).toBe("on");
    // 이 기기가 꺼져 있으면(꺼짐 · 잠시 꺼 둠 · 막힘) 켜기가 먼저 — 잠깐 끄기보다 기기 상태를 보여 준다
    expect(statusCardState("off", true)).toBe("off");
    expect(statusCardState("paused", true)).toBe("paused");
    expect(statusCardState("denied", true)).toBe("denied");
  });
});

describe("미리보기 실제 값 · 잠깐 끄기 시각 글", () => {
  it("잠기면 회사 값, 아니면 더 숨기는 쪽, 개인 값 없으면 회사 값", () => {
    expect(effectivePreview({ companyLevel: "full", companyLocked: true, myLevel: "title_only" })).toBe("full");
    expect(effectivePreview({ companyLevel: "safe", companyLocked: false, myLevel: "full" })).toBe("safe");
    expect(effectivePreview({ companyLevel: "safe", companyLocked: false, myLevel: "title_only" })).toBe("title_only");
    expect(effectivePreview({ companyLevel: "title_only", companyLocked: false, myLevel: null })).toBe("title_only");
  });

  it("같은 날이면 시각만, 다른 날이면 날짜를 붙인다", () => {
    const now = Date.parse("2026-12-15T03:00:00Z"); // 도쿄 12:00
    expect(muteTimeLabel("2026-12-15T05:20:00Z", now, "en-GB", "Asia/Tokyo")).toBe("14:20");
    const tomorrow = muteTimeLabel("2026-12-15T23:00:00Z", now, "en-GB", "Asia/Tokyo");
    expect(tomorrow).toMatch(/16/);
    expect(tomorrow).toMatch(/08:00$/);
  });
});

describe("회사 시간대로 그리기(기기 시간대와 달라도)", () => {
  // 기기가 뉴욕이어도 회사 설정이 도쿄면 도쿄 시각 — 같은 순간을 두 시간대로 그려 본다.
  const now = Date.parse("2026-12-15T03:00:00Z"); // 도쿄 12:00 · 뉴욕 12/14 22:00
  it("잠깐 끄기 끝 시각은 회사 시간대를 따른다", () => {
    expect(muteTimeLabel("2026-12-15T05:20:00Z", now, "en-GB", "Asia/Tokyo")).toBe("14:20");
    expect(muteTimeLabel("2026-12-15T05:20:00Z", now, "en-GB", "America/New_York")).toBe("Tue 15/12 00:20");
  });
  it("날이 바뀌는지도 회사 시간대로 판단한다", () => {
    // 도쿄 기준 같은 날(12/15 12:00 → 23:30) · 뉴욕 기준 다른 날(12/14 22:00 → 12/15 09:30)
    expect(muteTimeLabel("2026-12-15T14:30:00Z", now, "en-GB", "Asia/Tokyo")).toBe("23:30");
    expect(muteTimeLabel("2026-12-15T14:30:00Z", now, "en-GB", "America/New_York")).toBe("Tue 15/12 09:30");
  });
  it("기기 마지막 사용 날짜도 회사 시간대", () => {
    const iso = "2026-12-14T20:00:00Z"; // 도쿄 12/15 05:00 · 뉴욕 12/14 15:00
    expect(deviceLastSeenLabel(iso, "en-US", "Asia/Tokyo")).toBe("12/15");
    expect(deviceLastSeenLabel(iso, "en-US", "America/New_York")).toBe("12/14");
    expect(deviceLastSeenLabel("not-a-date", "en-US", "Asia/Tokyo")).toBeNull();
  });
});

describe("저장 실패 때 보낸 칸만 되돌리기", () => {
  const before = {
    badgeCount: "unread",
    previewLevel: "full",
    effectivePreviewLevel: "full",
    soundUrgent: "foldy",
    soundNormal: "system",
    vibrate: true,
    desktopSound: "urgent",
    tabBadge: true,
    mutedUntil: null,
    timeZone: "Asia/Tokyo",
  };
  it("보낸 칸만 돌려준다", () => {
    expect(styleRollback(before, { vibrate: false })).toEqual({ vibrate: true });
    expect(styleRollback(before, { soundUrgent: "none", tabBadge: false })).toEqual({ soundUrgent: "foldy", tabBadge: true });
  });
  it("미리보기를 보냈으면 실제 값도 함께", () => {
    expect(styleRollback(before, { previewLevel: "safe" })).toEqual({ previewLevel: "full", effectivePreviewLevel: "full" });
  });
  it("값이 undefined 인 칸은 건드리지 않는다", () => {
    expect(styleRollback(before, { vibrate: undefined, badgeCount: "off" })).toEqual({ badgeCount: "unread" });
  });
});
