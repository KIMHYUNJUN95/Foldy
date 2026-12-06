import { describe, expect, it, vi } from "vitest";

vi.mock("@/components/admin/ops/ops-reads", () => ({ fetchPriceJobStatus: vi.fn() }));

import { settleOpsAction, submitOpsWrite } from "@/components/admin/ops/ops-write-tracker";

/**
 * 판매 캘린더 가격 · 최소숙박 쓰기(`runWrite`)는 서버 액션이 **던지면**(네트워크 끊김 · 서버 액션 오류) 흐린 값과
 * 「반영 중」이 영영 남았다(2026-12-07 점검). `submitOpsWrite` 가 던짐을 「접수 실패」 결과로 바꿔 `runWrite` 의
 * 되돌리기 경로를 그대로 타게 한다.
 */
describe("submitOpsWrite", () => {
  it("서버 액션이 던지면 접수 실패(enqueue_failed)로 돌려준다", async () => {
    const result = await submitOpsWrite(async () => {
      throw new Error("network");
    });
    expect(result).toEqual({ error: "enqueue_failed", ok: false });
  });

  it("성공 결과는 그대로 넘긴다", async () => {
    const ok = { cells: 2, jobId: "job-1", ok: true as const, skippedDates: [], targetRooms: 1 };
    expect(await submitOpsWrite(async () => ok)).toBe(ok);
  });

  it("서버가 돌려준 실패도 그대로 넘긴다", async () => {
    const failed = { error: "past_date" as const, ok: false as const };
    expect(await submitOpsWrite(async () => failed)).toBe(failed);
  });
});

/**
 * 예약 옮기기 · 되돌리기처럼 결과 모양이 다른 액션도 같은 규칙 — 던지면 호출한 쪽이 준 실패 결과로 바꾼다(2026-12-07).
 * 그래야 「옮기는 중」 · 「되돌리는 중」이 풀리고 늘 쓰던 실패 문구가 뜬다.
 */
describe("settleOpsAction", () => {
  it("던지면 넘겨준 실패 결과를 돌려준다", async () => {
    const result = await settleOpsAction(
      async (): Promise<{ ok: true } | { ok: false; error: string }> => {
        throw new Error("network");
      },
      { error: "beds24_failed", ok: false },
    );
    expect(result).toEqual({ error: "beds24_failed", ok: false });
  });

  it("던지지 않으면 결과를 그대로 넘긴다", async () => {
    type Result = { ok: true } | { ok: false; error: string };
    const result = await settleOpsAction<Result>(async () => ({ ok: true }), { error: "x", ok: false });
    expect(result).toEqual({ ok: true });
  });
});
