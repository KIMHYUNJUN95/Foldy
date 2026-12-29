import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { hhmmOf, relWhen, runAtText, scheduleLineOf, todayRunPoints, zonedDayOf, aheadWhen } from "@/components/admin/ops/automation-shared";
import type { AutomationJobView } from "@/lib/automation/console-data";
import { loadDailyReportReservations } from "@/lib/automation/data";
import { defaultJobConfig } from "@/lib/automation/jobs";
import { buildFailureAlertText, buildHealthAlertText, buildReservationAlertCard, computeDailyStats, isSameDayBooking } from "@/lib/automation/messages";
import type { AutomationReservation } from "@/lib/automation/reservation-fields";
import {
  computeNextWake,
  isPastRetryDeadline,
  isScheduledSendDue,
  missedSendWindow,
  nextScheduledSend,
  staleNextWake,
  type ScheduleInput,
} from "@/lib/automation/schedule";
import { dictionaries } from "@/lib/i18n";
import { zonedClock, zonedInstant } from "@/lib/zoned-date";

/**
 * ⓐ 자동화 시간대(2026-12-22) — 자동화의 시각 · 날짜는 회사 시간대(`organizations.timezone`) 기준.
 * 도메인 계약: docs/product/36-automation-control.md 「발송 시각」.
 *
 * 틱이 저장된 「다음에 깰 시각」을 고치는 흐름은 automation-tick.test.ts 「회사 시간대를 바꾼 뒤」에 있다.
 */

const TOKYO = "Asia/Tokyo";
const SEOUL = "Asia/Seoul";
const LA = "America/Los_Angeles";
const at = (iso: string) => new Date(iso);
const job = (over: Partial<ScheduleInput> = {}): ScheduleInput => ({
  enabled: true,
  lastDoneOn: null,
  retryUntil: "09:00",
  sendTime: "06:30",
  timeZone: TOKYO,
  weekdays: [1, 2, 3, 4, 5, 6, 7],
  ...over,
});

describe("도쿄 회사 — 고치기 전(도쿄 고정 +9시간)과 같은 값", () => {
  // 고치기 전 계산식 그대로: 도쿄 시계 = UTC + 9시간, 도쿄 순간 = 날짜T시각 - 9시간.
  const FIXED = 9 * 60 * 60 * 1000;
  const oldClock = (now: Date) => {
    const shifted = new Date(now.getTime() + FIXED);
    const day = shifted.getUTCDay();
    return { date: shifted.toISOString().slice(0, 10), minutes: shifted.getUTCHours() * 60 + shifted.getUTCMinutes(), weekday: day === 0 ? 7 : day };
  };
  const oldInstant = (date: string, hhmm: string) => new Date(Date.parse(`${date}T${hhmm}:00Z`) - FIXED);

  it("시계 · 순간 — 한 해를 7시간 13분씩 훑어도 모두 같다", () => {
    for (let t = Date.parse("2026-01-01T00:00:00Z"); t < Date.parse("2027-01-01T00:00:00Z"); t += (7 * 60 + 13) * 60_000) {
      const now = new Date(t);
      expect(zonedClock(now, TOKYO)).toEqual(oldClock(now));
    }
    for (const hhmm of ["00:00", "02:30", "06:30", "09:00", "23:59"]) {
      for (const date of ["2026-03-08", "2026-10-06", "2026-11-01", "2026-12-31"]) {
        expect(zonedInstant(date, hhmm, TOKYO).toISOString()).toBe(oldInstant(date, hhmm).toISOString());
      }
    }
  });

  it("정시 발송 · 다음 발송 · 재시도 마감 — 기존 기대값 그대로", () => {
    expect(isScheduledSendDue(job(), at("2026-10-05T21:29:00Z"))).toBe(false);
    expect(isScheduledSendDue(job(), at("2026-10-05T21:30:00Z"))).toBe(true);
    expect(isScheduledSendDue(job(), at("2026-10-06T00:00:00Z"))).toBe(true);
    expect(isScheduledSendDue(job(), at("2026-10-06T00:01:00Z"))).toBe(false);
    expect(nextScheduledSend(job(), at("2026-10-05T20:00:00Z"))?.toISOString()).toBe("2026-10-05T21:30:00.000Z");
    expect(nextScheduledSend(job({ lastDoneOn: "2026-10-06" }), at("2026-10-05T22:00:00Z"))?.toISOString()).toBe("2026-10-06T21:30:00.000Z");
    expect(isPastRetryDeadline(job(), at("2026-10-05T23:55:00Z"))).toBe(false); // 08:55
    expect(isPastRetryDeadline(job(), at("2026-10-05T23:56:00Z"))).toBe(true); // 08:56
  });
});

