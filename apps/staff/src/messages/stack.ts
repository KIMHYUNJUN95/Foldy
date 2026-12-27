// 메시지 화면에 무엇이 쌓이는가 — 목록 → 대화 → 손님 정보. 순수 규칙(그리기는 ui/MessagesScreen.tsx · 공용 ui/NativeStack.tsx).
// 연 대화의 주인은 스토어다. 여기는 「화면에서 빠지는 중인가」와 손님 정보만 들고, 스토어의 대화를 따라간다(`follow`).

export type Nav = {
  threadId: string | null;
  info: boolean;
  /** 대화가 스택에서 빠졌다. `moving` 나가는 움직임 중 · `gone` 다 사라졌다 — 이때 스토어의 대화를 닫는다. */
  leaving: 'moving' | 'gone' | null;
  /** 오르면 스택을 통째로 새로 만든다 — 밖에서 비운 대화가 움직이며 나가는 동안 비치지 않게. */
  cut: number;
};

export const NO_SCREENS: Nav = { threadId: null, info: false, leaving: null, cut: 0 };

/**
 * 스토어의 대화를 따라간다. 사용자가 닫지 않았는데 비었으면(회사 바꾸기 · 권한 · 목록 주소) 움직임 없이 끊는다.
 * 대화 내용이 없으면(`loaded` 아님) 보여 줄 손님 정보도 없다 — 내려 두어야 뒤로 한 번이 헛돌지 않는다.
 */
export function follow(nav: Nav, threadId: string | null, loaded: boolean): Nav {
  if (nav.threadId === threadId) return nav.info && !loaded ? { ...nav, info: false } : nav;
  const cut = threadId === null && nav.leaving === null ? nav.cut + 1 : nav.cut;
  return { threadId, info: false, leaving: null, cut };
}

/** 목록 줄 · 알림으로 연다. 다른 대화는 스토어가 바뀌면 따라가므로, 같은 대화가 나가는 중이거나 손님 정보에 덮였을 때만 바꾼다. */
export function opened(nav: Nav, threadId: string): Nav {
  if (nav.threadId !== threadId || (!nav.info && nav.leaving === null)) return nav;
  return { ...nav, info: false, leaving: null };
}

/** 목록까지 돌아간다. */
export function toList(nav: Nav): Nav {
  return nav.threadId === null || nav.leaving !== null ? nav : { ...nav, info: false, leaving: 'moving' };
}

/** 뒤로 한 칸 — 손님 정보 → 대화 → 목록. */
export function back(nav: Nav): Nav {
  return nav.info ? { ...nav, info: false } : toList(nav);
}

/** OS 가 화면 하나를 없앴다(밀어서 뒤로). 이미 다른 대화로 바뀐 뒤 늦게 온 신호는 버린다. */
export function dismissed(nav: Nav, key: string): Nav {
  if (nav.threadId === null) return nav;
  if (key === infoKey(nav.threadId)) return nav.info ? { ...nav, info: false } : nav;
  return key === threadKey(nav.threadId) ? { ...nav, info: false, leaving: 'gone' } : nav;
}

/** 화면 하나가 다 나타났다. 나가는 중에 목록이 나타났을 때만 끝난 것이다 — 앞서 시작한 다른 움직임의 끝과 헷갈리지 않는다. */
export function appeared(nav: Nav, key: string): Nav {
  return key === ROOT_KEY ? settled(nav) : nav;
}

/** 나가는 움직임이 끝났다(또는 끝났다는 신호를 더 기다리지 않는다). */
export function settled(nav: Nav): Nav {
  return nav.leaving === 'moving' ? { ...nav, leaving: 'gone' } : nav;
}

const ROOT_KEY = 'root';
const threadKey = (id: string) => `thread:${id}`;
const infoKey = (id: string) => `info:${id}`;

export type NavScreen = { kind: 'root' | 'thread' | 'info'; key: string };

/** 아래부터 쌓인 화면. 넓은 화면(`split`)도 같은 스택이라 폭이 바뀌어도 대화가 새로 만들어지지 않는다 — 손님 정보만 시트로 뜬다. */
export function screensOf(nav: Nav, split: boolean): NavScreen[] {
  const screens: NavScreen[] = [{ kind: 'root', key: ROOT_KEY }];
  if (nav.threadId === null || nav.leaving !== null) return screens;
  screens.push({ kind: 'thread', key: threadKey(nav.threadId) });
  if (nav.info && !split) screens.push({ kind: 'info', key: infoKey(nav.threadId) });
  return screens;
}

/** 두 칸의 손님 정보 시트. 시트는 앱 전체 위에 뜨므로 이 화면을 보고 있을 때만 연다. */
export function infoSheetOpen(nav: Nav, { split, visible }: { split: boolean; visible: boolean }): boolean {
  return nav.info && split && visible;
}
