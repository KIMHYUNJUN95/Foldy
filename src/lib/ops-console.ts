/**
 * G5 운영자 콘솔(`/ops`) — 순수 규칙(서버 · 클라이언트 둘 다 가져다 씀). DB · 쿠키 없음.
 * 시각 글자 · 내 비상 접근 요청 상태 · 기간 · 안내 기간 표시. 설계: docs/engineering/17-appendix/17e-0G.md §8.
 *
 * 시각 원칙: 회사 쪽 기록(가입일 · 버그 받은 시각 · 연결 · 작업 · 스위치 기록)은 **그 회사 시간대 + 도시 이름**,
 * 운영자 본인 항목(내 요청 · Foldy 안내 기간)은 **운영자 기기 시간대**. 올해 날짜는 연도를 뺀다. 특정 도시를 기본값으로 박지 않는다.
 */

import { cityLabelForTimeZone, formatZonedClock, supportAccessEndsAt, supportAccessStatus, type SupportAccessStatus } from "@/lib/support-access";

export type OpsLocale = "ko" | "ja" | "en";

export function opsLocaleOf(value: string | null | undefined): OpsLocale {
  return value === "ja" || value === "en" ? value : "ko";
}

export function opsLocaleTag(locale: OpsLocale): string {
  return locale === "ko" ? "ko-KR" : locale === "ja" ? "ja-JP" : "en-US";
}

/** 회사 쪽 시각 — 「12월 14일 10:47 시드니」 꼴(오늘이면 시각만, 올해면 연도 생략). 시간대가 틀리면 기기 시간대 대신 null. */
export function formatOrgTime(
  iso: string | null | undefined,
  input: { timeZone: string; locale: OpsLocale; now: number; cities: Readonly<Record<string, string>>; template: string },
): string | null {
  try {
    const clock = formatZonedClock(iso, input.timeZone, opsLocaleTag(input.locale), input.now);
    if (!clock) return null;
    return input.template.replace("{time}", clock).replace("{city}", cityLabelForTimeZone(input.timeZone, input.cities));
  } catch {
    return null;
  }
}

/** 날짜만 — 「12월 14일」 / 올해가 아니면 「2025년 12월 14일」. `timeZone` 이 없으면 기기 시간대. */
export function formatOpsDate(iso: string | null | undefined, input: { locale: OpsLocale; now: number; timeZone?: string }): string | null {
  if (!iso) return null;
  const value = Date.parse(iso);
  if (Number.isNaN(value)) return null;
  try {
    const yearOf = (ms: number) =>
      new Intl.DateTimeFormat("en-CA", { timeZone: input.timeZone, year: "numeric" }).format(ms);
    const sameYear = yearOf(value) === yearOf(input.now);
    return new Intl.DateTimeFormat(
      opsLocaleTag(input.locale),
      sameYear
        ? { timeZone: input.timeZone, month: "short", day: "numeric" }
        : { timeZone: input.timeZone, year: "numeric", month: "short", day: "numeric" },
    ).format(value);
  } catch {
    return null;
  }
}

/** 기간 — 「12월 15일 – 12월 20일」(올해면 연도 생략, 기기 시간대). 한쪽이 깨지면 null. */
export function formatOpsDateRange(startIso: string, endIso: string, input: { locale: OpsLocale; now: number; timeZone?: string }): string | null {
  const start = formatOpsDate(startIso, input);
  const end = formatOpsDate(endIso, input);
  return start && end ? `${start} – ${end}` : null;
}

/** 내 요청 한 줄(ops_list_my_access_grants). */
export type OpsAccessGrantRow = {
  grant_id: string;
  organization_id: string;
  organization_name: string;
  status: string;
  display_status: string;
  reason: string;
  duration_hours: number;
  requested_at: string;
  decided_at: string | null;
  expires_at: string | null;
  revoked_at: string | null;
  decision_note: string | null;
};

/**
 * 화면 상태 5개 — 승인 대기 · 승인됨 · 거절됨 · 시간 끝남 · 어드민이 닫음. DB 가 `display_status='expired'` 로 이미 끝났다고
 * 알려 주면 그대로, 아니면 회사 쪽 화면과 같은 규칙(승인 + 기간이 지나면 시간 끝남)으로 다시 본다.
 */
