/**
 * AI 세팅 마법사 · 시험 채팅창 — 서버 ↔ 화면 계약(51a §12-3). 타입과 상수만 둔다(클라이언트에서 불러도 된다).
 */
import type { AiAction, DecisionReason } from "@/lib/ai/decide";

/** 1 동의 · 2 말투와 서명 · 3 숙소 정보 · 4 건물별 주제 · 5 지난 대화 · 6 시험 채팅. 0 = 아직 시작 안 함. */
export type AiSetupStep = 1 | 2 | 3 | 4 | 5 | 6;
export const AI_SETUP_SKIPPABLE_STEPS: readonly AiSetupStep[] = [3, 4, 5];

/** 4단계에서 건물마다 묻는 공통 주제 7개(결정 B). */
export const AI_SETUP_TOPIC_KEYS = [
  "luggage",
  "parking",
  "trash",
  "directions",
  "wifi",
  "check_in_method",
  "nearby",
] as const;
export type AiSetupTopicKey = (typeof AI_SETUP_TOPIC_KEYS)[number];

/** 세팅을 마치는 데 필요한 동의 둘. */
export type AiSetupConsentKind = "overseas_processing" | "past_conversation_use";
/** 받는 동의 전부. `auto_send_terms`(자동 발송)는 주제를 처음 「자동 발송」으로 바꿀 때 받는다 — 세팅에는 필요 없다(51d §5-7). */
export type AiConsentKind = AiSetupConsentKind | "auto_send_terms";
/**
 * 글이 바뀌면 이 값을 올린다 → 다시 동의(결정 4).
 * `auto_send_terms` 판을 올리기 전에 설정 › AI 의 이 줄에 다시 동의 버튼부터 만들 것 — 지금은 다시 동의할 곳이 없다(51d §5-8).
 */
export const AI_CONSENT_VERSIONS: Record<AiConsentKind, string> = {
  overseas_processing: "2026-12-16",
  past_conversation_use: "2026-12-16",
  auto_send_terms: "2026-12-25",
};

export type AiSetupTone = "polite" | "friendly";

export type AiSetupProfile = {
  guestDisplayName: string;
  tone: AiSetupTone;
  emoji: boolean;
  /** 언어 코드(ko · ja · en · zh …), 1~20개. */
  languages: string[];
  /** 언어 코드 → 서명. 빈 값은 저장하지 않는다. */
  signature: Record<string, string>;
  /** 언어 코드 → 고지 문구. 비면 제품 기본값(`disclosureDefaults`). */
  disclosureText: Record<string, string>;
};

export type AiSetupState = {
  enabled: boolean;
  paused: boolean;
  /** 멈춘 때 · 멈춘 사람(설정 › AI 멈춤 머리글). 멈추지 않았거나 모르면 null. */
  pausedAt: string | null;
  pausedByName: string | null;
  /** 마지막으로 저장하거나 건너뛴 단계(0~6). */
  setupStep: number;
  setupCompletedAt: string | null;
  /** 지금 판 글에 유효한 동의가 있나. `withdrawn` = 거둔 기록이 있고 살아 있는 동의가 없음(한 번도 동의하지 않은 것과 다르다). */
  consents: Record<
    AiConsentKind,
    {
      signed: boolean;
      signedAt: string | null;
      signedByName: string | null;
      outdated: boolean;
      withdrawn: boolean;
      revokedAt: string | null;
      revokedByName: string | null;
      /** 마지막 기록의 약관 판(설정 › AI 「약관 2026-12-16 · 누가 · 언제」). 기록이 없으면 null. */
      textVersion: string | null;
    }
  >;
  profile: AiSetupProfile;
  /** 말투 · 서명을 마지막으로 저장한 때. 저장할 때 그대로 돌려보내 그사이 바뀌었는지(`stale`) 본다. 저장한 적 없으면 null. */
  profileSavedAt: string | null;
  /** 지금 이 회사가 이번 달 AI 를 더 쓸 수 있나. "zero" = 회사 한도가 0 · "reached" = 이번 달 한도를 다 씀(회사 또는 Foldy 전체) · null = 쓸 수 있음(확인 실패도 null). */
  capBlocked: "zero" | "reached" | null;
  disclosureDefaults: Record<string, string>;
  hasBeds24: boolean;
  /** 이 사람이 설정 › 연결을 열 수 있나(`canOpenIntegrationsSettings`). 못 열면 「연결하기」 링크를 숨긴다(2026-12-18 결정). */
  canOpenIntegrations: boolean;
  /** 우리 DB 에 저장된 손님 대화가 있나. */
  hasStoredConversations: boolean;
  pendingCandidates: number;
  approvedItems: number;
  /** 건너뛸 수 있는 단계에 실제 데이터가 있나 — 3 가져오기 성공 · 쓸 수 있는 참고 자료, 4 건물 답(7개 주제), 5 끝난 지난 대화 가져오기. false 면 화면은 「비어 있음」. */
  stepHasData: { 3: boolean; 4: boolean; 5: boolean };
  /** 초안 모드 기간(주) — 저장된 대화가 있으면 2, 없으면 4(결정 6). 세팅을 마쳤으면 마친 때 기준이라 나중에 바뀌지 않는다. */
  draftWeeks: 2 | 4;
  accessInfoDaysBefore: number;
  canManage: boolean;
  canTest: boolean;
};

