// 알림 core(settings-core · push-devices-core · inbox-core · session-gate) — 쿠키 없이 세션 객체만 넘겨 부른다(문서 23 §6-1, RN API 대비).
import { existsSync, readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

type Call = { table: string; op: string; single?: boolean; payload?: unknown; filters: Array<[string, string, unknown]> };
const state: {
  calls: Call[];
  results: Record<string, { data: unknown; error: unknown }>;
} = { calls: [], results: {} };

function builder(table: string) {
  const call: Call = { table, op: "select", filters: [] };
  state.calls.push(call);
  const self: Record<string, unknown> = new Proxy(
    {},
    {
      get(_t, prop: string) {
        if (prop === "then") {
          const r =
            (call.single ? state.results[`${table}:${call.op}:single`] : undefined) ??
            state.results[`${table}:${call.op}`] ?? { data: null, error: null };
          return (resolve: (v: unknown) => void) => resolve(r);
        }
        return (...args: unknown[]) => {
          if (["insert", "upsert", "update", "delete"].includes(prop)) {
            call.op = prop;
            call.payload = args[0];
          } else if (prop === "maybeSingle") {
            call.single = true;
          } else if (["eq", "in", "is"].includes(prop)) {
            call.filters.push([prop, String(args[0]), args[1]]);
          }
          return self;
        };
      },
    },
  );
  return self;
}

// 쿠키 세션을 읽으면 실패 — core 는 넘겨받은 세션만 쓴다.
vi.mock("@/lib/session", () => ({
  getCurrentAppSession: async () => {
    throw new Error("core must not read the cookie session");
  },
  hasOrganizationContext: (s: { organization: { id: string } }) => s.organization.id.length > 0,
}));
vi.mock("next/headers", () => ({
  cookies: async () => {
    throw new Error("core must not touch cookies");
  },
  headers: async () => {
    throw new Error("core must not read headers");
  },
}));
vi.mock("@/lib/supabase/service", () => ({
  getSupabaseServiceClient: () => ({ from: (t: string) => builder(t), rpc: async () => ({ data: true, error: null }) }),
}));

import type { AppSession } from "@/lib/session";
import {
  saveNotificationCompanySettingsForSession,
  saveNotificationPreferenceForSession,
  unfollowNotificationTargetForSession,
  acknowledgeNotificationIncidentForSession,
} from "@/lib/notifications/settings-core";
import { registerPushDevice, readPushDeviceState, unregisterPushDevice } from "@/lib/notifications/push-devices-core";
import { markNotificationsAsReadForSession } from "@/lib/notifications/inbox-core";
import { notificationMemberGate, notificationScopeForSession } from "@/lib/notifications/session-gate";

const ORG = "11111111-1111-4111-8111-111111111111";
const USER = "22222222-2222-4222-8222-222222222222";
const FOLLOW = "44444444-4444-4444-8444-444444444444";
const ENDPOINT = "https://fcm.googleapis.com/fcm/send/abc";
const P256DH = Buffer.alloc(65, 1).toString("base64url");
const AUTH = Buffer.alloc(16, 2).toString("base64url");

function session(tier: "admin" | "manager" | "staff", capabilities: string[] = [], extra: Partial<AppSession> = {}): AppSession {
  return {
    organization: { id: ORG, name: "x" },
    user: { id: USER, orgTier: tier },
    capabilities,
    supportMode: null,
    ...extra,
  } as unknown as AppSession;
}
const support = () => session("admin", ["automation.manage"], { supportMode: { organizationId: ORG } as AppSession["supportMode"] });

beforeEach(() => {
  state.calls = [];
  state.results = {};
});

describe("세션 거르기 — 한 곳(session-gate)", () => {
  it("세션 없음 · 지원 보기는 forbidden, 회사 멤버는 통과", () => {
    expect(notificationMemberGate(null)).toEqual({ ok: false, errorKey: "forbidden" });
    expect(notificationMemberGate(support())).toEqual({ ok: false, errorKey: "forbidden" });
    expect(notificationMemberGate(session("staff")).ok).toBe(true);
  });

  it("알림함 범위는 세션의 회사 · 본인, 세션 없으면 null", () => {
    expect(notificationScopeForSession(null)).toBeNull();
    expect(notificationScopeForSession(session("staff"))).toMatchObject({ userId: USER, organizationId: ORG });
  });
});

describe("설정 core — 쿠키 없이 세션 객체만", () => {
  it("지원 보기 세션은 모든 쓰기가 forbidden · DB 안 건드림", async () => {
    expect(await saveNotificationPreferenceForSession(support(), { eventKey: "bug_report.created", mode: "off" })).toEqual({ ok: false, errorKey: "forbidden" });
    expect(await saveNotificationCompanySettingsForSession(support(), { events: [{ eventKey: "bug_report.created", enabled: false }] })).toEqual({ ok: false, errorKey: "forbidden" });
    expect(await acknowledgeNotificationIncidentForSession(support(), "x:1")).toEqual({ ok: false, errorKey: "forbidden" });
    expect(await registerPushDevice(support(), { endpoint: ENDPOINT, p256dh: P256DH, auth: AUTH })).toEqual({ ok: false, errorKey: "forbidden" });
    expect(state.calls).toEqual([]);
  });

  it("자동화 관리 없는 회사 표 저장은 forbidden", async () => {
    expect(await saveNotificationCompanySettingsForSession(session("manager"), { events: [{ eventKey: "bug_report.created", urgency: "urgent" }] })).toEqual({ ok: false, errorKey: "forbidden" });
    expect(state.calls).toEqual([]);
  });

  it("잠금을 바꾸는 일은 어드민만 — 매니저는 automation.manage 가 있어도 forbidden", async () => {
    expect(
      await saveNotificationCompanySettingsForSession(session("manager", ["automation.manage"]), { events: [{ eventKey: "bug_report.created", locked: true }] }),
    ).toEqual({ ok: false, errorKey: "forbidden" });
  });

  it("회사가 잠근 알림은 개인이 끌 수 없다(locked)", async () => {
    state.results["notification_org_settings:select"] = { data: { locked: true }, error: null };
    expect(await saveNotificationPreferenceForSession(session("staff"), { eventKey: "bug_report.created", mode: "off" })).toEqual({ ok: false, errorKey: "locked" });
    expect(state.calls.some((c) => c.op === "upsert")).toBe(false);
  });

  it("따라가기 해제는 세션 회사 · 본인 줄로만 걸린다(다른 회사 줄 못 건드림)", async () => {
    expect(await unfollowNotificationTargetForSession(session("staff"), FOLLOW)).toEqual({ ok: true });
    const del = state.calls.find((c) => c.op === "delete")!;
    expect(del.filters).toEqual(
      expect.arrayContaining([
        ["eq", "organization_id", ORG],
        ["eq", "user_id", USER],
        ["eq", "id", FOLLOW],
      ]),
    );
  });
});

describe("푸시 기기 core", () => {
  it("다른 사람 · 다른 회사 줄이면 taken, 내 줄이면 기기 id 를 돌려줌(쿠키는 껍데기 몫)", async () => {
    expect(await registerPushDevice(session("staff"), { endpoint: ENDPOINT, p256dh: P256DH, auth: AUTH })).toEqual({ ok: false, errorKey: "taken" });
    state.calls = [];
    state.results["push_subscriptions:select:single"] = { data: { id: "sub-1" }, error: null };
    state.results["push_subscriptions:select"] = { data: [{ id: "sub-1" }], error: null };
    expect(await registerPushDevice(session("staff"), { endpoint: ENDPOINT, p256dh: P256DH, auth: AUTH })).toEqual({
      ok: true,
      deviceId: "sub-1",
      organizationId: ORG,
    });
    const up = state.calls.find((c) => c.op === "upsert")!;
    expect(up.payload).toMatchObject({ organization_id: ORG, user_id: USER, endpoint: ENDPOINT });
  });

  it("해제 · 상태도 세션 회사 · 본인 줄만", async () => {
    expect(await unregisterPushDevice(session("staff"), { endpoint: ENDPOINT })).toEqual({ ok: true });
    expect(await readPushDeviceState(session("staff"), { endpoint: ENDPOINT })).toEqual({ ok: true, active: false, enabled: false });
    for (const c of state.calls) expect(c.filters).toEqual(expect.arrayContaining([["eq", "organization_id", ORG], ["eq", "user_id", USER]]));
    expect(await unregisterPushDevice(session("staff"), { endpoint: "https://evil.example.com/x" })).toEqual({ ok: false, errorKey: "invalid" });
  });
});

describe("알림함 core", () => {
  it("세션 없으면 unauthorized · DB 클라이언트를 만들지 않음, 빈 id 는 바뀐 것 없음", async () => {
    const db = vi.fn();
    expect(await markNotificationsAsReadForSession(null, db, ["a"])).toEqual({ result: { ok: false, error: "unauthorized" }, changed: false });
    expect(await markNotificationsAsReadForSession(session("staff"), db, [])).toEqual({ result: { ok: true }, changed: false });
    expect(db).not.toHaveBeenCalled();
  });
});

describe("가드 — core 는 웹 전용 API 에 묶이지 않는다", () => {
  const CORE_FILES = [
    "src/lib/notifications/session-gate.ts",
    "src/lib/notifications/settings-core.ts",
    "src/lib/notifications/push-devices-core.ts",
    "src/lib/notifications/inbox-core.ts",
    "src/lib/notifications/native-settings-core.ts",
  ];
  it.each(CORE_FILES)("%s — server-only · next/headers · next/navigation · next/cache · use server 없음", (file) => {
    const text = readFileSync(file, "utf8");
    expect(text.startsWith('import "server-only";')).toBe(true);
    expect(text).not.toMatch(/from\s+["']next\/(headers|navigation|cache)["']/);
    expect(text).not.toMatch(/["']use server["']/);
    const code = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    expect(code).not.toMatch(/\b(cookies|headers|redirect|revalidatePath|revalidateTag)\(/);
  });

  // 값 import 를 따라 끝까지 — 쿠키 세션 · 쿠키 클라이언트 · next 웹 API 모듈이 간접으로도 딸려 오지 않는다(`import type` 은 지워져서 괜찮음).
  const WEB_ONLY = new Set(["next/headers", "next/navigation", "next/cache", "@/lib/session", "@/lib/supabase/server"]);
  function resolveAlias(spec: string): string | null {
    if (!spec.startsWith("@/")) return null;
    const base = `src/${spec.slice(2)}`;
    return [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`].find((c) => existsSync(c)) ?? null;
  }
  function webOnlyImports(file: string, seen = new Set<string>()): string[] {
    if (seen.has(file)) return [];
    seen.add(file);
    const text = readFileSync(file, "utf8");
    const found: string[] = [];
    for (const m of text.matchAll(/^import\s+(?!type\b)(?:[^;]*?\sfrom\s+)?["']([^"']+)["']/gm)) {
      const spec = m[1]!;
      if (WEB_ONLY.has(spec)) found.push(`${file} → ${spec}`);
      const next = resolveAlias(spec);
      if (next) found.push(...webOnlyImports(next, seen));
    }
    return found;
  }
  it.each(CORE_FILES)("%s — @/lib/session · @/lib/supabase/server · next 웹 API 를 값으로(간접 포함) import 하지 않음", (file) => {
    expect(webOnlyImports(file)).toEqual([]);
  });

  it("가드가 실제로 잡는다 — 쿠키 세션 모듈은 걸림", () => {
    expect(webOnlyImports("src/actions/notification-settings.ts").length).toBeGreaterThan(0);
  });
});
