import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";

// 24 「이른 출근 막기」 화면 — 홈 고리 · 거절 시트 · 정정 폼 · 설정 · 명단 · 정정 상세.
vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push: () => {}, refresh: () => {}, replace: () => {} }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/components/providers/session-provider", () => ({ useSession: () => ({ orgClock: null, session: null }) }));
vi.mock("@/app/mobile/attendance/actions", () => ({ getCorrectionStartReference: vi.fn() }));
vi.mock("@/app/admin/attendance/actions", () => ({}));
vi.mock("@/app/admin/attendance/roster/actions", () => ({}));
vi.mock("@/components/shell/bottom-sheet", () => ({ BottomSheet: ({ children }: { children: ReactNode }) => <div>{children}</div> }));

import { EarlyStartBox } from "@/components/admin/attendance/attendance-queue-client";
import { AttendanceRosterClient } from "@/components/admin/attendance/attendance-roster-client";
import { EarlyClockInSettings } from "@/components/admin/settings/early-clock-in-settings";
import { ResultSheet } from "@/components/attendance/attendance-capture";
import { AttendanceHome } from "@/components/attendance/attendance-home";
import { clockInGateView, gateClockOffset, isGateDayOver, nextGateTick, type ClockInGate } from "@/components/attendance/clock-in-gate";
import { ClockInGateBody } from "@/components/attendance/clock-in-gate-panel";
import { minutesText } from "@/components/attendance/day-start-copy";
import { EarlyStartNote, lookupCorrectionStart } from "@/components/attendance/early-start-note";
import { getDictionary } from "@/lib/i18n";

const LOCALES = ["ko", "ja", "en"] as const;
const ko = getDictionary("ko");

/** 09:00 시작 · 1분 전(08:59)부터 열림. 도쿄 2026-12-17. */
const at = (hms: string) => Date.parse(`2026-12-17T${hms}+09:00`);
const gate = (over: Partial<ClockInGate> = {}): ClockInGate => ({
  date: "2026-12-17",
  firstShift: null,
  graceMinutes: 0,
  nowIso: new Date(at("08:47:00")).toISOString(),
  openMinutes: 1,
  opensAtIso: new Date(at("08:59:00")).toISOString(),
  source: "application",
  startMinutes: 540,
  ...over,
});

describe("출근 버튼 남은 시간", () => {
  it("휴대폰 시계가 틀려도 서버 시각으로 센다", () => {
    const phone = at("08:47:00") + 37 * 60_000;
    const offset = gateClockOffset(gate(), phone);
    expect(clockInGateView(gate(), phone + offset)).toMatchObject({ left: { hours: 0, minutes: 12 }, phase: "locked" });
  });

  it("마지막 1분은 초, 그 앞은 올림한 분", () => {
    const left = (hms: string) => {
      const view = clockInGateView(gate(), at(hms));
      return view.phase === "locked" ? view.left : null;
    };
    expect(left("08:57:30")).toEqual({ hours: 0, minutes: 2, unit: "minute" });
    expect(left("08:58:00")).toEqual({ hours: 0, minutes: 1, unit: "minute" });
    expect(left("08:58:01")).toEqual({ seconds: 59, unit: "second" });
    expect(left("08:58:59")).toEqual({ seconds: 1, unit: "second" });
    expect(left("07:39:00")).toEqual({ hours: 1, minutes: 20, unit: "minute" });
  });

  it("여는 순간 바로 열리고, 시작 시각까지는 늦음이 아니다", () => {
    expect(clockInGateView(gate(), at("08:59:00"))).toEqual({ lateMinutes: 0, phase: "open" });
    expect(clockInGateView(gate(), at("09:00:59"))).toEqual({ lateMinutes: 0, phase: "open" });
    expect(clockInGateView(gate(), at("09:03:10"))).toEqual({ lateMinutes: 3, phase: "open" });
  });

  it("봐주는 시간 안이거나 이미 첫 근무를 했으면 늦음이 없다", () => {
    expect(clockInGateView(gate({ graceMinutes: 5 }), at("09:03:10"))).toEqual({ lateMinutes: 0, phase: "open" });
    const firstShift = { lateMinutes: 3, sessionId: "s", source: "application", startMinutes: 540 } as const;
    expect(clockInGateView(gate({ firstShift }), at("13:00:00"))).toEqual({ lateMinutes: 0, phase: "open" });
  });

  it("근무일이 끝나면 다시 받아야 한다(자정)", () => {
    expect(isGateDayOver(gate(), at("23:59:59"))).toBe(false);
    expect(isGateDayOver(gate(), at("23:59:59") + 1000)).toBe(true);
  });

  it("다음 갱신은 표시가 바뀌는 때에 맞춘다", () => {
    expect(nextGateTick(gate(), at("08:47:20"))).toBe(40_000);
    expect(nextGateTick(gate(), at("08:57:30"))).toBe(30_000);
    expect(nextGateTick(gate(), at("08:58:10") + 300)).toBe(700);
    expect(nextGateTick(gate(), at("09:00:20"))).toBe(40_000);
  });
});

