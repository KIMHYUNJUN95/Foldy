/**
 * 건물 손님 안내 읽기(Y5-9b) — 문서 51c 「Y5-9b 에서 정한 세부」.
 *
 * 1. 문은 화면(`loadBuildingGuestInfoAction`)과 같다: 관리자 웹 접근. DB 에서 다시 본다.
 * 2. 값은 화면 본체의 것 — 출입 번호는 개수만, 와이파이 · 운영 메모는 있는지만(값은 이 파일 밖으로 나가지 않는다).
 * 3. 글은 주소 줄이기 → 비밀 이야기 문장 숨기기(`guide-mask.ts`) → 공용 가리기(등록된 비밀값 · 토큰 · 연락처) → 자르기 차례.
 */
import "server-only";

import { buildingDisplayName } from "@/lib/buildings/catalog-model";
import { countStoredRoomCodes, loadBuildingGuestInfo, toGuestInfoView } from "@/lib/guest-messages/guest-info-server";
import { GUEST_LANGS, isGuestLang, LOCALIZED_GUEST_FIELDS, type GuestLang } from "@/lib/guest-messages/guest-info-model";
import { readOrgLocale } from "@/lib/org-locale";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import type { YuraBuildingGuideLoaders, YuraGuideSection } from "../tools/building-guide-types";
import { maskGuideText } from "../tools/guide-mask";
import { cutText } from "../tools/outside-text";
import { checkedCatalog, liveSession, NO_PERMISSION, timeIn } from "./connections-shared";
import { findBuilding } from "./find-building";
import { labels } from "./people-admin-loaders";
import { hostOnlyUrls, maskFree } from "./text-mask";

const SECTION_MAX = 700;
const PROPERTIES_MAX = 60;

export const buildingGuideLoaders: YuraBuildingGuideLoaders = {
  async buildingGuestGuide(session, property) {
    const live = await liveSession(session, "admin_web.access", true);
    if (!live) return NO_PERMISSION;
    const db = getSupabaseServiceClient();
    const organizationId = live.organization.id;
    const catalog = await checkedCatalog(organizationId);
    const lang: GuestLang = isGuestLang(live.user.preferredLanguage) ? live.user.preferredLanguage : "en";
    const picked = property === undefined ? (catalog.list.length === 1 ? catalog.list[0]! : null) : findBuilding(catalog, property);
    if (!picked) {
      const names = await labels(live, catalog.list.slice(0, PROPERTIES_MAX).map((building) => buildingDisplayName(building, lang)));
      return { notFound: property !== undefined, ok: true, properties: names, propertiesOmitted: Math.max(0, catalog.list.length - PROPERTIES_MAX), property: null };
    }
    const building = await loadBuildingGuestInfo(db, organizationId, picked.canonicalName);
    // 이름이 겹쳐 다른 건물이 잡히면 그 안내를 이 건물 것처럼 말하게 된다.
    if (!building || building.canonicalName !== picked.canonicalName) throw new Error("yura_building_guide_mismatch");
    const [roomCodes, { timezone }] = await Promise.all([countStoredRoomCodes(db, organizationId, picked.canonicalName), readOrgLocale(db, organizationId)]);
    const view = toGuestInfoView(building, roomCodes);

    const chosen = LOCALIZED_GUEST_FIELDS.flatMap((field) => {
      const value = view.guestInfo[field];
      const filled = GUEST_LANGS.filter((item) => value[item].trim());
      const language = [lang, "en" as const, ...filled].find((item) => filled.includes(item));
      return language ? [{ field, language, otherLanguages: filled.filter((item) => item !== language), raw: value[language].normalize("NFKC").trim() }] : [];
    });
    const [name] = await labels(live, [buildingDisplayName(picked, lang)]);
    const masked = await maskFree(live, chosen.map((item) => ({ options: { registeredOnly: true, source: "org" }, text: maskGuideText(hostOnlyUrls(item.raw)) })));
    const sections = chosen.map(({ raw, ...item }, index): YuraGuideSection => {
      const safe = masked[index]!;
      return { ...item, ...cutText(safe, SECTION_MAX), partlyHidden: safe !== raw };
    });
    return {
      archived: picked.status !== "active",
      codeCounts: { room: view.roomCodeCount, shared: view.sharedCodeCount },
      empty: LOCALIZED_GUEST_FIELDS.filter((field) => !chosen.some((item) => item.field === field)),
      ok: true,
      property: name!,
      saved: { staffNote: view.hasNote, wifiName: Boolean(view.guestInfo.wifiName), wifiPassword: Boolean(view.guestInfo.wifiPassword) },
      sections,
      timeZone: timezone,
      updatedAt: timeIn(view.guestInfoUpdatedAt, timezone),
    };
  },
};
