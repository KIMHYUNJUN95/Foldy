import { describe, expect, it } from "vitest";

import { getDictionary } from "@/lib/i18n";
import { webhookAgoText } from "@/lib/integrations/status-rules";

/** 설정 「연결」 Beds24 「실시간 받기」(2026-12-07) — 문구 세 언어 · 자리 표시 · 「n분 전」 규칙. 문서 56 「실시간 받기」. */

const KEYS = [
  "whTitle", "whOff", "whOn", "whLead", "whMake", "whMaking", "whReadOnly", "whWarn", "whWhere",
  "whFieldUrl", "whFieldHeader", "whHeaderNote", "whCopy", "whCopied", "whCopyAria", "whCopyFailed", "whDone",
  "whLastSignal", "whNoSignal", "whAgoNow", "whAgoMin", "whAgoHour", "whAgoDay", "whMore",
  "whKeyUrl", "whKeySecret", "whKeyMade", "whPriceNote", "whRedo", "whRedoTitle", "whRedoBody", "whRedoOk",
] as const;

const PLACEHOLDERS: Partial<Record<(typeof KEYS)[number], string>> = {
  whCopyAria: "{x}",
  whLastSignal: "{time}",
  whAgoMin: "{n}",
  whAgoHour: "{n}",
  whAgoDay: "{n}",
};

describe("실시간 받기 문구 — ko · ja · en", () => {
  for (const locale of ["ko", "ja", "en"] as const) {
    it(`${locale}: 모든 키가 빈 값 없는 문자열 · 자리 표시 그대로`, () => {
      const copy = getDictionary(locale).integrations as unknown as Record<string, unknown>;
      for (const key of KEYS) {
        expect(typeof copy[key], `${locale}.${key}`).toBe("string");
        expect(String(copy[key]).trim().length, `${locale}.${key}`).toBeGreaterThan(0);
        const holder = PLACEHOLDERS[key];
        if (holder) expect(String(copy[key]), `${locale}.${key}`).toContain(holder);
      }
    });
  }

  it("Beds24 칸 이름(Booking Webhook URL)은 세 언어 모두 Beds24 화면 낱말 그대로", () => {
    for (const locale of ["ko", "ja", "en"] as const) {
      expect(getDictionary(locale).integrations.whFieldUrl).toBe("Booking Webhook URL");
    }
  });
});

describe("webhookAgoText — 마지막 신호", () => {
  const copy = getDictionary("ko").integrations;
  const now = Date.parse("2026-12-07T06:00:00.000Z");
  const ago = (ms: number) => webhookAgoText(copy, new Date(now - ms).toISOString(), now);

  it("1분 미만 · 미래(시계 차이) · 잘못된 값은 방금", () => {
    expect(ago(30_000)).toBe("방금");
    expect(ago(-90_000)).toBe("방금");
    expect(webhookAgoText(copy, "nope", now)).toBe("방금");
  });

  it("분 · 시간 · 일", () => {
    expect(ago(3 * 60_000)).toBe("3분 전");
    expect(ago(59 * 60_000 + 59_000)).toBe("59분 전");
    expect(ago(2 * 3_600_000)).toBe("2시간 전");
    expect(ago(3 * 86_400_000 + 5_000)).toBe("3일 전");
    expect(webhookAgoText(getDictionary("en").integrations, new Date(now - 5 * 60_000).toISOString(), now)).toBe("5 min ago");
    expect(webhookAgoText(getDictionary("ja").integrations, new Date(now - 5 * 60_000).toISOString(), now)).toBe("5分前");
  });
});
