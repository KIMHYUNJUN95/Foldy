/**
 * 유라 「내 소식」 로더(Y5-6b-1) — 공지 · 내 알림 · 게시판 · 내가 한 신고. 읽기만.
 *
 * 1. **읽음을 바꾸지 않는다.** 읽음 표시(`ensureAnnouncementRead` · `ensureBoardPostRead` · 알림 읽음 처리) · 팝업 닫음 기록 ·
 *    배지 초기화 · 서명 주소 만들기는 어디에서도 부르지 않는다. 부르는 본체는 모두 읽기뿐이다(테스트가 쓰기 0건을 확인한다).
 * 2. **화면 본체를 그대로 부른다** — 공지 대상(RLS) · 게시판의 숨긴 글 · 차단한 사람 · 꺼진 기능의 알림은 본체가 화면과 같게 거른다.
 *    회사 · 사람은 세션에서만 온다(사람을 고르는 인자가 없다).
 * 3. **읽기 실패는 던진다**(도구 실행기가 `failed` 로 바꾼다). 본체가 실패를 삼키는 곳은 같은 조건의 확인 읽기로 구분한다 —
 *    확인 읽기가 실패하면 바로 던지고, 확인 읽기에는 있는데 본체 결과에 없으면(`_swallowed`) **한 번만 다시 읽는다**
 *    (두 읽기 사이에 공지가 내려가거나 글이 지워졌을 수 있다). 다시 읽어도 안 맞으면 던진다.
 *    댓글 수만 안 맞으면 그 줄의 수를 `null`(모름)로 넘긴다.
 * 4. **여기서 나가는 글은 모두 가린 글이다**(`text-mask.ts` — 자유 글은 `maskFree`, 이름 · 태그는 `maskShort`).
 *    사진 · 첨부는 수만, 사람 id · 저장 경로 · 신고한 사람 · 차단 사실은 내보내지 않는다.
 * 문서: docs/product/51c-yura-actions-plan.md §8-1 「Y5-6b-1 에서 정한 세부」.
 */
import "server-only";

import { hiddenNotificationSourceTypes } from "@/config/features";
import { annDateTime, annDayKey } from "@/lib/announcement-display";
import { getReadAnnouncementIds, getVisibleAnnouncementById, getVisibleAnnouncements, type AnnouncementReaderItem } from "@/lib/announcements";
import { getBoardHiddenFor, isBoardReportReason, listMyBoardReports } from "@/lib/board-moderation";
import { getBoardFeed, getBoardPost, getBoardUnreadCount, hasReadBoardPost } from "@/lib/board-queries";
import { notificationBuildingsFor } from "@/lib/buildings/catalog";
import { getDictionary } from "@/lib/i18n";
import { buildNotificationViews, loadNotificationActorNames } from "@/lib/notifications/brief";
import { filterByTab, groupNotificationViews, groupObjectText } from "@/lib/notifications/grouping";
import { INBOX_PAGE_SIZE, countUnreadNotifications, listNotificationsForUser } from "@/lib/notifications/queries";
import { getOrgLocale } from "@/lib/org-locale";
import type { AppSession } from "@/lib/session";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import type { YuraNewsAnnouncementRow, YuraNewsBoardRow, YuraNewsLoaders } from "../tools/news-types";
import { screenLocalTime } from "./screen-time";
import { maskFree, maskShort } from "./text-mask";

/** 공지 목록 본체는 줄 상한 없이 읽는다 — 한 번에 오는 줄 수(PostgREST 기본 상한)를 넘으면 `readCapped`. */
export const NEWS_ANNOUNCEMENTS_READ_MAX = 1000;
/** 게시판에서 읽는 일반 글 수(고정 글은 따로 모두). 더 오래된 글이 있으면 `moreOlder`. */
export const NEWS_BOARD_READ_MAX = 50;
/** PC 알림 화면이 한 번에 읽는 줄 수(`src/app/admin/notifications/page.tsx` 의 LIST_LIMIT 과 같은 값). */
export const NEWS_ADMIN_NOTIFICATIONS_MAX = 100;
/** 댓글 확인 읽기 상한(한 번에 오는 줄 수). 넘으면 목록의 댓글 수는 모름으로 넘긴다. */
const COMMENTS_CHECK_MAX = 1000;
/** 내 신고를 한 번에 읽는 줄 수. */
const REPORTS_READ_MAX = 1000;
/** 읽음 확인을 나눠 읽는 묶음 크기(주소 길이). */
const ID_CHUNK = 100;