export function opsAccessStatus(row: OpsAccessGrantRow, now: number): SupportAccessStatus {
  if (row.display_status === "expired") return "expired";
  return supportAccessStatus(
    {
      status: row.status as SupportAccessStatus,
      decided_at: row.decided_at,
      expires_at: row.expires_at,
      duration_hours: row.duration_hours,
    },
    now,
  );
}

/** 「끝」 = 승인 + 기간(어드민이 먼저 닫았으면 닫은 시각). 승인 전 · 거절은 null. */
export function opsAccessEndsAt(row: OpsAccessGrantRow): number | null {
  if (row.status === "requested" || row.status === "denied" || !row.decided_at) return null;
  const decided = Date.parse(row.decided_at);
  const ends = Number.isNaN(decided)
    ? supportAccessEndsAt({ decided_at: row.decided_at, expires_at: row.expires_at, duration_hours: row.duration_hours })
    : decided + row.duration_hours * 3_600_000;
  const revoked = row.revoked_at ? Date.parse(row.revoked_at) : Number.NaN;
  if (!Number.isNaN(revoked) && (ends === null || revoked < ends)) return revoked;
  return ends;
}

/** 「보기」 단추 — 승인되고 아직 안 끝난 요청만. */
export function canStartSupportView(row: OpsAccessGrantRow, now: number): boolean {
  return opsAccessStatus(row, now) === "approved";
}

export const OPS_ACCESS_HOURS_MIN = 1;
export const OPS_ACCESS_HOURS_MAX = 24;
export const OPS_ACCESS_HOURS_DEFAULT = 4;
export const OPS_ACCESS_REASON_MAX = 500;

/** 시간대 짧은 꼴 — 「시드니 · GMT+11」(오프셋을 못 구하면 도시만). 회사 목록 칸. */
export function opsTimeZoneShort(timeZone: string, cities: Readonly<Record<string, string>>, now: number): string {
  const offset = timeZoneOffsetLabel(timeZone, now);
  const city = cityLabelForTimeZone(timeZone, cities);
  return offset ? `${city} · ${offset}` : city;
}

/** 시간대 고르기 줄 — 「시드니 · Australia/Sydney (GMT+11)」. 도시 이름 · IANA 이름 둘 다로 찾을 수 있게. */
export function opsTimeZoneOption(timeZone: string, cities: Readonly<Record<string, string>>, now: number): string {
  const offset = timeZoneOffsetLabel(timeZone, now);
  const city = cityLabelForTimeZone(timeZone, cities);
  const tail = offset ? `${timeZone} (${offset})` : timeZone;
  return city === timeZone ? tail : `${city} · ${tail}`;
}

function timeZoneOffsetLabel(timeZone: string, now: number): string {
  try {
    return (
      new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "shortOffset" }).formatToParts(now).find((p) => p.type === "timeZoneName")?.value ?? ""
    );
  } catch {
    return "";
  }
}

/** 통화 한 줄 — 「$ AUD」(기호가 코드와 같으면 코드만). */
export function opsCurrencyShort(code: string, locale: OpsLocale): string {
  const symbol = currencySymbol(code, locale);
  // 「¤」는 기호가 없는 통화의 자리표시라 코드만.
  return symbol && symbol !== code && symbol !== "¤" ? `${symbol} ${code}` : code;
}

/** 통화 고르기 줄 — 「$ AUD · 오스트레일리아 달러」(이름으로 찾을 수 있게). */
export function opsCurrencyOption(code: string, locale: OpsLocale): string {
  let name = "";
  try {
    name = new Intl.DisplayNames([opsLocaleTag(locale)], { type: "currency" }).of(code) ?? "";
  } catch {
    name = "";
  }
  const short = opsCurrencyShort(code, locale);
  return name && name !== code ? `${short} · ${name}` : short;
}

function currencySymbol(code: string, locale: OpsLocale): string {
  try {
    return (
      new Intl.NumberFormat(opsLocaleTag(locale), { style: "currency", currency: code, currencyDisplay: "narrowSymbol" })
        .formatToParts(0)
        .find((p) => p.type === "currency")?.value ?? ""
    );
  } catch {
    return "";
  }
}

/** 안내 기간 상태 — 지금 보임 · 예정 · 끝남. */
export function opsNoticePhase(startsAt: string, endsAt: string, now: number): "active" | "scheduled" | "ended" {
  const start = Date.parse(startsAt);
  const end = Date.parse(endsAt);
  if (Number.isFinite(end) && end <= now) return "ended";
  if (Number.isFinite(start) && start > now) return "scheduled";
  return "active";
}
