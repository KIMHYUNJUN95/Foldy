// 앱 사전(ko · ja · en). 웹과 같은 말은 webCopy.generated.ts(웹 사전에서 뽑은 것)에서, 앱에만 있는 말은 여기서.
// 화면에 보이는 글은 모두 이 파일을 거친다 — 코드에 직접 쓰지 않는다. 한국어에는 한자를 쓰지 않는다.
import { webCopy } from './webCopy.generated';

export const LOCALES = ['ko', 'ja', 'en'] as const;
export type Locale = (typeof LOCALES)[number];

/** 언어 고르기에 보이는 이름 — 각 언어 그대로. */
export const LANGUAGE_NAMES: Record<Locale, string> = { ko: '한국어', ja: '日本語', en: 'English' };

const appOnly = {
  ko: {
    loading: '불러오는 중',
    pcSwitchNotice: '회사를 바꾸면 PC 화면도 같은 회사로 바뀌어요.',
    currentCompany: '지금 회사',
    unknownMenu: '새 메뉴',
    configTitle: '앱 설정이 빠져 있어요',
    configBody: '서버 주소와 연결 키를 넣고 앱을 다시 빌드해 주세요.',
    errUnavailable: '지금은 로그인 서버에 연결할 수 없어요. 잠시 뒤 다시 시도해 주세요.',
    errNetwork: '인터넷 연결을 확인한 뒤 다시 시도해 주세요.',
    sessionEnded: '로그인이 끝났어요. 다시 로그인해 주세요.',
    notInAppTitle: '앱에서는 아직 열 수 없어요',
    notInAppBody: '이 파일은 아직 앱에서 열거나 저장할 수 없어요. PC나 휴대폰 브라우저에서 Foldy를 열어 확인해 주세요.',
    ok: '확인',
    storageTitle: '로그인 정보를 읽지 못했어요',
    storageBody: '이 기기에 저장된 로그인 정보를 읽지 못했어요. 다시 시도해도 안 되면 다시 로그인해 주세요.',
    signInAgain: '다시 로그인',
    errStorage: '이 기기에 로그인 정보를 저장하지 못했어요. 앱을 껐다 켠 뒤 다시 시도해 주세요.',
  },
  ja: {
    loading: '読み込み中',
    pcSwitchNotice: '会社を切り替えると、PCの画面も同じ会社に切り替わります。',
    currentCompany: '現在の会社',
    unknownMenu: '新しいメニュー',
    configTitle: 'アプリの設定が不足しています',
    configBody: 'サーバーのアドレスと接続キーを設定して、アプリをもう一度ビルドしてください。',
    errUnavailable: 'ただいまログインサーバーに接続できません。しばらくしてからもう一度お試しください。',
    errNetwork: 'インターネット接続を確認して、もう一度お試しください。',
    sessionEnded: 'ログインが終了しました。もう一度ログインしてください。',
    notInAppTitle: 'アプリではまだ開けません',
    notInAppBody: 'このファイルは、まだアプリで開いたり保存したりできません。PCまたはスマートフォンのブラウザでFoldyを開いてご確認ください。',
    ok: 'OK',
    storageTitle: 'ログイン情報を読み込めませんでした',
    storageBody: 'この端末に保存されたログイン情報を読み込めませんでした。もう一度試しても解決しない場合は、ログインし直してください。',
    signInAgain: 'ログインし直す',
    errStorage: 'この端末にログイン情報を保存できませんでした。アプリを再起動して、もう一度お試しください。',
  },
  en: {
    loading: 'Loading',
    pcSwitchNotice: 'Switching companies also switches your desktop screens.',
    currentCompany: 'Current company',
    unknownMenu: 'New menu',
    configTitle: 'App settings are missing',
    configBody: 'Add the server address and connection key, then build the app again.',
    errUnavailable: "We can't reach the sign-in server right now. Please try again in a moment.",
    errNetwork: 'Check your internet connection and try again.',
    sessionEnded: 'You were signed out. Please sign in again.',
    notInAppTitle: "Can't open this in the app yet",
    notInAppBody: "This file can't be opened or saved in the app yet. Open Foldy in a browser on your computer or phone to view it.",
    ok: 'OK',
    storageTitle: "Couldn't read your sign-in",
    storageBody: "We couldn't read the sign-in saved on this device. If trying again doesn't work, please sign in again.",
    signInAgain: 'Sign in again',
    errStorage: "We couldn't save your sign-in on this device. Restart the app and try again.",
  },
} as const;

export type AppOnlyKey = keyof (typeof appOnly)['ko'];
export type WebKey = keyof (typeof webCopy)['ko']['text'];
export type Copy = Record<WebKey | AppOnlyKey, string>;

const merged: Record<Locale, Copy> = {
  ko: { ...webCopy.ko.text, ...appOnly.ko },
  ja: { ...webCopy.ja.text, ...appOnly.ja },
  en: { ...webCopy.en.text, ...appOnly.en },
};

export function copyFor(locale: Locale): Copy {
  return merged[locale];
}

export const appOnlyCopy: Record<Locale, Record<AppOnlyKey, string>> = appOnly;

type NavEntry = { label: string; tabLabel: string };

function navEntry(locale: Locale, id: string): NavEntry | null {
  const table = webCopy[locale].nav as Record<string, NavEntry>;
  return Object.prototype.hasOwnProperty.call(table, id) ? table[id] : null;
}

/** 메뉴 이름. 앱이 모르는 id(서버에 새 메뉴가 생겼을 때)는 「새 메뉴」로 보여 주고 죽지 않는다. */
export function navLabel(locale: Locale, id: string): string {
  return navEntry(locale, id)?.label ?? merged[locale].unknownMenu;
}

/** 하단 탭 · 레일의 짧은 이름. */
export function navTabLabel(locale: Locale, id: string): string {
  return navEntry(locale, id)?.tabLabel ?? merged[locale].unknownMenu;
}

export type GroupKey = keyof (typeof webCopy)['ko']['groups'];

export function groupLabel(locale: Locale, key: GroupKey): string {
  return webCopy[locale].groups[key];
}

export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (whole, key: string) =>
    Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : whole,
  );
}

export function resolveLocale(tag: string | null | undefined): Locale {
  const lang = (tag ?? '').trim().toLowerCase().split(/[-_]/)[0];
  if (lang === 'ko') return 'ko';
  if (lang === 'ja') return 'ja';
  return 'en';
}

/** 손님 메시지 화면 문구 — 전부 웹 사전(`guestMessages`)에서 뽑은 것이라 웹과 같은 말이다. */
export type GuestCopy = Record<keyof (typeof webCopy)['ko']['gm'], string>;

export function guestCopyFor(locale: Locale): GuestCopy {
  return webCopy[locale].gm;
}
