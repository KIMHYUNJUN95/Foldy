// 직원 앱(React Native) ↔ 앱 안 웹 화면의 약속 — 앱 표시(UA) · 웹이 앱에 보내는 신호. 서버 모듈 없음(이 폴더의 규칙은 `errors.ts` 머리).
//
// 앱이 하단 탭 · 메뉴를 네이티브로 그린다. 웹 화면은 이 표시가 있으면 자기 탭 바 · 왼쪽 레일 · 메뉴 서랍을 그리지 않고
// 햄버거를 누르면 신호만 보낸다. 신호에는 토큰 · 고객 정보 · 회사 데이터를 싣지 않는다.

/** 앱 안 웹 화면의 사용자 에이전트 꼬리표. 예: `… FoldyStaff/0.1.0`. 지금 Capacitor 앱의 `StayOpsApp` 과 다른 앱이다. */
export const STAFF_APP_UA_TAG = "FoldyStaff";

const STAFF_APP_UA_RE = /(?:^|\s)FoldyStaff\/\d{1,4}\.\d{1,4}\.\d{1,4}(?:\s|$)/;

/** 화면 모양을 고르는 데만 쓴다 — UA 는 누구나 꾸밀 수 있으므로 권한 · 로그인 판정에 쓰지 않는다. */
export function isStaffAppUserAgent(userAgent: string | null | undefined): boolean {
  return typeof userAgent === "string" && STAFF_APP_UA_RE.test(userAgent);
}

/** 보안 문자만 있는 웹 화면. 로그인 API 가 `captcha_required` 를 줬을 때 앱이 띄운다. `?lang=ko|ja|en`. */
export const STAFF_APP_CAPTCHA_PATH = "/auth/app-captcha";

/**
 * 네이티브 홈 뒤에 숨겨 두는 가벼운 웹 화면(그리는 것 없음). 배지 · 이름/카드 안내 · 직원 통화 · 웹 로그인 끝맺음을 맡는다.
 * 시트 · 통화가 열리면 `modal` 신호로 앱이 앞에 올린다.
 */
export const STAFF_APP_COMPANION_PATH = "/mobile/app-companion";

/**
 * 앱 → 동반 화면: 네이티브 유라를 눌렀다 — 동반 화면이 웹과 같은 유라 창을 연다(`window` 사건).
 * `detail` = `{ moved, left }`(유라가 처음 자리를 떠났나 · 이미 왼쪽 아래인가 — 창의 「처음 자리로」 · 「왼쪽 아래로」 줄을 고르는 데만).
 */
export const STAFF_APP_YURA_OPEN_EVENT = "foldy:yura-open";
/** 앱 → 동반 화면: 「오늘은 숨기기」를 되돌린다(앱의 알림 「되돌리기」). */
export const STAFF_APP_YURA_SHOW_EVENT = "foldy:yura-show";

export type StaffWebMessage =
  /** 웹 머리줄의 햄버거를 눌렀다 — 앱이 네이티브 메뉴를 연다. */
  | { v: 1; type: "open-menu" }
  /**
   * 지금 화면이 하단 탭을 보여 주는 화면인가(상세 · 입력 화면은 false). 화면이 바뀔 때마다 보낸다.
   * `scrolled` — 탭을 보여 주는 화면에서 탭 바를 **잠깐** 아래로 치울 때 true(아래로 스크롤해 웹 위 줄이 숨음 · 선택 막대가 탭 자리를 씀).
   * 이 값이 바뀔 때도 신호 전체를 다시 보낸다(스크롤마다는 아니다). 없으면(옛 웹 · 셸 없는 화면) false 로 본다. `tabBar: false` 면 뜻이 없다.
   */
  | { v: 1; type: "chrome"; tabBar: boolean; scrolled?: boolean }
  /**
   * 웹 시트 · 전체 화면 창이 열려 있는가. 열린 동안 앱은 탭 바 · 레일을 같이 어둡게 하고 누르지 못하게 한다(쓰던 입력 지키기).
   * `call` — 열린 것이 받은 직원 통화다. 앱은 뒤로 단추로 이 화면을 떠나지 않는다. 없으면(옛 웹) false 로 보고, 모르는 앱은 무시한다.
   */
  | { v: 1; type: "modal"; open: boolean; call?: boolean; dark?: boolean }
  /**
   * 알림 · 메뉴 배지 숫자(건수만). 바뀔 때마다 전체를 다시 보낸다 — 앱은 합치지 말고 통째로 바꾼다(없는 키 = 0).
   * `items` 키는 `/me` 메뉴 id 와 같다.
   */
  | { v: 1; type: "badges"; notifications: number; items: Record<string, number> }
  /**
   * 네이티브 화면 위에 유라를 그려도 되는가 — 동반 화면만 보낸다(23a §7-29). 판정은 서버 한 장(`/api/yura/snapshot`) 그대로:
   * `visible` = 손님 메시지 보기 단계 AND 회사 AI 켜짐, `hidden` = 이 기기에서 「오늘은 숨기기」, `alert` = 답을 기다리는 손님이 있다(표정만).
   * 건수 · 손님 · 대화 정보는 싣지 않는다. 신호가 없으면(옛 웹) 앱은 유라를 그리지 않고, 모르는 앱은 무시한다.
   */
  | { v: 1; type: "yura"; visible: boolean; hidden: boolean; alert?: boolean }
  /** 유라 창의 「처음 자리로」(`corner`) · 「왼쪽 아래로」(`left`)를 눌렀다 — 자리는 앱이 갖고 있다. */
  | { v: 1; type: "yura-spot"; spot: "corner" | "left" }
  /** 보안 문자를 통과했다. `STAFF_APP_CAPTCHA_PATH` 화면에서 온 것만 받는다. */
  | { v: 1; type: "captcha"; token: string }
  /** 보안 문자를 불러오지 못했거나 시간이 지났다. */
  | { v: 1; type: "captcha-error" };

