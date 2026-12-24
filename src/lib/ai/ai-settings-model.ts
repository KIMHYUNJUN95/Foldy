/**
 * 설정 › AI 순수 규칙(51a §12-1 · 2026-12-18 결정) — 상태 고르기 · 이번 달 사용량 % · 한도 다시 시작하는 달 · 동의 마지막 기록 · 권한.
 * DB 를 부르지 않는다(클라이언트에서 불러도 된다).
 */
import { canDoAiSetupAction } from "@/lib/ai/setup-model";
import type { AiSetupConsentKind } from "@/lib/ai/setup-types";
import { tokyoDateOf } from "@/lib/tokyo-date";

type ConsentFlags = { signed: boolean; outdated: boolean; withdrawn: boolean };

export type AiSettingsStatusInput = {
  enabled: boolean;
  paused: boolean;
  setupStep: number;
  capBlocked: "zero" | "reached" | null;
  consents: Record<AiSetupConsentKind, ConsentFlags>;
};

/**
 * - new · resume: 아직 켜기 전(세팅 안 함 · 세팅 중)
 * - paused · withdrawn · pausedConsent: 멈춤(동의를 거둬 멈춘 것은 withdrawn, 동의 기록이 없어 다시 켤 수 없는 것은 pausedConsent — 다시 켜기 대신 동의 길을 보인다)
 * - capReached · capZero: 이번 달 한도에 닿음 · 회사 한도 0
 * - consent: 해외 처리 동의가 지금 판이 아님(옛 판 — AI 는 돈다) 또는 **동의 기록이 없음**(AI 가 돌지 않는다, 2026-12-24 — `overseasConsentMissing`)
 * 우선순위: 멈춤 > 한도 > 동의(초안이 안 생기는 까닭 중 사람이 먼저 알아야 할 것부터).
 */
export type AiSettingsStatus = "new" | "resume" | "on" | "paused" | "withdrawn" | "pausedConsent" | "capReached" | "capZero" | "consent";

export function aiSettingsStatus(state: AiSettingsStatusInput): AiSettingsStatus {
  if (!state.enabled) return state.setupStep > 0 ? "resume" : "new";
  if (state.paused) {
    if (state.consents.overseas_processing.withdrawn) return "withdrawn";
    return overseasConsentMissing(state.consents.overseas_processing) ? "pausedConsent" : "paused";
  }
  if (state.capBlocked === "zero") return "capZero";
  if (state.capBlocked === "reached") return "capReached";
  const overseas = state.consents.overseas_processing;
  return overseas.signed && !overseas.outdated ? "on" : "consent";
}

/** 해외 처리 동의 기록이 없음(서명한 적 없음) — 거둔 것 · 옛 판과 다르다. 켜진 회사여도 AI 가 돌지 않는다(`consentAllows(…, "live")`). */
export function overseasConsentMissing(consent: ConsentFlags): boolean {
  return !consent.signed && !consent.outdated && !consent.withdrawn;
}

export type AiUsageRowLabel = "paused" | "cap" | "consent" | "notSetUp" | "setupInProgress";

/** 「AI 를 쓰는 곳」 줄 오른쪽 상태 말 — 켜짐은 말이 없다. */
export function aiUsageRowLabel(status: AiSettingsStatus): AiUsageRowLabel | null {
  switch (status) {
    case "on":
      return null;
    case "paused":
    case "withdrawn":
      return "paused";
    case "capReached":
    case "capZero":
      return "cap";
    case "pausedConsent":
    case "consent":
      return "consent";
    case "new":
      return "notSetUp";
    case "resume":
      return "setupInProgress";
  }
}

/**
 * 이번 달 한도 중 쓴 만큼(%) — 돈은 화면에 보내지 않는다(결정 1). 한도 · 쓴 값을 모르거나 한도가 0 이면 null(% 없이 횟수만).
 * 한도에 닿아 막혔으면 예약분 때문에 100% 전이어도 100. 조금이라도 썼으면 최소 1.
 */
export function aiUsagePercent(input: { spentMicroUsd: number | null; capMicroUsd: number | null; capBlocked: "zero" | "reached" | null }): number | null {
  const { spentMicroUsd: spent, capMicroUsd: cap } = input;
  if (spent === null || cap === null || cap <= 0) return null;
  if (input.capBlocked === "reached") return 100;
  if (spent <= 0) return 0;
  return Math.min(100, Math.max(1, Math.floor((spent * 100) / cap)));
}

/** `yuraChats` · `yuraMemories` = 「유라에게 묻기」 질문 · 기억 요약(51b). 숫자만 — 화면 줄은 Y4 가 그린다. */
export type AiUsageCounts = { drafts: number; kbCandidates: number; testChats: number; autoReplies: number; yuraChats: number; yuraMemories: number };
export type AiUsageSummary = {
  /** 한도 중 쓴 만큼(0~100). 한도를 모르거나 0 이면 null(횟수만 보인다). */
  percent: number | null;
  /** 종류별 횟수(답장 초안 · 지식베이스 답 후보 · 시험 채팅). 읽지 못하면 null. */
  counts: AiUsageCounts | null;
};

/** 한도가 다시 시작하는 달 — 도쿄 기준 다음 달 1일. */
export function aiUsageResetMonth(now: Date): { year: number; month: number } {
  const ymd = tokyoDateOf(now.toISOString()) as string;
  const year = Number(ymd.slice(0, 4));
  const month = Number(ymd.slice(5, 7));
  return month === 12 ? { year: year + 1, month: 1 } : { year, month: month + 1 };
}

/** 이번 달(도쿄) 숫자 — 사용량 머리 오른쪽 「12월」. */
export function aiUsageMonth(now: Date): number {
  return Number((tokyoDateOf(now.toISOString()) as string).slice(5, 7));
}

export type AiConsentView = ConsentFlags & {
  textVersion: string | null;
  signedAt: string | null;
  signedByName: string | null;
  revokedAt: string | null;
  revokedByName: string | null;
};

export type AiConsentEvent = { event: "signed" | "revoked" | "none"; version: string | null; at: string | null; by: string | null };

/** 동의 기록은 마지막 일 하나만 — 약관 판 · 누가 · 언제 · 동의함/거둠(결정 6). */
export function latestConsentEvent(consent: AiConsentView): AiConsentEvent {
  if ((consent.signed || consent.outdated) && consent.signedAt) return { event: "signed", version: consent.textVersion, at: consent.signedAt, by: consent.signedByName };
  if (consent.withdrawn) return { event: "revoked", version: consent.textVersion, at: consent.revokedAt, by: consent.revokedByName };
  return { event: "none", version: null, at: null, by: null };
}

export type AiSettingsAccess = { view: boolean; pause: boolean; resume: boolean; revoke: boolean };

/** 결정 4 — 매니저는 보기 · 멈추기, 다시 켜기 · 동의 거두기는 어드민만. 서버 액션(`setAiPaused` · `revokeAiConsent`)과 같은 표를 쓴다. */
export function aiSettingsAccess(capabilities: readonly string[], supportMode: unknown): AiSettingsAccess {
  return {
    view: canDoAiSetupAction("read", capabilities, supportMode),
    pause: canDoAiSetupAction("pause", capabilities, supportMode),
    resume: canDoAiSetupAction("resume", capabilities, supportMode),
    revoke: canDoAiSetupAction("manage", capabilities, supportMode),
  };
}
