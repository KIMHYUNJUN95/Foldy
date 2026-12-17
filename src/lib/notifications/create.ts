import type { SupabaseClient } from "@supabase/supabase-js";
import { loadAnnouncementAudienceMembers } from "@/lib/announcement-audience-server";
import { announcementAudience, type AnnouncementTarget } from "@/lib/announcement-target";
import { eventKeyFromLegacy } from "@/lib/notifications/catalog";
import type { RecipientContextCache } from "@/lib/notifications/context-cache";
import { enqueueNotification } from "@/lib/notifications/enqueue";
import { isNotificationsTableUnavailable } from "@/lib/notifications/schema";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import type {
  AnnouncementNotificationPayload,
  AttendanceNotificationPayload,
  BoardNotificationPayload,
  BugReportNotificationPayload,
  OrderProcessedNotificationPayload,
  ProjectNotificationPayload,
  SuggestionNotificationPayload,
  TaskNotificationPayload,
} from "@/lib/notifications/types";
import type { Database, Json } from "@/types/database";

type TaskNotificationType =
  | "task_shared"
  | "task_updated"
  | "task_completed"
  | "task_due_soon"
  | "task_overdue";

/**
 * 작업 알림을 각 수신자에게 팬아웃한다(작업자 본인은 제외). `dedupeBase` 는
 * 이벤트마다 고유해야 서로 다른 이벤트가 합쳐지지 않는다(예: 업데이트 id 포함);
 * 수신자 id 는 자동으로 덧붙는다.
 */
export async function notifyTaskParticipants(
  supabase: SupabaseClient<Database>,
  params: {
    organizationId: string;
    taskId: string;
    recipientUserIds: string[];
    actorUserId: string;
    type: TaskNotificationType;
    dedupeBase: string;
    payload: TaskNotificationPayload;
  },
  options: { contextCache?: RecipientContextCache } = {},
): Promise<{ created: number; failed: boolean }> {
  return enqueueLegacyFanOut(
    supabase,
    {
      organizationId: params.organizationId,
      recipientUserIds: params.recipientUserIds,
      actorUserId: params.actorUserId,
      type: params.type,
      href: `/mobile/tasks/${params.taskId}`,
      sourceType: "task",
      sourceId: params.taskId,
      dedupeBase: params.dedupeBase,
      payload: params.payload,
    },
    options,
  );
}

/**
 * 프로젝트 알림(현재는 `project_shared` 뿐)을 초대된 각 멤버에게 팬아웃하며,
 * 작업자 본인은 제외한다. `dedupeBase` 는 이벤트마다 고유해야 하며 수신자 id 가 덧붙는다.
 */
export async function notifyProjectMembers(
  supabase: SupabaseClient<Database>,
  params: {
    organizationId: string;
    projectId: string;
    recipientUserIds: string[];
    actorUserId: string;
    dedupeBase: string;
    payload: ProjectNotificationPayload;
  },
): Promise<void> {
  await enqueueLegacyFanOut(supabase, {
    organizationId: params.organizationId,
    recipientUserIds: params.recipientUserIds,
    actorUserId: params.actorUserId,
    type: "project_shared",
    href: `/mobile/tasks/projects/${params.projectId}`,
    sourceType: "project",
    sourceId: params.projectId,
    dedupeBase: params.dedupeBase,
    payload: params.payload,
  });
}

/**
 * 직원 건의 알림을 각 수신자에게 팬아웃한다. 작업자 본인은 제외하고 중복을 제거한다.
 * 대상은 이미 호출자가 유효한 참여자(작성자 / 수신자 / 참조자)로 한정해 둬야 한다
 * — 이 함수는 가시 범위를 절대 넓히지 않는다. `dedupeBase` 는 이벤트마다 고유해야 한다(예:
 * 댓글 id 나 새 상태 포함). 수신자 id 는 자동으로 덧붙는다.
 */
