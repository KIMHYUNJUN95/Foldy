import "server-only";

import { requireAppSession, type AppAuthLevel, type AppRequestContext } from "@/lib/app-api/auth";
import type { AppApiErrorKey } from "@/lib/app-api/contract/errors";
import {
  GUEST_ASSIST_LIMITS,
  GUEST_ASSIST_REASON_ERROR,
  GUEST_ASSIST_WRONG_REASONS,
  GUEST_INSERT_KEYS as CONTRACT_INSERT_KEYS,
  GUEST_SAVED_REPLY_VARIABLES,
  GUEST_TASK_KINDS,
  parseGuestAiToggleRequest,
  parseGuestAssistFeedbackRequest,
  parseGuestTaskCreateRequest,
  type AppGuestAccessCodesSuccess,
  type AppGuestAiToggleSuccess,
  type AppGuestAiViewSuccess,
  type AppGuestAssistDraftSuccess,
  type AppGuestAssistOk,
  type AppGuestAssistOverview,
  type AppGuestAssistOverviewSuccess,
  type AppGuestAssistReason,
  type AppGuestCheckNowSuccess,
  type AppGuestEvidenceTextSuccess,
  type AppGuestInsertsSuccess,
  type AppGuestStallSuccess,
  type AppGuestTaskCreateSuccess,
  type AppGuestTaskFormSuccess,
} from "@/lib/app-api/contract/guest-assist";
import { appError, appJson, readJsonBody } from "@/lib/app-api/respond";
import { createAppUserClient } from "@/lib/app-api/supabase";
import type { ConversationAccessCodesResult } from "@/lib/guest-messages/access-codes";
import { getConversationAccessCodesCore } from "@/lib/guest-messages/access-codes-core";
import { ASSIST_WRONG_REASONS, type AssistDraftResult, type AssistOverview } from "@/lib/guest-messages/ai-assist-types";
import { draftGuestReplyCore, getReplyAssistCore, markAssistDiscardedCore, markAssistWrongCore } from "@/lib/guest-messages/assist-core";
import { getComposerInsertsCore, type ComposerInsertsResult } from "@/lib/guest-messages/compose-core";
import {
  getConversationAiViewCore,
  getEvidenceTextCore,
  pauseConversationAiCore,
  resumeConversationAiCore,
  type ConversationAiToggleResult,
  type ConversationAiViewResult,
  type EvidenceTextResult,
} from "@/lib/guest-messages/conversation-ai-core";
import { GUEST_INSERT_KEYS } from "@/lib/guest-messages/guest-info-model";
import { checkGuestMessagesNowCore, type CheckNowResult } from "@/lib/guest-messages/manual-check-core";
import { SAVED_REPLY_VARIABLES } from "@/lib/guest-messages/saved-reply-model";
import { RECONCILE_NOW_INTERVAL_MS } from "@/lib/guest-messages/settings-model";
import { getGuestStallNoticeCore, type GuestStallNoticeResult } from "@/lib/guest-messages/stall-core";
import {
  createTaskFromGuestMessageCore,
  getTaskFormContextCore,
  type CreateTaskFromMessageInput,
  type CreateTaskFromMessageResult,
  type TaskFormContextResult,
} from "@/lib/guest-messages/task-core";
import { LINK_TARGET_TYPES } from "@/lib/guest-messages/task-link-model";
import { hasOrganizationContext } from "@/lib/session-context";

/**
 * R2-4 2차 — 손님 메시지 대화 화면의 도움 기능 API 몸통. route 파일은 이 함수들만 부른다(docs/planning/23a §5 · §7).
 *
 * 여기에 **권한 규칙 · 업무 규칙은 없다.** 토큰에서 세션을 만든 뒤 웹 액션과 **같은 본체**(`*-core.ts`)에 그 세션을 넘긴다 — 누가 할 수 있는지
 * (보기 · 답장 · 관리 · 건물 정보 고치기 · 업무별 권한), 회사 안 id 확인, 부작용(AI 사용량 · 한도 · 활동 로그 · Beds24 조회 간격 · 알림)은 본체가
 * 웹과 똑같이 정한다. 그래서 주소의 id 도 여기서 거르지 않고 그대로 넘긴다(본체가 권한 → 모양 순서로 본다).
 * 다른 것은 셋: ① 세션이 Bearer 토큰에서 오고, 쓰기 · 출입 번호가 실리는 응답 · 바깥 서비스를 부르는 것은 `strict`(호출마다 정지 · 잠금 확인).
 * ② 몸통을 계약의 파서로 거른다(아는 칸의 틀린 모양 → 400, 모르는 칸 무시 — 회사 id 를 넣어도 쓰지 않는다). ③ 본체의 오류 키를 계약의
 * `errorKey` + `reason` 으로 옮긴다. 이 파일은 아무것도 기록하지 않는다 — 출입 번호 · 초안 · 손님 말은 응답 몸통에만 있다.
 * 업무 만들기는 쿠키가 없으므로 사용자 권한(RLS) 클라이언트를 토큰으로 만들어 넘긴다(`createAppUserClient`).
 */

