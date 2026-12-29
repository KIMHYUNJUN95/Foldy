// 물러난 웹 화면이 쥔 초점을 놓는다. iOS 웹뷰는 손이 닿으면 first responder 가 되고 숨겨도 그대로 쥔다 — 그 뒤 OS 메뉴가 뜰 때 자판이
// 되살아날 수 있다. RN 의 `Keyboard.dismiss` 는 RN 입력 칸만 안다. Android 는 웹 문서의 `blur()` 로 자판 연결이 끊긴다(네이티브 일 없음).
import { requireOptionalNativeModule } from 'expo';
import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';

type Native = { releaseWebFocus?: () => Promise<void> };
const native = Platform.OS === 'ios' ? requireOptionalNativeModule<Native>('FoldyScrollTop') : null;

/** `front` 가 참에서 거짓으로 바뀔 때마다 놓는다. `also` = 같은 때 할 일(웹 문서의 `blur()`). */
export function useReleaseWebFocus(front: boolean, also?: () => void): void {
  const was = useRef(front);
  useEffect(() => {
    const left = was.current && !front;
    was.current = front;
    if (!left) return;
    also?.();
    // 이 함수가 들어가기 전에 만든 개발용 앱에는 없다.
    void native?.releaseWebFocus?.().catch(() => undefined);
  }, [also, front]);
}
