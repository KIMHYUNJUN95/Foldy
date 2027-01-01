import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";
import { YURA_BUNDLES } from "@/lib/ai-yura/tools/registry";
import type { YuraBundle } from "@/lib/ai-yura/tools/types";
import { ANNA, CHAT, DEMO, ORG, ORG_B, memoryKit, resetWorld, world, type StoreKit } from "./yura-action-harness";

/** 확인 카드 · 회사 스위치의 서버 액션(/mobile · /admin 공용) — 주인은 세션에서만, 지원 보기 거절. 문서 51c §3 · §6. */

vi.mock("server-only", () => ({}));
const h = vi.hoisted(() => ({
  gate: vi.fn(),
  kit: null as unknown,
  logged: [] as Array<Record<string, unknown>>,
  resolved: null as unknown,
}));
vi.mock("@/lib/ai-yura/chat/chat-server", () => ({ resolveYuraChatAccess: async () => h.resolved }));
vi.mock("@/lib/ai-yura/chat/chat-gate", () => ({ checkYuraChatGate: h.gate }));
vi.mock("@/lib/ai-yura/chat/chat-tool-loaders", () => ({ yuraToolLoaders: { sameCompany: async () => true } }));
vi.mock("@/lib/org-locale", () => ({ readOrgLocale: async () => ({ timezone: "Europe/Paris" }) }));
vi.mock("@/lib/activity-log", () => ({ logActivityAfterResponse: async (entry: Record<string, unknown>) => void h.logged.push(entry) }));
vi.mock("@/lib/ai-yura/actions/proposal-store", () => ({ yuraProposalStore: (_client: unknown, owner: { organizationId: string; userId: string }) => (h.kit as StoreKit).store(owner.organizationId, owner.userId) }));
vi.mock("@/lib/ai-yura/tools/registry", async (original) => {
  const real = await original<typeof import("@/lib/ai-yura/tools/registry")>();
  // 시험용 묶음은 아래에서 더한다 — 준비 파일도 등록부를 읽으므로 여기서 부르면 서로 기다린다.
  return { ...real, YURA_BUNDLES: [real.YURA_BUNDLES[0]] };
});

import {
  cancelYuraCardAction,
  getYuraBundleLevelsAction,
  recheckYuraCardAction,
  reviewYuraCardAction,
  runYuraCardAction,
  setYuraBundleLevelAction,
  undoYuraCardAction,
} from "@/actions/yura-actions";
import { prepareYuraProposal } from "@/lib/ai-yura/actions/propose";

const PLAIN: YuraBundle = { ...DEMO, defaultLevel: "read", featureKey: undefined, key: "plain", tools: [] };
const HIDDEN: YuraBundle = { ...DEMO, featureKey: "recruit", key: "hidden" };
(YURA_BUNDLES as YuraBundle[]).push(DEMO, PLAIN, HIDDEN);

let fake: ReturnType<typeof createFakeSupabase>;
function signIn(over: { capabilities?: string[]; org?: string; settings?: Array<Record<string, unknown>> } = {}) {
  fake = createFakeSupabase({ yura_bundle_settings: over.settings ?? [] });
  const capabilities = over.capabilities ?? ["ops_admin.access", "guest_messages.manage"];
  const organizationId = over.org ?? ORG;
  h.resolved = {
    access: { actorName: "Anna", capabilities, db: { read: fake.client, service: fake.client }, owner: { organizationId, userId: ANNA } },
    session: { capabilities, enabledFeatures: ["tasks"], organization: { id: organizationId }, supportMode: null, user: { id: ANNA } },
    status: "ok",
  };
}
const kit = () => h.kit as StoreKit;
const propose = async (index: number) => {
  const made = await prepareYuraProposal(DEMO, DEMO.tools[index], { title: "가" }, { session: { capabilities: ["ops_admin.access"], organization: { id: ORG }, user: { id: ANNA } } as never, surface: "admin", today: "2027-01-01" }, {} as never);
  if (!made.ok) throw new Error(made.error);
  return kit().turn(made.draft);
};

beforeEach(() => {
  resetWorld();
  h.kit = memoryKit();
  h.logged.length = 0;
  h.gate.mockReset().mockResolvedValue({ memory: false, ok: true });
  signIn();
});

describe("카드 액션", () => {
  it("로그인 안 함 · 운영자 지원 보기는 모두 forbidden — 저장소를 읽지도 않는다", async () => {
    const row = await propose(0);
    for (const status of ["unauthenticated", "forbidden"]) {
      h.resolved = { status };
      for (const action of [runYuraCardAction, cancelYuraCardAction, undoYuraCardAction, recheckYuraCardAction, reviewYuraCardAction]) expect(await action({ id: row.id })).toEqual({ error: "forbidden", ok: false });
      expect(await getYuraBundleLevelsAction()).toEqual({ error: "forbidden", ok: false });
      expect(await setYuraBundleLevelAction({ keys: ["demo"], level: "off" })).toEqual({ error: "forbidden", ok: false });
    }
    expect(world.calls).toEqual([]);
  });

  it("실행 → 되돌리기. 회사 · 사람 · 입력값을 실어 보내도 읽지 않는다. 회사 AI 문은 월 한도를 빼고 본다", async () => {
    const row = await propose(0);
    const forged = { id: row.id, input: { title: "바꿔치기" }, organizationId: ORG_B, userId: "x" };
    expect(await runYuraCardAction(forged)).toMatchObject({ data: { card: { status: "executed" } }, ok: true });
    expect(world.calls).toEqual(["demo_create:가"]);
    expect(h.gate).toHaveBeenCalledWith(expect.anything(), ORG, expect.any(Date), { skipCap: true });
    expect(await undoYuraCardAction({ id: row.id })).toMatchObject({ data: { card: { status: "undone" } }, ok: true });
  });

  it("높음 — 둘째 확인이 준 표시로만", async () => {
    const row = await propose(2);
    const reviewed = await reviewYuraCardAction({ id: row.id, text: "고친 글" });
    expect(await runYuraCardAction({ id: row.id })).toMatchObject({ error: "review_required" });
    expect(await runYuraCardAction({ id: row.id, reviewToken: reviewed.ok ? reviewed.data.reviewToken : "" })).toMatchObject({ ok: true });
    expect(world.calls).toEqual(["demo_send:고친 글"]);
  });

  it("틀린 입력은 invalid, 저장소가 던지면 failed", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    for (const bad of [undefined, null, "x", [], {}, { id: 1 }]) expect(await runYuraCardAction(bad as never)).toEqual({ error: "invalid", ok: false });
    h.kit = { ...memoryKit(), store: () => ({ load: async () => Promise.reject(new Error("db")) }) };
    expect(await cancelYuraCardAction({ id: CHAT })).toEqual({ error: "failed", ok: false });
  });
});

