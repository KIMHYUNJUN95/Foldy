/**
 * 유라 건물 손님 안내 묶음(Y5-9b) — 문서 51c 「Y5-9b 에서 정한 세부」. 읽기만(고치기는 화면에서).
 * 안내 고치기 창은 대시보드에만 있다(캘린더 · 손님 메시지) → 대시보드에서만 싣는다.
 */
import { hasAdminWebAccess } from "@/config/capabilities";
import { hasOrganizationContext } from "@/lib/session-context";
import { propertyInput, refuse, YURA_NAMES_NOTE } from "./core-bundle";
import { YURA_MATERIAL_NOTE } from "./guest-messages-bundle";
import type { YuraBundle, YuraTool } from "./types";

const HIDDEN_NOTE = "partlyHidden = text was removed from that section and shown as […]. Once it starts to talk about a code, password, Wi-Fi, key box or how to open something, the rest of that part is removed even when it held no secret, so ordinary directions after it can be missing too. Say that from there on the person should open the building's guest information on the calendar screen. Never guess what was removed.";
const NOT_SAVED_NOTE = "No guest information has been saved for this building yet.";

const buildingGuestGuide: YuraTool["run"] = async (input, ctx, loaders) => {
  const { session, surface } = ctx;
  if (session.supportMode || !hasOrganizationContext(session) || surface !== "admin" || !hasAdminWebAccess(session)) return refuse("no_permission");
  if (Object.keys(input).some((key) => key !== "property")) return refuse("invalid_input");
  const wanted = propertyInput(input.property);
  if (wanted === null) return refuse("invalid_input");
  const found = await loaders.buildingGuestGuide(session, wanted);
  if (!found.ok) return refuse(found.error);
  if (found.property === null) {
    const { notFound, properties, propertiesOmitted } = found;
    if (properties.length === 0) return { data: { noProperties: true }, evidence: [], ok: true };
    return { data: { namesNote: YURA_NAMES_NOTE, properties, ...(propertiesOmitted > 0 ? { propertiesOmitted } : {}), ...(notFound ? { propertyNotFound: true } : { chooseProperty: true }) }, evidence: [], ok: true };
  }
  const { archived, codeCounts, empty, property, saved, sections, timeZone, updatedAt } = found;
  return {
    data: {
      property,
      ...(archived ? { archived: true } : {}),
      material: sections.map(({ cut, field, language, otherLanguages, partlyHidden, text }) => ({ section: field, language, text, ...(otherLanguages.length > 0 ? { otherLanguages } : {}), ...(cut ? { cut: true } : {}), ...(partlyHidden ? { partlyHidden: true } : {}) })),
      emptySections: empty,
      saved,
      codeCounts,
      ...(updatedAt ? { updatedAt, timeZone } : {}),
      ...(sections.length === 0 ? { note: NOT_SAVED_NOTE } : {}),
      ...(sections.some((item) => item.partlyHidden) ? { hiddenNote: HIDDEN_NOTE } : {}),
      materialNote: YURA_MATERIAL_NOTE,
    },
    evidence: [{ href: "/admin/calendar", kind: "building_guide", label: property }],
    ok: true,
  };
};

export const YURA_BUILDING_GUIDE_BUNDLE: YuraBundle = {
  allCapability: ["admin_web.access"],
  anyCapability: [],
  defaultLevel: "read",
  // 메시지 보내기 · 답장 · 공지에 관한 물음은 그 묶음 것이다.
  excludeKeywords: {
    en: ["message", "reply", "replies", "announcement", "order", "lost item", "left behind"],
    ja: ["メッセージ", "返信", "お知らせ", "忘れ物", "注文", "発注"],
    ko: ["메시지", "답장", "공지", "분실", "두고 간", "주문", "발주"],
  },
  key: "building_guide",
  // 「어떻게 가입해 · 가능해 · 가져와」 는 길을 묻는 말이 아니다.
  keywordPatterns: [/어떻게\s?가(?=$|[\s?!.~]|요|나요|나$|나\?|죠|지(?:$|[\s?!.요])|면|야|는|서|니|려면)|어떻게\s?(?:갑니|갈(?!아))/],
  keywords: {
    en: ["directions", "how to get to", "how do i get to", "how can i get to", "how do we get to", "how do guests get to", "way to the building", "guest guide", "house guide", "house rules", "check-in instruction", "check in instruction", "checkout instruction", "check-out instruction", "parking", "luggage", "trash guide", "trash day", "trash rule", "take out the trash", "put the trash", "garbage guide", "garbage day", "garbage rule", "where to put garbage"],
    ja: ["行き方", "道案内", "アクセス方法", "館内案内", "利用案内", "チェックイン案内", "チェックインの案内", "チェックアウト案内", "チェックアウトの案内", "駐車", "荷物", "ゴミの出し", "ごみの出し", "ゴミ出し", "ごみ出し", "ゴミの案内", "ごみの案内", "ゴミの分別", "ごみの分別", "ゴミはどこ", "ごみはどこ"],
    ko: ["오시는 길", "찾아오는 길", "가는 길", "가는 방법", "찾아가는", "이용 안내", "숙소 안내", "건물 안내", "손님 안내", "체크인 안내", "체크아웃 안내", "주차", "짐 보관", "짐 맡", "쓰레기 안내", "쓰레기 버리", "쓰레기 배출", "쓰레기 어디", "쓰레기 어떻게", "쓰레기는", "분리수거"],
  },
  summary: "Guest information saved for a building: directions, check-in and check-out guide, luggage, parking, trash (no codes or Wi-Fi values)",
  surfaces: ["admin"],
  tools: [
    {
      action: "src/app/admin/calendar/actions.ts#loadBuildingGuestInfoAction",
      capability: ["admin_web.access"],
      description:
        "The guest information staff saved for one building: check-in, check-out, luggage, parking, trash, directions and other notes, in the person's language when there is one (otherLanguages lists the rest). Also which sections are empty, whether Wi-Fi name, Wi-Fi password and a staff note are saved (never the values), and how many entry codes are stored. From a sentence about codes, passwords, Wi-Fi or opening doors to the end of that part, plus phone numbers and link paths, the text is always removed; partlyHidden marks those sections. This is the saved text, not what was sent to a guest. Approved answers to guest questions are in the knowledge base, not here. Without a property you get the building list, unless there is only one building. Editing is done on the screen.",
      guard: "loader",
      input_schema: { additionalProperties: false, properties: { property: { description: "Building name as the person said it.", type: "string" } }, type: "object" },
      name: "building_guest_guide",
      outside: "none",
      permissionSource: "db",
      risk: "read",
      run: buildingGuestGuide,
      secretOutput: false,
    },
  ],
};
