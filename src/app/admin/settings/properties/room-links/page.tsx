import { redirect } from "next/navigation";

import { RoomLinksConsole } from "@/components/admin/ops/room-links-console";
import "@/components/admin/settings/settings-white.css";
import { requireAdminPageSession } from "@/lib/admin-page-auth";
import { getDictionary } from "@/lib/i18n";
import { canAccessRoomLinks } from "@/lib/ops-admin";
import { getRoomLinksPageData } from "@/lib/room-links";

import { PropertyTabsFrame } from "../property-tabs";
import "../properties.css";

/**
 * 설정 › 숙소 정보 › 방 링크 — 객실별 Airbnb · Booking.com 리스팅 링크(0-D ④, 2026-12-07 에 `/admin/ops/room-links` 에서 옮김).
 * 도메인 계약: docs/product/35-room-links.md. 권한은 그대로 `room_links.access` — 없으면 숙소 정보(건물) 탭으로.
 * 주소를 직접 쳐서 들어와도 여기서 막는다. 액션은 옛 자리(`src/app/admin/ops/room-links/actions.ts`)에 그대로 있다.
 */
export const dynamic = "force-dynamic";

export default async function PropertyRoomLinksPage() {
  const session = await requireAdminPageSession({ nextPath: "/admin/settings/properties/room-links" });
  if (!canAccessRoomLinks(session)) redirect("/admin/settings/properties");
  const locale = session.user.preferredLanguage;
  const dictionary = getDictionary(locale);
  const data = await getRoomLinksPageData(session, locale);

  return (
    <PropertyTabsFrame session={session} locale={locale} settings={dictionary.admin.settings} active="room-links">
      <RoomLinksConsole copy={dictionary.roomLinks} data={data} buildingNote={dictionary.admin.settings.properties.roomLinksBuildingNote} />
    </PropertyTabsFrame>
  );
}
