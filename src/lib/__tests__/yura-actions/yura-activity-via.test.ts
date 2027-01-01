import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 활동 로그의 「유라로」(문서 51c §6-3) — 실행 맥락이 로그 쓰기까지, 응답 뒤(`after`)까지 이어지는가.
 * `after` 는 흉내가 아니라 Next 의 실제 코드(AfterContext)를 돌린다.
 */
// await 가 꼭 있어야 한다 — 없으면 아래 import 가 먼저 돌아 Next 가 가짜 저장소를 만들 때가 있다.
await vi.hoisted(async () => {
  // Next 서버가 시작할 때 하는 일(node-environment) — 실제 맥락 저장소를 쓰게 한다.
  Object.assign(globalThis, { AsyncLocalStorage: (await import("node:async_hooks")).AsyncLocalStorage });
});
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "user-agent": "test" }) }));
const inserted: Array<Record<string, unknown>> = [];
vi.mock("@/lib/supabase/service", () => ({
  getSupabaseServiceClient: () => ({ from: () => ({ insert: async (row: Record<string, unknown>) => (inserted.push(row), { error: null }) }) }),
}));

import { after } from "next/server";
import { AfterContext } from "next/dist/server/after/after-context";
import { workAsyncStorage } from "next/dist/server/app-render/work-async-storage.external";
import { workUnitAsyncStorage } from "next/dist/server/app-render/work-unit-async-storage.external";
import { logActivity, logActivityAfterResponse, logSystemActivity } from "@/lib/activity-log";
import { currentYuraAction, runAsYuraAction, type YuraActionScope } from "@/lib/ai-yura/actions/action-context";

const ORG = "11111111-1111-4111-8111-111111111111";
const REF = "22222222-2222-4222-8222-222222222222";
const entry = { action: "task.create", actorUserId: "33333333-3333-4333-8333-333333333333", feature: "tasks" as const, metadata: { a: 1 }, organizationId: ORG };
const scope: YuraActionScope = { organizationId: ORG, userId: entry.actorUserId, card: { copy: "demo", fields: [{ label: "due", value: { t: "date", v: "2027-01-02" } }], proposed_at: "2027-01-01T00:00:00Z" }, ref: REF, via: "yura" };

/** Next 의 요청 범위를 만들고, 요청이 끝난 뒤 미룬 일이 모두 돌 때까지 기다린다. */
async function inRequest(run: () => Promise<unknown>) {
  const waiting: Array<Promise<unknown>> = [];
  const closers: Array<() => void> = [];
  const afterContext = new AfterContext({ onClose: (fn: () => void) => closers.push(fn), onTaskError: undefined, waitUntil: (p: Promise<unknown>) => void waiting.push(p) });
  type Work = Parameters<typeof workAsyncStorage.run>[0];
  type Unit = Parameters<typeof workUnitAsyncStorage.run>[0];
  await workAsyncStorage.run({ afterContext, route: "/t" } as unknown as Work, () => workUnitAsyncStorage.run({ phase: "action", type: "request" } as unknown as Unit, run));
  const before = inserted.length;
  for (const close of closers) close();
  await Promise.all(waiting);
  return { deferred: inserted.length - before };
}

beforeEach(() => void (inserted.length = 0));

describe("유라 실행 맥락 → 활동 로그", () => {
  it("맥락 밖의 기록은 새 칸을 보내지 않는다(운영 DB 에 칸이 없어도 저장된다)", async () => {
    await logActivity(entry);
    await logSystemActivity({ action: "x", feature: "other", organizationId: ORG, source: "cron" });
    expect(inserted).toHaveLength(2);
    for (const row of inserted) {
      expect(row).not.toHaveProperty("via");
      expect(row).not.toHaveProperty("via_ref");
      expect(row.metadata).not.toHaveProperty("yura_card");
    }
  });

  it("맥락 안 — 그 회사 · 그 사람의 줄에만 붙는다. 시스템 줄 · 다른 회사 · 다른 사람의 줄에는 붙지 않는다", async () => {
    const other = "55555555-5555-4555-8555-555555555555";
    await runAsYuraAction(scope, async () => {
      await logActivity(entry);
      await logSystemActivity({ action: "x", feature: "other", organizationId: ORG, source: "price_job" });
      // 가격 액션의 after(kickWorker) 는 모든 회사의 대기 작업을 돌린다.
      await logSystemActivity({ action: "x", feature: "other", organizationId: other, source: "price_job" });
      await logActivity({ ...entry, organizationId: other });
      await logActivity({ ...entry, actorUserId: other });
    });
    expect(inserted[0]).toMatchObject({ actor_user_id: entry.actorUserId, metadata: { a: 1, yura_card: scope.card }, via: "yura", via_ref: REF });
    expect(inserted).toHaveLength(5);
    for (const row of inserted.slice(1)) {
      expect(row).not.toHaveProperty("via");
      expect(row.metadata).not.toHaveProperty("yura_card");
    }
    expect(currentYuraAction()).toBeUndefined();
  });

  it("응답 뒤에 도는 기록에도 이어진다 — logActivityAfterResponse · 액션이 직접 부른 after · 그 안의 after", async () => {
    const { deferred } = await inRequest(() =>
      runAsYuraAction({ ...scope, via: "yura_undo" }, async () => {
        await logActivityAfterResponse(entry);
        after(async () => {
          await logActivity(entry);
          after(() => logActivity(entry));
        });
        expect(inserted).toHaveLength(0);
      }),
    );
    expect(deferred).toBe(3);
    expect(inserted.map((row) => [row.via, row.via_ref])).toEqual(Array(3).fill(["yura_undo", REF]));
  });

  it("같은 요청의 맥락 밖 기록 · 동시에 도는 다른 실행과 섞이지 않는다", async () => {
    const other = "44444444-4444-4444-8444-444444444444";
    await inRequest(async () => {
      await Promise.all([
        runAsYuraAction(scope, async () => logActivityAfterResponse(entry)),
        runAsYuraAction({ ...scope, ref: other }, async () => logActivityAfterResponse(entry)),
      ]);
      await logActivityAfterResponse(entry);
    });
    expect(inserted.map((row) => row.via_ref ?? null).sort()).toEqual([REF, other, null].sort());
  });

  it("요청 밖이라 after 를 못 써도 이어진다", async () => {
    await runAsYuraAction(scope, () => logActivityAfterResponse(entry));
    await vi.waitFor(() => expect(inserted).toHaveLength(1));
    expect(inserted[0].via).toBe("yura");
  });
});
