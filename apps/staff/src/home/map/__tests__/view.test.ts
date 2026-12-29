import assert from 'node:assert/strict';
import { test } from 'node:test';

import { LOCALES, homeCopyFor } from '../../../i18n/copy';
import { parseBuildingMap } from '../parse';
import { MAP_FILTERS, badgeOf, feedRow, filterText, floorsText, gridOf, keepSelected, lotWidth, lotsOf, mapChanges, mapShape, mapTotals, occupancyText, plansOf, revealOffset, roomColumns, summaryText } from '../view';
import { building, feedItem, sample } from './sample';
import { find, textOf, webCard } from './webMap';

const map = sample();
const now = Date.parse(map.serverNow);

test('카드의 글 · 배지 · 모형 · 순서가 웹 카드와 같다 — 보기 셋 × 세 언어', () => {
  for (const locale of LOCALES) {
    const t = homeCopyFor(locale);
    const totals = mapTotals(map.buildings);
    for (const filter of MAP_FILTERS) {
      const { tree } = webCard(locale, map, { filter });
      assert.equal(textOf(find(tree, 'dhm-sum')[0]), `${t['mapTerm.buildings']} ${totals.buildings}${t['mapTerm.rooms']} ${totals.rooms}${t['mapTerm.vacant']} ${totals.empty}`);
      assert.equal(textOf(find(tree, 'dhm-occupancy')[0]), t['mapTerm.occupancy'] + occupancyText(totals.rooms, totals.empty));
      const tabs = find(find(tree, 'dhm-flt'), 'button');
      assert.equal(find(tree, 'dhm-flt')[0].props['aria-label'], t['map.filterLabel']);
      assert.deepEqual(tabs.map(textOf), MAP_FILTERS.map((key) => filterText(t, key)));
      assert.deepEqual(tabs.map((tab) => tab.props['aria-pressed']), MAP_FILTERS.map((key) => key === filter));

      const lots = lotsOf(map.buildings);
      const webLots = find(tree, 'dhm-lot').map((lot) => {
        const [name, badge] = find([lot], 'dhm-label')[0].props.children as Parameters<typeof textOf>[0][];
        const { house, floors, wide, variant } = find([lot], 'village')[0].props;
        return { name: textOf(name), text: textOf(badge), tone: badge.props['data-tone'], model: { house, floors, wide, variant } };
      });
      assert.deepEqual(
        lots.map(({ building: b, model }) => {
          const badge = badgeOf(t, b, filter);
          return { name: b.shortLabel, text: badge?.text ?? '—', tone: badge?.tone ?? 'quiet', model };
        }),
        webLots,
      );
      assert.deepEqual(find(find(tree, 'dhm-toggle'), 'span').map((part) => textOf(part).trim()), summaryText(t, totals));
    }
  }
});

test('실시간 활동이 웹과 같다 — 종류 · 장소 · 덧붙임 · 「방금」, 빈 목록', () => {
  for (const locale of LOCALES) {
    const t = homeCopyFor(locale);
    const { tree } = webCard(locale, map, { expanded: true, nowAt: now });
    const rows = find(tree, 'dhm-fd').map((row) => ({
      kind: textOf(find([row], 'strong')[0]),
      place: textOf(find([row], 'b')[0]),
      sub: find([row], 'small').map(textOf).join(''),
      time: textOf(find([row], 'time')[0]),
    }));
    assert.deepEqual(map.feed.map((item) => feedRow(t, item, now)), rows);
    assert.equal(rows[0].time, t['map.now']);
    assert.equal(textOf(find(tree, 'dhm-foot')[0]), t['mapTerm.openCleaning']);
    const empty = webCard(locale, sample({ feed: [] }), { expanded: true });
    assert.equal(textOf(find(empty.tree, 'dhm-empty')[0]), t['map.feedEmpty']);
  }
});

