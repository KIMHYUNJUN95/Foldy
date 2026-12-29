/**
 * 지식베이스 화면(묶음 E0) 서버 계약 형식 — PC 「AI 답장 › 지식베이스」 · 모바일 「지식베이스에 넣을까요」 바텀시트가 쓴다.
 * docs/product/51a §10-8. 순수 형식만(서버 import 없음) — 클라이언트 컴포넌트도 가져다 쓴다.
 *
 * - 주제는 키로만 오간다. 표시 이름은 `name`(회사가 붙인 이름)이 있으면 그것, 없으면 i18n `guestMessages.aiState.topics[key]`.
 * - 글에는 비밀 값이 없다 — 와이파이 · 출입 번호는 `{wifi}` · `{entry_code_room}` 자리 표시로만 들어 있고 서버가 보낼 때 채운다.
 */

import type { KbGapAlert, KbGapGroup } from "@/lib/ai/kb-gaps-model";

export type KbScope = "org" | "building" | "room";
export type KbAudience = "booked" | "inquiry" | "staff_only";
export type KbStatus = "draft" | "approved" | "archived";
/** 오늘(회사 시간대) 기준 — 쓰는 중 · 시작 전 · 날짜로 끝남 · 승인 전 · 보관. */
export type KbItemState = "active" | "scheduled" | "ended" | "draft" | "archived";

export type KbLangText = { lang: string; machineTranslated: boolean };

export type KbItemSummary = {
  id: string;
  topicKey: string;
  scope: KbScope;
  buildingId: string | null;
  roomId: string | null;
  audience: KbAudience;
  status: KbStatus;
  state: KbItemState;
  /** YYYY-MM-DD(회사 시간대 날짜) · null = 처음부터 / 끝없이. */
  validFrom: string | null;
  validUntil: string | null;
  /** 저장된 글의 언어(`machineTranslated` = 기계 번역 글 → 「번역」 표시). */
  languages: KbLangText[];
  /** 회사 손님 언어 중 글이 없는 언어 — 보낼 때 기본 언어 답을 번역해서 쓴다(결정 4) → 표에 「번역」 표시. */
  translatedLangs: string[];
  /** 지난 30일 근거로 쓰인 횟수(`ai_runs.kb_item_ids`, 시험 실행 제외). */
  usage30d: number;
  /** 글에 든 자리 표시(`{wifi}` · `{entry_code_room}` …) — 값은 없다. */
  placeholders: string[];
  version: number;
  source: string;
  updatedAt: string;
};

export type KbItemDetail = KbItemSummary & {
  texts: Array<{ lang: string; body: string; machineTranslated: boolean }>;
  approvedAt: string | null;
  createdAt: string;
};

export type KbTopic = {
  key: string;
  /** 회사가 붙인 이름(보는 사람 언어 › en › 아무 값). null = 플랫폼 기본 주제 → i18n 이름. */
  name: string | null;
  custom: boolean;
  /** 회사가 「자동 금지」로 둔 주제. */
  neverAuto: boolean;
};

export type KbRoom = { id: string; label: string };
export type KbBuilding = { id: string; canonicalName: string; name: string; rooms: KbRoom[] };

export type KbGrid = {
  /** 회사 시간대 오늘(YYYY-MM-DD) — `state` 계산 기준. */
  today: string;
  /** 회사 기본 언어(`organizations.default_locale`) — 빠진 언어는 이 언어 답을 번역한다. */
  baseLang: string;
  /** 회사 손님 언어(`ai_org_settings.languages`, 없으면 제품 기본). */
  languages: string[];
  topics: KbTopic[];
  /** 열(건물) — 보관 건물 빼고 회사 카탈로그 순서. 회사 열은 따로 없다(scope = org 항목). */
  buildings: KbBuilding[];
  /** 모든 항목(끝난 것 · 승인 전 포함). 칸 = (topicKey, scope, buildingId) — 방 항목은 그 방의 건물 칸 안에. */
  items: KbItemSummary[];
  pendingCount: number;
  kbEmpty: boolean;
  /** 이 사람이 쓸 수 있나(답장 권한 · 지원 보기 아님) · 지울 수 있나(어드민). 서버도 같은 판정으로 막는다. */
  canWrite: boolean;
  canDelete: boolean;
  supportView: boolean;
  /** 「N개 주제로 시작」을 누른 회사(`createDefaultKnowledgeTopics`) — 항목이 없어도 첫날 화면 대신 표를 연다. */
  defaultTopicsStarted: boolean;
};

