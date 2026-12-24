import { OPEN_AUTO_REPLY_GATE } from "@/lib/__tests__/ai-auto-reply/open-gate";
import { describe, expect, it } from "vitest";
import {
  AUTO_REPLY_DEFAULT_CONDITIONS,
  AUTO_REPLY_PRESET_VALUES,
  AUTO_REPLY_PRODUCT_STAFF_ONLY_TOPICS,
  canDoAutoReplyAction,
  effectiveTopicMode,
  isScheduleOpen,
  matchHandoffWords,
  mergeBuildingConditions,
  normalizeBuildingPatch,
  normalizeConditionsPatch,
  normalizeHandoffWords,
  parseSchedule,
  qualityChecks,
  qualityPercents,
  resolveStage,
  resolveTopicState,
  thresholdsOf,
} from "@/lib/ai/auto-reply-model";
import { AUTO_REPLY_DAYS, AUTO_REPLY_PRESETS, type AutoReplyDayHours, type AutoReplySchedule } from "@/lib/ai/auto-reply-types";
import { decideAiAction, resolvePolicyMode, type DecisionInput } from "@/lib/ai/decide";
import { KB_DEFAULT_TOPIC_KEYS } from "@/config/kb-default-topics";

const weekly = (hours: Partial<Record<(typeof AUTO_REPLY_DAYS)[number], AutoReplyDayHours>>, rest: AutoReplyDayHours = { kind: "off" }): AutoReplySchedule => ({
  mode: "weekly",
  days: Object.fromEntries(AUTO_REPLY_DAYS.map((day) => [day, hours[day] ?? rest])) as Extract<AutoReplySchedule, { mode: "weekly" }>["days"],
});
const FLOOR = { minSamples: 30, minMatchPct: 85, maxReaskPct: 10 };

describe("시간표 읽기 · 검사", () => {
  it("빈 객체와 always 는 항상", () => {
    expect(parseSchedule({})).toEqual({ mode: "always" });
    expect(parseSchedule({ mode: "always" })).toEqual({ mode: "always" });
  });

  it("요일 7개가 모두 있는 weekly 만 받는다", () => {
    const night = weekly({}, { kind: "range", from: "20:00", to: "08:00" });
    expect(parseSchedule(night)).toEqual(night);
    const six: Record<string, unknown> = { ...(night.mode === "weekly" ? night.days : {}) };
    delete six.sun;
    expect(parseSchedule({ mode: "weekly", days: six })).toBeNull();
    expect(parseSchedule({ mode: "weekly", days: { ...six, sun: { kind: "all" }, extra: { kind: "all" } } })).toBeNull();
  });

  it.each([
    ["배열", []],
    ["null", null],
    ["모르는 mode", { mode: "sometimes" }],
    ["always 에 남는 키", { mode: "always", days: {} }],
    ["시각 꼴 틀림", weekly({ mon: { kind: "range", from: "8:00", to: "20:00" } })],
    ["24시", weekly({ mon: { kind: "range", from: "20:00", to: "24:00" } })],
    ["from = to", weekly({ mon: { kind: "range", from: "09:00", to: "09:00" } })],
    ["모르는 kind", weekly({ mon: { kind: "half" } as never })],
    ["all 에 남는 키", weekly({ mon: { kind: "all", from: "09:00" } as never })],
  ])("잘못된 꼴은 null — %s", (_name, value) => {
    expect(parseSchedule(value)).toBeNull();
  });

  it("시작 고르기 3개의 값은 모두 바른 시간표다", () => {
    for (const preset of AUTO_REPLY_PRESETS) expect(parseSchedule(AUTO_REPLY_PRESET_VALUES[preset].schedule)).toEqual(AUTO_REPLY_PRESET_VALUES[preset].schedule);
    expect(AUTO_REPLY_PRESET_VALUES.late).toEqual({ schedule: { mode: "always" }, waitMinutes: 15 });
    expect(AUTO_REPLY_PRESET_VALUES.always).toEqual({ schedule: { mode: "always" }, waitMinutes: 0 });
    expect(AUTO_REPLY_PRESET_VALUES.night.waitMinutes).toBe(0);
    expect(AUTO_REPLY_PRESET_VALUES.night.schedule).toEqual(weekly({}, { kind: "range", from: "20:00", to: "08:00" }));
  });
});