// ── 계약 ↔ 서버 ──────────────────────────────────────────────────────────────────────────────────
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

const CONTRACT_MATCHES_SERVER: [
  Same<AssistOverview, AppGuestAssistOverview>,
  Same<Success<AssistDraftResult>, AppGuestAssistDraftSuccess>,
  Same<Success<ComposerInsertsResult>, AppGuestInsertsSuccess>,
  Same<Success<ConversationAccessCodesResult>, AppGuestAccessCodesSuccess>,
  Same<Success<ConversationAiViewResult>, AppGuestAiViewSuccess>,
  Same<Success<ConversationAiToggleResult>, AppGuestAiToggleSuccess>,
  Same<Success<EvidenceTextResult>, AppGuestEvidenceTextSuccess>,
  Same<Success<TaskFormContextResult>, AppGuestTaskFormSuccess>,
  Same<Success<CreateTaskFromMessageResult>, AppGuestTaskCreateSuccess>,
  Same<Success<GuestStallNoticeResult>, AppGuestStallSuccess>,
  Same<Success<CheckNowResult>, AppGuestCheckNowSuccess>,
  Exact<(typeof GUEST_ASSIST_WRONG_REASONS)[number], (typeof ASSIST_WRONG_REASONS)[number]>,
  Exact<(typeof GUEST_TASK_KINDS)[number], (typeof LINK_TARGET_TYPES)[number]>,
  Exact<(typeof CONTRACT_INSERT_KEYS)[number], (typeof GUEST_INSERT_KEYS)[number]>,
  Exact<(typeof GUEST_SAVED_REPLY_VARIABLES)[number], (typeof SAVED_REPLY_VARIABLES)[number]>,
  Exact<typeof GUEST_ASSIST_LIMITS.checkNowIntervalSeconds, 60>,
] = [true, true, true, true, true, true, true, true, true, true, true, true, true, true, true, true];
void CONTRACT_MATCHES_SERVER;

// ── 공통 ─────────────────────────────────────────────────────────────────────────────────────────

/** 본체들의 오류 키(이름이 겹치는 것은 계약의 까닭 이름으로 바꾼다). 본체에 새 키가 생기면 `tsc` 가 여기서 멈춘다. */
type CoreErrorKey =
  | Extract<AssistDraftResult, { ok: false }>["errorKey"]
  | Extract<CreateTaskFromMessageResult, { ok: false }>["errorKey"]
  | Extract<CheckNowResult, { ok: false }>["errorKey"]
  | Extract<ConversationAiViewResult, { ok: false }>["error"];

const ERROR_OF: Record<CoreErrorKey, { errorKey: AppApiErrorKey; reason?: AppGuestAssistReason }> = {
  forbidden: { errorKey: "forbidden" },
  invalid: { errorKey: "invalid_request" },
  not_found: { errorKey: "not_found" },
  failed: { errorKey: "failed" },
  cap: { errorKey: GUEST_ASSIST_REASON_ERROR.cap, reason: "cap" },
  unavailable: { errorKey: GUEST_ASSIST_REASON_ERROR.assist_unavailable, reason: "assist_unavailable" },
  consent_required: { errorKey: GUEST_ASSIST_REASON_ERROR.consent_required, reason: "consent_required" },
  too_soon: { errorKey: GUEST_ASSIST_REASON_ERROR.too_soon, reason: "too_soon" },
  missing_title: { errorKey: GUEST_ASSIST_REASON_ERROR.missing_title, reason: "missing_title" },
  missing_building: { errorKey: GUEST_ASSIST_REASON_ERROR.missing_building, reason: "missing_building" },
  invalid_room: { errorKey: GUEST_ASSIST_REASON_ERROR.invalid_room, reason: "invalid_room" },
  conflict: { errorKey: GUEST_ASSIST_REASON_ERROR.task_conflict, reason: "task_conflict" },
};

