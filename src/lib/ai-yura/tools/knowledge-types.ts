import type { AppSession } from "@/lib/session";

/**
 * 지식베이스 · AI 근거 읽기(Y5-4b)의 로더 모양 — 문서 51c 「Y5-4b」.
 *
 * **로더가 돌려주는 글은 모두 이미 가린 글이다**(회사에 등록된 출입 번호 · 와이파이, 전화 · 이메일, 번호가 적힌 문장) — 자르기 전에 가린다.
 * 가리기에 필요한 읽기가 실패하면 로더가 던진다 — 원문을 내보내는 길이 없다.
 * 이 모양에 칸이 없는 것: 출입 번호의 끝 2자리 · 번호를 가져온 곳 이름, 참고 자료의 주소(호스트만), 가져오기의 바깥 열쇠, 후보의 내부 id.
 * 건물 · 방의 내부 id(`propertyId` · `roomId` · `roomIds`)는 묶음이 **걸러낼 때만** 쓴다 — 표기가 같은 방 · 건물이 섞이지 않게. 도구 결과에는 싣지 않는다.
 */
type Refusal<E extends string> = { ok: false; error: E };
type Denied = Refusal<"forbidden" | "failed">;
type DeniedOrMissing = Refusal<"forbidden" | "not_found" | "failed">;

/** 건물 이름(보는 사람 언어)과 그 건물의 방 이름 — 사람이 쓴 이름을 맞춰 보는 데만 쓴다. */
/** 한 줄 = 같은 실제 방(판매 단위 묶음). `aliases` = 그 방을 부르는 다른 이름(다른 도구의 표기 · 구분 표시를 붙이기 전 이름). */
export type YuraKnowledgeRoom = { roomIds: string[]; room: string; aliases: string[] };
export type YuraKnowledgePlace = { propertyId: string; property: string; aliases: string[]; rooms: YuraKnowledgeRoom[] };

export type YuraKnowledgeText = { lang: string; machineTranslated: boolean; text: string };

export type YuraKnowledgeAnswer = {
  answerId: string;
  topicKey: string;
  topic: string;
  scope: "org" | "building" | "room";
  property: string | null;
  propertyId: string | null;
  room: string | null;
  roomId: string | null;
  audience: string;
  /** 「사람이 답함」으로 정한 주제 — AI 가 이 답으로 자동 답하지 않는다. */
  humanOnly: boolean;
  status: string;
  /** active = 지금 쓰는 답 · scheduled = 시작 전 · ended = 끝남 · draft · archived. */
  state: string;
  validFrom: string | null;
  validUntil: string | null;
  /** 회사가 쓰는 손님 언어 중 글이 없는 언어. */
  missingLanguages: string[];
  usedLast30Days: number;
  updatedAt: string;
  texts: YuraKnowledgeText[];
};

export type YuraKnowledgeTopic = { key: string; name: string; custom: boolean; neverAuto: boolean };

export type YuraKnowledgeCandidate = {
  /** edited_reply · handoff · gap · manual_import · past_conversation · channel_import. */
  source: string;
  topicKey: string | null;
  topic: string | null;
  property: string | null;
  propertyId: string | null;
  room: string | null;
  roomId: string | null;
  question: string;
  answer: string;
  createdAt: string;
  /** 지금 쓰는 답과 다른 내용이다(가져온 자료). */
  differsFromApprovedAnswer: boolean;
  /** 과거 답장 묶음이면 같은 답이 쓰인 횟수. */
  replyCount: number | null;
  review: {
    state: string;
    needsProperty: boolean;
    needsCheck: boolean;
    excludedReason: string | null;
    clashes: Array<{ topic: string; property: string | null; approved: boolean; sentence: string }>;
  } | null;
};

export type YuraEquipmentValue = "present" | "absent" | "unconfirmed";
export type YuraEquipmentEvidence = { source: "reference" | "listing"; title: string | null; quote: string | null };
export type YuraEquipmentCell = {
  kindKey: string;
  value: YuraEquipmentValue;
  origin: "human" | "ai" | null;
  evidence: YuraEquipmentEvidence | null;
  /** 지금 값과 다르게 말하는 자료. 자료끼리 다르면 value 는 unconfirmed 다. */
  conflict: (YuraEquipmentEvidence & { value: "present" | "absent" }) | null;
  updatedAt: string | null;
};
export type YuraEquipmentGrid = {
  kinds: Array<{ key: string; level: "building" | "room"; name: string }>;
  properties: Array<Omit<YuraKnowledgePlace, "rooms"> & { cells: YuraEquipmentCell[]; rooms: Array<YuraKnowledgeRoom & { cells: YuraEquipmentCell[] }> }>;
  unconfirmedCount: number;
  conflictCount: number;
  lastFill: { status: string; finishedAt: string | null; filled: number; conflicts: number };
};