describe("다른 회사 시간대", () => {
  it("서울 — 06:30 은 서울 06:30(UTC 21:30)", () => {
    const seoul = job({ timeZone: SEOUL });
    expect(nextScheduledSend(seoul, at("2026-10-05T20:00:00Z"))?.toISOString()).toBe("2026-10-05T21:30:00.000Z");
    expect(isScheduledSendDue(seoul, at("2026-10-05T21:30:00Z"))).toBe(true);
  });

  it("로스앤젤레스 — 같은 순간이라도 그 회사의 06:30 에 보낸다(도쿄 06:30 에는 안 보냄)", () => {
    const la = job({ timeZone: LA });
    // 도쿄 10/6 06:30 = LA 10/5 14:30 — 창 밖.
    expect(isScheduledSendDue(la, at("2026-10-05T21:30:00Z"))).toBe(false);
    // LA 10/6 06:30 PDT = UTC 13:30.
    expect(nextScheduledSend(la, at("2026-10-05T21:30:00Z"))?.toISOString()).toBe("2026-10-06T13:30:00.000Z");
    expect(isScheduledSendDue(la, at("2026-10-06T13:30:00Z"))).toBe(true);
    // 「오늘 끝냄」도 그 회사 달력 — LA 는 아직 10/5.
    expect(isScheduledSendDue({ ...la, lastDoneOn: "2026-10-06" }, at("2026-10-06T13:30:00Z"))).toBe(false);
    expect(isScheduledSendDue({ ...la, lastDoneOn: "2026-10-05" }, at("2026-10-06T13:30:00Z"))).toBe(true);
  });

  it("보내는 요일도 회사 달력 — 도쿄는 화요일, LA 는 아직 월요일", () => {
    const now = at("2026-10-05T22:00:00Z"); // 도쿄 10/6(화) 07:00 · LA 10/5(월) 15:00
    expect(zonedClock(now, TOKYO).weekday).toBe(2);
    expect(zonedClock(now, LA).weekday).toBe(1);
  });
});

describe("일광절약 — 로스앤젤레스", () => {
  // 2026-03-08 02:00 → 03:00(02:30 은 없다). 03:00 PDT = UTC 10:00.
  it("시작일: 02:30 이 없으면 그 뒤 처음 오는 시각(03:00)에 보낸다", () => {
    const spring = job({ retryUntil: "04:00", sendTime: "02:30", timeZone: LA });
    expect(nextScheduledSend(spring, at("2026-03-08T09:00:00Z"))?.toISOString()).toBe("2026-03-08T10:00:00.000Z");
    expect(isScheduledSendDue(spring, at("2026-03-08T09:59:00Z"))).toBe(false); // 01:59 PST
    expect(isScheduledSendDue(spring, at("2026-03-08T10:00:00Z"))).toBe(true); // 03:00 PDT
  });

  it("시작일: 창이 통째로 없는 시각 안(02:10~02:40)이어도 그날을 건너뛰지 않는다 — 03:00 한 번", () => {
    const spring = job({ retryUntil: "02:40", sendTime: "02:10", timeZone: LA });
    expect(nextScheduledSend(spring, at("2026-03-08T09:00:00Z"))?.toISOString()).toBe("2026-03-08T10:00:00.000Z");
    expect(isScheduledSendDue(spring, at("2026-03-08T10:00:00Z"))).toBe(true);
    expect(isScheduledSendDue(spring, at("2026-03-08T10:01:00Z"))).toBe(false);
    expect(isScheduledSendDue({ ...spring, lastDoneOn: "2026-03-08" }, at("2026-03-08T10:00:00Z"))).toBe(false);
    // 다음 날은 평소대로 02:10 PDT = UTC 09:10.
    expect(nextScheduledSend({ ...spring, lastDoneOn: "2026-03-08" }, at("2026-03-08T10:01:00Z"))?.toISOString()).toBe("2026-03-09T09:10:00.000Z");
  });

  // 2026-11-01 02:00 PDT → 01:00 PST(01:30 이 두 번). 첫 01:30 PDT = UTC 08:30, 둘째 01:30 PST = UTC 09:30.
  it("끝나는 날: 01:30 이 두 번 오면 앞의 것에 보내고, 둘째에는 다시 보내지 않는다", () => {
    const fall = job({ retryUntil: "01:45", sendTime: "01:30", timeZone: LA });
    expect(nextScheduledSend(fall, at("2026-11-01T07:00:00Z"))?.toISOString()).toBe("2026-11-01T08:30:00.000Z");
    expect(isScheduledSendDue(fall, at("2026-11-01T08:30:00Z"))).toBe(true);
    const done = { ...fall, lastDoneOn: "2026-11-01" };
    expect(isScheduledSendDue(done, at("2026-11-01T09:30:00Z"))).toBe(false);
    expect(nextScheduledSend(done, at("2026-11-01T09:30:00Z"))?.toISOString()).toBe("2026-11-02T09:30:00.000Z"); // 11/2 01:30 PST
  });
});