const own = (session: AppSession) => ({ organizationId: session.organization.id, userId: session.user.id });

/** 확인 읽기의 결과 — 오류면 던진다(「없음」과 섞지 않는다). */
function counted(result: { count: number | null; error: unknown }, what: string): number {
  if (result.error || typeof result.count !== "number") throw new Error(`yura_news_${what}_failed`);
  return result.count;
}
function rowsOf<T>(result: { data: unknown; error: unknown }, what: string): T[] {
  if (result.error) throw new Error(`yura_news_${what}_failed`);
  return (result.data ?? []) as T[];
}
/** 본체가 실패를 삼켰다(확인 읽기에는 있는데 본체 결과에는 없다). */
const swallowed = (what: string) => new Error(`yura_news_${what}_swallowed`);
const chunks = <T>(items: readonly T[], size: number): T[][] => Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size));
/** 확인 읽기와 본체가 안 맞으면 한 번만 다시 읽는다 — 그 사이에 바뀐 것이면 두 번째에는 맞는다(한 건은 자연히 `null`). */
const retried =
  <A extends unknown[], R>(load: (...args: A) => Promise<R>) =>
  async (...args: A): Promise<R> => {
    try {
      return await load(...args);
    } catch (error) {
      if (!(error instanceof Error) || !error.message.endsWith("_swallowed")) throw error;
      return load(...args);
    }
  };

// ── 공지 ──────────────────────────────────────────────────────────────────

/** 이 사람이 읽은 공지 id — 화면과 같은 본체(`getReadAnnouncementIds`). 본체가 오류를 삼키므로 같은 조건으로 수를 확인한다. */
async function readAnnouncementIds(session: AppSession, ids: readonly string[]): Promise<Set<string>> {
  const { organizationId, userId } = own(session);
  const read = new Set<string>();
  const service = getSupabaseServiceClient();
  for (const part of chunks(ids, ID_CHUNK)) {
    const [found, check] = await Promise.all([
      getReadAnnouncementIds(userId, part, organizationId),
      service.from("announcement_reads").select("announcement_id", { count: "exact", head: true }).eq("organization_id", organizationId).eq("user_id", userId).in("announcement_id", part),
    ]);
    if (counted(check, "announcement_reads") > found.size) throw swallowed("announcement_reads");
    for (const id of found) read.add(id);
  }
  return read;
}

/**
 * 댓글 수 · 글쓴이 이름의 확인 읽기 — 본체(`getAnnouncementCommentCounts` · `getAuthorNames`)는 오류를 보지 않아
 * 실패하면 「댓글 0 · 글쓴이 없음」 이 된다. 댓글 수가 모자라면 그 줄은 모름(`null`), 이름이 비면 던진다.
 */
async function announcementChecks(session: AppSession, items: readonly AnnouncementReaderItem[]): Promise<Map<string, number | null>> {
  const { organizationId } = own(session);
  const service = getSupabaseServiceClient();
  const authorIds = [...new Set(items.map((item) => item.created_by_user_id).filter((value): value is string => Boolean(value)))];
  const [comments, authors] = await Promise.all([
    service.from("announcement_comments").select("announcement_id", { count: "exact" }).eq("organization_id", organizationId).in("announcement_id", items.map((item) => item.id)).is("deleted_at", null).limit(COMMENTS_CHECK_MAX),
    authorIds.length > 0 ? service.from("profiles").select("id, name").in("id", authorIds).limit(authorIds.length) : { data: [], error: null },
  ]);
  const named = new Set(rowsOf<{ id: string; name: string | null }>(authors, "announcement_authors").filter((row) => row.name).map((row) => row.id));
  if (items.some((item) => item.created_by_user_id && named.has(item.created_by_user_id) && !item.author_name)) throw swallowed("announcement_authors");
  const commentRows = rowsOf<{ announcement_id: string }>(comments, "announcement_comments");
  const capped = counted(comments, "announcement_comments") > commentRows.length;
  const expected = new Map<string, number>();
  for (const row of commentRows) expected.set(row.announcement_id, (expected.get(row.announcement_id) ?? 0) + 1);
  return new Map(items.map((item) => [item.id, capped || item.comment_count < (expected.get(item.id) ?? 0) ? null : item.comment_count]));
}

