import type { Capability } from "@/config/capabilities";
import type { FeatureKey } from "@/config/features";
import type { AppSession } from "@/lib/session";
import type { YuraEvidenceRef, YuraMessageContext } from "../chat/chat-model";

/**
 * 유라 도구 등록부의 틀(Y5-0) — 문서 51c §2-2.
 *
 * - **묶음**(`YuraBundle`)이 도구를 가진다. 핵심 묶음은 늘 실리고, 나머지는 질문마다 골라 싣는다(`bundle-select.ts`).
 * - **도구**(`YuraTool`)는 모델에 보이는 것(`name` · `description` · `input_schema`)과 판정에 쓰는 것(위험 · 권한 · 가드 · 바깥)을 함께 가진다.
 * - 모든 서버 액션은 셋 중 한 곳에만 산다: 도구의 `action` · 예정 목록(`planned-actions.ts`) · 제외 목록(`excluded-actions.ts`).
 *   새 서버 액션을 더하면 등록 테스트(`src/lib/__tests__/yura-actions/`)가 실패해서 판정을 적게 한다.
 * - 회사 이름 · 건물 · 도시 · 통화 같은 고객 값은 여기(낱말 · 설명 · 기본값)에 넣지 않는다.
 */

export type YuraSurface = "admin" | "mobile";

export type YuraToolContext = {
  session: AppSession;
  surface: YuraSurface;
  /** 질문할 때 보고 있던 화면 — 「이 예약」 풀이에만 쓴다. */
  context: YuraMessageContext | null;
  /** 회사 달력의 오늘(YYYY-MM-DD). */
  today: string;
};

export type YuraToolError = "no_permission" | "invalid_input" | "not_found" | "failed";
export type YuraToolResult = { ok: true; data: Record<string, unknown>; evidence: YuraEvidenceRef[] } | { ok: false; error: YuraToolError };

export type YuraSalesMetrics = {
  roomCount: number;
  revenue: number;
  commission: number;
  net: number;
  occupiedNights: number;
  availableNights: number;
  occupancyPct: number;
  adr: number;
  revpar: number;
};
export type YuraSalesSnapshot = {
  start: string;
  endExclusive: string;
  days: number;
  currencyCode: string;
  reservationCount: number;
  totals: YuraSalesMetrics;
  /** includedInTotals = false 인 건물은 회사가 합계에서 빼 둔 건물이다 — `totals` · `reservationCount` 에 들어 있지 않다. */
  byProperty: Array<{ propertyName: string; revenue: number; occupiedNights: number; availableNights: number; occupancyPct: number; adr: number; includedInTotals: boolean }>;
};
export type YuraReservationHit = {
  id: string;
  guestName: string;
  checkIn: string;
  checkOut: string;
  channel: string | null;
  isCancelled: boolean;
  propertyName: string;
  roomLabel: string;
};
export type YuraReservationDetail = {
  id: string;
  status: string;
  guestName: string;
  checkIn: string;
  checkOut: string;
  propertyName: string;
  roomLabel: string;
  channelName: string | null;
  numAdult: number | null;
  numChild: number | null;
  price: number | null;
  commission: number | null;
};
/** 방 한 칸 — `key` 는 캘린더 줄의 키(건물 + 방), 이름 두 칸은 답에 쓸 값. */
export type YuraRoomRef = { key: string; propertyName: string; roomLabel: string };
/** 예약 캘린더가 읽은 그대로 — 손님 칸(이름 · 연락처 · 메모)은 없다. */
export type YuraVacantRoomsSnapshot = {
  /** 화면이 쓰는 오늘. */
  today: string;
  /** 예약 · 차단을 읽은 기간. 이 밖의 밤은 판정할 수 없다. */
  from: string;
  endExclusive: string;
  rooms: YuraRoomRef[];
  stays: Array<{ roomKey: string; checkInDate: string; checkOutDate: string }>;
  blocks: Array<{ roomKey: string; startDate: string; endDate: string }>;
};
/** 판매 캘린더(오늘부터의 기간)의 임박 빈방 · 빈 구간 — 화면과 같은 판정의 결과. */
export type YuraVacantGapsSnapshot = {
  today: string;
  start: string;
  /** 읽은 기간의 마지막 밤(포함). */
  lastNight: string;
  currencyCode: string;
  /** 읽은 기간에 가격이 하나도 없는 방(가격 없는 밤은 팔 수 없는 밤으로 보므로 빈 구간이 0 으로 나온다 — 판단할 수 없는 방). */
  roomsWithoutRates: string[];
  /** 회사가 「임박 빈방」에서 뺀 건물(방 키 앞부분과 같은 이름). */
  urgentExcluded: string[];
  /** 「임박」으로 보는 날 수(오늘 포함). */
  urgentDays: number;
  rooms: YuraRoomRef[];
  urgent: Array<{ roomKey: string; date: string }>;
  gaps: Array<{ roomKey: string; start: string; checkOut: string; nights: number; averagePrice: number | null; minStay: number | null; openEnded: boolean }>;
};
type Refusal<E extends string> = { ok: false; error: E };