describe("근태 홈", () => {
  const home = (clockInGate: ClockInGate | null) =>
    renderToStaticMarkup(<AttendanceHome todayLabel="12.17" state="idle" locale="ko" clockInGate={clockInGate} />);

  it("꺼진 회사는 예전 출근 링크 그대로 — 새 요소가 없다", () => {
    const html = home(null);
    expect(html).not.toContain("cgate");
    expect(html).toContain('href="/mobile/attendance/capture"');
  });

  it("잠긴 동안은 출근 링크가 없고 이유가 버튼 글자로 읽힌다", () => {
    const html = home(gate());
    expect(html).not.toContain('href="/mobile/attendance/capture"');
    expect(html).toMatch(/aria-disabled="true"[^>]*>.*08:59/);
    expect(html).toContain(ko.attendance.startSourceApplication);
    // 세는 숫자는 낭독하지 않는다.
    expect(html).toMatch(/class="hero" aria-hidden="true"/);
  });

  it("늦으면 버튼은 열려 있고 몇 분 늦었는지 보인다", () => {
    const html = renderToStaticMarkup(
      <ClockInGateBody view={{ lateMinutes: 3, phase: "open" }} justOpened={false} gate={gate()} copy={ko.attendance} idleRing={null} />,
    );
    expect(html).toContain('href="/mobile/attendance/capture"');
    expect(html).toContain("3분 늦었어요");
  });

  it("여는 순간에만 한 번 알린다", () => {
    const body = (justOpened: boolean) =>
      renderToStaticMarkup(
        <ClockInGateBody view={{ lateMinutes: 0, phase: "open" }} justOpened={justOpened} gate={gate()} copy={ko.attendance} idleRing={null} />,
      );
    expect(body(true)).toContain(ko.attendance.gateNowOpen);
    expect(body(false)).not.toContain(ko.attendance.gateNowOpen);
  });
});

describe("거절 시트(too_early)", () => {
  it.each(LOCALES)("%s — 여는 시각과 남은 시간, 빈칸이 남지 않는다", (locale) => {
    const copy = getDictionary(locale).attendance;
    const html = renderToStaticMarkup(
      <ResultSheet
        result={{
          ok: false,
          reason: "too_early",
          tooEarly: { minutesLeft: 12, opensAtIso: "2026-12-16T23:59:00Z", opensAtLabel: "08:59", source: "application", startMinutes: 540 },
        }}
        isOut={false}
        locale={locale}
        onHome={() => {}}
        onRetry={() => {}}
        copy={copy}
      />,
    );
    expect(html).toContain("08:59");
    expect(html).toContain(copy.resultHomeButton);
    expect(html).not.toMatch(/\{\w+\}/);
  });
});