export async function notifySuggestionParticipants(
  supabase: SupabaseClient<Database>,
  params: {
    organizationId: string;
    suggestionId: string;
    recipientUserIds: string[];
    actorUserId: string;
    dedupeBase: string;
    payload: SuggestionNotificationPayload;
  },
): Promise<void> {
  await enqueueLegacyFanOut(supabase, {
    organizationId: params.organizationId,
    recipientUserIds: params.recipientUserIds,
    actorUserId: params.actorUserId,
    type: "suggestion_activity",
    href: `/mobile/suggestions/${params.suggestionId}`,
    sourceType: "staff_suggestion",
    sourceId: params.suggestionId,
    dedupeBase: params.dedupeBase,
    payload: params.payload,
  });
}

/**
 * 게시판 댓글에서 발생한 @멘션을 팬아웃한다. 호출자는 `recipientUserIds` 의 모든 id
 * 가 같은 조직의 활성 멤버이며(작성자 본인이 아님) 이미 검증했어야 한다 — 이 헬퍼는
 * 가시 범위를 절대 넓히지 않는다. `mentionAll` 이 true 이면 각 수신자에게 `mention_all` 알림 하나만
 * 개별 `mentioned` 알림 대신 보내, 같은 댓글이
 * 한 사용자에게 알림 두 개를 일으키지 않는다. `commentId` 로 중복 제거 키를 댓글마다 고유하게 만든다.
 */
export async function notifyBoardCommentMentions(
  supabase: SupabaseClient<Database>,
  params: {
    organizationId: string;
    postId: string;
    commentId: string;
    recipientUserIds: string[];
    actorUserId: string;
    mentionAll: boolean;
    postTitle: string;
    actorName: string | null;
  },
): Promise<void> {
  const recipients = Array.from(new Set(params.recipientUserIds)).filter(
    (id) => id && id !== params.actorUserId,
  );
  if (recipients.length === 0) return;

  const event: BoardNotificationPayload["event"] = params.mentionAll ? "mention_all" : "mentioned";
  const dedupeBase = params.mentionAll
    ? `board_mention_all:${params.commentId}`
    : `board_mention:${params.commentId}`;

  await enqueueLegacyFanOut(supabase, {
    organizationId: params.organizationId,
    recipientUserIds: recipients,
    actorUserId: params.actorUserId,
    type: "board_activity",
    href: `/mobile/board/${params.postId}`,
    sourceType: "board_post",
    sourceId: params.postId,
    dedupeBase,
    payload: {
      postId: params.postId,
      postTitle: params.postTitle,
      actorUserId: params.actorUserId,
      actorName: params.actorName,
      event,
    },
  });
}

/**
 * 게시판 글 작성자에게 새 댓글을 알린다(수신자 한 명). 댓글 작성자가 글 작성자 본인이면
 * 아무것도 하지 않는다. `dedupeBase` 는 댓글마다 고유해야 하며(댓글 id 포함) 각 댓글이 알림을 보낸다.
 */
export async function notifyBoardPostAuthor(
  supabase: SupabaseClient<Database>,
  params: {
    organizationId: string;
    postId: string;
    authorUserId: string;
    actorUserId: string;
    dedupeBase: string;
    payload: BoardNotificationPayload;
  },
): Promise<void> {
  if (!params.authorUserId || params.authorUserId === params.actorUserId) return;
  await enqueueLegacyFanOut(supabase, {
    organizationId: params.organizationId,
    recipientUserIds: [params.authorUserId],
    actorUserId: params.actorUserId,
    type: "board_activity",
    href: `/mobile/board/${params.postId}`,
    sourceType: "board_post",
    sourceId: params.postId,
    dedupeBase: params.dedupeBase,
    payload: params.payload,
  });
}

/**
 * 권한 있는 근태 관리자 경고(정정 생성 / 이상 세션)를 전달된
 * 수신자(owner + attendance_payroll_admin id — 해석은 호출자가 한다. 이 함수는 가시 범위를 절대 넓히지
 * 않는다)에게 팬아웃하고 작업자 본인은 제외한다. `dedupeBase` 는 이벤트마다 고유해야 하며 수신자 id 가 덧붙는다.
 * 새로 들어간 줄 수와 실패 여부를 돌려준다(크론 셈에 쓴다).
 */
