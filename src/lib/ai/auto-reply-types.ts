/** AI 자동 응답(묶음 G) 화면 ↔ 서버 계약 — docs/product/51d-ai-auto-reply.md §3 · §4. 글 원문은 담지 않는다. */

import type { EvidenceChip } from "@/lib/ai/provenance-types";

export const AUTO_REPLY_MODES = ["off", "draft", "confirm", "auto"] as const;
export type AutoReplyMode = (typeof AUTO_REPLY_MODES)[number];

export const AUTO_REPLY_CHANNELS = ["airbnb", "booking"] as const;
export type AutoReplyChannel = (typeof AUTO_REPLY_CHANNELS)[number];

export const AUTO_REPLY_STAGES = ["inquiry", "before_checkin", "staying", "after_checkout"] as const;
export type AutoReplyStage = (typeof AUTO_REPLY_STAGES)[number];

export const AUTO_REPLY_DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type AutoReplyDay = (typeof AUTO_REPLY_DAYS)[number];

/** `from > to` = 다음 날 그 시각까지. 시각은 "HH:MM", 회사 시간대. */
export type AutoReplyDayHours = { kind: "all" } | { kind: "off" } | { kind: "range"; from: string; to: string };
export type AutoReplySchedule = { mode: "always" } | { mode: "weekly"; days: Record<AutoReplyDay, AutoReplyDayHours> };

export const AUTO_REPLY_PRESETS = ["late", "night", "always"] as const;
export type AutoReplyPreset = (typeof AUTO_REPLY_PRESETS)[number];

export const AUTO_REPLY_LIMITS = { waitMinutesMax: 240, handoffWords: 50, handoffWordLength: 40, qualityDays: 90 } as const;

/** 주제가 지금 어디까지 왔나 — 화면의 네 묶음을 나누는 값. */
export type AutoReplyTopicState =
  /** 기준을 넘음 — 자동 발송을 고를 수 있다. */
  | "ready"
  /** 비교가 아직 모자람. */
  | "collecting"
  /** 비교는 충분한데 직원 답과 다른 경우가 많음. */
  | "low_match"
  /** 답을 받고 다시 묻는 고객이 많음. */
  | "high_reask"
  /** 승인된 답변이 없음. */
  | "no_answer"
  /** 항상 직원이 답함. */
  | "staff_only";

/** low_match = 직원 답변과 달라짐 · high_reask = 고객이 다시 묻는 일이 늘어남. */
export type AutoReplyStopReason = "low_match" | "high_reask";
export type AutoReplyTopicStop = { at: string; reason: AutoReplyStopReason };

export type AutoReplyTopic = {
  key: string;
  name: string;
  /** staff_only 일 때 회사가 정한 것이면 true — 화면에서 풀 수 있다. 제품이 정한 것은 못 푼다. */
  companyRule: boolean;
  state: AutoReplyTopicState;
  mode: AutoReplyMode;
  /** 비교 횟수 · 같음 % · 다시 물음 %(횟수 0 이면 null). */
  samples: number;
  /** 비교했지만 점수에서 뺀 답(§5-10) — 비교 보기에만 나온다. */
  excluded: number;
  matchPct: number | null;
  reaskPct: number | null;
  /** 승인된 답변이 있는 건물. 회사 공통 답변이 있으면 "all". */
  answeredBuildings: "all" | string[];
  /** 하루 한 번 품질 확인이 자동 발송을 「직원 확인 후 발송」으로 내린 때 · 이유. 사람이 방식을 다시 정하면 null. */
  stopped: AutoReplyTopicStop | null;
};

export type AutoReplyConditions = {
  schedule: AutoReplySchedule;
  waitMinutes: number;
  channels: AutoReplyChannel[];
  stages: AutoReplyStage[];
};

export type AutoReplyBuilding = {
  id: string;
  /** 보는 사람 언어의 이름. */
  name: string;
  enabled: boolean;
  excludedTopics: string[];
  /** null = 회사 기본. */
  schedule: AutoReplySchedule | null;
  waitMinutes: number | null;
  channels: AutoReplyChannel[] | null;
  stages: AutoReplyStage[] | null;
};

export type AutoReplyView = {
  canManage: boolean;
  canPause: boolean;
  /** 회사 AI 가 켜져 있고 동의가 살아 있음. false 면 시작 · 바꾸기 불가. */
  aiOn: boolean;
  /** 자동 발송이 실제로 나갈 수 있음(플랫폼 스위치 + 회사 메시지 발송). false 면 비교만 한다. */
  sendingOn: boolean;
  /** 자동 발송 동의(`auto_send_terms`)가 살아 있음 — 거두지 않았으면 옛 판도 참. false 면 주제를 「자동 발송」으로 바꾸기 전에 동의를 받는다. */
  autoSendAgreed: boolean;
  startedAt: string | null;
  pausedAt: string | null;
  timezone: string;
  conditions: AutoReplyConditions;
  handoffWords: string[];
  thresholds: { minSamples: number; minMatchPct: number; maxReaskPct: number };
  /** 지금 고객에게 나가는 안내 문구(보는 사람 언어). */
  disclosure: string;
  topics: AutoReplyTopic[];
  buildings: AutoReplyBuilding[];
  /** 회사 시간대 오늘. */
  today: { answered: number; handedOff: number };
};