export type KbCandidateSource = "edited_reply" | "handoff" | "gap" | "manual_import" | "past_conversation" | "beds24_import";

export type KbCandidate = {
  id: string;
  source: KbCandidateSource;
  topicKey: string | null;
  buildingId: string | null;
  roomId: string | null;
  /** 손님 질문(가린 글) · 직원 답(비밀 값은 자리 표시로 바뀐 글). 옛 후보는 `bodies`(언어별). */
  question: string | null;
  answer: string | null;
  bodies: Record<string, string>;
  /** 「합쳐 승인」 묶음 — 같은 주제 · 건물(주제 모르면 건물만)이면 같은 값. */
  groupKey: string;
  createdAt: string;
  /** 가져오기 후보(E1)의 출처 정보 — Beds24 숙소 글이면 칸 이름, 지난 답장 묶음이면 비슷한 답 횟수 · 언어. 그 밖 null. */
  importDraft?: KbCandidateImportDraft | null;
  /** 「자료와 다름」 — 이 글과 다른, 지금 승인된 항목 id. 승인하면 이 항목을 바꾼다(`replacesItemId`). */
  differsFromItemId?: string | null;
  /** 지난 답장을 AI 가 정리한 결과(§10-17) — 정리 전이거나 다른 후보면 null. */
  review?: KbCandidateReview | null;
};

/** AI 가 제외한 이유 — 그 손님만의 일 · 지금 승인된 답과 같음 · 같은 검토 건에 근거가 너무 많음. */
export type KbReviewExcludedReason = "one_off" | "covered" | "duplicate";

/** 같은 이야기로 보이는데 숫자가 다른, 다른 주제의 답 한 문장. */
export type KbReviewClash = { topicKey: string; buildingId: string | null; approved: boolean; sentence: string };

export type KbCandidateReview = {
  state: "sorted" | "ready" | "excluded";
  /** 같은 답끼리 같은 값(같은 주제 · 건물 안에서). */
  option: string;
  /** 이 답에 내용이 같이 들어간 다른 답의 줄 id — 근거로 같이 보여 준다. */
  also: string[];
  /** 정리한 답(언어별). */
  texts: Record<string, string>;
  /** 값이 건물 · 객실마다 다를 때 쓰는 답(언어별) — 값이 갈리지 않으면 비어 있다. */
  varies: Record<string, string>;
  /** 다른 주제의 답과 값이 다름 — 목록을 줄 때 서버가 계산한다(저장하지 않음). */
  clashes?: KbReviewClash[];
  /** 건물마다 다른 이야기인데 어느 건물인지 모름 — 승인 전에 사람이 고른다. */
  needsBuilding: boolean;
  /** 원문에 없는 숫자가 있음 — 사람이 확인한다. */
  check: boolean;
  excludedReason: KbReviewExcludedReason | null;
};

export type KbCandidateImportDraft =
  | { kind: "beds24_text"; externalPropertyId: string | null; field: string | null }
  | { kind: "past_reply"; count: number; lang: string | null; latestAt: string | null };

export type KbTextInput = { lang: string; body: string };

export type KbItemInput = {
  topicKey: string;
  scope: KbScope;
  buildingId?: string | null;
  roomId?: string | null;
  audience?: KbAudience;
  validFrom?: string | null;
  validUntil?: string | null;
  texts: KbTextInput[];
  /** 정책이 바뀜(결정 8) — 이 항목을 `validFrom` 전날로 끝내고 새 항목을 더한다. 같은 주제 · 범위 · 대상이어야 한다. */
  replacesItemId?: string | null;
};

export type KbItemPatch = {
  id: string;
  /** 화면이 본 버전 — 그 사이 다른 사람이 고쳤으면 `stale`. */
  expectedVersion: number;
  audience?: KbAudience;
  validFrom?: string | null;
  validUntil?: string | null;
  /** 주면 글 전체를 바꾼다(빠진 언어 글은 지움). */
  texts?: KbTextInput[];
};

