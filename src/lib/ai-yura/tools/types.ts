import type { Capability } from "@/config/capabilities";
import type { FeatureKey } from "@/config/features";
import type { OpsCountriesData } from "@/lib/ops-countries-view";
import type { OpsRevenueCompareData, OpsRevenueData } from "@/lib/ops-revenue-server";
import type { AppSession } from "@/lib/session";
import type { Json } from "@/types/database";
import type { YuraCardContent, YuraCardLink, YuraCardValue, YuraItemFailure } from "../actions/proposal-model";
import type { YuraEvidenceRef, YuraMessageContext } from "../chat/chat-model";
import type { YuraAttendanceAdminLoaders } from "./attendance-admin-types";
import type { YuraGuestMessageLoaders } from "./guest-messages-types";
import type { YuraKnowledgeLoaders } from "./knowledge-types";
import type { YuraMyWorkLoaders } from "./my-work-types";
import type { YuraNewsLoaders } from "./news-types";
import type { YuraActivityLogLoaders } from "./activity-log-types";
import type { YuraBuildingGuideLoaders } from "./building-guide-types";
import type { YuraCheckinLoaders } from "./checkin-types";
import type { YuraAiStatusLoaders, YuraConnectionsLoaders } from "./connections-types";
import type { YuraPayrollLoaders } from "./payroll-types";
import type { YuraPeopleAdminLoaders } from "./people-admin-types";
import type { YuraSuggestionsLoaders } from "./suggestions-types";
import type { YuraTasksLoaders } from "./tasks-types";
import type { YuraRequestsLoaders } from "./requests-types";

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
  /**
   * 이 사람 · 이 화면 쪽에서 지금 열려 있는 묶음의 열쇠 — `loadableYuraBundles` 의 결과 그대로(회사의 유라 스위치까지 본 값).
   * 다른 묶음의 자료를 모으는 도구(`combines`)만 본다. 없으면 모두 닫힌 것으로 본다.
   */
  openBundles?: ReadonlySet<string>;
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
/** 판매 캘린더의 방 줄 — `roomIds`(이 줄 뒤의 유닛)는 화면이 액션에 넘기는 값이라 도구 안에서만 쓰고 **결과에는 넣지 않는다**. */
export type YuraOpsRoom = YuraRoomRef & { roomIds: string[] };
export type YuraOpsRoomsSnapshot = { today: string; rooms: YuraOpsRoom[] };
export type YuraMoveTargetState = "free" | "booked" | "unsellable" | "current";
/**
 * 후보를 돌려줄 수 없는 까닭 — 입력 잘못이 아니다.
 * 화면이 옮기기를 내지 않는 예약(취소 · 문의/예약 요청) · 끝난 숙박(화면의 `past_stay`) · 액션이 받는 크기를 넘음(박수 · 후보 줄 수).
 */