describe("일광절약 전환일 — 창 · 마감은 순간으로 견준다(뉴욕)", () => {
  const NY = "America/New_York";
  const wake = ({ nextWakeAt, ...over }: Partial<ScheduleInput> & { nextWakeAt: string | null }) => ({ ...job({ timeZone: NY, ...over }), nextWakeAt, recheckUntil: null });

  // 2026-03-08 02:00 EST → 03:00 EDT(= UTC 07:00).
  it("① 창이 통째로 없는 시각 안(02:10~02:40) — 03:00 한 분을 놓치면 「놓친 날」로 잡는다", () => {
    const lost = wake({ nextWakeAt: "2026-03-08T07:00:00.000Z", retryUntil: "02:40", sendTime: "02:10" });
    expect(isScheduledSendDue(lost, at("2026-03-08T07:00:30Z"))).toBe(true);
    expect(missedSendWindow(lost, at("2026-03-08T07:00:30Z"))).toBe(false);
    expect(isScheduledSendDue(lost, at("2026-03-08T07:01:00Z"))).toBe(false);
    expect(missedSendWindow(lost, at("2026-03-08T07:01:00Z"))).toBe(true);
  });

  it("② 재시도 마감이 없는 시각 안(02:30) — 01:58 실패는 마지막 시도다(5분 뒤 03:03 은 마감 뒤)", () => {
    const late = job({ retryUntil: "02:30", sendTime: "01:50", timeZone: NY });
    expect(isPastRetryDeadline(late, at("2026-03-08T06:58:00Z"))).toBe(true); // 01:58 EST
    expect(isPastRetryDeadline(late, at("2026-03-08T06:55:00Z"))).toBe(false); // 01:55 EST → 03:00 EDT 는 창 안
    expect(isScheduledSendDue(late, at("2026-03-08T07:00:00Z"))).toBe(true);
    expect(isScheduledSendDue(late, at("2026-03-08T07:03:00Z"))).toBe(false);
  });

  // 2026-11-01 02:00 EDT → 01:00 EST. 첫 01:30(EDT) = UTC 05:30, 둘째 01:30(EST) = UTC 06:30.
  it("③ 첫 번째 창(01:30~01:40)을 놓친 날 — 두 번째 01:30 에 보내지 않고, 다음 날 깰 시각을 「지금」으로 고쳐 쓰지 않는다", () => {
    const fall = wake({ nextWakeAt: "2026-11-02T06:30:00.000Z", retryUntil: "01:40", sendTime: "01:30" });
    const second = at("2026-11-01T06:30:00Z");
    expect(isScheduledSendDue(fall, at("2026-11-01T05:30:00Z"))).toBe(true);
    expect(isScheduledSendDue(fall, second)).toBe(false);
    expect(nextScheduledSend(fall, second)?.toISOString()).toBe("2026-11-02T06:30:00.000Z");
    expect(staleNextWake(fall, second)).toBeNull();
    // 놓친 창은 첫 번째 것 — 깨기로 한 시각이 그 안이었으면 놓친 날.
    expect(missedSendWindow({ ...fall, nextWakeAt: "2026-11-01T05:35:00.000Z" }, at("2026-11-01T05:41:00Z"))).toBe(true);
  });

  it("④ 창이 겹치는 한 시간을 덮으면(01:30~02:30) 두 번째 01:00 은 창 안 — 지난 시각을 돌려주지 않는다", () => {
    const fall = job({ retryUntil: "02:30", sendTime: "01:30", timeZone: NY });
    const now = at("2026-11-01T06:00:00Z"); // 두 번째 01:00(EST)
    expect(nextScheduledSend(fall, now)?.toISOString()).toBe(now.toISOString());
    expect(isScheduledSendDue(fall, now)).toBe(true);
    expect(isScheduledSendDue(fall, at("2026-11-01T05:29:00Z"))).toBe(false); // 첫 01:29
    expect(isScheduledSendDue(fall, at("2026-11-01T07:30:00Z"))).toBe(true); // 02:30 EST
    expect(isScheduledSendDue(fall, at("2026-11-01T07:31:00Z"))).toBe(false);
  });

  it("도쿄 — 벽시계 분으로 보던 예전 판정과 한 해 내내 같다", () => {
    const tokyo = { ...job({ retryUntil: "09:00", sendTime: "06:30" }), nextWakeAt: null as string | null, recheckUntil: null };
    for (let t = Date.parse("2026-01-01T00:00:17Z"); t < Date.parse("2027-01-01T00:00:00Z"); t += 37 * 60_000 + 11_000) {
      const now = new Date(t);
      const minutes = zonedClock(now, TOKYO).minutes;
      const date = zonedClock(now, TOKYO).date;
      expect(isScheduledSendDue(tokyo, now)).toBe(minutes >= 390 && minutes <= 540);
      expect(isPastRetryDeadline(tokyo, now)).toBe(minutes + 5 > 540);
      const wakeAt = new Date(t - 20 * 60_000);
      const wakeClock = zonedClock(wakeAt, TOKYO);
      expect(missedSendWindow({ ...tokyo, nextWakeAt: wakeAt.toISOString() }, now)).toBe(
        minutes > 540 && wakeClock.date === date && wakeClock.minutes >= 390 && wakeClock.minutes <= 540,
      );
      const next = nextScheduledSend(tokyo, now)!.getTime();
      const todaySend = Date.parse(`${date}T06:30:00+09:00`);
      expect(next).toBe(minutes < 390 ? todaySend : minutes <= 540 ? t : todaySend + 86_400_000);
    }
  }, 60_000); // 한 해를 약 1만 4천 번 비교한다 — 느린 CI 에서 기본 5초를 넘긴다(2026-12-22).
});

