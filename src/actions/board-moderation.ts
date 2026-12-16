"use server";

import { revalidatePath } from "next/cache";
import { logActivityAfterResponse } from "@/lib/activity-log";
import { getCurrentAppSession, hasOrganizationContext, type AppSession } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { canModerateBoard, isBoardReportReason } from "@/lib/board-moderation";
import { scheduleBoardReportedNotification } from "@/lib/notifications/sources/board-report";
import { deleteBoardNewPostNotifications } from "@/lib/notifications/sources/activity-feed";

// 게시판 신고 · 차단 서버 액션 (2026-10-06, 앱 출시 준비 B4).
// 두 표는 service-role 전용이라 모든 권한 · 조직 검사를 여기서 한다.
// 문서: docs/product/23-board-workflow.md → 「신고 · 차단」.

type ActionResult = { ok: true } | { error: string };

type Target = { targetType: "post" | "comment"; postId: string; commentId?: string | null };

async function requireSession() {
  const session = await getCurrentAppSession();
  if (!session || !hasOrganizationContext(session)) return null;
  return session;
}

/** 대상이 내 조직의 살아 있는 글 · 댓글인지 확인하고 작성자를 돌려준다. */
async function loadTarget(target: Target, orgId: string): Promise<{ authorId: string } | null> {
  const service = getSupabaseServiceClient();
  const { data: post } = await service
    .from("board_posts")
    .select("organization_id, created_by_user_id, deleted_at")
    .eq("id", target.postId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!post || post.deleted_at || post.organization_id !== orgId) return null;
  if (target.targetType === "post") return { authorId: post.created_by_user_id };

  if (!target.commentId) return null;
  const { data: comment } = await service
    .from("board_comments")
    .select("post_id, organization_id, created_by_user_id, deleted_at")
    .eq("id", target.commentId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!comment || comment.deleted_at || comment.organization_id !== orgId || comment.post_id !== target.postId) {
    return null;
  }
  return { authorId: comment.created_by_user_id };
}

/**
 * 활동 로그(docs/product/57) — 신고 메모 · 글 본문은 넣지 않는다(사유는 정해진 코드만). 대상은 글 또는 댓글 id.
 * 차단 · 차단 풀기는 개인 설정이라 남기지 않는다(관리자에게 누가 누구를 막았는지 보이지 않게).
 */
async function logBoardModeration(
  session: AppSession,
  action: string,
  target: Target,
  options: { result?: "succeeded" | "failed"; errorCode?: string | null; metadata?: Record<string, string | null> } = {},
) {
  const isComment = target.targetType === "comment" && Boolean(target.commentId);
  await logActivityAfterResponse({
    organizationId: session.organization.id,
    actorUserId: session.user.id,
    actorName: session.user.name,
    feature: "board",
    action,
    targetType: isComment ? "board_comment" : "board_post",
    targetId: isComment ? (target.commentId ?? null) : target.postId,
    result: options.result,
    errorCode: options.errorCode ?? null,
    metadata: { post_id: target.postId, ...(options.metadata ?? {}) },
  });
}

function revalidateBoard(postId: string) {
  revalidatePath("/mobile/board");
  revalidatePath(`/mobile/board/${postId}`);
  revalidatePath("/mobile/board/reports");
  revalidatePath("/admin/board-reports");
}

