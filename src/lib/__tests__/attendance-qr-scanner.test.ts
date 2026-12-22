import { afterEach, expect, it, vi } from "vitest";
import { scanDimensions, startQrScanner } from "@/components/attendance/qr-scanner";

vi.mock("jsqr", () => ({ default: () => ({ data: "fallback" }) }));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("keeps the aspect ratio, caps either orientation and never upscales", () => {
  expect(scanDimensions(1920, 1080)).toEqual([640, 360]);
  expect(scanDimensions(720, 1280)).toEqual([360, 640]);
  expect(scanDimensions(320, 240)).toEqual([320, 240]);
});

function setup(videoWidth = 1280, videoHeight = 720) {
  vi.useFakeTimers();
  vi.stubGlobal("document", { hidden: false });
  const worker = { postMessage: vi.fn(), terminate: vi.fn(), onmessage: vi.fn(), onerror: vi.fn() };
  vi.stubGlobal("Worker", class { constructor() { return worker; } });
  const video = { currentTime: 0, videoWidth, videoHeight, readyState: 3 };
  const drawImage = vi.fn();
  const canvas = { getContext: () => ({ drawImage, getImageData: () => ({ data: new Uint8ClampedArray(4) }) }) };
  const onCode = vi.fn();
  const stop = startQrScanner(video as HTMLVideoElement, canvas as unknown as HTMLCanvasElement, onCode, vi.fn());
  vi.advanceTimersByTime(0);
  return { worker, video, onCode, stop, drawImage };
}

it("allows one in-flight frame, skips duplicates and ignores stale results", () => {
  const { worker, video, stop, onCode, drawImage } = setup();
  vi.advanceTimersByTime(400);
  expect(worker.postMessage).toHaveBeenCalledTimes(1);
  worker.onmessage({ data: null });
  vi.advanceTimersByTime(100);
  expect(drawImage).toHaveBeenCalledTimes(1);
  video.currentTime++;
  vi.advanceTimersByTime(100);
  expect(drawImage).toHaveBeenCalledTimes(2);
  stop();
  worker.onmessage({ data: "late" });
  expect(onCode).not.toHaveBeenCalled();
  expect(worker.terminate).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it("retries locally after a stalled worker", async () => {
  const { worker, onCode, stop } = setup();
  await vi.advanceTimersByTimeAsync(2100);
  await vi.dynamicImportSettled();
  worker.onmessage({ data: "stale" });
  expect(onCode.mock.calls).toEqual([["fallback"]]);
  stop();
});

it.each([
  [1280, 720, 640, 360, 320, 180],
  [721, 1281, 360, 640, 180, 320],
  [320, 240, 320, 240, 0, 0],
])("alternates full and native center samples on %i x %i", (vw, vh, w, h, x, y) => {
  const { worker, video, stop, drawImage } = setup(vw, vh);
  for (let i = 0; i < 2; i++) {
    worker.onmessage({ data: null });
    video.currentTime++;
    vi.advanceTimersByTime(100);
  }
  const full = [video, 0, 0, w, h];
  const center = [video, x, y, w, h, 0, 0, w, h];
  expect(drawImage.mock.calls).toEqual([full, x || y ? center : full, full]);
  stop();
});

it("keeps the requested crop when a worker fails and drops its late reply", async () => {
  const { worker, video, onCode, stop, drawImage } = setup();
  worker.onmessage({ data: null });
  video.currentTime++;
  vi.advanceTimersByTime(100);
  worker.onerror();
  worker.onmessage({ data: "late" });
  await vi.advanceTimersByTimeAsync(100);
  await vi.dynamicImportSettled();
  expect(drawImage.mock.calls[2]).toEqual([video, 320, 180, 640, 360, 0, 0, 640, 360]);
  expect(onCode.mock.calls).toEqual([["fallback"]]);
  stop();
});
