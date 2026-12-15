/**
 * 알림 B1 화면(문서 24b §4 · 화면 결정 ①~⑥)의 순수 규칙 — 화면 컴포넌트와 시험이 같이 쓴다.
 * DB · 세션 · 브라우저 API 없음(클라이언트에서 import 해도 된다). 권한 판정은 서버가 한다 — 여기는 「무엇을 보일까」만.
 */
import { NOTIFICATION_OS_LEVELS, osLevelRank, type NotificationOsLevel } from "@/lib/notifications/catalog";
import type { DeviceLevelFilter, PreviewLevel } from "@/lib/notifications/native-settings";

/* ── PC 탭 제목(결정 ③) ── */

/** 앞에 붙인 「(!) 」 · 「(3) 」 · 「(99+) 」를 걷어 낸 원래 제목. */
export function baseTabTitle(title: string): string {
  return title.replace(/^(\(!\)\s)?(\(\d+\+?\)\s)?/, "");
}

/**
 * 「(3) Foldy」 · 급한 알림이 왔으면 「(!) (3) Foldy」. 숫자 끔(badgeOn=false)이거나 탭 숫자 끔이면 숫자 0 으로 본다 —
 * 0 이면 앞에 아무것도 안 붙는다(급함 표시도 숫자와 같이만). 99 넘으면 「99+」.
 */
export function composeTabTitle(title: string, input: { badge: number | null; urgent: boolean; enabled: boolean }): string {
  const base = baseTabTitle(title);
  const count = input.enabled && typeof input.badge === "number" && Number.isFinite(input.badge) ? Math.max(0, Math.floor(input.badge)) : 0;
  if (count <= 0) return base;
  const number = count > 99 ? "99+" : String(count);
  return `${input.urgent ? "(!) " : ""}(${number}) ${base}`;
}

/* ── 회사 「울림」 고르기(결정 ⑥) ── */

export type AlertLevelOption = { value: NotificationOsLevel; disabled: boolean; recommended: boolean };

/**
 * 「울림」 4칸 — 추천(카탈로그) 값 + 그보다 낮은 값만 고를 수 있다. 추천보다 높은 칸은 보이되 막는다(올리기 금지).
 * `lowerOsLevels` 는 서버가 준 목록(LOWERABLE 중 추천보다 낮은 것) — 둘 다 만족해야 연다.
 */
export function alertLevelOptions(recommended: NotificationOsLevel, lowerOsLevels: readonly NotificationOsLevel[]): AlertLevelOption[] {
  return NOTIFICATION_OS_LEVELS.map((value) => ({
    value,
    recommended: value === recommended,
    disabled: value !== recommended && !(lowerOsLevels.includes(value) && osLevelRank(value) < osLevelRank(recommended)),
  }));
}

/** 추천보다 높은 칸이 있나 — 「올리기라 막혀 있어요」 안내를 붙일지. */
export function hasBlockedRaise(recommended: NotificationOsLevel): boolean {
  return osLevelRank(recommended) < osLevelRank("urgent");
}

/** 서버로 보낼 os_level — 추천과 같으면 null(추천 따라가기), 바뀐 게 없으면 undefined. */
export function osLevelPatch(current: NotificationOsLevel, recommended: NotificationOsLevel, next: NotificationOsLevel): NotificationOsLevel | null | undefined {
  if (next === current) return undefined;
  return next === recommended ? null : next;
}

/* ── 잠금 화면 미리보기 잠금(결정 ⑦) ── */

/**
 * 회사 칸: 값은 잠기지 않았으면 회사 알림을 다루는 사람 누구나, 잠겼으면 어드민만. 잠그기 스위치는 어드민만.
 * 개인 칸: 회사가 잠갔으면 못 바꾼다(서버도 `locked`).
 */
export function companyPreviewUi(input: { locked: boolean; isAdmin: boolean }) {
  return {
    canEditLevel: !input.locked || input.isAdmin,
    canToggleLock: input.isAdmin,
  };
}

