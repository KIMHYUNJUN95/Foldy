"use client";

/**
 * 정정 폼 — 요청한 출근 시각이 그날 기준보다 이르면 보이는 안내(24 「이른 출근 막기」 · 시안 M3).
 * 안내일 뿐이다: 조회가 실패하거나 꺼진 회사면 아무것도 그리지 않고, 보내기는 어느 경우에도 막지 않는다.
 */
import { useEffect, useState } from "react";
import { getCorrectionStartReference } from "@/app/mobile/attendance/actions";
import { dayMinutesLabel, earlyByMinutes } from "@/lib/attendance-first-start";
import type { Dictionary } from "@/lib/i18n";
import { settleAction } from "@/lib/settle-action";
import { AIc, AttIcon } from "./att-icons";
import { minutesText } from "./day-start-copy";

/** 날짜를 연달아 바꾸는 동안은 조회하지 않는다 — 서버 액션은 줄을 서서 실행돼 쌓이면 보내기가 늦어진다. */
const LOOKUP_DELAY = 300;

type Lookup = typeof getCorrectionStartReference;

/** 기준 시각을 읽어 `onStart` 로 넘긴다(꺼짐 · 실패 = null). 돌려준 함수를 부르면 늦게 온 응답을 버린다. */
export function lookupCorrectionStart(
  input: { sessionId: string | null; targetDate: string | null },
  lookup: Lookup,
  onStart: (startMinutes: number | null) => void,
): () => void {
  let live = true;
  void settleAction(() => lookup(input)).then((settled) => {
    if (!live) return;
    onStart(!settled.thrown && settled.value.ok ? (settled.value.start?.startMinutes ?? null) : null);
  });
  return () => {
    live = false;
  };
}

/** 고른 근무(또는 날짜)의 기준 시각(분). 날짜를 바꾸면 새 답이 올 때까지 null — 앞 날짜의 기준을 보이지 않는다. */
export function useCorrectionStart(sessionId: string | null, targetDate: string | null): number | null {
  const key = sessionId ?? targetDate ?? "";
  const [found, setFound] = useState<{ key: string; startMinutes: number | null } | null>(null);
  useEffect(() => {
    let cancel = () => {};
    const timer = setTimeout(() => {
      cancel = lookupCorrectionStart({ sessionId, targetDate }, getCorrectionStartReference, (startMinutes) => setFound({ key, startMinutes }));
    }, LOOKUP_DELAY);
    return () => {
      clearTimeout(timer);
      cancel();
    };
  }, [key, sessionId, targetDate]);
  return found?.key === key ? found.startMinutes : null;
}

export function EarlyStartNote({ startMinutes, inTime, originalInTime, copy }: {
  startMinutes: number | null;
  inTime: string;
  /** 고치기 전 출근 시각(새 기록은 null) — 그대로면 출근을 고치는 요청이 아니라 안내하지 않는다. */
  originalInTime: string | null;
  copy: Dictionary["attendance"];
}) {
  const time = /^(\d{1,2}):(\d{2})$/.exec(inTime);
  if (startMinutes === null || !time || inTime === originalInTime) return null;
  const early = earlyByMinutes(Number(time[1]) * 60 + Number(time[2]), startMinutes);
  if (early <= 0) return null;
  return (
    <div className="corrw-early" role="status">
      <AIc>{AttIcon.clock}</AIc>
      <p>
        <b>{copy.earlyStartBadge}</b>{" "}
        {copy.earlyStartNote.replace("{time}", dayMinutesLabel(startMinutes)).replace("{left}", minutesText(early, copy))}
      </p>
    </div>
  );
}