describe("보낸 뒤 확인 마감(recheckUntil) — 순간으로 견준다", () => {
  const sent = ({ recheckUntil, ...over }: Partial<ScheduleInput> & { recheckUntil: string | null }) => ({ ...job({ timeZone: LA, ...over }), recheckEveryMinutes: 10, recheckUntil });
  const recheckAt = (now: Date) => new Date(now.getTime() + 10 * 60_000).toISOString();

  // 2026-11-01 02:00 PDT → 01:00 PST. 마감 01:30 은 앞의 것(PDT = UTC 08:30).
  it("끝나는 날: 마감 01:30(앞의 것)이 지나면, 시계가 다시 01:10 이 돼도 확인을 다시 열지 않는다", () => {
    const fall = sent({ lastDoneOn: "2026-11-01", recheckUntil: "01:30", retryUntil: "00:40", sendTime: "00:30" });
    const tomorrow = "2026-11-02T08:30:00.000Z"; // 11/2 00:30 PST
    expect(computeNextWake(fall, at("2026-11-01T08:10:00Z"))?.toISOString()).toBe(recheckAt(at("2026-11-01T08:10:00Z"))); // 첫 01:10 PDT — 마감 전
    expect(computeNextWake(fall, at("2026-11-01T08:29:00Z"))?.toISOString()).toBe(recheckAt(at("2026-11-01T08:29:00Z")));
    expect(computeNextWake(fall, at("2026-11-01T08:30:00Z"))?.toISOString()).toBe(tomorrow); // 마감 순간
    expect(computeNextWake(fall, at("2026-11-01T09:10:00Z"))?.toISOString()).toBe(tomorrow); // 둘째 01:10 PST — 벽시계 분으로는 「마감 전」
    expect(computeNextWake(fall, at("2026-11-01T09:29:00Z"))?.toISOString()).toBe(tomorrow);
  });

  // 2026-03-08 02:00 PST → 03:00 PDT(= UTC 10:00). 마감 02:30 은 없는 시각 → 그 뒤 처음 오는 순간(03:00).
  it("시작일: 마감이 없는 시각(02:30)이면 03:00 이 되는 순간 닫힌다", () => {
    const spring = sent({ lastDoneOn: "2026-03-08", recheckUntil: "02:30", retryUntil: "00:40", sendTime: "00:30" });
    const tomorrow = "2026-03-09T07:30:00.000Z"; // 3/9 00:30 PDT
    expect(computeNextWake(spring, at("2026-03-08T09:59:00Z"))?.toISOString()).toBe(recheckAt(at("2026-03-08T09:59:00Z"))); // 01:59 PST
    expect(computeNextWake(spring, at("2026-03-08T10:00:00Z"))?.toISOString()).toBe(tomorrow); // 03:00 PDT
    // 전환 뒤의 마감(04:00 PDT = UTC 11:00)도 그 순간까지.
    const later = { ...spring, recheckUntil: "04:00" };
    expect(computeNextWake(later, at("2026-03-08T10:59:00Z"))?.toISOString()).toBe(recheckAt(at("2026-03-08T10:59:00Z")));
    expect(computeNextWake(later, at("2026-03-08T11:00:00Z"))?.toISOString()).toBe(tomorrow);
  });

  it("도쿄 · 서울 — 벽시계 분으로 보던 예전 판정과 한 해 내내 같다", () => {
    for (const timeZone of [TOKYO, SEOUL]) {
      for (const recheckUntil of ["00:00", "09:10", "18:00", "23:59"]) {
        const base = { ...job({ timeZone }), recheckEveryMinutes: 10, recheckUntil };
        for (let t = Date.parse("2026-01-01T00:00:17Z"); t < Date.parse("2027-01-01T00:00:00Z"); t += 97 * 60_000 + 11_000) {
          const now = new Date(t);
          const clock = zonedClock(now, timeZone);
          const [h, m] = recheckUntil.split(":").map(Number);
          const open = clock.minutes < h * 60 + m; // 고치기 전 식
          const tomorrowSend = Date.parse(`${clock.date}T06:30:00+09:00`) + 86_400_000;
          expect(computeNextWake({ ...base, lastDoneOn: clock.date }, now)?.getTime()).toBe(open ? t + 10 * 60_000 : tomorrowSend);
        }
      }
    }
  }, 60_000);
});