test('건물 상세가 웹과 같다 — 층 · 숫자 · 방 · 일정 · 정비 · 갈 곳', () => {
  for (const locale of LOCALES) {
    const t = homeCopyFor(locale);
    for (const b of map.buildings) {
      const { tree } = webCard(locale, map, { selected: b.property });
      const [detail] = find(tree, 'dhm-bd');
      assert.equal(textOf(find([detail], 'dhm-bh')[0]), b.label + floorsText(t, b));
      const stats = find([detail], 'dhm-bst')[0];
      assert.equal(textOf(stats), `${t['map.statIn']}${b.checkIns}${t['map.statOut']}${b.checkOuts}${t['mapTerm.vacant']}${b.empty}${t['mapTerm.occupancy']}${occupancyText(b.rooms.length, b.empty)}`);
      assert.equal(textOf(find([detail], 'dhm-lg')[0]), t['map.legStay'] + t['map.legIn'] + t['mapTerm.inProgress'] + t['mapTerm.vacant']);
      assert.deepEqual(find([detail], 'dhm-rm').map((room) => [textOf(room), String(room.props.className).split(' ')[1]]), b.rooms.map((room) => [room.label, room.state]));
      const plans = find(find([detail], 'dhm-tl'), 'li').map((row) => ({
        tone: find([row], 'i')[0].props.className,
        label: textOf(find([row], 'span')[0]),
        rooms: textOf(find([row], 'em')[0]),
      }));
      assert.deepEqual(plansOf(t, b), plans);
      const heads = find([detail], 'dhm-sec').map(textOf);
      assert.ok(heads.some((head) => head.startsWith(t['map.schedule'])));
      assert.equal(heads.includes(`${t['mapTerm.cleaning']}${b.cleanDone} / ${b.cleanTotal}`), b.cleanTotal > 0);
      assert.deepEqual([textOf(find([detail], 'dhm-go')[0]), textOf(find([detail], 'dhm-ln')[0]), textOf(find([detail], 'dhm-back')[0])], [t['map.openCal'], t['mapTerm.openCleaning'], t['map.back']]);
    }
  }
});

test('바뀐 건물만 한 번 움직인다 — 고르는 규칙이 웹과 같다', () => {
  const next = sample({
    buildings: map.buildings.map((b) => (b.property === 'Quiet' ? { ...b, empty: 1 } : b.property === 'Wide' ? { ...b, cleanDone: 1 } : { ...b })),
    feed: [feedItem('new', { property: 'House2', place: 'House2' }), ...map.feed],
  });
  const { set } = webCard('ko', next, { prev: { buildings: map.buildings, feed: map.feed } });
  const mine = mapChanges(map, next);
  assert.deepEqual(new Set(mine.buildings), new Set((set.pulses as Map<string, number>).keys()));
  assert.deepEqual(new Set(mine.feed), set.fresh);
  assert.deepEqual([...mine.buildings].sort(), ['House2', 'Quiet', 'Wide']);
  // 같은 자료를 다시 읽은 것 · 새로 생긴 건물은 움직이지 않는다.
  assert.deepEqual(mapChanges(map, sample()), { buildings: [], feed: [] });
  assert.deepEqual(mapChanges(sample({ buildings: [], feed: [] }), sample({ feed: [] })).buildings, []);
});

test('가동률 — 웹의 백분율 글자와 같다. 방이 없으면 줄표', () => {
  for (const locale of LOCALES) {
    const web = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 });
    for (let rooms = 1; rooms <= 240; rooms += 1) for (let empty = 0; empty <= rooms; empty += 1) assert.equal(occupancyText(rooms, empty), web.format((rooms - empty) / rooms), `${rooms}/${empty}`);
  }
  assert.equal(occupancyText(0, 0), '—');
});