export type YuraReferenceSource = {
  sourceId: string;
  kind: "file" | "link";
  title: string;
  /** 링크 자료의 호스트 이름뿐 — 경로 · 쿼리는 넘기지 않는다(비밀 토큰이 들 수 있다). */
  host: string | null;
  pages: number | null;
  bytes: number | null;
  scope: "org" | "building" | "room";
  property: string | null;
  propertyId: string | null;
  room: string | null;
  roomId: string | null;
  refreshMode: string;
  status: string;
  lastReadAt: string | null;
  lastTriedAt: string | null;
  failingSince: string | null;
  lastError: string | null;
  language: string | null;
  contentChangedAt: string | null;
  openMaskReports: number;
  addedAt: string;
};

export type YuraReferenceList = {
  sources: YuraReferenceSource[];
  usage: { files: number; pages: number; bytes: number; links: number };
  limits: { maxFiles: number; maxPages: number; maxBytes: number; maxLinks: number };
  consentWithdrawn: boolean;
};

export type YuraReferenceDetail = {
  source: YuraReferenceSource;
  history: Array<{ at: string; outcome: string; reason: string | null; trigger: string | null }>;
  /** 가린 곳이 있는 대목(가린 글 그대로). */
  maskedPassages: Array<{ page: number | null; text: string }>;
  openReports: Array<{ page: number | null; note: string | null; createdAt: string }>;
};

export type YuraImportRun = {
  runId: string;
  trigger: string;
  status: string;
  /** 기록은 진행 중 · 대기인데 실제로 도는 일이 없다. */
  stalled: boolean;
  runDate: string;
  attempt: number;
  startedAt: string | null;
  finishedAt: string | null;
  created: number;
  skipped: number;
  failed: number;
  deferred: number;
  error: string | null;
};

export type YuraImportStatus = {
  lastRun: YuraImportRun | null;
  running: boolean;
  cooldownUntil: string | null;
  needsConsent: boolean;
  caps: { maxCandidatesPerRun: number; maxPending: number };
  /** 검토 대기 **행** 수(가져오기 한도 판정용) — 화면 배지의 묶음 수와 다르다. */
  pendingCandidateRows: number;
  /** 기록은 진행 중인데 실제로 도는 일이 없다. */
  stalled: boolean;
};

export type YuraImportRunItem = {
  /** channel_listing_text · channel_listing · past_conversations. */
  sourceKind: string;
  property: string | null;
  field: string | null;
  lang: string | null;
  outcome: string;
  reason: string | null;
  madeCandidate: boolean;
};

export type YuraRoomCodeKind = "entry" | "wifi_name" | "wifi_password";
/** room = 그 방에 등록됨 · building_shared = 방 것은 없고 건물 공용 값이 대신 쓰임 · none = 채울 값이 없음. */
export type YuraRoomCodeState = "room" | "building_shared" | "none";
export type YuraRoomCodeBoard = {
  properties: Array<{
    property: string;
    propertyId: string;
    /** 건물 공용으로 등록된 종류. */
    shared: YuraRoomCodeKind[];
    /** 어느 방 것인지 정해지지 않아 확인이 필요한 줄 수(종류별). */
    needsReview: Partial<Record<YuraRoomCodeKind, number>>;
    rooms: Array<{ room: string; roomId: string; codes: Record<YuraRoomCodeKind, YuraRoomCodeState> }>;
  }>;
};

export type YuraConversationAiState = {
  paused: boolean;
  pausedBy: string | null;
  knowledgeEmpty: boolean;
  /** 직원이 방금 답해 AI 가 기다리는 중. */
  staffActive: { name: string | null } | null;
  openHandoff: { reason: string } | null;
};