export type YuraMoveBlockedReason = "cancelled" | "inquiry_or_request" | "stay_ended" | "stay_too_long" | "too_many_rooms";
type YuraMoveAsked = {
  reservation: { id: string; checkIn: string; checkOut: string; propertyName: string; roomLabel: string; isCancelled: boolean };
  /** 물어본 날짜(체크인 · 체크아웃). 박수는 예약 그대로다. */
  arrival: string;
  departure: string;
  datesChanged: boolean;
};
export type YuraMoveTargetsSnapshot = YuraMoveAsked & {
  targets: Array<{ propertyName: string; roomLabel: string; state: YuraMoveTargetState; clashGuest: string | null }>;
};
/** `roomsTotal` 은 `too_many_rooms` 일 때만(같은 건물의 후보 줄 수). */
export type YuraMoveBlockedSnapshot = YuraMoveAsked & { blocked: YuraMoveBlockedReason; roomsTotal?: number };
type YuraValueRange = { min: number; max: number } | null;
/** 바꾼 기록 한 묶음 — 칸 하나하나(`cells`)는 넘기지 않는다. */
export type YuraChangeGroup = {
  at: string;
  by: string | null;
  source: "app" | "beds24";
  cellCount: number;
  fields: Array<{ field: "price" | "minStay" | "block"; cells: number; from: YuraValueRange; to: YuraValueRange }>;
  rooms: string[];
  dateFrom: string;
  dateTo: string;
};
export type YuraChangeHistorySnapshot = { groups: YuraChangeGroup[]; windowFrom: string; hasOlder: boolean; truncated: boolean };
export type YuraRecentBookingsWindow = { mode: "rolling" } | { mode: "monthly"; month: string };
export type YuraRecentBooking = {
  id: string;
  propertyName: string;
  roomLabel: string;
  guestName: string;
  channel: string | null;
  checkIn: string;
  checkOut: string;
  /** 화면이 보여 주는 시간대의 현지 시각(시간대가 붙은 형식). */
  bookedAt: string;
  amount: number;
  priceWin: { oldAverage: number | null; newAverage: number | null; percent: number | null; hoursToBooking: number } | null;
};
export type YuraRecentBookingsSnapshot = {
  /** 숙박이 걸쳐야 하는 기간(판매 캘린더가 보고 있는 창) — 양끝 포함. */
  stayStart: string;
  stayLastNight: string;
  /** 예약이 들어온 시간대(화면과 같은 시간대의 현지 시각). `isDefault` = 지금부터 48시간 전 ~ 지금. */
  bookedFrom: string;
  bookedTo: string;
  isDefault: boolean;
  currencyCode: string;
  bookings: YuraRecentBooking[];
  /**
   * 같은 시간대에 들어왔지만 숙박이 화면의 창 밖인 예약 — 화면 목록 · 숫자에는 없다.
   * 숙박이 `checkedStart` ~ `checkedLastNight` 에 걸친 것만 봤다(그 밖은 모른다). null = 이 읽기에 실패했다(모른다).
   */
  outsideStayWindow: { checkedStart: string; checkedLastNight: string; bookings: YuraRecentBooking[] } | null;
};
/** 손님용 주소만. 관리 화면(호스트) 주소는 있는지만 알린다. */
export type YuraOtaLink = { guestUrl: string | null; hasHostUrl: boolean } | null;
export type YuraRevenuePeriod = { mode: "month" | "year" | "custom"; from: string; to: string };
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
  /** 판매 캘린더의 방 줄(이름 → 줄 풀이용) — 방 목록만 읽는다. null = 방 목록을 못 읽었다. */
  opsRooms(session: AppSession): Promise<YuraOpsRoomsSnapshot | null>;
  roomAvailability(args: { roomKey: string; roomIds: string[]; from: string; toExclusive: string }): Promise<{ ok: true; booked: string[]; unsellable: string[] } | Refusal<"forbidden" | "bad_range" | "failed">>;
  /** `arrival` 을 안 주면 예약의 지금 날짜. */
  moveTargets(session: AppSession, args: { reservationId: string; arrival?: string }): Promise<({ ok: true } & (YuraMoveTargetsSnapshot | YuraMoveBlockedSnapshot)) | Refusal<"forbidden" | "not_found" | "failed">>;
  changeHistory(): Promise<({ ok: true } & YuraChangeHistorySnapshot) | Refusal<"forbidden" | "failed">>;
  /** `booked` = 예약이 들어온 날짜 범위(양끝 포함). 없으면 최근 48시간. `properties` 가 비면 전체. 실패는 던진다. */
  recentBookings(session: AppSession, args: { window: YuraRecentBookingsWindow; properties: string[]; booked?: { from: string; to: string } }): Promise<YuraRecentBookingsSnapshot>;
  roomOtaLinks(roomKey: string): Promise<{ ok: true; airbnb: YuraOtaLink; booking: YuraOtaLink } | Refusal<"forbidden" | "not_found" | "failed">>;
  /** 매출 분석 · 객실 가동률 화면이 읽는 값 그대로(달 하나). `month` 가 없으면 화면의 이번 달. */
  revenueMonth(session: AppSession, args: { month?: string; forward: number }): Promise<{ data: OpsRevenueData; currencyCode: string }>;
  /** 매출 비교 화면이 읽는 값 그대로. 기간을 안 주면 화면 기본(A = 지난달 · B = 그 전년 같은 기간). */
  revenueCompare(session: AppSession, args: { a?: YuraRevenuePeriod; b?: YuraRevenuePeriod }): Promise<{ data: OpsRevenueCompareData; currencyCode: string }>;
  /** 국가별 예약 현황 — 주소 값과 같은 모양(`mode` · `ym` · `from` · `to` · `basis` · `building` · `channel`). null = 권한 없음(본체 판정). */
  countries(session: AppSession, params: Record<string, string>): Promise<OpsCountriesData | null>;
  /** 객실 정비 화면(PC)의 하루 — 방마다 상태 · 담당. null = 한 곳이라도 못 읽었다. 손님 이름 · 인원 · 메모는 넘기지 않는다. */
  /** `operatingToday` = 청소 화면이 「오늘」로 쓰는 운영일(회사 시간대의 오늘과 다를 수 있다). */
  cleaningRooms(session: AppSession, date: string): Promise<{ date: string; operatingToday: string; rooms: YuraCleaningRoom[] } | null>;
  /** 청소 기록 — PC 는 기록 표가, 모바일은 기록 화면이 읽는 본체. 메모 · 신고 연결은 넘기지 않는다. 실패는 던진다. */
  cleaningRecords(session: AppSession, args: { surface: YuraSurface; from: string; to: string }): Promise<YuraCleaningRecord[]>;
  /** 모바일 「근무 일정」이 읽는 본체 — **세션의 본인 것만**(사람을 받지 않는다). */
  myShift(session: AppSession, month: string): Promise<YuraMyShift>;
  /** 객실 정비 배정(PC) 하루 보기. 전화번호 · 메모 · 취소 사유 · 배정 설정 · 손님 이름은 넘기지 않는다. */
  assignDay(session: AppSession, date: string): Promise<YuraAssignDay>;
  /** 날짜별 미배정 방 수(화면의 오늘부터 그달 끝까지). */
  /** `notCounted` = 달 전체가 운영일보다 앞이라 본체를 부르지 않았다(본체는 오늘부터만 센다). */
  assignOpenCounts(month: string): Promise<{ ok: true; today: string; counts: Record<string, number> } | YuraMonthNotCounted | Refusal<"forbidden" | "failed">>;
  /** 월 배정 제안 미리 보기 — 계산만 하고 아무것도 넣지 않는다. */
  assignSuggestPreview(month: string): Promise<({ ok: true } & YuraSuggestPreview) | YuraMonthNotCounted | Refusal<"forbidden" | "failed">>;
  /** 현장 인원의 이름(이름 → 사람 풀이용). 전화번호는 넘기지 않는다. */
  fieldStaff(session: AppSession): Promise<Array<{ staffId: string; name: string }>>;
  personShift(args: { staffId: string; month: string }): Promise<({ ok: true } & YuraPersonShift) | Refusal<"forbidden" | "not_found" | "failed">>;
  /** 리넨 반납 — 기간을 안 주면 화면 기본(이번 달). PC 는 회사 전체, 모바일 장부는 건물 하나. null = 읽기 실패. 메모 · 사진은 넘기지 않는다. */
  linenReturns(session: AppSession, args: { surface: YuraSurface; from?: string; to?: string; property?: string }): Promise<YuraLinenSnapshot | null>;
} & YuraGuestMessageLoaders &
  YuraKnowledgeLoaders &
  YuraRequestsLoaders &
  YuraMyWorkLoaders &
  YuraNewsLoaders &
  YuraTasksLoaders &
  YuraSuggestionsLoaders &
  YuraAttendanceAdminLoaders &
  YuraPeopleAdminLoaders &
  YuraPayrollLoaders & YuraConnectionsLoaders & YuraAiStatusLoaders & YuraBuildingGuideLoaders & YuraActivityLogLoaders & YuraCheckinLoaders & {
    /** 이 사람의 「지금 회사」 가 아직 이 세션의 회사인가 — `runYuraTool` 이 도구가 끝난 뒤 한 번 부른다(`company-guard.ts`). */
    sameCompany?(session: AppSession): Promise<boolean>;
  };

