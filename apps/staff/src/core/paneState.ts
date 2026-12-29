// 화면(웹 화면 · 네이티브 화면)마다 들고 있는 값의 규칙. 순수 함수.
import type { HandoffStage } from './handoff.ts';
import type { Navigation } from './urls.ts';

export type PaneFlags = Readonly<Record<string, boolean>>;

/**
 * 다른 화면을 볼 때 — 살아 있는 화면이 알린 「탭 바를 잠깐 치워 달라」는 그대로 둔다.
 * 웹은 값이 바뀔 때만 알리므로, 여기서 지우면 돌아왔을 때 탭 바가 웹 선택 막대를 덮은 채 풀리지 않는다. 닫힌 화면의 값만 지운다.
 */
export function awayAfterShow(away: PaneFlags, stays: (id: string) => boolean): PaneFlags {
  const kept = Object.entries(away).filter(([id]) => stays(id));
  return kept.length === Object.keys(away).length ? away : Object.fromEntries(kept);
}

const NO_FLAGS: PaneFlags = {};

/** 첫 문서가 그려진 웹 화면 표시 — 웹 화면이 떨어져 있는 동안(`attached` = false) 비운다. 남기면 다시 붙을 때 자리 표시 없이 흰 화면이 보인다. */
export function shownWhile(attached: boolean, shown: PaneFlags): PaneFlags {
  return attached || Object.keys(shown).length === 0 ? shown : NO_FLAGS;
}

/**
 * 하단 탭 · 레일을 눌렀을 때. `root` = 그 탭의 첫 화면으로(이미 첫 화면이면 맨 위로) — 지금 보고 있는 탭만.
 * 메뉴로 연 화면 때문에 불만 켜진 탭은 옮기기만 한다 — 안 보이는 탭을 첫 화면으로 돌리면 거기서 쓰던 글이 말없이 사라진다.
 */
export function tabPress(tab: string, active: string): 'root' | 'show' {
  return tab === active ? 'root' : 'show';
}

/** 주소로 연 네이티브 화면. `id` 가 null 이면 목록. `search` = 주소의 `?` 뒤(QR 토큰은 없다). */
export type NativeTarget = { screen: string; id: string | null; search: string; seq: number };

/** 주소로 열 때마다 새 신호(`seq`)를 만든다 — 목록 주소도 신호가 있어야 앞서 연 대화를 닫는다. 탭으로 돌아올 때는 만들지 않는다. */
export function nextTarget(current: NativeTarget | null, screen: string, id: string | null, search = ''): NativeTarget {
  return { screen, id, search, seq: (current?.seq ?? 0) + 1 };
}

/** 첫 문서가 뜨기 전에 앱이 막은 이동 — 보여 줄 문서가 없으니 실패 화면으로 끝낸다. 로그인 주소는 세션이 따로 처리한다. */
export function blockedFirst(kind: Navigation['kind'], landed: boolean): boolean {
  return !landed && kind !== 'app' && kind !== 'internal' && kind !== 'login';
}

/**
 * 웹 화면이 네이티브 화면의 주소(목록 같은 첫 화면 `root` · 그 안의 하나 `detail`)로 갔을 때.
 * `take` — 네이티브 화면을 띄운다. 보고 있는 화면이 간 것만 — 숨은 화면이 뒤늦게 가도 지금 화면을 빼앗지 않는다.
 * `revert` — 웹 화면은 어느 쪽이든 오던 자리로 돌려 둔다(그 탭에 돌아왔을 때 같은 화면의 웹 판이 보이지 않게).
 *   첫 화면은 웹 탭 줄이 기록을 바꿔치기해서 뒤로 가기로 못 돌린다 — 보던 주소를 다시 연다.
 */
export function nativePathStep(state: {
  target: 'detail' | 'root';
  visible: boolean;
  /** 같은 주소에서 이미 되돌리는 중 — 신호는 한 번 옮길 때 여러 번 온다. */
  reverting: boolean;
  canGoBack: boolean;
  /** 되돌아갈 이전 주소가 있다. */
  hasBefore: boolean;
}): { take: boolean; revert: 'back' | 'open' | null } {
  if (state.reverting) return { take: false, revert: null };
  const back = state.target === 'detail' && state.canGoBack;
  return { take: state.visible, revert: back ? 'back' : state.hasBefore ? 'open' : null };
}

/** 자판에 맞춘 값 — 앱 메뉴 · 시트가 열린 동안(`ignored`) 올라온 자판은 뒤의 웹 화면과 상관없다. 내려가는 것은 늘 받는다. */
export function keyboardAfter<T>(now: T, event: { up: boolean; value: T }, ignored: boolean): T {
  return event.up && ignored ? now : event.value;
}

/**
 * 웹 로그인 단계에 따라 본문에 무엇을 그리는가.
 * `detached` = 네이티브 홈이 켜졌다 — 네이티브 화면은 웹 로그인을 기다리지 않고, 넘기기는 뒤의 동반 화면이 맡으며, 웹이 안 되면 웹 화면을
 * 보는 동안에만 오류를 그린다. 꺼져 있으면 웹 로그인이 끝나야 모든 화면이 붙는다.
 */
export function bodyView(state: { detached: boolean; webStage: HandoffStage; nativeActive: boolean; shown: boolean }) {
  const webReady = state.webStage === 'moving' || state.webStage === 'entered';
  const natives = state.detached || webReady;
  const onNative = state.detached && state.nativeActive;
  const failed = state.webStage === 'unreachable' && !onNative;
  return {
    webReady,
    /** 네이티브 화면이 붙어 있다. */
    natives,
    /** 연결 실패 안내와 「다시 시도」. */
    failed,
    /** 본문이 직접 로그인을 넘긴다. */
    handoff: !state.detached && !webReady && !failed,
    /** 자리 표시. */
    waiting: !failed && !onNative && (!webReady || (!state.nativeActive && !state.shown)),
  };
}
