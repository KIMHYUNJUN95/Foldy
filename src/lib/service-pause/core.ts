import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { SERVICE_PAUSE_PATH, SERVICE_PAUSE_STATUS_API, type ServicePauseState } from "./types";

/**
 * 서비스 점검 — 미들웨어(엣지)와 서버가 같이 쓰는 판정 · 상태 읽기. 미들웨어가 import 하므로 `server-only` · `next/headers` 를 두지 않는다
 * (서버 코드는 `./state` 로 들어온다). 설계: docs/engineering/17-appendix/17e-0G.md §7-1.
 */

type PauseRow = Pick<
  Database["public"]["Tables"]["platform_service_pause"]["Row"],
  "active" | "message_ko" | "message_ja" | "message_en" | "ends_at" | "started_at" | "updated_at"
>;

export const SERVICE_PAUSE_COLUMNS = "active, message_ko, message_ja, message_en, ends_at, started_at, updated_at";

export const SERVICE_PAUSE_OFF: ServicePauseState = {
  active: false,
  messages: { ko: null, ja: null, en: null },
  endsAt: null,
  startedAt: null,
  updatedAt: null,
};

export function servicePauseStateFromRow(row: PauseRow | null): ServicePauseState {
  if (!row) return SERVICE_PAUSE_OFF;
  return {
    active: row.active,
    messages: { ko: row.message_ko, ja: row.message_ja, en: row.message_en },
    endsAt: row.ends_at,
    startedAt: row.started_at,
    updatedAt: row.updated_at,
  };
}

export const SERVICE_PAUSE_CACHE_MS = 5_000;
/** 상태 읽기 한 번의 시간 제한 — 넘으면 실패와 같다. DB 가 느려도 점검이 꺼진 상태의 요청 전체가 멈추지 않게. */
export const SERVICE_PAUSE_READ_TIMEOUT_MS = 1_500;

/**
 * 상태 읽기 + 인스턴스 메모리 캐시(약 5초). 같은 순간 여러 요청은 진행 중인 읽기 하나를 같이 기다린다.
 *
 * 읽기 실패 = **막지 않는다(fail-open)**. 근거: 이 스위치는 운영자가 일부러 켜는 드문 일이고, 꺼져 있는 시간이 거의 전부다.
 * 닫힌 쪽(fail-closed)으로 두면 DB · 네트워크가 잠깐 흔들릴 때마다 모든 회사의 모든 화면이 점검 화면으로 바뀐다 — 그게 더 큰 사고다.
 * 켜져 있는 동안 읽기가 실패하면 그 몇 초 동안 통과하지만, 어차피 DB 가 흔들리는 중이라 쓰기도 거의 안 된다.
 * 실패(시간 초과 · 표 없음 PGRST205 포함)도 같은 주기로 캐시한다 — 직전 성공 값이 있으면 그 값, 없으면 꺼짐. 그래서 실패 중에도 읽기 ·
 * 경고 로그는 주기마다 한 번뿐이다(마이그레이션보다 코드가 먼저 나가도 지연 · 로그 폭주 없음).
 *
 * 캐시 시각 = **읽기를 시작한 시각**. 그래서 「DB 가 바뀐 시각 + ttl」이 지나면 모든 인스턴스가 새 값을 갖는다(바뀌기 전에 시작한 읽기가
 * 늦게 끝나도 그 값은 시작 시각 기준으로 만료된다). 화면의 다시 열기(실시간 신호 + 6초)가 이 보장에 기댄다.
 */
