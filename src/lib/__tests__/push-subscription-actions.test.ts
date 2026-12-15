// 웹 푸시 구독 공용 액션(src/actions/push-subscriptions.ts) — 권한 · 입력 검사(표 제약과 같게) · 주인 바꾸기 upsert · 회사 범위 ·
// 이 기기 쿠키 · 로그아웃 때 이 기기 구독 지우기(src/lib/push-subscription-device.ts).
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

type Call = { table: string; op: string; payload?: unknown; options?: unknown; filters: Array<[string, unknown]> };
const state = vi.hoisted(() => ({
  session: null as unknown,
  authUserId: null as string | null,
  calls: [] as Call[],
  results: {} as Record<string, { data: unknown; error: unknown } | Array<{ data: unknown; error: unknown }>>,
  cookies: new Map<string, string>(),
}));

function builder(table: string) {
  const call: Call = { table, op: "select", filters: [] };
  state.calls.push(call);
  const self: Record<string, unknown> = new Proxy(
    {},
    {
      get(_t, prop: string) {
        if (prop === "then") {
          const queued = state.results[`${table}:${call.op}`];
          const r = (Array.isArray(queued) ? queued.shift() : queued) ?? { data: null, error: null };
          return (resolve: (v: unknown) => void) => resolve(r);
        }
        return (...args: unknown[]) => {
          if (["insert", "upsert", "update", "delete"].includes(prop)) {
            call.op = prop;
            call.payload = args[0];
            call.options = args[1];
          } else if (prop === "eq" || prop === "in") {
            call.filters.push([prop === "in" ? `in:${String(args[0])}` : String(args[0]), args[1]]);
          } else if (prop === "order" || prop === "limit") {
            call.filters.push([prop, args[0]]);
          }
          return self;
        };
      },
    },
  );
  return self;
}

vi.mock("@/lib/session", () => ({
  getCurrentAppSession: async () => state.session,
  hasOrganizationContext: (s: { organization: { id: string } | null }) => Boolean(s.organization?.id),
}));
vi.mock("@/lib/session-context", () => ({
  hasOrganizationContext: (s: { organization: { id: string } | null }) => Boolean(s.organization?.id),
}));
vi.mock("@/lib/supabase/service", () => ({
  getSupabaseServiceClient: () => ({ from: (t: string) => builder(t) }),
}));
vi.mock("@/lib/supabase/server", () => ({
  getSupabaseServerClient: async () => ({
    auth: { getUser: async () => ({ data: { user: state.authUserId ? { id: state.authUserId } : null }, error: null }) },
  }),
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (state.cookies.has(name) ? { name, value: state.cookies.get(name)! } : undefined),
    set: (name: string, value: string) => void state.cookies.set(name, value),
    delete: (name: string) => void state.cookies.delete(name),
  }),
}));

import {
  getPushSubscriptionState,
  removePushSubscription,
  savePushSubscription,
} from "@/actions/push-subscriptions";
import { forgetDevicePushSubscription, PUSH_DEVICE_COOKIE } from "@/lib/push-subscription-device";

const ORG = "11111111-1111-4111-8111-111111111111";
const USER = "22222222-2222-4222-8222-222222222222";
const SUB_ID = "33333333-3333-4333-8333-333333333333";
// 실제 크기: p256dh 65바이트(압축 안 한 P-256 점) · auth 16바이트를 base64url 로.
const P256DH = Buffer.alloc(65, 4).toString("base64url");
const AUTH = Buffer.alloc(16, 7).toString("base64url");
const GOOD = { endpoint: "https://fcm.googleapis.com/fcm/send/abc", p256dh: P256DH, auth: AUTH, userAgent: "UA" };
const OWN = { data: { id: SUB_ID }, error: null };

function member() {
  return { organization: { id: ORG }, user: { id: USER }, capabilities: [], supportMode: null };
}

beforeEach(() => {
  state.session = null;
  state.authUserId = null;
  state.calls = [];
  state.results = {};
  state.cookies = new Map();
});

describe("권한", () => {
  it("세션 없음 · 회사 없음 · 지원 보기 → forbidden (redirect 없음, DB 안 건드림)", async () => {
    expect(await savePushSubscription(GOOD)).toEqual({ ok: false, errorKey: "forbidden" });
    state.session = { ...member(), organization: null };
    expect(await removePushSubscription({ endpoint: GOOD.endpoint })).toEqual({ ok: false, errorKey: "forbidden" });
    state.session = { ...member(), supportMode: { organizationId: ORG } };
    expect(await getPushSubscriptionState({ endpoint: GOOD.endpoint })).toEqual({ ok: false, errorKey: "forbidden" });
    expect(state.calls).toEqual([]);
  });
});

