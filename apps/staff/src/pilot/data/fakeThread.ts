/**
 * 전부 가짜 데이터. 실제 회사 · 건물 · 손님 이름은 없다. 네트워크도 쓰지 않는다.
 * 시드 고정 난수라 매번 같은 300개가 나온다(녹화 비교 · 테스트용).
 */
export type MessageKind = 'guest' | 'staff' | 'note';

export type FakeMessage = {
  id: string;
  kind: MessageKind;
  text: string;
  /** epoch ms */
  sentAt: number;
};

export type FakeThreadSummary = {
  id: string;
  guestName: string;
  placeLabel: string;
  preview: string;
};

export const fakeThread = {
  id: 'thread-1',
  guestName: 'Alex Morgan',
  placeLabel: 'Sample House · 201',
  /** 숙소 시간대는 회사 · 숙소 설정에서 오는 데이터다(코드에 박는 값이 아님). 가짜 숙소의 값. */
  timeZone: 'Asia/Tokyo',
} as const;

export const fakeThreadList: FakeThreadSummary[] = [
  { id: 'thread-1', guestName: 'Alex Morgan', placeLabel: 'Sample House · 201', preview: 'Thanks, that works for us.' },
  { id: 'thread-2', guestName: 'Sam Rivera', placeLabel: 'Sample House · 305', preview: 'Is early check-in possible?' },
  { id: 'thread-3', guestName: 'Jamie Lee', placeLabel: 'Example Stay · 102', preview: 'チェックアウトは何時ですか？' },
  { id: 'thread-4', guestName: 'Taylor Kim', placeLabel: 'Example Stay · 404', preview: '수건을 더 받을 수 있을까요?' },
  { id: 'thread-5', guestName: 'Jordan Park', placeLabel: 'Demo Lodge · 2A', preview: 'We just arrived at the station.' },
  { id: 'thread-6', guestName: 'Casey Tan', placeLabel: 'Demo Lodge · 3B', preview: 'The heater is working now, thank you.' },
  { id: 'thread-7', guestName: 'Robin Sato', placeLabel: 'Sample House · 502', preview: '荷物を預けることはできますか？' },
  { id: 'thread-8', guestName: 'Morgan Diaz', placeLabel: 'Example Stay · 201', preview: 'Could you send the door code again?' },
];

const GUEST_TEXTS = [
  'Hi!',
  'Thanks!',
  'OK 👍',
  'What time is check-in?',
  'Is there a place to leave our bags before check-in?',
  'We will arrive around 9 pm. Is that too late?',
  'チェックアウトは何時ですか？',
  '수건을 두 장 더 받을 수 있을까요?',
  'The wifi was a bit slow this morning, but it seems fine now.',
  'Could you tell me how to use the washing machine? I pressed the start button but nothing happened, and I am not sure whether the door is locked properly.',
  'We really like the room. One question: the air conditioner remote shows a symbol that looks like a snowflake and another one like a sun. Which one should we use for heating? Also, is it fine to leave it on while we are out for a few hours?',
  'Two things:\n1. Can we get one more pillow?\n2. Where should we put the trash?',
  '近くにおすすめの朝ごはんのお店はありますか？できれば歩いて行けるところがいいです。',
  '내일 아침 일찍 나가야 해서요. 열쇠는 어디에 두면 될까요? 그리고 짐을 오후까지 맡길 수 있는지도 궁금합니다.',
];

const STAFF_TEXTS = [
  'Hello! Thank you for your message.',
  'Sure, no problem.',
  'Check-in is from 4 pm.',
  'You can leave your bags at the entrance storage from noon.',
  'Late arrival is fine. The door code works at any time.',
  'チェックアウトは午前10時です。',
  '네, 바로 준비해 드리겠습니다.',
  'Please hold the start button for two seconds. If the door light is blinking, push the door firmly until it clicks.',
  'Use the sun symbol for heating. It is fine to leave it on while you are out, but please close the windows. If the room does not get warm within twenty minutes, tell us and we will send someone to check.',
  'Trash goes in the bins next to the entrance:\n• burnable\n• plastic\n• cans and bottles',
  '歩いて5分ほどのところに朝7時から開いているお店があります。地図をお送りしますね。',
  '열쇠는 방 안 테이블 위에 두시면 됩니다. 짐은 오후 6시까지 맡아 드릴 수 있습니다.',
];

const NOTE_TEXTS = [
  'Extra pillow delivered.',
  'Asked the cleaning team to check the washing machine tomorrow.',
  'Guest prefers messages in English.',
  '午後に備品を補充する。',
  '늦은 도착 예정 — 저녁 근무자에게 전달함.',
];

/** 작은 시드 난수(mulberry32). */
function createRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** 고정 시작 시각(2026-11-02 09:30 +09:00). */
const BASE_TIME = Date.UTC(2026, 10, 2, 0, 30);

export function buildFakeMessages(count = 300, seed = 20261222): FakeMessage[] {
  const random = createRandom(seed);
  const pick = (pool: string[]) => pool[Math.floor(random() * pool.length)];
  const messages: FakeMessage[] = [];
  let at = BASE_TIME;
  let kind: MessageKind = 'guest';

  for (let index = 0; index < count; index += 1) {
    const gapRoll = random();
    if (index > 0) {
      if (gapRoll < 0.45) at += Math.ceil(random() * 3) * MINUTE; // 같은 사람이 이어 보냄
      else if (gapRoll < 0.9) at += (5 + Math.floor(random() * 50)) * MINUTE;
      else at += (7 + Math.floor(random() * 14)) * HOUR; // 날짜가 바뀜
    }
    if (index === 0 || gapRoll >= 0.45) {
      const kindRoll = random();
      kind = kindRoll < 0.5 ? 'guest' : kindRoll < 0.9 ? 'staff' : 'note';
    }
    const pool = kind === 'guest' ? GUEST_TEXTS : kind === 'staff' ? STAFF_TEXTS : NOTE_TEXTS;
    messages.push({ id: `m-${index + 1}`, kind, text: pick(pool), sentAt: at });
  }
  return messages;
}
