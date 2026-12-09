/**
 * Foldy 안내(platform_notices) — 순수 규칙(서버 · 클라이언트 둘 다 가져다 씀, 0-G G4).
 * 기간 판정 · 언어 고르기 · 닫기 저장 키 · 운영자 입력 검사. DB 는 같은 규칙을 CHECK 로 다시 지킨다.
 * 문서: docs/engineering/17-appendix/17e-0G.md §7.
 */

export const PLATFORM_NOTICE_SEVERITIES = ["info", "warning", "critical"] as const;
export type PlatformNoticeSeverity = (typeof PLATFORM_NOTICE_SEVERITIES)[number];

export type NoticeLocale = "ko" | "ja" | "en";
const LOCALES: readonly NoticeLocale[] = ["ko", "ja", "en"];

export const PLATFORM_NOTICE_TITLE_MAX = 120;
export const PLATFORM_NOTICE_BODY_MAX = 1000;
/** 원문(앞뒤 공백 포함) 길이 상한 = 최대 글자의 2배 — DB `platform_notice_text_ok` 와 같은 규칙. */
export const PLATFORM_NOTICE_RAW_FACTOR = 2;

/** 앞뒤 공백 떼기 — DB 와 같은 글자: 스페이스 · 탭 · 줄바꿈 · 수직탭 · 폼피드 · 캐리지리턴 · 전각 공백(U+3000) · 폭 없는 공백(U+200B) · BOM(U+FEFF). */
const EDGE_SPACE = /^[ \t\n\v\f\r\u3000\u200B\uFEFF]+|[ \t\n\v\f\r\u3000\u200B\uFEFF]+$/g;
export function trimNoticeText(value: unknown): string {
  return typeof value === "string" ? value.replace(EDGE_SPACE, "") : "";
}

/** DB 줄 중 화면 · 검사에 쓰는 칸. */
export type PlatformNoticeRow = {
  id: string;
  title_ko: string;
  title_ja: string;
  title_en: string;
  body_ko: string;
  body_ja: string;
  body_en: string;
  severity: string;
  starts_at: string;
  ends_at: string;
  updated_at: string;
};

/** 띠가 그리는 한 줄(언어를 이미 고른 모양 — 클라이언트로 넘기는 최소 칸). */
export type PlatformNoticeBanner = {
  id: string;
  title: string;
  body: string;
  severity: PlatformNoticeSeverity;
  /** 고친 때 — 닫기 키에 들어가서, 고친 안내는 다시 보인다. */
  updatedAt: string;
};

export function isPlatformNoticeSeverity(value: unknown): value is PlatformNoticeSeverity {
  return typeof value === "string" && (PLATFORM_NOTICE_SEVERITIES as readonly string[]).includes(value);
}

/** starts_at <= now < ends_at (DB 읽기 정책과 같음). 날짜가 깨지면 false. */
export function isPlatformNoticeActive(row: Pick<PlatformNoticeRow, "starts_at" | "ends_at">, now: Date): boolean {
  const start = Date.parse(row.starts_at);
  const end = Date.parse(row.ends_at);
  const t = now.getTime();
  if (Number.isNaN(start) || Number.isNaN(end) || Number.isNaN(t)) return false;
  return start <= t && t < end;
}

/** 보는 사람 언어로 고른다. 그 언어 글이 비어 있으면 en → ko 순으로(DB 가 세 언어를 보장하므로 보통 안 쓰임). */
export function pickPlatformNoticeText(row: PlatformNoticeRow, locale: string): { title: string; body: string } {
  const key: NoticeLocale = (LOCALES as readonly string[]).includes(locale) ? (locale as NoticeLocale) : "en";
  const order: NoticeLocale[] = [key, "en", "ko"];
  const title = order.map((l) => trimNoticeText(row[`title_${l}`])).find((v) => v.length > 0) ?? "";
  const body = order.map((l) => trimNoticeText(row[`body_${l}`])).find((v) => v.length > 0) ?? "";
  return { title, body };
}

const SEVERITY_RANK: Record<PlatformNoticeSeverity, number> = { critical: 0, warning: 1, info: 2 };