async function announcementRows(session: AppSession, items: readonly AnnouncementReaderItem[], read: ReadonlySet<string>): Promise<YuraNewsAnnouncementRow[]> {
  if (items.length === 0) return [];
  const commentCounts = await announcementChecks(session, items);
  const [texts, names] = await Promise.all([maskFree(session, items.flatMap((item) => [item.title, item.content])), maskShort(session, items.map((item) => item.author_name ?? ""))]);
  return items.map((item, index) => ({
    author: names[index]?.text ?? "",
    body: texts[index * 2 + 1] ?? "",
    commentCount: commentCounts.get(item.id) ?? null,
    id: item.id,
    imageCount: item.image_urls?.length ?? 0,
    important: item.is_important,
    pinned: item.is_pinned,
    publishedAt: annDateTime(item.published_at),
    title: texts[index * 2] ?? "",
    unread: !read.has(item.id),
  }));
}

// ── 게시판 ────────────────────────────────────────────────────────────────

/**
 * 숨김 집합(내가 차단한 사람 · 내가 신고한 글 · 댓글)을 읽을 수 있는지 확인한다 — 본체(`getBoardHiddenFor`)는 실패하면
 * 아무것도 숨기지 않아 차단한 사람의 글이 그대로 보인다. 화면은 그렇게 두지만 유라는 `failed` 로 답한다.
 */
async function assertHiddenReadable(session: AppSession): Promise<void> {
  const { organizationId, userId } = own(session);
  const service = getSupabaseServiceClient();
  const [blocks, reports] = await Promise.all([
    service.from("user_blocks").select("blocked_user_id", { count: "exact", head: true }).eq("organization_id", organizationId).eq("blocker_user_id", userId),
    service.from("board_reports").select("id", { count: "exact", head: true }).eq("organization_id", organizationId).eq("reporter_user_id", userId).neq("status", "withdrawn"),
  ]);
  const expected = counted(blocks, "blocks") + counted(reports, "hidden_reports");
  if (expected === 0) return;
  const hidden = await getBoardHiddenFor(session);
  if (hidden.blockedUserIds.size + hidden.hiddenPostIds.size + hidden.hiddenCommentIds.size === 0) throw swallowed("hidden");
}

/**
 * 글쓴이 이름의 확인 읽기 — 본체(`fetchAuthorInfo`)는 읽기 실패를 빈 이름으로 준다. 같은 길(세션 · 회사 조건)로 읽어
 * 이름이 있는 사람인데 본체 이름이 비었으면 던진다.
 */
async function assertBoardAuthors(session: AppSession, people: readonly { authorId: string; authorName: string }[]): Promise<void> {
  const ids = [...new Set(people.map((person) => person.authorId))];
  if (ids.length === 0) return;
  const supabase = await getSupabaseServerClient();
  const rows = rowsOf<{ user_id: string; profiles: { name: string | null } | { name: string | null }[] | null }>(
    await supabase.from("memberships").select("user_id, profiles(name)").eq("organization_id", session.organization.id).in("user_id", ids).limit(ids.length),
    "board_authors",
  );
  const named = new Set(rows.filter((row) => (Array.isArray(row.profiles) ? row.profiles[0] : row.profiles)?.name).map((row) => row.user_id));
  if (people.some((person) => named.has(person.authorId) && !person.authorName)) throw swallowed("board_authors");
}

