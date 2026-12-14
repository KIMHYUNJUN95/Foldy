"use server";

/**
 * 「넘긴 일」 대기함 서버 액션 — PC `/admin/handoffs` · 모바일 `/mobile/handoffs` 공용(AI 손님 메시지 묶음 C). docs/product/51a §9.
 *
 * - 권한은 서버가 본다: `guest_messages.view` **와** `guest_messages.reply`(키 없으면 메뉴도 없고 모든 액션 `forbidden`).
 *   공용 액션이라 거부는 redirect 없이 결과로 돌려준다.
 * - 조직 id 는 언제나 세션에서 온다. 쓰기는 service_role + 조직 조건(사람 쓰기 RLS 정책 없음, 51a §3-3).
 * - 알림 잇기(51a §4-3): 맡기 = 사건 확인(넘김 멈춤) · 닫기 = 사건 닫기 — `src/lib/ai-handoffs/server.ts`.
 */

import type { Capability } from "@/config/capabilities";
import { sendGuestReply } from "@/actions/guest-messages";
import { checkCloseInput, isOpenStatus } from "@/lib/ai-handoffs/model";
import {
  claimHandoffRow,
  clearHandoffNewMessage,
  closeHandoffRow,
  decorateHandoffRow,
  loadHandoffItem,
  loadHandoffQueue,
  loadHandoffRow,
  takeOverHandoffRow,
  undoCloseHandoffRow,
} from "@/lib/ai-handoffs/server";
import type {
  ClaimHandoffResult,
  CloseHandoffResult,
  GetHandoffResult,
  HandoffFailure,
  ListHandoffsResult,
  MarkHandoffSeenResult,
  SendAndCloseHandoffResult,
  TakeOverHandoffResult,
  UndoCloseHandoffResult,
} from "@/lib/ai-handoffs/types";
import { UUID_RE } from "@/lib/guest-messages/inbox-model";
import { getCurrentAppSession, hasOrganizationContext } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

const NEEDED: Capability[] = ["guest_messages.view", "guest_messages.reply"];
const QUESTION_MAX = 2000;

type Gate = { ok: true; organizationId: string; userId: string } | HandoffFailure;

/** `write` = 지원 보기(운영자 · 읽기 전용) 세션은 막는다 — 미들웨어의 POST 막기에만 기대지 않는다(51a §9 결정 — 지원 접근은 읽기만). */
async function gate(write: boolean): Promise<Gate> {
  const session = await getCurrentAppSession().catch(() => null);
  if (!session || !hasOrganizationContext(session)) return { ok: false, error: "forbidden" };
  if (write && session.supportMode) return { ok: false, error: "forbidden" };
  if (!NEEDED.every((key) => session.capabilities.includes(key))) return { ok: false, error: "forbidden" };
  return { ok: true, organizationId: session.organization.id, userId: session.user.id };
}