export async function notifyAttendanceAdmins(
  supabase: SupabaseClient<Database>,
  params: {
    organizationId: string;
    recipientUserIds: string[];
    actorUserId: string | null;
    dedupeBase: string;
    href: string;
    sourceId: string;
    payload: AttendanceNotificationPayload;
  },
): Promise<{ created: number; failed: boolean; delivered: boolean }> {
  return enqueueLegacyFanOut(supabase, {
    organizationId: params.organizationId,
    recipientUserIds: params.recipientUserIds,
    actorUserId: params.actorUserId,
    type: "attendance_activity",
    href: params.href,
    sourceType: "attendance",
    sourceId: params.sourceId,
    dedupeBase: params.dedupeBase,
    payload: params.payload,
  });
}

/**
 * 근무자용 퇴근 미등록 알림(회사 기준 시각, 기본 18:30). 도쿄 날짜당 사용자 1회로 중복을 제거하므로
 * 예약 작업이 스팸을 보낼 수 없다. 대화형 안내가 있는 근태 홈으로 딥링크한다.
 * N2(2026-12-11)부터 공용 엔진(카탈로그 `attendance.missing_clock_out`, 1순위)으로 — 구독한 기기에는 웹 푸시도 간다.
 * 중복 키는 엔진 규칙(`${base}:${userId}`)이라 예전 키(`…:${userId}:${날짜}`)와 다르다 — 배포한 날 이미 받은 사람은 한 번 더 받을 수 있다.
 */
export async function createAttendanceOpenSessionReminder(
  service: SupabaseClient<Database>,
  params: { organizationId: string; userId: string; tokyoDate: string; sessionId: string },
): Promise<{ created: boolean; failed: boolean }> {
  try {
    const result = await enqueueNotification(service, {
      organizationId: params.organizationId,
      eventKey: "attendance.missing_clock_out",
      subjectUserIds: [params.userId],
      href: "/mobile/attendance",
      sourceType: "attendance",
      sourceId: params.sessionId,
      dedupeKey: `attendance_open_reminder:${params.tokyoDate}`,
      payload: { event: "open_session_reminder", subjectUserId: params.userId, sessionId: params.sessionId },
    });
    if (result.status === "failed") return { created: false, failed: true };
    if (result.status === "skipped") return { created: false, failed: false };
    return { created: result.created > 0, failed: result.failed > 0 };
  } catch (error) {
    console.error("[notifications] open session reminder failed", error instanceof Error ? error.message : "unknown");
    return { created: false, failed: true };
  }
}

/**
 * 지난 날짜에 열린 채 남은 근무 — 당사자 본인 알림(카탈로그 `attendance.abnormal_session` = attendance.manage + 당사자).
 * 관리자 알림(`notifyAttendanceAdmins`)과 따로 본인용 글(이름 없음 — 잠금 화면에 남의 이름이 나오지 않는다). 근무 · 단계(`staleSessionStage`)마다 한 번.
 */
export async function createAttendanceStaleSessionSelfNotice(
  service: SupabaseClient<Database>,
  params: { organizationId: string; userId: string; sessionId: string; dedupeKey: string },
): Promise<{ created: boolean; failed: boolean; delivered: boolean }> {
  try {
    const result = await enqueueNotification(service, {
      organizationId: params.organizationId,
      eventKey: "attendance.abnormal_session",
      recipientUserIds: [params.userId],
      href: "/mobile/attendance",
      sourceType: "attendance",
      sourceId: params.sessionId,
      dedupeKey: params.dedupeKey,
      payload: { event: "abnormal_session", audience: "self", subjectUserId: params.userId, sessionId: params.sessionId },
    });
    if (result.status === "failed") return { created: false, failed: true, delivered: false };
    if (result.status === "skipped") return { created: false, failed: false, delivered: false };
    return { created: result.created > 0, failed: result.failed > 0, delivered: isDelivered(result) };
  } catch (error) {
    console.error("[notifications] stale session self notice failed", error instanceof Error ? error.message : "unknown");
    return { created: false, failed: true, delivered: false };
  }
}

