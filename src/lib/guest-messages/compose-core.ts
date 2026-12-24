import "server-only";

/**
 * 답장 칸 「정해 둔 문구」 · 「건물 정보 넣기」 목록 — PC 팝오버 · 모바일 시트 공용(문서 CLAUDE.md `src/actions`).
 * docs/product/47-guest-messaging.md §6-3
 *
 * - 권한: 메시지 보기 **와** 답장(`guest_messages.view` + `guest_messages.reply`) — 답장 칸을 쓰는 사람만. 아니면 `forbidden`.
 * - 언어마다(ko · ja · en) 넣을 글을 서버가 다 만들어 돌려준다(손님 언어 사전 · 건물 이름 · 날짜 꼴). 화면은 지금 보낼 언어
 *   (`insertLanguageFor`)로 고르기만 한다 — 번역 대상을 바꿔도 다시 부르지 않는다.
 * - 출입 코드는 손님용 목록과 **따로**(`staffCodes`) — 화면이 자물쇠 · 「직원용」으로 보인다.
 *   **임시 결정(2026-11-13, 47 §6-3 · Q9)**: 출입 코드는 `guest_messages.manage` 또는 `property_info.edit` 가 있는 사람에게만 준다
 *   (답장 권한만 개인으로 받은 알바 · 야간 직원에게는 빈 목록).
 * - 조직 id 는 세션에서. 대화도 이 조직 것만 읽는다.
 *
 * R2-4 — 몸통. 웹 서버 액션(`src/actions/guest-messages-compose.ts`)과 직원 앱 API(`/api/app/v1/guest-messages/*`)가 같이 부른다(planning/23a §5).
 * 세션을 어디서 얻는지(쿠키 · Bearer 토큰)만 부르는 쪽이 다르다 — 권한 · 부작용은 여기 한 벌.
 */

import { loadConversationRow } from "@/lib/guest-messages/inbox-server";
import { UUID_RE } from "@/lib/guest-messages/inbox-model";
import { buildReplyContext, guestDictionaries } from "@/lib/guest-messages/reply-context-server";
import { buildGuestInserts, GUEST_LANGS, type GuestInsertItem, type GuestLang } from "@/lib/guest-messages/guest-info-model";
import { loadBuildingGuestInfo } from "@/lib/guest-messages/guest-info-server";
import { accessLabel, canSeeStaffCodes, conversationAccessCodes } from "@/lib/guest-messages/access-codes";
import { conversationRoomCodes } from "@/lib/ai/access-codes-server";
import { savedReplyText, type ReplyContext, type SavedReplyVariable } from "@/lib/guest-messages/saved-reply-model";
import { loadSavedReplies } from "@/lib/guest-messages/saved-replies-server";
import { getDictionary } from "@/lib/i18n";
import { localizeRoomPlaceLabel } from "@/lib/room-label-normalization";
import { hasOrganizationContext, type AppSession } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { getOrgBuildingNameSets, getSessionBuildingNames } from "@/lib/buildings/catalog";
import { logGuestFailure } from "@/lib/guest-messages/safe-log";

export type ComposerInserts = {
  building: {
    canonicalName: string;
    inserts: Record<GuestLang, GuestInsertItem[]>;
    /** 직원용 — 공용 출입 코드 · 이 방 출입 코드(라벨은 보는 사람 언어). */
    staffCodes: Array<{ label: string; code: string }>;
  } | null;
  replies: Array<{
    id: string;
    title: string;
    byLang: Record<GuestLang, { text: string; lang: GuestLang; missing: SavedReplyVariable[] } | null>;
  }>;
  canEditBuilding: boolean;
};

export type ComposerInsertsResult = { ok: true; data: ComposerInserts } | { ok: false; errorKey: "forbidden" | "invalid" | "not_found" | "failed" };

export async function getComposerInsertsCore(session: AppSession | null, conversationId: string): Promise<ComposerInsertsResult> {
  if (!session || !hasOrganizationContext(session)) return { ok: false, errorKey: "forbidden" };
  if (!session.capabilities.includes("guest_messages.view") || !session.capabilities.includes("guest_messages.reply")) {
    return { ok: false, errorKey: "forbidden" };
  }
  if (typeof conversationId !== "string" || !UUID_RE.test(conversationId)) return { ok: false, errorKey: "invalid" };
  const organizationId = session.organization.id;
  const db = getSupabaseServiceClient();
  try {
    const conversation = await loadConversationRow(db, organizationId, conversationId);
    if (!conversation) return { ok: false, errorKey: "not_found" };
    const [building, replies] = await Promise.all([
      loadBuildingGuestInfo(db, organizationId, conversation.property_name),
      loadSavedReplies(db, organizationId),
    ]);

    const dictionaries = guestDictionaries();
    const context: ReplyContext = buildReplyContext(conversation, await getOrgBuildingNameSets(organizationId));

    const staffDict = getDictionary(session.user.preferredLanguage);
    const staffBuildingNames = await getSessionBuildingNames(session, session.user.preferredLanguage);
    const staffT = staffDict.mobile;
    const staffCopy = staffDict.guestMessages;
    const canSeeCodes = canSeeStaffCodes(session.capabilities);
    // 방 번호는 저장소에서 이 대화 방 것만(이유 staff_conversation — DB 가 다시 확인 · 기록). 지원 보기는 꺼내지 않는다.
    const roomCodes =
      canSeeCodes && building && !session.supportMode
        ? await conversationRoomCodes(db, organizationId, session.user.id, conversation, building.canonicalName)
        : [];
    return {
      ok: true,
      data: {
        building: building
          ? {
              canonicalName: building.canonicalName,
              inserts: Object.fromEntries(
                GUEST_LANGS.map((lang) => [
                  lang,
                  buildGuestInserts(building.guestInfo, lang, {
                    wifi: dictionaries[lang].guestMessages.insertWifiFormat,
                    wifiNameOnly: dictionaries[lang].guestMessages.insertWifiNameOnly,
                    wifiPasswordOnly: dictionaries[lang].guestMessages.insertWifiPasswordOnly,
                  }),
                ]),
              ) as Record<GuestLang, GuestInsertItem[]>,
              staffCodes: canSeeCodes
                ? conversationAccessCodes(building, roomCodes, {
                    shared: (access) => accessLabel(access, staffT),
                    room: (roomLabel) => staffCopy.insertRoomCode.replace("{room}", localizeRoomPlaceLabel(roomLabel, staffBuildingNames)),
                  }).map(({ label, code }) => ({ label, code }))
                : [],
            }
          : null,
        replies: replies.map((reply) => ({
          id: reply.id,
          title: reply.title,
          byLang: Object.fromEntries(GUEST_LANGS.map((lang) => [lang, savedReplyText(reply.bodies, lang, context)])) as ComposerInserts["replies"][number]["byLang"],
        })),
        canEditBuilding: session.capabilities.includes("property_info.edit"),
      },
    };
  } catch (error) {
    logGuestFailure("[guest-messages] composer inserts failed", error);
    return { ok: false, errorKey: "failed" };
  }
}
