// 앱 「업무 요청」 — `/api/app/v1/requests/**` 의 요청 · 응답 약속(docs/planning/23a §7-30).
// 서버 모듈 없음(이 폴더의 규칙은 `errors.ts` 머리). 묶음 0 = 사진 보기 주소, 묶음 1 = 목록 · 상세 읽기(§7-31). 신고 · 처리 · 삭제는 다음 묶음.
//
// 앱이 지킬 것
//  - 사진은 비공개 버킷에 있다. 저장된 주소를 그대로 열지 않고, 버킷 안 경로(`{회사}/{폴더}/{기록}/{파일}`)를 이 주소로 보내
//    **5분짜리** 보기 주소를 받는다. 받은 주소를 기기에 저장하지 않고 기록 · 오류 보고에 싣지 않는다. 만료되면 다시 받는다.
//  - 한 번에 `REQUEST_PHOTO_URLS_MAX` 개까지. 넘거나 경로 모양이 하나라도 틀리면 400 `invalid_request`(전체 거절).
//  - `url: null` = 열 수 없는 사진이다(권한 없음 · 다른 회사 · 파일 없음 — 어느 쪽인지는 알려 주지 않는다). 자리 표시 그림으로 그린다.
//  - 회사는 서버가 토큰으로 정한다. 경로의 회사가 그 회사가 아니면 `null` 이다.
import type { AppApiError } from "./errors";
import type { AppHomeSection } from "./home";

export const REQUEST_PHOTO_URLS_PATH = "/api/app/v1/requests/photo-urls";

/** 한 번에 물을 수 있는 사진 수 — 한 기록의 사진 한도(요청 5 · 할 일 20)를 덮는다. */
export const REQUEST_PHOTO_URLS_MAX = 20;
/** 경로 하나의 글자 수 한도. */
export const REQUEST_PHOTO_PATH_MAX_LENGTH = 300;

type Parsed<T> = { ok: true; value: T } | { ok: false };
const BAD = { ok: false } as const;

export type AppRequestPhotoUrlsRequest = { paths: string[] };

export type AppRequestPhotoUrl = {
  /** 보낸 경로 그대로. */
  path: string;
  /** 5분짜리 보기 주소. 열 수 없으면 null. */
  url: string | null;
};

export type AppRequestPhotoUrlsSuccess = {
  ok: true;
  /** 보낸 순서대로(같은 경로는 한 번만). */
  urls: AppRequestPhotoUrl[];
  /** 주소가 살아 있는 시간(초). */
  expiresInSeconds: number;
};
export type AppRequestPhotoUrlsResponse = AppRequestPhotoUrlsSuccess | AppApiError;

/**
 * `{ paths: string[] }` — 1개 이상 · 한도 이하, 글자만. 경로 칸의 모양(회사 · 폴더 · 칸 수)은 서버가 본다.
 * 같은 경로는 한 번만 남긴다.
 */
export function parseRequestPhotoUrls(body: unknown): Parsed<AppRequestPhotoUrlsRequest> {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return BAD;
  const raw = (body as { paths?: unknown }).paths;
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > REQUEST_PHOTO_URLS_MAX) return BAD;
  const paths: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string" || item.length === 0 || item.length > REQUEST_PHOTO_PATH_MAX_LENGTH) return BAD;
    if (!paths.includes(item)) paths.push(item);
  }
  return { ok: true, value: { paths } };
}

// ───────────────────────── 묶음 1 — 목록 · 상세 읽기(docs/planning/23a §7-31) ─────────────────────────
//
// 앱이 지킬 것
//  - 글자(상태 이름 · 건물 · 방 · 날짜 · 남은 날)는 서버가 보는 사람 언어로 완성해 준다. 앱은 상태 값으로 글자를 다시 만들지 않는다.
//  - 목록은 **기간만** 서버가 거른다(`date` · `startDate` · `endDate` — 웹 주소와 같은 이름). 종류 탭 · 「내가 등록」 · 진행 중/완료 · 건물은
//    앱이 받은 줄에서 거른다(웹과 같다): `kind` · `mine` · `active` · `buildingKey`. 탭 숫자는 거른 뒤의 줄 수다.
//  - 순서는 서버가 준 번호로: 「전체」 · 수리 탭은 `allOrder` 오름차순을 `done` 으로 두 묶음(진행 중 → 끝남), 분실물 · 주문 탭은 `tabGroup`
//    차례(`labels.groups` 의 차례)로 묶고 묶음 안은 `tabOrder` 오름차순. 앱이 날짜로 다시 정렬하지 않는다.
//  - 구역(`maintenance` · `lost` · `orders`)은 따로 온다. `error` 인 구역을 「없음」으로 그리지 않는다. `truncated: true` 면 줄이 잘린 것이니
//    기간을 좁히라고 알린다.
//  - **목록에는 손님 이름 · 송장번호가 없다**(상세에만). 줄을 기기에 오래 저장하지 않는다.
//  - `can.*` · `canDelete` 는 버튼을 보일지만 정한다 — 실제 처리 · 삭제는 그 API 가 다시 판정한다.
//  - 사진은 버킷 안 경로다. 위 `photo-urls` 로 보기 주소를 받는다.
//  - 상세의 `basis`(상태 + 고친 시각)는 처리 요청에 그대로 돌려보낼 값이다(다음 묶음).