/** 글 · 댓글 신고. 내 글 · 댓글은 신고할 수 없다. 같은 대상을 다시 신고하면 `already_reported`. */
export async function reportBoardContent(
  input: Target & { reason: string; note?: string | null },
): Promise<ActionResult> {
  const session = await requireSession();
  if (!session) return { error: "no_org" };
  if (input.targetType !== "post" && input.targetType !== "comment") return { error: "invalid" };
  if (!isBoardReportReason(input.reason)) return { error: "invalid" };

  const target = await loadTarget(input, session.organization.id);
  if (!target) return { error: "not_found" };
  if (target.authorId === session.user.id) return { error: "forbidden" };

  const note = (input.note ?? "").trim().slice(0, 500) || null;
  const service = getSupabaseServiceClient();
  const { error } = await service.from("board_reports").insert({
    organization_id: session.organization.id,
    reporter_user_id: session.user.id,
    target_type: input.targetType,
    post_id: input.postId,
    comment_id: input.targetType === "comment" ? (input.commentId ?? null) : null,
    target_author_user_id: target.authorId,
    reason: input.reason,
    note,
  });
  if (error) {
    if (error.code !== "23505") return { error: "save_failed" };
    // 같은 대상에 대한 내 신고가 이미 있다. 예전에 스스로 취소한 신고면 새 신고로 다시 연다.
    let existing = service
      .from("board_reports")
      .select("id, status")
      .eq("organization_id", session.organization.id)
      .eq("reporter_user_id", session.user.id)
      .eq("target_type", input.targetType)
      .eq("post_id", input.postId);
    if (input.targetType === "comment") existing = existing.eq("comment_id", input.commentId ?? "");
    const { data: prior } = await existing.maybeSingle();
    if (!prior || prior.status !== "withdrawn") return { error: "already_reported" };
    // 읽은 뒤 그 사이 다른 상태가 됐으면(다른 창에서 이미 다시 열었거나 관리자가 처리) 덮어쓰지 않는다(2026-11-25).
    const { data: reopened, error: reopenError } = await service
      .from("board_reports")
      .update({
        status: "pending",
        reason: input.reason,
        note,
        target_author_user_id: target.authorId,
        resolved_by_user_id: null,
        resolved_at: null,
        created_at: new Date().toISOString(),
      })
      .eq("id", prior.id)
      .eq("status", "withdrawn")
      .eq("organization_id", session.organization.id)
      .select("id");
    if (reopenError) return { error: "save_failed" };
    if (!reopened || reopened.length === 0) return { error: "already_reported" };
  }

  await logBoardModeration(session, "board.report", input, { metadata: { reason: input.reason } });
  scheduleBoardReportedNotification({
    organizationId: session.organization.id,
    reporterUserId: session.user.id,
    targetType: input.targetType,
    postId: input.postId,
    commentId: input.targetType === "comment" ? (input.commentId ?? null) : null,
    reason: input.reason,
  });
  revalidateBoard(input.postId);
  return { ok: true };
}

/**
 * 신고 취소 — 신고한 본인만. 대기 중이거나 「문제없음」으로 닫힌 신고만 거둘 수 있다(삭제된 대상은 되돌릴 게 없다).
 * 행은 지우지 않고 `withdrawn` 으로 남겨 기록을 보존한다. 대기 중이었다면 관리자 목록에서도 빠진다.
 */
export async function withdrawBoardReport(reportId: string): Promise<ActionResult> {
  const session = await requireSession();
  if (!session) return { error: "no_org" };

  const service = getSupabaseServiceClient();
  const { data: report } = await service
    .from("board_reports")
    .select("id, post_id, status, reporter_user_id, organization_id")
    .eq("id", reportId)
    .eq("organization_id", session.organization.id)
    .maybeSingle();
  if (!report || report.organization_id !== session.organization.id || report.reporter_user_id !== session.user.id) {
    return { error: "not_found" };
  }
  if (report.status !== "pending" && report.status !== "dismissed") return { error: "invalid" };

  // 읽은 뒤 관리자가 「삭제」로 처리했으면 그 기록을 「취소」로 덮지 않는다 — 상태 · 조직 · 본인을 쓰기에서 다시 건다(2026-11-25).
  const { data: withdrawn, error } = await service
    .from("board_reports")
    .update({ status: "withdrawn", resolved_at: new Date().toISOString(), resolved_by_user_id: session.user.id })
    .eq("id", reportId)
    .in("status", ["pending", "dismissed"])
    .eq("organization_id", session.organization.id)
    .eq("reporter_user_id", session.user.id)
    .select("id");
  if (error) return { error: "save_failed" };
  if (!withdrawn || withdrawn.length === 0) return { error: "invalid" };

  await logActivityAfterResponse({
    organizationId: session.organization.id,
    actorUserId: session.user.id,
    actorName: session.user.name,
    feature: "board",
    action: "board.report_withdraw",
    targetType: "board_report",
    targetId: reportId,
    changes: [{ field: "status", before: report.status, after: "withdrawn" }],
    metadata: { post_id: report.post_id },
  });
  revalidateBoard(report.post_id);
  revalidatePath("/account");
  revalidatePath("/admin/board-reports");
  return { ok: true };
}

/** 같은 조직의 다른 구성원을 차단한다(이미 차단했으면 그대로 성공). */
export async function blockBoardUser(userId: string): Promise<ActionResult> {
  const session = await requireSession();
  if (!session) return { error: "no_org" };
  if (!userId || userId === session.user.id) return { error: "invalid" };

  const service = getSupabaseServiceClient();
  const { data: member } = await service
    .from("memberships")
    .select("user_id")
    .eq("organization_id", session.organization.id)
    .eq("user_id", userId)
    .maybeSingle();
  if (!member) return { error: "not_found" };

  const { error } = await service.from("user_blocks").upsert(
    {
      organization_id: session.organization.id,
      blocker_user_id: session.user.id,
      blocked_user_id: userId,
    },
    { onConflict: "organization_id,blocker_user_id,blocked_user_id", ignoreDuplicates: true },
  );
  if (error) return { error: "save_failed" };

  revalidatePath("/mobile/board", "layout");
  revalidatePath("/account");
  return { ok: true };
}