function failure(key: CoreErrorKey): Response {
  const found = ERROR_OF[key] ?? { errorKey: "failed" as const };
  return appError(found.errorKey, {
    ...(found.reason ? { reason: found.reason } : {}),
    ...(key === "too_soon" ? { retryAfterSeconds: Math.round(RECONCILE_NOW_INTERVAL_MS / 1000) } : {}),
  });
}

type Allowed = { ok: true; context: AppRequestContext } | { ok: false; response: Response };

/** 토큰 → 세션 → 회사 맥락. 권한은 본체가 본다. */
async function enter(request: Request, level: AppAuthLevel): Promise<Allowed> {
  const context = await requireAppSession(request, level);
  if (!context.ok) return context;
  if (!hasOrganizationContext(context.value.session)) return { ok: false, response: appError("operator_only") };
  return { ok: true, context: context.value };
}

/** 본체 결과 → 응답. 성공은 그대로(계약과 같은 모양임은 위 표가 본다). */
function reply<T extends { ok: true }>(result: T | { ok: false; errorKey: CoreErrorKey } | { ok: false; error: CoreErrorKey }): Response {
  if (result.ok) return appJson(result);
  return failure("errorKey" in result ? result.errorKey : result.error);
}

// ── AI 도움 ───────────────────────────────────────────────────────────────────────────────────────

/** `GET /conversations/:id/assist` — 추천 문구 · 비슷한 과거 대화 · 한도. 권한 없음 · 꺼짐 · 실패는 `unavailable`(웹과 같이 줄을 숨긴다). */
export async function handleGuestAssist(request: Request, rawId: string): Promise<Response> {
  const entered = await enter(request, "strict");
  if (!entered.ok) return entered.response;
  const overview = await getReplyAssistCore(entered.context.session, rawId);
  return appJson({ ok: true, overview } satisfies AppGuestAssistOverviewSuccess);
}

/** `POST /conversations/:id/assist/draft` — 초안 만들기(회사 AI 사용량을 쓴다 — 자동 재시도 금지). */
export async function handleGuestAssistDraft(request: Request, rawId: string): Promise<Response> {
  const entered = await enter(request, "strict");
  if (!entered.ok) return entered.response;
  return reply(await draftGuestReplyCore(entered.context.session, rawId));
}

/** `POST /assist-drafts/:id/feedback` — 「틀렸어요」 · 버림. */
export async function handleGuestAssistFeedback(request: Request, rawId: string): Promise<Response> {
  const entered = await enter(request, "strict");
  if (!entered.ok) return entered.response;
  const { session } = entered.context;
  const body = await readJsonBody(request);
  const input = body.ok ? parseGuestAssistFeedbackRequest(body.value) : { ok: false as const };
  // 몸통이 틀렸어도 권한 없는 사람에게는 403 이 먼저다 — 본체에 「까닭 없음」으로 넘기면 권한 → 모양 순서로 답한다.
  if (!input.ok) return reply(await markAssistWrongCore(session, { draftId: rawId, reason: undefined as never }));
  const result: AppGuestAssistOk | Awaited<ReturnType<typeof markAssistWrongCore>> =
    input.value.kind === "wrong"
      ? await markAssistWrongCore(session, { draftId: rawId, reason: input.value.reason })
      : await markAssistDiscardedCore(session, rawId);
  return reply(result);
}

// ── 넣기 목록 · 출입 번호 ─────────────────────────────────────────────────────────────────────────

/** `GET /conversations/:id/inserts` — 정해 둔 문구 · 건물 정보(직원용 출입 번호가 실릴 수 있어 strict). */
export async function handleGuestInserts(request: Request, rawId: string): Promise<Response> {
  const entered = await enter(request, "strict");
  if (!entered.ok) return entered.response;
  return reply(await getComposerInsertsCore(entered.context.session, rawId));
}

