// 열린 메뉴 · 시트 · 창의 순서 — 상태 줄을 눌렀을 때 맨 위의 것만 받게 한다(규칙은 core/scrollTop.ts).
import { useEffect, useId, useSyncExternalStore } from 'react';

import { scrollTopOwner, type ScreenScroll } from '../core/scrollTop';

let layers: readonly string[] = [];
const listeners = new Set<() => void>();

function set(next: readonly string[]): void {
  layers = next;
  listeners.forEach((listener) => listener());
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** 메뉴 · 시트 · 창이 부른다. 이것이 맨 위면 true — 안의 목록에 `scrollsToTop` 으로 준다. 목록이 없는 창도 불러야 뒤의 화면이 멈춘다. */
export function useScrollTopLayer(open: boolean): boolean {
  const id = useId();
  useEffect(() => {
    if (!open) return;
    set([...layers, id]);
    return () => set(layers.filter((item) => item !== id));
  }, [id, open]);
  return useSyncExternalStore(subscribe, () => open && scrollTopOwner(layers, 'none') === id);
}

/** 화면이 부른다 — 위에 열린 것이 없을 때만 true. */
export function useScreenScrollsToTop(screen: ScreenScroll = 'native'): boolean {
  return useSyncExternalStore(subscribe, () => screen !== 'none' && scrollTopOwner(layers, screen) === screen);
}
