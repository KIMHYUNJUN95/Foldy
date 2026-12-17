"use client";

import { useMinuteNow } from "@/components/shared/use-minute-now";
import type { GuestCountry } from "@/lib/guest-country";
import type { Dictionary } from "@/lib/i18n";
import { guestClockPlan, readGuestClock, type GuestClockPlan, type GuestClockReading } from "@/lib/world-clock";
import "./guest-local-time.css";

/**
 * 손님 현지 시각(2026-11-29) — 예약 상세(PC 패널 · 모바일 시트) · 손님 메시지 대화 머리 · 답장 칸 위 밤 안내.
 *
 * 도메인 계약: docs/product/47-guest-messaging.md 「손님 현지 시각」 · 33-calendar-write-features.md 「예약 상세」.
 * 한국 · 일본 · 모르는 나라 · 표에 없는 나라는 아무것도 그리지 않는다(`guestClockPlan` 이 `null`).
 * 시각은 붙은 뒤에만 채운다 — 그 전엔 같은 폭의 빈 자리(서버 · 브라우저 시각 차이로 hydration 이 어긋나지 않게).
 * 문구는 부모가 `copy`(= `dictionary.worldClock`)로 넘긴다 — 사전 전체를 클라이언트 번들에 싣지 않는다.
 */

export type WorldClockCopy = Dictionary["worldClock"];

export function hasGuestLocalTime(country: GuestCountry | null | undefined): boolean {
  return !!guestClockPlan(country?.code);
}

/** 예약 상세의 `countryCode` · `countrySource` 두 칸 → 한 값. */
export function guestCountryOf(detail: { countryCode: string | null; countrySource: GuestCountry["source"] | null }): GuestCountry | null {
  return detail.countryCode && detail.countrySource ? { code: detail.countryCode, source: detail.countrySource } : null;
}

/** 줄바꿈은 묶음 사이(「 · 」 뒤)에서만 — 「LA / 07:40」처럼 도시와 시각이 갈리지 않게 묶음 하나씩. */
function readingParts(reading: GuestClockReading, copy: WorldClockCopy): string[] {
  const dayNight = (night: boolean) => (night ? copy.night : copy.day);
  if (reading.kind === "single") return [`${reading.time} · ${dayNight(reading.isNight)}`];
  return reading.entries.map((entry) => `${copy.cities[entry.city]} ${entry.time} ${dayNight(entry.isNight)}`);
}

/** 붙기 전 빈 자리 — plan 모양 그대로(두 도시면 두 묶음), 붙은 뒤와 같은 폭 · 같은 줄바꿈. */
function holdParts(plan: GuestClockPlan, copy: WorldClockCopy): string[] {
  if (plan.kind === "single") return [`00:00 · ${copy.night}`];
  return plan.zones.map((zone) => `${copy.cities[zone.city]} 00:00 ${copy.night}`);
}

function Parts({ parts }: { parts: string[] }) {
  return parts.map((part, index) => (
    <span key={index}>
      {index > 0 ? " · " : null}
      <span className="glt__seg">{part}</span>
    </span>
  ));
}

/**
 * 「03:12 · 밤」(+ 「시드니 기준」 · 「전화번호로 추정」). `withLabel` 이면 앞에 「현지 시각」을 붙인 한 줄.
 */
export function GuestLocalTime({
  country,
  copy,
  withLabel = false,
  showSource = true,
  compact = false,
  className,
}: {
  country: GuestCountry | null | undefined;
  copy: WorldClockCopy;
  withLabel?: boolean;
  /** 바로 위 국가 줄이 이미 「전화번호로 추정」을 적는 자리(예약 상세)에서는 끈다. */
  showSource?: boolean;
  /** 대화 머리 칩 — 도시 하나 + 시각 + 낮/밤만. 전체 문구는 title 로 남긴다. */
  compact?: boolean;
  className?: string;
}) {
  const now = useMinuteNow();
  const plan = guestClockPlan(country?.code);
  if (!plan || !country) return null;
  const reading = now ? readGuestClock(plan, now) : null;
  const notes = [
    plan.kind === "single" && plan.basisCity ? copy.cityBasis.replace("{city}", copy.cities[plan.basisCity]) : null,
    showSource && country.source === "phone" ? copy.fromPhone : null,
    showSource && country.source === "language" ? copy.fromLanguage : null,
  ].filter((note): note is string => !!note);
  const parts = reading ? readingParts(reading, copy) : null;
  const text = parts ? parts.join(" · ") : null;
  const shownParts = parts && compact ? parts.slice(0, 1) : parts;
  const firstIsNight = reading ? (reading.kind === "single" ? reading.isNight : reading.entries[0]?.isNight) : false;

  return (
    <span
      className={`glt${className ? ` ${className}` : ""}`}
      data-night={compact && firstIsNight ? "" : undefined}
      title={text ? [text, ...notes].join(" · ") : undefined}>
      {withLabel && !compact ? <span className="glt__label">{copy.localTime} </span> : null}
      {shownParts ? (
        <span className="glt__time">
          <Parts parts={shownParts} />
        </span>
      ) : (
        // 붙기 전 — 같은 폭을 잡아 두기만(읽히지 않게).
        <span aria-hidden="true" className="glt__time glt__time--hold">
          <Parts parts={compact ? holdParts(plan, copy).slice(0, 1) : holdParts(plan, copy)} />
        </span>
      )}
      {(compact ? [] : notes).map((note) => (
        // 시각이 비어 있을 땐 설명도 같이 숨긴다 — 「전화번호로 추정」만 먼저 떠 있지 않게(자리는 잡는다).
        <span aria-hidden={text ? undefined : true} className={`glt__muted${text ? "" : " glt__time--hold"}`} key={note}>
          {" · "}
          {note}
        </span>
      ))}
    </span>
  );
}

/** 답장 칸 위 조용한 안내 — 손님 쪽이 밤일 때만(두 시각이면 둘 다 밤일 때). 보내기를 막지 않는다. */
export function GuestNightNotice({
  country,
  copy,
  className,
}: {
  country: GuestCountry | null | undefined;
  copy: WorldClockCopy;
  className?: string;
}) {
  const now = useMinuteNow();
  const plan = guestClockPlan(country?.code);
  if (!plan || !now) return null;
  const reading = readGuestClock(plan, now);
  if (!reading.isNight) return null;
  const time =
    reading.kind === "single"
      ? reading.time
      : reading.entries.map((entry) => `${copy.cities[entry.city]} ${entry.time}`).join(" · ");
  return <p className={`glt-night${className ? ` ${className}` : ""}`}>{copy.nightNotice.replace("{time}", time)}</p>;
}
