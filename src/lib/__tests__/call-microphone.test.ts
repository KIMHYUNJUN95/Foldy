// 통화가 끝난 뒤 늦게 허락된 마이크 — 켜진 채 남지 않는다(docs/product/46 §5).
import { describe, expect, it, vi } from "vitest";

import { holdMicrophone } from "@/lib/checkin/call-microphone";

const track = () => ({ stop: vi.fn() });

describe("통화 마이크", () => {
  it("통화가 끝난 뒤 허락되면 바로 끄고, 방에 싣지 않는다", async () => {
    const mic = track();
    let allow: (tracks: unknown[]) => void = () => {};
    const local = { createTracks: () => new Promise<never[]>((resolve) => (allow = resolve as never)) };
    const release = holdMicrophone(local);
    const opening = local.createTracks();
    release();
    allow([mic]);
    await expect(opening).rejects.toThrow();
    expect(mic.stop).toHaveBeenCalledTimes(1);
  });

  it("허락됐지만 아직 방에 실리지 않은 마이크도 끝날 때 끈다", async () => {
    const mic = track();
    const local = { createTracks: async () => [mic] as never[] };
    const release = holdMicrophone(local);
    await expect(local.createTracks()).resolves.toEqual([mic]);
    expect(mic.stop).not.toHaveBeenCalled();
    release();
    expect(mic.stop).toHaveBeenCalledTimes(1);
  });

  it("거절은 그대로 알린다", async () => {
    const local = { createTracks: async (): Promise<never[]> => Promise.reject(new Error("NotAllowedError")) };
    holdMicrophone(local);
    await expect(local.createTracks()).rejects.toThrow("NotAllowedError");
  });
});