export type YuraCleaningRoom = {
  property: string;
  room: string;
  type: string;
  status: string;
  /** 화면 담당 칸의 사람 전부 — `recorded` = 그 방의 청소 기록(시작 · 완료)이 있는 사람, `assignedOnly` = 배정만 된 사람. */
  people: Array<{ name: string; role: "recorded" | "assignedOnly" }>;
  /** 담당 칸에 있지만 이름표에서 못 찾은 사람 수(화면도 이름을 못 그린다). */
  peopleUnnamed: number;
  start: string | null;
  end: string | null;
  proxy: boolean;
  closed: boolean;
  partial: { done: number; need: number } | null;
  hasArrivalToday: boolean;
};

/** `staffId` 는 같은 이름의 다른 사람을 가르는 데만 쓴다 — 모델에 내보내지 않는다. */
export type YuraCleaningRecord = {
  date: string;
  property: string | null;
  room: string;
  type: string;
  staffId: string;
  staffName: string;
  start: string | null;
  minutes: number | null;
  status: string;
  proxy: boolean;
  closed: boolean;
};

export type YuraMonthNotCounted = { ok: true; notCounted: true; today: string };
export type YuraShiftRoom = { property: string; room: string; mates: string[] };
export type YuraMyShiftDetail = { date: string; state: string; startMinutes: number; cancelRequested: boolean; cancelled: boolean; rooms: YuraShiftRoom[] };
export type YuraMyShift = {
  today: string;
  summary: { applied: number; assigned: number };
  days: Array<{ date: string; state: string; rooms: number; cancelRequested: boolean }>;
  /** 본체 그대로 — 물은 달의 날 + 오늘부터 7일이 섞여 있다(도구가 달로 가른다). */
  details: YuraMyShiftDetail[];
  /** 오늘부터 7일 중 신청 · 배정이 있는 날(화면의 「다가오는 일정」). */
  upcoming: YuraMyShiftDetail[];
};

