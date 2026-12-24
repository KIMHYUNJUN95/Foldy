import "server-only";

import { requireAppSession, type AppRequestContext } from "@/lib/app-api/auth";
import type { AppApiErrorKey } from "@/lib/app-api/contract/errors";
import {
  GUEST_MESSAGES_LIMITS,
  parseGuestConversationId,
  parseGuestConversationListQuery,
  parseGuestConversationMoreQuery,
  parseGuestRowsRequest,
  parseGuestSearchRequest,
  type AppGuestConversationMoreSuccess,
  type AppGuestConversationListSuccess,
  type AppGuestConversationSuccess,
  type AppGuestLive,
  type AppGuestRowsSuccess,
  type AppGuestSearchSuccess,
} from "@/lib/app-api/contract/guest-messages";
import { appError, appJson, readJsonBody } from "@/lib/app-api/respond";
import { createAppUserClient } from "@/lib/app-api/supabase";
import {
  getGuestConversationCore,
  getGuestConversationRowsCore,
  guestReadGate,
  listGuestConversationsCore,
  listMoreGuestConversationsCore,
  readOpenHandoffWith,
  searchGuestConversationsCore,
  type GetGuestConversationCoreResult,
  type GetGuestConversationRowsCoreResult,
  type GuestReadAuth,
  type GuestReadDeps,
  type GuestReadErrorKey,
  type ListGuestConversationsCoreResult,
  type ListMoreGuestConversationsCoreResult,
  type SearchGuestConversationsCoreResult,
} from "@/lib/guest-messages/read-core";
import { guestLiveTopic, LIVE_BROADCAST_EVENT } from "@/lib/live-sources";
import { hasOrganizationContext } from "@/lib/session-context";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

/**
 * R2-3 — 손님 메시지 읽기 API 의 몸통. route 파일은 이 함수들만 부른다(docs/planning/23a §5).
 *
 * 여기에 **권한 규칙은 없다** — 웹 액션과 같은 판정(`guestReadGate`)과 같은 읽기 본체(`read-core`)를 부를 뿐이다.
 * 다른 것은 셋: ① 세션이 쿠키가 아니라 Bearer 토큰에서 온다 ② 「넘긴 일」을 읽는 RLS 클라이언트가 그 토큰으로 만들어진다
 * ③ 입력을 계약의 파서로 먼저 걸러 아는 칸의 모르는 값 · 넘치는 값을 `invalid_request` 로 돌려보낸다(웹은 기본값으로 읽는다).
 *    몸통의 **모르는 칸은 무시**한다(검색 · 줄 다시 읽기 같음) — 값은 어디에도 쓰지 않는다(회사 id 를 넣어도 세션의 회사).
 * 회사 id 는 요청에서 받지 않는다. 기록에는 대화 내용 · 손님 정보 · 입력값을 남기지 않는다(본체의 기록도 단계 이름과 오류 종류뿐).
 */

// ── 계약 ↔ 서버 타입 ─────────────────────────────────────────────────────────────────────────────
// 계약 폴더는 서버 타입을 가져올 수 없어 모양을 손으로 적었다. 한쪽만 바뀌면 여기서 `tsc` 가 멈춘다.
// 엄밀한 같음 — 「서로 넣을 수 있다」만 보면 선택 칸(`x?:`)이 늘거나 `any` 가 끼어도 통과한다. 그래서 교차 타입 · Omit 을
// 깊게 펼친 뒤(모양은 같은데 쓰는 법만 다른 경우를 없앰) 타입 변수 자리에서 비교한다(선택 칸 · readonly · any 까지 가른다).
type Expand<T> = T extends (...args: never[]) => unknown
  ? T
  : T extends readonly (infer Item)[]
    ? Expand<Item>[]
    : T extends object
      ? { [K in keyof T]: Expand<T[K]> }
      : T;
type Exact<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Same<A, B> = Exact<Expand<A>, Expand<B>>;
type Success<T> = Extract<T, { ok: true }>;
type ApiOnly<T, K extends keyof T> = Omit<T, K>;

const CONTRACT_MATCHES_SERVER: [
  Same<Success<ListGuestConversationsCoreResult>, ApiOnly<AppGuestConversationListSuccess, "live">>,
  Same<Success<ListMoreGuestConversationsCoreResult>, AppGuestConversationMoreSuccess>,
  Same<Success<GetGuestConversationRowsCoreResult>, AppGuestRowsSuccess>,
  Same<Success<SearchGuestConversationsCoreResult>, AppGuestSearchSuccess>,
  Same<Success<GetGuestConversationCoreResult>, ApiOnly<AppGuestConversationSuccess, "live" | "mediaExpiresAt">>,
] = [true, true, true, true, true];
void CONTRACT_MATCHES_SERVER;

// ── 공통 ─────────────────────────────────────────────────────────────────────────────────────────

const ERROR_KEYS: Record<GuestReadErrorKey, AppApiErrorKey> = {
  invalid: "invalid_request",
  forbidden: "forbidden",
  not_found: "not_found",
  failed: "failed",
};

type Allowed = { auth: GuestReadAuth; context: AppRequestContext };

