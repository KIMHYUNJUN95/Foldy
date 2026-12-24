/**
 * 유라 「업무 개선 제안」 로더(Y5-6b-2) — 보낸 · 받은 · 참조된 제안 목록과 한 건. 읽기만.
 *
 * 1. **아무것도 바꾸지 않는다**(상태 · 댓글 · 서명 주소 만들기를 부르지 않는다).
 * 2. **보이는 범위 = 화면.** 화면 본체(`getSuggestionListData` · `getSuggestionDetail`)를 그대로 부른다 — 보낸 · 받은 · 참조된 사람만.
 * 3. **읽기 실패는 던진다.** 본체는 모든 읽기 실패를 삼켜 「없음」 으로 만든다 — 같은 조건의 확인 읽기로 가르고 한 번만 다시 읽는다.
 *    댓글 수 · 참조 수는 안 맞으면 `null`(모름)이다.
 * 4. **본문은 직접 읽는다** — 본체의 목록은 가리기 전에 200자에서 자른다(비밀값이 반만 남으면 못 가린다). 댓글도 최근 것만 직접 읽는다.
 * 문서: docs/product/51c-yura-actions-plan.md §8-1 「Y5-6b-2 에서 정한 세부」.
 */
import "server-only";

import type { AppSession } from "@/lib/session";
import { canManageAnySuggestion } from "@/lib/suggestions";
import { getSuggestionDetail, getSuggestionListData } from "@/lib/suggestions-queries";
import { getSessionSupabaseClient } from "@/lib/supabase/server";
import type { YuraSuggestionsLoaders } from "../tools/suggestions-types";
import { screenLocalTime } from "./screen-time";
import { countedRead, maskBatch, retriedRead, rowsRead, swallowedRead } from "./tasks-loaders";

/** 한 번에 오는 줄 수(PostgREST 기본 상한). */
const READ_MAX = 1000;
/** 화면이 처음에 거르는 상태(접수 · 검토 중). */
const ACTIVE = ["submitted", "reviewing"] as const;
const isActive = (status: string) => (ACTIVE as readonly string[]).includes(status);

/** 회사 사람의 이름 — 본체와 같은 길(회사 구성원 → 프로필). */
async function memberNames(session: AppSession, ids: readonly string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0) return new Map();
  const supabase = await getSessionSupabaseClient(session);
  const found = await supabase.from("memberships").select("user_id, profiles(name)").eq("organization_id", session.organization.id).in("user_id", unique).limit(READ_MAX);
  type Row = { profiles: { name: string | null } | { name: string | null }[] | null; user_id: string };
  return new Map(rowsRead<Row>(found, "suggestions_names").map((row) => [row.user_id, (Array.isArray(row.profiles) ? row.profiles[0] : row.profiles)?.name ?? ""]));
}