export type YuraReplySource = {
  /** kb = 지식베이스 답 · reference = 참고 자료. */
  kind: "kb" | "reference";
  /** kb 근거의 id — `reply_evidence_text` 에 넘긴다. 참고 자료 근거에는 없다. */
  evidenceId: string | null;
  name: string | null;
  topicKey: string | null;
  topic: string | null;
  page: number | null;
  scope: string | null;
  property: string | null;
  room: string | null;
  deleted: boolean;
};

export type YuraReplyProvenance = {
  /** 글이 나간 길(직원 답장 · AI 등 — 화면과 같은 값). */
  via: string | null;
  decision: string | null;
  differsFromReference: boolean;
  sources: YuraReplySource[];
};

export type YuraEvidenceText = { topicKey: string; topic: string; scope: string; inUse: boolean; lang: string | null; text: string | null };

export type YuraReplyCandidate = {
  kind: "saved_reply" | "guest_info";
  status: string;
  title: string;
  question: string;
  body: string;
  note: string;
  askCount: number;
  firstAskedAt: string | null;
  lastAskedAt: string | null;
  property: string | null;
  field: string | null;
  /** 건물 칸에 넣을 값 후보(가린 글)와 쓰인 횟수. */
  options: Array<{ value: string; count: number }>;
  similarSavedReplyExists: boolean;
  decidedAt: string | null;
};

export type YuraReplyCandidates = {
  available: boolean;
  kinds: string[];
  runBlocked: string | null;
  lastRun: { status: string; startedAt: string; finishedAt: string | null; sourceCount: number; error: string | null } | null;
  pending: YuraReplyCandidate[];
  decided: YuraReplyCandidate[];
};

export type YuraKnowledgeLoaders = {
  /** `listKnowledgeBase` + 모든 답의 글(가린 글). 낱말 찾기는 묶음이 이 가린 글에서만 한다. */
  knowledgeAnswers(
    session: AppSession,
  ): Promise<{ ok: true; answers: YuraKnowledgeAnswer[]; baseLanguage: string; languages: string[]; places: YuraKnowledgePlace[]; topics: YuraKnowledgeTopic[] } | Denied>;
  knowledgeAnswer(session: AppSession, answerId: string): Promise<{ ok: true; answer: YuraKnowledgeAnswer; approvedAt: string | null } | DeniedOrMissing>;
  knowledgeReviewQueue(session: AppSession): Promise<{ ok: true; candidates: YuraKnowledgeCandidate[]; excludedCount: number; places: YuraKnowledgePlace[]; readLimitReached: boolean; reviewCount: number } | Denied>;
  knowledgeExcludedReplies(session: AppSession): Promise<{ ok: true; readLimitReached: boolean; replies: YuraKnowledgeCandidate[] } | Denied>;
  equipmentGrid(session: AppSession): Promise<{ ok: true; grid: YuraEquipmentGrid } | Denied>;
  referenceSources(session: AppSession): Promise<({ ok: true; places: YuraKnowledgePlace[] } & YuraReferenceList) | Denied>;
  referenceSource(session: AppSession, sourceId: string): Promise<({ ok: true } & YuraReferenceDetail) | DeniedOrMissing>;
  knowledgeImportStatus(session: AppSession): Promise<{ ok: true; status: YuraImportStatus } | Denied>;
  knowledgeImportRuns(session: AppSession): Promise<{ ok: true; runs: YuraImportRun[] } | Denied>;
  knowledgeImportRun(session: AppSession, runId: string): Promise<{ ok: true; run: YuraImportRun; items: YuraImportRunItem[]; readLimitReached: boolean } | DeniedOrMissing>;
  roomCodeStatus(session: AppSession): Promise<{ ok: true; board: YuraRoomCodeBoard; places: YuraKnowledgePlace[] } | Denied>;
  conversationAiState(session: AppSession, conversationId: string): Promise<{ ok: true; state: YuraConversationAiState } | DeniedOrMissing>;
  conversationReplySources(session: AppSession, conversationId: string): Promise<{ ok: true; replies: YuraReplyProvenance[] } | DeniedOrMissing>;
  /** 그 대화의 답에 실제로 쓰인 근거만 연다 — 아니면 not_found. */
  replyEvidenceText(session: AppSession, args: { conversationId: string; evidenceId: string }): Promise<{ ok: true; evidence: YuraEvidenceText } | DeniedOrMissing>;
  replyCandidates(session: AppSession): Promise<({ ok: true } & YuraReplyCandidates) | Denied>;
};
