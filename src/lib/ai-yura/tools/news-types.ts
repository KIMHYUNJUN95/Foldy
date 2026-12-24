/**
 * 유라 「내 소식」 묶음(Y5-6b-1)의 로더 모양 — 공지 · 내 알림 · 게시판 · 내가 한 신고.
 *
 * - 모든 로더는 **세션의 회사 · 세션의 사람**이 화면에서 보는 것만 읽는다(사람을 고르는 인자가 없다).
 * - **읽음을 바꾸지 않는다.** 읽음 표시 · 팝업 닫음 · 배지 초기화 · 서명 주소 만들기는 어느 로더도 부르지 않는다.
 * - 글(제목 · 본문 · 댓글 · 알림 글 · 이름 · 태그)은 로더가 가린 뒤 넘긴다 — 도구는 자르기만 한다.
 * - 첨부 · 사진은 수만 넘긴다(주소 · 저장 경로 없음). 사람 id · 신고한 사람 · 차단 사실은 넘기지 않는다.
 * - 읽기 실패는 던진다(도구 실행기가 `failed` 로 바꾼다). `null` = 없거나 이 사람에게 보이지 않는다.
 */
import type { AppSession } from "@/lib/session";
import type { NotificationCategory } from "@/lib/notifications/grouping";
import type { YuraSurface } from "./types";

export type YuraNewsAnnouncementRow = {
  id: string;
  title: string;
  /** 가린 본문 전체 — 목록 도구는 앞부분만, 한 건 도구는 길게 자른다. */
  body: string;
  /** 화면과 같은 글자(도쿄 「2026.11.18 09:05」). 게시 시각이 없으면 빈 글. */
  publishedAt: string;
  author: string;
  important: boolean;
  pinned: boolean;
  unread: boolean;
  /** 지우지 않은 댓글 수. `null` = 모른다(화면 본체가 읽기 실패를 삼켰거나 한 번에 읽는 줄 수를 넘었다) — 0 으로 읽지 않는다. */
  commentCount: number | null;
  imageCount: number;
};

export type YuraNewsAnnouncementArgs = { unreadOnly: boolean; importantOnly: boolean; from: string | null; limit: number };
export type YuraNewsAnnouncements = {
  rows: YuraNewsAnnouncementRow[];
  /** 거르기에 맞은 공지 수(`rows` 는 그중 앞의 `limit` 개). */
  matched: number;
  /** 이 사람에게 보이는 공지 수 · 그중 안 읽은 수(목록 화면 기준). */
  visible: number;
  unread: number;
  /** 보이는 공지가 한 번에 읽는 줄 수(1,000)를 넘어 오래된 것을 읽지 못했다. */
  readCapped: boolean;
};

export type YuraNewsNotificationRow = {
  title: string;
  /** 화면의 둘째 줄(묶음이면 「‘대표’ 외」). */
  object: string;
  /** 화면의 짧은 시각 글자. */
  time: string;
  source: string;
  category: NotificationCategory;
  unread: boolean;
  /** 같은 줄로 묶인 나머지 알림 수. */
  grouped: number;
};
export type YuraNewsNotificationArgs = { surface: YuraSurface; unreadOnly: boolean; category: NotificationCategory | null; limit: number };
export type YuraNewsNotifications = {
  rows: YuraNewsNotificationRow[];
  /** 거르기에 맞은 **묶은 줄** 수 — 알림 개수가 아니다(한 줄에 알림 여러 개가 묶인다). */
  groupRows: number;
  /** 안 읽은 알림 수 — 화면 배지와 같은 본체. */
  unreadTotal: number;
  /** 화면이 한 번에 읽는 줄 수(모바일 50 · PC 100)보다 알림이 더 있다(PC 는 화면처럼 100줄이 차면 참). */
  moreOlder: boolean;
};

export type YuraNewsBoardRow = {
  id: string;
  title: string;
  body: string;
  tags: string[];
  createdAt: string;
  author: string;
  pinned: boolean;
  unread: boolean;
  /** 내게 보이는 댓글 수. `null` = 모른다(공지와 같은 뜻). */
  commentCount: number | null;
  imageCount: number;
  fileCount: number;
};
export type YuraNewsBoardArgs = { unreadOnly: boolean; tag: string | null; limit: number };
export type YuraNewsBoardPosts = {
  rows: YuraNewsBoardRow[];
  matched: number;
  /** 안 읽은 글 수 — 화면 배지와 같은 본체(태그와 상관없이 전체). */
  unreadTotal: number;
  /** 읽은 범위보다 오래된 글이 더 있다. */
  moreOlder: boolean;
};

export type YuraNewsBoardComment = { author: string; body: string; createdAt: string; mine: boolean; imageCount: number };
export type YuraNewsBoardPost = {
  post: YuraNewsBoardRow & { allowComments: boolean };
  /** 오래된 순 · 앞의 `limit` 개. */
  comments: YuraNewsBoardComment[];
  commentTotal: number;
};

export type YuraNewsReportRow = {
  targetType: "post" | "comment";
  status: "pending" | "dismissed";
  reason: string;
  createdAt: string;
  author: string;
  /** 신고한 글 · 댓글의 **가린 원문 전체**(도구가 자른다). 원문이 비면 빈 글. */
  preview: string;
};
/** `total` = 대상이 남아 있는 신고 수. `removed` = 대상 글 · 댓글이 지워졌거나 이 회사에서 찾을 수 없는 신고 수(목록에는 없다). */
export type YuraNewsMyReports = { rows: YuraNewsReportRow[]; total: number; removed: number };

export type YuraNewsLoaders = {
  newsAnnouncements(session: AppSession, args: YuraNewsAnnouncementArgs): Promise<YuraNewsAnnouncements>;
  newsAnnouncement(session: AppSession, id: string): Promise<YuraNewsAnnouncementRow | null>;
  newsNotifications(session: AppSession, args: YuraNewsNotificationArgs): Promise<YuraNewsNotifications>;
  newsBoardPosts(session: AppSession, args: YuraNewsBoardArgs): Promise<YuraNewsBoardPosts>;
  newsBoardPost(session: AppSession, args: { id: string; commentLimit: number }): Promise<YuraNewsBoardPost | null>;
  newsMyBoardReports(session: AppSession, limit: number): Promise<YuraNewsMyReports>;
};