export type KbErrorKey =
  | "forbidden"
  | "invalid"
  | "not_found"
  /** 같은 칸(주제 · 범위 · 대상 · 손님 단계)에 기간이 겹치는 승인 항목이 있다 → `conflictItemId` 를 「바꾸기」(replacesItemId)로. */
  | "conflict"
  /** 그 사이 다른 사람이 고침(버전 다름). */
  | "stale"
  /** 후보가 이미 승인 · 거절됨(다른 사람이 먼저). */
  | "already_decided"
  /** 비밀번호처럼 보이는 값이 글에 있다 → `{entry_code_room}` · `{wifi}` 자리 표시로 바꿔 달라. `langs` = 걸린 언어. */
  | "secret_like"
  /** 넘긴 일이 아직 안 닫혔거나(답장으로 닫힌 일만) 답장을 못 찾음. */
  | "not_closed"
  | "no_reply"
  | "failed";

/** 되돌리기가 막힌 이유(`stale` 과 같이) — 10분 지남 · 그 사이 고침(새 항목 · 바뀐 옛 항목) · AI 답장이 이미 근거로 씀. */
/** `consent` = 지난 대화 사용 동의를 거둔 회사 — 되돌리면 승인한 답까지 없어져서 DB 가 막는다(51a §12-4). */
export type KbUndoBlocked = "expired" | "edited" | "used" | "consent";

export type KbFailure = { ok: false; error: KbErrorKey; conflictItemId?: string; langs?: string[]; undoBlocked?: KbUndoBlocked };

export type KbGridResult = { ok: true; grid: KbGrid } | KbFailure;
export type KbItemResult = { ok: true; item: KbItemDetail } | KbFailure;
/** `maskedSecrets` = 글에 든 실제 와이파이 · 출입 번호 값을 자리 표시로 바꿔 저장함 → 화면이 경고(결정 7). */
export type KbSaveResult = { ok: true; item: KbItemDetail; maskedSecrets: boolean; endedItemId: string | null } | KbFailure;
export type KbDeleteResult = { ok: true; id: string } | KbFailure;
export type KbCandidatesResult = { ok: true; candidates: KbCandidate[]; excludedCount: number } | KbFailure;
export type KbExcludedRepliesResult = { ok: true; replies: KbCandidate[] } | KbFailure;
/** 근거 답장 번역 — 후보 id → 보는 사람 언어 글. 번역하지 못한 줄은 빠진다. */
export type KbReplyTranslationsResult = { ok: true; translations: Record<string, string> } | KbFailure;
/** 답장 정리를 멈춘 이유 — 화면 문구 키. */
export type KbOrganizeBlock = "busy" | "consent_required" | "ai_disabled" | "cap_reached" | "cap_zero" | "unavailable" | "failed";
export type KbOrganizeResult = { organized: number; excluded: number; remaining: number; blocked: KbOrganizeBlock | null };
/**
 * 여러 객실에 승인(§10-18 결정 9) — 계약:
 *
 *   approveKnowledgeCandidates(input: { candidateIds: string[]; item: KbItemInput; roomIds?: string[] })
 *     - roomIds 없음(또는 빈 배열) = 지금 그대로: 항목 하나(item.scope · buildingId · roomId 대로).
 *     - roomIds 있음 = item.scope 는 "room" 이어야 하고, item.roomId · item.buildingId 는 읽지 않는다. 객실마다 같은 글로 항목 하나씩,
 *       전부 되거나 하나도 안 된다 — DB 함수 `ai_kb_approve_rooms` 한 트랜잭션. 최대 `KB_APPROVE_MAX_ROOMS` 개 · 모두 이 회사 객실 · `replacesItemId` 는 같이 못 씀(invalid).
 *       어느 객실이든 같은 칸에 겹치는 승인 답이 있으면 아무것도 안 만들고 `conflict` + `conflictItemId`.
 *       **서버가 같은 실제 객실의 판매 유닛을 모두 펼친다** — 화면이 유닛 하나만 보내도 그 객실의 유닛마다 항목이 생긴다.
 *     - 돌려줌: 지금 모양 그대로 + `items`(만든 항목 전부 — 넘긴 순서, 펼친 유닛은 그 객실 바로 뒤) + `roomCount`(실제 객실 수 — 토스트는 이 수를 쓴다.
 *       `items.length` 는 유닛 수라 더 클 수 있다). `item` = `items[0]`. 하나짜리 승인이면 `items` = [item] · `roomCount` 없음.
 *
 *   undoApproveKnowledgeCandidates(input: { itemId: string; candidateIds: string[]; itemIds?: string[] })
 *     - `itemIds` 는 없어도 된다 — 서버가 `itemId` 의 출처(source_ref)로 같은 승인에서 만든 항목 전부를 찾아 한 트랜잭션으로 지운다
 *       (일부만 줘도 전부 지운다. 그 묶음에 없는 id 가 섞이면 invalid). 하나라도 못 지우면(10분 지남 · 고침 · AI 가 씀) 아무것도 안 바뀐다.
 *     - 돌려줌: 지금 모양 그대로 + `itemIds`(지운 항목 전부) + `roomCount`(되돌린 실제 객실 수 — 여러 객실 승인일 때만).
 *
 *   객실 고르기 목록 = `getEquipmentGrid()`(src/actions/knowledge-equipment.ts)의 `buildings[].rooms` —
 *     한 줄 = 실제 객실 하나(`EquipmentRoom`: key · label · roomIds). 고른 줄들의 `roomIds` 를 모두 펼쳐 `roomIds` 로 보낸다
 *     (같은 방을 여러 판매 유닛이 나눠 팔면 유닛마다 답이 하나씩 생겨야 어느 유닛 예약이든 그 답을 읽는다).
 */