/** 기간 안 안내만 · 심각한 것 먼저 · 같으면 늦게 시작한 것 먼저. 위로 `limit` 개. */
export function selectPlatformNoticeBanners(
  rows: readonly PlatformNoticeRow[],
  locale: string,
  now: Date,
  limit = 3,
): PlatformNoticeBanner[] {
  return rows
    .filter((row) => isPlatformNoticeActive(row, now) && isPlatformNoticeSeverity(row.severity))
    .sort((a, b) => {
      const rank = SEVERITY_RANK[a.severity as PlatformNoticeSeverity] - SEVERITY_RANK[b.severity as PlatformNoticeSeverity];
      return rank !== 0 ? rank : Date.parse(b.starts_at) - Date.parse(a.starts_at);
    })
    .slice(0, limit)
    .map((row) => ({ id: row.id, updatedAt: row.updated_at, severity: row.severity as PlatformNoticeSeverity, ...pickPlatformNoticeText(row, locale) }));
}

export const PLATFORM_NOTICE_DISMISS_PREFIX = "foldy.platformNotice.dismissed.";

/** 닫기 저장 키(브라우저 localStorage · 사람별 DB 표 없음). 안내 id + 고친 때 — 고치면 키가 바뀌어 다시 보인다. */
export function platformNoticeDismissKey(id: string, updatedAt: string): string {
  return `${PLATFORM_NOTICE_DISMISS_PREFIX}${id}.${updatedAt}`;
}

export type PlatformNoticeInput = {
  titleKo: string;
  titleJa: string;
  titleEn: string;
  bodyKo: string;
  bodyJa: string;
  bodyEn: string;
  severity: string;
  startsAt: string;
  endsAt: string;
};

export type PlatformNoticeValues = {
  title_ko: string;
  title_ja: string;
  title_en: string;
  body_ko: string;
  body_ja: string;
  body_en: string;
  severity: PlatformNoticeSeverity;
  starts_at: string;
  ends_at: string;
};

export type PlatformNoticeInvalid = "missing_text" | "text_too_long" | "bad_severity" | "bad_dates" | "bad_range";

/** 운영자 입력 검사 — 세 언어 모두 있음 · 길이 · 심각도 · 날짜(ISO) · 끝이 시작보다 뒤. */
export function validatePlatformNoticeInput(
  input: PlatformNoticeInput,
): { ok: true; values: PlatformNoticeValues } | { ok: false; error: PlatformNoticeInvalid } {
  const rawTitles = [input.titleKo, input.titleJa, input.titleEn].map((v) => (typeof v === "string" ? v : ""));
  const rawBodies = [input.bodyKo, input.bodyJa, input.bodyEn].map((v) => (typeof v === "string" ? v : ""));
  const titles = rawTitles.map(trimNoticeText);
  const bodies = rawBodies.map(trimNoticeText);
  if (titles.some((v) => v.length === 0) || bodies.some((v) => v.length === 0)) return { ok: false, error: "missing_text" };
  if (
    titles.some((v) => v.length > PLATFORM_NOTICE_TITLE_MAX) ||
    bodies.some((v) => v.length > PLATFORM_NOTICE_BODY_MAX) ||
    rawTitles.some((v) => v.length > PLATFORM_NOTICE_TITLE_MAX * PLATFORM_NOTICE_RAW_FACTOR) ||
    rawBodies.some((v) => v.length > PLATFORM_NOTICE_BODY_MAX * PLATFORM_NOTICE_RAW_FACTOR)
  ) {
    return { ok: false, error: "text_too_long" };
  }
  if (!isPlatformNoticeSeverity(input.severity)) return { ok: false, error: "bad_severity" };
  const start = Date.parse(input.startsAt);
  const end = Date.parse(input.endsAt);
  if (Number.isNaN(start) || Number.isNaN(end)) return { ok: false, error: "bad_dates" };
  if (end <= start) return { ok: false, error: "bad_range" };
  return {
    ok: true,
    values: {
      title_ko: titles[0],
      title_ja: titles[1],
      title_en: titles[2],
      body_ko: bodies[0],
      body_ja: bodies[1],
      body_en: bodies[2],
      severity: input.severity,
      starts_at: new Date(start).toISOString(),
      ends_at: new Date(end).toISOString(),
    },
  };
}
