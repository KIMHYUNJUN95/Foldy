/**
 * 유라 「내 소식」 묶음(Y5-6b-1) — 공지 · 내 알림 · 게시판 · 내가 한 신고. 읽기만.
 *
 * - **읽음을 바꾸지 않는다.** 유라가 읽어 줘도 공지 · 글 · 알림은 안 읽음으로 남는다(화면에서 열어야 읽음이 된다).
 * - 보이는 범위 = 그 사람이 화면에서 보는 것(공지 대상 · 숨긴 글 · 차단한 사람 · 꺼진 기능의 알림). 사람을 고르는 입력이 없다.
 * - 글(제목 · 본문 · 댓글 · 알림 글 · 이름 · 태그)은 `material` 안에만 — 로더가 가리고 여기서 자른다.
 * - 첨부 · 사진은 수만. 사람 id · 신고한 사람 · 차단 사실은 넘기지 않는다.
 * 문서: docs/product/51c-yura-actions-plan.md §8-1 「Y5-6b-1 에서 정한 세부」.
 */
import { hasAdminWebAccess } from "@/config/capabilities";
import { hasOrganizationContext } from "@/lib/session-context";
import { isUuid, type YuraEvidenceRef } from "../chat/chat-model";
import { isDateKey, refuse } from "./core-bundle";
import { YURA_MATERIAL_NOTE } from "./guest-messages-bundle";
import type { YuraNewsAnnouncementRow, YuraNewsBoardRow } from "./news-types";
import { cleanLabel, cutText } from "./outside-text";
import type { YuraBundle, YuraTool, YuraToolContext, YuraToolResult } from "./types";

/** 목록 도구가 넘기는 줄 수(나머지는 수만). */
export const NEWS_LIST_MAX = 20;
/** 글 한 건에서 넘기는 댓글 수(오래된 순 · 나머지는 수만). */
export const NEWS_COMMENTS_MAX = 30;
/** 목록의 본문 앞부분 · 한 건의 본문 · 댓글 한 개 · 제목 · 이름의 글자 상한. */
export const NEWS_PREVIEW_MAX = 160;
export const NEWS_BODY_MAX = 4000;
export const NEWS_COMMENT_MAX = 500;
export const NEWS_TITLE_MAX = 120;
export const NEWS_NAME_MAX = 40;
/** 태그 입력의 글자 상한. 쉼표 · 중괄호 · 따옴표 · 역빗금은 받지 않는다(배열 거르기의 글자 — 태그 하나가 아니게 읽힌다). */
const TAG_MAX = 40;
const TAG_FORBIDDEN = /[,{}"'\\]/;
const NOTIFICATION_CATEGORIES = ["work", "notice", "board", "attendance"] as const;

const READ = { capability: "own", guard: "loader", outside: "none", permissionSource: "own", risk: "read", secretOutput: false } as const;
const NO_INPUT = { additionalProperties: false, properties: {}, type: "object" } as const;
const ID_INPUT = { additionalProperties: false, properties: { id: { type: "string" } }, required: ["id"], type: "object" } as const;
const HREF = {
  announcements: { admin: "/admin/announcements", mobile: "/mobile/announcements" },
  board: "/mobile/board",
  notifications: { admin: "/admin/notifications", mobile: "/mobile/notifications" },
} as const;

const compact = <T extends Record<string, unknown>>(row: T) =>
  Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null && value !== undefined && value !== "" && value !== false && value !== 0)) as Partial<T>;

