// 자판이 올라와 있는가 — 그동안 웹 화면 아래에는 앱 탭 바가 없다(자판에 가리거나 앱이 내린다).
import { useEffect, useRef, useState } from 'react';
import { Keyboard, Platform } from 'react-native';

import { keyboardAfter } from '../core/paneState';

/** `ignore` 인 동안 올라온 자판은 세지 않는다. */
export function useKeyboardShown(ignore: boolean): boolean {
  const [shown, setShown] = useState(false);
  const ignored = useRef(ignore);
  useEffect(() => {
    ignored.current = ignore;
  }, [ignore]);
  useEffect(() => {
    const ios = Platform.OS === 'ios';
    const subs = [
      Keyboard.addListener(ios ? 'keyboardWillShow' : 'keyboardDidShow', () => {
        const skip = ignored.current;
        setShown((now) => keyboardAfter(now, { up: true, value: true }, skip));
      }),
      Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', () => setShown(false)),
    ];
    return () => subs.forEach((sub) => sub.remove());
  }, []);
  return shown;
}