describe("저장된 「다음에 깰 시각」 맞추기(staleNextWake)", () => {
  const stored = (over: Partial<Parameters<typeof staleNextWake>[0]> = {}) => ({ ...job({ retryUntil: "10:00", sendTime: "08:00" }), nextWakeAt: null, recheckUntil: null, ...over });

  it("시간대가 그대로면 손대지 않는다", () => {
    // 도쿄 12/3 07:00 — 다음 발송 12/3 08:00 = UTC 12/2 23:00.
    expect(staleNextWake(stored({ nextWakeAt: "2026-12-02T23:00:00.000Z" }), at("2026-12-02T22:00:00Z"))).toBeNull();
    // 오늘 끝냈으면 내일 08:00.
    expect(staleNextWake(stored({ lastDoneOn: "2026-12-03", nextWakeAt: "2026-12-03T23:00:00.000Z" }), at("2026-12-03T03:00:00Z"))).toBeNull();
  });

  it("회사 시간대를 바꾼 뒤 — 옛 시간대의 발송 시각을 새 시간대의 것으로 고친다", () => {
    // 도쿄 08:00(UTC 23:00)으로 저장돼 있는데 회사가 LA 로 바뀜 → LA 12/2 08:00 PST = UTC 16:00.
    const fixed = staleNextWake(stored({ nextWakeAt: "2026-12-02T23:00:00.000Z", timeZone: LA }), at("2026-12-02T10:00:00Z"));
    expect(fixed?.nextWakeAt?.toISOString()).toBe("2026-12-02T16:00:00.000Z");
  });

  it("오늘(새 시간대 달력) 이미 끝낸 날은 다음 날로 — 같은 날 두 번 보내지 않는다", () => {
    // 도쿄 12/3 을 끝냄. LA 로 바뀐 뒤 LA 12/3 08:30(창 안)이어도 12/3 은 끝난 날.
    const now = at("2026-12-03T16:30:00Z");
    const moved = stored({ lastDoneOn: "2026-12-03", nextWakeAt: "2026-12-03T23:00:00.000Z", timeZone: LA });
    expect(isScheduledSendDue(moved, now)).toBe(false);
    expect(staleNextWake(moved, now)?.nextWakeAt?.toISOString()).toBe("2026-12-04T16:00:00.000Z");
  });

  it("재시도 5분 대기 · 보낸 뒤 확인 간격 같은 짧은 미룸은 그대로 둔다", () => {
    const now = at("2026-12-02T23:30:00Z"); // 도쿄 08:30(창 안)
    expect(staleNextWake(stored({ nextWakeAt: "2026-12-02T23:35:00.000Z" }), now)).toBeNull();
    expect(staleNextWake(stored({ lastDoneOn: "2026-12-03", nextWakeAt: "2026-12-02T23:50:00.000Z", recheckEveryMinutes: 20, recheckUntil: "12:00" }), now)).toBeNull();
  });

  it("꺼져 있거나 · 저장된 값이 없거나 · 이미 지났으면 손대지 않는다(틱의 보통 흐름)", () => {
    const now = at("2026-12-02T10:00:00Z");
    expect(staleNextWake(stored({ enabled: false, nextWakeAt: "2026-12-02T23:00:00.000Z", timeZone: LA }), now)).toBeNull();
    expect(staleNextWake(stored({ timeZone: LA }), now)).toBeNull();
    expect(staleNextWake(stored({ nextWakeAt: "2026-12-02T09:00:00.000Z", timeZone: LA }), now)).toBeNull();
  });

  it("고친 값은 computeNextWake 와 같다 · 놓친 창 판정도 새 시간대로", () => {
    const now = at("2026-12-02T10:00:00Z");
    const moved = stored({ nextWakeAt: "2026-12-02T23:00:00.000Z", timeZone: LA });
    expect(staleNextWake(moved, now)?.nextWakeAt?.toISOString()).toBe(computeNextWake(moved, now)?.toISOString());
    // LA 12/2 10:01 — 창(08:00~10:00) 직후, 깨기로 한 시각이 LA 창 안(09:55 PST = UTC 17:55).
    expect(missedSendWindow(stored({ nextWakeAt: "2026-12-02T17:55:00.000Z", timeZone: LA }), at("2026-12-02T18:01:00Z"))).toBe(true);
    expect(missedSendWindow(stored({ nextWakeAt: "2026-12-02T17:55:00.000Z" }), at("2026-12-02T18:01:00Z"))).toBe(false);
  });
});