export type YuraAssignDay = {
  date: string;
  counts: { rooms: number; open: number; applied: number; assigned: number; waiting: number; notApplied: number };
  rooms: Array<{ property: string; room: string; status: string; people: string[]; cancelled: boolean; hasTurnover: boolean; carryDays: number; deferredUntil: string | null; resolvedHold: boolean }>;
  people: Array<{ name: string; applied: boolean; cancelled: boolean; cancelRequested: boolean; notApplied: boolean; startMinutes: number; rooms: number; load: number }>;
};

export type YuraSuggestPreview = {
  today: string;
  openTotal: number;
  leftTotal: number;
  shortDays: string[];
  /** `staffName` 이 null = 월 보기 목록에 없는 사람. */
  proposals: Array<{ date: string; staffId: string; staffName: string | null }>;
};

export type YuraPersonShift = {
  name: string;
  startMinutes: number;
  summary: { applied: number; assigned: number; rooms: number; worked: number };
  days: Array<{ date: string; state: string; rooms: number; cancelRequested: boolean; noRecord: boolean }>;
  details: Array<{
    date: string;
    state: string;
    startMinutes: number;
    cancelRequested: boolean;
    byAdmin: boolean;
    openRooms: number;
    noRecord: boolean;
    rooms: Array<YuraShiftRoom & { record: { start: string; end: string | null; minutes: number | null; endUnknown: boolean } | null }>;
  }>;
};

