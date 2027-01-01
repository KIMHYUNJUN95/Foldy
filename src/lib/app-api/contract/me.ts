// `GET /api/app/v1/me` 응답. 이름표(메뉴 글자)는 앱 사전이 갖고, 서버는 id 와 주소만 준다. 서버 모듈 없음.
import type { AppBuildingNames } from "./building-names";
import type { AppApiError } from "./errors";

/** 앱이 네이티브로 그릴 줄 아는 화면(서버가 켜고 끄는 것). */
export const APP_NATIVE_SCREENS = ["home", "attendance", "my-rooms", "cleaning", "requests", "request-new", "order-new"] as const;
export type AppNativeScreen = (typeof APP_NATIVE_SCREENS)[number];

export type AppMenuItem = {
  /** 메뉴 id — 앱 사전 · 아이콘의 키. */
  id: string;
  /** 눌렀을 때 열 웹 주소(`/mobile/...`). 네이티브로 옮긴 화면은 앱이 이 주소를 보고 바꿔 연다. */
  href: string;
  /** 아이콘 키가 id 와 다를 때만. */
  glyph?: string;
  /** 합친 메뉴(탭 둘 이상)일 때 이 사람에게 보이는 탭. */
  tabs?: { id: string; href: string }[];
};

export type AppMeSuccess = {
  ok: true;
  user: {
    id: string;
    name: string;
    email: string;
    language: "ko" | "ja" | "en";
    /** 이 회사에서의 단계. */
    tier: "admin" | "manager" | "staff" | null;
    platformOperator: boolean;
  };
  organization: { id: string; name: string };
  /** 바꿀 수 있는 회사(2곳 이상일 때만 채워짐). */
  switchableOrganizations: { id: string; name: string; tier: "admin" | "manager" | "staff" | null }[];
  /** 서버가 계산한 권한 키 — 앱은 스스로 계산하지 않는다. */
  capabilities: string[];
  /** 이 회사에서 켜진 기능. */
  enabledFeatures: string[];
  /** 하단 탭(최대 4개) — 이 사람이 볼 수 있는 것만. */
  bottomTabs: AppMenuItem[];
  /**
   * 가운데 단추 「빠른 실행」 — 이 사람이 볼 수 있는 것만, 웹 시트와 같은 순서. id 는 앱 사전 · 아이콘의 키
   * (`cleaning` · `maintenance` · `lostItem` · `order`). 모르는 id 는 앱이 그리지 않는다. 옛 서버에는 없다.
   */
  quickActions?: { id: string; href: string }[];
  menu: {
    /** 메뉴 서랍 본문. */
    main: AppMenuItem[];
    /** 운영 관리자 묶음(없으면 빈 목록). */
    ops: AppMenuItem[];
    /** 서랍 맨 아래 고정 줄(로그 등). */
    pinned: AppMenuItem[];
    /** 하단 탭 편집 후보. */
    tabCandidates: AppMenuItem[];
  };
  /**
   * 이 회사 건물 이름 표(보는 사람 언어) — `localizeAppBuildingName(raw, buildingNames)` 로 그릴 때만 바꾼다.
   * 없을 수 있다(옛 서버 · 카탈로그를 못 읽음) — 그때는 받은 이름 그대로 그린다. 회사를 바꾸면 `/me` 를 다시 읽어 새 표를 쓴다.
   */
  buildingNames?: AppBuildingNames;
  /**
   * 웹 대신 네이티브로 열 화면 — 서버가 켠 것만. 비었거나 없으면(옛 서버) 웹 화면을 연다. 앱이 모르는 값은 무시한다.
   */
  nativeScreens?: string[];
  /** 이보다 낮은 앱은 업데이트를 안내한다. */
  minimumClientVersion: { ios: string; android: string };
};

export type AppMeResponse = AppMeSuccess | AppApiError;
