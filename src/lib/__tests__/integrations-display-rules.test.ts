import { describe, expect, it } from "vitest";

import {
  automationReceiverName,
  automationReceiverNameByKey,
  channelDisplayName,
  channelDisplayTone,
  displayChannelRows,
  previewHeadText,
  slotDisplayName,
} from "@/components/integrations/display-rules";
import { getDictionary, type Locale } from "@/lib/i18n";
import { channelNameCopy } from "@/lib/integrations/channel-view";

// 설정 › 외부 서비스 연동 「알림 채널」 — 화면 낱말 규칙(0-I ①-b). 문서 56 §3 · §10.

const LOCALES: Locale[] = ["ko", "ja", "en"];
const names = channelNameCopy(getDictionary("ko").integrations);

describe("channelDisplayTone — 채널을 안 고른 자리는 「채널 선택 필요」", () => {
  it("보내지 못함 · 보내지 않음 + 채널 없음 → 채널 선택 필요", () => {
    expect(channelDisplayTone("failing", false)).toBe("needs_channel");
    expect(channelDisplayTone("not_sending", false)).toBe("needs_channel");
  });

  it("채널을 골랐으면 원래 낱말 그대로", () => {
    expect(channelDisplayTone("failing", true)).toBe("failing");
    expect(channelDisplayTone("not_sending", true)).toBe("not_sending");
    expect(channelDisplayTone("connected", true)).toBe("connected");
  });

  it("연결이 끊겼거나 상태를 못 읽은 줄은 그 낱말이 먼저다(채널을 골라도 풀리지 않는다)", () => {
    expect(channelDisplayTone("reconnect", false)).toBe("reconnect");
    expect(channelDisplayTone("off", false)).toBe("off");
    expect(channelDisplayTone("load_failed", false)).toBe("load_failed");
  });

  it("세 언어 모두 낱말이 있다", () => {
    for (const locale of LOCALES) expect(getDictionary(locale).integrations.tone.needs_channel).toBeTruthy();
  });
});

describe("channelDisplayName — 이름 없는 자동화 자리는 「자동화 알림」", () => {
  it("모르는 자동화 자리 → 「자동화 알림」(「이름 없는 채널」 · 안쪽 키를 내지 않는다)", () => {
    const label = channelDisplayName({ channelName: null, displayName: null, providerRef: "automation.some_new_key" }, names);
    expect(label).toBe(names.automation);
    expect(label).not.toBe(names.unnamed);
    expect(label).not.toContain("some_new_key");
  });

  it("Slack 채널 이름 · 회사가 붙인 이름 · 아는 자리 이름은 그대로", () => {
    expect(channelDisplayName({ channelName: "ops", displayName: null, providerRef: "automation.some_new_key" }, names)).toBe("#ops");
    expect(channelDisplayName({ channelName: null, displayName: "프런트 팀", providerRef: "automation.some_new_key" }, names)).toBe("프런트 팀");
    const known = Object.keys(names.automationNames)[0];
    expect(channelDisplayName({ channelName: null, displayName: null, providerRef: `automation.${known}` }, names)).toContain(names.automationNames[known]);
  });

  it("자동화가 아닌 이름 없는 자리는 「이름 없는 채널」 그대로", () => {
    expect(slotDisplayName(names.unnamed, "custom.abc", names)).toBe(names.unnamed);
  });
});

describe("displayChannelRows — 목록 줄", () => {
  it("이름과 상태 낱말을 한 번에 고친다", () => {
    const rows = [
      { count: 0, id: "a", lastSent: null, name: names.unnamed, tone: "failing" as const },
      { count: 2, id: "b", lastSent: null, name: "#ops", tone: "connected" as const },
    ];
    const out = displayChannelRows(rows, { a: "automation.x", b: "ops" }, { a: null, b: "C1" }, names);
    expect(out[0]).toMatchObject({ count: 0, id: "a", name: names.automation, tone: "needs_channel" });
    expect(out[1]).toMatchObject({ id: "b", name: "#ops", tone: "connected" });
  });
});

describe("automationReceiverName — 운영 자동화 받는 채널 이름", () => {
  const copy = (locale: Locale) => {
    const s = getDictionary(locale).automation.settings;
    return { names: s.receiverNames, other: s.receiverOther };
  };

  it("Slack 채널 이름을 알면 #이름", () => {
    expect(automationReceiverName({ channelName: "cleaning-team", key: "CLEANING" }, copy("ko"))).toBe("#cleaning-team");
    expect(automationReceiverName({ channelName: "#cleaning-team", key: "CLEANING" }, copy("ko"))).toBe("#cleaning-team");
  });

  it("모르면 자리 이름 — 저장 키를 화면에 내지 않는다(세 언어)", () => {
    for (const locale of LOCALES) {
      for (const key of ["CLEANING", "DAILY_REPORT", "CANCEL", "SAME_DAY", "FAILURE"]) {
        const label = automationReceiverName({ key }, copy(locale));
        expect(label).toBeTruthy();
        expect(label).not.toContain(key);
        expect(label).not.toBe(copy(locale).other);
      }
    }
    expect(automationReceiverName({ channelName: " ", key: "daily_report" }, copy("ko"))).toBe(copy("ko").names.daily_report);
  });

  it("모르는 자리 → 「자동화 채널」(키를 내지 않는다)", () => {
    expect(automationReceiverName({ key: "X_UNKNOWN" }, copy("ko"))).toBe(copy("ko").other);
    expect(automationReceiverName({ key: "constructor" }, copy("ko"))).toBe(copy("ko").other);
  });

  it("키만 아는 곳(이력)은 채널 목록에서 찾고, 지워진 자리는 자리 이름", () => {
    const channels = [{ channelName: "report", key: "DAILY_REPORT" }, { key: "CLEANING" }];
    expect(automationReceiverNameByKey("DAILY_REPORT", channels, copy("en"))).toBe("#report");
    expect(automationReceiverNameByKey("CLEANING", channels, copy("en"))).toBe(copy("en").names.cleaning);
    expect(automationReceiverNameByKey("CANCEL", channels, copy("en"))).toBe(copy("en").names.cancel);
  });
});

describe("previewHeadText", () => {
  it("채널 이름과 발송 언어를 넣는다(세 언어 문구 모두 두 자리가 있다)", () => {
    for (const locale of LOCALES) {
      const template = getDictionary(locale).integrations.channels.previewHead;
      const text = previewHeadText(template, "#ops", "日本語");
      expect(text).toContain("#ops");
      expect(text).toContain("日本語");
      expect(text).not.toMatch(/[{}]/);
    }
  });
});