export function createServicePauseReader(
  fetchRow: () => Promise<PauseRow | null>,
  { ttlMs = SERVICE_PAUSE_CACHE_MS, now = () => Date.now() }: { ttlMs?: number; now?: () => number } = {},
) {
  let cached: { value: ServicePauseState; at: number } | null = null;
  let lastGood: ServicePauseState | null = null;
  let inflight: Promise<ServicePauseState> | null = null;
  let generation = 0;

  async function read(): Promise<ServicePauseState> {
    const startedAt = now();
    const gen = generation;
    let value: ServicePauseState;
    try {
      value = servicePauseStateFromRow(await fetchRow());
      if (gen === generation) lastGood = value;
    } catch (error) {
      console.warn("[service-pause] state read failed", error instanceof Error ? error.message : typeof error);
      value = lastGood ?? SERVICE_PAUSE_OFF;
    }
    // clear() 뒤에 끝난 예전 읽기는 캐시에 쓰지 않는다(운영자가 방금 바꾼 값을 덮지 않게).
    if (gen === generation) {
      cached = { value, at: startedAt };
      inflight = null;
    }
    return value;
  }

  return {
    get(): Promise<ServicePauseState> {
      if (cached && now() - cached.at < ttlMs) return Promise.resolve(cached.value);
      inflight ??= read();
      return inflight;
    },
    clear() {
      generation += 1;
      cached = null;
      inflight = null;
    },
  };
}

let anonClient: SupabaseClient<Database> | null = null;

function getAnonClient() {
  anonClient ??= createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: (input, init) => fetch(input, { ...init, cache: "no-store" }) },
  });
  return anonClient;
}

async function fetchPauseRow(): Promise<PauseRow | null> {
  const { data, error } = await getAnonClient()
    .from("platform_service_pause")
    .select(SERVICE_PAUSE_COLUMNS)
    .eq("id", 1)
    .abortSignal(AbortSignal.timeout(SERVICE_PAUSE_READ_TIMEOUT_MS))
    .maybeSingle();
  if (error) throw new Error(error.code || "read_failed");
  return data;
}

const defaultReader = createServicePauseReader(fetchPauseRow);

/** 쿠키 없는 anon 읽기(공개 표). 인스턴스마다 약 5초 캐시 · 실패면 꺼짐으로 본다(위 fail-open 근거). */
export function getServicePauseState(): Promise<ServicePauseState> {
  return defaultReader.get();
}

/** 운영자가 켜고 끈 직후 같은 인스턴스가 바로 새 값을 보게. 다른 인스턴스는 최대 캐시 시간만큼 늦다. */
export function clearServicePauseStateCache() {
  defaultReader.clear();
}

/**
 * 점검 중에도 열어 두는 주소 — 서버끼리 부르는 경로(각 route 가 CRON_SECRET · 웹훅 비밀값 · Vault 토큰으로 스스로 막는다) ·
 * 로그인 · 콜백 · 점검 화면 · 정적 파일. 서버 경로를 더하면(vercel.json crons · pg_cron net.http_post · 외부 웹훅) 여기에도.
 * 목록 근거: `src/app/api/**` 중 비밀값으로만 여는 route(2026-12-14 조사).
 */
const EXEMPT_EXACT = new Set<string>([
  SERVICE_PAUSE_STATUS_API,
  // 서비스 워커가 새 배포인지 확인(`public/sw.js`) — 점검이 끝난 뒤 새 화면을 받으려면 열려 있어야 한다.
  "/api/build",
  "/api/attendance/reminders",
  "/api/automation/tick",
  "/api/beds24/adopt-env",
  "/api/beds24/messages-backfill",
  "/api/beds24/messages-reconcile",
  "/api/beds24/price-jobs/worker",
  "/api/beds24/rates-sync",
  "/api/beds24/reconcile",
  "/api/beds24/reviews-sync",
  "/api/beds24/reviews-sync/health",
  "/api/beds24/reviews-sync/relink",
  "/api/beds24/tick",
  "/api/cron/organization-files",
  "/api/cron/webhooks",
  "/api/cron/yura-cleanup",
  "/api/guest-messages/ai",
  "/api/guest-messages/auto",
  "/api/guest-messages/media-backfill",
  "/api/guest-messages/outbox",
  "/api/lost-found/purge",
  "/api/notifications/daily-checks",
  "/api/notifications/dispatch",
  "/api/notifications/morning-summary",
  "/api/notifications/push-now",
  "/api/ops/stats-tick",
  "/api/recruit/applications",
  "/api/recruit/sync",
  "/api/tasks/reminders",
  "/api/tasks/report-tick",
]);

