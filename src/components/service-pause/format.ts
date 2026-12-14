import type { ServicePauseMessages, ServicePauseState } from "@/lib/service-pause/types";

/**
 * 서비스 점검 화면의 순수 판정 · 시간 표기(docs/product/58). 시간대는 늘 **보는 사람 기기**(`timeZone` 생략 = 기기) —
 * 도쿄를 박지 않는다(Foldy 는 여러 나라 회사가 쓴다).
 */

export type ServicePauseLocale = "ko" | "ja" | "en";

/** 운영자 점검 화면 — 서버 컴포넌트도 쓰므로 클라이언트 모듈이 아닌 여기 둔다. */
export const SERVICE_PAUSE_OPS_PATH = "/ops/service-pause";

export const SERVICE_PAUSE_LOCALES: readonly ServicePauseLocale[] = ["ko", "ja", "en"];

export const SERVICE_PAUSE_PRESET_IDS = ["scheduled", "features", "urgent", "dataMove", "bookingSync"] as const;
export type ServicePausePresetId = (typeof SERVICE_PAUSE_PRESET_IDS)[number];

export type ServicePauseTimeTemplates = {
  todayAt: string;
  tomorrowAt: string;
  dateAt: string;
};

export type ServicePauseClockTemplates = { clockHm: string; clockH: string };

const INTL_LOCALE: Record<ServicePauseLocale, string> = { ko: "ko-KR", ja: "ja-JP", en: "en-US" };

export function intlLocaleOf(locale: ServicePauseLocale) {
  return INTL_LOCALE[locale];
}

/** 그 시간대의 날짜 키(YYYY-MM-DD). */
export function dayKeyIn(date: Date, timeZone?: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

function dayKeyPlus(key: string, days: number): string {
  const [y, m, d] = key.split("-").map(Number);
  const shifted = new Date(Date.UTC(y, m - 1, d + days));
  return shifted.toISOString().slice(0, 10);
}

function hourMinute(date: Date, timeZone?: string): { hh: string; mm: string } {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(date);
  const hh = parts.find((p) => p.type === "hour")?.value ?? "00";
  const mm = parts.find((p) => p.type === "minute")?.value ?? "00";
  return { hh, mm };
}

/** 예상 종료 — 「오늘 12:00」 · 「내일 09:00」 · 「12월 15일 (화) 09:00」 / "Tue, Dec 15, 09:00". 해가 다르면 해도 붙인다. */
export function formatServicePauseEnd(
  iso: string | null,
  {
    locale,
    templates,
    now = new Date(),
    timeZone,
  }: { locale: ServicePauseLocale; templates: ServicePauseTimeTemplates; now?: Date; timeZone?: string },
): string | null {
  if (!iso) return null;
  const end = new Date(iso);
  if (Number.isNaN(end.getTime())) return null;
  const { hh, mm } = hourMinute(end, timeZone);
  const time = `${hh}:${mm}`;
  const endKey = dayKeyIn(end, timeZone);
  const todayKey = dayKeyIn(now, timeZone);
  if (endKey === todayKey) return templates.todayAt.replace("{time}", time);
  if (endKey === dayKeyPlus(todayKey, 1)) return templates.tomorrowAt.replace("{time}", time);
  const sameYear = endKey.slice(0, 4) === todayKey.slice(0, 4);
  const date = new Intl.DateTimeFormat(INTL_LOCALE[locale], {
    timeZone,
    weekday: "short",
    month: locale === "en" ? "short" : "long",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  }).format(end);
  return templates.dateAt.replace("{date}", date).replace("{time}", time);
}

/** 상태 줄 · 운영자 띠의 시작 시각 — 「10시 2분」 · 「10時2分」 · "10:02". */
export function formatServicePauseClock(iso: string | null, templates: ServicePauseClockTemplates, timeZone?: string): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const { hh, mm } = hourMinute(date, timeZone);
  const template = mm === "00" ? templates.clockH : templates.clockHm;
  return template
    .replace("{hh}", hh)
    .replace("{h}", String(Number(hh)))
    .replace("{mm}", mm)
    .replace("{m}", String(Number(mm)));
}

/** 운영자 문구가 있으면 그걸, 비었으면(공백만도) 기본 문구. 두 개를 같이 보이지 않는다(결정 6). */
export function pickServicePauseBody(messages: ServicePauseMessages, locale: ServicePauseLocale, fallback: string): string {
  const own = messages[locale]?.trim();
  return own ? own : fallback;
}

