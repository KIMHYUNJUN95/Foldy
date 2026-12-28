import { describe, expect, it } from "vitest";

import { getDictionary } from "@/lib/i18n";
import {
  channelErrorText,
  channelLabel,
  channelNameCopy,
  commonBuildingScope,
  commonLocale,
  conditionParts,
  conditionRowsOf,
  conditionsOfRows,
  enabledEventCount,
  groupSummary,
  serverSubsSync,
  slackSlotForChannel,
  slotName,
  unusedConditionFields,
  usableBundles,
} from "@/lib/integrations/channel-view";
import { validateChannelConditions } from "@/lib/notification-channels/model";
import { NOTIFICATION_CATALOG } from "@/lib/notifications/catalog";
import { isChannelEligibleEvent } from "@/lib/notification-channels/model";
import { notificationSettingsCopy } from "@/lib/notifications/terms";

const LIMITS = { maxNights: 365, maxAmount: 1_000_000_000_000 };
const COPY = {
  sources: { airbnb: "Airbnb", booking: "Booking.com", direct: "직접 예약", other: "기타" },
  minNights: "{n}박 이상",
  maxNights: "{n}박 이하",
  minAmount: "{amount} 이상",
  maxAmount: "{amount} 이하",
};
const sub = (eventKey: string, buildingIds: string[] = [], locale: string | null = null) => ({ eventKey, buildingIds, locale, conditions: {} });

