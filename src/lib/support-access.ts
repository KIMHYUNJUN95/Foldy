/**
 * Foldy 지원 접근(0-G G5 회사 쪽 승인 화면) — 순수 규칙. 서버 · 클라이언트 · 시험이 같이 쓴다(`server-only` 없음).
 * 상태 · 시각 · 도시 이름 · 남은 시간 · 누가 승인할 수 있나. DB 는 같은 규칙을 함수(decide / revoke_platform_access)로 다시 지킨다.
 * 설계: docs/engineering/17-appendix/17e-0G.md §6-1 · §6-4.
 */

export const SUPPORT_ACCESS_NOTE_MAX = 500;

export type SupportAccessStatus = "requested" | "approved" | "denied" | "expired" | "revoked";

/** `org_support_access_grants(p_org)` 한 줄(DB 칸 이름 그대로). */
export type SupportAccessRow = {
  grant_id: string;
  operator_name: string | null;
  reason: string;
  status: string;
  /** DB 가 지금 시각으로 본 상태 — 답 없이 시간이 지난 요청 · 끝난 승인은 정리 작업 전이라도 `expired`(202701150101). */
  display_status: string;
  requested_at: string;
  decided_at: string | null;
  expires_at: string | null;
  revoked_at: string | null;
  duration_hours: number;
  decision_note: string | null;
};

/** 화면이 그리는 한 줄 — 시각은 서버가 회사 시간대로 이미 글자로 만들어 넘긴다(서버 · 클라이언트 그림이 어긋나지 않게). */
export type SupportAccessItem = {
  id: string;
  /** 운영자 이름. 비어 있으면 화면이 「Foldy 운영팀」 문구로. */
  operatorName: string | null;
  reason: string;
  status: SupportAccessStatus;
  durationHours: number;
  /** 거절 이유(있을 때만). */
  note: string | null;
  requestedAtText: string;
  approvedAtText: string | null;
  endsAtText: string | null;
};

export type SupportAccessView = {
  pending: SupportAccessItem[];
  open: SupportAccessItem[];
  history: SupportAccessItem[];
};

/** 어드민 단계(대표 · 전무)만 승인 · 거절 · 닫기. 플랫폼 운영자 · 지원 보기 세션은 멤버십 단계가 없어 늘 false. */
export function canManageSupportAccess(session: {
  user: { orgTier: string | null; platformOperator: boolean };
  supportMode: unknown;
}): boolean {
  return session.user.orgTier === "admin" && !session.user.platformOperator && !session.supportMode;
}

function ms(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const value = Date.parse(iso);
  return Number.isNaN(value) ? null : value;
}

/** 승인 + 기간 = 끝. DB 가 `expires_at` 을 채우지만 비었으면 같은 식으로 계산한다. */
export function supportAccessEndsAt(row: Pick<SupportAccessRow, "decided_at" | "expires_at" | "duration_hours">): number | null {
  const expires = ms(row.expires_at);
  if (expires !== null) return expires;
  const decided = ms(row.decided_at);
  return decided === null ? null : decided + row.duration_hours * 3_600_000;
}

/**
 * 화면 상태 5개. DB 가 `display_status='expired'` 라고 하면 그대로(요청이 언제 닫히는지는 DB 한 곳만 안다), 승인인데 끝 시각이 지났으면
 * 「시간 끝남」. 모르는 값은 닫힌 것으로(잘못 열려 보이는 것보다 낫다).
 */
export function supportAccessStatus(row: Pick<SupportAccessRow, "status" | "display_status" | "decided_at" | "expires_at" | "duration_hours">, now: number): SupportAccessStatus {
  if (row.display_status === "expired") return "expired";
  switch (row.status) {
    case "requested":
    case "denied":
    case "revoked":
    case "expired":
      return row.status;
    case "approved": {
      const ends = supportAccessEndsAt(row);
      return ends === null || ends <= now ? "expired" : "approved";
    }
    default:
      return "expired";
  }
}

/** 기록에 보여 줄 「끝」 시각 — 어드민이 먼저 닫았으면 닫은 시각. */
export function supportAccessShownEnd(row: SupportAccessRow): number | null {
  const ends = supportAccessEndsAt(row);
  const revoked = ms(row.revoked_at);
  if (revoked !== null && (ends === null || revoked < ends)) return revoked;
  return ends;
}

const TIME_ZONE_FALLBACK_PARTS = /[_]/g;

/** 시간대 → 도시 이름. 사전에 있으면 그 언어 이름, 없으면 IANA 마지막 마디(`America/Sao_Paulo` → `Sao Paulo`). */
export function cityLabelForTimeZone(timeZone: string, cities: Readonly<Record<string, string>>): string {
  const known = cities[timeZone];
  if (known) return known;
  const last = timeZone.split("/").pop() ?? timeZone;
  return last.replace(TIME_ZONE_FALLBACK_PARTS, " ");
}