describe("입력 검사(push_subscriptions 제약과 같게)", () => {
  beforeEach(() => {
    state.session = member();
  });
  it.each([
    ["http 주소", { ...GOOD, endpoint: "http://push.test/x" }],
    ["2000자 넘는 주소", { ...GOOD, endpoint: `https://push.test/${"a".repeat(2000)}` }],
    ["주소 아님", { ...GOOD, endpoint: "https://" }],
    ["p256dh 빈 값", { ...GOOD, p256dh: "" }],
    ["p256dh 200자 넘음", { ...GOOD, p256dh: "a".repeat(201) }],
    ["auth 100자 넘음", { ...GOOD, auth: "a".repeat(101) }],
    ["키에 이상한 글자", { ...GOOD, auth: "a b" }],
    ["p256dh 65바이트 아님", { ...GOOD, p256dh: Buffer.alloc(64, 4).toString("base64url") }],
    ["auth 16바이트 아님", { ...GOOD, auth: Buffer.alloc(12, 7).toString("base64url") }],
    ["푸시 서비스가 아닌 주소", { ...GOOD, endpoint: "https://evil.example.com/push" }],
    ["허용 호스트를 흉내 낸 주소", { ...GOOD, endpoint: "https://fcm.googleapis.com.evil.test/x" }],
    ["뒤에 붙인 호스트", { ...GOOD, endpoint: "https://evilpush.apple.com/x" }],
  ])("%s → invalid", async (_label, input) => {
    expect(await savePushSubscription(input)).toEqual({ ok: false, errorKey: "invalid" });
    expect(state.calls).toEqual([]);
  });
});

describe("푸시 서비스 주소 허용", () => {
  beforeEach(() => {
    state.session = member();
    state.results["push_subscriptions:select"] = [OWN, { data: [], error: null }];
  });
  it.each([
    "https://fcm.googleapis.com/fcm/send/x",
    "https://updates.push.services.mozilla.com/wpush/v2/x",
    "https://web.push.apple.com/QGx",
    "https://wns2-par02p.notify.windows.com/w/?token=x",
  ])("%s → 저장", async (endpoint) => {
    expect(await savePushSubscription({ ...GOOD, endpoint })).toEqual({ ok: true });
  });
});

describe("저장", () => {
  beforeEach(() => {
    state.session = member();
  });
  it("새 주소는 넣고(충돌이면 아무것도 안 바꿈) 내 줄을 다시 읽어 키를 새로 하고 이 기기 쿠키를 남긴다", async () => {
    state.results["push_subscriptions:select"] = [OWN, { data: [{ id: SUB_ID }], error: null }];
    expect(await savePushSubscription({ ...GOOD, userAgent: "u".repeat(500) })).toEqual({ ok: true });
    const [ins, read, upd, list] = state.calls;
    expect(ins.op).toBe("upsert");
    expect(ins.options).toEqual({ onConflict: "endpoint", ignoreDuplicates: true });
    expect(ins.payload).toMatchObject({
      organization_id: ORG,
      user_id: USER,
      endpoint: GOOD.endpoint,
      p256dh: GOOD.p256dh,
      auth: GOOD.auth,
    });
    expect((ins.payload as { user_agent: string }).user_agent).toHaveLength(400);
    expect(read.op).toBe("select");
    expect(read.filters).toEqual([
      ["organization_id", ORG],
      ["user_id", USER],
      ["endpoint", GOOD.endpoint],
    ]);
    // 같은 주소를 다시 저장하면(키가 바뀐 재구독) 내 줄의 키를 새로 한다 — 회사 · 사람 · 줄 id 범위.
    expect(upd.op).toBe("update");
    expect(upd.payload).toMatchObject({ p256dh: GOOD.p256dh, auth: GOOD.auth });
    expect(upd.filters).toEqual([
      ["organization_id", ORG],
      ["user_id", USER],
      ["id", SUB_ID],
    ]);
    expect(list.op).toBe("select");
    expect(list.filters).toEqual([
      ["organization_id", ORG],
      ["user_id", USER],
      ["order", "updated_at"],
    ]);
    expect(state.calls).toHaveLength(4);
    expect(state.cookies.get(PUSH_DEVICE_COOKIE)).toBe(`${SUB_ID}.${ORG}`);
  });
  it("한 사람 구독이 10개를 넘으면 가장 오래된 줄부터 지운다(이번 줄은 남김)", async () => {
    const ids = [SUB_ID, ...Array.from({ length: 11 }, (_, i) => `old-${i}`)];
    state.results["push_subscriptions:select"] = [OWN, { data: ids.map((id) => ({ id })), error: null }];
    expect(await savePushSubscription(GOOD)).toEqual({ ok: true });
    const del = state.calls.find((c) => c.op === "delete");
    expect(del?.filters).toEqual([
      ["organization_id", ORG],
      ["user_id", USER],
      ["in:id", ["old-9", "old-10"]],
    ]);
  });
  it("주소가 다른 사람 · 다른 회사 줄이면 taken — 남의 줄은 안 바꾼다", async () => {
    state.results["push_subscriptions:select"] = { data: null, error: null };
    expect(await savePushSubscription(GOOD)).toEqual({ ok: false, errorKey: "taken" });
    expect(state.calls.map((c) => c.op)).toEqual(["upsert", "select"]);
    expect(state.calls.some((c) => c.op === "update")).toBe(false);
    expect(state.cookies.has(PUSH_DEVICE_COOKIE)).toBe(false);
  });
  it("DB 오류 → failed", async () => {
    state.results["push_subscriptions:upsert"] = { data: null, error: { code: "23514" } };
    expect(await savePushSubscription(GOOD)).toEqual({ ok: false, errorKey: "failed" });
    expect(state.cookies.has(PUSH_DEVICE_COOKIE)).toBe(false);
  });
});