describe("알림 채널 화면 규칙", () => {
  const names = { ops: "운영 알림", daily: "하루 요약", automation: "자동화", automationNames: { cleaning: "청소" }, unnamed: "이름 없는 채널" };

  it("채널 이름은 제공자 채널 이름이 먼저다", () => {
    expect(channelLabel({ displayName: "운영", channelName: "ops-alert", providerRef: "ops_alert" }, names)).toBe("#ops-alert");
    expect(channelLabel({ displayName: "운영", channelName: null, providerRef: "ops_alert" }, names)).toBe("운영");
  });

  it("자리 키는 화면에 나오지 않는다 — 정해 둔 이름으로 옮기고, 없으면 「이름 없는 채널」", () => {
    expect(slotName("ops_alert", names)).toBe("운영 알림");
    expect(slotName("daily_report", names)).toBe("하루 요약");
    expect(slotName("automation.cleaning", names)).toBe("자동화 · 청소");
    expect(slotName("automation.ch_c0123abc", names)).toBeNull();
    // 서버가 이름이 없어 자리 키를 이름 칸에 넣어 보낸 경우에도 키가 그대로 나오지 않는다.
    for (const ref of ["ops_alert", "daily_report", "automation.cleaning", "automation.ch_c0123abc", "automation.CH_C0123ABC"]) {
      const label = channelLabel({ displayName: ref, channelName: null, providerRef: ref }, names);
      expect(label).not.toContain(ref);
      expect(label).not.toMatch(/ops_alert|daily_report|automation\.|ch_/i);
    }
    expect(channelLabel({ displayName: "", channelName: null, providerRef: "automation.ch_c0123abc" }, names)).toBe("이름 없는 채널");
    expect(channelLabel({ channelName: null, providerRef: "ops_alert" }, names)).toBe("운영 알림");
  });

  it("오류 글 — 이미 추가한 채널(예전 exists 포함)은 같은 글, 모르는 코드는 저장 실패 글", () => {
    const errors = { already_added: "이미 추가된 채널", save_failed: "저장 실패", invalid: "잘못된 값" };
    expect(channelErrorText(errors, "already_added")).toBe("이미 추가된 채널");
    expect(channelErrorText(errors, "exists")).toBe("이미 추가된 채널");
    expect(channelErrorText(errors, "invalid")).toBe("잘못된 값");
    expect(channelErrorText(errors, "something_new")).toBe("저장 실패");
  });

  it("추천 묶음 — 알림이 0개인 묶음은 숨기고, 처음 고른 값은 알림이 있는 첫 묶음(없으면 없음)", () => {
    const bundles = [{ key: "a", eventKeys: [] }, { key: "b", eventKeys: ["x"] }, { key: "c", eventKeys: ["y", "z"] }];
    expect(usableBundles(bundles).map((bundle) => bundle.key)).toEqual(["b", "c"]);
    expect(usableBundles([{ key: "a", eventKeys: [] }])[0]).toBeUndefined();
  });

  it("세 언어 모두 — 채널에 걸 수 있는 사건 · 묶음에는 이름이 있고 「이미 추가」 글이 있다", () => {
    for (const locale of ["ko", "ja", "en"] as const) {
      const dictionary = getDictionary(locale);
      const copy = notificationSettingsCopy(dictionary, locale);
      for (const entry of NOTIFICATION_CATALOG.filter((item) => isChannelEligibleEvent(item.key))) {
        const label = (copy.events as Record<string, unknown>)[entry.key] ?? (copy.b4.events as Record<string, unknown>)[entry.key];
        expect(typeof label === "string" && label.length > 0, `${locale}:${entry.key}`).toBe(true);
      }
      expect(dictionary.integrations.channels.errors.already_added.length).toBeGreaterThan(0);
      expect(dictionary.integrations.channels.unnamed.length).toBeGreaterThan(0);
      const built = channelNameCopy(dictionary.integrations);
      expect(channelLabel({ channelName: null, providerRef: "automation.ch_c1" }, built)).toBe(dictionary.integrations.channels.unnamed);
    }
  });

  it("켜진 수는 지금 걸 수 있는 사건만 센다", () => {
    const groups = [{ events: [{ key: "a", buildingScoped: true }] }, { events: [{ key: "b", buildingScoped: false }] }];
    expect(enabledEventCount([{ eventKey: "a" }, { eventKey: "b" }, { eventKey: "gone" }], groups)).toBe(2);
    expect(enabledEventCount([], groups)).toBe(0);
  });

  it("묶음 요약은 목록 순서의 이름을 준다", () => {
    expect(groupSummary([{ key: "a" }, { key: "b" }, { key: "c" }], new Set(["c", "a"]), { a: "가", c: "다" })).toEqual({ count: 2, names: ["가", "다"] });
    expect(groupSummary([{ key: "a" }], new Set(), {})).toEqual({ count: 0, names: [] });
  });

  it("조건 ↔ 편집 줄이 서로 되돌아온다(서버 검사도 통과)", () => {
    const conditions = { channels: ["airbnb" as const], minNights: 3, maxAmount: 50000 };
    const rows = conditionRowsOf(conditions);
    expect(rows.map((row) => row.field)).toEqual(["channels", "minNights", "maxAmount"]);
    const back = conditionsOfRows(rows, LIMITS);
    expect(back).toEqual(conditions);
    expect(validateChannelConditions(back)).toEqual(conditions);
    expect(conditionsOfRows([], LIMITS)).toEqual({});
  });

  it("틀린 줄이 있으면 저장 값을 만들지 않는다", () => {
    expect(conditionsOfRows([{ field: "channels", channels: [], value: "" }], LIMITS)).toBeNull();
    expect(conditionsOfRows([{ field: "minNights", channels: [], value: "" }], LIMITS)).toBeNull();
    expect(conditionsOfRows([{ field: "minNights", channels: [], value: "0" }], LIMITS)).toBeNull();
    expect(conditionsOfRows([{ field: "minNights", channels: [], value: "366" }], LIMITS)).toBeNull();
    expect(conditionsOfRows([{ field: "minAmount", channels: [], value: "1.5" }], LIMITS)).toBeNull();
    expect(conditionsOfRows([{ field: "minAmount", channels: [], value: "0" }], LIMITS)).toEqual({ minAmount: 0 });
    expect(
      conditionsOfRows(
        [
          { field: "minNights", channels: [], value: "5" },
          { field: "maxNights", channels: [], value: "3" },
        ],
        LIMITS,
      ),
    ).toBeNull();
    expect(
      conditionsOfRows(
        [
          { field: "minNights", channels: [], value: "2" },
          { field: "minNights", channels: [], value: "3" },
        ],
        LIMITS,
      ),
    ).toBeNull();
  });

  it("한 항목은 한 줄만 — 남은 항목을 알려 준다", () => {
    expect(unusedConditionFields(conditionRowsOf({ minNights: 2 }))).toEqual(["channels", "maxNights", "minAmount", "maxAmount"]);
  });

  it("조건 낱말은 조건 수만큼", () => {
    const money = (amount: number) => `￥${amount.toLocaleString("en-US")}`;
    expect(conditionParts({ channels: ["airbnb", "direct"], minNights: 3, minAmount: 30000 }, COPY, money)).toEqual(["Airbnb, 직접 예약", "3박 이상", "￥30,000 이상"]);
    expect(conditionParts({}, COPY, money)).toEqual([]);
  });

  it("건물 범위 · 언어는 구독이 같을 때만 한 값", () => {
    const scoped = new Set(["a", "b"]);
    expect(commonBuildingScope([sub("a", ["1", "2"]), sub("b", ["2", "1"]), sub("x", ["9"])], scoped)).toEqual({ mixed: false, ids: ["1", "2"] });
    expect(commonBuildingScope([sub("a", ["1"]), sub("b", [])], scoped)).toEqual({ mixed: true, ids: [] });
    expect(commonBuildingScope([sub("x", ["9"])], scoped)).toEqual({ mixed: false, ids: [] });
    expect(commonLocale([sub("a", [], "ja"), sub("b", [], "ja")])).toEqual({ mixed: false, locale: "ja" });
    expect(commonLocale([sub("a", [], "ja"), sub("b", [], null)])).toEqual({ mixed: true, locale: null });
    expect(commonLocale([])).toEqual({ mixed: false, locale: null });
  });

  it("Slack 채널 자리 이름은 자리 규칙 안에 든다", () => {
    expect(slackSlotForChannel("C0ABC123")).toBe("automation.ch_c0abc123");
    expect(slackSlotForChannel("bad id")).toBeNull();
    expect(/^automation\.[a-z0-9_]{1,40}$/.test(slackSlotForChannel("A".repeat(32)) ?? "")).toBe(true);
  });
});

