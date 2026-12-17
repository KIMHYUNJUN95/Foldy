"use client";

/**
 * 출근 전 화면 — 「이른 출근 막기」를 켠 회사에서만(24 · 시안 M1 「고리 있는 안」).
 * 여는 시각 전에는 남은 시간 고리와 잠긴 버튼, 때가 되면 새로고침 없이 원래 출근 버튼으로 바뀐다.
 * 서버가 출근할 때 다시 판정하므로(`submitAttendanceScan`) 이 화면은 안내다.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AIc, AttIcon } from "./att-icons";
import { clockInGateView, gateClock, nextGateTick, shouldRefreshGate, type ClockInGate, type ClockInGateView, type GateClock } from "./clock-in-gate";
import { dayStartSourceLabel, minutesText } from "./day-start-copy";
import { clockInOpensAt, dayMinutesLabel } from "@/lib/attendance-first-start";
import type { Dictionary } from "@/lib/i18n";

type AttendanceCopy = Dictionary["attendance"];

const RADIUS = 110;
const CIRC = 2 * Math.PI * RADIUS;

/** 이 탭에서 마지막으로 잰 서버 시계. effect 에서만 쓴다(서버 렌더 · 첫 hydration 에서는 늘 null). */
let knownClock: GateClock | null = null;

function gateNow(gate: ClockInGate): number {
  return Date.now() + gateClock(gate, knownClock, Date.now()).offset;
}

/** 서버 시각 기준의 「지금」. 첫 hydration 은 서버가 준 시각 그대로, 복원된 옛 화면은 앞서 잰 시계로 센다. */
export function useServerNow(gate: ClockInGate): number {
  const router = useRouter();
  const [now, setNow] = useState(() => ({ at: knownClock ? gateNow(gate) : Date.parse(gate.nowIso), gate }));

  useEffect(() => {
    const clock = gateClock(gate, knownClock, Date.now());
    knownClock = clock;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let triedAt = -Infinity;
    const tick = (returned: boolean) => {
      clearTimeout(timer);
      const at = Date.now() + clock.offset;
      setNow({ at, gate });
      // 가려졌거나 오프라인이면 건너뛴다 — 다시 보이거나 연결될 때 받는다.
      const reachable = document.visibilityState === "visible" && navigator.onLine !== false;
      if (reachable && shouldRefreshGate(gate, at, Date.now() - triedAt, returned)) {
        triedAt = Date.now();
        router.refresh();
      }
      timer = setTimeout(() => tick(false), nextGateTick(gate, at) + 15);
    };
    const onReturn = () => {
      if (document.visibilityState === "visible") tick(true);
    };
    timer = setTimeout(() => tick(true), 0);
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("online", onReturn);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("online", onReturn);
    };
  }, [gate, router]);

  // 새 gate 를 막 받은 렌더에서는 예전 값 대신 새 서버 시각을 쓴다(더 옛 gate 면 세던 시각 그대로).
  return now.gate !== gate && Date.parse(gate.nowIso) > Date.parse(now.gate.nowIso) ? Date.parse(gate.nowIso) : now.at;
}

export function ClockInGatePanel({ gate, copy, idleRing }: { gate: ClockInGate; copy: AttendanceCopy; idleRing: ReactNode }) {
  const router = useRouter();
  const view = clockInGateView(gate, useServerNow(gate));
  // 이 화면에서 잠긴 것을 본 뒤에 열렸을 때만 전환 · 안내를 한다(처음부터 열려 있으면 조용히). 날이 바뀌면 처음부터.
  const [sawLocked, setSawLocked] = useState(view.phase === "locked");
  if (view.phase !== "open" && sawLocked !== (view.phase === "locked")) setSawLocked(view.phase === "locked");
  return (
    <ClockInGateBody
      view={view}
      justOpened={view.phase === "open" && sawLocked}
      gate={gate}
      copy={copy}
      idleRing={idleRing}
      onRecheck={() => router.refresh()}
    />
  );
}

