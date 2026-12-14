// i18n-ignore-file
import { describe, expect, it } from "vitest";
import { getDictionary } from "@/lib/i18n";
import {
  describeTimeZone,
  readServicePauseSignal,
  formatServicePauseClock,
  formatServicePauseEnd,
  isoToLocalParts,
  isServicePauseOverlaySuppressedPath,
  localDateTimeToIso,
  nextWatcherPhase,
  pickServicePauseBody,
  presetNeedsOverwriteConfirm,
  SERVICE_PAUSE_PRESET_IDS,
} from "../format";

const ko = { todayAt: "오늘 {time}", tomorrowAt: "내일 {time}", dateAt: "{date} {time}" };
const en = { todayAt: "Today {time}", tomorrowAt: "Tomorrow {time}", dateAt: "{date}, {time}" };

describe("formatServicePauseEnd", () => {
  // 2026-12-14 10:00 Tokyo = 01:00 UTC
  const now = new Date("2026-12-14T01:00:00Z");

  it("오늘 · 내일은 보는 사람 시간대 기준", () => {
    expect(formatServicePauseEnd("2026-12-14T03:00:00Z", { locale: "ko", templates: ko, now, timeZone: "Asia/Tokyo" })).toBe(
      "오늘 12:00",
    );
    expect(formatServicePauseEnd("2026-12-15T00:00:00Z", { locale: "ko", templates: ko, now, timeZone: "Asia/Tokyo" })).toBe(
      "내일 09:00",
    );
  });

  it("같은 순간이 다른 시간대에선 다른 날", () => {
    // 뉴욕은 지금 12-13 20:00, 끝은 12-14 10:00(뉴욕) → 내일
    expect(
      formatServicePauseEnd("2026-12-14T15:00:00Z", { locale: "en", templates: en, now, timeZone: "America/New_York" }),
    ).toBe("Tomorrow 10:00");
    expect(formatServicePauseEnd("2026-12-14T15:00:00Z", { locale: "en", templates: en, now, timeZone: "Asia/Tokyo" })).toBe(
      "Tomorrow 00:00",
    );
  });

  it("그 뒤 날짜는 요일 · 날짜, 해가 다르면 해", () => {
    const later = formatServicePauseEnd("2026-12-17T00:00:00Z", { locale: "en", templates: en, now, timeZone: "Asia/Tokyo" });
    expect(later).toContain("Dec 17");
    expect(later).toContain("09:00");
    expect(later).not.toContain("2026");
    const nextYear = formatServicePauseEnd("2027-01-02T00:00:00Z", { locale: "en", templates: en, now, timeZone: "Asia/Tokyo" });
    expect(nextYear).toContain("2027");
  });

  it("값이 없거나 깨지면 null", () => {
    expect(formatServicePauseEnd(null, { locale: "ko", templates: ko, now })).toBeNull();
    expect(formatServicePauseEnd("nope", { locale: "ko", templates: ko, now })).toBeNull();
  });
});

describe("formatServicePauseClock", () => {
  const koClock = { clockHm: "{h}시 {m}분", clockH: "{h}시" };
  const enClock = { clockHm: "{hh}:{mm}", clockH: "{hh}:00" };

  it("분이 0이면 시만", () => {
    expect(formatServicePauseClock("2026-12-14T01:02:00Z", koClock, "Asia/Tokyo")).toBe("10시 2분");
    expect(formatServicePauseClock("2026-12-14T01:00:00Z", koClock, "Asia/Tokyo")).toBe("10시");
    expect(formatServicePauseClock("2026-12-13T23:05:00Z", enClock, "Asia/Tokyo")).toBe("08:05");
  });

  it("값이 없으면 null", () => {
    expect(formatServicePauseClock(null, koClock)).toBeNull();
  });
});

describe("pickServicePauseBody", () => {
  it("운영자 문구가 있으면 기본 문구를 대신한다", () => {
    expect(pickServicePauseBody({ ko: "곧 돌아와요", ja: null, en: null }, "ko", "기본")).toBe("곧 돌아와요");
  });
  it("비었거나 공백뿐이면 기본 문구", () => {
    expect(pickServicePauseBody({ ko: "   ", ja: null, en: null }, "ko", "기본")).toBe("기본");
    expect(pickServicePauseBody({ ko: "x", ja: null, en: null }, "ja", "既定")).toBe("既定");
  });
});

describe("presetNeedsOverwriteConfirm", () => {
  const preset = { ko: "가", ja: "あ", en: "a" };
  it("빈 칸만 있으면 묻지 않는다", () => {
    expect(presetNeedsOverwriteConfirm({ ko: null, ja: null, en: null }, preset)).toBe(false);
    expect(presetNeedsOverwriteConfirm({ ko: " ", ja: null, en: null }, preset)).toBe(false);
  });
  it("같은 추천 문구가 이미 들어 있으면 묻지 않는다", () => {
    expect(presetNeedsOverwriteConfirm(preset, preset)).toBe(false);
  });
  it("다른 글이 하나라도 있으면 묻는다", () => {
    expect(presetNeedsOverwriteConfirm({ ko: null, ja: null, en: "mine" }, preset)).toBe(true);
  });
});