type BoardSource = { id: string; title: string | null; content: string; tags: string[]; imageUrls: string[]; fileAttachments: readonly unknown[]; isPinned: boolean; createdAt: string; authorName: string };
async function boardRows(session: AppSession, posts: readonly (BoardSource & { isUnread: boolean; commentCount: number | null })[]): Promise<YuraNewsBoardRow[]> {
  if (posts.length === 0) return [];
  const tagList = posts.flatMap((post) => post.tags);
  const [texts, names, tags] = await Promise.all([
    maskFree(session, posts.flatMap((post) => [post.title ?? "", post.content])),
    maskShort(session, posts.map((post) => post.authorName ?? "")),
    maskShort(session, tagList),
  ]);
  let tagAt = 0;
  return posts.map((post, index) => ({
    author: names[index]?.text ?? "",
    body: texts[index * 2 + 1] ?? "",
    commentCount: post.commentCount,
    createdAt: screenLocalTime(post.createdAt),
    fileCount: post.fileAttachments.length,
    id: post.id,
    imageCount: post.imageUrls.length,
    pinned: post.isPinned,
    tags: post.tags.map(() => tags[tagAt++]?.text ?? ""),
    title: texts[index * 2] ?? "",
    unread: post.isUnread,
  }));
}

const loaders: YuraNewsLoaders = {
  async newsAnnouncements(session, { from, importantOnly, limit, unreadOnly }) {
    const { organizationId } = own(session);
    // 확인 읽기는 본체와 같은 길(RLS — 대상이 아닌 공지는 세지 않는다) · 같은 조건.
    const supabase = await getSupabaseServerClient();
    const total = counted(await supabase.from("announcements").select("id", { count: "exact", head: true }).eq("organization_id", organizationId).eq("status", "published"), "announcements");
    if (total === 0) return { matched: 0, readCapped: false, rows: [], unread: 0, visible: 0 };
    const items = await getVisibleAnnouncements(session);
    if (items.length < Math.min(total, NEWS_ANNOUNCEMENTS_READ_MAX)) throw swallowed("announcements");
    const read = await readAnnouncementIds(session, items.map((item) => item.id));
    const matched = items.filter((item) => (!unreadOnly || !read.has(item.id)) && (!importantOnly || item.is_important) && (!from || annDayKey(item.published_at) >= from));
    return {
      matched: matched.length,
      readCapped: total > items.length,
      rows: await announcementRows(session, matched.slice(0, limit), read),
      unread: items.filter((item) => !read.has(item.id)).length,
      visible: items.length,
    };
  },

  async newsAnnouncement(session, id) {
    const { organizationId } = own(session);
    const supabase = await getSupabaseServerClient();
    const [item, check] = await Promise.all([
      getVisibleAnnouncementById(session, id),
      supabase.from("announcements").select("id", { count: "exact", head: true }).eq("organization_id", organizationId).eq("status", "published").eq("id", id),
    ]);
    const exists = counted(check, "announcement") > 0;
    if (!item) {
      if (exists) throw swallowed("announcement");
      return null;
    }
    const read = await readAnnouncementIds(session, [item.id]);
    return (await announcementRows(session, [item], read))[0] ?? null;
  },

  async newsNotifications(session, { category, limit, surface, unreadOnly }) {
    const { organizationId, userId } = own(session);
    const locale = session.user.preferredLanguage;
    const supabase = await getSupabaseServerClient();
    // 화면과 같은 범위 — 본인 것 · 이 회사 · 꺼진 기능의 알림은 뺀다.
    const scope = { excludeSourceTypes: hiddenNotificationSourceTypes(session), organizationId, userId };
    // 모바일은 한 줄 더 읽어 더 있는지 본다. PC 화면은 100줄만 읽고 100줄이 차면 「더 있을 수 있음」 으로 그린다 — 같게.
    const mobile = surface === "mobile";
    const screenMax = mobile ? INBOX_PAGE_SIZE : NEWS_ADMIN_NOTIFICATIONS_MAX;
    const [list, unreadTotal, buildings, orgLocale] = await Promise.all([
      listNotificationsForUser(supabase, scope, { limit: mobile ? screenMax + 1 : screenMax, unreadOnly }),
      countUnreadNotifications(supabase, scope),
      notificationBuildingsFor(organizationId, locale),
      getOrgLocale(organizationId),
    ]);
    if (list.schemaUnavailable) throw new Error("yura_news_notifications_failed");
    const rows = list.items.slice(0, screenMax);
    const actorNames = await loadNotificationActorNames(supabase, rows);
    // 글은 화면이 그리는 것과 같은 본체 · 같은 사전 · 같은 묶어 보기로 만든다(유라가 새로 짓지 않는다).
    const { views } = buildNotificationViews(rows, {
      actorNames,
      buildings,
      checkin: { canViewCheckin: session.capabilities.includes("checkin.view"), surface },
      locale,
      timeZone: orgLocale.timezone,
    });
    const groups = groupNotificationViews(filterByTab(views, category ?? "all"));
    const shown = groups.slice(0, limit);
    const objectMore = getDictionary(locale).mobile.notifications.w.objectMore;
    const texts = await maskFree(session, shown.flatMap((group) => [group.head.title, groupObjectText(group, false, objectMore), group.head.source ?? ""]));
    return {
      groupRows: groups.length,
      moreOlder: mobile ? list.items.length > screenMax : list.items.length >= screenMax,
      rows: shown.map((group, index) => ({
        category: group.head.category,
        grouped: group.rest.length,
        object: texts[index * 3 + 1] ?? "",
        source: texts[index * 3 + 2] ?? "",
        time: group.head.time,
        title: texts[index * 3] ?? "",
        unread: group.unread,
      })),
      unreadTotal,
    };
  },

  async newsBoardPosts(session, { limit, tag, unreadOnly }) {
    const { organizationId, userId } = own(session);
    const supabase = await getSupabaseServerClient();
    await assertHiddenReadable(session);
    // 배지 본체는 실패하면 0 을 준다 — 같은 조건의 두 읽기가 되는지 먼저 확인한다.
    const [postCheck, readCheck] = await Promise.all([
      supabase.from("board_posts").select("id", { count: "exact", head: true }).eq("organization_id", organizationId).is("deleted_at", null),
      supabase.from("board_post_reads").select("post_id, board_posts!inner(id)", { count: "exact", head: true }).eq("user_id", userId).eq("board_posts.organization_id", organizationId).is("board_posts.deleted_at", null),
    ]);
    const total = counted(postCheck, "board_posts");
    counted(readCheck, "board_reads");
    if (total === 0) return { matched: 0, moreOlder: false, rows: [], unreadTotal: 0 };
    const [feed, unreadTotal] = await Promise.all([getBoardFeed({ category: tag, limit: NEWS_BOARD_READ_MAX, session }), getBoardUnreadCount(session)]);
    if (feed.loadFailed) throw new Error("yura_news_board_feed_failed");
    // 본체는 읽음 읽기가 실패하면 전부 안 읽음으로 그린다 — 읽은 글 수를 같은 조건으로 확인한다.
    // 내 글은 본체가 늘 읽음으로 그리므로 빼고 센다(섞여 있으면 수가 우연히 맞는다).
    const others = feed.posts.filter((post) => post.authorId !== userId);
    if (others.length > 0) {
      const readHere = counted(await supabase.from("board_post_reads").select("post_id, board_posts!inner(id)", { count: "exact", head: true }).eq("user_id", userId).eq("board_posts.organization_id", organizationId).in("post_id", others.map((post) => post.id)), "board_reads");
      if (readHere > others.filter((post) => !post.isUnread).length) throw swallowed("board_reads");
    }
    const matched = feed.posts.filter((post) => !unreadOnly || post.isUnread);
    // 읽은 범위의 안 읽은 글은 모두 배지 수(태그와 상관없이 전체)에 들어 있어야 한다 — 모자라면 배지 본체가 실패를 삼킨 것이다.
    if (unreadTotal < feed.posts.filter((post) => post.isUnread).length) throw swallowed("board_unread");
    const shown = matched.slice(0, limit);
    if (shown.length === 0) return { matched: matched.length, moreOlder: feed.nextCursor !== null, rows: [], unreadTotal };
    // 본체는 댓글 읽기가 실패하면 0 을 준다 — 보여 줄 글의 댓글을 같은 조건으로 읽어, 모자라거나 다 읽지 못했으면 모름으로 넘긴다.
    const [commentCheck, hidden] = await Promise.all([
      supabase.from("board_comments").select("id, post_id, created_by_user_id", { count: "exact" }).eq("organization_id", organizationId).in("post_id", shown.map((post) => post.id)).is("deleted_at", null).limit(COMMENTS_CHECK_MAX),
      getBoardHiddenFor(session),
      assertBoardAuthors(session, shown),
    ]);
    const commentRows = rowsOf<{ id: string; post_id: string; created_by_user_id: string }>(commentCheck, "board_comments");
    const capped = counted(commentCheck, "board_comments") > commentRows.length;
    const expected = new Map<string, number>();
    for (const row of commentRows) {
      if (hidden.hiddenCommentIds.has(row.id) || hidden.blockedUserIds.has(row.created_by_user_id)) continue;
      expected.set(row.post_id, (expected.get(row.post_id) ?? 0) + 1);
    }
    const rows = await boardRows(session, shown.map((post) => ({ ...post, commentCount: capped || post.commentCount < (expected.get(post.id) ?? 0) ? null : post.commentCount })));
    return { matched: matched.length, moreOlder: feed.nextCursor !== null, rows, unreadTotal };
  },

  async newsBoardPost(session, { commentLimit, id }) {
    const { organizationId, userId } = own(session);
    const supabase = await getSupabaseServerClient();
    await assertHiddenReadable(session);
    const [detail, check, hidden] = await Promise.all([
      getBoardPost({ id, session }),
      supabase.from("board_posts").select("id, created_by_user_id").eq("organization_id", organizationId).eq("id", id).is("deleted_at", null).limit(1),
      getBoardHiddenFor(session),
    ]);
    const found = rowsOf<{ id: string; created_by_user_id: string }>(check, "board_post")[0];
    if (!detail) {
      // 없음 · 지운 글 · 내가 숨긴 글 · 차단한 사람의 글은 모두 「없음」 — 있다는 사실도 알리지 않는다.
      if (!found || hidden.hiddenPostIds.has(found.id) || hidden.blockedUserIds.has(found.created_by_user_id)) return null;
      throw swallowed("board_post");
    }
    // 본체는 댓글 읽기가 실패하면 빈 목록을 준다 — 보여야 할 댓글 수를 같은 조건으로 확인한다.
    const commentCheck = rowsOf<{ id: string; created_by_user_id: string }>(
      await supabase.from("board_comments").select("id, created_by_user_id").eq("organization_id", organizationId).eq("post_id", id).is("deleted_at", null).limit(COMMENTS_CHECK_MAX),
      "board_comments",
    );
    const expected = commentCheck.filter((comment) => !hidden.hiddenCommentIds.has(comment.id) && !hidden.blockedUserIds.has(comment.created_by_user_id)).length;
    if (detail.comments.length < expected) throw swallowed("board_comments");
    const read = await hasReadBoardPost(session, id);
    if (read === null) throw new Error("yura_news_board_read_failed");
    const shown = detail.comments.slice(0, commentLimit);
    await assertBoardAuthors(session, [detail, ...shown]);
    const [post, bodies, names] = await Promise.all([
      boardRows(session, [{ ...detail, commentCount: detail.comments.length, isUnread: detail.authorId !== userId && !read }]),
      maskFree(session, shown.map((comment) => comment.content)),
      maskShort(session, shown.map((comment) => comment.authorName ?? "")),
    ]);
    const row = post[0];
    if (!row) throw swallowed("board_post");
    return {
      commentTotal: detail.comments.length,
      comments: shown.map((comment, index) => ({
        author: names[index]?.text ?? "",
        body: bodies[index] ?? "",
        createdAt: screenLocalTime(comment.createdAt),
        imageCount: comment.imageUrls.length,
        mine: comment.isOwn,
      })),
      post: { ...row, allowComments: detail.allowComments },
    };
  },

  async newsMyBoardReports(session, limit) {
    const { organizationId, userId } = own(session);
    const service = getSupabaseServiceClient();
    // 본체(`listMyBoardReports`)는 ① 읽기 실패를 빈 목록으로 주고 ② 대상이 지워진 신고를 말없이 빼고 ③ 미리보기를 80자로
    // 자른 뒤에 준다(가리기 전에 잘려 비밀값 조각이 남는다). 그래서 같은 조건 · 회사 조건으로 직접 읽어 가른다.
    const reportRead = await service
      .from("board_reports")
      .select("id, target_type, post_id, comment_id, reason, status, created_at", { count: "exact" })
      .eq("organization_id", organizationId)
      .eq("reporter_user_id", userId)
      .in("status", ["pending", "dismissed"])
      .order("created_at", { ascending: false })
      .limit(REPORTS_READ_MAX);
    const reports = rowsOf<{ id: string; target_type: "post" | "comment"; post_id: string; comment_id: string | null; reason: string; status: "pending" | "dismissed"; created_at: string }>(reportRead, "my_reports");
    if (counted(reportRead, "my_reports") > reports.length) throw new Error("yura_news_my_reports_capped");
    if (reports.length === 0) return { removed: 0, rows: [], total: 0 };
    const postIds = [...new Set(reports.map((report) => report.post_id))];
    const commentIds = [...new Set(reports.flatMap((report) => (report.target_type === "comment" && report.comment_id ? [report.comment_id] : [])))];
    const [postParts, commentParts, screen] = await Promise.all([
      Promise.all(chunks(postIds, ID_CHUNK).map((part) => service.from("board_posts").select("id, title, content, deleted_at").eq("organization_id", organizationId).in("id", part))),
      Promise.all(chunks(commentIds, ID_CHUNK).map((part) => service.from("board_comments").select("id, content, deleted_at").eq("organization_id", organizationId).in("id", part))),
      listMyBoardReports(session),
    ]);
    type Target = { id: string; title?: string | null; content: string | null; deleted_at: string | null };
    const live = (parts: readonly { data: unknown; error: unknown }[], what: string) =>
      new Map(parts.flatMap((part) => rowsOf<Target>(part, what)).filter((row) => !row.deleted_at).map((row) => [row.id, row]));
    const posts = live(postParts, "my_report_posts");
    const comments = live(commentParts, "my_report_comments");
    let removed = 0;
    const kept: { report: (typeof reports)[number]; raw: string }[] = [];
    for (const report of reports) {
      const post = posts.get(report.post_id);
      const comment = report.target_type === "comment" ? (report.comment_id ? comments.get(report.comment_id) : undefined) : null;
      if (!post || comment === undefined) {
        removed += 1; // 글 · 댓글이 지워졌거나 이 회사에서 찾을 수 없다 — 목록에서 빼되 수로 알린다
        continue;
      }
      if (!isBoardReportReason(report.reason)) continue; // 화면도 그리지 않는 줄
      kept.push({ raw: (comment ? comment.content : post.title || post.content) ?? "", report });
    }
    // 글쓴이 이름은 화면 본체의 것을 쓴다. 본체 줄이 모자라면 본체가 읽기 실패를 삼킨 것이다.
    if (screen.length < kept.length) throw swallowed("my_reports");
    const authorOf = new Map(screen.map((report) => [report.id, report.authorName]));
    const shown = kept.slice(0, limit);
    // 원문 전체를 가린 뒤 넘긴다 — 자르기는 도구가 가린 글에 한다.
    const [previews, names] = await Promise.all([maskFree(session, shown.map((item) => item.raw)), maskShort(session, shown.map((item) => authorOf.get(item.report.id) ?? ""))]);
    return {
      removed,
      rows: shown.map(({ report }, index) => ({
        author: names[index]?.text ?? "",
        createdAt: screenLocalTime(report.created_at),
        preview: previews[index] ?? "",
        reason: report.reason,
        status: report.status,
        targetType: report.target_type,
      })),
      total: kept.length,
    };
  },
};

export const newsLoaders: YuraNewsLoaders = {
  newsAnnouncement: retried(loaders.newsAnnouncement),
  newsAnnouncements: retried(loaders.newsAnnouncements),
  newsBoardPost: retried(loaders.newsBoardPost),
  newsBoardPosts: retried(loaders.newsBoardPosts),
  newsMyBoardReports: retried(loaders.newsMyBoardReports),
  newsNotifications: retried(loaders.newsNotifications),
};