describe("끄기 · 상태", () => {
  beforeEach(() => {
    state.session = member();
  });
  it("끄기는 내 줄 · 이 회사 · 이 주소만 지우고 쿠키도 지운다", async () => {
    state.cookies.set(PUSH_DEVICE_COOKIE, SUB_ID);
    expect(await removePushSubscription({ endpoint: GOOD.endpoint })).toEqual({ ok: true });
    expect(state.calls[0].op).toBe("delete");
    expect(state.calls[0].filters).toEqual([
      ["organization_id", ORG],
      ["user_id", USER],
      ["endpoint", GOOD.endpoint],
    ]);
    expect(state.cookies.has(PUSH_DEVICE_COOKIE)).toBe(false);
  });
  it("상태는 내 줄 · 이 회사 기준(다른 사람이 쓰던 기기면 꺼짐으로 보인다)", async () => {
    state.results["push_subscriptions:select"] = { data: null, error: null };
    expect(await getPushSubscriptionState({ endpoint: GOOD.endpoint })).toEqual({ ok: true, active: false, enabled: false });
    state.results["push_subscriptions:select"] = { data: { id: SUB_ID, enabled: true }, error: null };
    expect(await getPushSubscriptionState({ endpoint: GOOD.endpoint })).toEqual({ ok: true, active: true, enabled: true });
    // B1 — 구독은 있는데 「받는 기기」에서 끈 상태는 active true · enabled false 로 구분된다.
    state.results["push_subscriptions:select"] = { data: { id: SUB_ID, enabled: false }, error: null };
    expect(await getPushSubscriptionState({ endpoint: GOOD.endpoint })).toEqual({ ok: true, active: true, enabled: false });
    expect(state.calls[0].filters).toEqual([
      ["organization_id", ORG],
      ["user_id", USER],
      ["endpoint", GOOD.endpoint],
    ]);
  });
});

describe("로그아웃 — 이 기기 구독 지우기", () => {
  it("쿠키의 구독 id · 로그인한 사람 줄만 지우고 쿠키를 지운다", async () => {
    state.authUserId = USER;
    state.cookies.set(PUSH_DEVICE_COOKIE, `${SUB_ID}.${ORG}`);
    await forgetDevicePushSubscription();
    expect(state.calls).toHaveLength(1);
    expect(state.calls[0].op).toBe("delete");
    expect(state.calls[0].filters).toEqual([
      ["organization_id", ORG],
      ["id", SUB_ID],
      ["user_id", USER],
    ]);
    expect(state.cookies.has(PUSH_DEVICE_COOKIE)).toBe(false);
  });
  it("지울 줄이 없어도(0줄) 성공이라 쿠키를 지운다", async () => {
    state.authUserId = USER;
    state.cookies.set(PUSH_DEVICE_COOKIE, `${SUB_ID}.${ORG}`);
    state.results["push_subscriptions:delete"] = { data: [], error: null };
    await forgetDevicePushSubscription();
    expect(state.cookies.has(PUSH_DEVICE_COOKIE)).toBe(false);
  });
  it("DB 지우기가 실패하면 쿠키를 남긴다(다음 로그아웃 때 다시)", async () => {
    state.authUserId = USER;
    state.cookies.set(PUSH_DEVICE_COOKIE, `${SUB_ID}.${ORG}`);
    state.results["push_subscriptions:delete"] = { data: null, error: { code: "57014" } };
    await forgetDevicePushSubscription();
    expect(state.cookies.get(PUSH_DEVICE_COOKIE)).toBe(`${SUB_ID}.${ORG}`);
  });
  it("쿠키 없거나 id · 회사 id 가 이상하면 DB 를 건드리지 않는다", async () => {
    state.authUserId = USER;
    await forgetDevicePushSubscription();
    state.cookies.set(PUSH_DEVICE_COOKIE, "not-a-uuid");
    await forgetDevicePushSubscription();
    state.cookies.set(PUSH_DEVICE_COOKIE, SUB_ID);
    await forgetDevicePushSubscription();
    expect(state.calls).toEqual([]);
    expect(state.cookies.has(PUSH_DEVICE_COOKIE)).toBe(false);
  });
});