export const KB_APPROVE_MAX_ROOMS = 60;

export type KbApproveResult =
  | {
      ok: true;
      item: KbItemDetail;
      /** 만든 항목 전부(여러 객실 승인이면 객실마다 하나 · roomIds 순서). 하나짜리 승인이면 [item]. */
      items?: KbItemDetail[];
      /** 여러 객실 승인일 때만 — 실제 객실 수(같은 방을 나눠 파는 유닛은 하나로 센다). */
      roomCount?: number;
      approvedCandidateIds: string[];
      maskedSecrets: boolean;
      endedItemId: string | null;
    }
  | KbFailure;
export type KbDismissResult = { ok: true; dismissedCandidateIds: string[] } | KbFailure;
export type KbCandidateCreateResult = { ok: true; candidateId: string; created: boolean } | KbFailure;
export type KbTopicCreateResult = { ok: true; topic: KbTopic } | KbFailure;

/** 승인 되돌리기 — 만든 항목은 지워지고(하드 삭제) 후보는 승인 대기로. 바꾸기 승인이었으면 옛 항목 끝날을 되살린 id. */
export type KbUndoApproveResult =
  | {
      ok: true;
      itemId: string;
      /** 지운 항목 전부(여러 객실 승인 되돌리기). */
      itemIds?: string[];
      /** 여러 객실 승인을 되돌렸을 때만 — 되돌린 실제 객실 수. */
      roomCount?: number;
      restoredCandidateIds: string[];
      restoredItemId: string | null;
    }
  | KbFailure;
/** 버리기 되돌리기 — 이 사람이 10분 안에 버린 후보 중 실제로 승인 대기로 돌린 id. */
export type KbUndoDismissResult = { ok: true; restoredCandidateIds: string[] } | KbFailure;
/** 「N개 주제로 시작」 — 이번에 새로 넣은 기본 주제 줄 수(두 번째부터 0). */
export type KbDefaultTopicsResult = { ok: true; created: number; topics: KbTopic[] } | KbFailure;

