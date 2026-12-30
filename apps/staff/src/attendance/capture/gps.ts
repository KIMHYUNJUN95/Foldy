// 찍는 순간의 위치 하나 — 권한 · 서비스 · 8초 제한 · 10초 안의 값. 순수 로직(네이티브 호출은 `native.ts` 가 넣는다).
//
//  - 백그라운드 위치는 쓰지 않는다. 화면을 떠나거나 다시 시작하면 `cancel` 로 위치 받기를 멈춘다.
//  - 시간 제한은 권한 창에 답한 뒤부터 센다.
//  - 계속 받기(`watch`)와 직접 묻기(`current`)를 함께 쓴다 — 움직이지 않는 기기는 `watch` 가 옛 값 하나만 주고 조용할 수 있다.
//  - 위치의 나이는 단조 시계로 센다. 기기 시계가 틀려도 새로 받은 위치는 버리지 않는다.
//  - 정확한 값(100m 안)이 오면 바로 쓰고, 아니면 제한 시간까지 가장 나은 것을 쓴다. 판정은 서버가 한다.
import type { AppAttendancePunchRequest } from '../../core/contract';

export const GPS_LIMIT_MS = 8_000;
export const GPS_MAX_AGE_MS = 10_000;
/** 살려 둔 동안 이만큼 새 값이 없으면 지금 위치를 직접 묻는다. */
export const GPS_REFRESH_MS = 4_000;
/** 이보다 오차가 크면 서버가 믿지 않는다(웹 `ATTENDANCE_GPS_MAX_ACCURACY_METERS` — 시험이 견준다). */
export const GPS_GOOD_METERS = 100;

export type PunchLocation = NonNullable<AppAttendancePunchRequest['location']>;
/** `blocked` = 앱에서 더 물을 수 없음 · `off` = 기기의 위치 서비스가 꺼짐 · `coarse` = 대략적 위치만 허용. */
export type FixState = 'ok' | 'coarse' | 'denied' | 'blocked' | 'off' | 'unavailable';
export type GpsState = 'pending' | FixState;
export type Fix = { state: FixState; location: PunchLocation | null };

export type Reading = { latitude: number; longitude: number; accuracy: number | null; timestamp: number };
export type LocationPort = {
  servicesOn: () => Promise<boolean>;
  /** `ask` 면 필요할 때 권한 창을 띄운다. */
  permission: (ask: boolean) => Promise<{ granted: boolean; canAskAgain: boolean; coarse: boolean }>;
  /** 기기가 이미 아는 위치 — 없으면 null. */
  last: () => Promise<Reading | null>;
  /** 지금 위치를 한 번 직접 묻는다. `fresh` = 새로 잰 값이라고 OS 가 보장한다(적힌 시각을 견주지 않아도 된다). */
  current: () => Promise<{ reading: Reading; fresh: boolean }>;
  /** 위치 받기를 시작한다. 돌려준 함수로 멈춘다. */
  watch: (onReading: (reading: Reading) => void, onError: () => void) => () => void;
};
export type LocatorDeps = {
  port: LocationPort;
  /** 벽시계(ms) — 캐시일 수 있는 위치에 적힌 시각과 견준다. 기기 시계는 틀릴 수 있어 새로 받은 값에는 쓰지 않는다. */
  wall: () => number;
  /** 단조 시계(ms) — 받은 뒤 지난 시간을 센다. */
  mono: () => number;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
};
/**
 * `result` = 처음 받은 위치. 받은 뒤에도 `cancel` 까지 위치를 살려 둔다 — `ready` 면 `take` 가 바로 답하고, 낡았으면 새 값을 8초까지 기다린다.
 * 취소하면 모두 null 이다.
 */
export type LocationAttempt = { result: Promise<Fix | null>; ready: () => boolean; take: () => Promise<Fix | null>; cancel: () => void };

const inRange = (value: number, limit: number) => Number.isFinite(value) && Math.abs(value) <= limit;

/** 계약에 맞는 위치. 오차를 모르거나 음수(iOS 의 「모름」)면 null. 좌표가 틀리면 전체가 null. */
export function locationOf({ latitude, longitude, accuracy }: Reading): PunchLocation | null {
  if (!inRange(latitude, 90) || !inRange(longitude, 180)) return null;
  return { latitude, longitude, accuracy: accuracy !== null && Number.isFinite(accuracy) && accuracy >= 0 ? accuracy : null };
}

const good = (location: PunchLocation) => location.accuracy !== null && location.accuracy <= GPS_GOOD_METERS;

/** 서버에 적을 위치 칸 — 위치가 없으면 까닭이 있다(계약). */
export function gpsFields(fix: Fix): Pick<AppAttendancePunchRequest, 'location' | 'gpsError'> {
  if (fix.location) return { location: fix.location, gpsError: null };
  return { location: null, gpsError: fix.state === 'denied' || fix.state === 'blocked' ? 'denied' : 'unavailable' };
}

/** 잇달아 온 두 값의 사이가 이보다 짧으면 견줄 수 없다 — 들고 있던 값을 한꺼번에 준 것일 수 있다. */
const PACE_MIN_MS = 200;