/** 토큰 → 세션 → 회사 맥락 → 읽기 권한. 입력은 이 뒤에 본다(권한 없는 사람에게 입력 오류를 알려 주지 않는다). */
async function allow(request: Request): Promise<{ ok: true; value: Allowed } | { ok: false; response: Response }> {
  const context = await requireAppSession(request, "read");
  if (!context.ok) return context;
  if (!hasOrganizationContext(context.value.session)) return { ok: false, response: appError("operator_only") };
  const gate = guestReadGate(context.value.session);
  if (!gate.ok) return { ok: false, response: appError(ERROR_KEYS[gate.errorKey]) };
  const { ok: _ok, ...auth } = gate;
  void _ok;
  return { ok: true, value: { auth, context: context.value } };
}

/**
 * 읽기 본체에 넘길 것 — 표 읽기는 웹과 같은 서비스 클라이언트(본체가 회사 필터를 직접 건다), 「넘긴 일」만 토큰의 RLS 클라이언트.
 * RLS 클라이언트는 필요할 때 만든다(다른 회사 · 없는 대화에서는 만들지도 않는다).
 */
function readDeps({ context }: Allowed): GuestReadDeps {
  return {
    db: getSupabaseServiceClient(),
    readOpenHandoff: (organizationId, conversationId) =>
      readOpenHandoffWith(createAppUserClient(context.session, context.accessToken), organizationId, conversationId),
  };
}

function liveOf(auth: GuestReadAuth): AppGuestLive {
  return { topic: guestLiveTopic(auth.organizationId), event: LIVE_BROADCAST_EVENT, organizationId: auth.organizationId };
}

function queryOf(request: Request): Record<string, string> {
  return Object.fromEntries(new URL(request.url).searchParams);
}

function failure(result: { ok: false; errorKey: GuestReadErrorKey }): Response {
  return appError(ERROR_KEYS[result.errorKey]);
}

// ── 주소별 ───────────────────────────────────────────────────────────────────────────────────────

/** `GET /conversations` — 목록(상태 · 건물 · 채널, 처리 끝 따라잡기). */
export async function handleGuestConversationList(request: Request): Promise<Response> {
  const allowed = await allow(request);
  if (!allowed.ok) return allowed.response;
  const input = parseGuestConversationListQuery(queryOf(request));
  if (!input.ok) return appError("invalid_request");
  const result = await listGuestConversationsCore(allowed.value.auth, readDeps(allowed.value), input.value);
  if (!result.ok) return failure(result);
  return appJson({ ...result, live: liveOf(allowed.value.auth) } satisfies AppGuestConversationListSuccess);
}

/** `GET /conversations/more` — 처리 끝 다음 쪽. */
export async function handleGuestConversationMore(request: Request): Promise<Response> {
  const allowed = await allow(request);
  if (!allowed.ok) return allowed.response;
  const input = parseGuestConversationMoreQuery(queryOf(request));
  if (!input.ok) return appError("invalid_request");
  const result = await listMoreGuestConversationsCore(allowed.value.auth, readDeps(allowed.value), input.value);
  if (!result.ok) return failure(result);
  return appJson(result satisfies AppGuestConversationMoreSuccess);
}

/** `POST /search` — 회사의 대화 전체에서 찾기. 읽기지만 검색어(손님 이름 · 전화번호)가 주소 · 접속 기록에 남지 않게 몸통으로 받는다. */
export async function handleGuestSearch(request: Request): Promise<Response> {
  const allowed = await allow(request);
  if (!allowed.ok) return allowed.response;
  const body = await readJsonBody(request);
  if (!body.ok) return appError("invalid_request");
  const input = parseGuestSearchRequest(body.value);
  if (!input.ok) return appError("invalid_request");
  const result = await searchGuestConversationsCore(allowed.value.auth, readDeps(allowed.value), input.value);
  if (!result.ok) return failure(result);
  return appJson(result satisfies AppGuestSearchSuccess);
}

/** `POST /rows` — 실시간 신호가 가리킨 줄만 다시 읽기. 읽기지만 id 가 많아 몸통으로 받는다. */
export async function handleGuestRows(request: Request): Promise<Response> {
  const allowed = await allow(request);
  if (!allowed.ok) return allowed.response;
  const body = await readJsonBody(request);
  if (!body.ok) return appError("invalid_request");
  const input = parseGuestRowsRequest(body.value);
  if (!input.ok) return appError("invalid_request");
  const { doneHasMore, ...rest } = input.value;
  const result = await getGuestConversationRowsCore(allowed.value.auth, readDeps(allowed.value), {
    ...rest,
    ...(doneHasMore === null ? {} : { doneHasMore }),
  });
  if (!result.ok) return failure(result);
  return appJson(result satisfies AppGuestRowsSuccess);
}

/** `GET /conversations/:id` — 대화 한 건. 다른 회사의 id 는 없는 id 와 같은 답(`not_found`). */
export async function handleGuestConversation(request: Request, rawId: string): Promise<Response> {
  const allowed = await allow(request);
  if (!allowed.ok) return allowed.response;
  const conversationId = parseGuestConversationId(rawId);
  if (!conversationId) return appError("invalid_request");
  // 사진 주소는 읽는 중에 만들어진다 — 읽기 **전** 시각으로 재야 앱이 끝난 주소를 쓰지 않는다.
  const mediaExpiresAt = new Date(Date.now() + GUEST_MESSAGES_LIMITS.mediaUrlTtlSeconds * 1000).toISOString();
  const result = await getGuestConversationCore(allowed.value.auth, readDeps(allowed.value), conversationId);
  if (!result.ok) return failure(result);
  return appJson({ ...result, mediaExpiresAt, live: liveOf(allowed.value.auth) } satisfies AppGuestConversationSuccess);
}