describe("지금 자동 응답 시간인가 — 회사 시간대", () => {
  // 2026-12-14 는 월요일.
  const at = (iso: string) => new Date(iso);

  it("always 는 언제나 열림", () => {
    expect(isScheduleOpen({ mode: "always" }, at("2026-12-14T00:00:00Z"), "Asia/Tokyo")).toBe(true);
  });

  it("같은 날 구간 — 시작 포함 · 끝 제외", () => {
    const schedule = weekly({ mon: { kind: "range", from: "09:00", to: "18:00" } });
    expect(isScheduleOpen(schedule, at("2026-12-14T08:59:00+09:00"), "Asia/Tokyo")).toBe(false);
    expect(isScheduleOpen(schedule, at("2026-12-14T09:00:00+09:00"), "Asia/Tokyo")).toBe(true);
    expect(isScheduleOpen(schedule, at("2026-12-14T17:59:00+09:00"), "Asia/Tokyo")).toBe(true);
    expect(isScheduleOpen(schedule, at("2026-12-14T18:00:00+09:00"), "Asia/Tokyo")).toBe(false);
  });

  it("자정을 넘는 구간은 시작한 요일의 것 — 월 20:00 ~ 화 08:00", () => {
    const schedule = weekly({ mon: { kind: "range", from: "20:00", to: "08:00" } });
    expect(isScheduleOpen(schedule, at("2026-12-14T19:59:00+09:00"), "Asia/Tokyo")).toBe(false);
    expect(isScheduleOpen(schedule, at("2026-12-14T20:00:00+09:00"), "Asia/Tokyo")).toBe(true);
    expect(isScheduleOpen(schedule, at("2026-12-15T07:59:00+09:00"), "Asia/Tokyo")).toBe(true);
    expect(isScheduleOpen(schedule, at("2026-12-15T08:00:00+09:00"), "Asia/Tokyo")).toBe(false);
    // 화요일은 꺼짐이라 화요일 밤 · 월요일 새벽(일요일 구간 없음)은 닫힘.
    expect(isScheduleOpen(schedule, at("2026-12-15T21:00:00+09:00"), "Asia/Tokyo")).toBe(false);
    expect(isScheduleOpen(schedule, at("2026-12-14T03:00:00+09:00"), "Asia/Tokyo")).toBe(false);
  });

  it("일요일 밤 구간은 월요일 아침까지 이어진다(주 넘김)", () => {
    const schedule = weekly({ sun: { kind: "range", from: "22:00", to: "06:00" } });
    expect(isScheduleOpen(schedule, at("2026-12-14T05:30:00+09:00"), "Asia/Tokyo")).toBe(true);
    expect(isScheduleOpen(schedule, at("2026-12-14T06:00:00+09:00"), "Asia/Tokyo")).toBe(false);
  });

  it("같은 순간도 회사 시간대에 따라 다르다", () => {
    const schedule = weekly({}, { kind: "range", from: "20:00", to: "08:00" });
    const moment = at("2026-12-14T03:00:00Z"); // 도쿄 12:00 · 뉴욕 전날 22:00
    expect(isScheduleOpen(schedule, moment, "Asia/Tokyo")).toBe(false);
    expect(isScheduleOpen(schedule, moment, "America/New_York")).toBe(true);
  });

  it("요일은 회사 시간대의 요일 — UTC 로는 일요일이어도 도쿄가 월요일이면 월요일 칸", () => {
    const schedule = weekly({ mon: { kind: "all" } });
    expect(isScheduleOpen(schedule, at("2026-12-13T16:00:00Z"), "Asia/Tokyo")).toBe(true); // 도쿄 월 01:00
    expect(isScheduleOpen(schedule, at("2026-12-13T16:00:00Z"), "Europe/London")).toBe(false); // 런던 일 16:00
  });
});

describe("예약 단계", () => {
  const stay = { confirmed: true, checkInDate: "2026-12-20", checkOutDate: "2026-12-23" };
  it.each([
    ["2026-12-19", "before_checkin"],
    ["2026-12-20", "staying"],
    ["2026-12-23", "staying"],
    ["2026-12-24", "after_checkout"],
  ])("%s → %s", (today, stage) => {
    expect(resolveStage({ ...stay, today })).toBe(stage);
  });

  it("확정 예약이 아니거나 체크인 날짜를 모르면 예약 전 문의", () => {
    expect(resolveStage({ ...stay, confirmed: false, today: "2026-12-21" })).toBe("inquiry");
    expect(resolveStage({ confirmed: true, checkInDate: null, checkOutDate: null, today: "2026-12-21" })).toBe("inquiry");
  });

  it("체크아웃 날짜를 모르면 체크인 뒤로는 숙박 중", () => {
    expect(resolveStage({ confirmed: true, checkInDate: "2026-12-20", checkOutDate: null, today: "2027-01-05" })).toBe("staying");
  });
});