const MAX_MESSAGE = 8192;
const MAX_CAPTCHA_TOKEN = 4096;
const MAX_BADGE_ITEMS = 60;
const BADGE_ID_RE = /^[A-Za-z0-9_-]{1,60}$/;

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/** 하나라도 모양이 틀리면 null — 일부만 받으면 배지가 조용히 틀린다. */
function parseBadgeItems(value: unknown): Record<string, number> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const entries = Object.entries(value);
  if (entries.length > MAX_BADGE_ITEMS) return null;
  if (!entries.every(([id, count]) => BADGE_ID_RE.test(id) && id !== "__proto__" && isCount(count))) return null;
  return Object.fromEntries(entries) as Record<string, number>;
}

/** 정해진 모양만 받는다. 모르는 종류 · 깨진 글 · 너무 긴 글은 null(앱은 무시한다). */
export function parseStaffWebMessage(raw: unknown): StaffWebMessage | null {
  if (typeof raw !== "string" || raw.length > MAX_MESSAGE) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) return null;
  const message = data as Record<string, unknown>;
  if (message.v !== 1) return null;
  switch (message.type) {
    case "open-menu":
      return { v: 1, type: "open-menu" };
    case "captcha-error":
      return { v: 1, type: "captcha-error" };
    case "chrome":
      if (typeof message.tabBar !== "boolean") return null;
      if (message.scrolled === undefined) return { v: 1, type: "chrome", tabBar: message.tabBar };
      return typeof message.scrolled === "boolean" ? { v: 1, type: "chrome", tabBar: message.tabBar, scrolled: message.scrolled } : null;
    case "modal":
      if (typeof message.open !== "boolean") return null;
      if (message.call !== undefined && typeof message.call !== "boolean") return null;
      return {
        v: 1,
        type: "modal",
        open: message.open,
        ...(message.call === undefined ? null : { call: message.call }),
        // 어두운 전체 화면 창 — 열려 있고 true 일 때만 싣는다. 없거나(옛 웹) 다른 값이면 밝은 창으로 본다.
        ...(message.open && message.dark === true ? { dark: true as const } : null),
      };
    case "badges": {
      const items = parseBadgeItems(message.items);
      if (!items || !isCount(message.notifications)) return null;
      return { v: 1, type: "badges", notifications: message.notifications, items };
    }
    case "yura": {
      const { visible, hidden, alert } = message;
      if (typeof visible !== "boolean" || typeof hidden !== "boolean") return null;
      if (alert === undefined) return { v: 1, type: "yura", visible, hidden };
      return typeof alert === "boolean" ? { v: 1, type: "yura", visible, hidden, alert } : null;
    }
    case "yura-spot":
      return message.spot === "corner" || message.spot === "left" ? { v: 1, type: "yura-spot", spot: message.spot } : null;
    case "captcha": {
      const { token } = message;
      if (typeof token !== "string" || !token || token.length > MAX_CAPTCHA_TOKEN) return null;
      return { v: 1, type: "captcha", token };
    }
    default:
      return null;
  }
}
