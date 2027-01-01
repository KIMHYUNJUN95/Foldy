// 「업무 요청」의 화면 쌓기 — 목록(root) 위에 상세 하나. 순수 규칙(메시지 화면의 `stack.ts` 와 같은 생각, 상세가 한 겹뿐이라 단순하다).
//
// `leaving` — 앱이 닫는 중(`moving`: 네이티브 스택이 뒤로 가는 움직임을 끝낼 때까지 상세를 기억한다).
// `cut` — 움직임 없이 갈아 끼워야 할 때 올린다(열린 상세 위에 다른 상세를 열 때) — 스택을 새로 만든다.
import { requestKey, type RequestRef } from '../core/requests';

export type Nav = { ref: RequestRef | null; leaving: 'moving' | null; cut: number };
export type Screen = { kind: 'root' | 'detail'; key: string };

export const ROOT_KEY = 'root';
export const NO_SCREENS: Nav = { ref: null, leaving: null, cut: 0 };

export const detailKey = (ref: RequestRef) => `detail:${requestKey(ref)}`;
const same = (a: RequestRef | null, b: RequestRef | null) => (a && b ? requestKey(a) === requestKey(b) : a === b);

/** 상세를 연다. 같은 것이 열려 있으면 그대로, 다른 것이 열려 있으면 움직임 없이 갈아 끼운다. */
export function opened(nav: Nav, ref: RequestRef): Nav {
  if (same(nav.ref, ref) && !nav.leaving) return nav;
  return { ref, leaving: null, cut: nav.ref ? nav.cut + 1 : nav.cut };
}

/** 앱이 목록으로 돌아간다(뒤로 단추 · 탭 다시 누르기 · 기기 뒤로). */
export function toList(nav: Nav): Nav {
  return nav.ref && !nav.leaving ? { ...nav, leaving: 'moving' } : nav;
}

/** 움직임이 끝났다(또는 볼 수 없어 기다릴 것이 없다). */
export function settled(nav: Nav): Nav {
  return nav.ref || nav.leaving ? { ref: null, leaving: null, cut: nav.cut } : nav;
}

/** 네이티브 스택이 화면을 치웠다(끌어서 뒤로 · 닫는 움직임의 끝). 지금 상세의 것만 본다. */
export function dismissed(nav: Nav, key: string): Nav {
  return nav.ref && key === detailKey(nav.ref) ? settled(nav) : nav;
}

/** 화면이 나타났다 — 닫는 중에 목록이 나타났으면 끝난 것이다. */
export function appeared(nav: Nav, key: string): Nav {
  return key === ROOT_KEY && nav.leaving ? settled(nav) : nav;
}

/** 지금 쌓인 화면. 닫는 중이면 목록만 남긴다(스택이 상세를 뒤로 보낸다). */
export function screensOf(nav: Nav): Screen[] {
  const root: Screen = { kind: 'root', key: ROOT_KEY };
  return nav.ref && !nav.leaving ? [root, { kind: 'detail', key: detailKey(nav.ref) }] : [root];
}

/** 상세가 목록을 덮고 있는가(닫는 중 포함 — 탭 줄 · 뒤로 가기를 그때까지 상세 것으로 둔다). */
export const covering = (nav: Nav, split: boolean) => nav.ref !== null && !split;