describe("회사 기본 + 건물 설정", () => {
  const org = AUTO_REPLY_DEFAULT_CONDITIONS;

  it("줄이 없는 건물은 꺼짐 — 조건은 회사 기본", () => {
    expect(mergeBuildingConditions(org, null)).toEqual({ ...org, enabled: false, excludedTopics: [] });
  });

  it("비운 칸(null)만 회사 기본을 쓴다 — 빈 목록 · 0분은 건물 값", () => {
    const merged = mergeBuildingConditions(org, { enabled: true, excludedTopics: ["wifi"], schedule: null, waitMinutes: 0, channels: [], stages: null });
    expect(merged).toEqual({ enabled: true, excludedTopics: ["wifi"], schedule: org.schedule, waitMinutes: 0, channels: [], stages: org.stages });
  });

  it("건물 입력 다듬기 — 순서 · 겹침 정리, 잘못된 값은 null", () => {
    const input = { enabled: true, excludedTopics: ["wifi", "wifi", "parking"], schedule: null, waitMinutes: null, channels: ["booking", "airbnb", "airbnb"], stages: null };
    expect(normalizeBuildingPatch(input)).toEqual({ ...input, excludedTopics: ["wifi", "parking"], channels: ["airbnb", "booking"] });
    expect(normalizeBuildingPatch({ ...input, channels: ["line"] })).toBeNull();
    expect(normalizeBuildingPatch({ ...input, waitMinutes: 241 })).toBeNull();
    expect(normalizeBuildingPatch({ ...input, waitMinutes: 1.5 })).toBeNull();
    expect(normalizeBuildingPatch({ ...input, enabled: "yes" })).toBeNull();
    expect(normalizeBuildingPatch({ ...input, excludedTopics: ["BAD KEY"] })).toBeNull();
    expect(normalizeBuildingPatch({ ...input, schedule: { mode: "weekly" } })).toBeNull();
    expect(normalizeBuildingPatch(null)).toBeNull();
  });

  it("바뀐 칸만 — 보낸 칸만 돌려주고, 빈 저장 · 모르는 칸 · undefined 는 null", () => {
    expect(normalizeBuildingPatch({ enabled: false })).toEqual({ enabled: false });
    expect(normalizeBuildingPatch({ waitMinutes: null, stages: ["staying", "inquiry"] })).toEqual({ waitMinutes: null, stages: ["inquiry", "staying"] });
    expect(normalizeBuildingPatch({})).toBeNull();
    expect(normalizeBuildingPatch({ enabled: true, id: "x" })).toBeNull();
    expect(normalizeBuildingPatch({ enabled: undefined })).toBeNull();
    expect(normalizeBuildingPatch([])).toBeNull();
    expect(normalizeConditionsPatch({ waitMinutes: 0 })).toEqual({ waitMinutes: 0 });
    expect(normalizeConditionsPatch({ schedule: {} })).toEqual({ schedule: { mode: "always" } });
    expect(normalizeConditionsPatch({})).toBeNull();
    expect(normalizeConditionsPatch({ waitMinutes: 0, enabled: true })).toBeNull();
    // 회사 조건에는 「비움」이 없다.
    expect(normalizeConditionsPatch({ waitMinutes: null })).toBeNull();
    expect(normalizeConditionsPatch({ schedule: null })).toBeNull();
  });

  it("회사 조건 다듬기 — 값마다 검사", () => {
    expect(normalizeConditionsPatch({ schedule: {}, waitMinutes: 240, channels: ["airbnb"], stages: [] })).toEqual({ schedule: { mode: "always" }, waitMinutes: 240, channels: ["airbnb"], stages: [] });
    expect(normalizeConditionsPatch({ schedule: {}, waitMinutes: -1, channels: [], stages: [] })).toBeNull();
    expect(normalizeConditionsPatch({ schedule: {}, waitMinutes: 0, channels: null, stages: [] })).toBeNull();
    expect(normalizeConditionsPatch({ schedule: {}, waitMinutes: 0, channels: [], stages: ["checkout"] })).toBeNull();
  });
});