export type YuraLinenRecord = { registeredAt: string; property: string; registrantName: string; lines: Array<{ name: string; quantity: number }>; totalQuantity: number };
export type YuraLinenSnapshot = {
  from: string;
  to: string;
  /** 이 회사의 건물 이름. */
  properties: string[];
  /** 고른 건물(회사 자료의 이름). `property` 를 줬는데 못 찾으면 null. */
  property: string | null;
  /** null = 건물을 골라야 읽을 수 있는 화면(모바일 장부)인데 건물이 없거나 못 찾았다. */
  records: YuraLinenRecord[] | null;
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

/** 확인 카드를 거치는 도구가 받는 것 — 화면 문맥은 없다(누를 때는 질문이 없으므로). */
export type YuraWriteContext = Pick<YuraToolContext, "session" | "surface" | "today">;
/** 검사를 마친 입력값 — 이 모양 그대로 저장되고, 누르면 저장된 것으로만 실행한다. */
export type YuraWriteInput = { [key: string]: Json };
export type YuraPrepared = { ok: true; before: Json; card: YuraCardContent } | { ok: false; error: YuraToolError; /** 도구만의 까닭 — 문구 키(소문자 · 밑줄). 모델에게도 간다. */ why?: string };
/**
 * 실행 · 되돌리기의 결과. 여러 건이면 `done` · `failed`(없으면 한 건을 다 한 것).
 * `why` = 도구만의 까닭(문구 키). `final` = 다시 해도 같은 까닭이라 「다시 확인하기」를 보이지 않는다.
 * ok: false = **바뀐 것이 없다**가 분명할 때만. 됐는지 모르면 `unknown` 을 돌려주거나 던진다 — 틀은 다시 실행하지 않는다.
 */
export type YuraWriteOutcome =
  | { ok: true; done?: number; failed?: YuraItemFailure[]; params?: Record<string, YuraCardValue>; link?: YuraCardLink; /** 되돌리기에 넘길 값(된 것만). */ undo?: Json; final?: true }
  | { ok: false; error: "no_permission" | "not_found" | "failed" | "send_failed" | "unknown"; why?: string; final?: true };

/**
 * 쓰기 도구의 틀(Y6-0) — 문서 51c §3. 모델이 부르면 `parse` → `prepare` 까지만 돌고 제안이 저장된다. 실행은 사람이 카드에서 누를 때만.
 * 카드 문구는 키와 값으로만 만든다. 모델이 쓴 글은 `input` 에 있는 값(제목 · 본문)으로만 들어온다.
 */
export type YuraToolWrite = {
  /** hold = 꾹 눌러 확정 — 화면에서도 그렇게 하는 조작만(연차 승인). */
  press: "tap" | "hold";
  /** 모델이 준 값의 검사 · 정리. null = 틀림. */
  parse: (input: Record<string, unknown>) => YuraWriteInput | null;
  /**
   * 지금 값을 읽어 카드를 만든다(바꾸지 않는다). 다시 확인하기 · 중간/높음의 누르는 순간에도 부른다.
   * `before` = 누르는 순간 달라졌으면 실행하지 않을 값. 시각처럼 읽을 때마다 바뀌는 값은 넣지 않는다.
   */
  prepare: (input: YuraWriteInput, ctx: YuraWriteContext, loaders: YuraToolLoaders) => Promise<YuraPrepared>;
  /** `proposalId` = 원래 액션이 중복 막기 키를 받으면 넘길 값. */
  execute: (input: YuraWriteInput, ctx: YuraWriteContext & { proposalId: string }, loaders: YuraToolLoaders) => Promise<YuraWriteOutcome>;
  undo?: (data: Json, ctx: YuraWriteContext & { proposalId: string }, loaders: YuraToolLoaders) => Promise<YuraWriteOutcome>;
  /** 높음: 카드에서 고친 글을 입력값에 넣는다. 카드의 `body.editable` 과 같이 둔다. */
  editText?: (input: YuraWriteInput, text: string) => YuraWriteInput | null;
};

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
  /** 쓰는 도구(low · medium · high)는 반드시 있다. `low` 는 `write.undo` 또는 `noUndoReason` 이 있어야 한다. */
  write?: YuraToolWrite;
  noUndoReason?: string;
  /** `action-limits.ts` 에 제한이 있는 액션이면 그 제한을 어떻게 지키는지 한 줄(등록 테스트가 요구한다). */
  limitHandled?: string;
  /**
   * 핵심 묶음의 도구에만 — 이 도구가 다루는 업무의 묶음. 핵심 묶음은 스위치가 없으므로, 회사가 그 업무를 끄면(「사용 안 함」) 이 도구도 싣지 않는다.
   * 그 묶음의 **단계만** 본다 — 권한 · 기능 스위치 · 화면은 보지 않는다(도구가 스스로 보거나 상관없다). 등록 테스트가 빠진 것을 잡는다.
   */
  followsBundle?: string;
  /** 읽기 실행. 권한 → 입력 → 읽기 순서로 본다. 던져도 된다 — `runYuraTool` 이 `failed` 로 바꾼다. 쓰는 도구는 `yuraWriteTool` 이 거절 함수로 채운다. */
  run: (input: Record<string, unknown>, ctx: YuraToolContext, loaders: YuraToolLoaders) => Promise<YuraToolResult>;
};

/** 쓰는 도구 만들기 — 모델의 호출로는 실행되지 않으므로 `run` 은 늘 거절이다. */
export const yuraWriteTool = (tool: Omit<YuraTool, "run" | "write" | "risk"> & { risk: Exclude<YuraRisk, "read">; write: YuraToolWrite }): YuraTool => ({
  ...tool,
  run: async () => ({ error: "invalid_input", ok: false }),
});

/** 회사 스위치의 값(51c §6-1): 사용 안 함 · 조회 · 조회 및 변경 · 중요 작업 포함. */
export type YuraBundleLevel = "off" | "read" | "write" | "high";