test('배치 — 카드 폭의 경계가 웹 CSS 와 같다', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../../../../../../src/components/admin/dashboard-building-map.css', import.meta.url), 'utf8');
  assert.deepEqual([...css.matchAll(/@container\(max-width:(\d+)px\)/g)].map(([, width]) => Number(width)), [880, 820, 520]);
  assert.deepEqual([mapShape(880).columns, mapShape(881).columns], [2, 4]);
  assert.deepEqual([mapShape(939).compact, mapShape(940).compact], [true, false]);
  assert.deepEqual([mapShape(820).split, mapShape(821).split], [false, true]);
  assert.deepEqual([mapShape(520).boxed, mapShape(521).boxed], [true, false]);
  // 방 칸 — 좁으면 네 칸, 넓으면 56 이상으로 들어가는 만큼(웹 `auto-fill, minmax(56px, 1fr)`).
  assert.equal(roomColumns(mapShape(350)), 4);
  assert.equal(roomColumns(mapShape(600)), Math.floor((600 - 28 + 6) / 62));
  assert.equal(roomColumns(mapShape(1000)), Math.floor(((1000 - 48 - 24) * 0.6 + 6) / 62));
});

test('펼친 자리로 옮기기 — 다 보이면 그대로, 아래로 넘치면 필요한 만큼만, 길면 머리부터', () => {
  const box = (top: number, height: number) => revealOffset({ top, height, offset: 1000, viewport: 600 });
  assert.equal(box(100, 300), null);
  assert.equal(box(500, 300), 1000 + 500 + 300 + 20 - 600);
  assert.equal(box(500, 900), 1000 + 500 - 20);
  assert.equal(box(-200, 100), 1000 - 200 - 20);
  assert.equal(revealOffset({ top: -30, height: 10, offset: 5, viewport: 600 }), 0);
});

test('읽기 — 건물 하나라도 모양이 틀리면 전체가 오류, 모르는 종류의 소식은 그 줄만 뺀다', () => {
  assert.deepEqual(parseBuildingMap(map), { serverNow: map.serverNow, buildings: map.buildings, feed: map.feed });
  assert.deepEqual(parseBuildingMap({ ...map, buildings: [], feed: [] }), { serverNow: map.serverNow, buildings: [], feed: [] });
  assert.equal(parseBuildingMap({ ...map, feed: [{ ...feedItem('x'), kind: 'party' }, feedItem('y')] })?.feed.length, 1);
  for (const wrong of [
    null,
    {},
    { ...map, serverNow: 'soon' },
    { ...map, buildings: undefined },
    { ...map, feed: 'x' },
    { ...map, buildings: [building('A'), { ...building('B'), empty: -1 }] },
    { ...map, buildings: [{ ...building('A'), rooms: [{ label: '101', state: 'haunted' }] }] },
    { ...map, buildings: [{ ...building('A'), cleanLeft: null }] },
    { ...map, buildings: [{ ...building(''), property: '' }] },
  ]) {
    assert.equal(parseBuildingMap(wrong), null);
  }
});

test('칸의 폭 — 실제 폭이 잰 폭보다 1 작아도 한 줄에 두 · 네 칸이 들어가고, 남는 자리는 눈에 띄지 않는다', () => {
  const fits = (measured: number, real: number) => {
    const shape = mapShape(measured);
    const { padding, gap } = gridOf(shape);
    const used = lotWidth(shape, 8) * shape.columns + gap * (shape.columns - 1);
    const free = real - padding * 2 - used;
    assert.ok(free >= 0 && free <= 1.5, `${measured} / ${real}: ${free}`);
    assert.equal(lotWidth(shape, 1), measured - padding * 2);
  };
  for (let width = 280; width <= 1400; width += 0.5) {
    fits(width, width);
    fits(width, width - 1);
  }
  // 1290px · 450dpi · 좌우 20 — 잰 폭은 화소에 맞춰 커지고, 줄바꿈은 실제 폭으로 정해진다.
  fits(418.844, 418.667);
  for (const dpi of [320, 420, 440, 450, 480, 560]) {
    const pixel = 160 / dpi;
    for (let px = 720; px <= 2560; px += 1) {
      const real = px * pixel - 40 - 2;
      if (real >= 280) fits(Math.ceil(real / pixel) * pixel, real);
    }
  }
});

test('고른 건물 — 새 자료에 없으면 비운다. 다시 와도 저절로 열리지 않는다', () => {
  const [building] = sample().buildings;
  assert.equal(keepSelected(building.property, [building]), building.property);
  const gone = keepSelected(building.property, []);
  assert.equal(gone, null);
  assert.equal(keepSelected(gone, [building]), null);
});