/**
 * 중요 공지 게시 알림을 대상 활성 조직 멤버에게 팬아웃하며, 작업자 본인은 제외한다. 대상 판정은 0-J J4 의
 * 단계 · 고용 형태 · 팀(`announcementAudience` — 공지 읽기 RLS `is_announcement_target` 과 같은 규칙). 중복 제거는
 * 공지 + 수신자 단위이므로 같은 공지를 다시 게시해도 중복 알림이 쌓이지 않는다.
 */
export async function createImportantAnnouncementNotifications(
  supabase: SupabaseClient<Database>,
  params: {
    organizationId: string;
    announcementId: string;
    announcementTitle: string;
    actorUserId: string;
    target: AnnouncementTarget;
  },
): Promise<void> {
  let members;
  try {
    members = await loadAnnouncementAudienceMembers(supabase, params.organizationId);
  } catch (error) {
    console.error("[notifications] important announcement recipients failed", {
      announcementId: params.announcementId,
      error: error instanceof Error ? error.message : "unknown",
    });
    return;
  }

  const payload: AnnouncementNotificationPayload = {
    announcementId: params.announcementId,
    announcementTitle: params.announcementTitle,
    actorUserId: params.actorUserId,
    event: "important_published",
  };

  const recipientUserIds = announcementAudience(params.target, members, params.actorUserId).map((member) => member.userId);

  await enqueueLegacyFanOut(supabase, {
    organizationId: params.organizationId,
    recipientUserIds,
    actorUserId: params.actorUserId,
    type: "announcement_activity",
    href: `/mobile/announcements/${params.announcementId}`,
    sourceType: "announcement",
    sourceId: params.announcementId,
    dedupeBase: `announcement_important:${params.announcementId}`,
    payload,
  });
}

/**
 * 공지를 지우거나 보관하면 그 공지의 알림을 모두의 알림함에서 지운다(2026-11-12) — 눌러도 「없는 공지」가
 * 뜨는 알림이 남지 않게. service 클라이언트로 부른다(받는 사람마다 행이 있어 본인 RLS 로는 못 지운다).
 * 실패해도 공지 처리는 되돌리지 않는다(로그만). 다시 게시하면 중복 키가 비어 있어 알림이 다시 간다.
 */
export async function deleteAnnouncementNotifications(
  supabase: SupabaseClient<Database>,
  params: { organizationId: string; announcementId: string },
): Promise<void> {
  const { error } = await supabase
    .from("notifications")
    .delete()
    .eq("organization_id", params.organizationId)
    .eq("source_type", "announcement")
    .eq("source_id", params.announcementId);
  if (error && !isNotificationsTableUnavailable(error.message)) {
    console.error("[notifications] announcement notification cleanup failed", {
      announcementId: params.announcementId,
      error: error.message,
    });
  }
}

/**
 * 버그 신고가 올라오면 그 회사에서 `bug.review` 가 있는 사람에게 알린다(올린 사람 본인 · 플랫폼 운영자 · 정지 멤버 제외).
 * N1(2026-12-10)부터 공용 엔진(`enqueueNotification`, 카탈로그 `bug_report.created`)으로 — 받는 사람 판정은 한 곳.
 * 중복 제거는 신고 + 받는 사람 단위(`bug_report_created:<신고>:<사람>`, 예전과 같은 키)라 같은 id 를 다시 제출해도 그대로다.
 */
export async function notifyBugReportCreated(params: {
  reportId: string;
  reportTitle: string;
  organizationId: string;
  actorUserId: string;
  actorName?: string | null;
}): Promise<void> {
  const payload: BugReportNotificationPayload = {
    reportId: params.reportId,
    reportTitle: params.reportTitle,
    event: "created",
    actorUserId: params.actorUserId,
    actorName: params.actorName ?? null,
  };
  try {
    const result = await enqueueNotification(getSupabaseServiceClient(), {
      organizationId: params.organizationId,
      eventKey: "bug_report.created",
      actorUserId: params.actorUserId,
      href: `/mobile/bugs/${params.reportId}`,
      sourceType: "bug_report",
      sourceId: params.reportId,
      dedupeKey: `bug_report_created:${params.reportId}`,
      payload,
    });
    // 결과를 버리지 않는다 — 쓰기 · 푸시 대기열 실패는 키와 수만 남긴다(내용 · 사람 id 없음).
    if (result.status === "failed" || (result.status === "queued" && (result.failed > 0 || result.pushFailed > 0))) {
      console.error("[notifications] bug report notify incomplete", {
        key: "bug_report.created",
        status: result.status,
        failed: result.failed,
        pushFailed: result.status === "queued" ? result.pushFailed : 0,
      });
    }
  } catch (error) {
    // 알림 실패가 신고 저장을 되돌리지 않는다(예전과 같음) — 기록만.
    console.error("[notifications] bug report notify failed", {
      reportId: params.reportId,
      error: error instanceof Error ? error.message : "unknown",
    });
  }
}

