import "server-only";

/**
 * 게시판 신고 알림(N3, 24a 2순위 `board.reported`) — 신고가 저장되면 게시판 관리 권한자에게.
 * 신고한 사람은 엔진이 뺀다. 신고 메모 · 글 본문 · 누가 신고했는지는 싣지 않는다(정해진 사유 코드 · 대상 종류만).
 */
import { enqueueNotification, type EnqueueInput } from "@/lib/notifications/enqueue";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { scheduleNotificationSource } from "@/lib/notifications/sources/run-after";

export type BoardReportedInput = {
  organizationId: string;
  reporterUserId: string;
  targetType: "post" | "comment";
  postId: string;
  commentId: string | null;
  reason: string;
};

export function boardReportedEvent(input: BoardReportedInput): EnqueueInput {
  const targetId = input.targetType === "comment" && input.commentId ? input.commentId : input.postId;
  return {
    organizationId: input.organizationId,
    eventKey: "board.reported",
    actorUserId: input.reporterUserId,
    href: "/mobile/board/reports",
    sourceType: input.targetType === "comment" ? "board_comment" : "board_post",
    sourceId: targetId,
    // 신고한 사람 × 대상마다 한 번(같은 신고를 거뒀다 다시 해도 또 울리지 않는다).
    dedupeKey: `board_reported:${targetId}:${input.reporterUserId}`,
    payload: {
      postId: input.postId,
      commentId: input.targetType === "comment" ? input.commentId : null,
      targetType: input.targetType,
      reason: input.reason,
    },
  };
}

export function scheduleBoardReportedNotification(input: BoardReportedInput): void {
  scheduleNotificationSource("board reported", () => enqueueNotification(getSupabaseServiceClient(), boardReportedEvent(input)));
}