describe("정정 폼 안내", () => {
  const note = (startMinutes: number | null, inTime: string) =>
    renderToStaticMarkup(<EarlyStartNote startMinutes={startMinutes} inTime={inTime} originalInTime={null} copy={ko.attendance} />);

  it("기준보다 이를 때만 보인다", () => {
    expect(note(540, "08:30")).toContain("기준보다 일찍");
    expect(note(540, "09:00")).toBe("");
    expect(note(540, "")).toBe("");
    expect(note(null, "08:30")).toBe("");
  });

  describe("조회", () => {
    beforeEach(() => vi.clearAllMocks());
    type Lookup = Parameters<typeof lookupCorrectionStart>[1];
    const answer = (startMinutes: number) => ({ ok: true, start: { date: "2026-12-17", source: "default", startMinutes } }) as Awaited<ReturnType<Lookup>>;

    it("날짜를 바꾼 뒤 늦게 온 앞 응답은 버린다", async () => {
      const seen: (number | null)[] = [];
      let releaseFirst: (value: Awaited<ReturnType<Lookup>>) => void = () => {};
      const cancel = lookupCorrectionStart({ sessionId: null, targetDate: "2026-12-16" }, () => new Promise((resolve) => (releaseFirst = resolve)), (v) => seen.push(v));
      await Promise.resolve();
      cancel();
      lookupCorrectionStart({ sessionId: null, targetDate: "2026-12-17" }, async () => answer(600), (v) => seen.push(v));
      releaseFirst(answer(540));
      await vi.waitFor(() => expect(seen.length).toBeGreaterThan(0));
      await new Promise((resolve) => setTimeout(resolve, 5));
      expect(seen).toEqual([600]);
    });

    it("실패하거나 던져도 기준 없음으로 끝난다(보내기를 막지 않음)", async () => {
      const seen: (number | null)[] = [];
      lookupCorrectionStart({ sessionId: "s", targetDate: null }, async () => { throw new Error("net"); }, (v) => seen.push(v));
      lookupCorrectionStart({ sessionId: "s", targetDate: null }, async () => ({ ok: false, reason: "forbidden" }) as Awaited<ReturnType<Lookup>>, (v) => seen.push(v));
      await vi.waitFor(() => expect(seen).toEqual([null, null]));
    });
  });
});

describe("근태 설정 상자", () => {
  const settings = { enabled: true, graceMinutes: 0, openMinutes: 1 };
  const box = (over: Partial<Parameters<typeof EarlyClockInSettings>[0]> = {}) =>
    renderToStaticMarkup(
      <EarlyClockInSettings action={() => {}} copy={ko.admin.settings.earlyClockIn} settings={settings} members={[]} canOpenWorkConditions {...over} />,
    );

  it("서버가 받는 칸 이름으로 지금 값을 싣는다", () => {
    const html = box();
    expect(html).toContain('name="enabled" value="1"');
    expect(html).toContain('name="openMinutes" value="1"');
    expect(html).toContain('name="lateGraceMinutes" value="0"');
    expect(html.match(/<li>/g)).toHaveLength(4);
  });

  it("근무 조건이 빈 사람이 0명이면 노란 안내가 없고, 있으면 이름이 들어 있다", () => {
    expect(box()).not.toContain("eci__warn");
    const html = box({ members: [{ name: "田中", startMinutes: 540, userId: "u" }] });
    expect(html).toContain("田中");
    expect(html.match(/<a /g)).toHaveLength(1);
    expect(html).not.toContain('href="/mobile');
  });

  it("근무 조건을 못 여는 사람에게는 링크가 없다", () => {
    expect(box({ canOpenWorkConditions: false, members: [{ name: "A", startMinutes: 540, userId: "u" }] })).not.toContain("<a ");
  });

  it("설정을 못 읽으면 저장할 칸을 그리지 않는다", () => {
    const html = box({ members: null, settings: null });
    expect(html).not.toContain("<form");
    expect(html).toContain(ko.admin.settings.earlyClockIn.loadFailed);
  });

  it("꺼져 있으면 숫자를 못 바꾼다", () => {
    const html = box({ settings: { ...settings, enabled: false } });
    expect(html).toContain('aria-checked="false"');
    expect(html.match(/disabled=""/g)).toHaveLength(4);
  });
});