function reservation(raw: Record<string, unknown>, partial: Partial<AutomationReservation> = {}): AutomationReservation {
  return {
    checkIn: "2026-10-20",
    checkOut: "2026-10-22",
    guestName: "Kim",
    id: `r-${JSON.stringify(raw)}`,
    lastKnownAmount: null,
    propertyName: "Sample House",
    raw,
    roomLabel: "201",
    status: "confirmed",
    updatedAt: "2026-10-05T10:00:00Z",
    ...partial,
  } as AutomationReservation;
}

describe("리포트 하루의 경계 — 회사 달력", () => {
  // UTC 10/5 15:30 = 도쿄 10/6 00:30 · LA 10/5 08:30.
  const booked = reservation({ bookingTime: "2026-10-05T15:30:00Z", price: 12000, referer: "Airbnb", status: "confirmed" });
  const stats = (timeZone: string, reportDate: string) =>
    computeDailyStats({
      buildingOrder: ["Sample House"],
      canonicalProperty: (name) => name,
      channels: ["airbnb", "booking"],
      excludedProperties: [],
      reportDate,
      reservations: [booked],
      timeZone,
    });

  it("같은 예약이 도쿄 회사는 10/6, LA 회사는 10/5 리포트에 들어간다", () => {
    expect(stats(TOKYO, "2026-10-05").totalNew).toBe(0);
    expect(stats(TOKYO, "2026-10-06").totalNew).toBe(1);
    expect(stats(LA, "2026-10-05").totalNew).toBe(1);
    expect(stats(LA, "2026-10-06").totalNew).toBe(0);
  });

  it("당일 예약 판정도 회사 달력", () => {
    const sameDay = reservation({ bookingTime: "2026-10-05T15:30:00Z", price: 1000, status: "new" }, { checkIn: "2026-10-05" });
    expect(isSameDayBooking(sameDay, "2026-10-05", LA)).toBe(true);
    expect(isSameDayBooking(sameDay, "2026-10-05", TOKYO)).toBe(false);
  });

  it("예약을 읽는 범위의 시작도 회사 시간대 자정", async () => {
    const seen: string[] = [];
    const client = () => {
      const node: Record<string, unknown> = {};
      for (const method of ["select", "eq", "in", "order", "range", "not", "neq", "is", "lt", "lte"]) node[method] = () => node;
      node.or = (filter: string) => (seen.push(filter), node);
      node.gte = (column: string, value: string) => (seen.push(`${column}.gte.${value}`), node);
      node.then = (resolve: (value: unknown) => void) => resolve({ data: [], error: null });
      return { from: () => node } as never;
    };
    await loadDailyReportReservations(client(), "org", "2026-10-05", TOKYO);
    const tokyo = seen.join("\n");
    seen.length = 0;
    await loadDailyReportReservations(client(), "org", "2026-10-05", LA);
    const la = seen.join("\n");
    // 지난달 말일 00:00(회사 시간대) — 도쿄는 고치기 전과 같은 글자, LA 는 그 회사의 자정(일광절약 중 -07:00).
    expect(tokyo).toContain("bookingTime.gte.2026-09-30T00:00:00+09:00");
    expect(tokyo).toContain("cancelTime.gte.2026-10-03T00:00:00+09:00");
    expect(la).toContain("bookingTime.gte.2026-09-30T00:00:00-07:00");
    expect(la).toContain("cancelTime.gte.2026-10-03T00:00:00-07:00");
  });
});