export const REQUESTS_LIST_PATH = "/api/app/v1/requests";
export const REQUEST_DETAIL_KINDS = ["maintenance", "lost-found", "orders"] as const;
export type AppRequestDetailKind = (typeof REQUEST_DETAIL_KINDS)[number];

export type AppRequestDatePreset = "all" | "today" | "7d" | "30d";
export type AppRequestsListQuery = { date?: AppRequestDatePreset; startDate?: string; endDate?: string };

/** 목록 주소 — 앱이 쿼리를 손으로 붙이지 않는다. 날짜 범위가 있으면 서버는 `date` 를 무시한다(웹과 같다). */
export function requestsListPath(query: AppRequestsListQuery = {}): string {
  const parts: string[] = [];
  if (query.date && query.date !== "all") parts.push(`date=${encodeURIComponent(query.date)}`);
  if (query.startDate) parts.push(`startDate=${encodeURIComponent(query.startDate)}`);
  if (query.endDate) parts.push(`endDate=${encodeURIComponent(query.endDate)}`);
  return parts.length > 0 ? `${REQUESTS_LIST_PATH}?${parts.join("&")}` : REQUESTS_LIST_PATH;
}

const REQUEST_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 상세 주소. id 가 uuid 가 아니면 null(서버도 그런 id 는 `not_found` 로 답한다). */
export function requestDetailPath(kind: AppRequestDetailKind, id: string): string | null {
  return REQUEST_ID_RE.test(id) ? `${REQUESTS_LIST_PATH}/${kind}/${id.toLowerCase()}` : null;
}

/** 서버 · 앱이 같이 쓰는 id 검사(소문자로). */
export function parseRequestId(value: unknown): string | null {
  return typeof value === "string" && REQUEST_ID_RE.test(value) ? value.toLowerCase() : null;
}

export type AppRequestKind = "maintenance" | "lost" | "order";
/** 상태 글자의 색 — 웹 목록과 같은 네 가지. `done` 이면 끝난 줄. */
export type AppRequestTone = "open" | "prog" | "done" | "soon";
export type AppRequestTabGroup = "open" | "done" | "active" | "closed" | "deliv" | "past";

export type AppRequestRow = {
  id: string;
  kind: AppRequestKind;
  title: string;
  /** 「전체」 탭의 둘째 줄 조각(방 · 건물 · 등록자 …) — 빈 값 · 중복은 이미 뺐다. ` · ` 로 이어 그린다. */
  meta: string[];
  /** 자기 종류 탭의 둘째 줄 조각. 주문만 `meta` 와 다르다(배송 기간 대신 「오늘 도착」 같은 글자). */
  tabMeta: string[];
  /** 저장된 상태 값(거르기 · 다음 묶음의 처리용). 글자는 `statusLabel`. */
  status: string;
  statusLabel: string;
  tone: AppRequestTone;
  /** `tone === "done"` — 「전체」 · 수리 탭의 끝남 묶음. */
  done: boolean;
  /** 「진행 중」 필터에 드는 상태인가(아니면 「완료」). */
  active: boolean;
  /** 긴급 표시 글자(수리만). 없으면 null. */
  urgentLabel: string | null;
  /** 오른쪽 날짜 `M/D`(운영 날짜). */
  dateLabel: string;
  /** 기준 시각(ISO) — 수리 · 주문 = 등록, 분실물 = 발견. */
  time: string;
  /** 내가 등록했는가. */
  mine: boolean;
  /** 이 사람이 이 줄을 지울 수 있는가(서버 판정). */
  canDelete: boolean;
  /** 건물 거르기 키(`buildings[].key` 와 맞춘다). 모르면 null. */
  buildingKey: string | null;
  /** 자기 종류 탭의 묶음. 수리 = open · done, 분실물 = active · closed, 주문 = active · deliv · past. */
  tabGroup: AppRequestTabGroup;
  /** 세 종류를 합친 차례(최근 먼저) — 「전체」 · 수리 탭. */
  allOrder: number;
  /** 자기 종류 탭의 묶음 안 차례. */
  tabOrder: number;
};