export type AutoReplyError = "forbidden" | "invalid" | "ai_off" | "not_started" | "not_ready" | "consent_required" | "not_found" | "failed";
export type AutoReplyResult<T = object> = ({ ok: true } & T) | { ok: false; error: AutoReplyError };

/** 건물 설정의 저장할 수 있는 칸. 저장은 **바뀐 칸만** 보낸다(`Partial`) — 두 사람이 다른 칸을 고쳐도 서로 덮지 않는다. */
export type AutoReplyBuildingInput = Omit<AutoReplyBuilding, "id" | "name">;

/**
 * `src/actions/ai-auto-reply.ts` 가 내보내는 액션(이름 · 꼴 고정):
 *   getAutoReplyView(): AutoReplyResult<{ view: AutoReplyView }>
 *   startAutoReply(preset: AutoReplyPreset): AutoReplyResult<{ view: AutoReplyView }>
 *   setAutoReplyTopicMode(topicKey: string, mode: AutoReplyMode): AutoReplyResult
 *     "auto" 는 자동 발송 동의가 있어야 한다 — 없으면 `consent_required`(먼저 `signAiConsents(["auto_send_terms"])`).
 *   setAutoReplyStaffOnlyTopic(topicKey: string, staffOnly: boolean): AutoReplyResult
 *   saveAutoReplyBuilding(buildingId: string, patch: Partial<AutoReplyBuildingInput>): AutoReplyResult
 *   saveAutoReplyConditions(patch: Partial<AutoReplyConditions>): AutoReplyResult
 *     바뀐 칸만 보낸다. 서버는 보낸 칸만 쓴다(줄이 없는 건물은 기본값 꺼짐 + 보낸 칸). 빈 저장 `{}` · 모르는 칸 · `undefined` 값 = `invalid`.
 *     건물의 시간 · 기다림 · 채널 · 단계는 `null` 로 보내면 회사 기본으로 비운다. 회사 조건에는 `null` 이 없다.
 *   saveAutoReplyHandoffWords(words: string[]): AutoReplyResult<{ words: string[] }>
 *   setAutoReplyPaused(paused: boolean): AutoReplyResult<{ pausedAt: string | null }>
 *     시작 전에는 멈추기 · 다시 켜기 모두 `not_started`(설정 줄을 만들지 않는다).
 */

// ── 묶음 G-2: 대화 옆의 대기 답 ──────────────────────────────────

/** 대화 화면이 보는 AI 답 한 줄. 본문에는 자리 표시({wifi} 등)만 있다 — 실제 값은 보낼 때 채운다. */
export type ConversationAutoReply = {
  id: string;
  /** 판정이 쓴 근거 칩(누르면 근거 글). 읽지 못하면 빈 배열. */
  evidence: EvidenceChip[];
  /** 주제 이름(회사 주제면 그 이름, 플랫폼 기본 주제면 키 그대로 — 화면이 `evidenceChipLabel` 로 바꾼다). */
  topicName: string;
  guestMessageId: string;
  /** auto = 기다린 뒤 자동 발송, confirm = 직원 확인 후 발송. */
  mode: "auto" | "confirm";
  /** waiting = 보낼 시각을 기다림 · confirm = 직원 확인 대기 · queued = 보내는 중 · uncertain = 발송 결과 모름. */
  status: "waiting" | "confirm" | "queued" | "uncertain";
  topicKey: string | null;
  body: string;
  bodyLang: string | null;
  /** 자동으로 보낼 시각(mode auto). */
  sendAt: string | null;
  createdAt: string;
};

/** 대화 화면에 필요한 자동 응답 정보. `active` = 이 회사가 자동 응답을 시작함(멈춤 중에도 참 — 다시 켜면 바로 보이게. 아니면 화면이 다시 묻지 않는다). */
export type ConversationAutoReplies = {
  replies: ConversationAutoReply[];
  active: boolean;
  /** 지금 자동 발송인 주제 — 보낸 AI 답 아래 「이 주제 끄기」를 보일지. */
  autoTopics: string[];
};

/** 목록 줄 표시용 — 기다리는 답이 있는 대화. */
export type AutoReplyWaitingRow = { conversationId: string; guestSentAt: string; mode: "auto" | "confirm" };