export function personalPreviewUi(input: { companyLevel: PreviewLevel; companyLocked: boolean; myLevel: PreviewLevel | null; effective: PreviewLevel }) {
  const selected: PreviewLevel | "company" = input.companyLocked || input.myLevel === null ? "company" : input.myLevel;
  return {
    editable: !input.companyLocked,
    selected,
    /** 개인이 회사보다 더 보이게 골라서 회사 값이 쓰이는 중. */
    overriddenByCompany: !input.companyLocked && input.myLevel !== null && input.myLevel !== input.effective,
  };
}

/* ── 내 기기(B-4) ── */

export type DeviceSummaryInput = {
  id: string;
  label: string | null;
  userAgent: string | null;
  enabled: boolean;
  levelFilter: DeviceLevelFilter;
  lastSeenAt: string | null;
  isThisDevice: boolean;
};

/** 「Chrome · Mac」 — 브라우저 · OS 이름은 고유 이름이라 번역하지 않는다. 모르면 null. */
export function userAgentSummary(userAgent: string | null | undefined): string | null {
  if (!userAgent) return null;
  const ua = userAgent;
  const os = /iPhone/.test(ua)
    ? "iPhone"
    : /iPad/.test(ua)
      ? "iPad"
      : /Android/.test(ua)
        ? "Android"
        : /Mac OS X|Macintosh/.test(ua)
          ? "Mac"
          : /Windows/.test(ua)
            ? "Windows"
            : /Linux/.test(ua)
              ? "Linux"
              : null;
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /SamsungBrowser/.test(ua)
      ? "Samsung Internet"
      : /Firefox|FxiOS/.test(ua)
        ? "Firefox"
        : /Chrome|CriOS/.test(ua)
          ? "Chrome"
          : /Safari/.test(ua)
            ? "Safari"
            : null;
  const parts = [browser, os].filter((p): p is string => Boolean(p));
  return parts.length ? parts.join(" · ") : null;
}

export type DeviceRowState = {
  id: string;
  /** 사람이 붙인 이름 → 없으면 「Chrome · Mac」 → 없으면 null(화면이 「알 수 없는 기기」). */
  name: string | null;
  /** 이름을 붙였을 때만 아래 줄에 기기 요약. */
  detail: string | null;
  enabled: boolean;
  levelFilter: DeviceLevelFilter;
  /** 꺼진 기기는 「전부 / 급한 것만」을 못 고른다. */
  filterDisabled: boolean;
  /** 「빼기」 — 이 기기는 위 상태 카드의 「끄기」로 끈다(여기선 숨김). */
  canRemove: boolean;
  isThisDevice: boolean;
  lastSeenAt: string | null;
};

export function deviceRowState(device: DeviceSummaryInput): DeviceRowState {
  const label = device.label?.trim() || null;
  const summary = userAgentSummary(device.userAgent);
  return {
    id: device.id,
    name: label ?? summary,
    detail: label ? summary : null,
    enabled: device.enabled,
    levelFilter: device.levelFilter,
    filterDisabled: !device.enabled,
    canRemove: !device.isThisDevice,
    isThisDevice: device.isThisDevice,
    lastSeenAt: device.lastSeenAt,
  };
}

/** 이 기기 먼저, 나머지는 최근 쓴 순. */
export function sortDevices<T extends { isThisDevice: boolean; lastSeenAt: string | null }>(devices: readonly T[]): T[] {
  return [...devices].sort((a, b) => {
    if (a.isThisDevice !== b.isThisDevice) return a.isThisDevice ? -1 : 1;
    return (b.lastSeenAt ?? "").localeCompare(a.lastSeenAt ?? "");
  });
}

export function deviceCounts(devices: readonly { enabled: boolean }[]) {
  return { total: devices.length, on: devices.filter((d) => d.enabled).length };
}

/* ── 잠깐 끄기 ── */

/** 아직 꺼져 있나(끝 시각이 지났으면 아님). */
export function isMuted(mutedUntil: string | null, now: number): boolean {
  if (!mutedUntil) return false;
  const end = Date.parse(mutedUntil);
  return Number.isFinite(end) && end > now;
}