export type AppRequestRows = {
  rows: AppRequestRow[];
  /** 서버 읽기 상한(1,000줄)에 닿아 더 있을 수 있다 — 그 종류가 정확히 1,000줄일 때도 참이다(더 있는지는 알 수 없다). */
  truncated: boolean;
};

export type AppRequestBuilding = { key: string; label: string };

export type AppRequestsLabels = {
  tabs: { all: string; maintenance: string; lost: string; orders: string };
  /** 묶음 이름 — 적힌 차례가 그리는 차례다. */
  groups: {
    all: { open: string; done: string };
    lost: { active: string; closed: string };
    orders: { active: string; deliv: string; past: string };
  };
};

/** 실시간 — 이 표가 바뀌면 목록 · 상세를 다시 읽는다(웹과 같은 구독). */
export type AppRequestsLive = { sources: { table: string; filter: string | null }[] };

export type AppRequestsListSuccess = {
  ok: true;
  serverNow: string;
  /** 서버가 쓴 운영 날짜(`YYYY-MM-DD`). */
  today: string;
  /** 서버가 실제로 건 기간. 범위가 있으면 `preset` 은 `all`. */
  filter: { preset: AppRequestDatePreset; startDate: string | null; endDate: string | null };
  can: { handleMaintenance: boolean; handleLostFound: boolean; processOrders: boolean; deleteAny: boolean };
  /** 건물 선택지(보는 사람 언어 이름 순). 방 목록을 못 읽었으면 빈 배열. */
  buildings: AppRequestBuilding[];
  labels: AppRequestsLabels;
  maintenance: AppHomeSection<AppRequestRows>;
  lost: AppHomeSection<AppRequestRows>;
  orders: AppHomeSection<AppRequestRows>;
  live: AppRequestsLive;
};
export type AppRequestsListResponse = AppRequestsListSuccess | AppApiError;

/** 상세 공통 — 없는 id · 다른 회사 · 지워진 것은 모두 `not_found`(어느 쪽인지 알려 주지 않는다). */
export type AppRequestDetailSuccess<T> = {
  ok: true;
  serverNow: string;
  detail: { status: "ok"; data: T } | { status: "not_found" };
};

export type AppRequestBasis = { status: string; updatedAt: string };
export type AppRequestDetailCan = { handle: boolean; delete: boolean };

export type AppMaintenanceDetail = {
  id: string;
  kind: "maintenance";
  title: string;
  status: string;
  statusLabel: string;
  tone: AppRequestTone;
  /** 끝난 신고(완료 · 무효) — 처리 폼을 닫는다. */
  terminal: boolean;
  priority: string;
  priorityLabel: string;
  urgent: boolean;
  categoryLabel: string;
  /** 청소 중에 만든 신고면 그 표시 글자. */
  fromCleaningLabel: string | null;
  /** 방 글자(건물 전체 신고면 「건물 전체」). 없으면 null. */
  roomLabel: string | null;
  /** 건물을 알 수 없으면 null. */
  buildingLabel: string | null;
  reporterName: string;
  createdAt: string;
  createdLabel: string;
  /** 연결된 예약의 손님 이름 — 상세에만. */
  guestName: string | null;
  description: string | null;
  photos: string[];
  /** 끝난 시각 · 처리한 사람(끝났고 시각이 있을 때). */
  completed: { at: string; label: string; byName: string | null } | null;
  /** 관리자가 강제로 끝냈을 때의 한 줄. */
  adminNote: string | null;
  /** 처리 메모 — 진행 중에도 온다(처리 폼이 미리 채우는 값). 상세 화면에는 끝난 건(`completed` · 상태가 끝남)에만 그린다. */
  resolutionMemo: string | null;
  resolutionPhotos: string[];
  mine: boolean;
  can: AppRequestDetailCan;
  basis: AppRequestBasis;
};

