"use server";

/**
 * 대화 하나 AI 끄기 · 켜기 · 출처/근거 읽기(AI 손님 메시지 묶음 D) — `/mobile` · `/admin` 메시지함 공용. docs/product/51a §11.
 *
 * - 권한은 `CONVERSATION_AI_TOGGLE_CAPABILITY`(src/config/ai-guest-policy.ts) 한 곳에서만 정한다 —
 *   2026-12-15 사용자 판정: 매니저 · 어드민 모두 끄기 O · 켜기 O, 스태프 · 집주인 · 운영자 X.
 * - 지원 보기(운영자 · 읽기 전용) 세션은 쓰기를 막고 읽기(출처 · 근거 칩 · 근거 글 · KB 개수)는 연다 — E0 결정 4,
 *   KB 표 RLS 지원 읽기 갈래(202701010101). 공용 액션이라 거부는 redirect 없이 `forbidden`.
 * - 조직 id 는 세션에서만. 쓰기는 service_role + 조직 조건(사람 쓰기 RLS 정책 없음).
 */

// 몸통은 `src/lib/guest-messages/conversation-ai-core.ts`(직원 앱 API 와 한 벌 — R2-4). 여기는 쿠키 세션을 얻어 넘기는 껍데기다.
import {
  getConversationAiViewCore,
  getConversationProvenanceCore,
  getEvidenceTextCore,
  pauseConversationAiCore,
  resumeConversationAiCore,
  type ConversationAiToggleResult as CoreConversationAiToggleResult,
  type ConversationAiViewResult as CoreConversationAiViewResult,
  type ConversationProvenanceResult as CoreConversationProvenanceResult,
  type EvidenceTextResult as CoreEvidenceTextResult,
} from "@/lib/guest-messages/conversation-ai-core";
import { getCurrentAppSession } from "@/lib/session";

const viewer = () => getCurrentAppSession().catch(() => null);

export type ConversationAiToggleResult = CoreConversationAiToggleResult;
export type ConversationProvenanceResult = CoreConversationProvenanceResult;
export type ConversationAiViewResult = CoreConversationAiViewResult;
export type EvidenceTextResult = CoreEvidenceTextResult;

/** `minutes` 없음 = 기한 없이 끔(다시 켤 때까지). 있으면 1 ~ 7일 사이 분. */
export async function pauseConversationAi(conversationId: string, minutes?: number | null): Promise<ConversationAiToggleResult> {
  return pauseConversationAiCore(await viewer(), conversationId, minutes);
}

/** 다시 켬 = 회사 설정을 따름(null). */
export async function resumeConversationAi(conversationId: string): Promise<ConversationAiToggleResult> {
  return resumeConversationAiCore(await viewer(), conversationId);
}

/** 대화의 보낸 메시지 출처 · 근거 칩 — 화면(묶음 D ① 시안)이 쓴다. */
export async function getConversationProvenance(conversationId: string): Promise<ConversationProvenanceResult> {
  return getConversationProvenanceCore(await viewer(), conversationId);
}

/** 메시지함 「AI 켜짐 ▾」 · 상태 줄 · 출처 줄이 읽는 대화 AI 상태 한 번에(읽기 — 보기 권한). 51 §6-2a. */
export async function getConversationAiView(conversationId: string): Promise<ConversationAiViewResult> {
  return getConversationAiViewCore(await viewer(), conversationId);
}

/** 근거 칩을 눌렀을 때 — KB 항목 글 하나(보는 사람 언어 › 영어). 이 회사 항목만. 지원 보기도 읽는다(읽기 전용). */
export async function getEvidenceText(itemId: string): Promise<EvidenceTextResult> {
  return getEvidenceTextCore(await viewer(), itemId);
}