/**
 * 검토자가 신고 상태를 바꾸면 원래 신고자에게 알린다. 다음 경우 자기 알림은 억제:
 * 검토자가 신고자 본인일 때(드문 경계 사례지만 처리함). 중복 제거 키에 새 상태를 넣어 각
 * 전환마다 새 알림이 나간다(submitted → reviewing → fixed → closed).
 */
export async function notifyBugReportStatusChanged(params: {
  reportId: string;
  reportTitle: string;
  reporterUserId: string;
  status: BugReportNotificationPayload["status"];
  actorUserId: string;
  actorName?: string | null;
  /** 신고를 세션 조직에서 먼저 확인한 호출자가 넘기는 조직(0-F — id 로만 다시 찾지 않는다). */
  organizationId: string;
}): Promise<void> {
  if (!params.reporterUserId || params.reporterUserId === params.actorUserId) return;

  const service = getSupabaseServiceClient();
  const organizationId = params.organizationId;

  const payload: BugReportNotificationPayload = {
    reportId: params.reportId,
    reportTitle: params.reportTitle,
    event: "status_changed",
    status: params.status,
    actorUserId: params.actorUserId,
    actorName: params.actorName ?? null,
  };

  await createNotification(service, {
    organizationId,
    recipientUserId: params.reporterUserId,
    type: "bug_report_activity",
    href: `/mobile/bugs/${params.reportId}`,
    sourceType: "bug_report",
    sourceId: params.reportId,
    dedupeKey: `bug_report_status:${params.reportId}:${params.status ?? "unknown"}`,
    payload,
  });
}

type CreateNotificationInput = {
  organizationId: string;
  recipientUserId: string;
  type: Database["public"]["Enums"]["notification_type"];
  href: string;
  sourceType: string;
  sourceId: string;
  dedupeKey: string;
  payload: Database["public"]["Tables"]["notifications"]["Insert"]["payload"];
};

type LegacyPayload = { [key: string]: Json | undefined };

function asPayloadObject(payload: CreateNotificationInput["payload"]): LegacyPayload {
  return payload && typeof payload === "object" && !Array.isArray(payload) ? (payload as LegacyPayload) : {};
}

/** 받는 사람이 있고 모두의 알림 줄이 있다(새로 들어갔거나 이미 있음 · 실패 0) — 이때만 「보냄 표시」(`sent-marks.ts`)를 남긴다. */
function isDelivered(result: Extract<Awaited<ReturnType<typeof enqueueNotification>>, { status: "queued" }>): boolean {
  return result.failed === 0 && result.plan.recipients.length > 0;
}

/**
 * 예전 종류 알림 → 공용 엔진(N3, 2026-12-13). 받는 사람은 부르는 쪽이 이미 정한 목록 그대로(엔진은 줄이기만 — 활성 멤버 ·
 * 회사 끔 · 개인 끔 · 「요약으로」 · 2순위 개인 푸시 켬). 사건 키는 `eventKeyFromLegacy`(24a §6), 저장 줄 모양(type · href ·
 * source · payload) · dedupe 키는 예전과 같다. 저장 종류(`type`)는 부른 쪽 종류 그대로(`storageType`) — 카탈로그 키가 같은
 * 여러 종류(task_updated · task_completed)가 섞이지 않게. 엔진 쓰기 실패 · 시간대 없음 같은 예외는 던지지 않고 failed 로 돌려준다
 * (알림 실패가 원본 저장을 되돌리지 않게 — 예전과 같음). 실패는 종류 · 이유 · 수만 기록한다(사람 id · 키 · 내용 없음).
 */
