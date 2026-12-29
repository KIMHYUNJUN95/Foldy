/**
 * 유라 손님 메시지 · 넘긴 일 읽기(Y5-4a) — 화면이 쓰는 본체의 얇은 포장. 문서 51c 「Y5-4a」.
 *
 * 1. **읽기만 한다.** 봄 표시 · 맡기 · 닫기 · 보내기 · 번역 · 모델 호출을 하는 함수는 불러오지 않는다
 *    (가져오는 이름은 `yura-guest-messages.test.ts` 가 고정한다).
 * 2. **코드 보기는 누구에게나 끈다.** 화면의 액션은 세션 권한으로 코드 보기를 정해 어드민에게는 가리지 않은 글을 주므로,
 *    목록 · 검색 · 대화는 액션이 아니라 그 액션이 부르는 본체를 `canSeeCodes: false` 로 직접 부른다(권한은 도구가 먼저 본다).
 * 3. **여기서 나가는 글은 모두 가린 글이다.** 본체는 우리 쪽 글만 가리므로 손님 글 · 내부 메모 · 번역문 · 이름 · 규칙 이름까지 한 번 더 가린다:
 *    저장소의 번호(DB 함수) → 건물 칸의 번호 · 와이파이(변형 포함), 전화 · 이메일 · 메신저 ID, 비밀 낱말 둘레의 번호 · 값(`maskOutsideText`).
 *    대화 한 건은 메시지를 시간순으로 함께 본다 — 비밀 낱말이 나온 뒤 메시지 `SECRET_TALK_REACH` 개는 번호가 답일 수 있는 자리로 가린다.
 *    가리기에 필요한 읽기가 실패하면 던진다 — 원문을 내보내지 않는다.
 */
import "server-only";

import { getHandoff, listHandoffs } from "@/actions/ai-handoffs";
import { loadReservationMessages } from "@/actions/reservation-messages";
import { listAutoRuleSummariesAction, listUpcomingAutoRunsAction } from "@/app/admin/messages/auto-actions";
import { maskStoredAccessCodes } from "@/lib/ai/access-codes-server";
import { autoRunDisplay } from "@/lib/guest-messages/auto-model";
import { loadBuildingGuestInfos } from "@/lib/guest-messages/guest-info-server";
import { loadInboxList, loadInboxThread, searchInbox } from "@/lib/guest-messages/inbox-server";
import { loadSavedReplies } from "@/lib/guest-messages/saved-replies-server";
import type { AppSession } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import type { YuraConversationRow, YuraGuestMessageLoaders, YuraHandoffRow } from "../tools/guest-messages-types";
import { buildingSecrets, isSecretTopicQuery, looseDigitCount, maskOutsideText, mentionsSecretTopic, type OutsideMaskOptions } from "../tools/outside-text";
import { maskKnownTokens } from "../tools/secret-shapes";
import { screenLocalTime } from "./screen-time";

const has = (session: AppSession, capability: string) => (session.capabilities as readonly string[]).includes(capability);
/** 화면과 같은 값에서 코드 보기만 끈다. */
const visibility = (session: AppSession) => ({ canManageAuto: has(session, "guest_messages.manage"), canSeeCodes: false });
const at = (value: string | null | undefined) => (value ? screenLocalTime(value) : null);
const fold = (text: string) => text.normalize("NFKC").toLowerCase();

/** 회사가 쓴 글(정해 둔 문구 · 자동 안내 규칙) — 숙소 주소 · 우편번호는 남긴다. */
const ORG: OutsideMaskOptions = { source: "org" };
/**
 * 대화에서 비밀 낱말(비밀번호 · 코드 · 번호 · 와이파이 …)이 나온 뒤 몇 개의 메시지까지 「번호가 답일 수 있는 자리」로 보는가.
 * 3 = 질문 → 자동 답 · 인사 → 실제 답을 덮는 가장 짧은 범위. 더 넓히면 뒤따르는 보통 글의 숫자(도착 편 · 인원)까지 지운다.
 */
const SECRET_TALK_REACH = 3;
/** 앞이나 뒤가 잘린 검색 조각에 날짜 · 시각 · 금액이 아닌 숫자가 이만큼 남으면 조각을 싣지 않는다. */
const CUT_SNIPPET_DIGITS_MAX = 3;

