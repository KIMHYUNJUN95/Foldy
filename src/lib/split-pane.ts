/**
 * 목록 · 상세 2분할(태블릿 가로) — 공용 상수 · 판정. **순수하다.**
 *
 * 도메인 계약: docs/product/16-mobile-navigation.md 「목록 → 상세 2분할」
 *
 * 태블릿 가로(`tablet:` — ≥ 1000px · 높이 ≥ 600px)에서 목록을 누르면 오른쪽 칸에 **그 상세 화면을 그대로** 띄운다(같은
 * 출처 프레임 — `name="stayops-pane"`). 프레임 안의 화면은 「칸 모드」(`html[data-pane]`)로 메뉴 · 머리 없이 본문만 그린다.
 * 상세 화면 코드는 하나도 바꾸지 않는다 — 폰 · 폴드에서는 지금처럼 상세 화면으로 넘어간다.
 */

export const SPLIT_PANE_NAME = "stayops-pane";
export const SPLIT_PANE_MESSAGE = "stayops-pane";
/** 칸 안의 읽기 전용 서버 액션이 도는 동안 올라가는 수 — 부트 스크립트가 이 값이 0 보다 크면 「바뀜」을 보내지 않는다. */
export const PANE_QUIET_KEY = "__stayopsPaneQuiet";
export const TABLET_QUERY = "(min-width: 1000px) and (min-height: 600px)";

export type SplitPaneMessage =
  | { type: typeof SPLIT_PANE_MESSAGE; kind: "nav"; path: string }
  | { type: typeof SPLIT_PANE_MESSAGE; kind: "mutated" };

export function isSplitPaneMessage(data: unknown): data is SplitPaneMessage {
  return Boolean(data && typeof data === "object" && (data as { type?: unknown }).type === SPLIT_PANE_MESSAGE);
}

/**
 * 읽기만 하는 서버 액션(다시 읽기 · 대화 읽기)을 감싼다 — 칸 안에서도 왼쪽 목록에 「바뀜」을 보내지 않게(읽을 때마다 목록이 또 읽히던 것).
 * 액션의 요청(fetch)은 부른 뒤 결과가 오기 전에 나가므로 이 사이 수가 올라가 있다. 칸 밖 · 서버에선 그냥 부른다.
 */
export function withPaneQuiet<T>(run: () => Promise<T>): Promise<T> {
  if (typeof window === "undefined") return run();
  const bag = window as unknown as Record<string, number | undefined>;
  bag[PANE_QUIET_KEY] = (bag[PANE_QUIET_KEY] ?? 0) + 1;
  const done = () => {
    bag[PANE_QUIET_KEY] = Math.max(0, (bag[PANE_QUIET_KEY] ?? 1) - 1);
  };
  let pending: Promise<T>;
  try {
    pending = run();
  } catch (error) {
    done();
    throw error;
  }
  return pending.finally(done);
}

/**
 * 칸(iframe) 안에서 쓰기가 성공한 뒤 왼쪽 목록에 「바뀜」을 직접 한 번 알린다. 부트 스크립트의 자동 신호는 조용한 읽기와 겹치면
 * (`withPaneQuiet` 수가 올라가 있는 동안 나간 쓰기) 빠질 수 있어서, 쓰기 경로는 이것으로 확실히 보낸다. 칸 밖이면 아무것도 안 한다.
 */
export function notifyPaneMutated(): void {
  if (typeof window === "undefined") return;
  if (window.parent === window || window.name !== SPLIT_PANE_NAME) return;
  window.parent.postMessage({ type: SPLIT_PANE_MESSAGE, kind: "mutated" } satisfies SplitPaneMessage, window.location.origin);
}

/** 「바뀜」 신호 묶기 — 짧은 간격에 여러 번(부트 스크립트 자동 신호 + 쓰기 경로 직접 신호) 와도 마지막 뒤 한 번만 다시 읽는다. */
export const PANE_MUTATION_MERGE_MS = 250;
export function createPaneMutationBatcher(
  run: () => void,
  delayMs = PANE_MUTATION_MERGE_MS,
  timers: { set: (fn: () => void, ms: number) => unknown; clear: (handle: unknown) => void } = {
    set: (fn, ms) => setTimeout(fn, ms),
    clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  },
) {
  let handle: unknown = null;
  return {
    push() {
      if (handle !== null) timers.clear(handle);
      handle = timers.set(() => {
        handle = null;
        run();
      }, delayMs);
    },
    cancel() {
      if (handle !== null) timers.clear(handle);
      handle = null;
    },
  };
}

/** 이 문서가 태블릿 오른쪽 칸(iframe) 안인가 — 부트 스크립트가 그리기 전에 단 `html[data-pane]` 를 본다. */
export function isPaneDocument(root: { hasAttribute(name: string): boolean } | null | undefined): boolean {
  return Boolean(root?.hasAttribute("data-pane"));
}

/**
 * 칸 안의 하위 화면 링크를 history 바꿔 넣기(replace)로 열지 — 칸 안의 「‹ 뒤로」 링크가 replace 라서, 들어갈 때 push 하면
 * 같은 화면이 두 번 쌓인다. 폰 · 폴드(칸 밖)는 push 그대로(밀어서 뒤로가 돌아올 곳). 새 탭 · 다른 단추 · 이미 막힌 클릭은 건드리지 않는다.
 * 그릴 때가 아니라 누를 때 판정한다(서버 · 클라이언트 그림이 같게).
 */
export function paneLinkReplaces(input: { inPane: boolean; button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; defaultPrevented: boolean }): boolean {
  if (!input.inPane || input.defaultPrevented || input.button !== 0) return false;
  return !(input.metaKey || input.ctrlKey || input.shiftKey || input.altKey);
}