export type AiSetupErrorKey =
  | "forbidden"
  | "invalid"
  | "consent_required"
  | "ai_disabled"
  | "cap_reached"
  /** 한 달 한도가 0 — 다음 달을 기다려도 풀리지 않는다. */
  | "cap_zero"
  /** 그사이 다른 사람이 먼저 저장했다. */
  | "stale"
  | "busy"
  | "no_connection"
  | "not_found"
  | "failed";
/** `state` = 막힌 뒤의 새 상태(동의가 그사이 거둬진 켜기 · 다시 켜기) — 화면이 다시 읽지 않고 바로 고쳐 그린다. */
export type AiSetupFailure = { ok: false; error: AiSetupErrorKey; state?: AiSetupState };
export type AiSetupStateResult = { ok: true; state: AiSetupState } | AiSetupFailure;

/** 설정 › AI 한 번에 읽기 — 세팅 상태 + 이번 달 사용량(%와 횟수만, 돈 없음). */
export type AiSettingsPageResult =
  | { ok: true; state: AiSetupState; usage: { percent: number | null; counts: { drafts: number; kbCandidates: number; testChats: number; autoReplies: number; yuraChats: number; yuraMemories: number } | null } }
  | AiSetupFailure;

export type AiPastRange = { kind: "90d" } | { kind: "1y" } | { kind: "custom"; from: string; to: string };

export type AiPastEstimate = {
  from: string;
  to: string;
  conversations: number;
  staffReplies: number;
  estimatedMicroUsd: number;
  monthlyCapMicroUsd: number;
  monthlySpentMicroUsd: number;
  estimatedMinutes: number;
  /** 예상 비용이 남은 한도를 넘는다 — 한도에서 멈추고 그때까지의 후보는 남는다. */
  exceedsCap: boolean;
};
export type AiPastEstimateResult = { ok: true; estimate: AiPastEstimate } | AiSetupFailure;

export type AiPastImport = {
  jobId: string;
  status: "queued" | "running" | "done" | "failed" | "cancelled";
  from: string;
  to: string;
  total: number;
  processed: number;
  candidates: number;
  /** 한도에서 멈췄으면 "cap_reached"(다 씀) 또는 "cap_zero"(회사 한도 0). */
  errorCode: string | null;
  startedAt: string | null;
  finishedAt: string | null;
};
export type AiPastImportResult = { ok: true; job: AiPastImport | null } | AiSetupFailure;

export type AiTestQuestion = { key: string; source: "default" | "past"; topicKey: string | null; text: Record<string, string> };
export type AiTestQuestionsResult = { ok: true; questions: AiTestQuestion[] } | AiSetupFailure;

export type AiTestInput = { buildingId: string | null; lang: string; text: string; topicKey?: string | null };
export type AiTestEvidence = {
  kind: "knowledge" | "reference";
  id: string;
  topicKey: string | null;
  /** 참고 자료 이름(지식베이스면 null). */
  title: string | null;
  buildingId: string | null;
  companyWide: boolean;
};
export type AiTestAnswer = {
  action: AiAction;
  reasons: DecisionReason[];
  /** 넘김이면 null. 비밀값은 자리표시(가린 글자) 그대로 — 절대 실제 값으로 채우지 않는다. */
  body: string | null;
  topicKey: string | null;
  evidence: AiTestEvidence[];
};
export type AiTestResult = { ok: true; answer: AiTestAnswer } | AiSetupFailure;
