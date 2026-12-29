import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { AppHomeActivity, AppHomeCleaningTask } from '../../core/contract';
import { LOCALES, homeCopyFor } from '../../i18n/copy';
import { activityText, clockView, elapsedText, homeLayout, quickColumns, supportText, taskText } from '../view';

/** 웹 홈이 실제로 쓰는 코드 — 앱의 형 검사는 웹 소스를 보지 않으므로 쓰는 만큼만 적는다. */
type WebDictionary = {
  cleaning: { taskOptions: Record<string, string>; taskUnknown: string };
  mobile: { homeActivityWhat: Record<string, unknown> };
};
const web = (path: string) => import(new URL(`../../../../../src/lib/${path}`, import.meta.url).href);
const { resolveCleaningTaskLabel } = (await web('dashboard-format.ts')) as { resolveCleaningTaskLabel: (raw: string | null, options: Record<string, string>, unknown: string) => string };
const { getActivityWhat } = (await web('home-activity.ts')) as { getActivityWhat: (type: string, copy: Record<string, unknown>, raw?: string | null, label?: string) => string };
const { dictionaries } = (await web('i18n.ts')) as { dictionaries: Record<(typeof LOCALES)[number], WebDictionary> };

test('배치 — 폭 600 부터 두 칸, 1000×600 부터 왼쪽 업무 · 오른쪽 기록(웹 home-screen.css 와 같은 경계)', () => {
  assert.equal(homeLayout(599, 900), 'phone');
  assert.equal(homeLayout(600, 900), 'fold');
  assert.equal(homeLayout(999, 900), 'fold');
  assert.equal(homeLayout(1000, 600), 'tablet');
  // 가로로 눕힌 폰 — 넓어도 낮으면 두 칸까지만.
  assert.equal(homeLayout(1000, 599), 'fold');
});

test('경과 시간 — 한 시간 전에는 분:초, 그 뒤로는 시:분:초. 시작이 앞날이어도 음수가 없다', () => {
  const at = Date.parse('2026-12-29T00:00:00Z');
  assert.equal(elapsedText('2026-12-29T00:00:00Z', at + 65_999), '01:05');
  assert.equal(elapsedText('2026-12-29T00:00:00Z', at + 3_600_000), '1:00:00');
  assert.equal(elapsedText('2026-12-29T00:00:00Z', at + 10 * 3_600_000 + 61_000), '10:01:01');
  assert.equal(elapsedText('2026-12-29T00:00:00Z', at - 5_000), '00:00');
  assert.equal(elapsedText('oops', at), '00:00');
});

/** 서버의 `cleaningTaskOf` 를 거친 값과 웹이 보는 저장된 글자. */
const TASKS: [AppHomeCleaningTask, string | null][] = [
  [{ key: 'checkout' }, 'checkout'],
  [{ key: 'long_stay' }, 'long_stay'],
  [{ key: 'made_up_next_year' }, 'made_up_next_year'],
  [{ text: 'Deep clean' }, 'Deep clean'],
  [null, null],
];

test('청소 종류 · 오늘 기록의 글이 웹 홈과 같다(세 언어)', () => {
  for (const locale of LOCALES) {
    const t = homeCopyFor(locale);
    const text = dictionaries[locale];
    for (const [task, raw] of TASKS) {
      const label = resolveCleaningTaskLabel(raw, text.cleaning.taskOptions, text.cleaning.taskUnknown);
      assert.equal(taskText(t, task), label);
      assert.equal(activityText(t, { type: 'cleaning_completed', task }), getActivityWhat('cleaning_completed', text.mobile.homeActivityWhat, raw, label));
    }
    for (const type of ['lost_item_reported', 'maintenance_reported', 'order_requested', 'linen_returned'] satisfies AppHomeActivity['type'][]) {
      assert.equal(activityText(t, { type, task: null }), getActivityWhat(type, text.mobile.homeActivityWhat));
    }
  }
});

test('지원 접근 요청 — 이름이 없으면 운영팀, 둘 이상이면 나머지는 수로', () => {
  const t = homeCopyFor('ko');
  const one = supportText(t, { count: 1, operatorName: null, reason: '{hours} 확인', durationHours: 4, href: '/x' });
  // 이유에 든 중괄호를 자리표시로 읽지 않는다.
  assert.deepEqual(one, { text: 'Foldy 지원 접근 요청 · Foldy 운영팀 · {hours} 확인 (4시간)', more: '' });
  // 나머지 수는 따로 — 긴 이유에 밀려 잘리지 않게.
  assert.deepEqual(supportText(t, { count: 3, operatorName: '가', reason: '나', durationHours: 1, href: '/x' }), { text: 'Foldy 지원 접근 요청 · 가 · 나 (1시간)', more: '외 2건' });
});

test('출근 칸 — 근무 중이면 출근 시각이 없어도 「아직 출근 전」이라고 하지 않고, 못 읽으면 상태를 말하지 않는다', () => {
  for (const locale of LOCALES) {
    const t = homeCopyFor(locale);
    const open = { state: 'working', clockInAt: null, clockInTimeLabel: '—', siteName: 'Front' } as const;
    assert.deepEqual(clockView(t, { status: 'ok', data: open }), { status: t.clockWorking, title: t.clockOpenTitle, sub: t.clockOpenSub, cta: t.clockOpenCta });
    assert.equal(clockView(t, { status: 'ok', data: { ...open, state: 'on_break' } }).status, t.clockOnBreak);
    assert.deepEqual(clockView(t, { status: 'empty' }), { status: t.clockBefore, title: t.clockIdleTitle, sub: t.clockIdleSub, cta: t.clockIn });
    assert.deepEqual(clockView(t, { status: 'error' }), { status: '', title: t.loadError, sub: '', cta: t.clockOpenCta });
  }
});

test('빠른 실행 — 이름이 한 줄에 들어갈 때만 네 칸, 아니면 두 칸씩', () => {
  // 폰 360 · 390 은 네 칸(웹과 같다). 600dp · 700dp 의 반쪽 칸(205 · 255)은 그림이 붙는다 → 두 칸.
  for (const row of [320, 350]) assert.equal(quickColumns(row, 13, 1), 4);
  for (const row of [205, 255]) assert.equal(quickColumns(row, 12, 1), 2);
  assert.equal(quickColumns(322, 12, 1), 4);
  // 글자를 키우면 폰도 두 칸씩. 1.35 를 넘는 배율은 앱이 1.35 에서 멈춘다.
  assert.equal(quickColumns(350, 13, 1.35), 2);
  assert.equal(quickColumns(420, 12, 3), quickColumns(420, 12, 1.35));
});
