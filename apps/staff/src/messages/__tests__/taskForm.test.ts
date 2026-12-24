import assert from 'node:assert/strict';
import test from 'node:test';

import { TASK_RESEND_SAFE_MS } from '../assist.ts';
import { taskFresh, taskPress, taskSettle, taskStart, taskView } from '../taskForm.ts';

const T0 = 1_000_000;

test('새 양식: 고칠 수 있고 단추는 만들기 — 누르면 보내고 처음 보낸 시각을 적는다', () => {
  const form = taskStart('id-1');
  assert.deepEqual(taskView(form, T0), { locked: false, button: 'create', notice: null });
  const pressed = taskPress(form, T0);
  assert.equal(pressed.send, true);
  assert.deepEqual(pressed.form, { id: 'id-1', firstSentAt: T0, phase: 'sending' });
  assert.deepEqual(taskView(pressed.form, T0), { locked: true, button: 'creating', notice: null });
});

test('보내는 중에 또 눌러도 한 번만 보낸다 — 상태도 그대로(단추가 다시 켜지지 않는다)', () => {
  const sending = taskPress(taskStart('id-1'), T0).form;
  const again = taskPress(sending, T0 + 5);
  assert.equal(again.send, false);
  assert.equal(again.form, sending);
  // 겹친 호출이 `busy` · `dropped` 로 돌아와도 보내는 중을 풀지 않는다.
  assert.equal(taskSettle(sending, 'ignored'), sending);
});

test('결과를 모르면 내용 · 종류를 잠그고 같은 id 로 다시 시도만 — 처음 보낸 시각은 그대로', () => {
  const unknown = taskSettle(taskPress(taskStart('id-1'), T0).form, 'unknown');
  assert.deepEqual(unknown, { id: 'id-1', firstSentAt: T0, phase: 'unknown' });
  assert.deepEqual(taskView(unknown, T0 + 60_000), { locked: true, button: 'retry', notice: 'unknown' });
  const retry = taskPress(unknown, T0 + 60_000);
  assert.equal(retry.send, true);
  assert.deepEqual(retry.form, { id: 'id-1', firstSentAt: T0, phase: 'sending' });
});

test('결과를 모른 채 10분이 지나면 다시 보내지 않는다 — 확인 안내와 새 양식 단추', () => {
  const unknown = taskSettle(taskPress(taskStart('id-1'), T0).form, 'unknown');
  const late = T0 + TASK_RESEND_SAFE_MS;
  assert.deepEqual(taskView(unknown, late), { locked: true, button: 'fresh', notice: 'check' });
  // 화면이 아직 「다시 시도」를 그리고 있을 때 눌러도, 누르는 순간 다시 판정해 보내지 않는다.
  const pressed = taskPress(unknown, late);
  assert.equal(pressed.send, false);
  assert.equal(pressed.form.id, 'id-1');
  assert.equal(pressed.form.phase, 'unknown');
  // 10분 직전에는 아직 같은 id 로 보낸다.
  assert.equal(taskPress(unknown, late - 1).send, true);
});

test('새 양식으로: 그때만 새 id — 확인이 필요한 상태에서만 바뀐다', () => {
  const unknown = taskSettle(taskPress(taskStart('id-1'), T0).form, 'unknown');
  assert.equal(taskFresh(unknown, T0 + 1, 'id-2'), unknown, '아직 같은 id 로 다시 보낼 수 있으면 새 id 를 만들지 않는다');
  assert.deepEqual(taskFresh(unknown, T0 + TASK_RESEND_SAFE_MS, 'id-2'), { id: 'id-2', firstSentAt: null, phase: 'editing' });
  const sending = taskPress(taskStart('id-1'), T0).form;
  assert.equal(taskFresh(sending, T0 + TASK_RESEND_SAFE_MS * 2, 'id-2'), sending);
});

test('task_conflict 뒤에도 바로 새 id 를 만들지 않는다 — 확인 안내를 거친다', () => {
  const conflict = taskSettle(taskPress(taskStart('id-1'), T0).form, 'conflict');
  assert.deepEqual(conflict, { id: 'id-1', firstSentAt: T0, phase: 'conflict' });
  assert.deepEqual(taskView(conflict, T0 + 1), { locked: true, button: 'fresh', notice: 'conflict' });
  const pressed = taskPress(conflict, T0 + 1);
  assert.equal(pressed.send, false);
  assert.equal(pressed.form, conflict);
  assert.deepEqual(taskFresh(conflict, T0 + 1, 'id-2'), { id: 'id-2', firstSentAt: null, phase: 'editing' });
});

test('분명한 거절(입력 오류 등)은 고쳐서 같은 id 로 다시 — 만들어진 것이 없다', () => {
  const refused = taskSettle(taskPress(taskStart('id-1'), T0).form, 'refused');
  assert.deepEqual(refused, { id: 'id-1', firstSentAt: null, phase: 'editing' });
  assert.deepEqual(taskView(refused, T0 + TASK_RESEND_SAFE_MS * 3), { locked: false, button: 'create', notice: null });
});

test('보내는 중이 아닌 양식에 늦은 결과가 와도 상태를 바꾸지 않는다', () => {
  const fresh = taskStart('id-2');
  assert.equal(taskSettle(fresh, 'unknown'), fresh);
  assert.equal(taskSettle(fresh, 'conflict'), fresh);
});
