/**
 * 화면 먼저 바꾸고 서버가 실패하면 되돌리는 변경 하나 — 알림함 지우기 · 모두 읽음(2026-12-17).
 * 움직임이 끝난 뒤(`delayMs`) `settle` 로 굳힌다. 실패가 그보다 먼저 오면 예약을 취소한 뒤 되돌린다 —
 * 취소하지 않으면 되돌린 다음에 굳어져, 서버에는 남은 줄이 화면에서만 사라진다.
 */
export async function runOptimisticChange(change: {
  delayMs: number;
  settle: () => void;
  commit: () => Promise<{ ok: boolean }>;
  rollback: () => void;
  done: () => void;
}): Promise<void> {
  const timer = setTimeout(change.settle, change.delayMs);
  const result = await change.commit().catch(() => ({ ok: false }));
  if (!result.ok) {
    clearTimeout(timer);
    change.rollback();
    return;
  }
  change.done();
}

type ReadAllRun = { state: "pending" | "done" | "failed"; covered: string[] };

/**
 * 「더 보기」를 기다리는 동안의 「모두 읽음」 — 늦게 온 줄을 읽음으로 볼지, 실패하면 무엇을 되돌릴지(2026-12-17).
 * 옛 쪽은 「모두 읽음」이 저장되기 전에 읽혔을 수 있어 서버 값이 안 읽음이어도 읽음으로 보이고, 실패하면 다시 안 읽음이다.
 */
export function createReadAllRuns() {
  const runs: ReadAllRun[] = [];
  return {
    /** 「모두 읽음」 시작. `fail` 은 그 사이 읽음으로 보인 늦은 줄을 돌려준다 — 같이 되돌린다. */
    begin() {
      const run: ReadAllRun = { state: "pending", covered: [] };
      runs.push(run);
      return {
        done: () => void (run.state = "done"),
        fail: (): string[] => {
          run.state = "failed";
          return run.covered;
        },
      };
    },
    /** 「더 보기」 시작 — 돌려준 함수에 받은 안 읽은 줄을 주면, 그중 읽음으로 보일 줄을 준다. */
    watch() {
      const finished = new Set(runs.filter((run) => run.state !== "pending"));
      return (unreadIds: string[]): string[] => {
        const live = runs.filter((run) => !finished.has(run) && run.state !== "failed");
        if (live.length === 0) return [];
        // 하나라도 성공했으면 확정, 모두 기다리는 중이면 그 결과를 따른다.
        if (live.every((run) => run.state === "pending")) live[live.length - 1].covered.push(...unreadIds);
        return unreadIds;
      };
    },
  };
}