/** 상세 주소인가(`pathname` 만 본다). */
export function matchesDetail(pattern: RegExp, path: string): boolean {
  return pattern.test(path.split(/[?#]/)[0] ?? "");
}

/**
 * 칸 모드 판정 + 서버 액션 감지 — 루트 레이아웃 `<head>` 에 **그리기 전에** 도는 스크립트(깜빡임 없이 메뉴를 숨긴다).
 * 프레임 이름은 프레임 안에서 주소가 바뀌어도 남는다. 칸 안에서 서버 액션(POST + `next-action` 머리)이 끝나면 부모에
 * 「바뀜」을 알려 왼쪽 목록을 새로 읽게 한다.
 */
// 앞부분: 앱(Capacitor) 안이면 그리기 전에 `html[data-native-app]` 을 단다(2026-10-08, 네이티브 품질 N11). Capacitor 는 브리지를
// 문서 시작 시점에 주입하므로 여기서 이미 보인다. 앱은 OS 시작 화면이 있으니 웹 시작 화면(`[data-splash]`)을 겹쳐 띄우지 않는다
// (globals.css) — 겹치면 큰 원 아이콘 → 작은 네모 아이콘(튀어나오는 애니메이션)으로 로고가 순간 이동 · 흐려 보였다.
export const SPLIT_PANE_BOOT_SCRIPT = `(function(){try{var C=window.Capacitor;if(C&&C.isNativePlatform&&C.isNativePlatform())document.documentElement.setAttribute("data-native-app","1")}catch(e){}})();(function(){try{if(window.top===window.self||window.name!=="${SPLIT_PANE_NAME}")return;document.documentElement.setAttribute("data-pane","1");var f=window.fetch;window.fetch=function(i,o){var p=f.apply(this,arguments);try{var h=o&&o.headers;var a=h&&(typeof h.get==="function"?(h.get("next-action")||h.get("Next-Action")):(h["next-action"]||h["Next-Action"]));if(a&&!(window.${PANE_QUIET_KEY}>0)){p.then(function(){window.parent.postMessage({type:"${SPLIT_PANE_MESSAGE}",kind:"mutated"},window.location.origin)},function(){})}}catch(e){}return p}}catch(e){}})();`;

/**
 * 목록마다 오른쪽 칸에 열 상세 주소. 새로 만들기 · 하위 목록(처리 끝난 분실물 등)은 빼고, 상세의 수정 화면은 칸 안에 둔다.
 */
const FEATURE_DETAIL_PATTERNS = {
  announcements: /^\/mobile\/announcements\/[^/]+$/,
  board: /^\/mobile\/board\/(?!compose$)[^/]+(\/edit)?$/,
  bugs: /^\/mobile\/bugs\/(?!new$)[^/]+$/,
  complaints: /^\/mobile\/complaints\/(reviews\/)?(?!new$|reviews$)[^/]+$/,
  linen: /^\/mobile\/linen-return\/record\/[^/]+(\/edit)?$/,
  /** 손님 메시지(2026-11-13, 문서 47 §5-4) — 대화 한 건. 과거 답장 후보(`candidates`, 문서 49 §9-6)는 상세가 아니다. */
  messages: /^\/mobile\/messages\/(?!candidates$)[^/]+$/,
  /** 넘긴 일(2026-12-14, 문서 51a §4-3) — 한 건. */
  handoffs: /^\/mobile\/handoffs\/[^/]+$/,
  requests: /^\/mobile\/requests\/(maintenance|lost-found|orders)\/(?!new$|disposed$|returned$)[^/]+$/,
  suggestions: /^\/mobile\/suggestions\/(?!new$|referenced$)[^/]+(\/edit)?$/,
  tasks: /^\/mobile\/tasks\/(?!new$|projects$)[^/]+(\/edit)?$/,
  /** 사용자 관리(2026-10-20) — 멤버 상세 · 단계별 권한 보기(J5 ④ `/permissions`, 오른쪽 칸 안에서 바뀐다). 초대코드 · 서류 탭은 상세가 아니다. */
  users: /^\/mobile\/users\/(?!(?:invites|documents)(?:\/|$))[^/]+(\/permissions)?$/,
  /** 사용자 관리 › 서류(재류카드 R4, 2026-10-26) — 한 사람 서류 · 대신 올리기. */
  staffDocs: /^\/mobile\/users\/documents\/[^/]+$/,
  /** 연결(PMS 0-C-3, 2026-12-03) — Slack · Beds24 · 웹훅 목록 · 알림 채널 하나. Slack 리포트 채널 · 예비 웹훅, 「받을 알림」 · 「발송 기록」은 칸 안에서 바뀐다(밖으로 빠지면 칸이 닫힌다). 문서 56 · 56b. */
  integrations: /^\/mobile\/settings\/integrations\/(slack(\/(backup|reports\/[^/]+))?|beds24|webhooks|support-access|channels\/[^/]+(\/(events|log))?)$/,
} as const satisfies Record<string, RegExp>;

export const SPLIT_DETAIL_PATTERNS = {
  ...FEATURE_DETAIL_PATTERNS,
  /**
   * 알림 목록(2026-10-05) — 알림은 여러 기능의 상세로 간다. 위 상세 주소 **어느 것이든** 칸에 연다(메일 앱처럼). 그 밖의
   * 주소(근태 · 캘린더 등 상세가 아닌 화면)는 그대로 넘어간다.
   */
  notifications: new RegExp(
    Object.values(FEATURE_DETAIL_PATTERNS)
      .map((pattern) => `(?:${pattern.source})`)
      .join("|"),
  ),
} as const;

export type SplitDetailKey = keyof typeof SPLIT_DETAIL_PATTERNS;