/** 넘긴 일 시트(모바일 「지식베이스에 넣을까요」)가 미리 고를 값. 돈 드는 모델 호출 없이 이미 있는 데이터로만. */
export type KbHandoffSuggestion = {
  handoffId: string;
  /** 넘긴 뒤 그 대화로 보낸 마지막 우리 글 · 넘기기 직전 손님 글 — 저장소 · 건물 정보 비밀 값은 자리 표시로. */
  answer: string | null;
  question: string | null;
  buildingId: string | null;
  roomId: string | null;
  /** 고를 수 있는 범위(방이 있으면 room, 건물이 있으면 building, 회사는 늘). */
  scopes: KbScope[];
  suggestedScope: KbScope;
  suggestedTopicKey: string | null;
  /** evidence = 그 대화 AI 판정의 근거 주제 · keyword = 손님 글 · 답에 주제 이름이 들어 있음. */
  suggestedFrom: "evidence" | "keyword" | null;
  /** 시트 고르기 목록 — 기본 주제 + 회사 주제, 이름은 보는 사람 언어로 이미 풀어 둠. */
  topics: Array<{ key: string; name: string; custom: boolean }>;
};
export type KbHandoffSuggestionResult = { ok: true; suggestion: KbHandoffSuggestion } | KbFailure;

// ── 방별 손님용 비밀번호(결정 11 — 암호화 저장소, docs/product/51a §10-9 · 54 §5-1) ──────────────────────
// 값은 화면으로 오지 않는다(있음/없음 + 끝 2자리만). 값 자체는 `revealRoomAccessCode` 한 번에 한 개 — 어드민만 · 누를 때마다 기록.

export type AccessCodeKind = "entry" | "wifi_name" | "wifi_password";

export type AccessCodeStatus = {
  id: string;
  buildingId: string;
  /** null = 건물 공용(방 값이 없을 때 대신 씀) 또는 「확인 필요」(needsReview). */
  roomId: string | null;
  kind: AccessCodeKind;
  /** 끝 2자리(값이 4글자 이상일 때만). 지원 보기 세션에는 null. */
  last2: string | null;
  /** 옛 칸에서 옮길 때 방을 못 맞춘 줄 — 손님에게 쓰지 않는다. 방을 골라 주거나(`assignRoomAccessCode`) 지운다. */
  needsReview: boolean;
  /** needsReview 줄의 옛 방 이름(그대로, 데이터). */
  sourceLabel: string | null;
  updatedAt: string;
};

export type AccessCodeBoard = {
  buildings: KbBuilding[];
  codes: AccessCodeStatus[];
  /** 저장 · 바꾸기 · 지우기 · 보기 가능(guest_messages.manage, 지원 보기 아님). */
  canManage: boolean;
  supportView: boolean;
};

export type AccessCodeSaveInput = { buildingId: string; roomId: string | null; kind: AccessCodeKind; value: string };

export type AccessCodeListResult = { ok: true; board: AccessCodeBoard } | KbFailure;
export type AccessCodeSaveResult = { ok: true; code: AccessCodeStatus } | KbFailure;
export type AccessCodeDeleteResult = { ok: true; id: string } | KbFailure;
/** 값 — 화면은 잠깐 보여 주고 상태에 남기지 않는다. */
export type AccessCodeRevealResult = { ok: true; id: string; value: string } | KbFailure;

// ── 지식베이스 가져오기(묶음 E1, 51a §10-11) ─────────────────────────────────────

export type KbImportJobStatus = "queued" | "running" | "done" | "failed" | "cancelled";

/** 실행 한 번 — 숫자는 이번 실행 것. `errorCode`: no_connection · beds24_unavailable · mask_unavailable · stale · failed · null. */
export type KbImportJob = {
  id: string;
  trigger: "daily" | "manual";
  status: KbImportJobStatus;
  runDate: string;
  /** 매일 실행의 그날 몇 번째 시도(1~3, 일시 실패 뒤 30분 뒤 다시). 「지금 가져오기」는 언제나 1. */
  attempt: number;
  startedAt: string | null;
  finishedAt: string | null;
  created: number;
  skipped: number;
  failed: number;
  deferred: number;
  errorCode: string | null;
};

