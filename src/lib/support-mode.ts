import type { AppSession } from "@/lib/session";
import { legacyRoleForTier, type LegacyRoleKey } from "@/lib/legacy-role-names";

/**
 * 0-G G3 지원 보기(break-glass, 읽기 전용) — 순수 판정 모음.
 *
 * 미들웨어(엣지)와 세션(서버)이 같이 쓰므로 여기에는 `server-only` · `next/headers` 를 두지 않는다. 쿠키를 읽고 쓰는 일 ·
 * DB 확인(`has_platform_access`)은 부르는 쪽이 하고, 여기서는 값만 받아 정한다(planning/23 §6-1 — 권한 판정은 세션 받는 순수 함수).
 *
 * 쿠키(`foldy-support`) 형식: `v1.<회사 uuid>.<승인 uuid>.<만료 epoch 초>` — httpOnly · SameSite=Lax · Path=/ ·
 * Secure(운영) · Max-Age = 만료까지. 쿠키는 **열쇠가 아니다**: 세션이 요청마다 `has_platform_access(org)` 로 다시 묻고,
 * 아니면 지우고 보통 세션으로 돈다. 쿠키를 만들어 넣어도 운영자 + 승인이 없으면 아무것도 안 열린다.
 * 설계: docs/engineering/17-appendix/17e-0G.md §6 · docs/engineering/14-permission-architecture.md 「지원 보기」.
 */

export const SUPPORT_MODE_COOKIE = "foldy-support";
/** 승인 한 번의 최대 길이(17e §6 — expires_at ≤ 24시간). 이보다 먼 만료를 적은 쿠키는 틀린 것으로 본다. */
export const SUPPORT_MODE_MAX_MS = 24 * 60 * 60 * 1000;
/** 지원 보기를 끝내는 자리 — 쓰기 막기에서 이 주소 하나만 뺀다(쿠키를 지우기만 한다). */
export const SUPPORT_MODE_EXIT_PATH = "/api/support-mode/exit";

export type SupportMode = {
  organizationId: string;
  grantId: string;
  /** ISO 시각. */
  expiresAt: string;
};

export type ParsedSupportModeCookie =
  | { status: "none" }
  | { status: "invalid" }
  | { status: "expired" }
  | { status: "active"; value: SupportMode };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EPOCH_RE = /^\d{1,12}$/;

export function parseSupportModeCookie(raw: string | null | undefined, now: number): ParsedSupportModeCookie {
  if (!raw) return { status: "none" };
  const parts = raw.split(".");
  if (parts.length !== 4) return { status: "invalid" };
  const [version, organizationId, grantId, expSec] = parts as [string, string, string, string];
  if (version !== "v1" || !UUID_RE.test(organizationId) || !UUID_RE.test(grantId) || !EPOCH_RE.test(expSec)) {
    return { status: "invalid" };
  }
  const expiresMs = Number(expSec) * 1000;
  if (expiresMs <= now) return { status: "expired" };
  if (expiresMs > now + SUPPORT_MODE_MAX_MS + 60_000) return { status: "invalid" };
  return {
    status: "active",
    value: { organizationId: organizationId.toLowerCase(), grantId: grantId.toLowerCase(), expiresAt: new Date(expiresMs).toISOString() },
  };
}

export function serializeSupportModeCookie(mode: SupportMode): string {
  return `v1.${mode.organizationId}.${mode.grantId}.${Math.floor(Date.parse(mode.expiresAt) / 1000)}`;
}

export type SupportModeCookie = {
  name: typeof SUPPORT_MODE_COOKIE;
  value: string;
  options: { httpOnly: true; sameSite: "lax"; path: "/"; secure: boolean; maxAge: number };
};

/**
 * 지원 보기 쿠키 만들기(0-G G3 Q4) — **켜는 자리(route · 콘솔)는 G5.** 지금은 값과 옵션만 만든다. 만료가 지났거나 24시간보다 멀면,
 * uuid 가 틀리면 null(쿠키를 만들지 않는다). Max-Age = 만료까지 남은 초(올림 없음 — 쿠키가 승인보다 오래 살지 않게).
 */
