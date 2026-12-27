// 확인 · 안내 창 — OS 의 것(`Alert`)을 띄우는 단 한 곳. 답은 한 번만 오고 두 개가 겹쳐 뜨지 않는다(규칙은 core/askGate.ts).
// 누르면 창은 바로 닫힌다 — 하는 중 · 실패는 부른 화면이 제자리에서 보여 준다.
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import { Alert, AppState, Platform } from 'react-native';

import { createAskGate, sameTarget } from '../core/askGate';

const gate = createAskGate({ now: Date.now, staleMs: Platform.OS === 'android' ? 1000 : Infinity });

// 앱이 앞에 없을 때 띄운 창은 두 OS 모두 사라져 답이 오지 않는다 — 확인은 바로 취소, 안내는 돌아온 뒤에 띄운다.
gate.follow(AppState.currentState);
AppState.addEventListener('change', gate.follow);

export type Ask = {
  title: string;
  body: string;
  confirmLabel: string;
  cancelLabel: string;
  /** 지우거나 되돌리기 어려운 일 — iOS 는 빨간 글자. */
  destructive?: boolean;
};

const ask = ({ title, body, confirmLabel, cancelLabel, destructive }: Ask) =>
  gate.ask((answer) =>
    Alert.alert(
      title,
      body,
      // 취소가 먼저 — iOS 는 왼쪽, Android 는 확인의 앞자리다. 기본 단추(굵게)는 정하지 않는다: 읽지 않고 누르지 않게.
      [
        { text: cancelLabel, style: 'cancel', onPress: () => answer(false) },
        { text: confirmLabel, style: destructive ? 'destructive' : 'default', onPress: () => answer(true) },
      ],
      // Android — 바깥을 누르거나 뒤로 가면 취소. iOS 는 단추로만 닫힌다.
      { cancelable: true, onDismiss: () => answer(false) },
    ),
  );

/**
 * 묻고 답을 돌려준다. `target` 은 지금 하려는 일의 대상(대화 · 회사)이다 —
 * 창이 떠 있는 사이 대상이 바뀌거나 이 화면이 사라졌으면 「예」를 눌러도 false.
 */
export function useConfirm(target: string | null): (question: Ask) => Promise<boolean> {
  const current = useRef<string | null>(null);
  useEffect(() => {
    current.current = target;
    return () => {
      current.current = null;
    };
  }, [target]);
  return useCallback(async (question) => {
    const asked = current.current;
    const yes = await ask(question);
    return yes && sameTarget(asked, current.current);
  }, []);
}

/** 단추 하나짜리 안내. 다른 창이 떠 있거나 앱이 뒤에 있으면 기다렸다 띄운다. */
export function notice(title: string, body: string | undefined, okLabel: string): void {
  gate.tell(`${title}\n${body ?? ''}`, (answer) =>
    Alert.alert(title, body, [{ text: okLabel, onPress: () => answer(true) }], { cancelable: true, onDismiss: () => answer(false) }),
  );
}

/** 기다리는 안내를 버린다 — 앞 사람 · 앞 회사의 안내가 다음 화면에 뜨지 않게. */
export const dropNotices = gate.forget;

/** 확인 · 안내 창이 떠 있는가. */
export function useAlertOpen(): boolean {
  return useSyncExternalStore(gate.subscribe, gate.isOpen);
}