function validId(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

function logFailure(where: string, error: unknown) {
  console.error(`[ai-handoffs] ${where}`, error instanceof Error ? error.message : "unknown");
}

const failed: HandoffFailure = { ok: false, error: "failed" };

export async function listHandoffs(): Promise<ListHandoffsResult> {
  const auth = await gate(false);
  if (!auth.ok) return auth;
  try {
    const queue = await loadHandoffQueue(getSupabaseServiceClient(), { organizationId: auth.organizationId, userId: auth.userId });
    return { ok: true, ...queue };
  } catch (error) {
    logFailure("list", error);
    return failed;
  }
}

export async function getHandoff(id: string): Promise<GetHandoffResult> {
  const auth = await gate(false);
  if (!auth.ok) return auth;
  if (!validId(id)) return { ok: false, error: "invalid" };
  try {
    const now = new Date();
    const item = await loadHandoffItem(getSupabaseServiceClient(), { organizationId: auth.organizationId, userId: auth.userId, id, now });
    return item ? { ok: true, item, serverNow: now.toISOString() } : { ok: false, error: "not_found" };
  } catch (error) {
    logFailure("get", error);
    return failed;
  }
}

/** 맡기 — 동시에 눌렀으면 한 사람만. 진 사람은 `already_claimed` + 맡은 사람 이름(「방금 ○○님이 맡았어요」). */
export async function claimHandoff(id: string): Promise<ClaimHandoffResult> {
  const auth = await gate(true);
  if (!auth.ok) return auth;
  if (!validId(id)) return { ok: false, error: "invalid" };
  const service = getSupabaseServiceClient();
  try {
    const outcome = await claimHandoffRow(service, { organizationId: auth.organizationId, id, userId: auth.userId });
    if (outcome.ok) return { ok: true, item: await decorateHandoffRow(service, auth.organizationId, auth.userId, outcome.row) };
    if (outcome.error === "already_claimed") {
      const item = await loadHandoffItem(service, { organizationId: auth.organizationId, userId: auth.userId, id });
      return { ok: false, error: "already_claimed", claimedByName: item?.assignedToName ?? null };
    }
    return { ok: false, error: outcome.error };
  } catch (error) {
    logFailure("claim", error);
    return failed;
  }
}

/** 「내가 가져오기」 — 다른 사람이 맡은 일을 나에게(확인 창은 화면). */
export async function takeOverHandoff(id: string): Promise<TakeOverHandoffResult> {
  const auth = await gate(true);
  if (!auth.ok) return auth;
  if (!validId(id)) return { ok: false, error: "invalid" };
  const service = getSupabaseServiceClient();
  try {
    const outcome = await takeOverHandoffRow(service, { organizationId: auth.organizationId, id, userId: auth.userId });
    if (!outcome.ok) return { ok: false, error: outcome.error };
    return { ok: true, item: await decorateHandoffRow(service, auth.organizationId, auth.userId, outcome.row) };
  } catch (error) {
    logFailure("take over", error);
    return failed;
  }
}

/** 닫기 — 이유 넷 + 기타(메모 필수). 스팸 · 답 필요 없음은 `dismissed`, 나머지는 `resolved`. 알림 사건도 닫는다. */
export async function closeHandoff(id: string, reason: string, note?: string | null): Promise<CloseHandoffResult> {
  const auth = await gate(true);
  if (!auth.ok) return auth;
  if (!validId(id)) return { ok: false, error: "invalid" };
  const input = checkCloseInput(reason, note);
  if (!input.ok) return { ok: false, error: input.error };
  const service = getSupabaseServiceClient();
  try {
    const outcome = await closeHandoffRow(service, {
      organizationId: auth.organizationId,
      id,
      userId: auth.userId,
      reason: input.reason,
      status: input.status,
      note: input.note,
    });
    if (!outcome.ok) return { ok: false, error: outcome.error };
    return { ok: true, item: await decorateHandoffRow(service, auth.organizationId, auth.userId, outcome.row) };
  } catch (error) {
    logFailure("close", error);
    return failed;
  }
}

/** 되돌리기(토스트) — 닫은 지 10분 안 · 같은 대화에 새 넘긴 일이 열리지 않았을 때. */
export async function undoCloseHandoff(id: string): Promise<UndoCloseHandoffResult> {
  const auth = await gate(true);
  if (!auth.ok) return auth;
  if (!validId(id)) return { ok: false, error: "invalid" };
  const service = getSupabaseServiceClient();
  try {
    const outcome = await undoCloseHandoffRow(service, { organizationId: auth.organizationId, id, userId: auth.userId });
    if (!outcome.ok) return { ok: false, error: outcome.error };
    return { ok: true, item: await decorateHandoffRow(service, auth.organizationId, auth.userId, outcome.row) };
  } catch (error) {
    logFailure("undo", error);
    return failed;
  }
}

/** 대화를 열어 봄 — 새 메시지 점 끄기. `seenAt` = 화면이 그린 마지막 손님 말 시각(그보다 늦은 말이 있으면 점은 그대로). */
export async function markHandoffSeen(id: string, seenAt: string): Promise<MarkHandoffSeenResult> {
  const auth = await gate(true);
  if (!auth.ok) return auth;
  if (!validId(id)) return { ok: false, error: "invalid" };
  const seenMs = typeof seenAt === "string" ? Date.parse(seenAt) : Number.NaN;
  if (!Number.isFinite(seenMs)) return { ok: false, error: "invalid" };
  try {
    const cleared = await clearHandoffNewMessage(getSupabaseServiceClient(), {
      organizationId: auth.organizationId,
      id,
      userId: auth.userId,
      seenAt: new Date(seenMs).toISOString(),
    });
    return { ok: true, cleared };
  } catch (error) {
    logFailure("seen", error);
    return failed;
  }
}

/**
 * 보내고 닫기 — 메시지함 답장 경로(`sendGuestReply`) 그대로 보내고 「이미 답함」으로 닫는다.
 * 보내기가 실패하면 일은 열린 채(`send_failed` + 메시지함 오류 키) — 화면은 쓴 글을 지킨다.
 * `saveAsKbCandidate` 면 손님 질문 + 이 답을 「승인 대기」 후보(`knowledge_candidates`, source=handoff)로 — 바로 KB 가 되지 않는다.
 */
export async function sendAndCloseHandoff(input: {
  id: string;
  body: string;
  idempotencyKey: string;
  /** 번역해서 보낼 때 직원이 쓴 원문 · 고른 언어(메시지함 답장과 같음). */
  original?: string | null;
  bodyLang?: string | null;
  /** 사진 경로 — `sendGuestReply` 의 `photos` 와 같음(`prepareGuestReplyPhotoUpload` 로 올린 것, 5장까지). 사진이 있으면 글은 비워도 된다. */
  photos?: string[] | null;
  /** AI 초안에서 시작한 답장 — `sendGuestReply` 의 `assistDraftId` 그대로(초안 자리 표시 검사 · 「그대로 / 고쳐 보냄」 기록). */
  assistDraftId?: string | null;
  saveAsKbCandidate?: boolean;
}): Promise<SendAndCloseHandoffResult> {
  const auth = await gate(true);
  if (!auth.ok) return auth;
  if (!validId(input?.id)) return { ok: false, error: "invalid" };
  const service = getSupabaseServiceClient();
  try {
    const row = await loadHandoffRow(service, auth.organizationId, input.id);
    if (!row) return { ok: false, error: "not_found" };
    if (!isOpenStatus(row.status)) return { ok: false, error: "already_closed" };
    if (!row.conversation_id) return { ok: false, error: "invalid" };
    // 다른 사람이 맡은 일에는 답하지 않는다 — 「내가 가져오기」 뒤에만(51a §9 결정 2).
    if (row.status === "claimed" && row.assigned_to !== auth.userId) return { ok: false, error: "forbidden" };

    const sent = await sendGuestReply({
      conversationId: row.conversation_id,
      body: input.body,
      idempotencyKey: input.idempotencyKey,
      original: input.original ?? null,
      bodyLang: input.bodyLang ?? null,
      photos: input.photos ?? null,
      assistDraftId: input.assistDraftId ?? null,
      handoffId: row.id,
    });
    if (!sent.ok) {
      if (sent.errorKey === "forbidden") return { ok: false, error: "forbidden" };
      return { ok: false, error: "send_failed", sendErrorKey: sent.errorKey };
    }

    // 답장 경로가 이미 닫았다(이유 「이미 답함」). 같은 키로 두 번 와서(duplicate) 닫지 않았으면 여기서 닫는다.
    let closedRow = await loadHandoffRow(service, auth.organizationId, row.id);
    if (closedRow && isOpenStatus(closedRow.status)) {
      const closed = await closeHandoffRow(service, {
        organizationId: auth.organizationId,
        id: row.id,
        userId: auth.userId,
        reason: "already_replied",
        status: "resolved",
        note: null,
      });
      if (closed.ok) closedRow = closed.row;
    }
    if (!closedRow) return { ok: false, error: "not_found" };
    // 보내는 사이 남이 가져갔거나 남이 닫았다 — 답장은 나갔지만 내가 닫은 게 아니다(되돌리기 없음).
    const closedByMe = !isOpenStatus(closedRow.status) && closedRow.resolved_by === auth.userId;
    if (!closedByMe) {
      return {
        ok: true,
        sent: true,
        closed: false,
        reason: isOpenStatus(closedRow.status) ? "taken_over" : "closed_elsewhere",
        item: await decorateHandoffRow(service, auth.organizationId, auth.userId, closedRow),
        outboxId: sent.outboxId,
        sendEnabled: sent.sendEnabled,
        kbCandidateId: null,
      };
    }

    let kbCandidateId: string | null = null;
    const answerText = typeof input.original === "string" && input.original.trim() ? input.original.trim() : (input.body ?? "").trim();
    if (input.saveAsKbCandidate === true && answerText) {
      kbCandidateId = await saveHandoffCandidate(service, {
        organizationId: auth.organizationId,
        handoffId: row.id,
        conversationId: row.conversation_id,
        buildingId: row.building_id,
        reasonCode: row.reason_code,
        createdAt: row.created_at,
        answer: answerText,
      });
    }
    return {
      ok: true,
      sent: true,
      closed: true,
      item: await decorateHandoffRow(service, auth.organizationId, auth.userId, closedRow),
      closedHandoffIds: [row.id, ...(sent.closedHandoffIds ?? []).filter((closedId) => closedId !== row.id)],
      outboxId: sent.outboxId,
      sendEnabled: sent.sendEnabled,
      kbCandidateId,
    };
  } catch (error) {
    logFailure("send and close", error);
    return failed;
  }
}

/** 승인 대기 후보 하나(같은 넘긴 일은 한 번만 — (조직, source, source_ref) 고유). 실패는 로그만 — 답장은 이미 나갔다. */
async function saveHandoffCandidate(
  service: ReturnType<typeof getSupabaseServiceClient>,
  input: {
    organizationId: string;
    handoffId: string;
    conversationId: string;
    buildingId: string | null;
    reasonCode: string;
    createdAt: string;
    answer: string;
  },
): Promise<string | null> {
  const question = await service
    .from("guest_messages")
    .select("body")
    .eq("organization_id", input.organizationId)
    .eq("conversation_id", input.conversationId)
    .eq("direction", "guest")
    .lte("sent_at", input.createdAt)
    .order("sent_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (question.error) logFailure("candidate question read", question.error);
  const res = await service
    .from("knowledge_candidates")
    .upsert(
      {
        organization_id: input.organizationId,
        source: "handoff",
        source_ref: `handoff:${input.handoffId}`,
        building_id: input.buildingId,
        draft_body: {
          kind: "handoff",
          handoff_id: input.handoffId,
          conversation_id: input.conversationId,
          reason_code: input.reasonCode,
          question: question.data?.body ? question.data.body.slice(0, QUESTION_MAX) : null,
          answer: input.answer.slice(0, QUESTION_MAX),
        },
      },
      { onConflict: "organization_id,source,source_ref", ignoreDuplicates: true },
    )
    .select("id")
    .maybeSingle();
  if (res.error) {
    logFailure("candidate save", res.error);
    return null;
  }
  return res.data?.id ?? null;
}