/** 끝나는 날이 오늘(회사 시간대)과 다른가 — 「내일 08:00까지」처럼 날을 붙일지. */
/**
 * 상태 카드가 그릴 상태 — 이 기기가 켜져 있고 잠깐 끄기 중이면 「잠깐 꺼짐」(카드 안에 「…까지 꺼짐 · 다시 켜기」, 시험 보내기 없음).
 * 이 기기가 꺼져 있으면 잠깐 끄기와 상관없이 기기 상태를 먼저 보여 준다(켜기가 먼저 할 일).
 */
export function statusCardState<S extends string>(pushState: S, muted: boolean): S | "snoozed" {
  return muted && pushState === "on" ? "snoozed" : pushState;
}

export function muteEndsOnAnotherDay(mutedUntil: string, now: number, timeZone?: string): boolean {
  const day = (t: number) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(t);
  return day(Date.parse(mutedUntil)) !== day(now);
}

/* ── 미리보기 실제 값(서버 effectivePreviewLevel 과 같은 규칙 — 화면이 저장 직후 바로 그리려고) ── */

const PREVIEW_RANK: Record<PreviewLevel, number> = { title_only: 0, safe: 1, full: 2 };

/** 잠겼으면 회사 값, 아니면 둘 중 더 숨기는 쪽(개인 값이 없으면 회사 값). */
export function effectivePreview(input: { companyLevel: PreviewLevel; companyLocked: boolean; myLevel: PreviewLevel | null }): PreviewLevel {
  if (input.companyLocked || input.myLevel === null) return input.companyLevel;
  return PREVIEW_RANK[input.myLevel] < PREVIEW_RANK[input.companyLevel] ? input.myLevel : input.companyLevel;
}

/** 「14:20」 · 다른 날이면 「12/16 (수) 08:00」 꼴 — 회사 시간대(`timeZone`, 회사 설정) · 화면 언어로. */
export function muteTimeLabel(mutedUntil: string, now: number, locale: string, timeZone?: string): string {
  const at = Date.parse(mutedUntil);
  const time = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", hour12: false, timeZone }).format(at);
  if (!muteEndsOnAnotherDay(mutedUntil, now, timeZone)) return time;
  const day = new Intl.DateTimeFormat(locale, { month: "numeric", day: "numeric", weekday: "short", timeZone }).format(at);
  return `${day} ${time}`;
}

/** 기기 「마지막 사용」 날짜 「12/15」 — 회사 시간대(회사 설정)로. 못 읽는 값이면 null. */
export function deviceLastSeenLabel(lastSeenAt: string, locale: string, timeZone?: string): string | null {
  const at = Date.parse(lastSeenAt);
  if (!Number.isFinite(at)) return null;
  return new Intl.DateTimeFormat(locale, { month: "numeric", day: "numeric", timeZone }).format(at);
}

/* ── 저장 실패 때 되돌리기(보낸 칸만) ── */

type StyleSnapshot = {
  badgeCount: unknown;
  previewLevel: unknown;
  effectivePreviewLevel: unknown;
  soundUrgent: unknown;
  soundNormal: unknown;
  vibrate: unknown;
  desktopSound: unknown;
  tabBadge: unknown;
};

/**
 * 저장이 실패했을 때 되돌릴 칸만 — 보낸 칸(patch 의 키)의 저장 전 값. 미리보기를 보냈으면 실제 값(effectivePreviewLevel)도 같이.
 * 그사이 다른 칸을 바꿔 저장에 성공했으면 그 칸은 건드리지 않는다.
 */
export function styleRollback<T extends StyleSnapshot>(before: T, patch: Partial<Record<keyof StyleSnapshot, unknown>>): Partial<T> {
  const out: Partial<T> = {};
  for (const key of Object.keys(patch) as Array<keyof StyleSnapshot>) {
    if (patch[key] === undefined || !(key in before)) continue;
    (out as Record<string, unknown>)[key] = before[key];
  }
  if (patch.previewLevel !== undefined) (out as Record<string, unknown>).effectivePreviewLevel = before.effectivePreviewLevel;
  return out;
}