export type YuraBundle = {
  /** 영문 식별자 — 회사 스위치(`yura_bundle_settings.bundle_key`) · 사용량 집계의 키. */
  key: string;
  /** D11 기능 스위치에 묶인 묶음이면 그 키. 꺼진 회사에는 없다. */
  featureKey?: FeatureKey;
  /** 이 중 하나도 없으면 묶음을 싣지도, 이름을 보이지도 않는다. 본인 것 묶음은 비워 둔다. */
  anyCapability: readonly Capability[];
  /** 「모두 필요」 — 하나라도 없으면 묶음을 싣지도, 이름을 보이지도 않는다(`anyCapability` 와 함께 본다). 없으면 조건 없음. */
  allCapability?: readonly Capability[];
  /** 묶음 고르기의 첫 단계에 쓰는 낱말(소문자). 회사 고유 낱말은 넣지 않는다. */
  keywords: { ko: readonly string[]; ja: readonly string[]; en: readonly string[] };
  /** 사이에 다른 말이 끼는 물음(「누가 이 예약 가격을 바꿨어」) — 맞은 꼴마다 낱말 한 개로 센다. 소문자로 편 질문에 맞춘다. `g` 를 붙이지 않는다. */
  keywordPatterns?: readonly RegExp[];
  /** `keywordPatterns` 가 맞으면 자리 두 개가 먼저 차도 둘째 자리에 싣는다(첫째 자리는 점수대로). */
  keywordPatternsKeepSlot?: boolean;
  /**
   * 이 낱말이 질문에 있으면 낱말 점수를 0 으로 본다(화면 점수는 그대로) — 같은 낱말이 다른 뜻으로 쓰이는 질문을 거른다
   * (예: 「내 근무」 묶음에 「손님 교통비」 · 「오늘 출근한 사람」). 맞추는 방식은 `keywords` 와 같다. 모델은 여전히 `load_bundle` 로 실을 수 있다.
   */
  excludeKeywords?: { ko: readonly string[]; ja: readonly string[]; en: readonly string[] };
  /** 질문에 묻는 사람 본인을 가리키는 말(내 · 제가 · 私の · my · I …)이 있으면 `excludeKeywords` 를 보지 않는다 — 본인 것만 읽는 묶음용(「내 연차 아직 승인 대기야?」). */
  excludeKeywordsYieldToSelf?: boolean;
  /**
   * 다른 일의 낱말(`words`)이 있으면 `excludeKeywords` 처럼 거르되, 이 묶음의 일인 것이 분명한 낱말(`unless`)이 함께 있으면 거르지 않는다
   * (「제안 승인할 거」 는 거르고 「주문 담당 민수 연차」 는 싣는다). `unless` 는 `words` 를 지운 글에서 찾는다 — 「휴가철」 의 「휴가」 는 휴가가 아니다.
   */
  softExclude?: Record<"words" | "unless", { ko: readonly string[]; ja: readonly string[]; en: readonly string[] }>;
  /** `excludeKeywords` 에 걸리면 화면 점수도 낱말 한 개보다 낮춘다 — 그 화면에서 다른 묶음의 일을 물을 때 자리를 뺏지 않게(남는 자리에는 실린다). 없으면 화면 점수 그대로. */
  excludeKeywordsWeakenScreen?: boolean;
  /** 묻는 사람 본인을 가리키는 말이 있을 때만 세는 낱말 — 낱말만으로는 누구의 일인지 모르는 말용(「오늘 뭐 해?」). */
  keywordsWhenSelf?: { ko: readonly string[]; ja: readonly string[]; en: readonly string[] };
  /**
   * 묻는 사람 본인을 가리키는 말이 **없을 때만** 세는 낱말 — 여러 직원의 것을 읽는 관리자 묶음용
   * (「안나 연차」 는 관리자 묶음, 「내 연차」 는 본인 묶음). 「내가 승인할 …」 은 본인 표시로 치지 않는다.
   */
  keywordsWhenNotSelf?: { ko: readonly string[]; ja: readonly string[]; en: readonly string[] };
  /**
   * 다른 묶음의 도구를 불러 모으는 묶음이면 그 묶음들의 열쇠. 그중 하나도 열려 있지 않으면 이 묶음도 없고,
   * 회사 스위치를 읽지 못했으면 닫힌다(끈 묶음의 자료가 이 묶음으로 새지 않게 — `resolveYuraBundleLevels`).
   */
  combines?: readonly string[];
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
