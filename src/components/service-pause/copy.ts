import type { Dictionary } from "@/lib/i18n";

type Full = Dictionary["servicePause"];

const SCREEN_KEYS = [
  "screenTitle",
  "defaultBody",
  "endLabel",
  "footer",
  "signOut",
  "reopenedTitle",
  "reopenedBody",
  "todayAt",
  "tomorrowAt",
  "dateAt",
] as const;

const WATCHER_KEYS = [...SCREEN_KEYS, "clockHm", "clockH", "bandRegion", "bandText", "bandSince", "bandManage"] as const;

export type ServicePauseScreenCopy = Pick<Full, (typeof SCREEN_KEYS)[number]>;
export type ServicePauseWatcherCopy = Pick<Full, (typeof WATCHER_KEYS)[number]>;

function pick<K extends keyof Full>(copy: Full, keys: readonly K[]): Pick<Full, K> {
  return Object.fromEntries(keys.map((k) => [k, copy[k]])) as Pick<Full, K>;
}

/** 모든 화면에 실리는 감시기에는 필요한 글자만 넘긴다(추천 문구 · 운영자 화면 글자는 빼고). */
export function servicePauseScreenCopy(copy: Full): ServicePauseScreenCopy {
  return pick(copy, SCREEN_KEYS);
}

export function servicePauseWatcherCopy(copy: Full): ServicePauseWatcherCopy {
  return pick(copy, WATCHER_KEYS);
}