describe("넘길 단어", () => {
  it("공백 정리 · 빈 값 버림 · 대소문자 무시 겹침 제거(처음 것 유지)", () => {
    expect(normalizeHandoffWords(["  Refund ", "refund", "", "late   check-out", "환불"])).toEqual(["Refund", "late check-out", "환불"]);
  });

  it("40자 넘는 단어 · 50개 초과 · 글자가 아닌 값은 잘못된 입력", () => {
    expect(normalizeHandoffWords(["a".repeat(40)])).toEqual(["a".repeat(40)]);
    expect(normalizeHandoffWords(["a".repeat(41)])).toBeNull();
    expect(normalizeHandoffWords(Array.from({ length: 50 }, (_, i) => `w${i}`))).toHaveLength(50);
    expect(normalizeHandoffWords(Array.from({ length: 51 }, (_, i) => `w${i}`))).toBeNull();
    expect(normalizeHandoffWords([1])).toBeNull();
    expect(normalizeHandoffWords("refund")).toBeNull();
  });

  it("고객 글에 들어 있으면 맞는다 — 대소문자 · 전각 · 공백 차이 무시", () => {
    const words = ["refund", "환불", "ＶＩＰ", "late check-out"];
    expect(matchHandoffWords("I want a REFUND now", words)).toEqual(["refund"]);
    expect(matchHandoffWords("환불해 주세요. vip 입니다", words)).toEqual(["환불", "ＶＩＰ"]);
    expect(matchHandoffWords("Can I have a late  check-out?", words)).toEqual(["late check-out"]);
    expect(matchHandoffWords("What time is check-in?", words)).toEqual([]);
    expect(matchHandoffWords("", words)).toEqual([]);
  });
});

describe("주제 상태", () => {
  const state = (quality: { samples: number; same: number; reask: number }, more: { staffOnly?: boolean; hasAnswer?: boolean } = {}) =>
    resolveTopicState({ staffOnly: false, hasAnswer: true, quality, thresholds: FLOOR, ...more });

  it("차례: 항상 직원 › 답변 없음 › 비교 모자람 › 다른 답 많음 › 다시 물음 많음 › 준비됨", () => {
    const good = { samples: 100, same: 85, reask: 10 };
    expect(state(good)).toBe("ready");
    expect(state(good, { staffOnly: true, hasAnswer: false })).toBe("staff_only");
    expect(state(good, { hasAnswer: false })).toBe("no_answer");
    expect(state({ samples: 29, same: 29, reask: 0 })).toBe("collecting");
    expect(state({ samples: 100, same: 84, reask: 50 })).toBe("low_match");
    expect(state({ samples: 100, same: 85, reask: 11 })).toBe("high_reask");
    expect(state({ samples: 0, same: 0, reask: 0 })).toBe("collecting");
  });

  it("경계 — 30번 · 85% · 10% 는 통과(반올림한 % 로 판정하지 않는다)", () => {
    expect(state({ samples: 30, same: 26, reask: 3 })).toBe("ready"); // 86.6% · 10%
    expect(state({ samples: 30, same: 25, reask: 0 })).toBe("low_match"); // 83.3%
    expect(state({ samples: 200, same: 169, reask: 0 })).toBe("low_match"); // 84.5% — 반올림하면 85 지만 미달
    expect(state({ samples: 200, same: 170, reask: 21 })).toBe("high_reask"); // 10.5%
  });

  it("보이는 % 는 판정과 어긋나지 않게 — 같음 내림 · 다시 물음 올림", () => {
    expect(qualityPercents({ samples: 200, same: 169, reask: 21 })).toEqual({ matchPct: 84, reaskPct: 11 });
    expect(qualityPercents({ samples: 0, same: 0, reask: 0 })).toEqual({ matchPct: null, reaskPct: null });
    expect(qualityChecks({ samples: 200, same: 169, reask: 21 }, FLOOR)).toEqual({ enough: true, matchOk: false, reaskOk: false });
  });

  it("회사 기준은 제품 기준보다 느슨할 수 없다", () => {
    expect(thresholdsOf(null)).toEqual(FLOOR);
    expect(thresholdsOf({ auto_min_samples: 10, auto_min_match_pct: 50, auto_max_reask_pct: 40 })).toEqual(FLOOR);
    expect(thresholdsOf({ auto_min_samples: 60, auto_min_match_pct: 95, auto_max_reask_pct: 5 })).toEqual({ minSamples: 60, minMatchPct: 95, maxReaskPct: 5 });
  });

  it("보이는 방식 — 항상 직원은 초안만까지, 자동 발송은 준비된 주제만", () => {
    expect(effectiveTopicMode(null, "collecting")).toBe("draft");
    expect(effectiveTopicMode("auto", "ready")).toBe("auto");
    expect(effectiveTopicMode("auto", "low_match")).toBe("confirm");
    expect(effectiveTopicMode("confirm", "no_answer")).toBe("confirm");
    expect(effectiveTopicMode("auto", "staff_only")).toBe("draft");
    expect(effectiveTopicMode("confirm", "staff_only")).toBe("draft");
    expect(effectiveTopicMode("off", "staff_only")).toBe("off");
  });

  it("제품이 정한 항상 직원 주제는 모두 기본 주제 키다", () => {
    for (const key of AUTO_REPLY_PRODUCT_STAFF_ONLY_TOPICS) expect(KB_DEFAULT_TOPIC_KEYS as readonly string[]).toContain(key);
  });
});

