// 앱 홈 — `GET /api/app/v1/home` · `GET /api/app/v1/home/building-map` 응답. 서버 모듈 없음(이 폴더의 규칙은 `errors.ts` 머리).
// 건물 · 방 이름과 시각 글자는 서버가 보는 사람 언어로 완성해 준다(`/home` 에서 건물 이름 표를 못 읽으면 구역은 그대로 오고 이름만
// 저장된 글자로 대신한다). 상태 이름 같은 문구는 키만 준다(앱 사전).
import type { AppApiError } from "./errors";

export const HOME_PATH = "/api/app/v1/home";
export const HOME_BUILDING_MAP_PATH = "/api/app/v1/home/building-map";

/**
 * 구역 하나. `error` 는 그 구역만 못 읽은 것 — 나머지 구역은 그대로 온다. **`error` 를 `empty` 처럼 그리지 않는다**
 * (특히 `clock`: 못 읽은 것을 「출근 전」으로 보이면 안 된다). 앱이 모르는 `status` 도 `error` 로 본다.
 */
export type AppHomeSection<T> = { status: "ok"; data: T } | { status: "empty" } | { status: "error" };

/** 청소 종류 — `key` 는 앱 사전의 키(모르는 키면 「청소」), `text` 는 회사가 적은 글자 그대로. 없으면 null. */
export type AppHomeCleaningTask = { key: string } | { text: string } | null;

/** 열린 근무. `empty` = 출근 전. */
export type AppHomeClock = {
  state: "working" | "on_break";
  /** 경과 시간의 시작(ISO). 드물게 없을 수 있다. */
  clockInAt: string | null;
  /** 출근 시각 글자(`09:01`). */
  clockInTimeLabel: string;
  /** 출근한 곳 — 보는 사람 언어. 모르면 `—`. */
  siteName: string;
};

export type AppHomeImportantNotice = { id: string; title: string; href: string };

/** 앱을 켤 때 뜨는 공지 — 읽은 것 · 끝난 것 · 「7일 보지 않기」(서버 기록)는 이미 빠져 있다. */
export type AppHomePopupNotice = {
  id: string;
  title: string;
  content: string;
  /** 사진 주소 — 웹이 쓰는 주소 그대로. `/api/…` 로 시작하는 것은 웹 로그인 쿠키가 있어야 열린다(Bearer 로는 401). */
  imageUrls: string[];
  isImportant: boolean;
  publishedAt: string | null;
  href: string;
};

export type AppHomeReservation = {
  id: string;
  /** 손님 이름. 빈 글자면 앱이 「이름 없음」 문구를 그린다. */
  guestName: string;
  /** 방 이름. 방이 하나뿐인 건물은 빈 글자. */
  place: string;
  source: string;
};
export type AppHomeReservationGroup = { key: string; label: string; items: AppHomeReservation[] };
export type AppHomeReservationList = { count: number; groups: AppHomeReservationGroup[] };

export type AppHomeCleaning = { id: string; place: string; task: AppHomeCleaningTask; startedAt: string };

export type AppHomeActivityType = "cleaning_completed" | "lost_item_reported" | "maintenance_reported" | "order_requested" | "linen_returned";
export type AppHomeActivity = {
  id: string;
  /** 앱이 모르는 값이면 그 줄을 그리지 않는다(나머지 줄은 그린다). */
  type: AppHomeActivityType;
  /** `cleaning_completed` 에만 값이 있을 수 있다. */
  task: AppHomeCleaningTask;
  /** 장소. 빈 글자면 장소 글자만 그리지 않는다(기록 줄은 남긴다). */
  place: string;
  at: string;
  timeLabel: string;
};

export type AppHomePlatformNotice = {
  id: string;
  title: string;
  body: string;
  /** 앱이 모르는 값이면 `info` 로 그린다 — 안내를 숨기지 않는다. */
  severity: "info" | "warning" | "critical";
  /** 고친 때 — 닫기 기록은 `id` + `updatedAt` 으로 남긴다(고친 안내는 다시 보인다). 닫기는 기기에만 저장한다. */
  updatedAt: string;
};

