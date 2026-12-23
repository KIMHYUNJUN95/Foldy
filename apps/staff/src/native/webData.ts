// 앱 안 웹 화면의 쿠키 · 저장소 지우기 + 「깐 뒤 첫 실행」 표시 — 로컬 네이티브 모듈(modules/foldy-web-data).
// 맞는 라이브러리가 없어 작게 만들었다: iOS WKWebsiteDataStore, Android CookieManager · WebStorage.
import { requireNativeModule } from 'expo';

type FoldyWebData = {
  clearAll: () => Promise<void>;
  /** `url` 사이트의 쿠키는 남긴다. */
  clearStorage: (url: string) => Promise<void>;
  isFirstRun: () => Promise<boolean>;
  setFirstRunDone: (done: boolean) => Promise<void>;
};

export const webData = requireNativeModule<FoldyWebData>('FoldyWebData');
