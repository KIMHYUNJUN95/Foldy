import { expect, it, vi } from "vitest";
import { startCaptureAttempt } from "@/lib/attendance-capture";

it.each(["permission", "play"])("종료 뒤 %s 응답이 와도 카메라와 스캔을 멈춘다", async stage => {
  const stop = vi.fn();
  const scan = vi.fn();
  const stream = { getTracks: () => [{ stop }] } as unknown as MediaStream;
  const camera = startCaptureAttempt(Promise.resolve(1), vi.fn());
  const done = camera.open(async () => stream, async () => {}, scan);
  if (stage === "play") await Promise.resolve();
  camera.stop();
  await done;
  expect(stop).toHaveBeenCalledTimes(1);
  expect(scan).not.toHaveBeenCalled();
});

it("재시도하면 이전 위치 결과가 늦게 도착해도 새 요청만 사용한다", async () => {
  const update = vi.fn();
  let finish!: (value: number) => void;
  const previous = startCaptureAttempt(new Promise<number>(resolve => { finish = resolve; }), update);
  previous.stop();
  const current = startCaptureAttempt(Promise.resolve(2), update);
  finish(1);
  expect(await current.gps).toBe(2);
  expect(update.mock.calls).toEqual([[2]]);
});