/** 바깥 글 — 칸마다 `[글, 상한]`. 잘렸으면 `<칸>Cut: true`. 글이 하나도 없으면 칸 자체가 없다. */
function material(fields: Record<string, readonly [string | null | undefined, number]>) {
  const out: Record<string, string | true> = {};
  for (const [key, [raw, max]] of Object.entries(fields)) {
    if (!raw) continue;
    const { cut, text } = cutText(raw, max);
    if (!text) continue;
    out[key] = text;
    if (cut) out[`${key}Cut`] = true;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}
const oneLine = (text: string) => cleanLabel(text);
const label = (text: string, fallback: string) => cutText(cleanLabel(text), NEWS_TITLE_MAX).text || fallback;

function gate(input: Record<string, unknown>, ctx: YuraToolContext, allowed: readonly string[] = []): YuraToolResult | null {
  if (!hasOrganizationContext(ctx.session)) return refuse("no_permission");
  if (Object.keys(input).some((key) => !allowed.includes(key))) return refuse("invalid_input");
  return null;
}
/** 없으면 false. 참 · 거짓이 아니면 null(입력 오류). */
const flag = (raw: unknown): boolean | null => (raw === undefined ? false : typeof raw === "boolean" ? raw : null);
/** PC 화면은 PC 에 들어갈 수 있는 사람에게만 — 모바일 화면으로 넘기지 않는다. */
const adminOpen = (ctx: YuraToolContext) => ctx.surface === "admin" && hasAdminWebAccess(ctx.session);
/** 댓글 수를 모르는 줄이 있다 — 그 줄은 `comments` 칸이 없다(0 이 아니다). */
const commentsUnknown = (rows: readonly { commentCount: number | null }[]) => rows.some((row) => row.commentCount === null);

function announcementLine(row: YuraNewsAnnouncementRow, detail: boolean) {
  return compact({
    comments: row.commentCount,
    id: row.id,
    images: row.imageCount,
    important: row.important,
    material: material({
      author: [oneLine(row.author), NEWS_NAME_MAX],
      title: [oneLine(row.title), NEWS_TITLE_MAX],
      ...(detail ? { body: [row.body, NEWS_BODY_MAX] as const } : { preview: [oneLine(row.body), NEWS_PREVIEW_MAX] as const }),
    }),
    pinned: row.pinned,
    publishedAt: row.publishedAt,
    unread: row.unread,
  });
}
function announcementEvidence(ctx: YuraToolContext, row: { id: string; title: string }): YuraEvidenceRef[] {
  const text = label(row.title, "–");
  if (ctx.surface === "mobile") return [{ href: `${HREF.announcements.mobile}/${row.id}`, id: row.id, kind: "announcements", label: text }];
  return adminOpen(ctx) ? [{ href: HREF.announcements.admin, id: row.id, kind: "announcements", label: text, params: { id: row.id } }] : [];
}

function boardLine(row: YuraNewsBoardRow, detail: boolean) {
  return compact({
    comments: row.commentCount,
    createdAt: row.createdAt,
    files: row.fileCount,
    id: row.id,
    images: row.imageCount,
    material: material({
      author: [oneLine(row.author), NEWS_NAME_MAX],
      tags: [row.tags.map(oneLine).filter(Boolean).join(", "), NEWS_TITLE_MAX],
      title: [oneLine(row.title), NEWS_TITLE_MAX],
      ...(detail ? { body: [row.body, NEWS_BODY_MAX] as const } : { preview: [oneLine(row.body), NEWS_PREVIEW_MAX] as const }),
    }),
    pinned: row.pinned,
    unread: row.unread,
  });
}
/** 게시판은 PC 화면이 없다 — PC 에서는 링크 없이 근거만. */
const boardEvidence = (ctx: YuraToolContext, row: { id: string; title: string; body: string }): YuraEvidenceRef => {
  const text = label(row.title || row.body, "–");
  return ctx.surface === "mobile" ? { href: `${HREF.board}/${row.id}`, id: row.id, kind: "board", label: text } : { id: row.id, kind: "board", label: text };
};

const RUN = {
  announcements: async (input, ctx, loaders) => {
    const denied = gate(input, ctx, ["unreadOnly", "importantOnly", "from"]);
    if (denied) return denied;
    const unreadOnly = flag(input.unreadOnly);
    const importantOnly = flag(input.importantOnly);
    if (unreadOnly === null || importantOnly === null) return refuse("invalid_input");
    if (input.from !== undefined && !isDateKey(input.from)) return refuse("invalid_input");
    const from = isDateKey(input.from) ? input.from : null;
    const found = await loaders.newsAnnouncements(ctx.session, { from, importantOnly, limit: NEWS_LIST_MAX, unreadOnly });
    return {
      data: {
        ...compact({ commentCountsUnknown: commentsUnknown(found.rows), from, importantOnly, readCapped: found.readCapped, unreadOnly }),
        items: found.rows.map((row) => announcementLine(row, false)),
        matched: found.matched,
        materialNote: YURA_MATERIAL_NOTE,
        omitted: Math.max(0, found.matched - found.rows.length),
        unread: found.unread,
        visible: found.visible,
      },
      evidence: found.rows.flatMap((row) => announcementEvidence(ctx, row)),
      ok: true,
    };
  },

  announcement: async (input, ctx, loaders) => {
    const denied = gate(input, ctx, ["id"]);
    if (denied) return denied;
    if (!isUuid(input.id)) return refuse("invalid_input");
    const row = await loaders.newsAnnouncement(ctx.session, input.id);
    if (!row) return refuse("not_found");
    return { data: { ...announcementLine(row, true), ...compact({ commentCountsUnknown: commentsUnknown([row]) }), materialNote: YURA_MATERIAL_NOTE }, evidence: announcementEvidence(ctx, row), ok: true };
  },

  my_notifications: async (input, ctx, loaders) => {
    const denied = gate(input, ctx, ["unreadOnly", "category"]);
    if (denied) return denied;
    const unreadOnly = flag(input.unreadOnly);
    if (unreadOnly === null) return refuse("invalid_input");
    const raw = input.category;
    const category = NOTIFICATION_CATEGORIES.find((value) => value === raw) ?? null;
    if (raw !== undefined && category === null) return refuse("invalid_input");
    const found = await loaders.newsNotifications(ctx.session, { category, limit: NEWS_LIST_MAX, surface: ctx.surface, unreadOnly });
    const href = ctx.surface === "mobile" ? HREF.notifications.mobile : adminOpen(ctx) ? HREF.notifications.admin : null;
    return {
      data: {
        ...compact({ category, moreOlder: found.moreOlder, unreadOnly }),
        items: found.rows.map((row) =>
          compact({
            category: row.category,
            grouped: row.grouped,
            material: material({ object: [oneLine(row.object), NEWS_PREVIEW_MAX], source: [oneLine(row.source), NEWS_NAME_MAX], title: [oneLine(row.title), NEWS_TITLE_MAX] }),
            time: row.time,
            unread: row.unread,
          }),
        ),
        materialNote: YURA_MATERIAL_NOTE,
        omitted: Math.max(0, found.groupRows - found.rows.length),
        // 묶은 줄 수 — 알림 개수가 아니다(개수는 unreadTotal). `matched` 라고 부르지 않는다.
        rows: found.groupRows,
        self: true,
        unreadTotal: found.unreadTotal,
      },
      evidence: href ? [{ href, kind: "notifications", label: ctx.today }] : [],
      ok: true,
    };
  },

  board_posts: async (input, ctx, loaders) => {
    const denied = gate(input, ctx, ["unreadOnly", "tag"]);
    if (denied) return denied;
    const unreadOnly = flag(input.unreadOnly);
    if (unreadOnly === null) return refuse("invalid_input");
    if (input.tag !== undefined && (typeof input.tag !== "string" || !cleanLabel(input.tag) || input.tag.length > TAG_MAX || TAG_FORBIDDEN.test(input.tag))) return refuse("invalid_input");
    const tag = typeof input.tag === "string" ? cleanLabel(input.tag) : null;
    const found = await loaders.newsBoardPosts(ctx.session, { limit: NEWS_LIST_MAX, tag, unreadOnly });
    return {
      data: {
        ...compact({
          commentCountsUnknown: commentsUnknown(found.rows),
          moreOlder: found.moreOlder,
          // 거르기(안 읽음만 · 태그)로 비었는데 배지에는 안 읽은 글이 있다 — 더 오래된 글이나 다른 태그에 있다.
          unreadElsewhere: found.rows.length === 0 && (unreadOnly || tag !== null) && found.unreadTotal > 0,
          unreadOnly,
        }),
        items: found.rows.map((row) => boardLine(row, false)),
        matched: found.matched,
        materialNote: YURA_MATERIAL_NOTE,
        omitted: Math.max(0, found.matched - found.rows.length),
        unreadTotal: found.unreadTotal,
      },
      evidence: found.rows.map((row) => boardEvidence(ctx, row)),
      ok: true,
    };
  },

  board_post: async (input, ctx, loaders) => {
    const denied = gate(input, ctx, ["id"]);
    if (denied) return denied;
    if (!isUuid(input.id)) return refuse("invalid_input");
    const found = await loaders.newsBoardPost(ctx.session, { commentLimit: NEWS_COMMENTS_MAX, id: input.id });
    if (!found) return refuse("not_found");
    return {
      data: {
        ...boardLine(found.post, true),
        commentItems: found.comments.map((comment) =>
          compact({
            createdAt: comment.createdAt,
            images: comment.imageCount,
            material: material({ author: [oneLine(comment.author), NEWS_NAME_MAX], body: [comment.body, NEWS_COMMENT_MAX] }),
            mine: comment.mine,
          }),
        ),
        commentsClosed: !found.post.allowComments,
        commentsOmitted: Math.max(0, found.commentTotal - found.comments.length),
        materialNote: YURA_MATERIAL_NOTE,
      },
      evidence: [boardEvidence(ctx, found.post)],
      ok: true,
    };
  },

  my_board_reports: async (input, ctx, loaders) => {
    const denied = gate(input, ctx);
    if (denied) return denied;
    const found = await loaders.newsMyBoardReports(ctx.session, NEWS_LIST_MAX);
    return {
      data: {
        items: found.rows.map((row) =>
          compact({
            createdAt: row.createdAt,
            material: material({ author: [oneLine(row.author), NEWS_NAME_MAX], preview: [oneLine(row.preview), NEWS_PREVIEW_MAX] }),
            reason: row.reason,
            status: row.status,
            targetType: row.targetType,
          }),
        ),
        materialNote: YURA_MATERIAL_NOTE,
        omitted: Math.max(0, found.total - found.rows.length),
        ...compact({ removed: found.removed }),
        self: true,
        total: found.total,
      },
      // 이 목록의 화면은 계정 화면(관리자 · 모바일 주소 밖)이라 링크가 없다.
      evidence: [],
      ok: true,
    };
  },
} satisfies Record<string, YuraTool["run"]>;

const KEEPS_UNREAD = "Reading it here does NOT mark it as read; it becomes read only when the person opens it on its screen.";
const SEEN = "Only what this person sees on that screen.";
const LIST = `Up to ${NEWS_LIST_MAX} rows; omitted = the rest.`;
const UNKNOWN = "commentCountsUnknown = a row without a comments field has an unknown count, not zero.";

const TOOLS: readonly YuraTool[] = [
  {
    description: `Published announcements for this person, pinned first then newest: id, publishedAt, important, pinned, unread, comment and image counts, title, author and a short preview. visible / unread count everything they can see; matched = rows passing the filters. readCapped = older ones were not read. ${UNKNOWN} ${LIST} ${SEEN} ${KEEPS_UNREAD}`,
    input_schema: {
      additionalProperties: false,
      properties: { from: { description: "YYYY-MM-DD: published on or after this day.", type: "string" }, importantOnly: { type: "boolean" }, unreadOnly: { type: "boolean" } },
      type: "object",
    },
    name: "announcements",
    action: "src/lib/announcements.ts#getVisibleAnnouncements",
    ...READ,
    run: RUN.announcements,
  },
  {
    description: `One announcement in full (id from announcements): title, author, body, publishedAt, important, pinned, unread, comment and image counts (comment texts and images are not available). not_found = it does not exist or this person cannot see it. ${KEEPS_UNREAD}`,
    input_schema: ID_INPUT,
    name: "announcement",
    action: "src/lib/announcements.ts#getVisibleAnnouncementById",
    ...READ,
    run: RUN.announcement,
  },
  {
    description: `The asker's own notification inbox, newest first, as the screen words it: title, object (second line), time, source, category, unread, grouped (other notifications merged into the row). rows = merged rows after grouping, not the number of notifications; unreadTotal = unread notifications (the inbox badge). moreOlder = older ones exist beyond what the screen loads. Mentions and comment replies are category board; the Urgent / Following tabs cannot be told apart here. ${LIST} ${KEEPS_UNREAD}`,
    input_schema: {
      additionalProperties: false,
      properties: { category: { enum: NOTIFICATION_CATEGORIES, type: "string" }, unreadOnly: { type: "boolean" } },
      type: "object",
    },
    name: "my_notifications",
    action: "src/lib/notifications/queries.ts#listNotificationsForUser",
    ...READ,
    run: RUN.my_notifications,
  },
  {
    description: `Staff board posts, pinned first then newest (the pinned ones and the latest 50): id, createdAt, pinned, unread, tags, comment / image / file counts, title, author and a short preview. unreadTotal = the board badge (all tags). moreOlder = older posts exist. unreadElsewhere = nothing matched, but unread posts exist among older posts or under other tags. ${UNKNOWN} Text search and filtering by author are not available. ${LIST} ${SEEN} ${KEEPS_UNREAD}`,
    input_schema: { additionalProperties: false, properties: { tag: { description: "One tag, exactly as written.", type: "string" }, unreadOnly: { type: "boolean" } }, type: "object" },
    name: "board_posts",
    action: "src/lib/board-queries.ts#getBoardFeed",
    ...READ,
    run: RUN.board_posts,
  },
  {
    description: `One board post in full (id from board_posts) with its comments, oldest first (up to ${NEWS_COMMENTS_MAX}; commentsOmitted = the rest; mine = written by the asker). Images and files are counts only. not_found = it does not exist, was deleted, or is hidden from this person. ${KEEPS_UNREAD}`,
    input_schema: ID_INPUT,
    name: "board_post",
    action: "src/lib/board-queries.ts#getBoardPost",
    ...READ,
    run: RUN.board_post,
  },
  {
    description: `Board reports the asker filed whose post or comment still exists (total): targetType (post / comment), reason, createdAt, a preview, and status: pending = waiting for review, dismissed = reviewed and kept. removed = reports whose post or comment was deleted (by a moderator or its author) or can no longer be checked; they are not listed. Withdrawn reports are not included. ${LIST}`,
    input_schema: NO_INPUT,
    name: "my_board_reports",
    action: "src/lib/board-moderation.ts#listMyBoardReports",
    ...READ,
    run: RUN.my_board_reports,
  },
];

/** 내 소식 — 회사 사람이면 누구나. 등록부의 맨 뒤. */
export const YURA_NEWS_BUNDLE: YuraBundle = {
  anyCapability: [],
  defaultLevel: "read",
  key: "news",
  // 손님에게 보내는 안내 · 알림톡 · 수리/분실물 신고 · 손님 리뷰 · 비밀번호 물음은 다른 묶음의 일이다.
  excludeKeywords: {
    // 알림을 「어디서 켜는지」(설정 · Slack 연결) · 다른 기능에 글을 남겨 달라는 말도 이 묶음의 일이 아니다.
    en: ["guest", "wifi", "wi-fi", "password", "door code", "repair", "maintenance", "lost", "review", "slack", "settings", "message"],
    ja: ["ゲスト", "お客", "wi-fi", "wifi", "パスワード", "暗証", "修理", "忘れ物", "レビュー", "口コミ", "slack", "設定", "メッセージ"],
    ko: ["손님", "게스트", "고객", "알림톡", "와이파이", "비번", "비밀번호", "수리", "고장", "분실물", "리뷰", "후기", "알림 설정", "슬랙", "slack", "남겨줘", "남겨 줘", "메시지"],
  },
  keywords: {
    en: ["announcement", "notification", "unread notice", "notice board", "bulletin", "board post", "new post", "the board", "mentioned me", "mention", "comment", "i reported", "my report", "did i report", "unread", "important notice"],
    ja: ["お知らせ", "通知", "掲示板", "新しい投稿", "コメント", "メンション", "通報した", "通報し", "未読", "新着"],
    ko: ["공지", "알림", "게시판", "게시글", "새 글", "댓글", "멘션", "나를 부른", "날 부른", "신고한", "내가 신고", "내 신고", "나 언급", "날 언급", "나를 언급", "나 태그", "날 태그", "나를 태그", "새 소식", "안 읽은"],
  },
  screens: ["/mobile/announcements", "/mobile/notifications", "/mobile/board", "/admin/announcements", "/admin/notifications"],
  summary: "Announcements, the asker's own notifications, staff board posts and comments, and board reports the asker filed (read only, never marks anything as read)",
  surfaces: ["admin", "mobile"],
  tools: TOOLS,
};