export type MaskItem = string | null | undefined | { text: string | null | undefined; options: OutsideMaskOptions };
const textOf = (item: MaskItem) => (typeof item === "object" && item !== null ? item.text : item) ?? "";
const optionsOf = (item: MaskItem) => (typeof item === "object" && item !== null ? item.options : undefined);

const LONG_TEXT = 20_000;
const LONG_TAIL = 200;
/** 아주 긴 글은 먼저 자른다(뒤는 어차피 싣지 않는다). 자른 자리에 걸린 토큰 · 등록값은 알아볼 수 없어, **모든 가리기가 끝난 뒤** 끝을 한 번 버린다(`maskTexts`). */
const knownTokensOut = (text: string) => maskKnownTokens(text.slice(0, LONG_TEXT));

/**
 * 글 묶음을 한 번에 가린다(순서 유지). 빈 글은 그대로 두고, 가릴 글이 없으면 아무것도 읽지 않는다.
 * 읽기(건물 칸 · 저장소 함수)가 실패하면 던진다.
 */
export async function maskTexts(session: AppSession, items: readonly MaskItem[]): Promise<string[]> {
  // 등록값이 아니어도 꼴만으로 알 수 있는 토큰은 먼저 — 이 함수를 지나는 모든 글에 걸린다(`secret-shapes.ts`).
  const wanted = items.map((item) => knownTokensOut(textOf(item)));
  const filled = wanted.filter((text) => text !== "");
  if (filled.length === 0) return wanted;
  const db = getSupabaseServiceClient();
  const organizationId = session.organization.id;
  const [buildings, stored] = await Promise.all([loadBuildingGuestInfos(db, organizationId), maskStoredAccessCodes(db, organizationId, filled)]);
  if (stored.length !== filled.length) throw new Error("yura_mask_length_mismatch");
  const secrets = buildingSecrets(buildings);
  let next = 0;
  return wanted.map((text, index) => {
    if (text === "") return "";
    const masked = maskOutsideText(stored[next++], secrets, optionsOf(items[index]));
    return textOf(items[index]).length > LONG_TEXT ? masked.slice(0, -LONG_TAIL) : masked;
  });
}

type ListRow = Awaited<ReturnType<typeof loadInboxList>>["rows"][number];

/** 목록 줄 → 유라가 받는 줄. 글 칸(이름 · 미리보기)은 `masked` 에서 차례로 꺼낸다. */
function conversationRow(row: ListRow, guest: string, lastLine: string): YuraConversationRow {
  return {
    bookingStatus: row.bookingStatus ?? null,
    channel: row.channel ?? null,
    checkIn: row.checkInDate ?? null,
    checkOut: row.checkOutDate ?? null,
    conversationId: row.id,
    guest,
    lastLine: row.lastLine ? { from: row.lastLine.direction, text: lastLine } : null,
    lastMessageAt: at(row.lastMessageAt),
    property: row.propertyName ?? null,
    room: row.roomLabel ?? null,
    snoozedUntil: at(row.snoozeUntil),
    state: row.state,
    unsentReply: row.outboxAlert ?? null,
  };
}

async function conversationRows(session: AppSession, rows: readonly ListRow[], extra: readonly MaskItem[] = []) {
  const masked = await maskTexts(session, [...rows.flatMap((row) => [row.guestName, row.lastLine?.body ?? null]), ...extra]);
  return {
    extra: masked.slice(rows.length * 2),
    rows: rows.map((row, index) => conversationRow(row, masked[index * 2], masked[index * 2 + 1])),
  };
}

type HandoffItem = Extract<Awaited<ReturnType<typeof getHandoff>>, { ok: true }>["item"];

