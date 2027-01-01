import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { currentYuraAction, yuraScopedSession } from "@/lib/ai-yura/actions/action-context";
import { YURA_STUCK_MINUTES, yuraCardFact } from "@/lib/ai-yura/actions/proposal-model";
import { prepareYuraProposal } from "@/lib/ai-yura/actions/propose";
import { cancelYuraAction, recheckYuraAction, reviewYuraAction, runYuraAction, undoYuraAction, type YuraActionDeps } from "@/lib/ai-yura/actions/run-action";
import type { YuraChatGate } from "@/lib/ai-yura/chat/chat-gate";
import type { YuraBundleLevelRead } from "@/lib/ai-yura/tools/bundle-levels";
import type { YuraToolLoaders } from "@/lib/ai-yura/tools/types";
import { ANNA, BEN, BUNDLES, DEMO, ORG, ORG_B, memoryKit, pgliteKit, resetWorld, world, type StoreKit } from "./yura-action-harness";

/** 확인 카드의 실행 틀(Y6-0) — 문서 51c §3. 같은 시험을 메모리 저장소와 진짜 SQL(PGlite)에서 돌린다. */

const PGLITE_DIR = process.env.FOLDY_PGLITE_DIR;
const kits: Array<[string, () => Promise<StoreKit>]> = [["메모리", async () => memoryKit()], ...(PGLITE_DIR ? ([["PGlite", () => pgliteKit(PGLITE_DIR)]] as Array<[string, () => Promise<StoreKit>]>) : [])];
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