describe("회사 스위치", () => {
  it("고를 수 있는 단계는 등록부에서 셈한다 — 바꿀 도구가 없으면 조회까지, 꺼진 기능과 핵심은 나오지 않는다. 빈 회사도 기본값으로", async () => {
    expect(await getYuraBundleLevelsAction()).toEqual({
      data: {
        bundles: [
          { changes: [{ outside: "none", risk: "low", tool: "demo_create" }, { outside: "none", risk: "medium", tool: "demo_assign" }, { outside: "guest", risk: "high", tool: "demo_send" }], key: "demo", level: "high", levels: ["off", "read", "write", "high"] },
          { changes: [], key: "plain", level: "read", levels: ["off", "read"] },
        ],
        canManage: true,
      },
      ok: true,
    });
  });

  it("저장 — 바뀐 것만, 묶음이 할 수 있는 단계까지만, 활동 로그 한 줄", async () => {
    signIn({ settings: [{ bundle_key: "demo", level: "read", organization_id: ORG }, { bundle_key: "demo", level: "high", organization_id: ORG_B }] });
    expect(await setYuraBundleLevelAction({ keys: ["demo", "plain"], level: "write" })).toMatchObject({ data: { bundles: [{ key: "demo", level: "write" }, { key: "plain", level: "read" }] }, ok: true });
    expect(fake.tables.yura_bundle_settings).toHaveLength(2);
    expect(fake.tables.yura_bundle_settings[0]).toMatchObject({ level: "write", organization_id: ORG, updated_by: ANNA });
    expect(fake.tables.yura_bundle_settings[1]).toMatchObject({ level: "high", organization_id: ORG_B });
    expect(h.logged).toEqual([expect.objectContaining({ action: "guest_ai.yura_bundle_level", actorUserId: ANNA, changes: [{ after: "write", before: "read", field: "yura_level", subject: "demo" }], organizationId: ORG })]);
    // 같은 값을 다시 고르면 쓰지도, 남기지도 않는다.
    await setYuraBundleLevelAction({ keys: ["demo", "plain"], level: "write" });
    expect(h.logged).toHaveLength(1);
  });

  it("저장된 단계가 보이는 단계보다 높으면 — 보이는 대로 골라도 낮춰 저장된다", async () => {
    signIn({ settings: [{ bundle_key: "plain", level: "high", organization_id: ORG }] });
    expect(await getYuraBundleLevelsAction()).toMatchObject({ data: { bundles: [{ key: "demo" }, { key: "plain", level: "read" }] } });
    expect(await setYuraBundleLevelAction({ keys: ["plain"], level: "read" })).toMatchObject({ ok: true });
    expect(fake.tables.yura_bundle_settings[0]).toMatchObject({ bundle_key: "plain", level: "read" });
    expect(h.logged).toEqual([expect.objectContaining({ changes: [{ after: "read", before: "high", field: "yura_level", subject: "plain" }] })]);
  });

  it("거절 — 권한 없음 · 고를 수 없는 단계 · 모르는 묶음 · 꺼진 기능 · 핵심 · 틀린 모양", async () => {
    signIn({ capabilities: ["ops_admin.access"] });
    expect(await getYuraBundleLevelsAction()).toMatchObject({ data: { canManage: false } });
    expect(await setYuraBundleLevelAction({ keys: ["demo"], level: "off" })).toEqual({ error: "forbidden", ok: false });
    signIn();
    for (const bad of [{ keys: ["plain"], level: "write" }, { keys: ["nope"], level: "off" }, { keys: ["hidden"], level: "off" }, { keys: ["core"], level: "off" }, { keys: [], level: "off" }, { keys: ["demo"], level: "all" }, { keys: "demo", level: "off" }]) {
      expect(await setYuraBundleLevelAction(bad as never), JSON.stringify(bad)).toEqual({ error: "invalid", ok: false });
    }
    expect(fake.writes).toEqual([]);
    expect(h.logged).toEqual([]);
  });

  it("지금 값을 읽지 못하면 저장하지 않는다", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const broken = { from: () => ({ select: () => ({ eq: async () => ({ data: null, error: { code: "42P01" } }) }) }) };
    (h.resolved as { access: { db: { service: unknown } } }).access.db.service = broken;
    expect(await getYuraBundleLevelsAction()).toEqual({ error: "failed", ok: false });
    expect(await setYuraBundleLevelAction({ keys: ["demo"], level: "off" })).toEqual({ error: "failed", ok: false });
  });
});