export type AppLostItemDetail = {
  id: string;
  kind: "lost";
  title: string;
  status: string;
  /** 머리에 보일 상태 글자. 기한 표시(`flagLabel`)가 이미 같은 뜻이면 null. */
  statusLabel: string | null;
  tone: AppRequestTone;
  terminal: boolean;
  /** 「기한 지남」 · 「곧 폐기」. */
  flagLabel: string | null;
  categoryLabel: string;
  fromCleaningLabel: string | null;
  roomLabel: string | null;
  /** 건물을 알 수 없으면 null. */
  buildingLabel: string | null;
  reporterName: string;
  foundAt: string;
  foundLabel: string;
  photos: string[];
  /** 보관 시계 — 끝난 건은 null. */
  clock: {
    dueDate: string;
    daysLeft: number;
    storedDays: number;
    isDueSoon: boolean;
    isExpired: boolean;
    isExtended: boolean;
    /** 「자동 폐기까지」. */
    headLabel: string;
    /** 「D-14 · 11월 30일」. */
    dueLabel: string;
    /** 「보관 3일째 · …」. */
    storedLabel: string;
    /** 막대 0~100. */
    percent: number;
  } | null;
  memo: string | null;
  /** 손님 이름 — 상세에만. */
  guestName: string | null;
  /** 보관을 늘린 까닭(늘렸을 때만). */
  holdReason: string | null;
  /** 처리 기록 — 끝난 건만. */
  handled: {
    byName: string;
    at: string | null;
    atLabel: string | null;
    /** 돌려준 방법 글자(돌려줬을 때만). */
    methodLabel: string | null;
    /** 송장번호 — 상세에만. */
    trackingNo: string | null;
    memo: string | null;
  } | null;
  handlingPhotos: string[];
  /** 진행 중일 때 처리 폼에 채울 메모(사람이 쓴 줄만). */
  editableMemo: string;
  /** 이 상태에서 갈 수 있는 상태(지금 상태 포함, 보이는 차례). 끝난 건은 빈 배열. */
  nextStatuses: { status: string; label: string }[];
  mine: boolean;
  can: AppRequestDetailCan;
  basis: AppRequestBasis;
};

export type AppOrderDetailItem = {
  id: string;
  name: string;
  quantity: string;
  memo: string;
  /** http(s) 절대 주소일 때만. */
  link: { url: string; host: string } | null;
  photos: string[];
};

export type AppOrderDetail = {
  id: string;
  kind: "order";
  title: string;
  /** 보이는 상태(`received` 는 `ordered` 로 접는다). 저장값은 `basis.status`. */
  status: "requested" | "approved" | "ordered" | "closed";
  statusLabel: string;
  tone: AppRequestTone;
  closed: boolean;
  urgentLabel: string | null;
  /** 진행 단계 — `current` 는 지금 단계의 자리(닫힌 주문은 -1). */
  progress: { steps: { status: string; label: string }[]; current: number };
  /** 배송 — 정해지지 않았으면 `start` · `end` · `daysLeft` · `relativeLabel` 이 null 이고 `label` 이 「미정」 글자다. */
  delivery: {
    start: string | null;
    end: string | null;
    label: string;
    /** 오늘 기준 남은 날(시작일). 미정이면 null. */
    daysLeft: number | null;
    /** 「오늘」 · 「내일」 · 「3일 뒤」 · 「2일 지남」. 미정 · 닫힌 주문은 null. */
    relativeLabel: string | null;
  };
  /** 「방 · 건물」 또는 건물만. */
  placeLabel: string;
  reporterName: string;
  createdAt: string;
  createdLabel: string;
  reason: string | null;
  /** 반려 사유(관리 메모). */
  adminMemo: string | null;
  itemCountLabel: string;
  items: AppOrderDetailItem[];
  mine: boolean;
  can: AppRequestDetailCan;
  basis: AppRequestBasis;
};

export type AppMaintenanceDetailResponse = AppRequestDetailSuccess<AppMaintenanceDetail> | AppApiError;
export type AppLostItemDetailResponse = AppRequestDetailSuccess<AppLostItemDetail> | AppApiError;
export type AppOrderDetailResponse = AppRequestDetailSuccess<AppOrderDetail> | AppApiError;
