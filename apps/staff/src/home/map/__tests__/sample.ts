// 시험 전용 — 지도 응답 하나. 숫자 · 상태가 다른 건물 다섯(웹 배지의 모든 갈래).
import type { AppHomeBuildingMapSuccess, AppHomeMapBuilding, AppHomeMapFeedItem } from '../../../core/contract';

export const building = (property: string, extra: Partial<AppHomeMapBuilding> = {}): AppHomeMapBuilding => ({
  property,
  label: `${property} Building`,
  shortLabel: property,
  house: false,
  floors: 5,
  wide: false,
  rooms: [{ label: '101', state: 'stay' }, { label: '102', state: 'in' }, { label: '201', state: 'clean' }, { label: '202', state: 'vacant' }],
  checkIns: 0,
  checkOuts: 0,
  empty: 0,
  cleanDone: 0,
  cleanTotal: 0,
  inRooms: [],
  outRooms: [],
  cleanLeft: [],
  ...extra,
});

export const feedItem = (id: string, extra: Partial<AppHomeMapFeedItem> = {}): AppHomeMapFeedItem => ({
  id,
  kind: 'cleanDone',
  property: 'A',
  place: 'A 101',
  at: '2026-12-30T00:05:00.000Z',
  timeLabel: '09:05',
  who: 'Staff One',
  ...extra,
});

export const sample = (extra: Partial<AppHomeBuildingMapSuccess> = {}): AppHomeBuildingMapSuccess => ({
  ok: true,
  serverNow: '2026-12-30T00:06:00.000Z',
  today: '2026-12-30',
  buildings: [
    building('House', { house: true, floors: 2, checkIns: 2, inRooms: ['1', '2'] }),
    building('A', { floors: 5, empty: 3, checkIns: 1, checkOuts: 2, cleanDone: 1, cleanTotal: 4, inRooms: ['102'], outRooms: ['101', '201'], cleanLeft: ['101', '201', '202'] }),
    building('Tall', { floors: 12, checkOuts: 1, cleanDone: 2, cleanTotal: 2, outRooms: ['101'] }),
    building('Wide', { floors: null, wide: true, cleanDone: 0, cleanTotal: 2, cleanLeft: ['101', '102'] }),
    building('Quiet', { floors: 5 }),
    building('House2', { house: true, floors: null }),
  ],
  feed: [
    feedItem('f1'),
    feedItem('f2', { kind: 'cleanStart', at: '2026-12-30T00:00:00.000Z', timeLabel: '09:00' }),
    feedItem('f3', { kind: 'booking', property: 'Tall', place: 'Tall 301', at: '2026-12-29T23:00:00.000Z', timeLabel: '08:00', who: '', checkIn: '2026-12-30', checkOut: '2027-01-02', source: 'BOOKING.COM api' }),
    feedItem('f4', { kind: 'booking', property: 'House', place: 'House', at: '2026-12-29T22:00:00.000Z', timeLabel: '07:00', who: '', checkIn: '2026-12-31', checkOut: '2027-01-01', source: 'Direct' }),
    feedItem('f5', { kind: 'booking', property: 'House', place: 'House', at: '2026-12-29T21:00:00.000Z', timeLabel: '06:00', who: '', checkIn: '2026-12-31', checkOut: '2027-01-01', source: '' }),
    feedItem('f6', { at: '2026-12-29T20:00:00.000Z', timeLabel: '05:00', who: '' }),
  ],
  ...extra,
});