/** 항목 결과 — 문구는 화면이 `dictionary.knowledgeBase.importReasons[reasonKey]` · `importAlts[altKey]` 로. */
export type KbImportJobItem = {
  id: string;
  sourceKind: "beds24_property_texts" | "beds24_airbnb_listing" | "past_conversations";
  itemKey: string;
  buildingId: string | null;
  field: string | null;
  lang: string | null;
  outcome: "imported" | "matches_kb" | "dismissed_before" | "skipped" | "failed" | "deferred";
  reasonKey: string | null;
  altKey: string | null;
  candidateId: string | null;
};

export type KbImportErrorKey = "forbidden" | "invalid" | "not_found" | "failed" | "cooldown" | "busy" | "no_connection" | "ai_disabled";
/** `needsConsent` — `ai_disabled` 중에서 세팅 중인 회사가 동의를 마치지 않아 막힌 것(꺼짐 · 멈춤과 구분). */
export type KbImportFailure = { ok: false; error: KbImportErrorKey; retryAt?: string; needsConsent?: true };

export type KbImportStatus = {
  lastJob: KbImportJob | null;
  running: boolean;
  /** 「지금 가져오기」 다시 누를 수 있는 때(ISO) — null 이면 지금 가능. */
  cooldownUntil: string | null;
  /** 이 사람이 「지금 가져오기」를 누를 수 있나(관리 권한 · 지원 보기 아님). */
  canRun: boolean;
  /** 지금 누르면 동의가 빠져 거절되나 — 누르기 전에 이유를 보인다(판정은 가져오기와 같은 `aiImportBlock`). */
  needsConsent: boolean;
  caps: { maxCandidatesPerRun: number; maxPending: number };
  pendingCandidates: number;
};

export type KbImportStatusResult = { ok: true; status: KbImportStatus } | KbImportFailure;
/** 「지금 가져오기」 — 실행 줄을 잡자마자 돌아온다(`job.status` = running). 끝은 상태 · 실행 목록을 다시 읽어 본다. */
export type KbImportRunNowResult = { ok: true; jobId: string; job: KbImportJob } | KbImportFailure;
export type KbImportJobsResult = { ok: true; jobs: KbImportJob[] } | KbImportFailure;
export type KbImportJobDetailResult = { ok: true; job: KbImportJob; items: KbImportJobItem[] } | KbImportFailure;
export type KbImportDismissResult = { ok: true; candidateId: string } | KbImportFailure;

// ── 「답변 필요」(§10-19) ────────────────────────────────────────────────────────

export type KbGaps = {
  groups: KbGapGroup[];
  /** 묶음마다 가장 최근 질문의 글(`latestMessageId` → 원문). 글이 없으면 빠진다. */
  questions: Record<string, string>;
  alert: KbGapAlert;
  /** 알림 설정을 바꿀 수 있나(관리 권한). */
  canManageAlert: boolean;
};
export type KbGapExchange = { id: string; at: string; channel: string | null; question: string | null; reply: string | null; replyLang: string | null };
export type KbGapTranslation = { question?: string; reply?: string };
export type KbGapExcluded = { key: string; topicKey: string; buildingIds: (string | null)[]; dismissedAt: string; count: number; question: string | null };

export type KbGapApproveInput = {
  topicKey: string;
  /** null = 회사 공통. */
  buildingId: string | null;
  text: KbTextInput;
  /** 같은 칸에서 바꿀 답(보완). */
  replaces: { itemId: string; version: number } | null;
};
export type KbGapsResult = { ok: true; gaps: KbGaps } | KbFailure;
export type KbGapExchangesResult = { ok: true; exchanges: KbGapExchange[] } | KbFailure;
export type KbGapTranslationsResult = { ok: true; translations: Record<string, KbGapTranslation> } | KbFailure;
/** `undo` 가 null 이면 되돌리기 없음(오늘 승인한 답을 그 자리에서 고침). */
export type KbGapApproveResult = { ok: true; maskedSecrets: boolean; undo: { itemId: string; candidateId: string } | null } | KbFailure;
export type KbGapDismissResult = { ok: true; dismissedAt: string; count: number } | KbFailure;
export type KbGapExcludedResult = { ok: true; excluded: KbGapExcluded[] } | KbFailure;
export type KbGapDoneResult = { ok: true } | KbFailure;
export type KbGapAlertResult = { ok: true; alert: KbGapAlert } | KbFailure;
