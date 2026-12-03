import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/service", () => ({
  getSupabaseServiceClient: () => {
    throw new Error("no env in tests");
  },
}));
vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({
  after: () => {
    throw new Error("outside request scope");
  },
}));

import { withBeds24Credential } from "@/lib/beds24/credential-context";
import {
  BEDS24_FETCH_TIMEOUT_MS,
  beds24ConnectionPausedUntil,
  beds24Fetch,
  clearBeds24ConnectionPause,
  runAsBeds24Env,
  withBeds24Timeout,
} from "@/lib/beds24/credit-ledger";
import { invalidateBeds24EnvAdoptCache, setBeds24EnvAdoptLookupForTests } from "@/lib/beds24/env-adopt-guard";
import { resetPlatformHomeWarningForTests } from "@/lib/platform-home";

const URL_ = "https://beds24.example/api/v2/bookings";

function credential(integrationId: string) {
  return {
    organizationId: `org-${integrationId}`,
    integrationId,
    baseUrl: "https://beds24.example/api/v2",
    resolveToken: async () => ({ ok: true as const, token: "t" }),
  };
}

/** env 경로 호출은 기본 회사 이름으로만 나간다(마지막 문). */
const HOME = { organizationId: "aaaaaaaa-0000-4000-8000-0000000000a1" };
const savedHome = process.env.PLATFORM_HOME_ORGANIZATION_ID;
const savedLegacy = process.env.AUTOMATION_ENV_CHANNELS_ORG_ID;
/** 기본 회사 env 경로 — 이제 hint 가 아니라 env 범위(runAsBeds24Env)로만 나간다(마지막 수정 1a). */
const asHome = <T,>(fn: () => Promise<T>) => runAsBeds24Env("aaaaaaaa-0000-4000-8000-0000000000a1", fn);
const adoptLookups: string[] = [];
let adopted: boolean | Error = false;
beforeEach(() => {
  process.env.PLATFORM_HOME_ORGANIZATION_ID = "aaaaaaaa-0000-4000-8000-0000000000a1";
  delete process.env.AUTOMATION_ENV_CHANNELS_ORG_ID;
  resetPlatformHomeWarningForTests();
  adopted = false;
  adoptLookups.length = 0;
  invalidateBeds24EnvAdoptCache();
  setBeds24EnvAdoptLookupForTests(async (organizationId) => {
    adoptLookups.push(organizationId);
    if (adopted instanceof Error) throw adopted;
    return adopted;
  });
});

afterEach(() => {
  if (savedHome === undefined) delete process.env.PLATFORM_HOME_ORGANIZATION_ID;
  else process.env.PLATFORM_HOME_ORGANIZATION_ID = savedHome;
  if (savedLegacy === undefined) delete process.env.AUTOMATION_ENV_CHANNELS_ORG_ID;
  else process.env.AUTOMATION_ENV_CHANNELS_ORG_ID = savedLegacy;
  clearBeds24ConnectionPause();
  vi.useRealTimers();
});

describe("0-C-2b-2 ② beds24Fetch 시간 제한", () => {
  it("signal 이 없으면 기본 시간 제한 signal 을 붙인다", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
    await asHome(() => beds24Fetch(URL_, {}, HOME, fetchImpl as unknown as typeof fetch));
    const init = (fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(BEDS24_FETCH_TIMEOUT_MS).toBeGreaterThan(0);
  });

  it("호출부가 준 signal 은 그대로 둔다(호출부의 시간 제한이 이긴다)", async () => {
    const own = new AbortController().signal;
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
    await asHome(() => beds24Fetch(URL_, { signal: own }, HOME, fetchImpl as unknown as typeof fetch));
    const init = (fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(init.signal).toBe(own);
  });

  it("응답이 안 오면 시간 제한으로 끊긴다(withBeds24Timeout)", async () => {
    const hang: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      });
    await expect(withBeds24Timeout(hang, 20)(URL_)).rejects.toMatchObject({ name: "TimeoutError" });
  });
});