/** 실제 읽기 — 모두 이미 있는 서버 함수의 얇은 포장이다. null · throw = 읽기 실패. */
export type YuraToolLoaders = {
  todayCounts(session: AppSession): Promise<{ date: string; checkIns: number; checkOuts: number } | null>;
  salesSummary(session: AppSession, filters: { mode: "monthly"; month: string } | { mode: "rolling"; start: string }): Promise<YuraSalesSnapshot | null>;
  searchReservations(query: string): Promise<{ ok: true; results: YuraReservationHit[] } | Refusal<"forbidden" | "failed">>;
  reservationDetail(reservationId: string): Promise<{ ok: true; detail: YuraReservationDetail } | Refusal<"forbidden" | "not_found" | "failed">>;
  cleaningDay(session: AppSession, date: string): Promise<{ date: string; tasks: Array<{ building: string; status: string }> } | null>;
  handoffCounts(session: AppSession): Promise<{ unclaimed: number; mine: number; others: number; overdue: number } | null>;
  /** null = 방 목록 또는 차단을 못 읽었다(숫자를 만들지 않는다). 방이 없는 회사는 `rooms` 가 빈 결과다. */
  vacantRooms(session: AppSession): Promise<YuraVacantRoomsSnapshot | null>;
  /** null = 방 목록 · 차단 · 요금 중 하나를 못 읽었다. */
  vacantGaps(session: AppSession): Promise<YuraVacantGapsSnapshot | null>;
};

/** 모델에게 보내는 도구 한 개(이 세 칸만 나간다). */
export type YuraToolDefinition = {
  name: string;
  description: string;
  input_schema: { type: "object"; properties: Record<string, unknown>; required?: string[]; additionalProperties: false };
};

export type YuraRisk = "read" | "low" | "medium" | "high";
/** session = 세션 권한 키 · db = DB 의 줄을 봐야 앎 · rpc = RPC 가 판정 · own = 본인 것. db · rpc 는 미리 거르기가 틀릴 수 있다(51c §5-2). */
export type YuraPermissionSource = "session" | "db" | "rpc" | "own";
/** in-action = 서버 액션이 판정 · in-lib = lib 본체가 판정 · loader = 가드 없는 읽기라 유라 쪽이 판정(권한 없는 경우의 테스트가 반드시 있다). */
export type YuraGuard = "in-action" | "in-lib" | "loader";
export type YuraOutside = "guest" | "beds24" | "channel" | "staff_notify" | "money" | "none";
/** 이 값이 바깥이면 위험은 반드시 `high` 다. */
export const YURA_HIGH_ONLY_OUTSIDE: readonly YuraOutside[] = ["guest", "beds24", "money"];

/** 확인 카드에 보일 것(Y6 부터 쓴다) — 문구는 사전 키로만. */
export type YuraToolCard = { titleKey: string; lines: readonly string[] };

