/**
 * 시험판의 모든 화면 문구(ko · ja · en). 함수 값 없이 문자열만 — 자리 표시는 `{name}` + replace.
 * 가짜 대화 내용 · 이름은 문구가 아니라 데이터라서 data/ 에 있다.
 */
export const LOCALES = ['ko', 'ja', 'en'] as const;
export type Locale = (typeof LOCALES)[number];

export type Dictionary = {
  channelDirect: string;
  conversationLabel: string;
  threadListTitle: string;
  inputPlaceholder: string;
  notePlaceholder: string;
  inputLabel: string;
  noteToggle: string;
  noteBadge: string;
  send: string;
  jumpToLatest: string;
  languageSwitch: string;
  languageKo: string;
  languageJa: string;
  languageEn: string;
  fromGuest: string;
  fromStaff: string;
  /** 스크린리더용 말풍선 설명. {who} {time} {text} */
  messageA11y: string;
  /** 목록 한 줄을 스크린리더가 읽는 문장. */
  threadA11y: string;
};

export const dictionary: Record<Locale, Dictionary> = {
  ko: {
    channelDirect: '직접 예약',
    conversationLabel: '대화 내용',
    threadListTitle: '손님 메시지',
    inputPlaceholder: '메시지 입력',
    notePlaceholder: '내부 메모 입력',
    inputLabel: '메시지 입력란',
    noteToggle: '내부 메모',
    noteBadge: '내부 메모',
    send: '보내기',
    jumpToLatest: '최신 메시지로',
    languageSwitch: '언어 바꾸기',
    languageKo: '한국어',
    languageJa: '일본어',
    languageEn: '영어',
    fromGuest: '손님',
    fromStaff: '직원',
    messageA11y: '{who}, {time}. {text}',
    threadA11y: '{name}, {place}. {preview}',
  },
  ja: {
    channelDirect: '直接予約',
    conversationLabel: '会話の内容',
    threadListTitle: 'ゲストメッセージ',
    inputPlaceholder: 'メッセージを入力',
    notePlaceholder: '社内メモを入力',
    inputLabel: 'メッセージ入力欄',
    noteToggle: '社内メモ',
    noteBadge: '社内メモ',
    send: '送信',
    jumpToLatest: '最新メッセージへ',
    languageSwitch: '言語を切り替え',
    languageKo: '韓国語',
    languageJa: '日本語',
    languageEn: '英語',
    fromGuest: 'ゲスト',
    fromStaff: 'スタッフ',
    messageA11y: '{who}、{time}。{text}',
    threadA11y: '{name}、{place}。{preview}',
  },
  en: {
    channelDirect: 'Direct booking',
    conversationLabel: 'Conversation',
    threadListTitle: 'Guest messages',
    inputPlaceholder: 'Message',
    notePlaceholder: 'Internal note',
    inputLabel: 'Message input',
    noteToggle: 'Internal note',
    noteBadge: 'Internal note',
    send: 'Send',
    jumpToLatest: 'Jump to latest',
    languageSwitch: 'Change language',
    languageKo: 'Korean',
    languageJa: 'Japanese',
    languageEn: 'English',
    fromGuest: 'Guest',
    fromStaff: 'Staff',
    messageA11y: '{who}, {time}. {text}',
    threadA11y: '{name}, {place}. {preview}',
  },
};

/** 언어 전환 버튼에 쓰는 짧은 코드. 언어와 무관한 표기라 사전 밖에 둔다. */
export const LOCALE_SHORT: Record<Locale, string> = { ko: 'KO', ja: 'JA', en: 'EN' };

export function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (whole, key: string) => values[key] ?? whole);
}