describe("0-C-2b-2 ⑥ 연결별 429 쉬기 — 바쁜 회사 하나가 다른 회사를 막지 않는다", () => {
  it("연결 A 가 429 를 맞으면 A 만 쉬고(Beds24 를 부르지 않음), 연결 B · env 경로는 그대로 부른다", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
    const limited = vi.fn(
      async () => new Response("{}", { status: 429, headers: { "x-five-min-limit-resets-in": "40" } }),
    );

    await withBeds24Credential(credential("a"), () =>
      beds24Fetch(URL_, {}, {}, limited as unknown as typeof fetch),
    );
    expect(beds24ConnectionPausedUntil("a")).not.toBeNull();

    const again = await withBeds24Credential(credential("a"), () =>
      beds24Fetch(URL_, {}, {}, fetchImpl as unknown as typeof fetch),
    );
    expect(again.status).toBe(429);
    expect(fetchImpl).not.toHaveBeenCalled();

    const other = await withBeds24Credential(credential("b"), () =>
      beds24Fetch(URL_, {}, {}, fetchImpl as unknown as typeof fetch),
    );
    expect(other.status).toBe(200);
    const env = await asHome(() => beds24Fetch(URL_, {}, HOME, fetchImpl as unknown as typeof fetch));
    expect(env.status).toBe(200);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("쉬는 시간은 Beds24 가 알려준 리셋 + 2초(15~300초로 가둠), 지나면 다시 부른다", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse("2026-12-03T00:00:00.000Z"));
    const limited = vi.fn(
      async () => new Response("{}", { status: 429, headers: { "x-five-min-limit-resets-in": "40" } }),
    );
    await withBeds24Credential(credential("a"), () =>
      beds24Fetch(URL_, {}, {}, limited as unknown as typeof fetch),
    );
    expect(beds24ConnectionPausedUntil("a")).toBe(Date.parse("2026-12-03T00:00:42.000Z"));

    vi.setSystemTime(Date.parse("2026-12-03T00:00:43.000Z"));
    const ok = vi.fn(async () => new Response("{}", { status: 200 }));
    const res = await withBeds24Credential(credential("a"), () =>
      beds24Fetch(URL_, {}, {}, ok as unknown as typeof fetch),
    );
    expect(res.status).toBe(200);
    expect(ok).toHaveBeenCalledTimes(1);
    expect(beds24ConnectionPausedUntil("a")).toBeNull();
  });

  it("env 경로(범위 밖)의 429 는 이 쉬기를 켜지 않는다(기존 DB 쿨다운이 맡는다)", async () => {
    const limited = vi.fn(async () => new Response("{}", { status: 429 }));
    await asHome(() => beds24Fetch(URL_, {}, HOME, limited as unknown as typeof fetch));
    const ok = vi.fn(async () => new Response("{}", { status: 200 }));
    expect((await asHome(() => beds24Fetch(URL_, {}, HOME, ok as unknown as typeof fetch))).status).toBe(200);
  });
});