describe("nextWatcherPhase", () => {
  it("켜지면 덮개, 꺼지면 잠깐 「다시 열렸어요」", () => {
    expect(nextWatcherPhase("hidden", { active: true, suppressed: false })).toBe("covering");
    expect(nextWatcherPhase("covering", { active: false, suppressed: false })).toBe("reopened");
    expect(nextWatcherPhase("hidden", { active: false, suppressed: false })).toBe("hidden");
    expect(nextWatcherPhase("reopened", { active: false, suppressed: false })).toBe("reopened");
  });
  it("운영자 · 로그인 · 점검 화면에서는 늘 숨김", () => {
    expect(nextWatcherPhase("covering", { active: true, suppressed: true })).toBe("hidden");
  });
});

describe("isServicePauseOverlaySuppressedPath", () => {
  it("로그인 · 콜백 · 점검 화면만", () => {
    expect(isServicePauseOverlaySuppressedPath("/auth/login")).toBe(true);
    expect(isServicePauseOverlaySuppressedPath("/auth")).toBe(true);
    expect(isServicePauseOverlaySuppressedPath("/service-pause")).toBe(true);
    expect(isServicePauseOverlaySuppressedPath("/authors")).toBe(false);
    expect(isServicePauseOverlaySuppressedPath("/mobile")).toBe(false);
    expect(isServicePauseOverlaySuppressedPath(null)).toBe(false);
  });
});

describe("시간대 · 입력 칸", () => {
  it("describeTimeZone 은 이름과 오프셋", () => {
    expect(describeTimeZone("Asia/Tokyo", new Date("2026-12-14T00:00:00Z"))).toBe("Asia/Tokyo (GMT+9)");
  });
  it("기기 시간대 날짜 · 시각 ↔ ISO 왕복", () => {
    const iso = localDateTimeToIso("2026-12-15", "09:30");
    expect(iso).not.toBeNull();
    expect(isoToLocalParts(iso)).toEqual({ date: "2026-12-15", time: "09:30" });
  });
  it("하나라도 비면 null", () => {
    expect(localDateTimeToIso("2026-12-15", "")).toBeNull();
    expect(localDateTimeToIso("", "09:30")).toBeNull();
    expect(isoToLocalParts(null)).toEqual({ date: "", time: "" });
  });
});

describe("사전", () => {
  it("추천 문구 5개가 세 언어 모두 있다", () => {
    for (const locale of ["ko", "ja", "en"] as const) {
      const copy = getDictionary(locale).servicePause;
      for (const id of SERVICE_PAUSE_PRESET_IDS) {
        expect(copy.presets[id].name.length).toBeGreaterThan(0);
        expect(copy.presets[id].body.length).toBeLessThanOrEqual(500);
      }
    }
  });
  it("ko · ja 는 영어 그대로 두지 않는다", () => {
    const en = getDictionary("en").servicePause;
    for (const locale of ["ko", "ja"] as const) {
      const copy = getDictionary(locale).servicePause;
      expect(copy.screenTitle).not.toBe(en.screenTitle);
      expect(copy.presets.urgent.body).not.toBe(en.presets.urgent.body);
      expect(copy.startConfirmNotice).not.toBe(en.startConfirmNotice);
    }
  });
});

describe("readServicePauseSignal", () => {
  it("켜짐 줄은 실린 값으로 바로 상태를 만든다", () => {
    const signal = readServicePauseSignal({
      active: true,
      message_ko: "점검",
      message_ja: null,
      message_en: "",
      ends_at: "2026-12-14T04:00:00+00:00",
      started_at: "2026-12-14T01:02:00+00:00",
      updated_at: "2026-12-14T01:02:00+00:00",
      id: 1,
    });
    expect(signal).toEqual({
      kind: "on",
      state: {
        active: true,
        messages: { ko: "점검", ja: null, en: "" },
        endsAt: "2026-12-14T04:00:00+00:00",
        startedAt: "2026-12-14T01:02:00+00:00",
        updatedAt: "2026-12-14T01:02:00+00:00",
      },
    });
  });
  it("꺼짐 줄은 off, 모르는 모양은 unknown", () => {
    expect(readServicePauseSignal({ active: false })).toEqual({ kind: "off" });
    expect(readServicePauseSignal({})).toEqual({ kind: "unknown" });
    expect(readServicePauseSignal(undefined)).toEqual({ kind: "unknown" });
    expect(readServicePauseSignal({ active: "true" })).toEqual({ kind: "unknown" });
  });
});

describe("dictionary.servicePause 키 맞춤", () => {
  it("ko · ja · en 이 같은 키를 가진다", () => {
    const keys = (l: "ko" | "ja" | "en") => Object.keys(getDictionary(l).servicePause).sort();
    expect(keys("ko")).toEqual(keys("en"));
    expect(keys("ja")).toEqual(keys("en"));
  });
});