/** `POST /conversations/:id/access-codes` — 「번호 보기」. */
export async function handleGuestAccessCodes(request: Request, rawId: string): Promise<Response> {
  const entered = await enter(request, "strict");
  if (!entered.ok) return entered.response;
  return reply(await getConversationAccessCodesCore(entered.context.session, rawId));
}

// ── 이 대화의 AI 상태 ─────────────────────────────────────────────────────────────────────────────

/** `GET /conversations/:id/ai` */
export async function handleGuestAiView(request: Request, rawId: string): Promise<Response> {
  const entered = await enter(request, "read");
  if (!entered.ok) return entered.response;
  return reply(await getConversationAiViewCore(entered.context.session, rawId));
}

/** `PUT /conversations/:id/ai` — 이 대화만 AI 멈추기(기한 없음 — 모바일 웹과 같다) · 다시 켜기. */
export async function handleGuestAiToggle(request: Request, rawId: string): Promise<Response> {
  const entered = await enter(request, "strict");
  if (!entered.ok) return entered.response;
  const { session } = entered.context;
  const body = await readJsonBody(request);
  const input = body.ok ? parseGuestAiToggleRequest(body.value) : { ok: false as const };
  // 몸통이 틀리면 본체에 빈 id 로 물어 권한 없음(403)과 모양 틀림(400)을 본체 순서대로 가른다(아무것도 쓰지 않는다).
  if (!input.ok) return reply(await pauseConversationAiCore(session, ""));
  return reply(input.value.paused ? await pauseConversationAiCore(session, rawId) : await resumeConversationAiCore(session, rawId));
}

/** `GET /kb-evidence/:id` — 근거 칩의 글. 회사 지식(안내문 원문)이 실려 나가므로 `strict` — 정지 · 잠긴 계정은 바로 막힌다. */
export async function handleGuestEvidenceText(request: Request, rawId: string): Promise<Response> {
  const entered = await enter(request, "strict");
  if (!entered.ok) return entered.response;
  return reply(await getEvidenceTextCore(entered.context.session, rawId));
}

// ── 대화에서 업무 만들기 ──────────────────────────────────────────────────────────────────────────

/** `GET /conversations/:id/task-form` */
export async function handleGuestTaskForm(request: Request, rawId: string): Promise<Response> {
  const entered = await enter(request, "read");
  if (!entered.ok) return entered.response;
  const { session, accessToken } = entered.context;
  return reply(await getTaskFormContextCore(session, rawId, { supabase: createAppUserClient(session, accessToken) }));
}

/** `POST /conversations/:id/tasks` */
export async function handleGuestTaskCreate(request: Request, rawId: string): Promise<Response> {
  const entered = await enter(request, "strict");
  if (!entered.ok) return entered.response;
  const { session, accessToken } = entered.context;
  const deps = { supabase: createAppUserClient(session, accessToken) };
  const body = await readJsonBody(request, GUEST_ASSIST_LIMITS.taskBodyMaxChars);
  const input = body.ok ? parseGuestTaskCreateRequest(body.value) : { ok: false as const };
  // 몸통이 틀리면 본체에 빈 입력으로 물어 권한 없음(403)을 먼저 답하게 한다(아무것도 만들지 않는다).
  if (!input.ok) return reply(await createTaskFromGuestMessageCore(session, null as unknown as CreateTaskFromMessageInput, deps));
  return reply(await createTaskFromGuestMessageCore(session, { conversationId: rawId, ...input.value }, deps));
}

// ── 받는 통로 멈춤 ────────────────────────────────────────────────────────────────────────────────

/** `GET /stall` — 경고 줄 재료(관리 권한이 없으면 `stall: null`). */
export async function handleGuestStall(request: Request): Promise<Response> {
  const entered = await enter(request, "read");
  if (!entered.ok) return entered.response;
  return reply(await getGuestStallNoticeCore(entered.context.session));
}

/** `POST /check-now` — 지금 확인하기(회사마다 1분에 한 번 · Beds24 조회 한도를 쓴다). */
export async function handleGuestCheckNow(request: Request): Promise<Response> {
  const entered = await enter(request, "strict");
  if (!entered.ok) return entered.response;
  return reply(await checkGuestMessagesNowCore(entered.context.session));
}