async function enqueueLegacy(
  service: SupabaseClient<Database>,
  input: {
    organizationId: string;
    recipientUserIds: readonly string[];
    actorUserId?: string | null;
    type: CreateNotificationInput["type"];
    href: string;
    sourceType: string;
    sourceId: string;
    dedupeKey: string;
    dedupeKeyExact: boolean;
    payload: CreateNotificationInput["payload"];
  },
  options: { contextCache?: RecipientContextCache } = {},
): Promise<{ created: number; failed: boolean; delivered: boolean }> {
  const payload = asPayloadObject(input.payload);
  const eventKey =
    typeof payload.eventKey === "string" ? payload.eventKey : eventKeyFromLegacy(input.type, payload);
  if (!eventKey) return { created: 0, failed: true, delivered: false };
  try {
    const result = await enqueueNotification(
      service,
      {
        organizationId: input.organizationId,
        eventKey,
        actorUserId: input.actorUserId ?? null,
        recipientUserIds: input.recipientUserIds,
        href: input.href,
        sourceType: input.sourceType,
        sourceId: input.sourceId,
        dedupeKey: input.dedupeKey,
        dedupeKeyExact: input.dedupeKeyExact,
        storageType: input.type,
        payload,
      },
      { contextCache: options.contextCache },
    );
    if (result.status === "skipped") {
      const failed = result.reason === "unknown_event" || result.reason === "no_storage";
      if (failed) console.error("[notifications] legacy enqueue skipped", { type: input.type, reason: result.reason });
      return { created: 0, failed, delivered: false };
    }
    if (result.status === "failed") {
      console.error("[notifications] legacy enqueue failed", { type: input.type, reason: result.reason, failed: result.failed });
      return { created: 0, failed: true, delivered: false };
    }
    if (result.failed > 0 || result.pushFailed > 0) {
      console.error("[notifications] legacy enqueue incomplete", {
        type: input.type,
        failed: result.failed,
        pushFailed: result.pushFailed,
      });
    }
    return { created: result.created, failed: result.failed > 0, delivered: isDelivered(result) };
  } catch (error) {
    // 로그에는 종류 · 오류 이름만 — dedupe 키(사용자 id 포함) · 내용은 남기지 않는다.
    console.error("[notifications] legacy enqueue failed", {
      type: input.type,
      error: error instanceof Error ? error.message.slice(0, 120) : "unknown",
    });
    return { created: 0, failed: true, delivered: false };
  }
}

/**
 * 여러 사람에게 같은 사건 — 받는 사람마다 `${dedupeBase}:${userId}`(예전 키와 같음). 작업자 본인은 뺀다.
 * 결과를 돌려준다 — `failed` = 엔진 실패 · 알림 줄 쓰기 실패(이미 보냄 · 끔은 실패 아님). 크론은 이걸로 끝남 표시를 정한다.
 */
async function enqueueLegacyFanOut(
  service: SupabaseClient<Database>,
  input: {
    organizationId: string;
    recipientUserIds: readonly string[];
    actorUserId: string | null;
    type: CreateNotificationInput["type"];
    href: string;
    sourceType: string;
    sourceId: string;
    dedupeBase: string;
    payload: CreateNotificationInput["payload"];
  },
  options: { contextCache?: RecipientContextCache } = {},
): Promise<{ created: number; failed: boolean; delivered: boolean }> {
  const recipients = Array.from(new Set(input.recipientUserIds)).filter((id) => id && id !== input.actorUserId);
  if (recipients.length === 0) return { created: 0, failed: false, delivered: false };
  return enqueueLegacy(
    service,
    {
      organizationId: input.organizationId,
      recipientUserIds: recipients,
      actorUserId: input.actorUserId || null,
      type: input.type,
      href: input.href,
      sourceType: input.sourceType,
      sourceId: input.sourceId,
      dedupeKey: input.dedupeBase,
      dedupeKeyExact: false,
      payload: input.payload,
    },
    options,
  );
}

