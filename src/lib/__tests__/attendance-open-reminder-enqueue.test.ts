// 퇴근 미등록 안내(N2) — 공용 엔진으로 넣는다(웹 푸시 대기열 포함). 결과 → { created, failed } 변환.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({
  calls: [] as unknown[],
  result: { status: "queued", created: 1, failed: 0 } as unknown,
  throws: false,
}));

vi.mock("@/lib/notifications/enqueue", () => ({
  enqueueNotification: async (_service: unknown, input: unknown) => {
    state.calls.push(input);
    if (state.throws) throw new Error("boom");
    return state.result;
  },
}));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => ({}) }));

import { createAttendanceOpenSessionReminder } from "@/lib/notifications/create";

const params = { organizationId: "org-1", userId: "u-1", tokyoDate: "2026-12-11", sessionId: "s-1" };

beforeEach(() => {
  state.calls = [];
  state.result = { status: "queued", created: 1, failed: 0 };
  state.throws = false;
});

describe("퇴근 미등록 안내 → 엔진", () => {
  it("카탈로그 attendance.missing_clock_out · 본인만 · 날짜별 중복 키", async () => {
    expect(await createAttendanceOpenSessionReminder({} as never, params)).toEqual({ created: true, failed: false });
    expect(state.calls).toEqual([
      {
        organizationId: "org-1",
        eventKey: "attendance.missing_clock_out",
        subjectUserIds: ["u-1"],
        href: "/mobile/attendance",
        sourceType: "attendance",
        sourceId: "s-1",
        dedupeKey: "attendance_open_reminder:2026-12-11",
        payload: { event: "open_session_reminder", subjectUserId: "u-1", sessionId: "s-1" },
      },
    ]);
  });

  it("이미 받음(0건) · 끔 → 만들지 않음, 실패 아님", async () => {
    state.result = { status: "queued", created: 0, failed: 0 };
    expect(await createAttendanceOpenSessionReminder({} as never, params)).toEqual({ created: false, failed: false });
    state.result = { status: "skipped", reason: "suppressed" };
    expect(await createAttendanceOpenSessionReminder({} as never, params)).toEqual({ created: false, failed: false });
  });

  it("쓰기 실패 · 예외 → failed", async () => {
    state.result = { status: "failed", reason: "insert_failed", failed: 1 };
    expect(await createAttendanceOpenSessionReminder({} as never, params)).toEqual({ created: false, failed: true });
    state.throws = true;
    expect(await createAttendanceOpenSessionReminder({} as never, params)).toEqual({ created: false, failed: true });
  });
});
