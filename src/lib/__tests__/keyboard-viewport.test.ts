import { expect, it } from "vitest";
import { keyboardViewport, observeIOSKeyboard } from "@/lib/keyboard-viewport";

it("웹 높이가 그대로인 iOS에서 키보드 높이를 한 번만 뺀다", () => {
  for (const height of [932, 780, 612]) {
    expect(keyboardViewport(932, { height, scale: 1, offsetTop: 0 }, 320)).toEqual({ top: 0, bottom: 612 });
  }
});

it("확대와 화면 밀림을 구분하고 키보드를 내리면 복원한다", () => {
  expect(keyboardViewport(800, { height: 400, scale: 2, offsetTop: 50 }, 0)).toEqual({ top: 0, bottom: 800 });
  expect(keyboardViewport(800, { height: 500, scale: 1, offsetTop: 90 }, 300)).toEqual({ top: 90, bottom: 590 });
});

it("분할 화면은 부모와 겹치는 부분만 쓴다", () => {
  expect(keyboardViewport(800, { height: 800, scale: 1, offsetTop: 0 }, 300, 100, 620)).toEqual({ top: 0, bottom: 400 });
});

it("Capacitor가 보내는 표시·높이 변경·닫기와 구독 해제를 처리한다", () => {
  const host = new EventTarget();
  const heights: number[] = [];
  const stop = observeIOSKeyboard(host, value => heights.push(value));
  const send = (type: string, keyboardHeight?: number) => host.dispatchEvent(Object.assign(new Event(type), { keyboardHeight }));
  send("keyboardWillShow", 310);
  send("keyboardDidShow", 310);
  send("keyboardDidShow", 345);
  send("keyboardWillShow", Number.NaN);
  send("keyboardWillHide");
  send("keyboardDidHide");
  send("keyboardDidShow", 345);
  send("keyboardDidHide");
  stop();
  send("keyboardWillShow", 333);
  expect(heights).toEqual([310, 345, 0, 345, 0]);
});
