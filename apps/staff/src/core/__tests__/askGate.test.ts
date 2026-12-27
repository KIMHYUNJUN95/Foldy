import assert from 'node:assert/strict';
import test from 'node:test';

import { createAskGate, sameTarget } from '../askGate.ts';

function setup(staleMs = Infinity) {
  let now = 0;
  const shown: ((yes: boolean) => void)[] = [];
  const gate = createAskGate({ now: () => now, staleMs });
  return {
    gate,
    shown,
    ask: () => gate.ask((answer) => shown.push(answer)),
    tell: (key: string) => gate.tell(key, (done) => shown.push(done)),
    at: (ms: number) => (now = ms),
  };
}

test('확인 창: 답은 한 번만 — 단추 뒤에 닫힘 신호가 또 와도 앞의 답이 남는다', async () => {
  const { gate, shown, ask } = setup();
  const answer = ask();
  assert.equal(gate.isOpen(), true);
  shown[0](true);
  shown[0](false);
  assert.equal(await answer, true);
  assert.equal(gate.isOpen(), false);
});

test('확인 창: 바깥을 누르거나 뒤로 닫으면 취소다', async () => {
  const { shown, ask } = setup();
  const answer = ask();
  shown[0](false);
  assert.equal(await answer, false);
});

test('확인 창: 두 개가 동시에 뜨지 않는다 — 빠르게 두 번 눌러도 하나, 두 번째는 취소로 끝난다', async () => {
  const { shown, ask } = setup();
  const first = ask();
  const second = ask();
  assert.equal(shown.length, 1);
  assert.equal(await second, false);
  shown[0](true);
  assert.equal(await first, true);
});

test('확인 창: 답이 영영 오지 않은 창(Android 가 화면을 새로 만든 경우)이 다음 확인을 막지 않는다', async () => {
  const { gate, shown, ask, at } = setup(1000);
  const lost = ask();
  at(500);
  assert.equal(await ask(), false);
  at(1500);
  const next = ask();
  assert.equal(await lost, false);
  assert.equal(shown.length, 2);
  // 버려진 창의 늦은 답은 새 창의 답이 되지 않는다.
  shown[0](true);
  assert.equal(gate.isOpen(), true);
  shown[1](false);
  assert.equal(await next, false);
});

test('확인 창: 띄우다 실패하면 취소이고 다음 확인을 막지 않는다', async () => {
  const { gate } = setup();
  assert.equal(
    await gate.ask(() => {
      throw new Error('no window');
    }),
    false,
  );
  assert.equal(gate.isOpen(), false);
});

test('확인 창: 앱이 뒤에 있으면 띄우지 않고 바로 취소 — 돌아온 뒤에도 뜨지 않고, 다음 확인은 된다', async () => {
  const { gate, shown, ask } = setup();
  gate.follow('background');
  assert.equal(await ask(), false);
  assert.equal(gate.isOpen(), false);
  gate.follow('active');
  assert.equal(shown.length, 0);
  const next = ask();
  shown[0](true);
  assert.equal(await next, true);
});

test('안내 창: 앱이 뒤에 있으면 돌아온 뒤에 띄운다. 같은 안내가 쌓였으면 한 번만', () => {
  const { gate, shown, tell } = setup();
  gate.follow('background');
  tell('a');
  tell('a');
  assert.equal(shown.length, 0);
  assert.equal(gate.isOpen(), false);
  gate.follow('active');
  assert.equal(shown.length, 1);
  shown[0](true);
  assert.equal(shown.length, 1);
  assert.equal(gate.isOpen(), false);
});

test('안내 창: 확인이 떠 있으면 밀어내지도 버려지지도 않고, 답한 뒤 차례로 뜬다', async () => {
  // Android 의 1초 규칙이 지났어도 안내는 확인을 밀어내지 않는다.
  const { shown, ask, tell, at } = setup(1000);
  const answer = ask();
  at(5000);
  tell('a');
  tell('b');
  assert.equal(shown.length, 1);
  shown[0](true);
  assert.equal(await answer, true);
  assert.equal(shown.length, 2);
  shown[1](true);
  assert.equal(shown.length, 3);
});

test('확인 창: 띄우자마자 앱이 뒤로 가 창을 잃었으면 돌아왔을 때 문이 풀린다 — 늦은 「예」는 치지 않는다', async () => {
  const { gate, shown, ask, at } = setup();
  const lost = ask();
  at(100);
  gate.follow('background');
  at(60_000);
  gate.follow('active');
  assert.equal(await lost, false);
  assert.equal(gate.isOpen(), false);
  const next = ask();
  shown[0](true);
  assert.equal(gate.isOpen(), true);
  shown[1](true);
  assert.equal(await next, true);
});

test('확인 창: 띄우자마자 알림 센터만 내렸다 올리면(inactive) 창은 그대로다 — 「예」가 먹는다', async () => {
  const { gate, shown, ask, at } = setup();
  const answer = ask();
  at(100);
  gate.follow('inactive');
  assert.equal(await gate.ask(() => assert.fail('뒤에 있을 때는 띄우지 않는다')), false);
  at(5000);
  gate.follow('active');
  assert.equal(gate.isOpen(), true);
  shown[0](true);
  shown[0](true);
  assert.equal(await answer, true);
});

test('확인 창: 0.5초는 앞을 떠난 때부터 잰다 — inactive 를 오래 거쳐 뒤로 가도 창을 잃은 것으로 본다', async () => {
  const { gate, shown, ask, at } = setup();
  const lost = ask();
  at(100);
  gate.follow('inactive');
  at(3000);
  gate.follow('background');
  at(9000);
  gate.follow('inactive');
  assert.equal(gate.isOpen(), true);
  gate.follow('active');
  assert.equal(await lost, false);
  shown[0](true);
  assert.equal(gate.isOpen(), false);
});

test('안내 창: 로그아웃 · 회사 바꾸기 때 기다리던 안내는 버린다. 떠 있는 창은 그대로', async () => {
  const { gate, shown, ask, tell } = setup();
  const answer = ask();
  tell('a');
  gate.forget();
  assert.equal(gate.isOpen(), true);
  shown[0](true);
  assert.equal(await answer, true);
  assert.equal(shown.length, 1);
  tell('a');
  assert.equal(shown.length, 2);
});

test('확인 창: 떠 있던 창은 앱을 나갔다 와도 그대로다 — 답은 한 번만 쓰인다', async () => {
  const { gate, shown, ask, at } = setup();
  const answer = ask();
  at(3000);
  gate.follow('background');
  gate.follow('active');
  assert.equal(gate.isOpen(), true);
  assert.equal(await ask(), false);
  shown[0](true);
  shown[0](true);
  assert.equal(await answer, true);
});

test('안내 창: 띄우다 실패해도 다음 안내와 확인을 막지 않는다', () => {
  const { gate, shown, tell } = setup();
  gate.tell('x', () => {
    throw new Error('no window');
  });
  tell('a');
  assert.equal(shown.length, 1);
});

test('확인 창: 묻는 사이 대상이 바뀌었거나 화면이 사라졌으면 「예」여도 하지 않는다', () => {
  assert.equal(sameTarget('a', 'a'), true);
  assert.equal(sameTarget('a', 'b'), false);
  assert.equal(sameTarget('a', null), false);
  assert.equal(sameTarget(null, null), false);
});