export type YuraTool = YuraToolDefinition & {
  /** 부르는 서버 액션 또는 lib 본체 — `파일 경로#함수 이름`. 등록 테스트가 이 값으로 맞춘다. */
  action: string;
  risk: YuraRisk;
  /**
   * 화면과 같은 권한 키(이 중 하나 — `capabilityMode: "all"` 이면 모두). `member` = 회사 사람이면 누구나 · `own` = 본인 것.
   * 미리 거르는 용도일 뿐이다 — 최종 판정은 `guard` 가 가리키는 곳이 한다.
   */
  capability: readonly Capability[] | "member" | "own";
  capabilityMode?: "any" | "all";
  permissionSource: YuraPermissionSource;
  guard: YuraGuard;
  outside: YuraOutside;
  /** 결과에 비밀값이 들어갈 수 있다 — 로더가 그 칸을 빼고 넘긴다. */
  secretOutput: boolean;
  /** 되돌리는 도구 이름. `low` 는 이것 또는 `noUndoReason` 이 반드시 있다. */
  undo?: string;
  noUndoReason?: string;
  card?: YuraToolCard;
  /** `action-limits.ts` 에 제한이 있는 액션이면 그 제한을 어떻게 지키는지 한 줄(등록 테스트가 요구한다). */
  limitHandled?: string;
  /** 실행. 권한 → 입력 → 읽기 순서로 본다. 던져도 된다 — `runYuraTool` 이 `failed` 로 바꾼다. */
  run: (input: Record<string, unknown>, ctx: YuraToolContext, loaders: YuraToolLoaders) => Promise<YuraToolResult>;
};

/** 회사 스위치의 값(51c §6-1): 끔 · 보기만 · 보기 + 바꾸기 · 중요한 일까지. */
export type YuraBundleLevel = "off" | "read" | "write" | "high";

export type YuraBundle = {
  /** 영문 식별자 — 회사 스위치(`yura_bundle_settings.bundle_key`) · 사용량 집계의 키. */
  key: string;
  /** D11 기능 스위치에 묶인 묶음이면 그 키. 꺼진 회사에는 없다. */
  featureKey?: FeatureKey;
  /** 이 중 하나도 없으면 묶음을 싣지도, 이름을 보이지도 않는다. 본인 것 묶음은 비워 둔다. */
  anyCapability: readonly Capability[];
  /** 묶음 고르기의 첫 단계에 쓰는 낱말(소문자). 회사 고유 낱말은 넣지 않는다. */
  keywords: { ko: readonly string[]; ja: readonly string[]; en: readonly string[] };
  surfaces: readonly YuraSurface[];
  /** 모델에게 보이는 한 줄 설명(「쓸 수 있는 묶음」 목록). */
  summary: string;
  /** 회사 스위치에 줄이 없을 때의 값. */
  defaultLevel: YuraBundleLevel;
  /** 이 화면에서 물으면 먼저 싣는다 — 화면 종류(`context.kind`) 또는 `/` 로 시작하는 주소 앞부분. */
  screens?: readonly string[];
  tools: readonly YuraTool[];
};

export type YuraExcludeReason = "forbidden" | "secret" | "file_in" | "file_out" | "screen_only" | "replaced" | "platform" | "auth";
export const YURA_EXCLUDE_REASONS: readonly YuraExcludeReason[] = ["forbidden", "secret", "file_in", "file_out", "screen_only", "replaced", "platform", "auth"];
/** 도구로도, 예정으로도 옮길 수 없는 이유(51c §5-7). */
export const YURA_NEVER_TOOL_REASONS: readonly YuraExcludeReason[] = ["forbidden", "auth", "platform"];
export type YuraExcludedAction = { reason: YuraExcludeReason; note: string };

/** 일부만 허용한 액션(51c §4 표 · §5-6 · §5-7) — 도구가 되어도 이 제한은 지켜야 한다. */
export type YuraActionLimit = {
  note: string;
  /** 결과에 비밀 칸이 섞여 나온다 — 도구는 `secretOutput: true` 로 두고 로더가 그 칸을 뺀다. */
  secretOutput?: boolean;
};

export type YuraPlannedStage = "Y5-1" | "Y5-2" | "Y5-3" | "Y5-4" | "Y5-5" | "Y5-6" | "Y5-7" | "Y5-8" | "Y5-9" | "Y6" | "Y7";
export const YURA_PLANNED_STAGES: readonly YuraPlannedStage[] = ["Y5-1", "Y5-2", "Y5-3", "Y5-4", "Y5-5", "Y5-6", "Y5-7", "Y5-8", "Y5-9", "Y6", "Y7"];
export type YuraPlannedAction = { bundle: string; risk: YuraRisk; stage: YuraPlannedStage; outside?: YuraOutside };
