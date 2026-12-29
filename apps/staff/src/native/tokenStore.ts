// 토큰 보관 자리 — expo-secure-store 에만(iOS 키체인 · Android 키스토어). 다른 저장소 · 로그 · 오류 글에 남기지 않는다.
// 무엇을 언제 쓰고 지울지는 core/vault.ts 가 정한다. 여기서는 오류를 삼키지 않는다 — 「못 읽음」과 「없음」은 다르다.
import * as SecureStore from 'expo-secure-store';

import type { VaultStorage } from '../core/vault';
import { webData } from './webData';

const SESSION_KEY = 'foldy.session';
const LOCALE_KEY = 'foldy.locale';
const SPLASH_DAY_KEY = 'foldy.splashDay';
const NOTICES_KEY = 'foldy.noticesDismissed';
const PAY_MASK_KEY = 'foldy.payMask';

const OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

export const sessionStorage: VaultStorage = {
  get: () => SecureStore.getItemAsync(SESSION_KEY, OPTIONS),
  set: (value) => SecureStore.setItemAsync(SESSION_KEY, value, OPTIONS),
  remove: () => SecureStore.deleteItemAsync(SESSION_KEY, OPTIONS),
  isFirstRun: () => webData.isFirstRun(),
  setFirstRunDone: (done) => webData.setFirstRunDone(done),
};

/** 고른 언어 — 로그인과 상관없이 남는다. 못 읽으면 기기 언어를 쓴다. */
export const localeStore = {
  load: () => SecureStore.getItemAsync(LOCALE_KEY, OPTIONS).catch(() => null),
  save: (value: string) => SecureStore.setItemAsync(LOCALE_KEY, value, OPTIONS).catch(() => undefined),
};

/** 로고 전체 모션을 마지막으로 본 날. 첫 그림 전에 정해야 해서 기다리지 않고 바로 읽고 쓴다(짧은 글 하나). */
export const splashDayStore = {
  /** 본 적 없으면 null, 저장소를 못 쓰면 undefined. */
  load(): string | null | undefined {
    try {
      return SecureStore.getItem(SPLASH_DAY_KEY, OPTIONS);
    } catch {
      return undefined;
    }
  },
  save(day: string): boolean {
    try {
      SecureStore.setItem(SPLASH_DAY_KEY, day, OPTIONS);
      return true;
    } catch {
      return false;
    }
  },
};

/** 닫은 Foldy 안내(안내 번호와 고친 때뿐이다) — 웹처럼 기기에만, 로그인과 상관없이 남는다. 오류 처리는 `home/noticeDismiss`. */
export const noticeDismissStore = {
  load: () => SecureStore.getItem(NOTICES_KEY, OPTIONS),
  save: (text: string) => SecureStore.setItem(NOTICES_KEY, text, OPTIONS),
};

/** 근태 홈의 급여 금액을 가렸는가(「가림 · 보임」 두 글뿐) — 금액은 저장하지 않는다. 규칙은 `attendance/payMask`. */
export const payMaskStore = {
  load: () => SecureStore.getItem(PAY_MASK_KEY, OPTIONS),
  save: (text: string) => SecureStore.setItem(PAY_MASK_KEY, text, OPTIONS),
};