describe("명단 · 정정 상세", () => {
  type RosterProps = Parameters<typeof AttendanceRosterClient>[0];
  const roster = (firstStart: RosterProps["initialRosterDay"]["entries"][number]["firstStart"]) =>
    renderToStaticMarkup(
      <AttendanceRosterClient
        initialTodayDate="2026-12-17"
        locale="ko"
        localeTag="ko-KR"
        initialRosterDay={{
          counts: { done: 0, needs_review: 0, on_break: 0, total: 1, void: 0, working: 1 },
          entries: [
            {
              avatarInitial: "T", breakCount: 0, clockInTimeLabel: "09:04", clockOutSiteName: "", clockOutTimeLabel: null, closedBreakSeconds: 0,
              firstStart, hasOpenBreak: false, isVoid: false, member: { tier: "staff", teamKind: null, employmentType: "hourly", isDeveloper: false },
              memberLabel: "스태프 · 아르바이트", name: "T", openBreakStartedAt: null, phoneNumber: null, sessionId: "s", siteName: "A", statusKey: "working", userId: "u",
            },
          ],
          operatingDate: "2026-12-17",
        } as RosterProps["initialRosterDay"]}
      />,
    );

  it("꺼진 회사는 기준 시각 열이 없다", () => {
    const html = roster(null);
    expect(html).not.toContain(ko.admin.attendanceConsole.startSourceDefault);
    expect(html).not.toContain("ro-late");
  });

  it("켜진 회사는 출처와 늦은 분, 0분이면 늦음 없음", () => {
    const late = roster({ lateMinutes: 4, source: "assignment", startMinutes: 540 });
    expect(late).toContain("배정 기준");
    expect(late).toContain("4분 늦음");
    expect(roster({ lateMinutes: 0, source: "assignment", startMinutes: 540 })).not.toContain("ro-late");
  });

  it("정정 안내 상자는 기준보다 이를 때만", () => {
    const c = ko.admin.attendanceConsole;
    const box = (earlyMinutes: number) =>
      renderToStaticMarkup(<EarlyStartBox start={{ earlyMinutes, source: "application", startMinutes: 540 }} requested="08:30" c={c} />);
    expect(box(30)).toContain("09:00");
    expect(box(30)).not.toMatch(/\{\w+\}/);
    expect(box(0)).toBe("");
    expect(renderToStaticMarkup(<EarlyStartBox start={null} requested="08:30" c={c} />)).toBe("");
  });
});

describe("사전", () => {
  it("세 언어에 같은 설정 키가 있고 한국어에 한자가 없다", () => {
    const keys = Object.keys(ko.admin.settings.earlyClockIn).sort();
    for (const locale of LOCALES) {
      const d = getDictionary(locale);
      expect(Object.keys(d.admin.settings.earlyClockIn).sort()).toEqual(keys);
      expect(d.admin.settings.errors.early_clock_in_invalid).toBeTruthy();
      expect(d.admin.settings.errors.early_clock_in_save_failed).toBeTruthy();
    }
    expect(Object.values(ko.admin.settings.earlyClockIn).join("")).not.toMatch(/[一-龥]/);
  });

  it("시간은 세 언어 모두 시간 · 분으로 묶인다", () => {
    expect(minutesText(12, ko.attendance)).toBe("12분");
    expect(minutesText(80, ko.attendance)).toBe("1시간 20분");
    for (const locale of LOCALES) expect(minutesText(1, getDictionary(locale).attendance)).not.toMatch(/minutes/);
  });
});
