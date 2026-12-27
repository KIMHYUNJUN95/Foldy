// iOS 상태 줄 누르기 → 웹 화면 맨 위로 — 로컬 네이티브 모듈(modules/foldy-scroll-top). 누가 받을지는 core/scrollTop.ts.
// Android 에는 이 관례가 없어 아무것도 하지 않는다.
import { requireNativeModule, requireNativeView } from 'expo';
import type { ComponentType } from 'react';
import { Platform, type ViewProps } from 'react-native';

type Props = ViewProps & { enabled: boolean; onScrollToTop: () => void };

const ios = Platform.OS === 'ios';
const native = ios ? requireNativeModule<{ quietWebViews: () => Promise<void> }>('FoldyScrollTop') : null;

/** 감시용 스크롤 — 화면 뒤에 상태 줄까지 깔아 둔다. */
export const ScrollTopWatcher: ComponentType<Props> = ios ? requireNativeView<Props>('FoldyScrollTop') : () => null;

/** 웹뷰가 스스로 받지 않게 끈다. */
export function quietWebViews(): void {
  void native?.quietWebViews().catch(() => undefined);
}
