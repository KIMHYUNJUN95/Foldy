"use server";

/**
 * AI 답장 도우미 액션 — PC `/admin/messages` · 모바일 `/mobile/messages` 공용. docs/product/49-guest-message-ai-reply-assist.md §8
 *
 * - 권한: `guest_messages.view` **와** `guest_messages.reply`(답장을 쓸 수 있는 사람만). 거부는 redirect 없이 `forbidden`.
 * - 조직 id 는 세션에서만. service_role + 조직 필터 명시(`ai-assist-server.ts`).
 * - 화면에 던지지 않는다 — 실패는 결과 모양으로(개요는 `unavailable` 로 줄을 숨긴다).
 */

// 몸통은 `src/lib/guest-messages/assist-core.ts`(직원 앱 API 와 한 벌 — R2-4). 여기는 쿠키 세션을 얻어 넘기는 껍데기다.
import {
  draftGuestReplyCore,
  getReplyAssistCore,
  markAssistDiscardedCore,
  markAssistWrongCore,
  type AssistFeedbackResult as CoreAssistFeedbackResult,
} from "@/lib/guest-messages/assist-core";
import type { AssistDraftResult, AssistOverview, AssistWrongReason } from "@/lib/guest-messages/ai-assist-types";
import { getCurrentAppSession } from "@/lib/session";

const viewer = () => getCurrentAppSession().catch(() => null);

export type AssistFeedbackResult = CoreAssistFeedbackResult;

/** 대화를 열 때 — 정해 둔 문구 추천 · 비슷한 과거 대화 · 한도. 무엇이든 실패하면 `unavailable`(줄 숨김). */
export async function getReplyAssist(conversationId: string): Promise<AssistOverview> {
  return getReplyAssistCore(await viewer(), conversationId);
}

/** 「초안 만들기」 — 보는 직원 언어 초안(번역은 기존 흐름). */
export async function draftGuestReply(conversationId: string): Promise<AssistDraftResult> {
  return draftGuestReplyCore(await viewer(), conversationId);
}

/** 「틀렸어요」 — 이유 하나(사실 · 말투 · 빠짐 · 기타). 같은 초안에 여러 번 눌러도 된다. */
export async function markAssistWrong(input: { draftId: string; reason: AssistWrongReason }): Promise<AssistFeedbackResult> {
  return markAssistWrongCore(await viewer(), input);
}

/** 초안을 버림(닫기 · 지우기) — 한 초안에 한 번만 남는다(두 번째는 조용히 무시). */
export async function markAssistDiscarded(draftId: string): Promise<AssistFeedbackResult> {
  return markAssistDiscardedCore(await viewer(), draftId);
}