describe("권한 — 보기 · 설정 · 멈추기 · 다시 켜기", () => {
  const admin = ["guest_messages.view", "guest_messages.reply", "guest_messages.manage"];
  const manager = ["guest_messages.view", "guest_messages.reply"];
  const viewer = ["guest_messages.view"];

  it.each([
    ["read", [true, true, true, false]],
    ["manage", [true, false, false, false]],
    ["pause", [true, true, false, false]],
    ["resume", [true, false, false, false]],
  ] as const)("%s", (action, [a, m, v, none]) => {
    expect(canDoAutoReplyAction(action, admin, null)).toBe(a);
    expect(canDoAutoReplyAction(action, manager, null)).toBe(m);
    expect(canDoAutoReplyAction(action, viewer, null)).toBe(v);
    expect(canDoAutoReplyAction(action, [], null)).toBe(none);
  });

  it("지원 보기(운영자)는 읽기만", () => {
    expect(canDoAutoReplyAction("read", admin, { reason: "support" })).toBe(true);
    for (const action of ["manage", "pause", "resume"] as const) expect(canDoAutoReplyAction(action, admin, { reason: "support" })).toBe(false);
  });

  it("보기 권한 없이 관리만 가진 사람은 아무것도 못 한다", () => {
    expect(canDoAutoReplyAction("manage", ["guest_messages.manage"], null)).toBe(false);
  });
});

describe("confirm(직원 확인 후 발송)은 auto 가 아니다 — 판정은 초안과 같다", () => {
  const input = (policyMode: DecisionInput["policyMode"]): DecisionInput => ({
    now: new Date("2026-12-15T03:00:00.000Z"),
    timezone: "Asia/Tokyo",
    org: { enabled: true, paused: false, humanActiveMinutes: 30, maxConsecutiveAuto: 2, accessInfoDaysBefore: 1 },
    platformAutoOn: true,
    budgetLeft: true,
    guestText: "What time is check-in?",
    topicKey: "checkin_time",
    policyMode,
    companyNeverAutoTopics: [],
    evidence: [{ id: "kb-1", status: "approved", audience: "booked", validFrom: null, validUntil: null }],
    orgKbCount: 5,
    model: { confident: true, checks: [], body: "Check-in is from 15:00." },
    autoReply: OPEN_AUTO_REPLY_GATE,
    conversation: {
      channel: "airbnb",
      bookingStatus: "confirmed",
      checkInDate: "2026-12-20",
      checkOutDate: "2026-12-23",
      aiPausedUntil: null,
      lastGuestAt: "2026-12-15T02:50:00.000Z",
      lastHumanReplyAt: null,
      consecutiveAutoCount: 0,
    },
  });

  it("모든 검사가 지나도 confirm 은 자동으로 나가지 않는다", () => {
    expect(decideAiAction(input("auto")).action).toBe("auto");
    const confirm = decideAiAction(input("confirm"));
    expect(confirm.action).toBe("draft");
    expect(confirm.reasons).toContain("policy_not_auto");
    expect(confirm).toEqual(decideAiAction(input("draft")));
  });

  it("정책 고르기는 confirm 을 그대로 돌려준다(auto 로 바꾸지 않는다)", () => {
    const rows = [{ topic_key: "checkin_time", building_id: null, channel: null, mode: "confirm" as const }];
    expect(resolvePolicyMode(rows, { topicKey: "checkin_time", buildingId: "b1", channel: "airbnb" })).toBe("confirm");
  });
});