const EXEMPT_PREFIXES = [
  SERVICE_PAUSE_PATH,
  "/auth",
  "/api/beds24/webhook",
  "/legal",
  "/offline",
  "/_next",
];

// 맨 위 한 칸 정적 파일(manifest · sw.js · robots.txt · favicon 등). 앱에는 맨 위 동적 주소가 없어 화면과 섞이지 않는다.
const ROOT_STATIC_FILE = /^\/[^/]+\.(?:webmanifest|js|txt|ico|xml|json|html|png|svg|jpg|jpeg|webp)$/;

function matchesPrefix(pathname: string, prefix: string) {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

export function isServicePauseExemptPath(pathname: string, method: string): boolean {
  if (method === "OPTIONS") return true;
  if (EXEMPT_EXACT.has(pathname)) return true;
  if (EXEMPT_PREFIXES.some((prefix) => matchesPrefix(pathname, prefix))) return true;
  return ROOT_STATIC_FILE.test(pathname);
}

export type ServicePauseBlockKind = "json" | "page" | "redirect";

/**
 * 막는 방식 — `/api/*` · 서버 액션(`Next-Action`) · 문서 이동이 아닌 쓰기 메서드는 503 JSON.
 * 화면 GET · HEAD 와 문서 이동 POST(`Sec-Fetch-Mode: navigate` 또는 Accept 에 text/html — 예: 공유 대상 `/mobile/orders/share-target`)는 점검 화면 rewrite.
 * 단 multipart 문서 이동 POST 는 303 으로 `/service-pause` 에 보낸다 — rewrite 하면 Next 가 본문을 MPA 서버 액션으로 읽어 400 을 낸다.
 */
export function servicePauseBlockKind(pathname: string, method: string, headers: Headers): ServicePauseBlockKind {
  if (pathname.startsWith("/api/")) return "json";
  if (headers.has("next-action")) return "json";
  if (method === "GET" || method === "HEAD") return "page";
  const navigates = headers.get("sec-fetch-mode") === "navigate" || (headers.get("accept") ?? "").includes("text/html");
  if (!navigates) return "json";
  return (headers.get("content-type") ?? "").toLowerCase().startsWith("multipart/form-data") ? "redirect" : "page";
}

/** Retry-After(초) — 예상 끝 시각이 있으면 거기까지(1분~1시간), 없으면 5분. */
export function servicePauseRetryAfterSeconds(endsAt: string | null, nowMs: number = Date.now()): number {
  const fallback = 300;
  if (!endsAt) return fallback;
  const ms = Date.parse(endsAt) - nowMs;
  if (!Number.isFinite(ms)) return fallback;
  return Math.min(3600, Math.max(60, Math.ceil(ms / 1000)));
}

/** 미들웨어 운영자 판정 캐시 — 사용자별 30초. 점검이 켜져 있을 때만 쓰인다. 운영자에서 빠지면 최대 30초 늦게 막힌다. */
export function createOperatorCache({ ttlMs = 30_000, max = 500, now = () => Date.now() } = {}) {
  const entries = new Map<string, { value: boolean; at: number }>();
  return {
    get(userId: string): boolean | undefined {
      const hit = entries.get(userId);
      if (!hit) return undefined;
      if (now() - hit.at >= ttlMs) {
        entries.delete(userId);
        return undefined;
      }
      return hit.value;
    },
    set(userId: string, value: boolean) {
      if (entries.size >= max) entries.clear();
      entries.set(userId, { value, at: now() });
    },
  };
}