export function buildSupportModeCookie(mode: SupportMode, context: { now: number; secure: boolean }): SupportModeCookie | null {
  const value = serializeSupportModeCookie(mode);
  const parsed = parseSupportModeCookie(value, context.now);
  if (parsed.status !== "active") return null;
  const maxAge = Math.floor((Date.parse(parsed.value.expiresAt) - context.now) / 1000);
  if (maxAge <= 0) return null;
  return {
    name: SUPPORT_MODE_COOKIE,
    value,
    options: { httpOnly: true, sameSite: "lax", path: "/", secure: context.secure, maxAge },
  };
}

/**
 * 세션이 지원 보기인가. `hasAccess` 는 부르는 쪽이 쿠키의 회사로 `has_platform_access(org)` 를 물은 답
 * (쿠키가 active 이고 운영자일 때만 물으면 된다 — 아니면 값은 쓰이지 않는다).
 */
export function resolveSupportMode(
  raw: string | null | undefined,
  context: { isOperator: boolean; hasAccess: boolean; now: number },
): { supportMode: SupportMode | null; clearCookie: boolean } {
  const parsed = parseSupportModeCookie(raw, context.now);
  if (parsed.status === "none") return { supportMode: null, clearCookie: false };
  if (parsed.status !== "active" || !context.isOperator || !context.hasAccess) {
    return { supportMode: null, clearCookie: true };
  }
  return { supportMode: parsed.value, clearCookie: false };
}

const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
/** GET 인데 상태를 바꾸는 route 묶음(2026-12-09 조사) — 지원 보기에서는 쓰기로 본다. */
const GET_WRITE_PREFIXES = ["/api/integrations/", "/api/dev/"];

/**
 * 지원 보기에서 막을 요청인가 — 읽기 메서드가 아니면 **주소와 상관없이** 쓰기(서버 액션은 화면 주소로 오는 POST),
 * 그리고 GET 으로 쓰는 route 몇 곳. 끝내기 자리는 부르는 쪽이 `isSupportModeExemptPath` 로 먼저 뺀다.
 */
