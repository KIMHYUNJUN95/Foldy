/**
 * 메시지함 ① 화면이 읽는 대화 AI 상태 — 순수 함수 · 타입(서버 액션 · 시험 · 화면 공용). docs/product/51 §6-2a · 51a §11.
 * DB 를 부르지 않는다(서버 짝: `src/actions/guest-conversation-ai.ts` 의 `getConversationAiView`).
 */

import type { EvidenceChip, MessageProvenance } from "@/lib/ai/provenance-types";

export type { EvidenceChip, MessageProvenance };

/** origin 이 없는 host 줄 = 채널 앱에서 직원이 직접 보낸 답 — 판정(`decide-server`)과 같은 「사람 답」 기준. */
export function isHumanReplyOrigin(origin: string | null): boolean {
  return origin === null || origin === "staff" || origin === "ai_draft";
}

/**
 * 직원이 답하는 중인가 — 판정의 `human_active` 와 같은 규칙(마지막 사람 답이 회사 설정 N분 안).
 * rows 는 host 메시지 최근 순. 첫 사람 답만 본다. 없거나 지났으면 null.
 */
export function humanActiveOf(
  rows: ReadonlyArray<{ origin: string | null; sent_at: string; author_user_id: string | null }>,
  now: Date,
  minutes: number,
): { userId: string | null; sentAt: string } | null {
  const last = rows.find((row) => isHumanReplyOrigin(row.origin));
  if (!last) return null;
  const at = Date.parse(last.sent_at);
  if (!Number.isFinite(at) || now.getTime() - at >= minutes * 60_000) return null;
  return { userId: last.author_user_id, sentAt: last.sent_at };
}

/** 판정의 기본값과 같다(`decide.ts` — `ai_org_settings` 가 없으면 30분). */
export const DEFAULT_HUMAN_ACTIVE_MINUTES = 30;

export type ConversationAiView = {
  /** 이 대화만 AI 가 꺼져 있다(`ai_paused_until` 이 지금 이후 · 기한 없음). */
  paused: boolean;
  /** 끈 사람 이름(이 회사 구성원만). 켜져 있거나 모르면 null — 켠 사람 · 바꾼 시각은 아직 저장 칸이 없다. */
  pausedByName: string | null;
  /** 「AI 켜짐 ▾」 메뉴를 바꿀 수 있나 — 서버 판정(`canToggleConversationAi`)과 같은 값. */
  canToggle: boolean;
  /** 운영자 지원 보기(읽기 전용) — 답장 권한이 있어도 못 바꾼다. 메뉴 아래 안내 문구를 가르는 데만 쓴다. */
  supportView: boolean;
  /** 회사 지식베이스 항목이 0개 — 「지식베이스를 채워 주세요」. */
  kbEmpty: boolean;
  /** 직원이 N분 안에 답했다 — AI 는 기다린다. 보는 사람 자신이면 null. */
  humanActive: { name: string | null } | null;
  /** 열린 넘긴 일(답할 권한이 있을 때만) — 이유 코드로 「근거 없음」 상태를 고른다. */
  handoff: { id: string; reasonCode: string } | null;
  /** 우리가 보낸 메시지의 출처 · 근거(최근 200개). */
  provenance: MessageProvenance[];
};

export type KbEvidenceText = {
  id: string;
  topicKey: string;
  scope: "org" | "building" | "room";
  /** 지금 답에 쓰는 항목(승인됨)인가 — 초안 · 보관이면 false. 아예 없는 항목은 액션이 `not_found`. */
  inUse: boolean;
  lang: string | null;
  body: string | null;
};

/** 근거 글 언어 고르기 — 보는 사람 언어 › 영어 › 사람이 쓴 글 › 아무 글. */
export function pickEvidenceText(
  texts: ReadonlyArray<{ lang: string; body: string; machine_translated: boolean }>,
  locale: string,
): { lang: string; body: string } | null {
  const usable = texts.filter((text) => text.body.trim().length > 0);
  const picked =
    usable.find((text) => text.lang === locale) ??
    usable.find((text) => text.lang === "en") ??
    usable.find((text) => !text.machine_translated) ??
    usable[0];
  return picked ? { lang: picked.lang, body: picked.body } : null;
}