describe("0-C-2b-2 ⑨ env 토큰은 기본 회사만 — 연결 범위 밖에서 다른 회사 이름으로 Beds24 를 부르지 않는다", () => {
  const saved = process.env.PLATFORM_HOME_ORGANIZATION_ID;
  afterEach(() => {
    if (saved === undefined) delete process.env.PLATFORM_HOME_ORGANIZATION_ID;
    else process.env.PLATFORM_HOME_ORGANIZATION_ID = saved;
  });

  it("범위 밖 + 다른 회사 → 부르지 않고 403(beds24_org_not_scoped)", async () => {
    process.env.PLATFORM_HOME_ORGANIZATION_ID = "aaaaaaaa-0000-4000-8000-0000000000a1";
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
    const res = await beds24Fetch(URL_, {}, { organizationId: "bbbbbbbb-0000-4000-8000-0000000000b2" }, fetchImpl as unknown as typeof fetch);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: "beds24_org_not_scoped" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("기본 회사 env 범위(runAsBeds24Env) 안이면 부른다 — 기본 회사에 예약 연결이 없을 때", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
    const res = await asHome(() => beds24Fetch(URL_, {}, {}, fetchImpl as unknown as typeof fetch));
    expect(res.status).toBe(200);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(adoptLookups).toEqual(["aaaaaaaa-0000-4000-8000-0000000000a1"]);
  });

  it("범위 없는 env 호출은 기본 회사 hint 가 있어도 403(hint 는 크레딧 기록에만 — 마지막 수정 1a)", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
    const res = await beds24Fetch(URL_, {}, { organizationId: "aaaaaaaa-0000-4000-8000-0000000000a1" }, fetchImpl as unknown as typeof fetch);
    expect(res.status).toBe(403);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("adopt 된 기본 회사(끊기지 않은 예약 연결 있음)는 env 범위 · hint 가 있어도 403(마지막 수정 1b)", async () => {
    adopted = true;
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
    expect((await asHome(() => beds24Fetch(URL_, {}, HOME, fetchImpl as unknown as typeof fetch))).status).toBe(403);
    expect((await beds24Fetch(URL_, {}, HOME, fetchImpl as unknown as typeof fetch)).status).toBe(403);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("adopt 확인은 60초 캐시 · 무효화하면 다시 읽음(연결 끊기 → env 로 돌아감) · 확인 실패는 닫힘", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
    await asHome(() => beds24Fetch(URL_, {}, {}, fetchImpl as unknown as typeof fetch));
    await asHome(() => beds24Fetch(URL_, {}, {}, fetchImpl as unknown as typeof fetch));
    expect(adoptLookups).toHaveLength(1);
    adopted = true;
    invalidateBeds24EnvAdoptCache();
    expect((await asHome(() => beds24Fetch(URL_, {}, {}, fetchImpl as unknown as typeof fetch))).status).toBe(403);
    adopted = false;
    invalidateBeds24EnvAdoptCache();
    expect((await asHome(() => beds24Fetch(URL_, {}, {}, fetchImpl as unknown as typeof fetch))).status).toBe(200);
    adopted = new Error("db down");
    invalidateBeds24EnvAdoptCache();
    expect((await asHome(() => beds24Fetch(URL_, {}, {}, fetchImpl as unknown as typeof fetch))).status).toBe(403);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("다른 회사 이름의 env 범위는 막는다", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
    expect((await runAsBeds24Env("bbbbbbbb-0000-4000-8000-0000000000b2", () => beds24Fetch(URL_, {}, {}, fetchImpl as unknown as typeof fetch))).status).toBe(403);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("범위 밖 + 회사 모름 → 막음(기본 회사가 있어도)", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
    process.env.PLATFORM_HOME_ORGANIZATION_ID = "aaaaaaaa-0000-4000-8000-0000000000a1";
    const res = await beds24Fetch(URL_, {}, {}, fetchImpl as unknown as typeof fetch);
    expect(res.status).toBe(403);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("범위 밖 + 사람 쓰기(block_write · booking_write) + 회사 모름 → 막음", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
    process.env.PLATFORM_HOME_ORGANIZATION_ID = "aaaaaaaa-0000-4000-8000-0000000000a1";
    for (const feature of ["block_write", "booking_write"] as const) {
      const res = await beds24Fetch(URL_, { method: "POST" }, { feature }, fetchImpl as unknown as typeof fetch);
      expect(res.status).toBe(403);
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("기본 회사 값이 비어 있으면 범위 밖 호출은 모두 막는다(platform-home 과 같은 규칙 — 닫힘)", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
    for (const value of [undefined, "", "   "]) {
      if (value === undefined) delete process.env.PLATFORM_HOME_ORGANIZATION_ID;
      else process.env.PLATFORM_HOME_ORGANIZATION_ID = value;
      expect((await beds24Fetch(URL_, {}, { organizationId: "bbbbbbbb-0000-4000-8000-0000000000b2" }, fetchImpl as unknown as typeof fetch)).status).toBe(403);
      expect((await beds24Fetch(URL_, {}, {}, fetchImpl as unknown as typeof fetch)).status).toBe(403);
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("옛 이름(AUTOMATION_ENV_CHANNELS_ORG_ID)만 있으면 그 회사 env 범위는 부른다(platform-home 과 같은 규칙 — 2026-12-03 합침)", async () => {
    delete process.env.PLATFORM_HOME_ORGANIZATION_ID;
    process.env.AUTOMATION_ENV_CHANNELS_ORG_ID = "aaaaaaaa-0000-4000-8000-0000000000a1";
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
    const res = await asHome(() => beds24Fetch(URL_, {}, {}, fetchImpl as unknown as typeof fetch));
    expect(res.status).toBe(200);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("두 값이 다르면 env 범위도 막는다(닫힘)", async () => {
    process.env.AUTOMATION_ENV_CHANNELS_ORG_ID = "bbbbbbbb-0000-4000-8000-0000000000b2";
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
    const res = await asHome(() => beds24Fetch(URL_, {}, {}, fetchImpl as unknown as typeof fetch));
    expect(res.status).toBe(403);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("hint 글자만으로는 마지막 문을 못 넘는다 — 범위 밖 + `integration:<id>` · `messages` 열쇠 hint 도 403(세 번째 수정 · 작은 2)", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
    for (const credentialKey of ["integration:0c2b2000-0000-4000-8000-000000000001", "messages"]) {
      const res = await beds24Fetch(URL_, {}, { organizationId: "bbbbbbbb-0000-4000-8000-0000000000b2", credentialKey }, fetchImpl as unknown as typeof fetch);
      expect(res.status).toBe(403);
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("연결 범위 안이면 그 연결 회사로 부른다", async () => {
    process.env.PLATFORM_HOME_ORGANIZATION_ID = "aaaaaaaa-0000-4000-8000-0000000000a1";
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
    const res = await withBeds24Credential(credential("x"), () =>
      beds24Fetch(URL_, {}, { organizationId: "org-x" }, fetchImpl as unknown as typeof fetch),
    );
    expect(res.status).toBe(200);
  });
});