describe.each(kits)("확인 카드 — %s", (_name, make) => {
  let kit: StoreKit;
  beforeAll(async () => {
    kit = await make();
  });
  beforeEach(async () => {
    resetWorld();
    await kit.reset();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  const sessionOf = (over: Record<string, unknown> = {}) => ({ capabilities: ["ops_admin.access"], enabledFeatures: ["tasks"], organization: { id: ORG }, supportMode: null, user: { id: ANNA }, ...over }) as never;
  const deps = (over: Partial<YuraActionDeps> = {}): YuraActionDeps => ({
    bundles: BUNDLES,
    gate: async (): Promise<YuraChatGate> => ({ memory: false, ok: true }),
    levels: async (): Promise<YuraBundleLevelRead> => ({ levels: new Map(), ok: true }),
    loaders: { sameCompany: async () => true } as unknown as YuraToolLoaders,
    now: () => new Date(),
    session: sessionOf(),
    store: kit.store(),
    today: async () => "2027-01-01",
    ...over,
  });
  const propose = async (name = "demo_create", title = "가") => {
    const tool = DEMO.tools.find((item) => item.name === name)!;
    const made = await prepareYuraProposal(DEMO, tool, { title }, { session: sessionOf(), surface: "admin", today: "2027-01-01" }, deps().loaders);
    if (!made.ok) throw new Error(made.error);
    return kit.turn(made.draft);
  };
  const executed = () => world.calls.filter((call) => !call.startsWith("undo"));

  it("낮음 — 저장된 입력값으로 한 번 실행하고, 되돌리기 10분이 열린다. 실행 맥락에 제안 번호가 있다", async () => {
    const row = await propose();
    expect(executed()).toEqual([]);
    let scope: unknown;
    world.execute = async () => ((scope = currentYuraAction()), { link: { href: "/admin/tasks" }, ok: true, undo: { id: 1 } });
    const out = await runYuraAction(deps(), { id: row.id });
    expect(out).toMatchObject({ data: { card: { canRecheck: false, reason: null, result: { done: 1, failed: [], link: { href: "/admin/tasks" } }, status: "executed" } }, ok: true });
    expect(out.ok && out.data.card.undoUntil).toBeTruthy();
    expect(scope).toMatchObject({ organizationId: ORG, ref: row.id, userId: ANNA, via: "yura" });
    // 로그에는 도구가 고른 칸만 — 제목 같은 글은 남지 않는다.
    expect((scope as { card: unknown }).card).toEqual({ copy: "demo_create", fields: [{ label: "due", value: { t: "date", v: "2027-01-02" } }], proposed_at: row.created_at });
    expect(executed()).toEqual(["demo_create:가"]);
    // 저장된 자료(입력값 · 되돌릴 자료)는 화면으로 나가지 않는다.
    expect(JSON.stringify(out)).not.toMatch(/undo_data|input_hash|"input"/);
  });

  it("두 번 누르기 · 두 기기 — 실행은 한 번, 늦은 쪽은 이미 처리된 것을 안다", async () => {
    const row = await propose();
    const both = await Promise.all([runYuraAction(deps(), { id: row.id }), runYuraAction(deps(), { id: row.id })]);
    expect(executed()).toHaveLength(1);
    expect(both.filter((out) => out.ok)).toHaveLength(1);
    expect(both.find((out) => !out.ok)).toMatchObject({ error: "already" });
    expect(await runYuraAction(deps(), { id: row.id })).toMatchObject({ card: { status: "executed" }, error: "already" });
  });

  it("만료 경계 — 딱 그 시각부터 막힌다. 다시 확인하기는 실행하지 않고 지금 값으로 새 카드만 만든다", async () => {
    const row = await propose();
    const at = Date.parse(row.expires_at);
    expect(await runYuraAction(deps({ now: () => new Date(at) }), { id: row.id })).toMatchObject({ card: { canRecheck: true, status: "expired" }, error: "expired" });
    await kit.patch(row.id, { expires_at: ago(0) });
    world.due = "2027-02-02";
    const again = await recheckYuraAction(deps(), { id: row.id });
    expect(again).toMatchObject({ data: { card: { card: { fields: [{ value: { v: "2027-02-02" } }, { label: "title" }] }, messageId: row.message_id, status: "pending" }, closedCardId: null }, ok: true });
    expect(executed()).toEqual([]);
    expect(await kit.row(row.id)).toMatchObject({ replaced_by: again.ok && again.data.card.id, status: "expired" });
    // 같은 카드로 두 번 만들지 않는다.
    expect(await recheckYuraAction(deps(), { id: row.id })).toMatchObject({ error: "already" });
    expect((await runYuraAction(deps(), { id: again.ok ? again.data.card.id : "" })).ok).toBe(true);
  });

  it("하루가 지나 입력값이 비워진 카드는 다시 확인할 수 없다", async () => {
    const row = await propose();
    await kit.patch(row.id, { created_at: ago(60 * 24), expires_at: ago(60 * 23) });
    expect(await recheckYuraAction(deps(), { id: row.id })).toMatchObject({ card: { canRecheck: false }, error: "expired" });
  });

  it("막는 까닭을 구별한다 — 어느 것도 실행되지 않고, 카드는 기다리는 채로 남는다", async () => {
    const row = await propose();
    const cases: Array<[string, Partial<YuraActionDeps>]> = [
      ["no_permission", { session: sessionOf({ capabilities: [] }) }],
      ["bundle_off", { session: sessionOf({ enabledFeatures: [] }) }],
      ["bundle_off", { levels: async () => ({ levels: new Map([["demo", "off"]]), ok: true }) }],
      ["bundle_off", { levels: async () => ({ levels: new Map([["demo", "read"]]), ok: true }) }],
      ["failed", { levels: async () => ({ ok: false }) }],
      ["ai_off", { gate: async () => ({ ok: false, reason: "ai_off" }) }],
      ["consent_required", { gate: async () => ({ ok: false, reason: "consent_required" }) }],
      ["unavailable", { gate: async () => ({ ok: false, reason: "unavailable" }) }],
      ["failed", { gate: async () => ({ ok: false, reason: "failed" }) }],
      ["other_company", { loaders: { sameCompany: async () => false } as never }],
      ["other_company", { session: sessionOf({ organization: { id: ORG_B } }), store: kit.store(ORG_B) }],
      ["not_found", { session: sessionOf({ user: { id: BEN } }), store: kit.store(ORG, BEN) }],
      ["not_found", { session: sessionOf({ organization: { id: ORG_B }, user: { id: BEN } }), store: kit.store(ORG_B, BEN) }],
    ];
    for (const [error, over] of cases) expect(await runYuraAction(deps(over), { id: row.id }), error).toMatchObject({ error, ok: false });
    expect(await runYuraAction(deps(), { id: "not-a-uuid" })).toEqual({ error: "invalid", ok: false });
    expect(executed()).toEqual([]);
    expect((await kit.row(row.id)).status).toBe("pending");
    // 회사 스위치가 write 면 낮음은 되고 높음은 안 된다.
    const high = await propose("demo_send");
    const write = { levels: async (): Promise<YuraBundleLevelRead> => ({ levels: new Map([["demo", "write"]]), ok: true }) };
    expect(await runYuraAction(deps(write), { id: high.id })).toMatchObject({ error: "bundle_off" });
  });

  it("중간 — 그 사이 값이 바뀌었으면 실행하지 않고 새 카드를 만들며, 바뀐 줄 · 칸을 표시한다", async () => {
    const row = await propose("demo_assign");
    world.due = "2027-03-03";
    const out = await runYuraAction(deps(), { id: row.id });
    expect(out).toMatchObject({
      card: { reason: "changed", status: "failed" },
      error: "changed",
      next: { card: { fields: [{ changed: true, value: { v: "2027-03-03" } }, { label: "title" }], press: "hold", table: { rows: [{ changed: true }] } }, status: "pending" },
      ok: false,
    });
    expect(executed()).toEqual([]);
    const next = !out.ok && out.next ? out.next.id : "";
    expect(await runYuraAction(deps(), { id: next })).toMatchObject({ data: { card: { status: "executed" } } });
    // 낮음은 값을 견주지 않는다 — 원래 액션이 판정한다.
    const low = await propose("demo_create");
    world.due = "2027-04-04";
    expect((await runYuraAction(deps(), { id: low.id })).ok).toBe(true);
  });

  it("중간 — 대상이 없어졌으면 카드가 그렇게 끝난다", async () => {
    const row = await propose("demo_assign");
    world.gone = true;
    expect(await runYuraAction(deps(), { id: row.id })).toMatchObject({ data: { card: { canRecheck: false, reason: "not_found", status: "failed" } }, ok: true });
    expect(executed()).toEqual([]);
  });

  it("높음 — 둘째 확인 없이는 서버가 거절하고, 고친 글은 다시 검사해 저장한 그 글만 나간다", async () => {
    const row = await propose("demo_send", "안녕하세요");
    expect(await runYuraAction(deps(), { id: row.id })).toMatchObject({ error: "review_required" });
    for (const text of ["", "  ", "x".repeat(51), "a\u0000b", 3]) expect(await reviewYuraAction(deps(), { id: row.id, text }), String(text)).toMatchObject({ error: "invalid" });
    const first = await reviewYuraAction(deps(), { id: row.id });
    const second = await reviewYuraAction(deps(), { id: row.id, text: "고친 글" });
    expect(second).toMatchObject({ data: { card: { card: { body: { text: "고친 글" } }, status: "pending" } }, ok: true });
    if (!first.ok || !second.ok) throw new Error("review");
    // 다른 기기에서 글이 바뀌었으면 앞서 확인한 표시로는 나가지 않는다.
    expect(await runYuraAction(deps(), { id: row.id, reviewToken: first.data.reviewToken })).toMatchObject({ error: "review_required" });
    expect(await runYuraAction(deps(), { id: row.id, reviewToken: second.data.reviewToken })).toMatchObject({ data: { card: { status: "executed", undoUntil: null } }, ok: true });
    expect(executed()).toEqual(["demo_send:고친 글"]);
    expect(await reviewYuraAction(deps(), { id: row.id })).toMatchObject({ error: "already" });
  });

  it("높음 — 시간이 지난 뒤 다시 확인하면 고친 글이 새 카드에 남는다. 낮음의 글은 고칠 수 없다", async () => {
    const row = await propose("demo_send", "처음");
    await kit.patch(row.id, { expires_at: ago(1) });
    expect(await reviewYuraAction(deps(), { id: row.id, text: "고친 글" })).toMatchObject({ error: "expired" });
    expect(await recheckYuraAction(deps(), { id: row.id, text: "고친 글" })).toMatchObject({ data: { card: { card: { body: { text: "고친 글" } } } } });
    const low = await propose();
    expect(await reviewYuraAction(deps(), { id: low.id })).toMatchObject({ error: "invalid" });
  });

  it("일부만 됨 — 안 된 것의 이름 · 까닭과 된 것의 되돌리기", async () => {
    const row = await propose();
    const failed = [{ label: { t: "text", v: "나" } as const, reason: "not_found" as const }];
    world.execute = async () => ({ done: 9, failed, ok: true, undo: { ids: [1] } });
    expect(await runYuraAction(deps(), { id: row.id })).toMatchObject({ data: { card: { result: { done: 9, failed }, status: "partial" } } });
    world.undo = async () => ({ done: 9, ok: true });
    expect(await undoYuraAction(deps(), { id: row.id })).toMatchObject({ data: { card: { result: { done: 9, failed, undo: { done: 9, failed: [] } }, status: "undone" } } });
  });

  it("하나도 안 됨 · 실패 · 밖으로 보내지 못함 · 권한 없음 · 던짐을 구별한다", async () => {
    const cases: Array<[() => Promise<never>, string, string | null, boolean]> = [
      [async () => ({ done: 0, failed: [{ label: { t: "text", v: "x" }, reason: "not_found" }], ok: true }) as never, "failed", "not_found", false],
      [async () => ({ error: "failed", ok: false }) as never, "failed", "failed", true],
      [async () => ({ error: "send_failed", ok: false }) as never, "failed", "send_failed", true],
      [async () => ({ error: "no_permission", ok: false }) as never, "failed", "no_permission", false],
      [async () => ({ error: "unknown", ok: false }) as never, "unknown", null, false],
      [async () => Promise.reject(new Error("socket")), "unknown", null, false],
    ];
    for (const [execute, status, reason, canRecheck] of cases) {
      const row = await propose();
      world.execute = execute;
      expect(await runYuraAction(deps(), { id: row.id })).toMatchObject({ data: { card: { canRecheck, reason, status, undoUntil: null } }, ok: true });
      expect(await runYuraAction(deps(), { id: row.id })).toMatchObject({ error: "already" });
    }
  });

  it("실행 중에 서버가 죽은 줄 — 처음엔 실행 중, 시간이 지나면 「모름」. 다시 실행도 다시 확인도 없다", async () => {
    const row = await propose();
    await kit.store().claim(row.id, "execute", row.input_hash);
    expect(await runYuraAction(deps(), { id: row.id })).toMatchObject({ card: { status: "executing" }, error: "already" });
    await kit.patch(row.id, { claimed_at: ago(YURA_STUCK_MINUTES) });
    expect(await runYuraAction(deps(), { id: row.id })).toMatchObject({ card: { canRecheck: false, status: "unknown" }, error: "already" });
    expect(await recheckYuraAction(deps(), { id: row.id })).toMatchObject({ error: "already" });
    expect(executed()).toEqual([]);
  });

  it("결과를 적지 못하면 「모름」으로 답하고 다시 실행하지 않는다", async () => {
    const row = await propose();
    const store = kit.store();
    expect(await runYuraAction(deps({ store: { ...store, finish: async () => Promise.reject(new Error("db")) } }), { id: row.id })).toMatchObject({ data: { card: { status: "unknown", undoUntil: null } } });
    expect(await runYuraAction(deps(), { id: row.id })).toMatchObject({ error: "already" });
    expect(executed()).toHaveLength(1);
  });

  it("되돌리기 — 한 번만, 10분 안에만, 권한은 다시 보고, 회사가 유라를 멈췄어도 된다", async () => {
    const row = await propose();
    await runYuraAction(deps(), { id: row.id });
    expect(await undoYuraAction(deps({ session: sessionOf({ capabilities: [] }) }), { id: row.id })).toMatchObject({ error: "no_permission" });
    let via: string | undefined;
    world.undo = async () => ((via = currentYuraAction()?.via), { ok: true });
    const stopped = { gate: async (): Promise<YuraChatGate> => ({ ok: false, reason: "ai_off" }), levels: async (): Promise<YuraBundleLevelRead> => ({ levels: new Map([["demo", "off"]]), ok: true }) };
    const both = await Promise.all([undoYuraAction(deps(stopped), { id: row.id }), undoYuraAction(deps(stopped), { id: row.id })]);
    expect(both.filter((out) => out.ok)).toHaveLength(1);
    expect(world.calls.filter((call) => call.startsWith("undo"))).toHaveLength(1);
    expect(via).toBe("yura_undo");
    expect(await undoYuraAction(deps(), { id: row.id })).toMatchObject({ card: { status: "undone" }, error: "already" });

    const late = await propose();
    await runYuraAction(deps(), { id: late.id });
    await kit.patch(late.id, { undo_until: ago(0) });
    expect(await undoYuraAction(deps(), { id: late.id })).toMatchObject({ card: { status: "executed", undoUntil: null }, error: "undo_expired" });
    const waiting = await propose();
    expect(await undoYuraAction(deps(), { id: waiting.id })).toMatchObject({ error: "invalid" });
  });

  it("되돌리지 못함 — 한 일은 그대로 있고 다시 해 볼 수 있다. 던지면 「되돌렸는지 모름」", async () => {
    const row = await propose();
    await runYuraAction(deps(), { id: row.id });
    world.undo = async () => ({ error: "failed", ok: false });
    const out = await undoYuraAction(deps(), { id: row.id });
    expect(out).toMatchObject({ data: { card: { reason: "undo_failed", status: "executed" } } });
    expect(out.ok && out.data.card.undoUntil).toBeTruthy();
    world.undo = async () => Promise.reject(new Error("x"));
    expect(await undoYuraAction(deps(), { id: row.id })).toMatchObject({ data: { card: { reason: "undo_unknown", status: "unknown" } } });
    expect(await undoYuraAction(deps(), { id: row.id })).toMatchObject({ error: "already" });
  });

  it("취소 · 새 카드가 앞 카드를 닫음 — 닫힌 카드는 실행되지 않는다", async () => {
    const first = await propose();
    const second = await propose();
    expect(await runYuraAction(deps(), { id: first.id })).toMatchObject({ card: { reason: "new_card", replacedBy: second.id, status: "cancelled" }, error: "already" });
    expect(await cancelYuraAction(deps(), { id: second.id })).toMatchObject({ data: { card: { reason: null, status: "cancelled" } }, ok: true });
    expect(await runYuraAction(deps(), { id: second.id })).toMatchObject({ error: "already" });
    expect(await cancelYuraAction(deps(), { id: second.id })).toMatchObject({ error: "already" });
    expect(executed()).toEqual([]);
  });

  it("확인 뒤 회사를 바꾸면 — 액션은 세션을 받지 못하고, 카드는 「모름」이 아니라 회사가 바뀐 까닭으로 끝난다", async () => {
    // 원래 액션의 가드 흉내: 세션이 없으면 redirect 처럼 던진다.
    const action = (organization: string) => async () => {
      if (!yuraScopedSession({ organization: { id: organization }, user: { id: ANNA } })) throw new Error("NEXT_REDIRECT");
      world.calls.push(`ran:${organization}`);
      return { ok: true, undo: { id: 1 } } as const;
    };
    const row = await propose();
    world.execute = action(ORG_B);
    expect(await runYuraAction(deps(), { id: row.id })).toMatchObject({ data: { card: { canRecheck: true, reason: "company_changed", status: "failed" } }, ok: true });
    expect(world.calls).not.toContain(`ran:${ORG_B}`);
    // 결과로 거절하는 액션도 같다.
    const second = await propose();
    world.execute = async () => (yuraScopedSession({ organization: { id: ORG_B }, user: { id: ANNA } }) ? { ok: true } : { error: "no_permission", ok: false });
    expect(await runYuraAction(deps(), { id: second.id })).toMatchObject({ data: { card: { reason: "company_changed", status: "failed" } } });
    // 한 번은 세션을 받은 뒤 막혔으면 앞의 일이 됐을 수 있다 — 던지면 모름.
    const third = await propose();
    world.execute = async () => {
      await action(ORG)();
      return action(ORG_B)();
    };
    expect(await runYuraAction(deps(), { id: third.id })).toMatchObject({ data: { card: { status: "unknown" } } });

    const done = await propose();
    world.execute = action(ORG);
    await runYuraAction(deps(), { id: done.id });
    world.undo = action(ORG_B);
    const undone = await undoYuraAction(deps(), { id: done.id });
    expect(undone).toMatchObject({ data: { card: { reason: "company_changed", status: "executed" } } });
    expect(undone.ok && undone.data.card.undoUntil).toBeTruthy();
    expect(yuraScopedSession({ organization: { id: ORG_B }, user: { id: ANNA } })).not.toBeNull();
  });

  it("높음 — 확인하는 사이 값이 바뀌었으면 「새로 바뀜」을 단 새 카드를 보이고, 고친 글은 이어진다", async () => {
    for (const text of ["고친 글", undefined]) {
      world.due = "2027-01-02";
      const row = await propose("demo_send", "처음");
      world.due = "2027-05-05";
      const out = await reviewYuraAction(deps(), { id: row.id, text });
      expect(out).toMatchObject({ card: { reason: "changed", status: "failed" }, error: "changed", next: { card: { body: { text: text ?? "처음" }, fields: [{ changed: true, value: { v: "2027-05-05" } }, {}] }, status: "pending" }, ok: false });
      const next = !out.ok && out.next ? out.next.id : "";
      const reviewed = await reviewYuraAction(deps(), { id: next });
      expect(await runYuraAction(deps(), { id: next, reviewToken: reviewed.ok ? reviewed.data.reviewToken : "" })).toMatchObject({ data: { card: { status: "executed" } } });
    }
  });

  it("고친 글이 저장된 카드는 그렇다고 알린다", async () => {
    const row = await propose("demo_send", "처음");
    expect((await reviewYuraAction(deps(), { id: row.id })) as never).not.toHaveProperty("data.card.card.body.edited");
    expect(await reviewYuraAction(deps(), { id: row.id, text: "고친 글" })).toMatchObject({ data: { card: { card: { body: { edited: true, text: "고친 글" } } } } });
    // 다시 고치지 않고 확인만 해도 표시는 남는다.
    expect(await reviewYuraAction(deps(), { id: row.id })).toMatchObject({ data: { card: { card: { body: { edited: true } } } } });
  });

  it("결과는 적혔는데 답만 잃었으면 — 줄을 다시 읽어 됐다고 답한다", async () => {
    for (const lose of [async () => null, async () => Promise.reject(new Error("socket"))]) {
      const row = await propose();
      const store = kit.store();
      const finish: typeof store.finish = async (id, end) => (await store.finish(id, end), lose());
      expect(await runYuraAction(deps({ store: { ...store, finish } }), { id: row.id })).toMatchObject({ data: { card: { status: "executed" } } });
    }
  });

  it("시간이 지난 카드는 관계없는 새 카드가 나와도 「다시 확인하기」를 잃지 않는다", async () => {
    const row = await propose();
    await kit.patch(row.id, { expires_at: ago(1) });
    await propose();
    expect(await kit.row(row.id)).toMatchObject({ reason: null, replaced_by: null, status: "expired" });
    expect(await recheckYuraAction(deps(), { id: row.id })).toMatchObject({ data: { card: { status: "pending" } }, ok: true });
  });

  it("도구의 까닭 키 — 카드에 남고, 다시 해도 같으면 「다시 확인하기」가 없다", async () => {
    const cases: Array<[Record<string, unknown>, boolean]> = [[{ error: "failed", final: true, ok: false, why: "leave_limit" }, false], [{ error: "failed", ok: false, why: "leave_limit" }, true]];
    for (const [outcome, canRecheck] of cases) {
      const row = await propose();
      world.execute = async () => outcome as never;
      expect(await runYuraAction(deps(), { id: row.id })).toMatchObject({ data: { card: { canRecheck, reason: "failed", result: { done: 0, why: "leave_limit" }, status: "failed" } } });
      expect(await recheckYuraAction(deps(), { id: row.id })).toMatchObject(canRecheck ? { ok: true } : { error: "already" });
    }
    // 여러 건이 모두 같은 까닭이면 카드의 까닭이 된다.
    const row = await propose();
    const item = { label: { t: "text", v: "x" } as const, reason: "failed" as const, why: "own_request" };
    world.execute = async () => ({ done: 0, failed: [item, item], ok: true });
    expect(await runYuraAction(deps(), { id: row.id })).toMatchObject({ data: { card: { result: { why: "own_request" } } } });
    // 카드를 만들 때 · 누르는 순간에 걸린 까닭도 전한다.
    const medium = await propose("demo_assign");
    world.refuse = "leave_limit";
    expect(await runYuraAction(deps(), { id: medium.id })).toMatchObject({ error: "failed", why: "leave_limit" });
    const tool = DEMO.tools[0];
    expect(await prepareYuraProposal(DEMO, tool, { title: "a" }, { session: sessionOf(), surface: "admin", today: "2027-01-01" }, deps().loaders)).toEqual({ error: "failed", ok: false, why: "leave_limit" });
  });

  it("되돌리기의 까닭은 마지막 것만 — 앞서 못 되돌린 까닭이 남지 않는다", async () => {
    const other = { organization: { id: ORG_B }, user: { id: ANNA } };
    const next: Array<[() => Promise<never>, Record<string, unknown>]> = [
      [async () => ({ error: "failed", ok: false }) as never, { reason: "undo_failed", status: "executed" }],
      [async () => (yuraScopedSession(other), { error: "no_permission", ok: false }) as never, { reason: "company_changed", status: "executed" }],
      [async () => ({ error: "unknown", ok: false }) as never, { reason: "undo_unknown", status: "unknown" }],
      [async () => ({ ok: true }) as never, { reason: null, status: "undone" }],
    ];
    for (const [undo, expected] of next) {
      const row = await propose();
      await runYuraAction(deps(), { id: row.id });
      world.undo = async () => ({ error: "failed", ok: false, why: "own_request" });
      expect(await undoYuraAction(deps(), { id: row.id })).toMatchObject({ data: { card: { reason: "undo_failed", result: { why: "own_request" } } } });
      world.undo = undo;
      const out = await undoYuraAction(deps(), { id: row.id });
      expect(out).toMatchObject({ data: { card: { ...expected, result: { done: 1 } } } });
      expect(out.ok && out.data.card.result?.why).toBeUndefined();
    }
  });

  it("날짜 범위 · 두 칸 표 · 모두에게 알림의 사람 수 — 저장하고 다시 읽어도 그대로다", async () => {
    world.card = {
      fields: [{ label: "stay", value: { from: "2027-01-02", t: "dates", to: "2027-01-05" } }],
      notify: { count: 12, kind: "everyone" },
      table: { columns: ["task", "due"], rows: [{ after: null, before: { t: "date", v: "2027-01-02" }, id: "1", label: { t: "text", v: "one" } }] },
    };
    const row = await propose();
    expect((await kit.store().load(row.id))?.card).toMatchObject(world.card);
    expect(await runYuraAction(deps(), { id: row.id })).toMatchObject({ data: { card: { card: world.card, status: "executed" } } });
  });

  it("실패가 200건을 넘어도 전체 수는 맞다", async () => {
    const row = await propose();
    world.execute = async () => ({ done: 5, failed: Array.from({ length: 250 }, () => ({ label: { t: "text", v: "x" } as const, reason: "failed" as const })), ok: true });
    const out = await runYuraAction(deps(), { id: row.id });
    expect(out).toMatchObject({ data: { card: { result: { done: 5, failedCount: 250 }, status: "partial" } } });
    expect(out.ok && out.data.card.result?.failed).toHaveLength(200);
    expect(out.ok && yuraCardFact(out.data.card)).toContain("(5 done, 250 not done)");
  });

  it("카드에는 서버의 지금 시각이 있다 — 화면 시계가 틀려도 남은 시간이 맞다", async () => {
    const row = await propose();
    const now = new Date(Date.parse(row.created_at) + 1000);
    expect(await cancelYuraAction(deps({ now: () => now }), { id: row.id })).toMatchObject({ data: { card: { serverNow: now.toISOString() } } });
  });

  it("입력 검사가 던져도 그 도구만 실패한다", async () => {
    const tool = { ...DEMO.tools[0], write: { ...DEMO.tools[0].write!, parse: () => { throw new Error("bad"); } } };
    expect(await prepareYuraProposal(DEMO, tool, { title: "a" }, { session: sessionOf(), surface: "admin", today: "2027-01-01" }, deps().loaders)).toEqual({ error: "failed", ok: false });
  });

  it("모델에게 주는 사실 — 일부만 되돌렸으면 건수를 말한다", () => {
    const undo = { done: 7, failed: [], failedCount: 2 };
    expect(yuraCardFact({ reason: null, result: { done: 9, failed: [], failedCount: 0, undo }, status: "undone", tool: "demo_create" })).toBe("demo_create: it was done and then the person undid only part of it (7 undone, 2 not undone)");
  });

  it("모델에게 주는 사실 한 줄에는 이름 · 글이 없다", async () => {
    const row = await propose("demo_create", "비밀 제목");
    const out = await runYuraAction(deps(), { id: row.id });
    const fact = out.ok ? yuraCardFact(out.data.card) : "";
    expect(fact).toBe("demo_create: the person confirmed it and it was done");
    expect(yuraCardFact({ reason: "send_failed", result: null, status: "failed", tool: "demo_send" })).toContain("[send_failed]");
  });
});