async function handoffRows(session: AppSession, items: readonly HandoffItem[]): Promise<YuraHandoffRow[]> {
  const masked = await maskTexts(session, items.flatMap((item) => [item.guestName, item.note]));
  return items.map((item, index) => ({
    assignedToMe: item.assignedToMe,
    assignee: item.assignedToName ?? null,
    channel: item.channel ?? null,
    checkIn: item.checkInDate ?? null,
    checkOut: item.checkOutDate ?? null,
    closeReason: item.closeReason ?? null,
    conversationId: item.conversationId ?? null,
    count: item.count,
    createdAt: screenLocalTime(item.createdAt),
    dueAt: at(item.dueAt),
    group: item.group,
    guest: masked[index * 2] || null,
    handoffId: item.id,
    lastGuestMessageAt: at(item.lastGuestMessageAt),
    newGuestMessage: item.hasNewGuestMessage,
    note: masked[index * 2 + 1] || null,
    overdue: item.overdue,
    property: item.buildingCanonicalName ?? null,
    reason: item.reasonCode,
    resolvedAt: at(item.resolvedAt),
    resolvedBy: item.resolvedByName ?? null,
    room: item.roomLabel ?? null,
    severity: item.severity,
    status: item.status,
  }));
}

const LANGS = ["en", "ja", "ko"] as const;
/** 언어별 본문 — 빈 언어는 뺀다. `masked` 는 en · ja · ko 순서. */
const bodiesOf = (masked: readonly string[]) => Object.fromEntries(LANGS.map((lang, index) => [lang, masked[index]] as const).filter(([, text]) => text !== ""));

