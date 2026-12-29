// 홈의 스크롤 — 구역이 「화면에 들어왔나」를 묻고, 펼친 자리를 보이게 옮긴다. 웹의 IntersectionObserver · `focus()` 가 하던 일.
import type { ComponentRef } from 'react';
import { ScrollView, type View } from 'react-native';

import { revealOffset } from '../map/view';

type Target = ComponentRef<typeof View>;

export function createScroller() {
  let list: ComponentRef<typeof ScrollView> | null = null;
  let offset = 0;
  const watchers = new Set<() => void>();
  /** 보이는 영역의 위 끝에서 잰 자리. */
  function place(target: Target, done: (box: { top: number; height: number; viewport: number }) => void) {
    list?.getNativeScrollRef()?.measureInWindow((_x, listY, _width, viewport) => {
      target.measureInWindow((_left, y, _w, height) => done({ top: y - listY, height, viewport }));
    });
  }
  return {
    attach(next: ComponentRef<typeof ScrollView> | null) {
      list = next;
    },
    moved(next: number) {
      offset = next;
      for (const watch of [...watchers]) watch();
    },
    toTop: (animated: boolean) => list?.scrollTo({ y: 0, animated }),
    /** 스크롤할 때마다 부른다. 돌려준 함수로 그만둔다. */
    watch(fn: () => void) {
      watchers.add(fn);
      return () => void watchers.delete(fn);
    },
    /** 조금이라도 보이면 부른다. */
    ifVisible(target: Target, done: () => void) {
      place(target, ({ top, height, viewport }) => {
        if (height > 0 && top < viewport && top + height > 0) done();
      });
    },
    reveal(target: Target, animated: boolean) {
      place(target, (box) => {
        const y = revealOffset({ ...box, offset });
        if (y !== null) list?.scrollTo({ y, animated });
      });
    },
  };
}

export type Scroller = ReturnType<typeof createScroller>;
