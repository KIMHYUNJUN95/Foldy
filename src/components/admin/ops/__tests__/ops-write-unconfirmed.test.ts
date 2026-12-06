import { describe, expect, it, vi } from "vitest";

// 화면 조각이 서버 액션 모듈을 함께 들여오므로 서버 전용 표시만 비운다.
vi.mock("server-only", () => ({}));
vi.mock("@/actions/ops-calendar", () => ({}));
vi.mock("@/components/admin/ops/ops-reads", () => ({}));

import { bookingErrorText, type BookingPanelCopy } from "@/components/admin/ops/ops-booking-panel";
import { reservationEditErrorText, type ReservationEditCopy } from "@/components/admin/ops/ops-reservation-edit";
import { reservationMoveErrorText, type ReservationMoveCopy } from "@/components/admin/ops/ops-reservation-move";
import { reservationCancelErrorText, type ReservationCardCopy } from "@/components/admin/ops/ops-reservation-panel";
import { OPS_WRITE_UNCONFIRMED, settleOpsAction } from "@/components/admin/ops/ops-write-tracker";

/**
 * 예약 쓰기가 **던지면** 요청이 Beds24 까지 갔는지 모른다(2026-12-07 리뷰). 「아무것도 안 됐다(rcErrBeds24 · mbErrBeds24)」로
 * 말하면 직원이 다시 눌러 예약이 겹칠 수 있다 — 「됐는지 확인하지 못했다」 문구로 이어져야 한다.
 */
const copy = new Proxy({} as Record<string, string>, { get: (_, key) => String(key) });

describe("예약 쓰기가 던졌을 때", () => {
  it("settleOpsAction 이 OPS_WRITE_UNCONFIRMED 를 돌려준다", async () => {
    const result = await settleOpsAction(async (): Promise<{ ok: true }> => {
      throw new Error("network");
    }, OPS_WRITE_UNCONFIRMED);
    expect(result).toEqual({ error: "unconfirmed", ok: false });
  });

  it("수기 예약은 mbErrUnconfirmed — 「만들어지지 않음」이 아니다", () => {
    expect(bookingErrorText(copy as unknown as BookingPanelCopy, OPS_WRITE_UNCONFIRMED)).toBe("mbErrUnconfirmed");
  });

  it("옮기기 · 수정 · 취소는 rsErrUnconfirmed — 「취소되지 않음」이 아니다", () => {
    expect(reservationMoveErrorText(copy as unknown as ReservationMoveCopy, OPS_WRITE_UNCONFIRMED)).toBe("rsErrUnconfirmed");
    expect(reservationEditErrorText(copy as unknown as ReservationEditCopy, OPS_WRITE_UNCONFIRMED.error)).toBe(
      "rsErrUnconfirmed",
    );
    expect(reservationCancelErrorText(copy as unknown as ReservationCardCopy, OPS_WRITE_UNCONFIRMED)).toBe(
      "rsErrUnconfirmed",
    );
  });
});
