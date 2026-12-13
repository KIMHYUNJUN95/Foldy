"use client";

// 「컴플레인 등록」 버튼 + 등록 패널의 열림 상태만 들고 있는 얇은 클라이언트 경계.
// 콘솔 본체(`complaints-console.tsx`)는 서버 컴포넌트라 상태를 가질 수 없어서 여기로 분리한다.

import { useState } from "react";
import { Plus } from "lucide-react";
import {
  ComplaintCreatePanel,
  type CreatePanelLabels,
} from "@/components/admin/complaints/complaint-create-panel";
import type { PlacePickRow, ReservationPickRow } from "@/lib/complaint-reservations";

type Props = {
  label: string;
  labels: CreatePanelLabels;
  reservations: ReservationPickRow[];
  places: PlacePickRow[];
  /**
   * 주소 `?new=1` 로 들어오면 처음부터 열어 둔다(N2.5 — 대시보드 예약 패널의 「불만 접수」가 여기로 온다).
   * `initialReservationId` = 그 예약을 미리 골라 둔다(목록에 없으면 무시).
   */
  initialOpen?: boolean;
  initialReservationId?: string | null;
};

export function ComplaintCreateLauncher({
  label,
  labels,
  reservations,
  places,
  initialOpen = false,
  initialReservationId = null,
}: Props) {
  const [open, setOpen] = useState(initialOpen);

  const close = () => {
    setOpen(false);
    // 새로 고침해도 다시 열리지 않게 주소의 「열기」 표시만 지운다(나머지 거르기는 그대로).
    if (initialOpen && typeof window !== "undefined") {
      const url = new URL(window.location.href);
      if (url.searchParams.has("new") || url.searchParams.has("reservationId")) {
        url.searchParams.delete("new");
        url.searchParams.delete("reservationId");
        window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}`);
      }
    }
  };

  return (
    <>
      <button type="button" className="cxw-create" onClick={() => setOpen(true)}>
        <Plus aria-hidden="true" />
        {label}
      </button>
      {open ? (
        <ComplaintCreatePanel
          labels={labels}
          reservations={reservations}
          places={places}
          initialReservationId={initialReservationId}
          onClose={close}
        />
      ) : null}
    </>
  );
}
