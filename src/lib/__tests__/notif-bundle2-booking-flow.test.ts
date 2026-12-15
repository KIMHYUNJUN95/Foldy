// 알림 연결 묶음 2 — 당일 예약 알림 재료가 실제 저장 흐름(저장돼 있던 Beds24 상태 → 이번 배달)에서 이어지는지.
// 문의 · 요청 → 확정 = 「새 예약」, 확정된 적 없는 문의 · 요청의 취소(거절 · 만료) = 알리지 않음, 확정 예약 취소 = 「당일 취소」.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";

const notices = vi.hoisted(() => [] as unknown[]);
vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ after: (task: () => unknown) => void task() }));
vi.mock("@/lib/beds24/room-sync", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/beds24/room-sync")>()),
  syncBeds24PropertyAndRoom: async () => ({ propertyId: null, roomId: null, roomStatus: null, skipped: [] }),
}));
vi.mock("@/lib/beds24/live-signal", () => ({ signalBeds24Change: async () => {} }));
vi.mock("@/lib/beds24/inventory-sync", () => ({ syncBeds24InventoryMinimumStayThrottled: async () => {} }));
vi.mock("@/lib/notifications/sources/reservations", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/notifications/sources/reservations")>()),
  scheduleReservationNotice: (notice: unknown) => notices.push(notice),
}));

import { processBeds24WebhookBooking } from "@/lib/beds24/process-webhook-booking";
import { planReservationNotice, type ReservationNotice } from "@/lib/notifications/sources/reservations";

const ORG = "org-1";

/** reservations 표 하나만 기억하는 아주 작은 가짜 — 저장돼 있던 줄(Beds24 상태 포함)을 돌려주고, 쓰기는 id 만 돌려준다. */
function fakeDb(stored: { status: string; rawStatus: string }) {
  const row = {
    id: "r-1",
    source: "beds24",
    source_reservation_id: "HM1",
    status: stored.status,
    room_label: "201",
    guest_name: "Test Guest",
    check_in_date: "2026-12-15",
    check_out_date: "2026-12-17",
    raw_book_id: "900001",
    raw_id: null,
    raw_status: stored.rawStatus,
  };
  const from = (table: string) => {
    let writing = false;
    let deleting = false;
    const result = () =>
      table === "reservations"
        ? writing
          ? { data: deleting ? [] : [{ id: "r-1" }], error: null }
          : { data: [row], error: null }
        : { data: [], error: null };
    const chain: Record<string, unknown> = {};
    for (const op of ["select", "eq", "neq", "in", "not", "is", "limit", "order", "or", "gte", "lte", "like"]) {
      chain[op] = () => chain;
    }
    for (const op of ["update", "upsert", "delete", "insert"]) {
      chain[op] = (values?: { status?: string; raw_payload?: { status?: string } }) => {
        writing = true;
        deleting = op === "delete";
        // 실제 표처럼 쓰기가 다음 읽기에 보인다(취소 정리가 같은 줄을 다시 읽는다).
        if (table === "reservations" && (op === "update" || op === "upsert") && values) {
          if (values.status) row.status = values.status;
          if (values.raw_payload?.status) row.raw_status = values.raw_payload.status;
        }
        return chain;
      };
    }
    chain.single = async () => {
      const r = result();
      return { data: Array.isArray(r.data) ? (r.data[0] ?? null) : r.data, error: null };
    };
    chain.maybeSingle = async () => ({ data: table === "reservations" && writing ? { id: "r-1" } : null, error: null });
    chain.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => Promise.resolve(result()).then(resolve, reject);
    return chain;
  };
  return { from, rpc: async () => ({ data: null, error: null }) } as unknown as SupabaseClient<Database>;
}

const payload = (status: string) => ({
  bookId: "900001",
  id: 900001,
  apiReference: "HM1",
  status,
  propName: "Harbor A",
  roomName: "201",
  arrival: "2026-12-15",
  departure: "2026-12-17",
  firstName: "Test",
  lastName: "Guest",
});

const run = (stored: { status: string; rawStatus: string }, status: string) =>
  processBeds24WebhookBooking({ payload: payload(status), organizationIdDefault: ORG, supabase: fakeDb(stored), envTokenAllowed: false });

beforeEach(() => {
  notices.length = 0;
});

describe("당일 예약 알림 — 저장 흐름에서 이어짐", () => {
  it("예약 요청 → 확정: 저장 결과에 확정 표시가 붙고 「새 예약」 하나", async () => {
    const result = await run({ status: "confirmed", rawStatus: "request" }, "confirmed");
    expect(result).toMatchObject({ ok: true, mode: "upserted", confirmedFromInquiry: { organizationId: ORG, checkInDate: "2026-12-15" } });
    expect(notices).toHaveLength(1);
    const plan = planReservationNotice(notices[0] as ReservationNotice, "2026-12-15");
    expect(plan).toMatchObject({ eventKey: "reservation.same_day_new", dedupeKey: "reservation_same_day_new:r-1" });
  });

  it("확정 → 확정(같은 내용 재배달)은 아무것도 없다", async () => {
    const result = await run({ status: "confirmed", rawStatus: "confirmed" }, "confirmed");
    expect(result).toMatchObject({ ok: true, mode: "upserted" });
    expect((result as { confirmedFromInquiry?: unknown }).confirmedFromInquiry).toBeUndefined();
    expect(notices).toHaveLength(0);
  });

  it("확정된 적 없는 예약 요청이 거절 · 만료(취소)되면 활동은 남기되 당일 취소는 울리지 않는다", async () => {
    const result = await run({ status: "confirmed", rawStatus: "request" }, "cancelled");
    expect(result).toMatchObject({ ok: true, mode: "cancelled_existing_rows", cancelledPendingInquiry: true });
    expect((result as { activity?: { kind: string } }).activity?.kind).toBe("cancelled");
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({ kind: "cancelled", pendingInquiry: true });
    expect(planReservationNotice(notices[0] as ReservationNotice, "2026-12-15")).toBeNull();
  });

  it("확정 예약의 취소는 「당일 취소」", async () => {
    const result = await run({ status: "confirmed", rawStatus: "confirmed" }, "cancelled");
    expect(result).toMatchObject({ ok: true, mode: "cancelled_existing_rows" });
    expect((result as { cancelledPendingInquiry?: boolean }).cancelledPendingInquiry).toBeUndefined();
    const plan = planReservationNotice(notices[0] as ReservationNotice, "2026-12-15");
    expect(plan).toMatchObject({ eventKey: "reservation.same_day_cancel", dedupeKey: "reservation_same_day_cancel:r-1" });
  });
});