const loaders: YuraSuggestionsLoaders = {
  async suggestionsList(session, { activeOnly, box, limit }) {
    const supabase = await getSessionSupabaseClient(session);
    const organizationId = session.organization.id;
    const me = session.user.id;
    const companyWide = canManageAnySuggestion(session);
    const base = () => supabase.from("staff_suggestions").select("id", { count: "exact", head: true }).eq("organization_id", organizationId);
    const received = () => (companyWide ? base().neq("created_by_user_id", me) : base().eq("recipient_user_id", me));
    const [lists, sentAll, sentActive, receivedAll, receivedActive, refs] = await Promise.all([
      getSuggestionListData(session),
      base().eq("created_by_user_id", me),
      base().eq("created_by_user_id", me).in("status", ACTIVE),
      received(),
      received().in("status", ACTIVE),
      supabase.from("staff_suggestion_references").select("suggestion_id", { count: "exact", head: true }).eq("organization_id", organizationId).eq("user_id", me),
    ]);
    const totals = { received: countedRead(receivedAll, "suggestions"), referenced: countedRead(refs, "suggestions"), sent: countedRead(sentAll, "suggestions") };
    for (const key of ["sent", "received"] as const) if (lists[key].length < Math.min(totals[key], READ_MAX)) throw swallowedRead("suggestions");
    // 회사 전체를 보는 사람의 참조 칸은 화면이 받은 칸과 겹치는 것을 빼므로 적은 것이 정상이다.
    if (!companyWide && lists.referenced.length < Math.min(totals.referenced, READ_MAX)) throw swallowedRead("suggestions");
    const referencedActive = lists.referenced.filter((item) => isActive(item.status)).length;

    const matching = activeOnly ? lists[box].filter((item) => isActive(item.status)) : lists[box];
    const counts = {
      received: { active: countedRead(receivedActive, "suggestions"), all: totals.received },
      referenced: { active: referencedActive, all: lists.referenced.length },
      sent: { active: countedRead(sentActive, "suggestions"), all: totals.sent },
    };
    const shown = matching.slice(0, limit);
    const result = {
      companyWide,
      counts,
      matched: Math.max(matching.length, counts[box][activeOnly ? "active" : "all"]),
      readCapped: totals[box] > READ_MAX,
    };
    if (shown.length === 0) return { ...result, rows: [] };

    const ids = shown.map((item) => item.id);
    const [full, comments, references] = await Promise.all([
      supabase.from("staff_suggestions").select("id, body, created_by_user_id, recipient_user_id").eq("organization_id", organizationId).in("id", ids).limit(limit),
      Promise.all(ids.map((id) => supabase.from("staff_suggestion_comments").select("id", { count: "exact", head: true }).eq("organization_id", organizationId).eq("suggestion_id", id))),
      Promise.all(ids.map((id) => supabase.from("staff_suggestion_references").select("suggestion_id", { count: "exact", head: true }).eq("organization_id", organizationId).eq("suggestion_id", id))),
    ]);
    type Full = { body: string | null; created_by_user_id: string; id: string; recipient_user_id: string };
    const byId = new Map(rowsRead<Full>(full, "suggestions").map((row) => [row.id, row]));
    const names = await memberNames(session, [...byId.values()].flatMap((row) => [row.created_by_user_id, row.recipient_user_id]));
    const mask = maskBatch(session);
    const build = shown.map((item, index) => {
      const row = byId.get(item.id);
      // 두 읽기 사이에 지워졌다 — 다시 읽으면 목록에서도 빠진다.
      if (!row) throw swallowedRead("suggestions");
      if ((!item.authorName && names.get(row.created_by_user_id)) || (!item.recipientName && names.get(row.recipient_user_id))) throw swallowedRead("suggestions_names");
      const text = { author: mask.short(item.authorName), body: mask.free(row.body), recipient: mask.short(item.recipientName), title: mask.free(item.title) };
      const known = (screen: number, check: { count: number | null; error: unknown }) => (!check.error && check.count === screen ? screen : null);
      return () => ({
        author: text.author(),
        body: text.body(),
        commentCount: known(item.commentCount, comments[index]!),
        createdAt: screenLocalTime(item.createdAt),
        id: item.id,
        recipient: text.recipient(),
        referenceCount: known(item.referencesCount, references[index]!),
        status: item.status,
        title: text.title(),
      });
    });
    await mask.run();
    return { ...result, rows: build.map((row) => row()) };
  },

  async suggestionsOne(session, { commentsLimit, id }) {
    const supabase = await getSessionSupabaseClient(session);
    const organizationId = session.organization.id;
    const me = session.user.id;
    const [detail, found, refs] = await Promise.all([
      getSuggestionDetail(session, id),
      supabase.from("staff_suggestions").select("created_by_user_id, recipient_user_id").eq("organization_id", organizationId).eq("id", id).limit(1),
      supabase.from("staff_suggestion_references").select("user_id", { count: "exact" }).eq("organization_id", organizationId).eq("suggestion_id", id).limit(READ_MAX),
    ]);
    const [row] = rowsRead<{ created_by_user_id: string; recipient_user_id: string }>(found, "suggestions_one");
    const referenceIds = rowsRead<{ user_id: string }>(refs, "suggestions_references").map((ref) => ref.user_id);
    if (!detail) {
      const mine = row && (row.created_by_user_id === me || row.recipient_user_id === me || referenceIds.includes(me) || canManageAnySuggestion(session));
      if (mine) throw swallowedRead("suggestions_one");
      return null;
    }
    if (detail.references.length < referenceIds.length) throw swallowedRead("suggestions_references");
    const [events, commentsFound] = await Promise.all([
      supabase.from("staff_suggestion_events").select("id", { count: "exact", head: true }).eq("organization_id", organizationId).eq("suggestion_id", id),
      supabase
        .from("staff_suggestion_comments")
        .select("body, created_at, created_by_user_id, image_urls", { count: "exact" })
        .eq("organization_id", organizationId)
        .eq("suggestion_id", id)
        .order("created_at", { ascending: false })
        .limit(commentsLimit),
    ]);
    if (detail.events.length < Math.min(countedRead(events, "suggestions_events"), READ_MAX)) throw swallowedRead("suggestions_events");
    const comments = rowsRead<{ body: string | null; created_at: string; created_by_user_id: string; image_urls: string[] | null }>(commentsFound, "suggestions_comments").reverse();
    const people = [detail.author, detail.recipient, ...detail.references, ...detail.events.map((event) => ({ id: event.actorId, name: event.actorName }))];
    const names = await memberNames(session, [...people.map((person) => person.id), ...comments.map((comment) => comment.created_by_user_id)]);
    if (people.some((person) => !person.name && names.get(person.id))) throw swallowedRead("suggestions_names");

    const mask = maskBatch(session);
    const text = {
      author: mask.short(detail.author.name),
      body: mask.free(detail.body),
      building: mask.short(detail.propertyName),
      category: mask.short(detail.category),
      comments: comments.map((comment) => ({ author: mask.short(names.get(comment.created_by_user_id)), body: mask.free(comment.body) })),
      completionNote: mask.free(detail.completionNote),
      events: detail.events.map((event) => mask.short(event.actorName)),
      holdReason: mask.free(detail.holdReason),
      recipient: mask.short(detail.recipient.name),
      references: detail.references.map((person) => mask.short(person.name)),
      room: mask.short(detail.roomLabel),
      title: mask.free(detail.title),
    };
    await mask.run();
    const roleOf = (userId: string) => (userId === detail.author.id ? "author" : userId === detail.recipient.id ? "recipient" : "referenced");
    return {
      building: text.building(),
      canChangeStatus: detail.viewerCanChangeStatus,
      category: text.category(),
      comments: comments.map((comment, index) => ({
        at: screenLocalTime(comment.created_at),
        author: text.comments[index]!.author(),
        body: text.comments[index]!.body(),
        imageCount: comment.image_urls?.length ?? 0,
        mine: comment.created_by_user_id === me,
        role: roleOf(comment.created_by_user_id),
      })),
      commentsTotal: countedRead(commentsFound, "suggestions_comments"),
      completionNote: text.completionNote(),
      events: detail.events.map((event, index) => ({ actor: text.events[index]!(), at: screenLocalTime(event.createdAt), status: event.status })),
      holdReason: text.holdReason(),
      imageCount: detail.imageUrls.length,
      references: text.references.map((name) => name()).filter(Boolean),
      // 본체는 권한으로만 여는 사람에게도 「참조」 자리를 준다 — 참조된 적이 없으면 갈라서 알린다.
      role: detail.viewerRole === "referenced" && !referenceIds.includes(me) ? "managerView" : detail.viewerRole,
      room: text.room(),
      suggestion: { author: text.author(), body: text.body(), createdAt: screenLocalTime(detail.createdAt), id: detail.id, recipient: text.recipient(), status: detail.status, title: text.title() },
      updatedAt: screenLocalTime(detail.updatedAt),
    };
  },
};

export const suggestionsLoaders: YuraSuggestionsLoaders = {
  suggestionsList: retriedRead(loaders.suggestionsList),
  suggestionsOne: retriedRead(loaders.suggestionsOne),
};
