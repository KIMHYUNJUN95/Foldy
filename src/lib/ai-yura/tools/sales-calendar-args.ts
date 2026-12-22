import { stayNights } from "@/lib/ops-manual-booking";
import { addDays } from "@/lib/ops-revenue";

/**
 * 판매 캘린더 「객실 옮기기」 패널이 `loadReservationMoveTargets` 에 넣는 인자를 그대로 만든다(Y5-2).
 *
 * 화면의 식은 컴포넌트 안에만 있다 — 후보 줄은 `ops-calendar-grid.tsx` 의 `moveRooms`,
 * 날짜 · 지금 줄은 `ops-reservation-move.tsx`(PC) · `mobile-ops-reservation-sheet.tsx`(모바일).
 * 화면이 바뀌면 `yura-sales-calendar.test.ts` 의 「화면과 같은 식인가」가 잡는다.
 */
export type MoveCalendarRoom = { displayRoomLabel: string; key: string; propertyName: string; roomIds: string[] };

export function moveTargetsCall(input: {
  bar: { checkIn: string; checkOut: string; id: string; roomKey: string };
  propertyName: string;
  /** 옮길 체크인 날짜. 예약의 지금 체크인과 같으면 방만 옮기는 것이다. */
  arrival: string;
  serverRooms: readonly MoveCalendarRoom[];
}) {
  const { arrival, bar } = input;
  // 후보 = 연 예약과 같은 건물의 줄(유닛이 있는 줄만).
  const rooms = input.serverRooms
    .filter((room) => room.propertyName === input.propertyName && room.roomIds.length > 0)
    .map((room) => ({ label: room.displayRoomLabel, roomIds: room.roomIds, roomKey: room.key }));
  const nights = stayNights(bar.checkIn, bar.checkOut).length;
  const departure = addDays(arrival, nights);
  const datesChanged = arrival !== bar.checkIn;
  return {
    args: {
      arrival,
      // 날짜를 옮기면 지금 줄도 「다른 날짜의 후보」라 지금 객실로 묶지 않는다.
      currentRoomKey: datesChanged ? "" : bar.roomKey,
      departure,
      reservationId: bar.id,
      rows: rooms.map((room) => ({ roomIds: room.roomIds, roomKey: room.roomKey })),
    },
    datesChanged,
    rooms,
  };
}