export function ClockInGateBody({
  view,
  justOpened,
  gate,
  copy,
  idleRing,
  onRecheck,
}: {
  view: ClockInGateView;
  justOpened: boolean;
  gate: ClockInGate;
  copy: AttendanceCopy;
  idleRing: ReactNode;
  onRecheck?: () => void;
}) {
  const linkRef = useRef<HTMLAnchorElement>(null);
  const hadFocus = useRef(false);
  const locked = view.phase === "locked";
  // 잠긴 버튼에 초점이 있던 채로 열리면 새 출근 버튼으로 옮긴다(초점이 화면 맨 앞으로 튀지 않게).
  useEffect(() => {
    if (!locked && hadFocus.current) linkRef.current?.focus({ preventScroll: true });
    hadFocus.current = false;
  }, [locked]);

  // 날이 끝났다 — 어제 기준으로 늦음 · 열림을 말하지 않고, 새 기준이 올 때까지 다시 확인만 둔다.
  if (view.phase === "expired") {
    return (
      <div className="cgate">
        <div className="cgate__ring">{idleRing}</div>
        <button type="button" className="clockbtn cgate__lock is-recheck" onClick={onRecheck}>
          {copy.gateRecheck}
        </button>
        <div className="cgate__note">
          <p role="status">{copy.gateDayOver}</p>
        </div>
      </div>
    );
  }

  return (
    <div className={`cgate${justOpened ? " is-opened" : ""}`}>
      {locked ? <LeftRing view={view} copy={copy} /> : <div className="cgate__ring">{idleRing}</div>}
      {locked ? (
        <button
          type="button"
          aria-disabled="true"
          data-press="off"
          className="clockbtn cgate__lock"
          onFocus={() => (hadFocus.current = true)}
          onBlur={() => (hadFocus.current = false)}
        >
          <AIc>{AttIcon.lock}</AIc>
          <span>{copy.gateLockedButton.replace("{time}", dayMinutesLabel(clockInOpensAt(gate.startMinutes, gate.openMinutes)))}</span>
        </button>
      ) : (
        <Link ref={linkRef} href="/mobile/attendance/capture" className="clockbtn clockbtn--in">
          <AIc>{AttIcon.qr}</AIc>
          {copy.clockIn}
        </Link>
      )}
      {/* 기준 시각은 그날 첫 출근에만 뜻이 있다. */}
      {gate.firstShift ? null : (
        <div className="cgate__note">
          <p className="cgate__start">
            <span>{copy.gateStartsAt.replace("{time}", dayMinutesLabel(gate.startMinutes))}</span>
            <span className="cgate__src">{dayStartSourceLabel(gate.source, copy)}</span>
          </p>
          {locked ? (
            <p>{gate.openMinutes > 0 ? copy.gateOpensBefore.replace("{n}", String(gate.openMinutes)) : copy.gateOpensAtStart}</p>
          ) : view.lateMinutes > 0 ? (
            <>
              <p className="cgate__late">{copy.gateLate.replace("{left}", minutesText(view.lateMinutes, copy))}</p>
              <p>{copy.gateLateHint.replace("{left}", minutesText(view.lateMinutes, copy))}</p>
            </>
          ) : null}
        </div>
      )}
      {/* 숫자는 매초 바뀌어 읽히면 방해가 된다 — 열리는 순간만 한 번 알린다. */}
      <p className="sr-only" role="status">
        {justOpened ? copy.gateNowOpen : ""}
      </p>
    </div>
  );
}

function LeftRing({ view, copy }: { view: Extract<ClockInGateView, { phase: "locked" }>; copy: AttendanceCopy }) {
  const { left } = view;
  const parts: [number, string][] =
    left.unit === "second"
      ? [[left.seconds, copy.gateUnitSecond]]
      : [
          ...(left.hours > 0 ? [[left.hours, copy.startUnitHour] as [number, string]] : []),
          ...(left.minutes > 0 ? [[left.minutes, copy.startUnitMinute] as [number, string]] : []),
        ];
  return (
    <div className="hero" aria-hidden="true">
      <div className="att-ring">
        <svg width="240" height="240" viewBox="0 0 240 240">
          <circle className="ring__track" cx="120" cy="120" r={RADIUS} />
          <circle className="ring__prog open cgate__arc" cx="120" cy="120" r={RADIUS} strokeDasharray={CIRC} strokeDashoffset={CIRC * (1 - view.pct)} />
        </svg>
        <div className="ring__center">
          <span className="ring__big cgate__num">
            {parts.map(([n, unit]) => (
              <span key={unit}>
                {n}
                <span className="cgate__unit">{unit}</span>
              </span>
            ))}
          </span>
          <span className="ring__lbl">{copy.gateUntilOpen}</span>
        </div>
      </div>
    </div>
  );
}