describe("채널 상세 — 서버가 보낸 새 구독 값 맞추기(옛 값으로 남던 문제)", () => {
  const sub = (eventKey: string, buildingIds: string[] = []) => ({ eventKey, buildingIds, scopeLost: false, locale: null, conditions: {} });

  it("저장 중이 아니고 서버 값이 바뀌었으면 화면 값을 서버 값으로 바꾼다", () => {
    // 처음 그린 값은 0개(SW 가 내준 옛 저장본) → router.refresh 로 다시 읽은 값은 「청소 끝」 1개.
    const seen: ReturnType<typeof sub>[] = [];
    expect(serverSubsSync(seen, [sub("cleaning.completed")], 0)).toBe("apply");
  });

  it("내용이 같으면(배열만 새로 만든 것) 아무것도 하지 않는다 — 고치던 화면 값을 덮지 않는다", () => {
    expect(serverSubsSync([sub("a", ["b1"])], [sub("a", ["b1"])], 0)).toBe("same");
    expect(serverSubsSync([], [], 0)).toBe("same");
  });

  it("저장 중(줄에 남은 저장이 있음)이면 새 값을 버린다 — 마지막 저장 뒤 다시 읽은 값이 곧 온다", () => {
    expect(serverSubsSync([], [sub("a")], 1)).toBe("skip");
    expect(serverSubsSync([sub("a")], [], 2)).toBe("skip");
  });

  it("구독 순서만 다르면 같은 값으로 본다", () => {
    expect(serverSubsSync([sub("a"), sub("b")], [sub("b"), sub("a")], 0)).toBe("same");
  });

  it("건물 범위 · 조건이 바뀌어도 새 값으로 본다", () => {
    expect(serverSubsSync([sub("a", ["b1"])], [sub("a", ["b2"])], 0)).toBe("apply");
    expect(serverSubsSync([sub("a")], [{ ...sub("a"), conditions: { minNights: 2 } }], 0)).toBe("apply");
  });
});
