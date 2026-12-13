import "server-only";

import { after } from "next/server";

/** 엔진 결과 중 로그로 남길 것만 — 사람 id · 내용은 남기지 않는다(개수 · 이유만). */
export function describeUndelivered(result: unknown): Record<string, unknown> | null {
  if (!result || typeof result !== "object" || !("status" in result)) return null;
  const r = result as { status: unknown; reason?: unknown; failed?: unknown; pushFailed?: unknown };
  if (r.status === "failed") return { status: "failed", reason: r.reason, failed: r.failed };
  if (r.status === "queued" && ((Number(r.failed) || 0) > 0 || (Number(r.pushFailed) || 0) > 0)) {
    return { status: "incomplete", failed: r.failed, pushFailed: r.pushFailed };
  }
  return null;
}

/**
 * 알림 원본(N3) 공용 — 업무 쓰기가 끝난 뒤 응답 다음에(`after`) 알림을 넣는다. 실패해도 사용자 동작은 그대로(로그만, 메시지만).
 * 던진 오류뿐 아니라 엔진이 `failed`(아무에게도 못 넣음) · 일부 실패를 돌려줘도 로그를 남긴다.
 * `after` 를 못 쓰는 곳(크론 · 스크립트)에서는 그냥 돌린다.
 */
export function scheduleNotificationSource(label: string, task: () => Promise<unknown>): void {
  const run = () =>
    Promise.resolve()
      .then(task)
      .then((result) => {
        const undelivered = describeUndelivered(result);
        if (undelivered) console.error(`[notifications] ${label} not delivered`, undelivered);
      })
      .catch((error: unknown) => {
        console.error(`[notifications] ${label} failed`, error instanceof Error ? error.message : "unknown");
      });
  try {
    after(run);
  } catch {
    void run();
  }
}