export function createLocator({ port, wall, mono, setTimer, clearTimer }: LocatorDeps) {
  /** 위치를 켜고 끄기까지 한 번 — 여럿이 기다리지 않는다(처음 한 번, 찍을 때 한 번). */
  function openSession(coarse: boolean) {
    const state = coarse ? 'coarse' : 'ok';
    let best: { location: PunchLocation; bornAt: number } | null = null;
    /** 위치에 적힌 시각 → 단조 시계. 새 값이라고 확인된 뒤에만 안다. */
    let offset: number | null = null;
    let previous: { stamp: number; at: number } | null = null;
    let unwatch: () => void = () => undefined;
    let watching = true;
    let asking = false;
    let closed = false;
    let beat: unknown = null;
    let waiter: { done: (fix: Fix) => void; timer: unknown } | null = null;

    const ageOf = (item: { bornAt: number }) => mono() - item.bornAt;
    const usable = () => (best && ageOf(best) <= GPS_MAX_AGE_MS ? best.location : null);

    function settle() {
      if (!waiter) return;
      const { done, timer } = waiter;
      waiter = null;
      clearTimer(timer);
      const location = usable();
      done(location ? { state, location } : { state: 'unavailable', location: null });
    }

    function take(reading: Reading, age: number) {
      const location = locationOf(reading);
      if (!location) return;
      if (good(location) || !usable() || (location.accuracy ?? Infinity) <= (best?.location.accuracy ?? Infinity)) best = { location, bornAt: mono() - age };
      // 대략적 위치는 기다려도 나아지지 않는다.
      if (coarse || good(location)) settle();
    }

    /**
     * 잰 지 얼마나 됐는가. 모르거나 오래됐으면 null. 적힌 시각이 기기 시계와 가까우면 그대로 믿고, 아니면(시계가 틀렸거나 옛 값)
     * **적힌 시각이 실제로 흐른 만큼 나아갔을 때만** 새 값으로 본다 — 옛 값은 몇 개가 잇달아 와도 그렇지 않다.
     */
    function ageOfReading({ timestamp }: Reading): number | null {
      const now = mono();
      if (previous && offset === null) {
        const [stamped, passed] = [timestamp - previous.stamp, now - previous.at];
        if (passed >= PACE_MIN_MS && stamped >= passed / 2 && stamped <= passed * 2) offset = now - timestamp;
      }
      if (previous?.stamp !== timestamp) previous = { stamp: timestamp, at: now };
      if (offset !== null) {
        const age = now - (timestamp + offset);
        if (Math.abs(age) <= GPS_MAX_AGE_MS) return Math.max(0, age);
        // 그 사이 기기 시계가 바뀌었을 수 있다 — 처음부터 다시 견준다.
        if (age < 0) offset = null;
        return null;
      }
      const age = wall() - timestamp;
      return Math.abs(age) <= GPS_MAX_AGE_MS ? Math.max(0, age) : null;
    }

    function receive(reading: Reading, fresh = false) {
      if (closed) return;
      if (fresh) offset = mono() - reading.timestamp;
      const age = ageOfReading(reading);
      if (age !== null) take(reading, age);
    }

    /** 둘 다 실패했으면 더 기다릴 것이 없다. */
    const giveUp = () => {
      if (!watching && !asking) settle();
    };

    /** 지금 위치를 직접 묻는다 — 멈출 수 없는 호출이라 늦은 답은 `closed` 로 버린다. */
    function ask() {
      if (closed || asking) return;
      asking = true;
      void port
        .current()
        .then(({ reading, fresh }) => receive(reading, fresh))
        .catch(() => undefined)
        .then(() => {
          asking = false;
          giveUp();
        });
    }

    function keep() {
      beat = setTimer(() => {
        if (!best || ageOf(best) >= GPS_REFRESH_MS) ask();
        keep();
      }, GPS_REFRESH_MS);
    }

    const next = () =>
      new Promise<Fix>((done) => {
        waiter = { done, timer: setTimer(settle, GPS_LIMIT_MS) };
      });

    return {
      first(): Promise<Fix> {
        const fix = next();
        void port
          .last()
          .catch(() => null)
          .then((known) => {
            if (closed) return;
            if (known) receive(known);
            unwatch = port.watch(receive, () => {
              watching = false;
              giveUp();
            });
            ask();
            keep();
          });
        return fix;
      },
      ready: () => !closed && usable() !== null,
      take(): Promise<Fix> {
        const location = usable();
        if (location) return Promise.resolve({ state, location });
        const fix = next();
        ask();
        return fix;
      },
      close() {
        if (closed) return;
        closed = true;
        if (waiter) clearTimer(waiter.timer);
        waiter = null;
        clearTimer(beat);
        unwatch();
        best = null;
      },
    };
  }

  return function locate(ask: boolean): LocationAttempt {
    let ended = false;
    let session: ReturnType<typeof openSession> | null = null;
    let release: () => void = () => undefined;
    const cancelled = new Promise<null>((resolve) => (release = () => resolve(null)));

    const run = async (): Promise<Fix | null> => {
      try {
        // 서비스가 꺼져 있으면 iOS 는 권한도 거절로 답한다 — 까닭을 바로 알리려고 먼저 본다.
        if (!(await port.servicesOn().catch(() => true))) return { state: 'off', location: null };
        if (ended) return null;
        const { granted, canAskAgain, coarse } = await port.permission(ask);
        if (ended) return null;
        if (!granted) return { state: canAskAgain ? 'denied' : 'blocked', location: null };
        session = openSession(coarse);
        const fix = await session.first();
        if (!fix.location) session.close();
        return fix;
      } catch {
        session?.close();
        return { state: 'unavailable', location: null };
      }
    };
    return {
      result: Promise.race([run(), cancelled]),
      ready: () => session?.ready() ?? false,
      take: () => (ended || !session ? Promise.resolve(null) : Promise.race([session.take(), cancelled])),
      cancel() {
        if (ended) return;
        ended = true;
        session?.close();
        release();
      },
    };
  };
}
export type Locate = ReturnType<typeof createLocator>;