describe("경보 · 카드 문장의 시각 — 회사 시간대", () => {
  const copy = dictionaries.ko.automationMessages;
  const alert = { at: "2026-10-08T06:00:00Z", error: "", failedRooms: 2, key: "k", kind: "price_failed", requestedBy: "Kim" } as const;

  it("시스템 경보 — 도쿄 15:00 · LA 전날 23:00", () => {
    expect(buildHealthAlertText(copy, alert, "2026-10-08", TOKYO)).toContain("10/8(목) 15:00");
    expect(buildHealthAlertText(copy, alert, "2026-10-07", LA)).toContain("10/7(수) 23:00");
  });

  it("자동화 실패 문장은 대상 날짜를 그대로 적는다(시간대와 무관)", () => {
    const failure = { date: "2026-10-09", failed: 1, jobKey: "cleaning_list", kind: "send_failed", sent: 0 } as const;
    expect(buildFailureAlertText(copy, failure, "2026-10-09", LA)).toBe(buildFailureAlertText(copy, failure, "2026-10-09", TOKYO));
  });

  const card = (timeZone?: string) =>
    buildReservationAlertCard({
      copy,
      kind: "cancel",
      openUrl: null,
      propertyLabel: "Sample House",
      reservation: reservation({ bookId: "777", cancelTime: "2026-10-06T00:41:00Z", price: 86400, referer: "Airbnb" }, { status: "cancelled" }),
      roomLabel: "201",
      timeZone,
      today: "2026-10-06",
    });

  it("취소 카드 — 취소 시각은 회사 시간대로(도쿄는 지금과 같다)", () => {
    expect(card(TOKYO).context).toBe("Kim · 예약 777 · 취소 10/6(화) 09:41");
    expect(card(LA).context).toBe("Kim · 예약 777 · 취소 10/5(월) 17:41");
  });

  it("시간대 없이 그리는 미리보기만 취소 시각을 뺀다 — 추측한 시간대로 적지 않는다", () => {
    expect(card().context).toBe("Kim · 예약 777");
  });
});