/**
 * 받는 사람 한 명 알림 — N3(2026-12-13)부터 공용 엔진으로(회사 끔 · 개인 끔 · 요약 · 푸시 켬을 따른다). `dedupeKey` 는 받은 그대로
 * 저장한다(예전 키 그대로). `id` 는 엔진이 돌려주지 않아 늘 null(쓰는 곳 없음). 「이미 보냄」 · 「끔」은 created false · failed false.
 */
export async function createNotification(
  supabase: SupabaseClient<Database>,
  input: CreateNotificationInput,
  options: { contextCache?: RecipientContextCache } = {},
): Promise<{ created: boolean; id: string | null; failed: boolean }> {
  const result = await enqueueLegacy(
    supabase,
    {
      organizationId: input.organizationId,
      recipientUserIds: [input.recipientUserId],
      type: input.type,
      href: input.href,
      sourceType: input.sourceType,
      sourceId: input.sourceId,
      dedupeKey: input.dedupeKey,
      dedupeKeyExact: true,
      payload: input.payload,
    },
    options,
  );
  return { created: result.created > 0, id: null, failed: result.failed };
}

export async function createOrderProcessedNotification(params: {
  supabase: SupabaseClient<Database>;
  organizationId: string;
  recipientUserId: string;
  processedByUserId: string;
  order: {
    id: string;
    title: string;
    building_name: string;
    room_label: string;
    delivery_date: string | null;
    delivery_start_date: string | null;
    delivery_end_date: string | null;
  };
}) {
  if (params.recipientUserId === params.processedByUserId) {
    return { created: false, id: null };
  }

  const payload: OrderProcessedNotificationPayload = {
    orderId: params.order.id,
    orderTitle: params.order.title,
    buildingName: params.order.building_name,
    roomLabel: params.order.room_label,
    status: "ordered",
    deliveryDate: params.order.delivery_date,
    deliveryStartDate: params.order.delivery_start_date,
    deliveryEndDate: params.order.delivery_end_date,
    processedByUserId: params.processedByUserId,
  };

  return createNotification(params.supabase, {
    organizationId: params.organizationId,
    recipientUserId: params.recipientUserId,
    type: "order_processed",
    href: `/mobile/requests/orders/${params.order.id}`,
    sourceType: "order_request",
    sourceId: params.order.id,
    dedupeKey: `order_processed:${params.order.id}`,
    payload,
  });
}

// 이미 주문된 요청의 배송일이 수정되면 요청자에게 알린다. 기존
// `order_processed` 알림 타입을 재사용하되(enum 마이그레이션 없음) `kind: "delivery_updated"` 를 표시해
// 화면이 "배송일 변경" 메시지를 그리게 한다. dedupeKey 에 새 배송 값을 넣어
// 변경마다 새 알림이 나간다.
export async function createOrderDeliveryUpdatedNotification(params: {
  supabase: SupabaseClient<Database>;
  organizationId: string;
  recipientUserId: string;
  editedByUserId: string;
  order: {
    id: string;
    title: string;
    building_name: string;
    room_label: string;
    delivery_date: string | null;
    delivery_start_date: string | null;
    delivery_end_date: string | null;
  };
}) {
  if (params.recipientUserId === params.editedByUserId) {
    return { created: false, id: null };
  }

  const payload: OrderProcessedNotificationPayload = {
    orderId: params.order.id,
    orderTitle: params.order.title,
    buildingName: params.order.building_name,
    roomLabel: params.order.room_label,
    status: "ordered",
    deliveryDate: params.order.delivery_date,
    deliveryStartDate: params.order.delivery_start_date,
    deliveryEndDate: params.order.delivery_end_date,
    processedByUserId: params.editedByUserId,
    kind: "delivery_updated",
  };

  const deliveryKey =
    params.order.delivery_start_date && params.order.delivery_end_date
      ? `${params.order.delivery_start_date}_${params.order.delivery_end_date}`
      : params.order.delivery_date ?? "none";

  return createNotification(params.supabase, {
    organizationId: params.organizationId,
    recipientUserId: params.recipientUserId,
    type: "order_processed",
    href: `/mobile/requests/orders/${params.order.id}`,
    sourceType: "order_request",
    sourceId: params.order.id,
    dedupeKey: `order_delivery_updated:${params.order.id}:${deliveryKey}`,
    payload,
  });
}