export async function unblockBoardUser(userId: string): Promise<ActionResult> {
  const session = await requireSession();
  if (!session) return { error: "no_org" };

  const service = getSupabaseServiceClient();
  const { error } = await service
    .from("user_blocks")
    .delete()
    .eq("organization_id", session.organization.id)
    .eq("blocker_user_id", session.user.id)
    .eq("blocked_user_id", userId);
  if (error) return { error: "save_failed" };

  revalidatePath("/mobile/board", "layout");
  revalidatePath("/account");
  return { ok: true };
}

/**
 * 신고 처리 — owner · office_admin 만. `remove` 는 대상을 소프트 삭제(작성자 · 관리자 삭제와 같은 방식)하고,
 * `dismiss` 는 대상은 두고 신고만 닫는다. 같은 대상의 대기 신고는 한 번에 모두 닫힌다.
 */
export async function resolveBoardReport(
  input: Target & { action: "remove" | "dismiss" },
): Promise<ActionResult> {
  const session = await requireSession();
  if (!session) return { error: "no_org" };
  if (!canModerateBoard(session)) return { error: "forbidden" };
  if (input.action !== "remove" && input.action !== "dismiss") return { error: "invalid" };

  const service = getSupabaseServiceClient();
  const orgId = session.organization.id;
  const now = new Date().toISOString();

  // 이 처리로 댓글을 지웠으면 그 id — 신고 닫기가 실패했을 때 지운 사람을 비우는 데 쓴다.
  let removedCommentId: string | null = null;
  if (input.action === "remove") {
    const target = await loadTarget(input, orgId);
    if (target) {
      if (input.targetType === "post") {
        // 아직 안 지워진 글만 — 작성자가 먼저 지웠으면 그 시각을 덮어쓰지 않는다(2026-11-25).
        const { error } = await service
          .from("board_posts")
          .update({ deleted_at: now })
          .eq("id", input.postId)
          .eq("organization_id", orgId)
          .is("deleted_at", null);
        if (error) {
          await logBoardModeration(session, "board.report_remove", input, { result: "failed", errorCode: "save_failed" });
          return { error: "save_failed" };
        }
        await deleteBoardNewPostNotifications(service, { organizationId: orgId, postId: input.postId });
      } else {
        // 아직 안 지워진 댓글만 — 이미 쓴 사람이 지웠으면 그 기록(지운 사람 · 시각)을 덮어쓰지 않는다.
        const { data, error } = await service
          .from("board_comments")
          .update({ deleted_at: now, deleted_by_user_id: session.user.id })
          .eq("id", input.commentId ?? "")
          .eq("organization_id", orgId)
          .is("deleted_at", null)
          .select("id");
        if (error) {
          await logBoardModeration(session, "board.report_remove", input, { result: "failed", errorCode: "save_failed" });
          return { error: "save_failed" };
        }
        if (data && data.length > 0) removedCommentId = input.commentId ?? null;
      }
    }
  }

  let close = service
    .from("board_reports")
    .update({
      status: input.action === "remove" ? "removed" : "dismissed",
      resolved_by_user_id: session.user.id,
      resolved_at: now,
    })
    .eq("organization_id", orgId)
    .eq("status", "pending")
    .eq("target_type", input.targetType)
    .eq("post_id", input.postId);
  if (input.targetType === "comment") close = close.eq("comment_id", input.commentId ?? "");
  const { error } = await close;
  if (error) {
    // 댓글은 관리자 이름으로 지워졌는데 removed 신고가 없으면 그 관리자가 60초 안에 되살릴 수 있다 —
    // 지운 사람을 비워 아무도 되돌리지 못하게 한다(지움은 그대로, 되돌릴 수 없는 쪽).
    if (removedCommentId) {
      await service
        .from("board_comments")
        .update({ deleted_by_user_id: null })
        .eq("id", removedCommentId)
        .eq("organization_id", orgId);
    }
    await logBoardModeration(session, input.action === "remove" ? "board.report_remove" : "board.report_dismiss", input, {
      result: "failed",
      errorCode: "save_failed",
    });
    return { error: "save_failed" };
  }

  await logBoardModeration(session, input.action === "remove" ? "board.report_remove" : "board.report_dismiss", input);
  revalidateBoard(input.postId);
  return { ok: true };
}