/**
 * 답 하나를 다루는 액션의 오류. `already_done` = 그사이 보냈거나 취소했거나 직원이 답함, `send_off` = 발송 스위치가 꺼짐,
 * `paused` = 자동 응답 · 그 대화가 멈춤, `superseded` = 고객이 새 글을 보냄 · 직원이 먼저 답함(답은 닫힌다),
 * `secret_unfilled` = 출입 번호 · 와이파이를 채우지 못함, `too_long` = 채널 글자 수 초과.
 */
export type AutoReplyItemError =
  | "forbidden"
  | "invalid"
  | "not_found"
  | "already_done"
  | "send_off"
  | "ai_off"
  | "not_started"
  /** 회사가 자동 발송 동의를 하지 않았거나 거둠. */
  | "consent_required"
  | "paused"
  | "superseded"
  | "secret_unfilled"
  | "too_long"
  | "failed";
export type AutoReplyItemResult<T = object> = ({ ok: true } & T) | { ok: false; error: AutoReplyItemError };

/**
 * 묶음 G-2 액션(이름 · 꼴 고정):
 *   listConversationAutoReply(conversationId: string): AutoReplyItemResult<ConversationAutoReplies>   — guest_messages.view
 *   listWaitingAutoReplies(): AutoReplyItemResult<{ rows: AutoReplyWaitingRow[] }>                    — guest_messages.view
 *   cancelAutoReply(id: string): AutoReplyItemResult                       — guest_messages.reply, 대기 중(waiting · confirm)인 답만
 *   sendAutoReplyNow(id: string): AutoReplyItemResult                      — 기다리는 자동 답을 지금. 플랫폼 스위치가 꺼져 있으면 `send_off`
 *   sendConfirmedAutoReply(id: string, body: string): AutoReplyItemResult  — 직원이 확인(고쳐서) 보냄 = 직원 발송(기존 발송 스위치만 따름)
 */

// ── 비교 보기(§5-9): AI 답과 직원 답을 나란히 ─────────────────────

/** 다른 점 — 비교할 때 함께 고르는 코드 하나(DB `ai_auto_samples.difference` 와 같은 목록). */
export const AUTO_REPLY_DIFFERENCES = ["time", "allow", "price", "place", "step", "other"] as const;
export type AutoReplyDifference = (typeof AUTO_REPLY_DIFFERENCES)[number];

export const AUTO_REPLY_COMPARE_FILTERS = ["different", "same", "reasked"] as const;
export type AutoReplyCompareFilter = (typeof AUTO_REPLY_COMPARE_FILTERS)[number];

/** 한 번에 보는 · 번역하는 건수. */
export const AUTO_REPLY_COMPARE_PAGE = 20;

/** 이어 보기 자리 — 마지막 줄의 비교 시각 · 표본 id. */
export type AutoReplyCompareCursor = { at: string; id: string };

export type AutoReplyComparisonItem = {
  /** 고객 글 id. */
  id: string;
  conversationId: string;
  /** 다른 답일 때만. 이 기능 전에 비교한 줄은 null. */
  difference: AutoReplyDifference | null;
  reasked: boolean;
  /** 점수에 들어가나 — false 면 자동으로 보내지 않았을 답이다(§5-10). */
  counted: boolean;
  /** 고객이 물은 시각. */
  askedAt: string;
  channel: string | null;
  /** 보는 사람 언어의 건물 이름. */
  building: string | null;
  question: string | null;
  /** 비밀값 자리는 「[와이파이 정보]」 처럼 이름만. */
  ai: string | null;
  staff:
    | { kind: "reply"; text: string }
    /** 직원이 AI 답을 그대로 보냄. */
    | { kind: "as_is" }
    /** 직원 답 전에 AI 가 보냄(비교하지 않은 줄 — 다시 물음에만 나온다). */
    | { kind: "ai_sent" }
    /** 글이 지워짐. */
    | { kind: "missing" };
};

export type AutoReplyComparisonPage = {
  items: AutoReplyComparisonItem[];
  next: AutoReplyCompareCursor | null;
  /** 최근 90일 숫자 — 첫 장에만. answered = AI 가 먼저 보낸 답까지(다시 물음의 분모). */
  /** excluded… = 점수에서 뺀 답 수 — 목록에는 함께 나온다. */
  stats: { samples: number; same: number; reask: number; answered: number; excluded: number; excludedSame: number; excludedReask: number } | null;
};

export type AutoReplyComparisonTranslation = { question?: string; ai?: string; staff?: string };
/** 번역하지 못한 칸이 있는 이유 — limit 이번 달 한도 · consent 동의 없음 · failed 그 밖. */
export type AutoReplyTranslationGap = "limit" | "consent" | "failed";

/**
 *   listAutoReplyComparisons({ topicKey, filter, cursor? }): AutoReplyResult<{ page }>              — guest_messages.view
 *   translateAutoReplyComparisons(ids, lang): AutoReplyResult<{ translations, partial }>            — guest_messages.view, 한 번에 20건
 */