/** 승인을 기다리는 Foldy 지원 접근 요청 — 어드민 단계에게만. 띠 한 줄에 첫 요청을 그리고 나머지는 수로. */
export type AppHomeSupportRequest = {
  count: number;
  /** 비어 있으면 앱이 「Foldy 운영팀」 문구를 그린다. */
  operatorName: string | null;
  reason: string;
  durationHours: number;
  href: string;
};

/** 실시간 구독 값 — 신호를 받으면 `GET /home` 을 다시 읽는다. 앱이 회사 id 로 토픽 이름을 짓지 않는다. */
export type AppHomeLive = {
  /** private broadcast. `kinds` 에 있는 종류(또는 종류가 없는 신호)에만 다시 읽는다. */
  broadcast: { topic: string; event: string; kinds: string[] };
  /** `postgres_changes`(schema `public`, 모든 종류). RLS 가 볼 수 있는 행의 신호만 온다. */
  tables: { table: string; filter: string }[];
};

export type AppHomeSuccess = {
  ok: true;
  /** 서버의 지금(ISO) — 경과 시간을 기기 시계가 아니라 이 값에 맞춘다. */
  serverNow: string;
  /** 운영 날짜(YYYY-MM-DD). */
  today: string;
  /** 큰 제목 — 보는 사람 언어의 오늘 날짜. */
  dateTitle: string;
  clock: AppHomeSection<AppHomeClock>;
  notice: {
    important: AppHomeSection<AppHomeImportantNotice>;
    popups: AppHomeSection<AppHomePopupNotice[]>;
  };
  /** `empty` = 체크인 0 · 체크아웃 0. 방 목록을 못 읽으면 `error`(손님이 다른 방에 붙어 보일 수 있다). */
  checkInOut: AppHomeSection<{ checkIns: AppHomeReservationList; checkOuts: AppHomeReservationList }>;
  /** 내가 하고 있는 청소. */
  cleaning: AppHomeSection<AppHomeCleaning>;
  /** 오늘 기록 최근 10건, 최신이 먼저. */
  activity: AppHomeSection<AppHomeActivity[]>;
  bands: {
    platformNotices: AppHomeSection<AppHomePlatformNotice[]>;
    supportRequests: AppHomeSection<AppHomeSupportRequest>;
  };
  live: AppHomeLive;
};
export type AppHomeResponse = AppHomeSuccess | AppApiError;

// ── 건물 지도 ────────────────────────────────────────────────────────────────────────────────────

export type AppHomeRoomState = "stay" | "in" | "clean" | "vacant";

export type AppHomeMapBuilding = {
  /** 건물을 가리키는 값(기준 이름) — 그리지 않는다. 소식의 `property` 와 맞추고 캘린더 주소에 넣는다. */
  property: string;
  label: string;
  /** 지도 이름표 — 회사가 정한 짧은 이름, 없으면 `label`. */
  shortLabel: string;
  house: boolean;
  floors: number | null;
  /** 보통보다 넓은 건물 모양. */
  wide: boolean;
  rooms: { label: string; state: AppHomeRoomState }[];
  checkIns: number;
  checkOuts: number;
  empty: number;
  cleanDone: number;
  cleanTotal: number;
  inRooms: string[];
  outRooms: string[];
  cleanLeft: string[];
};

export type AppHomeMapFeedItem = {
  id: string;
  kind: "cleanDone" | "cleanStart" | "booking";
  property: string;
  /** 「건물 방」 — 보는 사람 언어로 완성. */
  place: string;
  at: string;
  /** 시각 글자(`09:05`) — `/home` 의 오늘 기록처럼 서버가 완성한다. 회사의 시간대다. */
  timeLabel: string;
  /** 청소한 사람. 새 예약은 빈 글자. */
  who: string;
  checkIn?: string;
  checkOut?: string;
  source?: string;
};

export type AppHomeBuildingMapSuccess = {
  ok: true;
  serverNow: string;
  today: string;
  /** 건물이 없는 회사는 빈 목록 — 지도 구역을 그리지 않는다. 못 읽은 것은 빈 목록이 아니라 500 `failed`. */
  buildings: AppHomeMapBuilding[];
  /** 최근 소식 8건, 최신이 먼저. */
  feed: AppHomeMapFeedItem[];
};
export type AppHomeBuildingMapResponse = AppHomeBuildingMapSuccess | AppApiError;
