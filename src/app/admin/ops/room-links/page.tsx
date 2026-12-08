import { redirect } from "next/navigation";

/**
 * 옛 주소 — 룸 링크(PC)는 0-D ④(2026-12-07)에 설정 › 숙소 정보 › 방 링크로 옮겼다. 북마크 · 알림 링크가 깨지지 않게 보낸다.
 * 권한(`room_links.access`) 확인은 새 화면이 한다. 액션(`./actions.ts`)은 그대로 여기 둔다(룸 링크 콘솔 · 판매 캘린더가 쓴다).
 * 도메인 계약: docs/product/35-room-links.md · docs/engineering/17-appendix/17c-0D.md ④
 */
export default function LegacyRoomLinksPage() {
  redirect("/admin/settings/properties/room-links");
}