function zonedParts(value: number, timeZone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" })
      .formatToParts(value)
      .map((p) => [p.type, p.value]),
  );
  return { year: Number(parts.year), key: `${parts.year}-${parts.month}-${parts.day}` };
}

/**
 * 그 회사 시간대의 벽시계 글자 — 오늘이면 「15:40」, 오늘이 아니면 날짜까지, 올해가 아니면 연도까지(올해 연도는 생략).
 * 24시간제(세 언어 공통). 도시 이름은 붙이지 않는다(`withCity` 가 붙인다).
 */
export function formatZonedClock(iso: string | null | undefined, timeZone: string, localeTag: string, now: number): string | null {
  const value = ms(iso);
  if (value === null) return null;
  const when = zonedParts(value, timeZone);
  const today = zonedParts(now, timeZone);
  const time = new Intl.DateTimeFormat(localeTag, { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(value);
  if (when.key === today.key) return time;
  const date = new Intl.DateTimeFormat(
    localeTag,
    when.year === today.year ? { timeZone, month: "short", day: "numeric" } : { timeZone, year: "numeric", month: "short", day: "numeric" },
  ).format(value);
  return `${date} ${time}`;
}

/** 「{time} {city}」 문구(언어마다 순서가 달라 사전의 틀 사용). */
export function withCity(template: string, time: string, city: string): string {
  return template.replace("{time}", time).replace("{city}", city);
}

export function localeTagOf(locale: string): string {
  return locale === "ko" ? "ko-KR" : locale === "ja" ? "ja-JP" : "en-US";
}

/** DB 줄 → 화면 줄. 시각은 회사 시간대 + 도시 이름으로 미리 글자로 만든다. */
export function toSupportAccessItem(
  row: SupportAccessRow,
  context: { now: number; timeZone: string; localeTag: string; cityTemplate: string; city: string },
): SupportAccessItem {
  const status = supportAccessStatus(row, context.now);
  const clock = (iso: string | null | number) => {
    const text = formatZonedClock(typeof iso === "number" ? new Date(iso).toISOString() : iso, context.timeZone, context.localeTag, context.now);
    return text === null ? null : withCity(context.cityTemplate, text, context.city);
  };
  const end = supportAccessShownEnd(row);
  const approved = status === "approved" || status === "expired" || status === "revoked";
  return {
    id: row.grant_id,
    operatorName: row.operator_name?.trim() ? row.operator_name.trim() : null,
    reason: row.reason,
    status,
    durationHours: row.duration_hours,
    note: row.decision_note?.trim() ? row.decision_note.trim() : null,
    requestedAtText: clock(row.requested_at) ?? "",
    approvedAtText: approved ? clock(row.decided_at) : null,
    endsAtText: approved && end !== null ? clock(end) : null,
  };
}

/** 세 칸으로 나눈다: 승인 대기(오래된 순) · 열린 접근(곧 끝나는 순) · 기록(최근 순). */
export function buildSupportAccessView(
  rows: readonly SupportAccessRow[],
  context: { now: number; timeZone: string; localeTag: string; cityTemplate: string; city: string },
): SupportAccessView {
  const sortable = rows.map((row) => ({ row, item: toSupportAccessItem(row, context) }));
  const requested = (r: SupportAccessRow) => ms(r.requested_at) ?? 0;
  const pending = sortable.filter((x) => x.item.status === "requested").sort((a, b) => requested(a.row) - requested(b.row));
  const open = sortable
    .filter((x) => x.item.status === "approved")
    .sort((a, b) => (supportAccessEndsAt(a.row) ?? 0) - (supportAccessEndsAt(b.row) ?? 0));
  const history = sortable
    .filter((x) => x.item.status !== "requested" && x.item.status !== "approved")
    .sort((a, b) => (ms(b.row.decided_at) ?? requested(b.row)) - (ms(a.row.decided_at) ?? requested(a.row)));
  return {
    pending: pending.map((x) => x.item),
    open: open.map((x) => x.item),
    history: history.map((x) => x.item),
  };
}

type RemainingCopy = { remainingHM: string; remainingH: string; remainingM: string; remainingLess: string };

/** 남은 시간 글자 — 「3시간 12분」 · 「40분」 · 「1분 미만」. 끝났으면 null. */
export function formatRemaining(endsAtMs: number, now: number, copy: RemainingCopy): string | null {
  const left = endsAtMs - now;
  if (left <= 0) return null;
  const totalMinutes = Math.floor(left / 60_000);
  if (totalMinutes < 1) return copy.remainingLess;
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return copy.remainingM.replace("{minutes}", String(minutes));
  if (minutes === 0) return copy.remainingH.replace("{hours}", String(hours));
  return copy.remainingHM.replace("{hours}", String(hours)).replace("{minutes}", String(minutes));
}

/** 홈 띠용 이유 — 줄바꿈을 공백으로 접는다(한 줄 띠). */
export function oneLineReason(reason: string): string {
  return reason.replace(/\s+/g, " ").trim();
}
