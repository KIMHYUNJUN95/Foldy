import { afterEach, describe, expect, it } from "vitest";

import {
  beds24EnvTokenAdopted,
  invalidateBeds24EnvAdoptCache,
  setBeds24EnvAdoptLookupForTests,
} from "@/lib/beds24/env-adopt-guard";

/**
 * 세 번째 수정 · 작은 1 — 확인이 도는 사이 지우기(연결 · adopt)가 끼면 그 확인 결과(옛 값)를 기억하지 않는다.
 * 안 그러면 「연결 없음」이 60초 남아 그동안 env 토큰이 연결과 같은 계정을 따로 쓴다.
 */
const HOME = "aaaaaaaa-0000-4000-8000-000000000001";

afterEach(() => setBeds24EnvAdoptLookupForTests(null));

describe("env adopt 확인 기억 — 세대 번호", () => {
  it("확인 도중 지우기가 끼면 그 결과는 기억하지 않는다 → 다음 확인이 다시 읽는다", async () => {
    let connected = false;
    let calls = 0;
    let release: () => void = () => undefined;
    setBeds24EnvAdoptLookupForTests(async () => {
      calls += 1;
      const seen = connected;
      if (calls === 1) await new Promise<void>((resolve) => (release = resolve));
      return seen;
    });
    const first = beds24EnvTokenAdopted(HOME);
    await Promise.resolve();
    connected = true;
    invalidateBeds24EnvAdoptCache();
    release();
    expect(await first).toBe(false);
    expect(await beds24EnvTokenAdopted(HOME)).toBe(true);
    expect(calls).toBe(2);
  });

  it("지우기가 없으면 60초 기억한다(다시 읽지 않음)", async () => {
    let calls = 0;
    setBeds24EnvAdoptLookupForTests(async () => {
      calls += 1;
      return false;
    });
    expect(await beds24EnvTokenAdopted(HOME)).toBe(false);
    expect(await beds24EnvTokenAdopted(HOME)).toBe(false);
    expect(calls).toBe(1);
  });
});