export function isSupportModeWriteRequest(method: string, pathname: string): boolean {
  if (!READ_METHODS.has(method.toUpperCase())) return true;
  return GET_WRITE_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

/**
 * 지원 보기에서 **열지 않는 화면**(Q2) — 비밀값(연동 토큰 · 웹훅 비밀값 · Slack 설정 · 초대 코드 · 출퇴근 QR 토큰)이 보이는 곳과 직원 앱 전용 숨은 화면.
 * 미들웨어가 쿠키만 보고(닫힌 쪽) 화면은 표면 첫 화면으로 돌려보내고 `/api` 는 403, 세션(`session.ts`)도 이 주소에서는 지원 세션을
 * 만들지 않는다(R1 — 둘이 같은 판정 하나). 늘리면 문서 14 「지원 보기」 표도 같이.
 */
export const SUPPORT_MODE_SECRET_PATH_PREFIXES = [
  "/admin/settings/integrations", // Slack · Beds24 연결(토큰 · 웹훅) — page.tsx
  "/mobile/settings/integrations", // 같은 것 모바일(+ /beds24 · /slack)
  "/admin/settings/invite-codes", // 회사 초대 코드
  "/admin/users/invites", // 초대 코드 · 링크
  "/mobile/users/invites",
  "/admin/settings/attendance", // 출퇴근 현장 QR 토큰(+ /print)
  "/mobile/app-companion", // 비밀값은 아니다 — 직원 앱 전용 숨은 화면이라 지원 보기에서 열 까닭이 없다
  "/api/integrations", // Slack · Beds24 연결 route(GET install · callback 포함 — integrations.manage)
] as const;

/** 푼 주소는 관리자 · 모바일 화면인데 기록할 주소와 다른가(`/%6Dobile/…` · `/mobile%2F…` · `{uuid}` · 300자 초과) — 열리면 다른 주소로 기록되거나 빠진다. */
function isDisguisedScreenPath(rawPathname: string, decodedPathname: string): boolean {
  return /^\/(admin|mobile)(\/|$)/.test(decodedPathname) && supportViewLogPath(rawPathname) !== decodedPathname;
}

/**
 * 지원 보기에서 열지 않을 주소인가 — 비밀 경로, 그리고 기록과 어긋날 수 있는 변장 주소. 글자 코드(`%2D` 등)는 한 번 풀어 견주고,
 * 풀 수 없는 주소는 막는다(닫힌 쪽).
 */
export function isSupportModeSecretPath(rawPathname: string): boolean {
  let pathname: string;
  try {
    pathname = decodeURIComponent(rawPathname);
  } catch {
    return true;
  }
  if (isDisguisedScreenPath(rawPathname, pathname)) return true;
  return SUPPORT_MODE_SECRET_PATH_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

/** 지원 보기 중 로그아웃 자리(POST, 쿠키 지움 · 고객 회사에 기록 안 남김) — `src/app/auth/sign-out/route.ts`. */
export const SUPPORT_MODE_SIGN_OUT_PATH = "/auth/sign-out";

/** 쓰기 막기에서 빠지는 자리 — 끝내기 · 로그아웃 둘뿐. 둘 다 쿠키를 지우기만 하고 고객 데이터에 쓰지 않는다. */
export function isSupportModeExemptPath(pathname: string): boolean {
  return pathname === SUPPORT_MODE_EXIT_PATH || pathname === SUPPORT_MODE_SIGN_OUT_PATH;
}

/**
 * 화면을 그리면서 생기는 곁쓰기(읽음 표시 · 마지막 본 시각 · 자동 만들기 · 열람 기록 등)를 **조용히 건너뛸까**(0-G G3 Q5).
 * 지원 보기 중이면 true — 운영자 흔적이 고객 데이터에 남지 않게. 건너뛸 때는 오류 없이 그냥 넘어간다(부르는 쪽이 return).
 * 지원 보기 화면 기록(`platform_access.view`)은 이 규칙 밖이다 — 그건 남겨야 하는 기록이다.
 */
export function shouldSkipSideEffectWrite(session: Pick<AppSession, "supportMode"> | null | undefined): boolean {
  return Boolean(session?.supportMode);
}

/**
 * 화면에 보이는 단계(0-J J6c) — 표시 전용. 지원 보기면 「Foldy 지원」, 활성 플랫폼 운영자면 「개발자」(J-D7), 그 밖엔 멤버십 단계
 * (모르면 null). 역할 이름은 쓰지 않는다.
 */
export type DisplayTier = NonNullable<AppSession["user"]["orgTier"]> | "developer" | "support";
export function displayTierOf(session: Pick<AppSession, "user" | "supportMode">): DisplayTier | null {
  if (session.supportMode) return "support";
  if (session.user.platformOperator) return "developer";
  return session.user.orgTier;
}

/**
 * @deprecated J6c-3 — `displayTierOf` 로 옮긴다(셸 · 계정 화면이 아직 부름). 단계에서 만든 옛 이름표 키를 돌려준다(표시 전용).
 * - 지원 보기 세션이면 「Foldy 지원」(0-G Q2 — 운영자가 회사 대표로 보이지 않게).
 * - 활성 플랫폼 운영자면 「개발자」(0-J J-D7 — 계정 메뉴 · 프로필 · 회사 바꾸기 줄). 회사 안 권한은 멤버십 단계 그대로.
 */
export type DisplayRole = LegacyRoleKey | "support";
export function displayRoleOf(session: Pick<AppSession, "user" | "supportMode">): DisplayRole {
  if (session.supportMode) return "support";
  return session.user.platformOperator ? "developer_super_admin" : legacyRoleForTier(session.user.orgTier);
}

/** 회사 바꾸기 목록의 표시용 줄 — 활성 운영자면 줄마다 역할을 「개발자」로(J-D7). 고르는 값(id) · 단계(tier)는 그대로. */
export function displaySwitchableOrganizations(
  session: Pick<AppSession, "user" | "supportMode" | "switchableOrganizations">,
): NonNullable<AppSession["switchableOrganizations"]> {
  const list = session.switchableOrganizations ?? [];
  if (session.supportMode || !session.user.platformOperator) return list;
  return list.map((org) => ({ ...org, role: "developer_super_admin" as const }));
}

/**
 * 요청 메서드를 세션까지 넘기는 헤더(H1 둘째 막). 미들웨어가 **늘 덮어써서** 넘긴다(바깥에서 온 값은 버려진다).
 * 화면 그리기 · 서버 액션 안에서는 메서드를 읽을 길이 이것뿐이다 — 없으면 못 읽은 것으로 보고 닫는다.
 */
export const SUPPORT_MODE_METHOD_HEADER = "x-foldy-request-method";

/**
 * 지원 보기 세션을 줘도 되는 요청인가 — GET · HEAD 만. 헤더 · content-type 은 보지 않는다(Next 16 은 `Next-Action` 없는
 * multipart · urlencoded POST 도 서버 액션으로 받는다). 메서드를 못 읽었으면(null · 빈 값) false = 세션 없음(닫힌 쪽).
 */
export function isSupportModeReadMethod(method: string | null | undefined): boolean {
  const upper = (method ?? "").trim().toUpperCase();
  return upper === "GET" || upper === "HEAD";
}

/** 요청 주소(쿼리 없이)를 세션까지 넘기는 헤더 — 메서드 헤더와 같이 미들웨어가 늘 덮어쓴다(R1 비밀 경로 판정용). */
export const SUPPORT_MODE_PATH_HEADER = "x-foldy-request-path";

/**
 * 세션이 이 요청에 지원 보기 세션을 만들어도 되는가 — 읽기 메서드(GET · HEAD)이고, 주소를 읽었고, 비밀 경로가 아닐 때만.
 * 하나라도 못 읽었으면 false(닫힌 쪽). 미들웨어의 막기와 같은 판정(`isSupportModeSecretPath`)을 쓴다.
 */
export function supportSessionRequestAllowed(request: {
  method: string | null;
  pathname: string | null;
  /** `Next-Action` 헤더 값(있으면 서버 액션) — 넘긴 메서드 헤더가 무엇이든 막는다(3차, 겹 하나 더). */
  nextAction?: string | null;
  /** content-type — 폼 POST(multipart · urlencoded)면 넘긴 메서드 헤더가 무엇이든 막는다. */
  contentType?: string | null;
}): boolean {
  if (!isSupportModeReadMethod(request.method)) return false;
  if (request.nextAction != null) return false;
  const contentType = (request.contentType ?? "").toLowerCase();
  if (contentType.includes("multipart/form-data") || contentType.includes("application/x-www-form-urlencoded")) return false;
  if (!request.pathname || !request.pathname.startsWith("/")) return false;
  return !isSupportModeSecretPath(request.pathname);
}

/** 다른 사이트에서 보낸 요청인가 — Origin 이 있고 우리 주소와 다르면 true(없으면 같은 사이트 탐색 · 서버 호출로 본다). */
export function isForeignOrigin(origin: string | null, selfOrigin: string): boolean {
  return Boolean(origin) && origin !== selfOrigin;
}

/**
 * 화면 기록 줄이기(M1) — 같은 (승인, 주소) 는 `windowMs` 안에 한 번만. `router.refresh()` · 주기 새로고침이 줄을 늘리지 않게.
 * **서버 메모리**에만 둔다(쿠키에 두면 운영자가 지워 · 바꿔 기록을 피할 수 있다). 인스턴스가 여럿이면 각자 한 번씩 — 넘치는 쪽으로만
 * 틀린다(빠뜨리지 않음). `max` 를 넘으면 오래된 것부터 버린다.
 */
export function createSupportViewDeduper(windowMs = 10 * 60_000, max = 2000) {
  const seen = new Map<string, number>();
  const keyOf = (grantId: string, pathname: string) => `${grantId}|${pathname.split(/[?#]/, 1)[0]}`;
  return {
    /** 최근 10분 안에 기록됐다고 표시된 적이 없으면 true. 표시는 하지 않는다 — 기록이 성공했을 때만 `markLogged`. */
    shouldLog(grantId: string, pathname: string, now: number): boolean {
      const last = seen.get(keyOf(grantId, pathname));
      return last === undefined || now - last >= windowMs;
    },
    /** RPC 가 true 를 돌려준 뒤에만 부른다(실패 · false 면 다음 요청이 다시 시도 — 3차). */
    markLogged(grantId: string, pathname: string, now: number): void {
      const key = keyOf(grantId, pathname);
      seen.delete(key);
      seen.set(key, now);
      while (seen.size > max) {
        const oldest = seen.keys().next().value;
        if (oldest === undefined) break;
        seen.delete(oldest);
      }
    },
  };
}

/**
 * 기록에 넘길 화면 주소 — DB `log_platform_access_view` 와 같은 규칙(`^/(admin|mobile)(/[A-Za-z0-9._~/-]*)?$` · 300자 이하).
 * Next 가 `[id]` 를 풀어 화면을 열므로 칸마다 글자 코드를 **한 번** 푼다. 풀 수 없거나 규칙에 안 맞는 칸(한글 · 칸 안의 빗금 · 너무 긴 칸)부터는
 * 버리고 맞는 앞부분으로 남긴다 — 기록을 건너뛰지 않는다. null 은 관리자 · 모바일 밖일 때뿐.
 */
export const SUPPORT_VIEW_PATH_MAX = 300;
const SUPPORT_VIEW_SEGMENT = /^[A-Za-z0-9._~-]*$/;
export function supportViewLogPath(pathname: string): string | null {
  const [, surface, ...segments] = (pathname.split(/[?#]/, 1)[0] ?? "").split("/");
  if (!pathname.startsWith("/") || (surface !== "admin" && surface !== "mobile")) return null;
  let path = `/${surface}`;
  for (const raw of segments) {
    let segment: string;
    try {
      segment = decodeURIComponent(raw);
    } catch {
      break;
    }
    if (!SUPPORT_VIEW_SEGMENT.test(segment) || path.length + 1 + segment.length > SUPPORT_VIEW_PATH_MAX) break;
    path += `/${segment}`;
  }
  return path;
}

/** DB 함수의 `v_kinds` 와 같은 목록(시험이 견준다). 여기 없는 종류를 그대로 넘기면 DB 가 false 로 버린다. */
export const SUPPORT_SCREEN_KINDS: ReadonlySet<string> = new Set([
  "home", "activity-log", "ai", "ai-replies", "announcements", "attendance", "board", "board-reports", "bugs", "calendar", "checkin",
  "cleaning", "cleaning-assign", "complaints", "directory", "handoffs", "linen-return", "lost-found", "maintenance", "messages",
  "no-access", "notifications", "ops", "orders", "payroll", "recruit", "recurring-work", "requests", "settings",
  "shift", "suggestions", "tasks", "unavailable", "users",
]);

/** 화면 주소 → 표면 · 대상 종류(첫 칸). `/admin` · `/mobile` 밖이면 null(기록 안 함). */
export function supportScreenTarget(pathname: string): { surface: "admin" | "mobile"; kind: string } | null {
  const match = /^\/(admin|mobile)(?:\/([^/?#]+))?(?:[/?#]|$)/.exec(pathname);
  if (!match) return null;
  const surface = match[1] as "admin" | "mobile";
  const kind = (match[2] ?? "home").toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 60) || "home";
  return { surface, kind };
}

/** `current_platform_access(org)` 한 줄(0-G G3 DB — 부른 운영자 본인의 활성 승인, 0~1줄). */
export type PlatformAccessRow = { grant_id: string; expires_at: string };

/**
 * 쿠키의 승인이 서버가 돌려준 활성 승인과 맞는가 — 순수 판정. grant id 가 같고 now < expires_at 이고,
 * **쿠키의 만료가 DB 만료보다 늦지 않을 때만** true(R1 — 쿠키 만료는 DB 만료를 초 단위로 내림한 값이라 같거나 이르다).
 * 모양이 틀린 줄 · 읽을 수 없는 시각 · 쿠키 만료를 못 읽으면 버린다(닫힌 쪽).
 */
export function grantMatchesSupportMode(rows: unknown, mode: Pick<SupportMode, "grantId" | "expiresAt">, now: number): boolean {
  if (!Array.isArray(rows)) return false;
  const cookieExpires = Date.parse(mode.expiresAt);
  if (!Number.isFinite(cookieExpires)) return false;
  return rows.some((row: unknown) => {
    if (!row || typeof row !== "object") return false;
    const { grant_id, expires_at } = row as Partial<PlatformAccessRow>;
    if (typeof grant_id !== "string" || typeof expires_at !== "string") return false;
    const expires = Date.parse(expires_at);
    return (
      grant_id.toLowerCase() === mode.grantId.toLowerCase() && Number.isFinite(expires) && now < expires && cookieExpires <= expires
    );
  });
}

/** rpc 하나를 받는 최소 모양(DB 타입에 아직 없어도 쓰게 — 0-G G3 DB 쪽이 더한다). */
type RpcClient = {
  rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>;
};

/**
 * 서버에 다시 묻는다(Q3) — `current_platform_access(org)` 가 돌려준 부른 사람 본인의 활성 승인이 **쿠키의 승인 id** 와 같고
 * 아직 안 지났을 때만 true. **사용자 클라이언트로** 부른다(`auth.uid()` 기준). 실패 · 모양이 틀린 답은 false(닫힌 쪽).
 * `has_platform_access` 는 RLS 용으로 DB 에 남는다(앱은 부르지 않는다).
 */
export async function checkPlatformAccess(client: unknown, mode: Pick<SupportMode, "organizationId" | "grantId" | "expiresAt">, now: number): Promise<boolean> {
  try {
    const { data, error } = await (client as RpcClient).rpc("current_platform_access", { org: mode.organizationId });
    return !error && grantMatchesSupportMode(data, mode, now);
  } catch {
    return false;
  }
}

/**
 * 지원 보기 화면 한 장 기록(Q 로그) — DB RPC `log_platform_access_view` 가 승인(본인 · 그 회사 · 승인됨 · 안 지남 · 안 닫힘)을
 * 다시 확인하고 `audit_logs` 에 한 줄(actor_name 「Foldy 운영팀 · 이름」, 묶음 키 등은 DB 가 채움). **운영자 본인 사용자 클라이언트로.**
 * 미들웨어(엣지)에서 부르므로 서버 전용 import 없음, 던지지 않는다. 기록됐으면 true.
 */
export async function logSupportScreenView(
  client: unknown,
  input: { organizationId: string; grantId: string; pathname: string },
): Promise<boolean> {
  const path = supportViewLogPath(input.pathname);
  const target = path && supportScreenTarget(path);
  if (!target) return false;
  try {
    const { data, error } = await (client as RpcClient).rpc("log_platform_access_view", {
      target_organization_id: input.organizationId,
      access_grant_id: input.grantId,
      screen_path: path,
      // 모르는 종류는 home 으로 — 어느 화면인지는 주소가 말한다.
      screen_kind: SUPPORT_SCREEN_KINDS.has(target.kind) ? target.kind : "home",
      screen_surface: target.surface,
    });
    if (error) console.warn("[support-mode] screen log failed");
    return !error && data === true;
  } catch {
    console.warn("[support-mode] screen log threw");
    return false;
  }
}

/**
 * 기록하지 않아도 되는 미리 받기인가 — Next 가 화면 본문을 빼고 주는 조합(`rsc: 1` + `next-router-prefetch: 1`)만 true.
 * - `purpose` · `sec-purpose` 는 보지 않는다: Next 는 이 헤더와 상관없이 화면 전체를 주고, 브라우저 미리 받기 · 미리 그리기는 나중에 요청 없이
 *   그 화면을 보여 준다. `rsc` 없이 `next-router-prefetch` 만 있어도 문서 전체가 나간다.
 * - Next 16 은 미들웨어에 넘기기 전에 `rsc` · `next-router-prefetch` 를 지운다(`FLIGHT_HEADERS`). 그래서 지금 미들웨어에서는 늘 false 이고,
 *   링크 미리 받기도 기록된다(빠뜨리지 않는 쪽). 문서 14 「지원 보기」 ③.
 */
export function isPrefetchRequest(headers: Headers): boolean {
  return headers.get("rsc") === "1" && headers.get("next-router-prefetch") === "1";
}