describe("화면 글 — 서버가 준 회사 시간대로 적는다", () => {
  const w = dictionaries.ko.automation.white;
  const iso = "2026-10-05T21:30:00Z"; // 도쿄 10/6 06:30 · LA 10/5 14:30

  it("시각 · 날짜", () => {
    expect(hhmmOf(iso, TOKYO)).toBe("06:30");
    expect(hhmmOf(iso, LA)).toBe("14:30");
    expect(zonedDayOf(iso, TOKYO)).toBe("2026-10-06");
    expect(zonedDayOf(iso, LA)).toBe("2026-10-05");
    expect(runAtText(iso, TOKYO)).toBe("10/6 06:30");
    expect(runAtText(iso, LA)).toBe("10/5 14:30");
  });

  it("오늘 · 어제 · 내일 글", () => {
    expect(relWhen(iso, "2026-10-06", w, TOKYO)).toBe(w.todayAt.replace("{time}", "06:30"));
    expect(relWhen(iso, "2026-10-06", w, LA)).toBe(w.yesterdayAt.replace("{time}", "14:30"));
    expect(aheadWhen(new Date(iso), "2026-10-05", w, TOKYO)).toBe(w.tomorrowAt.replace("{time}", "06:30"));
    expect(aheadWhen(new Date(iso), "2026-10-05", w, LA)).toBe("14:30");
  });

  const view = (timeZone: string) =>
    ({
      ...defaultJobConfig("daily_report"),
      destinations: [],
      enabled: true,
      lastDoneOn: null,
      nextWakeAt: null,
      runs: [{ createdAt: iso, status: "sent" }],
      timeZone,
    }) as unknown as AutomationJobView;

  it("오늘 발송 줄 — 그 회사의 오늘에 속한 실행만, 그 회사 시각으로", () => {
    expect(todayRunPoints([view(TOKYO)], "2026-10-06", TOKYO).points.map((point) => point.time)).toEqual(["06:30"]);
    expect(todayRunPoints([view(LA)], "2026-10-06", LA).points).toEqual([]);
    expect(todayRunPoints([view(LA)], "2026-10-05", LA).points.map((point) => point.time)).toEqual(["14:30"]);
  });

  it("목록의 「다음 발송」 — job 이 들고 온 회사 시간대", () => {
    const copy = dictionaries.ko.automation;
    const now = at("2026-10-05T20:00:00Z"); // 도쿄 10/6 05:00 · LA 10/5 13:00
    expect(scheduleLineOf(view(TOKYO), copy, "2026-10-06", now)).toContain(w.todayAt.replace("{time}", "06:30"));
    expect(scheduleLineOf(view(LA), copy, "2026-10-05", now)).toContain(w.tomorrowAt ? "06:30" : "");
    expect(scheduleLineOf(view(LA), copy, "2026-10-05", now)).not.toContain(w.todayAt.replace("{time}", "06:30"));
  });
});

/** 「보내는 요일 + 시각」 한 줄 — 목록 · 상세 머리 · 켜기 확인 창이 같은 `whenLineOf` 를 쓴다(docs/product/36 「화면 — 관제실」). */
describe("whenLineOf", () => {
  it("매일 · 범위 · 하나씩 · 없음 — 세 언어", async () => {
    const { whenLineOf } = await import("@/components/admin/ops/automation-shared");
    const ko = dictionaries.ko.automation;
    const ja = dictionaries.ja.automation;
    const en = dictionaries.en.automation;
    expect(whenLineOf([1, 2, 3, 4, 5, 6, 7], "06:30", ko)).toBe("매일 06:30");
    expect(whenLineOf([1, 2, 3, 4, 5], "06:30", ko)).toBe("월~금 06:30");
    expect(whenLineOf([1, 3, 5], "06:30", ko)).toBe("월, 수, 금 06:30");
    expect(whenLineOf([], "06:30", ko)).toBe("보내는 요일 없음");
    expect(whenLineOf([1, 3, 5], "06:30", ja)).toBe("月・水・金 06:30");
    expect(whenLineOf([1, 2, 3, 4, 5], "06:30", en)).toBe("Mon–Fri 06:30");
    // 주 끝을 넘는 묶음(토 · 일 · 월)은 범위로 적지 않는다.
    expect(whenLineOf([6, 7, 1], "06:30", en)).toBe("Mon, Sat, Sun 06:30");
  });

  it("확인 창 꼴 — 매일은 예전 문구 그대로, 요일이 있으면 요일 문구", async () => {
    const { whenLineOf } = await import("@/components/admin/ops/automation-shared");
    const ko = dictionaries.ko.automation;
    expect(whenLineOf([1, 2, 3, 4, 5, 6, 7], "07:00", ko, "confirm")).toBe("매일 07:00 에");
    expect(whenLineOf([1, 2, 3, 4, 5], "07:00", ko, "confirm")).toBe("월~금 07:00 에");
    expect(whenLineOf([1, 2, 3, 4, 5], "07:00", dictionaries.en.automation, "confirm")).toBe("on Mon–Fri at 07:00");
  });
});