/** 추천 문구를 고를 때 덮어쓰기 확인이 필요한가 — 적힌 칸이 하나라도 있고, 그 내용이 고른 문구와 다를 때만. */
export function presetNeedsOverwriteConfirm(current: ServicePauseMessages, preset: ServicePauseMessages): boolean {
  return SERVICE_PAUSE_LOCALES.some((l) => {
    const now = current[l]?.trim() ?? "";
    return now !== "" && now !== (preset[l]?.trim() ?? "");
  });
}

/** "<IANA 이름> (GMT+9)" 꼴 — 운영자 기기 시간대 표시. */
export function describeTimeZone(timeZone: string, now: Date = new Date()): string {
  let offset = "";
  try {
    offset =
      new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "shortOffset" })
        .formatToParts(now)
        .find((p) => p.type === "timeZoneName")?.value ?? "";
  } catch {
    offset = "";
  }
  return offset ? `${timeZone} (${offset})` : timeZone;
}

/** 기기 시간대의 날짜 키 + "HH:mm" → ISO. 둘 중 하나라도 없으면 null. */
export function localDateTimeToIso(dateKey: string, time: string): string | null {
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  const tm = /^(\d{2}):(\d{2})$/.exec(time);
  if (!dm || !tm) return null;
  const local = new Date(Number(dm[1]), Number(dm[2]) - 1, Number(dm[3]), Number(tm[1]), Number(tm[2]), 0, 0);
  return Number.isNaN(local.getTime()) ? null : local.toISOString();
}

/** ISO → 기기 시간대의 날짜 키 · "HH:mm"(입력 칸 초기값). */
export function isoToLocalParts(iso: string | null): { date: string; time: string } {
  if (!iso) return { date: "", time: "" };
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { date: "", time: "" };
  const pad = (n: number) => String(n).padStart(2, "0");
  return {
    date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
    time: `${pad(d.getHours())}:${pad(d.getMinutes())}`,
  };
}

/**
 * 감시기 단계 — hidden(평소) → covering(덮개) → reopened(「다시 열렸어요」 잠깐) → hidden.
 * 운영자 · 덮개를 띄우지 않는 자리(점검 화면 자체 · 로그인)는 늘 hidden(운영자는 띠로 대신).
 */
export type ServicePauseWatcherPhase = "hidden" | "covering" | "reopened";

export function nextWatcherPhase(
  phase: ServicePauseWatcherPhase,
  { active, suppressed }: { active: boolean; suppressed: boolean },
): ServicePauseWatcherPhase {
  if (suppressed) return "hidden";
  if (active) return "covering";
  return phase === "covering" ? "reopened" : phase;
}

/** 덮개를 띄우지 않는 주소 — 로그인 · 콜백(점검 중에도 열어 둠). 점검 화면 자체는 화면 쪽 표시로 따로 막는다. */
export function isServicePauseOverlaySuppressedPath(pathname: string | null): boolean {
  if (!pathname) return false;
  return pathname === "/auth" || pathname.startsWith("/auth/") || pathname === "/service-pause";
}

/** 실시간 줄(postgres_changes 의 `new`)을 읽은 결과 — 켜짐은 실린 값으로 바로 덮고, 꺼짐은 캐시가 지난 뒤 확인한 다음 다시 연다. */
export type ServicePauseSignal = { kind: "on"; state: ServicePauseState } | { kind: "off" } | { kind: "unknown" };

const textOrNull = (value: unknown) => (typeof value === "string" ? value : null);

export function readServicePauseSignal(row: unknown): ServicePauseSignal {
  if (!row || typeof row !== "object") return { kind: "unknown" };
  const r = row as Record<string, unknown>;
  if (r.active === false) return { kind: "off" };
  if (r.active !== true) return { kind: "unknown" };
  return {
    kind: "on",
    state: {
      active: true,
      messages: { ko: textOrNull(r.message_ko), ja: textOrNull(r.message_ja), en: textOrNull(r.message_en) },
      endsAt: textOrNull(r.ends_at),
      startedAt: textOrNull(r.started_at),
      updatedAt: textOrNull(r.updated_at),
    },
  };
}