export const guestMessageLoaders: YuraGuestMessageLoaders = {
  async guestConversations(session, args) {
    const read = (building: string | null, status: typeof args.status) =>
      loadInboxList(getSupabaseServiceClient(), session.organization.id, { building, channel: args.channel, status }, new Date(), visibility(session));
    const count = (list: readonly ListRow[]) => {
      const byState: Record<string, number> = {};
      for (const row of list) byState[row.state] = (byState[row.state] ?? 0) + 1;
      return byState;
    };
    if (!args.resolveBuilding) {
      const data = await read(null, args.status);
      const { rows } = await conversationRows(session, data.rows.slice(0, args.max));
      return { awaitingCount: data.awaitingCount, byState: count(data.rows), loaded: data.rows.length, moreDoneExist: data.doneHasMore, properties: data.buildings, property: null, rows };
    }
    // 건물 이름을 알아내는 첫 읽기는 「답할 차례」만(처리 끝 창을 읽지 않는 가벼운 읽기) — 건물 목록은 필터와 상관없이 같다.
    const first = await read(null, "awaiting");
    const property = args.resolveBuilding(first.buildings);
    if (!property) return { properties: first.buildings, propertyNotFound: true };
    if (args.status === "awaiting") {
      // 화면이 그 건물로 좁혔을 때와 같은 집합 — 「답할 차례」 줄 가운데 그 건물. 다시 읽지 않는다.
      const mine = first.rows.filter((row) => row.propertyName === property);
      const { rows } = await conversationRows(session, mine.slice(0, args.max));
      return { awaitingCount: mine.length, byState: count(mine), loaded: mine.length, moreDoneExist: false, properties: first.buildings, property, rows };
    }
    const data = await read(property, args.status);
    const { rows } = await conversationRows(session, data.rows.slice(0, args.max));
    return { awaitingCount: data.awaitingCount, byState: count(data.rows), loaded: data.rows.length, moreDoneExist: data.doneHasMore, properties: data.buildings, property, rows };
  },

  async findGuestConversations(session, args) {
    const found = await searchInbox(getSupabaseServiceClient(), session.organization.id, args.query, { building: null, channel: args.channel }, new Date(), visibility(session), (bodies) =>
      // 자르기 전에 글 전체를 가린다 — 잘린 끝에 걸린 등록값은 뒤에서 맞춰 볼 수 없다.
      maskTexts(session, bodies),
    );
    const isCut = (text: string) => text.startsWith("…") || text.endsWith("…");
    const { extra, rows } = await conversationRows(
      session,
      found.results.map((item) => item.row),
      // 잘린 조각은 앞 · 뒤의 비밀 낱말이 잘렸을 수 있다 — 글 전체를 번호가 답일 수 있는 자리로 가린다.
      found.results.map((item) => (item.match.snippet ? { options: { afterSecretTalk: isCut(item.match.snippet.text) }, text: item.match.snippet.text } : null)),
    );
    const query = fold(args.query);
    const topicQuery = isSecretTopicQuery(args.query);
    const results = found.results.flatMap((item, index) => {
      const raw = item.match.snippet;
      const text = raw ? extra[index] : "";
      // 가린 뒤 검색어가 남지 않았으면 「본문에서 맞았다」고 말하지 않는다 — 가려진 값이 그 대화에 있는지 검색으로 알아낼 수 없게.
      // 검색어가 비밀 주제 낱말(와이파이 · 비밀번호 …) 그 자체면 조각 없이 줄을 남긴다(값이 아니라 주제를 찾은 것).
      const stillMatches = raw !== null && fold(text).includes(query);
      const showSnippet = raw !== null && stillMatches && !(isCut(raw.text) && looseDigitCount(text) >= CUT_SNIPPET_DIGITS_MAX);
      // 전화 · 이메일로 맞은 것은 드러내지 않는다 — 손님 연락처를 알아맞히는 길이 된다.
      const matchedBy = item.match.hits.filter((hit) => (hit === "message" ? stillMatches || topicQuery : hit !== "phone" && hit !== "email"));
      return matchedBy.length === 0 ? [] : [{ ...rows[index], matchedBy, snippet: showSnippet && raw ? { from: raw.direction, text } : null }];
    });
    return {
      bodyRecentOnly: found.bodyRecentOnly,
      results: results.slice(0, args.max),
      total: results.length,
      // 가려서 모두 빠졌으면 「더 있을 수 있음」도 말하지 않는다 — 비밀값의 앞부분을 넣어 가며 맞혀 볼 수 없게.
      truncated: found.truncated && results.length > 0,
    };
  },

  async guestConversation(session, args) {
    // 보내기 가능 여부(`sendEnabled`)는 답에 쓰지 않는다 — 화면처럼 따로 읽지 않고 false 로 둔다. 연결된 할 일(보는 사람 기준)도 쓰지 않는다.
    const thread = await loadInboxThread(getSupabaseServiceClient(), session.organization.id, args.conversationId, {
      locale: session.user.preferredLanguage,
      sendEnabled: false,
      visibility: visibility(session),
    });
    if (!thread) return null;
    // 질문과 답이 다른 메시지일 때(「번호가 뭐예요?」 → 「4821#」): 자르기 전에 읽은 메시지 전체를 시간순으로 본다.
    const talksSecret = thread.messages.map((message) => mentionsSecretTopic(message.body) || mentionsSecretTopic(message.bodyTranslated));
    const start = Math.max(0, thread.messages.length - args.max);
    const recent = thread.messages.slice(start);
    const {
      extra,
      rows: [row],
    } = await conversationRows(
      session,
      [thread.conversation],
      recent.flatMap((message, index) => {
        const options = { afterSecretTalk: talksSecret.slice(Math.max(0, start + index - SECRET_TALK_REACH), start + index).includes(true) };
        return [{ options, text: message.body }, { options, text: message.bodyTranslated }, message.authorName];
      }),
    );
    const reservation = thread.reservation;
    return {
      messages: recent.map((message, index) => ({
        at: screenLocalTime(message.sentAt),
        attachments: message.attachmentCount,
        by: extra[index * 3 + 2] || null,
        delivery: message.outbox?.status ?? null,
        from: message.direction,
        text: extra[index * 3],
        translated: extra[index * 3 + 1] || null,
        via: message.outbox && message.outbox.kind !== "reply" ? message.outbox.kind : null,
      })),
      reservation: reservation
        ? {
            adults: reservation.adults ?? null,
            bookingStatus: reservation.bookingStatus ?? null,
            checkIn: reservation.checkInDate ?? null,
            checkOut: reservation.checkOutDate ?? null,
            children: reservation.children ?? null,
            guestCountry: reservation.guestCountry?.code ?? null,
            guestLanguage: reservation.guestLanguage ?? null,
            nights: reservation.nights ?? null,
            property: reservation.propertyName ?? null,
            reservationNumber: reservation.channelReference ?? null,
            room: reservation.roomLabel ?? null,
            totalGuests: reservation.totalGuests ?? null,
          }
        : null,
      row,
      total: thread.messages.length,
    };
  },

  async conversationOfReservation(reservationId) {
    // 예약 상세의 「메시지」가 부르는 액션 — 권한 · 회사 범위를 다시 본다. 대화 id 만 쓰고 글은 버린다(가리지 않은 글일 수 있다).
    const result = await loadReservationMessages(reservationId);
    if (result.ok) return { conversationId: result.conversationId ?? null, ok: true };
    return { error: result.errorKey === "forbidden" ? "forbidden" : result.errorKey === "not_found" ? "not_found" : "failed", ok: false };
  },

  async savedReplies(session) {
    const replies = await loadSavedReplies(getSupabaseServiceClient(), session.organization.id);
    const masked = await maskTexts(session, replies.flatMap((reply) => [reply.title, ...LANGS.map((lang) => reply.bodies[lang])].map((text) => ({ options: ORG, text }))));
    return replies.map((_, index) => ({ bodies: bodiesOf(masked.slice(index * 4 + 1, index * 4 + 4)), title: masked[index * 4] }));
  },

  async autoMessageRules(session) {
    const result = await listAutoRuleSummariesAction();
    if (!result.ok) return { error: result.errorKey === "forbidden" ? "forbidden" : "failed", ok: false };
    const masked = await maskTexts(session, result.rules.flatMap((rule) => [rule.name, ...LANGS.map((lang) => rule.bodies[lang])].map((text) => ({ options: ORG, text }))));
    return {
      ok: true,
      rules: result.rules.map((rule, index) => ({
        blockedCount: rule.blockedCount,
        bodies: bodiesOf(masked.slice(index * 4 + 1, index * 4 + 4)),
        channels: [...rule.targetChannels],
        enabled: rule.enabled,
        name: masked[index * 4],
        nextSendAt: at(rule.nextSendAt),
        offsetDays: rule.offsetDays,
        properties: [...rule.targetBuildings],
        scheduledCount: rule.scheduledCount,
        sendTime: rule.sendTime,
        statuses: [...rule.targetStatuses],
        trigger: rule.trigger,
      })),
    };
  },

  async autoMessageUpcoming(session) {
    // null = 모든 규칙(화면의 「보낼 예정」 전체 보기와 같은 호출).
    const result = await listUpcomingAutoRunsAction(null);
    if (!result.ok) return { error: result.errorKey === "forbidden" ? "forbidden" : "failed", ok: false };
    const masked = await maskTexts(session, result.runs.flatMap((run) => [run.guestName, { options: ORG, text: run.ruleName }]));
    return {
      ok: true,
      runs: result.runs.map((run, index) => ({
        channel: run.channel ?? null,
        checkIn: run.checkInDate ?? null,
        checkOut: run.checkOutDate ?? null,
        conversationId: run.conversationId ?? null,
        guest: masked[index * 2] || null,
        missing: [...run.missingVariables],
        paused: run.paused,
        property: run.propertyName ?? null,
        room: run.roomLabel ?? null,
        rule: masked[index * 2 + 1],
        scheduledAt: screenLocalTime(run.scheduledAt),
        skipReason: run.skipReason ?? null,
        state: autoRunDisplay(run),
      })),
    };
  },

  async handoffList(session) {
    const result = await listHandoffs();
    if (!result.ok) return { error: result.error === "forbidden" ? "forbidden" : "failed", ok: false };
    const sizes = [result.unclaimed.length, result.mine.length, result.others.length];
    const rows = await handoffRows(session, [...result.unclaimed, ...result.mine, ...result.others, ...result.done]);
    const cut = (from: number, length: number) => rows.slice(from, from + length);
    return {
      counts: { done: result.counts.done, mine: result.counts.mine, others: result.counts.others, overdue: result.counts.overdue, unclaimed: result.counts.unclaimed },
      groups: { done: rows.slice(sizes[0] + sizes[1] + sizes[2]), mine: cut(sizes[0], sizes[1]), others: cut(sizes[0] + sizes[1], sizes[2]), unclaimed: cut(0, sizes[0]) },
      ok: true,
    };
  },

  async handoffDetail(session, handoffId) {
    const result = await getHandoff(handoffId);
    if (!result.ok) return { error: result.error === "forbidden" ? "forbidden" : result.error === "not_found" ? "not_found" : "failed", ok: false };
    const [item] = await handoffRows(session, [result.item]);
    return { item, ok: true };
  },
};
