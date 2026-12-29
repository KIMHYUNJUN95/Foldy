// 건물 지도의 색 — 웹 dashboard-building-map.css 와 같은 값. 순수 파일. `__tests__/palette.test.ts` 가 웹 CSS 와 대비를 본다.
import type { AppHomeMapFeedItem, AppHomeRoomState } from '../../core/contract';
import type { BadgeTone } from './view';

export const map = {
  border: '#e3e5ef',
  rule: '#ebe9f4',
  filterRule: '#efedf7',
  feedRule: '#ededf4',
  sumRule: '#d9dbe9',
  planRule: '#e9e6f2',
  labelBorder: '#e6e3f1',
  labelOn: '#926bee',
  labelRing: '#ede6ff',
  villageEnd: '#faf9ff',
  statFill: '#f8f7fd',
  live: '#1b7c4c',
  liveDot: '#2bb673',
  ink: '#16141f',
  detailInk: '#201f32',
  statInk: '#211f32',
  sumInk: '#1f2337',
  sum: '#555a72',
  vacant: '#6841d4',
  vacantStat: '#6940d6',
  occupancy: '#34354b',
  occupancyValue: '#6442cc',
  filterOff: '#63677b',
  filterOn: '#6e42d6',
  filterLine: '#7a52e6',
  toggle: '#575670',
  toggleMore: '#6940cb',
  link: '#6641cc',
  muted: '#666c80',
  time: '#676b82',
  stat: '#625f76',
  planText: '#3a3746',
  planLabel: '#6b6878',
  roomInk: '#5a5668',
  roomInInk: '#5a30cf',
  roomInRing: '#a585f5',
  roomCleanInk: '#95560c',
  gradientTop: '#8a63f0',
  gradientEnd: '#6a3fe0',
  barStart: '#b9a0fa',
} as const;

/** 웹 값으로는 작은 글자의 대비가 4.5:1 에 못 미쳐 앱에서만 어둡게 한 것 — 이름 → 웹 값. (`roomCleanInk` 는 웹의 「정비 시작」 글자색이다.) */
export const DARKER_THAN_WEB = { live: '#1e8a55' } as const;

export const badgeTone: Record<BadgeTone, { ink: string; fill: string }> = {
  clean: { ink: '#13775e', fill: '#e4f7ef' },
  quiet: { ink: '#67697d', fill: '#f3f4f8' },
  in: { ink: '#6638cb', fill: '#f0eaff' },
  out: { ink: '#6638cb', fill: '#f0eaff' },
  v: { ink: '#6638cb', fill: '#f0eaff' },
};

export const feedTone: Record<AppHomeMapFeedItem['kind'], { ink: string; fill: string }> = {
  booking: { ink: '#6540c7', fill: '#eeebff' },
  cleanDone: { ink: '#196b52', fill: '#def6eb' },
  cleanStart: { ink: '#95560c', fill: '#fff2db' },
};

/** `vacant` 의 바탕은 `gradientTop` → `gradientEnd` 로 흐른다. */
export const roomTone: Record<AppHomeRoomState, { ink: string; fill: string }> = {
  stay: { ink: map.roomInk, fill: '#efeafd' },
  in: { ink: map.roomInInk, fill: '#ffffff' },
  clean: { ink: map.roomCleanInk, fill: '#fdf1dc' },
  vacant: { ink: '#ffffff', fill: '#7a51e8' },
};

export const planTone = { o: '#b4b1bf', c: '#e8a13a', n: '#7a52e6' } as const;

/** 글자 · 바탕 짝 — 대비를 시험이 본다. */
export const TEXT_PAIRS: [ink: string, paper: string][] = [
  ...[map.live, map.sum, map.vacant, map.occupancy, map.occupancyValue, map.filterOff, map.filterOn, map.toggle, map.toggleMore, map.link, map.muted, map.time, map.planText, map.planLabel].map(
    (ink): [string, string] => [ink, '#ffffff'],
  ),
  ...[map.stat, map.vacantStat, map.occupancyValue].map((ink): [string, string] => [ink, map.statFill]),
  ...[badgeTone, feedTone, roomTone].flatMap((tones) => Object.values(tones).map(({ ink, fill }): [string, string] => [ink, fill])),
];
