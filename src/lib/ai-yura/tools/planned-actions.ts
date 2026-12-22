import type { YuraPlannedAction } from "./types";

/**
 * 아직 유라 도구가 아니지만 **도구로 만들 예정**인 서버 액션(문서 51c §4 · §7-2). 열쇠 = `파일 경로#함수 이름`.
 *
 * - 도구를 만들면 그 줄을 여기서 지우고, 묶음의 도구 `action` 에 같은 열쇠를 적는다(한 함수는 한 곳에만 — 등록 테스트가 본다).
 * - `bundle` 은 들어갈 묶음의 임시 이름, `stage` 는 만드는 단계(읽기 = Y5-1 ~ Y5-9 · 낮음 · 중간 쓰기 = Y6 · 높음 쓰기 = Y7).
 * - `outside` 가 손님 · Beds24 · 돈이면 `risk` 는 반드시 `high` 다.
 * - 새 서버 액션을 더했으면: 유라가 할 일이면 여기에, 아니면 `excluded-actions.ts` 에 이유와 함께 적는다.
 */
export const YURA_PLANNED_ACTIONS: Readonly<Record<string, YuraPlannedAction>> = {
  // src/actions/activity-log.ts
  "src/actions/activity-log.ts#listActivityLogsAction": { bundle: "activity_log", risk: "read", stage: "Y5-9" },
  "src/actions/activity-log.ts#loadActivityDetailExtrasAction": { bundle: "activity_log", risk: "read", stage: "Y5-9" },

  // src/actions/ai-handoffs.ts
  "src/actions/ai-handoffs.ts#claimHandoff": { bundle: "handoffs", risk: "low", stage: "Y6" },
  "src/actions/ai-handoffs.ts#closeHandoff": { bundle: "handoffs", risk: "low", stage: "Y6" },
  "src/actions/ai-handoffs.ts#getHandoff": { bundle: "handoffs", risk: "read", stage: "Y5-4" },
  "src/actions/ai-handoffs.ts#listHandoffs": { bundle: "handoffs", risk: "read", stage: "Y5-4" },
  "src/actions/ai-handoffs.ts#sendAndCloseHandoff": { bundle: "handoffs", outside: "guest", risk: "high", stage: "Y7" },
  "src/actions/ai-handoffs.ts#takeOverHandoff": { bundle: "handoffs", risk: "medium", stage: "Y6" },
  "src/actions/ai-handoffs.ts#undoCloseHandoff": { bundle: "handoffs", risk: "low", stage: "Y6" },

  // src/actions/ai-setup.ts
  "src/actions/ai-setup.ts#cancelPastConversationImport": { bundle: "ai_settings", risk: "low", stage: "Y6" },
  "src/actions/ai-setup.ts#estimatePastConversations": { bundle: "ai_settings", risk: "read", stage: "Y5-9" },
  "src/actions/ai-setup.ts#getAiSettingsPage": { bundle: "ai_settings", risk: "read", stage: "Y5-9" },
  "src/actions/ai-setup.ts#getAiSetupState": { bundle: "ai_settings", risk: "read", stage: "Y5-9" },
  "src/actions/ai-setup.ts#getAiTestQuestions": { bundle: "ai_settings", risk: "read", stage: "Y5-9" },
  "src/actions/ai-setup.ts#getPastConversationImport": { bundle: "ai_settings", risk: "read", stage: "Y5-9" },
  "src/actions/ai-setup.ts#setAiPaused": { bundle: "ai_settings", risk: "medium", stage: "Y6" },
  "src/actions/ai-setup.ts#startPastConversationImport": { bundle: "ai_settings", risk: "high", stage: "Y7" },

  // src/actions/beds24-credit.ts
  "src/actions/beds24-credit.ts#loadBeds24CreditCalls": { bundle: "integrations", risk: "read", stage: "Y5-9" },
  "src/actions/beds24-credit.ts#loadBeds24CreditDetail": { bundle: "integrations", risk: "read", stage: "Y5-9" },
  "src/actions/beds24-credit.ts#loadBeds24CreditSummary": { bundle: "integrations", risk: "read", stage: "Y5-9" },

  // src/actions/beds24-integration.ts
  "src/actions/beds24-integration.ts#getBeds24IntegrationStatus": { bundle: "integrations", risk: "read", stage: "Y5-9" },
  "src/actions/beds24-integration.ts#setBeds24GuestMessagesFallback": { bundle: "integrations", risk: "medium", stage: "Y6" },

  // src/actions/board-moderation.ts
  "src/actions/board-moderation.ts#blockBoardUser": { bundle: "board", risk: "low", stage: "Y6" },
  "src/actions/board-moderation.ts#reportBoardContent": { bundle: "board", risk: "low", stage: "Y6" },
  "src/actions/board-moderation.ts#resolveBoardReport": { bundle: "board", risk: "medium", stage: "Y6" },
  "src/actions/board-moderation.ts#unblockBoardUser": { bundle: "board", risk: "low", stage: "Y6" },
  "src/actions/board-moderation.ts#withdrawBoardReport": { bundle: "board", risk: "low", stage: "Y6" },

  // src/actions/checkin/calls.ts
  "src/actions/checkin/calls.ts#getRingingStaffCalls": { bundle: "checkin", risk: "read", stage: "Y5-9" },

  // src/actions/checkin/devices.ts
  "src/actions/checkin/devices.ts#invalidateCheckinEnrollmentCode": { bundle: "checkin", risk: "low", stage: "Y6" },
  "src/actions/checkin/devices.ts#listCheckinDevices": { bundle: "checkin", risk: "read", stage: "Y5-9" },
  "src/actions/checkin/devices.ts#renameCheckinDevice": { bundle: "checkin", risk: "low", stage: "Y6" },

  // src/actions/checkin/settings.ts
  "src/actions/checkin/settings.ts#getCheckinPropertySettings": { bundle: "checkin", risk: "read", stage: "Y5-9" },
  "src/actions/checkin/settings.ts#getCheckinStaffCallSetting": { bundle: "checkin", risk: "read", stage: "Y5-9" },
  "src/actions/checkin/settings.ts#saveCheckinPropertySettings": { bundle: "checkin", risk: "medium", stage: "Y6" },
  "src/actions/checkin/settings.ts#setCheckinStaffCallEnabled": { bundle: "checkin", risk: "medium", stage: "Y6" },

  // src/actions/checkin/stays.ts
  "src/actions/checkin/stays.ts#getCheckinArrivals": { bundle: "checkin", risk: "read", stage: "Y5-9" },
  "src/actions/checkin/stays.ts#getCheckinStayDetail": { bundle: "checkin", risk: "read", stage: "Y5-9" },
  "src/actions/checkin/stays.ts#markCheckinStayCheckedOut": { bundle: "checkin", risk: "medium", stage: "Y6" },

  // src/actions/cleaning-assign-room.ts
  "src/actions/cleaning-assign-room.ts#assignToRoom": { bundle: "cleaning_assign", risk: "medium", stage: "Y6" },
  "src/actions/cleaning-assign-room.ts#unassignFromRoom": { bundle: "cleaning_assign", risk: "medium", stage: "Y6" },

  // src/actions/cleaning-assign-shift.ts
  "src/actions/cleaning-assign-shift.ts#cancelPersonDay": { bundle: "cleaning_assign", outside: "staff_notify", risk: "high", stage: "Y7" },
  "src/actions/cleaning-assign-shift.ts#resolveCancelRequest": { bundle: "cleaning_assign", risk: "medium", stage: "Y6" },
  "src/actions/cleaning-assign-shift.ts#toggleApplicationForUser": { bundle: "cleaning_assign", risk: "low", stage: "Y6" },

  // src/actions/complaints.ts
  "src/actions/complaints.ts#convertReviewToComplaintAction": { bundle: "complaints", risk: "low", stage: "Y6" },
  "src/actions/complaints.ts#createComplaintAction": { bundle: "complaints", risk: "low", stage: "Y6" },
  "src/actions/complaints.ts#createComplaintCommentAction": { bundle: "complaints", risk: "low", stage: "Y6" },
  "src/actions/complaints.ts#reopenComplaintAction": { bundle: "complaints", risk: "low", stage: "Y6" },
  "src/actions/complaints.ts#resolveComplaintAction": { bundle: "complaints", risk: "low", stage: "Y6" },
  "src/actions/complaints.ts#updateComplaintAction": { bundle: "complaints", risk: "low", stage: "Y6" },
  "src/actions/complaints.ts#updateComplaintCommentAction": { bundle: "complaints", risk: "low", stage: "Y6" },

  // src/actions/guest-conversation-ai.ts
  "src/actions/guest-conversation-ai.ts#getConversationAiView": { bundle: "guest_messages", risk: "read", stage: "Y5-4" },
  "src/actions/guest-conversation-ai.ts#getConversationProvenance": { bundle: "guest_messages", risk: "read", stage: "Y5-4" },
  "src/actions/guest-conversation-ai.ts#getEvidenceText": { bundle: "guest_messages", risk: "read", stage: "Y5-4" },
  "src/actions/guest-conversation-ai.ts#pauseConversationAi": { bundle: "guest_messages", risk: "medium", stage: "Y6" },
  "src/actions/guest-conversation-ai.ts#resumeConversationAi": { bundle: "guest_messages", outside: "guest", risk: "high", stage: "Y7" },

  // src/actions/guest-message-candidates.ts
  "src/actions/guest-message-candidates.ts#addReplyCandidate": { bundle: "guest_messages", risk: "low", stage: "Y6" },
  "src/actions/guest-message-candidates.ts#applyGuestInfoReplyCandidate": { bundle: "guest_messages", risk: "medium", stage: "Y6" },
  "src/actions/guest-message-candidates.ts#dismissReplyCandidate": { bundle: "guest_messages", risk: "low", stage: "Y6" },
  "src/actions/guest-message-candidates.ts#getReplyCandidates": { bundle: "guest_messages", risk: "read", stage: "Y5-4" },
  "src/actions/guest-message-candidates.ts#restoreReplyCandidate": { bundle: "guest_messages", risk: "low", stage: "Y6" },
  "src/actions/guest-message-candidates.ts#runReplyCandidates": { bundle: "guest_messages", risk: "low", stage: "Y6" },
  "src/actions/guest-message-candidates.ts#undoAddReplyCandidate": { bundle: "guest_messages", risk: "low", stage: "Y6" },
  "src/actions/guest-message-candidates.ts#undoGuestInfoReplyCandidate": { bundle: "guest_messages", risk: "low", stage: "Y6" },

  // src/actions/guest-message-tasks.ts
  "src/actions/guest-message-tasks.ts#createTaskFromGuestMessage": { bundle: "guest_messages", risk: "medium", stage: "Y6" },
  "src/actions/guest-message-tasks.ts#getGuestMessageLinkForTarget": { bundle: "guest_messages", risk: "read", stage: "Y5-4" },
  "src/actions/guest-message-tasks.ts#getTaskFormContext": { bundle: "guest_messages", risk: "read", stage: "Y5-4" },

  // src/actions/guest-messages-assist.ts
  "src/actions/guest-messages-assist.ts#draftGuestReply": { bundle: "guest_messages", risk: "low", stage: "Y6" },
  "src/actions/guest-messages-assist.ts#getReplyAssist": { bundle: "guest_messages", risk: "read", stage: "Y5-4" },
  "src/actions/guest-messages-assist.ts#markAssistDiscarded": { bundle: "guest_messages", risk: "low", stage: "Y6" },
  "src/actions/guest-messages-assist.ts#markAssistWrong": { bundle: "guest_messages", risk: "low", stage: "Y6" },

  // src/actions/guest-messages-backfill.ts
  "src/actions/guest-messages-backfill.ts#getGuestMessageBackfillStatus": { bundle: "guest_messages", risk: "read", stage: "Y5-4" },
  "src/actions/guest-messages-backfill.ts#startGuestMessageBackfill": { bundle: "guest_messages", risk: "medium", stage: "Y6" },

  // src/actions/guest-messages-compose.ts
  "src/actions/guest-messages-compose.ts#getComposerInserts": { bundle: "guest_messages", risk: "read", stage: "Y5-4" },

  // src/actions/guest-messages-settings.ts
  "src/actions/guest-messages-settings.ts#checkGuestMessagesNow": { bundle: "guest_messages", risk: "medium", stage: "Y6" },

  // src/actions/guest-messages.ts
  "src/actions/guest-messages.ts#addGuestInternalNote": { bundle: "guest_messages", risk: "low", stage: "Y6" },
  "src/actions/guest-messages.ts#getGuestConversation": { bundle: "guest_messages", risk: "read", stage: "Y5-4" },
  "src/actions/guest-messages.ts#listGuestConversations": { bundle: "guest_messages", risk: "read", stage: "Y5-4" },
  "src/actions/guest-messages.ts#listMoreGuestConversations": { bundle: "guest_messages", risk: "read", stage: "Y5-4" },
  "src/actions/guest-messages.ts#retryGuestOutbox": { bundle: "guest_messages", outside: "guest", risk: "high", stage: "Y7" },
  "src/actions/guest-messages.ts#searchGuestConversations": { bundle: "guest_messages", risk: "read", stage: "Y5-4" },
  "src/actions/guest-messages.ts#sendGuestReply": { bundle: "guest_messages", outside: "guest", risk: "high", stage: "Y7" },
  "src/actions/guest-messages.ts#setGuestConversationDone": { bundle: "guest_messages", risk: "low", stage: "Y6" },
  "src/actions/guest-messages.ts#snoozeGuestConversation": { bundle: "guest_messages", risk: "low", stage: "Y6" },
  "src/actions/guest-messages.ts#unsnoozeGuestConversation": { bundle: "guest_messages", risk: "low", stage: "Y6" },

  // src/actions/knowledge-base.ts
  "src/actions/knowledge-base.ts#approveKnowledgeCandidates": { bundle: "knowledge", risk: "medium", stage: "Y6" },
  "src/actions/knowledge-base.ts#approveKnowledgeItem": { bundle: "knowledge", outside: "guest", risk: "high", stage: "Y7" },
  "src/actions/knowledge-base.ts#createCandidateFromHandoff": { bundle: "knowledge", risk: "low", stage: "Y6" },
  "src/actions/knowledge-base.ts#createKnowledgeItem": { bundle: "knowledge", risk: "medium", stage: "Y6" },
  "src/actions/knowledge-base.ts#createKnowledgeTopic": { bundle: "knowledge", risk: "low", stage: "Y6" },
  "src/actions/knowledge-base.ts#dismissKnowledgeCandidates": { bundle: "knowledge", risk: "low", stage: "Y6" },
  "src/actions/knowledge-base.ts#endKnowledgeItem": { bundle: "knowledge", risk: "low", stage: "Y6" },
  "src/actions/knowledge-base.ts#getHandoffKbSuggestion": { bundle: "knowledge", risk: "read", stage: "Y5-4" },
  "src/actions/knowledge-base.ts#getKnowledgeItem": { bundle: "knowledge", risk: "read", stage: "Y5-4" },
  "src/actions/knowledge-base.ts#listExcludedReplies": { bundle: "knowledge", risk: "read", stage: "Y5-4" },
  "src/actions/knowledge-base.ts#listKnowledgeBase": { bundle: "knowledge", risk: "read", stage: "Y5-4" },
  "src/actions/knowledge-base.ts#listKnowledgeCandidates": { bundle: "knowledge", risk: "read", stage: "Y5-4" },
  "src/actions/knowledge-base.ts#restoreExcludedReply": { bundle: "knowledge", risk: "low", stage: "Y6" },
  "src/actions/knowledge-base.ts#undoApproveKnowledgeCandidates": { bundle: "knowledge", risk: "low", stage: "Y6" },
  "src/actions/knowledge-base.ts#undoDismissKnowledgeCandidates": { bundle: "knowledge", risk: "low", stage: "Y6" },
  "src/actions/knowledge-base.ts#updateKnowledgeItem": { bundle: "knowledge", risk: "medium", stage: "Y6" },

  // src/actions/knowledge-import.ts
  "src/actions/knowledge-import.ts#dismissImportedDifference": { bundle: "knowledge", risk: "low", stage: "Y6" },
  "src/actions/knowledge-import.ts#getKnowledgeImportJob": { bundle: "knowledge", risk: "read", stage: "Y5-4" },
  "src/actions/knowledge-import.ts#getKnowledgeImportStatus": { bundle: "knowledge", risk: "read", stage: "Y5-4" },
  "src/actions/knowledge-import.ts#listKnowledgeImportJobs": { bundle: "knowledge", risk: "read", stage: "Y5-4" },
  "src/actions/knowledge-import.ts#runBeds24ImportNow": { bundle: "knowledge", risk: "medium", stage: "Y6" },

  // src/actions/knowledge-reference-detail.ts
  "src/actions/knowledge-reference-detail.ts#getReferenceSourceDetail": { bundle: "knowledge", risk: "read", stage: "Y5-4" },

  // src/actions/knowledge-reference.ts
  "src/actions/knowledge-reference.ts#addReferenceLink": { bundle: "knowledge", risk: "medium", stage: "Y6" },
  "src/actions/knowledge-reference.ts#listReferenceSources": { bundle: "knowledge", risk: "read", stage: "Y5-4" },
  "src/actions/knowledge-reference.ts#refreshReferenceNow": { bundle: "knowledge", risk: "low", stage: "Y6" },
  "src/actions/knowledge-reference.ts#reportReferenceMask": { bundle: "knowledge", risk: "low", stage: "Y6" },
  "src/actions/knowledge-reference.ts#resolveReferenceMaskReport": { bundle: "knowledge", risk: "medium", stage: "Y6" },
  "src/actions/knowledge-reference.ts#setReferenceRefreshMode": { bundle: "knowledge", risk: "low", stage: "Y6" },

  // src/actions/notification-channels.ts
  "src/actions/notification-channels.ts#applyChannelBundle": { bundle: "integrations", risk: "medium", stage: "Y6" },
  "src/actions/notification-channels.ts#discardChannelSlot": { bundle: "integrations", risk: "medium", stage: "Y6" },
  "src/actions/notification-channels.ts#enableChannelEvent": { bundle: "integrations", risk: "medium", stage: "Y6" },
  "src/actions/notification-channels.ts#loadNotificationChannelSettings": { bundle: "integrations", risk: "read", stage: "Y5-9" },
  "src/actions/notification-channels.ts#registerNotificationChannel": { bundle: "integrations", risk: "medium", stage: "Y6" },
  "src/actions/notification-channels.ts#removeNotificationChannel": { bundle: "integrations", risk: "medium", stage: "Y6" },
  "src/actions/notification-channels.ts#saveChannelEventOptions": { bundle: "integrations", risk: "medium", stage: "Y6" },
  "src/actions/notification-channels.ts#saveChannelOptions": { bundle: "integrations", risk: "medium", stage: "Y6" },
  "src/actions/notification-channels.ts#setChannelEvent": { bundle: "integrations", risk: "medium", stage: "Y6" },
  "src/actions/notification-channels.ts#setNotificationChannelIncludeBooking": { bundle: "integrations", risk: "medium", stage: "Y6" },

  // src/actions/notification-settings.ts
  "src/actions/notification-settings.ts#followNotificationTarget": { bundle: "notifications", risk: "low", stage: "Y6" },
  "src/actions/notification-settings.ts#getNativeNotificationSettings": { bundle: "notifications", risk: "read", stage: "Y5-6" },
  "src/actions/notification-settings.ts#saveNotificationAlertStyle": { bundle: "notifications", risk: "low", stage: "Y6" },
  "src/actions/notification-settings.ts#saveNotificationCompanySettings": { bundle: "notifications", risk: "medium", stage: "Y6" },
  "src/actions/notification-settings.ts#saveNotificationDeliveryStyle": { bundle: "notifications", risk: "low", stage: "Y6" },
  "src/actions/notification-settings.ts#saveNotificationMute": { bundle: "notifications", risk: "low", stage: "Y6" },
  "src/actions/notification-settings.ts#saveNotificationOrgWideSettings": { bundle: "notifications", risk: "medium", stage: "Y6" },
  "src/actions/notification-settings.ts#saveNotificationPreference": { bundle: "notifications", risk: "low", stage: "Y6" },
  "src/actions/notification-settings.ts#saveNotificationQuietHours": { bundle: "notifications", risk: "low", stage: "Y6" },
  "src/actions/notification-settings.ts#saveNotificationReservationFilter": { bundle: "notifications", risk: "low", stage: "Y6" },
  "src/actions/notification-settings.ts#unfollowNotificationTarget": { bundle: "notifications", risk: "low", stage: "Y6" },

  // src/actions/notifications.ts
  "src/actions/notifications.ts#deleteNotifications": { bundle: "notifications", risk: "medium", stage: "Y6" },
  "src/actions/notifications.ts#getNotificationBadge": { bundle: "notifications", risk: "read", stage: "Y5-6" },
  "src/actions/notifications.ts#getNotificationFollowId": { bundle: "notifications", risk: "read", stage: "Y5-6" },
  "src/actions/notifications.ts#getNotificationIncident": { bundle: "notifications", risk: "read", stage: "Y5-6" },
  "src/actions/notifications.ts#loadOlderNotifications": { bundle: "notifications", risk: "read", stage: "Y5-6" },
  "src/actions/notifications.ts#markAllNotificationsRead": { bundle: "notifications", risk: "low", stage: "Y6" },
  "src/actions/notifications.ts#markAllNotificationsReadWithUndo": { bundle: "notifications", risk: "low", stage: "Y6" },
  "src/actions/notifications.ts#markNotificationAsRead": { bundle: "notifications", risk: "low", stage: "Y6" },
  "src/actions/notifications.ts#markNotificationsAsRead": { bundle: "notifications", risk: "low", stage: "Y6" },
  "src/actions/notifications.ts#markNotificationsAsUnread": { bundle: "notifications", risk: "low", stage: "Y6" },

  // src/actions/ops-automation.ts
  "src/actions/ops-automation.ts#addCleaningExtraRoom": { bundle: "automation", risk: "low", stage: "Y6" },
  "src/actions/ops-automation.ts#loadAssigneeBoard": { bundle: "automation", risk: "read", stage: "Y5-9" },
  "src/actions/ops-automation.ts#loadAutomationLive": { bundle: "automation", risk: "read", stage: "Y5-9" },
  "src/actions/ops-automation.ts#loadAutomationRunMessage": { bundle: "automation", risk: "read", stage: "Y5-9" },
  "src/actions/ops-automation.ts#previewAutomationMessage": { bundle: "automation", risk: "read", stage: "Y5-9" },
  "src/actions/ops-automation.ts#removeCleaningExtraRoom": { bundle: "automation", risk: "low", stage: "Y6" },
  "src/actions/ops-automation.ts#saveAutomationJob": { bundle: "automation", outside: "channel", risk: "high", stage: "Y7" },
  "src/actions/ops-automation.ts#saveCleaningAssignee": { bundle: "automation", risk: "low", stage: "Y6" },
  "src/actions/ops-automation.ts#sendAutomationNow": { bundle: "automation", outside: "channel", risk: "high", stage: "Y7" },
  "src/actions/ops-automation.ts#setAutomationEnabled": { bundle: "automation", risk: "medium", stage: "Y6" },

  // src/actions/ops-calendar-search.ts
  "src/actions/ops-calendar-search.ts#loadOpsReservationPlacement": { bundle: "sales_calendar", risk: "read", stage: "Y5-2" },

  // src/actions/ops-calendar.ts
  "src/actions/ops-calendar.ts#loadOpsChangeHistory": { bundle: "sales_calendar", risk: "read", stage: "Y5-2" },
  "src/actions/ops-calendar.ts#loadOpsSalesSummary": { bundle: "sales_calendar", risk: "read", stage: "Y5-2" },
  "src/actions/ops-calendar.ts#loadReservationMoveMonth": { bundle: "sales_calendar", risk: "read", stage: "Y5-2" },
  "src/actions/ops-calendar.ts#loadReservationMoveTargets": { bundle: "sales_calendar", risk: "read", stage: "Y5-2" },
  "src/actions/ops-calendar.ts#loadRoomAvailability": { bundle: "sales_calendar", risk: "read", stage: "Y5-2" },
  "src/actions/ops-calendar.ts#revertBeds24Change": { bundle: "sales_calendar", outside: "beds24", risk: "high", stage: "Y7" },
  "src/actions/ops-calendar.ts#revertBlockChange": { bundle: "sales_calendar", outside: "beds24", risk: "high", stage: "Y7" },
  "src/actions/ops-calendar.ts#revertPriceJob": { bundle: "sales_calendar", outside: "beds24", risk: "high", stage: "Y7" },
  "src/actions/ops-calendar.ts#sendPendingPriceJobs": { bundle: "sales_calendar", outside: "beds24", risk: "high", stage: "Y7" },
  "src/actions/ops-calendar.ts#submitManualBooking": { bundle: "sales_calendar", outside: "beds24", risk: "high", stage: "Y7" },
  "src/actions/ops-calendar.ts#submitMinStayChange": { bundle: "sales_calendar", outside: "beds24", risk: "high", stage: "Y7" },
  "src/actions/ops-calendar.ts#submitPriceChange": { bundle: "sales_calendar", outside: "beds24", risk: "high", stage: "Y7" },
  "src/actions/ops-calendar.ts#submitReservationEdit": { bundle: "sales_calendar", outside: "beds24", risk: "high", stage: "Y7" },
  "src/actions/ops-calendar.ts#submitReservationMove": { bundle: "sales_calendar", outside: "beds24", risk: "high", stage: "Y7" },
  "src/actions/ops-calendar.ts#submitRoomBlock": { bundle: "sales_calendar", outside: "beds24", risk: "high", stage: "Y7" },
  "src/actions/ops-calendar.ts#submitRoomUnblock": { bundle: "sales_calendar", outside: "beds24", risk: "high", stage: "Y7" },

  // src/actions/ops-ota-links.ts
  "src/actions/ops-ota-links.ts#connectBookingHostLink": { bundle: "ota_links", risk: "low", stage: "Y6" },
  "src/actions/ops-ota-links.ts#connectRoomOtaLink": { bundle: "ota_links", risk: "low", stage: "Y6" },
  "src/actions/ops-ota-links.ts#loadRoomOtaLinks": { bundle: "ota_links", risk: "read", stage: "Y5-2" },

  // src/actions/orders.ts
  "src/actions/orders.ts#canCurrentUserProcessOrders": { bundle: "orders", risk: "read", stage: "Y5-5" },
  "src/actions/orders.ts#updateOrderDeliveryDate": { bundle: "orders", risk: "low", stage: "Y6" },
  "src/actions/orders.ts#updateOrderRequestStatus": { bundle: "orders", risk: "medium", stage: "Y6" },

  // src/actions/payroll-approval.ts
  "src/actions/payroll-approval.ts#cancelPayrollApprovalRequest": { bundle: "payroll", risk: "medium", stage: "Y6" },
  "src/actions/payroll-approval.ts#requestPayrollApproval": { bundle: "payroll", outside: "money", risk: "high", stage: "Y7" },
  "src/actions/payroll-approval.ts#returnPayroll": { bundle: "payroll", outside: "money", risk: "high", stage: "Y7" },
  "src/actions/payroll-approval.ts#setAccountantSent": { bundle: "payroll", risk: "low", stage: "Y6" },
  "src/actions/payroll-approval.ts#setPaymentChecks": { bundle: "payroll", outside: "money", risk: "high", stage: "Y7" },

  // src/actions/payroll-carry-over.ts
  "src/actions/payroll-carry-over.ts#previewPayrollCarryOver": { bundle: "payroll", risk: "read", stage: "Y5-8" },
  "src/actions/payroll-carry-over.ts#runPayrollCarryOver": { bundle: "payroll", risk: "medium", stage: "Y6" },
  "src/actions/payroll-carry-over.ts#undoPayrollCarryOver": { bundle: "payroll", risk: "low", stage: "Y6" },

  // src/actions/payroll-month-inputs.ts
  "src/actions/payroll-month-inputs.ts#savePayrollMonthInput": { bundle: "payroll", outside: "money", risk: "high", stage: "Y7" },

  // src/actions/payroll-settings.ts
  "src/actions/payroll-settings.ts#saveMemberPayrollSetting": { bundle: "payroll", outside: "money", risk: "high", stage: "Y7" },
  "src/actions/payroll-settings.ts#saveOrgPayrollSettings": { bundle: "payroll", outside: "money", risk: "high", stage: "Y7" },

  // src/actions/push-subscriptions.ts
  "src/actions/push-subscriptions.ts#listPushDevices": { bundle: "notifications", risk: "read", stage: "Y5-6" },

  // src/actions/reservation-messages.ts
  "src/actions/reservation-messages.ts#loadReservationMessages": { bundle: "guest_messages", risk: "read", stage: "Y5-4" },
  "src/actions/reservation-messages.ts#sendReservationMessage": { bundle: "guest_messages", outside: "guest", risk: "high", stage: "Y7" },

  // src/actions/room-access-codes.ts
  "src/actions/room-access-codes.ts#assignRoomAccessCode": { bundle: "room_codes", risk: "medium", stage: "Y6" },
  "src/actions/room-access-codes.ts#listRoomAccessCodes": { bundle: "room_codes", risk: "read", stage: "Y5-4" },

  // src/actions/slack-integration.ts
  "src/actions/slack-integration.ts#createSlackChannel": { bundle: "integrations", outside: "channel", risk: "high", stage: "Y7" },
  "src/actions/slack-integration.ts#getSlackIntegrationStatus": { bundle: "integrations", risk: "read", stage: "Y5-9" },
  "src/actions/slack-integration.ts#listSlackChannels": { bundle: "integrations", risk: "read", stage: "Y5-9" },
  "src/actions/slack-integration.ts#recheckSlackTarget": { bundle: "integrations", risk: "low", stage: "Y6" },
  "src/actions/slack-integration.ts#setSlackTargetChannel": { bundle: "integrations", risk: "medium", stage: "Y6" },
  "src/actions/slack-integration.ts#testSlackConnection": { bundle: "integrations", risk: "medium", stage: "Y6" },
  "src/actions/slack-integration.ts#testSlackTarget": { bundle: "integrations", risk: "medium", stage: "Y6" },

  // src/actions/support-access.ts
  "src/actions/support-access.ts#closeSupportAccess": { bundle: "support_access", risk: "medium", stage: "Y6" },

  // src/actions/task-context.ts
  "src/actions/task-context.ts#fetchPickerBuildings": { bundle: "tasks", risk: "read", stage: "Y5-6" },
  "src/actions/task-context.ts#fetchPickerRooms": { bundle: "tasks", risk: "read", stage: "Y5-6" },

  // src/actions/task-report-schedule.ts
  "src/actions/task-report-schedule.ts#cancelDailyReportSchedule": { bundle: "work_report", risk: "low", stage: "Y6" },
  "src/actions/task-report-schedule.ts#getReportSchedule": { bundle: "work_report", risk: "read", stage: "Y5-6" },
  "src/actions/task-report-schedule.ts#listReportSchedules": { bundle: "work_report", risk: "read", stage: "Y5-6" },
  "src/actions/task-report-schedule.ts#scheduleDailyReport": { bundle: "work_report", risk: "medium", stage: "Y6" },
  "src/actions/task-report-schedule.ts#sendDailyReportNow": { bundle: "work_report", risk: "medium", stage: "Y6" },

  // src/actions/task-report.ts
  "src/actions/task-report.ts#generateDailyReport": { bundle: "work_report", risk: "read", stage: "Y5-6" },
  "src/actions/task-report.ts#sendDailyReportToSlack": { bundle: "work_report", risk: "medium", stage: "Y6" },

  // src/actions/users.ts
  "src/actions/users.ts#unlockMemberLogin": { bundle: "people", risk: "medium", stage: "Y6" },

  // src/actions/yura-chat.ts
  "src/actions/yura-chat.ts#getYuraConversationAction": { bundle: "yura", risk: "read", stage: "Y5-6" },
  "src/actions/yura-chat.ts#getYuraMemoryEnabledAction": { bundle: "yura", risk: "read", stage: "Y5-6" },
  "src/actions/yura-chat.ts#listYuraConversationsAction": { bundle: "yura", risk: "read", stage: "Y5-6" },
  "src/actions/yura-chat.ts#listYuraMemoriesAction": { bundle: "yura", risk: "read", stage: "Y5-6" },
  "src/actions/yura-chat.ts#renameYuraConversationAction": { bundle: "yura", risk: "low", stage: "Y6" },
  "src/actions/yura-chat.ts#searchYuraConversationsAction": { bundle: "yura", risk: "read", stage: "Y5-6" },
  "src/actions/yura-chat.ts#setYuraConversationArchivedAction": { bundle: "yura", risk: "low", stage: "Y6" },
  "src/actions/yura-chat.ts#setYuraConversationFavoriteAction": { bundle: "yura", risk: "low", stage: "Y6" },

  // src/app/account/actions.ts
  "src/app/account/actions.ts#updateAccountLanguage": { bundle: "people", risk: "low", stage: "Y6" },
  "src/app/account/actions.ts#updateAccountProfile": { bundle: "people", risk: "medium", stage: "Y6" },
  "src/app/account/actions.ts#updateBottomNavTabs": { bundle: "people", risk: "low", stage: "Y6" },

  // src/app/admin/announcements/actions.ts
  "src/app/admin/announcements/actions.ts#countAnnouncementRecipients": { bundle: "announcements", risk: "read", stage: "Y5-6" },
  "src/app/admin/announcements/actions.ts#getAnnouncementReadStatusConsole": { bundle: "announcements", risk: "read", stage: "Y5-6" },
  "src/app/admin/announcements/actions.ts#saveAnnouncementConsole": { bundle: "announcements", risk: "medium", stage: "Y6" },
  "src/app/admin/announcements/actions.ts#setAnnouncementStatusConsole": { bundle: "announcements", risk: "medium", stage: "Y6" },

  // src/app/admin/attendance/actions.ts
  "src/app/admin/attendance/actions.ts#approveCorrectionRequest": { bundle: "attendance", risk: "medium", stage: "Y6" },
  "src/app/admin/attendance/actions.ts#cancelAttendanceAllowance": { bundle: "attendance", risk: "medium", stage: "Y6" },
  "src/app/admin/attendance/actions.ts#createAttendanceAllowance": { bundle: "attendance", risk: "medium", stage: "Y6" },
  "src/app/admin/attendance/actions.ts#createManualAttendanceSession": { bundle: "attendance", risk: "medium", stage: "Y6" },
  "src/app/admin/attendance/actions.ts#finalizeAttendanceMonth": { bundle: "attendance", outside: "money", risk: "high", stage: "Y7" },
  "src/app/admin/attendance/actions.ts#invalidateAttendanceSession": { bundle: "attendance", risk: "medium", stage: "Y6" },
  "src/app/admin/attendance/actions.ts#loadAdminTransportDetail": { bundle: "attendance", risk: "read", stage: "Y5-7" },
  "src/app/admin/attendance/actions.ts#loadSessionAuditTrail": { bundle: "attendance", risk: "read", stage: "Y5-7" },
  "src/app/admin/attendance/actions.ts#rejectCorrectionRequest": { bundle: "attendance", risk: "medium", stage: "Y6" },
  "src/app/admin/attendance/actions.ts#reopenAttendanceMonth": { bundle: "attendance", outside: "money", risk: "high", stage: "Y7" },
  "src/app/admin/attendance/actions.ts#restoreAttendanceSession": { bundle: "attendance", risk: "low", stage: "Y6" },
  "src/app/admin/attendance/actions.ts#setEmploymentType": { bundle: "attendance", outside: "money", risk: "high", stage: "Y7" },
  "src/app/admin/attendance/actions.ts#setHourlyRate": { bundle: "attendance", outside: "money", risk: "high", stage: "Y7" },
  "src/app/admin/attendance/actions.ts#setTransportReportReview": { bundle: "attendance", risk: "medium", stage: "Y6" },
  "src/app/admin/attendance/actions.ts#updateAttendanceSessionAdmin": { bundle: "attendance", risk: "medium", stage: "Y6" },

  // src/app/admin/attendance/leave/actions.ts
  "src/app/admin/attendance/leave/actions.ts#approveLeaveRequestAction": { bundle: "attendance", risk: "medium", stage: "Y6" },
  "src/app/admin/attendance/leave/actions.ts#cancelApprovedLeaveAction": { bundle: "attendance", risk: "medium", stage: "Y6" },
  "src/app/admin/attendance/leave/actions.ts#confirmEmployeeLeaveBaselineAction": { bundle: "attendance", risk: "low", stage: "Y6" },
  "src/app/admin/attendance/leave/actions.ts#createAdminLeaveRequestAction": { bundle: "attendance", risk: "medium", stage: "Y6" },
  "src/app/admin/attendance/leave/actions.ts#rejectLeaveRequestAction": { bundle: "attendance", risk: "medium", stage: "Y6" },
  "src/app/admin/attendance/leave/actions.ts#saveEmployeeLeaveBaselineAction": { bundle: "attendance", risk: "medium", stage: "Y6" },

  // src/app/admin/attendance/leave/detail-actions.ts
  "src/app/admin/attendance/leave/detail-actions.ts#loadApplicantLeaveSummary": { bundle: "attendance", risk: "read", stage: "Y5-7" },
  "src/app/admin/attendance/leave/detail-actions.ts#loadLeaveApprovalDetail": { bundle: "attendance", risk: "read", stage: "Y5-7" },

  // src/app/admin/attendance/roster/actions.ts
  "src/app/admin/attendance/roster/actions.ts#loadAdminAttendanceRoster": { bundle: "attendance", risk: "read", stage: "Y5-7" },

  // src/app/admin/calendar/actions.ts
  "src/app/admin/calendar/actions.ts#loadBuildingGuestInfoAction": { bundle: "reservations", risk: "read", stage: "Y5-2" },
  "src/app/admin/calendar/actions.ts#saveBuildingGuestInfoAction": { bundle: "reservations", risk: "medium", stage: "Y6" },
  "src/app/admin/calendar/actions.ts#savePropertyOperationInfoAction": { bundle: "reservations", risk: "medium", stage: "Y6" },
  "src/app/admin/calendar/actions.ts#saveReservationInternalNoteAction": { bundle: "reservations", risk: "low", stage: "Y6" },

  // src/app/admin/cleaning-assign/actions.ts
  "src/app/admin/cleaning-assign/actions.ts#addApplicantForDay": { bundle: "cleaning_assign", risk: "low", stage: "Y6" },
  "src/app/admin/cleaning-assign/actions.ts#addRoomForDay": { bundle: "cleaning_assign", risk: "medium", stage: "Y6" },
  "src/app/admin/cleaning-assign/actions.ts#applyDaySuggestions": { bundle: "cleaning_assign", outside: "staff_notify", risk: "high", stage: "Y7" },
  "src/app/admin/cleaning-assign/actions.ts#applyMonthSuggestions": { bundle: "cleaning_assign", outside: "staff_notify", risk: "high", stage: "Y7" },
  "src/app/admin/cleaning-assign/actions.ts#holdRoom": { bundle: "cleaning_assign", risk: "medium", stage: "Y6" },
  "src/app/admin/cleaning-assign/actions.ts#loadOpenCountsForMonth": { bundle: "cleaning_assign", risk: "read", stage: "Y5-3" },
  "src/app/admin/cleaning-assign/actions.ts#loadPersonShiftForPanel": { bundle: "cleaning_assign", risk: "read", stage: "Y5-3" },
  "src/app/admin/cleaning-assign/actions.ts#previewMonthSuggestions": { bundle: "cleaning_assign", risk: "read", stage: "Y5-3" },
  "src/app/admin/cleaning-assign/actions.ts#reassignRooms": { bundle: "cleaning_assign", risk: "medium", stage: "Y6" },
  "src/app/admin/cleaning-assign/actions.ts#releaseHold": { bundle: "cleaning_assign", risk: "medium", stage: "Y6" },
  "src/app/admin/cleaning-assign/actions.ts#saveFixedStaff": { bundle: "cleaning_assign", risk: "low", stage: "Y6" },
  "src/app/admin/cleaning-assign/actions.ts#saveFlagThreshold": { bundle: "cleaning_assign", risk: "low", stage: "Y6" },
  "src/app/admin/cleaning-assign/actions.ts#saveMyMainProperties": { bundle: "cleaning_assign", risk: "low", stage: "Y6" },
  "src/app/admin/cleaning-assign/actions.ts#saveRoomHeadcount": { bundle: "cleaning_assign", risk: "low", stage: "Y6" },
  "src/app/admin/cleaning-assign/actions.ts#saveStaffProfile": { bundle: "cleaning_assign", risk: "low", stage: "Y6" },
  "src/app/admin/cleaning-assign/actions.ts#setDayStartTime": { bundle: "cleaning_assign", risk: "low", stage: "Y6" },

  // src/app/admin/cleaning-assign/work-condition-actions.ts
  "src/app/admin/cleaning-assign/work-condition-actions.ts#saveMemberHomeSite": { bundle: "cleaning_assign", risk: "medium", stage: "Y6" },
  "src/app/admin/cleaning-assign/work-condition-actions.ts#saveWorkCondition": { bundle: "cleaning_assign", risk: "medium", stage: "Y6" },

  // src/app/admin/cleaning/actions.ts
  "src/app/admin/cleaning/actions.ts#fetchAdminCleaningHistory": { bundle: "cleaning", risk: "read", stage: "Y5-3" },
  "src/app/admin/cleaning/actions.ts#forceCompleteCleaningSession": { bundle: "cleaning", risk: "medium", stage: "Y6" },
  "src/app/admin/cleaning/actions.ts#undoForceCompleteCleaningSession": { bundle: "cleaning", risk: "low", stage: "Y6" },

  // src/app/admin/complaints/actions.ts
  "src/app/admin/complaints/actions.ts#convertReviewAction": { bundle: "complaints", risk: "low", stage: "Y6" },
  "src/app/admin/complaints/actions.ts#createManualComplaintAction": { bundle: "complaints", risk: "low", stage: "Y6" },

  // src/app/admin/linen-return/actions.ts
  "src/app/admin/linen-return/actions.ts#updateAdminLinenRecord": { bundle: "linen", risk: "medium", stage: "Y6" },

  // src/app/admin/lost-found/actions.ts
  "src/app/admin/lost-found/actions.ts#correctLostItemStatus": { bundle: "lost_found", risk: "medium", stage: "Y6" },
  "src/app/admin/lost-found/actions.ts#disposeLostItem": { bundle: "lost_found", risk: "medium", stage: "Y6" },
  "src/app/admin/lost-found/actions.ts#extendLostItemStorage": { bundle: "lost_found", risk: "low", stage: "Y6" },
  "src/app/admin/lost-found/actions.ts#restoreLostItem": { bundle: "lost_found", risk: "low", stage: "Y6" },
  "src/app/admin/lost-found/actions.ts#returnLostItem": { bundle: "lost_found", risk: "medium", stage: "Y6" },

  // src/app/admin/maintenance/actions.ts
  "src/app/admin/maintenance/actions.ts#applyMaintenanceException": { bundle: "maintenance", risk: "medium", stage: "Y6" },

  // src/app/admin/messages/actions.ts
  "src/app/admin/messages/actions.ts#saveGuestMessageSettings": { bundle: "guest_messages", risk: "medium", stage: "Y6" },
  "src/app/admin/messages/actions.ts#saveSavedReplyAction": { bundle: "guest_messages", risk: "low", stage: "Y6" },
  "src/app/admin/messages/actions.ts#setResolvedSavedReplyAction": { bundle: "guest_messages", risk: "low", stage: "Y6" },

  // src/app/admin/messages/auto-actions.ts
  "src/app/admin/messages/auto-actions.ts#listAutoRuleSummariesAction": { bundle: "guest_messages", risk: "read", stage: "Y5-4" },
  "src/app/admin/messages/auto-actions.ts#listUpcomingAutoRunsAction": { bundle: "guest_messages", risk: "read", stage: "Y5-4" },
  "src/app/admin/messages/auto-actions.ts#previewAutoRuleAction": { bundle: "guest_messages", risk: "read", stage: "Y5-4" },
  "src/app/admin/messages/auto-actions.ts#saveAutoRuleAction": { bundle: "guest_messages", outside: "guest", risk: "high", stage: "Y7" },
  "src/app/admin/messages/auto-actions.ts#setAutoRunPausedAction": { bundle: "guest_messages", risk: "medium", stage: "Y6" },
  "src/app/admin/messages/auto-actions.ts#toggleAutoRuleAction": { bundle: "guest_messages", outside: "guest", risk: "high", stage: "Y7" },

  // src/app/admin/notification-actions.ts
  "src/app/admin/notification-actions.ts#getAdminNotifications": { bundle: "notifications", risk: "read", stage: "Y5-6" },
  "src/app/admin/notification-actions.ts#markAllAdminNotificationsRead": { bundle: "notifications", risk: "low", stage: "Y6" },

  // src/app/admin/ops/room-links/actions.ts
  "src/app/admin/ops/room-links/actions.ts#addManualRoom": { bundle: "ota_links", risk: "low", stage: "Y6" },
  "src/app/admin/ops/room-links/actions.ts#renameManualBuilding": { bundle: "ota_links", risk: "low", stage: "Y6" },
  "src/app/admin/ops/room-links/actions.ts#renameManualRoom": { bundle: "ota_links", risk: "low", stage: "Y6" },
  "src/app/admin/ops/room-links/actions.ts#saveBuildingListingLink": { bundle: "ota_links", risk: "low", stage: "Y6" },
  "src/app/admin/ops/room-links/actions.ts#saveRoomListingLink": { bundle: "ota_links", risk: "low", stage: "Y6" },

  // src/app/admin/orders/actions.ts
  "src/app/admin/orders/actions.ts#correctOrderStatus": { bundle: "orders", risk: "medium", stage: "Y6" },
  "src/app/admin/orders/actions.ts#editOrder": { bundle: "orders", risk: "medium", stage: "Y6" },
  "src/app/admin/orders/actions.ts#rejectOrder": { bundle: "orders", risk: "medium", stage: "Y6" },
  "src/app/admin/orders/actions.ts#reopenOrder": { bundle: "orders", risk: "low", stage: "Y6" },

  // src/app/admin/recruit/actions.ts
  "src/app/admin/recruit/actions.ts#saveApplicationNote": { bundle: "recruit", risk: "low", stage: "Y6" },
  "src/app/admin/recruit/actions.ts#setApplicationStatus": { bundle: "recruit", risk: "low", stage: "Y6" },

  // src/app/admin/settings/attendance/actions.ts
  "src/app/admin/settings/attendance/actions.ts#revokeAttendanceTrustedDevice": { bundle: "attendance", risk: "medium", stage: "Y6" },
  "src/app/admin/settings/attendance/actions.ts#saveAttendanceSiteSettings": { bundle: "attendance", risk: "medium", stage: "Y6" },
  "src/app/admin/settings/attendance/actions.ts#saveEarlyClockInSettings": { bundle: "attendance", risk: "medium", stage: "Y6" },
  "src/app/admin/settings/attendance/actions.ts#setAttendanceSiteActiveAction": { bundle: "attendance", risk: "medium", stage: "Y6" },

  // src/app/admin/settings/properties/actions.ts
  "src/app/admin/settings/properties/actions.ts#applyAutoLinkAction": { bundle: "properties", risk: "medium", stage: "Y6" },
  "src/app/admin/settings/properties/actions.ts#createBuildingAction": { bundle: "properties", risk: "medium", stage: "Y6" },
  "src/app/admin/settings/properties/actions.ts#linkPropertyAction": { bundle: "properties", risk: "medium", stage: "Y6" },
  "src/app/admin/settings/properties/actions.ts#saveBuildingAction": { bundle: "properties", risk: "medium", stage: "Y6" },
  "src/app/admin/settings/properties/actions.ts#setBuildingArchivedAction": { bundle: "properties", risk: "medium", stage: "Y6" },

  // src/app/admin/settings/sales-calendar/actions.ts
  "src/app/admin/settings/sales-calendar/actions.ts#setPropertyRule": { bundle: "sales_calendar", risk: "medium", stage: "Y6" },
  "src/app/admin/settings/sales-calendar/actions.ts#setRoomsLarge": { bundle: "sales_calendar", risk: "low", stage: "Y6" },

  // src/app/admin/tasks/actions.ts
  "src/app/admin/tasks/actions.ts#addConsoleNote": { bundle: "tasks", risk: "low", stage: "Y6" },
  "src/app/admin/tasks/actions.ts#addConsoleProjectSection": { bundle: "tasks", risk: "low", stage: "Y6" },
  "src/app/admin/tasks/actions.ts#bulkDeleteConsoleTasks": { bundle: "tasks", risk: "medium", stage: "Y6" },
  "src/app/admin/tasks/actions.ts#createConsoleProject": { bundle: "tasks", risk: "low", stage: "Y6" },
  "src/app/admin/tasks/actions.ts#createConsoleTask": { bundle: "tasks", risk: "low", stage: "Y6" },
  "src/app/admin/tasks/actions.ts#deleteConsoleProject": { bundle: "tasks", risk: "medium", stage: "Y6" },
  "src/app/admin/tasks/actions.ts#deleteConsoleProjectSection": { bundle: "tasks", risk: "medium", stage: "Y6" },
  "src/app/admin/tasks/actions.ts#deleteConsoleTask": { bundle: "tasks", risk: "low", stage: "Y6" },
  "src/app/admin/tasks/actions.ts#dismissConsoleOverdue": { bundle: "tasks", risk: "medium", stage: "Y6" },
  "src/app/admin/tasks/actions.ts#generateConsoleReport": { bundle: "tasks", risk: "read", stage: "Y5-6" },
  "src/app/admin/tasks/actions.ts#getConsoleProjectDetail": { bundle: "tasks", risk: "read", stage: "Y5-6" },
  "src/app/admin/tasks/actions.ts#getConsoleTaskDetail": { bundle: "tasks", risk: "read", stage: "Y5-6" },
  "src/app/admin/tasks/actions.ts#inviteConsoleProjectMembers": { bundle: "tasks", risk: "low", stage: "Y6" },
  "src/app/admin/tasks/actions.ts#leaveConsoleTask": { bundle: "tasks", risk: "low", stage: "Y6" },
  "src/app/admin/tasks/actions.ts#moveConsoleToInbox": { bundle: "tasks", risk: "low", stage: "Y6" },
  "src/app/admin/tasks/actions.ts#moveConsoleToToday": { bundle: "tasks", risk: "low", stage: "Y6" },
  "src/app/admin/tasks/actions.ts#moveConsoleToTomorrow": { bundle: "tasks", risk: "low", stage: "Y6" },
  "src/app/admin/tasks/actions.ts#removeConsoleProjectMember": { bundle: "tasks", risk: "medium", stage: "Y6" },
  "src/app/admin/tasks/actions.ts#renameConsoleProjectSection": { bundle: "tasks", risk: "low", stage: "Y6" },
  "src/app/admin/tasks/actions.ts#rescheduleConsoleOverdue": { bundle: "tasks", risk: "medium", stage: "Y6" },
  "src/app/admin/tasks/actions.ts#rescheduleConsoleTask": { bundle: "tasks", risk: "low", stage: "Y6" },
  "src/app/admin/tasks/actions.ts#restoreConsoleTask": { bundle: "tasks", risk: "low", stage: "Y6" },
  "src/app/admin/tasks/actions.ts#restoreConsoleTasks": { bundle: "tasks", risk: "low", stage: "Y6" },
  "src/app/admin/tasks/actions.ts#setConsoleTaskStatus": { bundle: "tasks", risk: "low", stage: "Y6" },
  "src/app/admin/tasks/actions.ts#shareConsoleTask": { bundle: "tasks", risk: "low", stage: "Y6" },
  "src/app/admin/tasks/actions.ts#skipConsoleOccurrence": { bundle: "tasks", risk: "low", stage: "Y6" },
  "src/app/admin/tasks/actions.ts#toggleConsoleComplete": { bundle: "tasks", risk: "low", stage: "Y6" },
  "src/app/admin/tasks/actions.ts#unskipConsoleOccurrence": { bundle: "tasks", risk: "low", stage: "Y6" },
  "src/app/admin/tasks/actions.ts#updateConsoleTaskCore": { bundle: "tasks", risk: "low", stage: "Y6" },

  // src/app/mobile/attendance/actions.ts
  "src/app/mobile/attendance/actions.ts#cancelAttendanceCorrectionRequest": { bundle: "my_attendance", risk: "low", stage: "Y6" },
  "src/app/mobile/attendance/actions.ts#createAttendanceCorrectionRequest": { bundle: "my_attendance", risk: "low", stage: "Y6" },
  "src/app/mobile/attendance/actions.ts#endBreak": { bundle: "my_attendance", risk: "medium", stage: "Y6" },
  "src/app/mobile/attendance/actions.ts#getCorrectionStartReference": { bundle: "my_attendance", risk: "read", stage: "Y5-6" },
  "src/app/mobile/attendance/actions.ts#respondOpenSessionReminder": { bundle: "my_attendance", risk: "medium", stage: "Y6" },
  "src/app/mobile/attendance/actions.ts#startBreak": { bundle: "my_attendance", risk: "medium", stage: "Y6" },

  // src/app/mobile/attendance/leave/actions.ts
  "src/app/mobile/attendance/leave/actions.ts#cancelLeaveRequestAction": { bundle: "my_attendance", risk: "low", stage: "Y6" },
  "src/app/mobile/attendance/leave/actions.ts#deleteLeaveRequestDraftAction": { bundle: "my_attendance", risk: "low", stage: "Y6" },
  "src/app/mobile/attendance/leave/actions.ts#setAnnualLeaveBaselineAction": { bundle: "my_attendance", risk: "low", stage: "Y6" },
  "src/app/mobile/attendance/leave/actions.ts#submitLeaveRequestAction": { bundle: "my_attendance", risk: "low", stage: "Y6" },

  // src/app/mobile/attendance/transport/actions.ts
  "src/app/mobile/attendance/transport/actions.ts#createTransportItemAction": { bundle: "my_attendance", risk: "low", stage: "Y6" },
  "src/app/mobile/attendance/transport/actions.ts#deleteTransportItemAction": { bundle: "my_attendance", risk: "low", stage: "Y6" },
  "src/app/mobile/attendance/transport/actions.ts#deleteTransportItemImageAction": { bundle: "my_attendance", risk: "low", stage: "Y6" },
  "src/app/mobile/attendance/transport/actions.ts#submitTransportReportAction": { bundle: "my_attendance", risk: "medium", stage: "Y6" },
  "src/app/mobile/attendance/transport/actions.ts#updateTransportItemAction": { bundle: "my_attendance", risk: "low", stage: "Y6" },

  // src/app/mobile/board/[id]/actions.ts
  "src/app/mobile/board/[id]/actions.ts#addBoardComment": { bundle: "board", risk: "low", stage: "Y6" },
  "src/app/mobile/board/[id]/actions.ts#deleteBoardComment": { bundle: "board", risk: "low", stage: "Y6" },
  "src/app/mobile/board/[id]/actions.ts#deleteBoardPost": { bundle: "board", risk: "medium", stage: "Y6" },
  "src/app/mobile/board/[id]/actions.ts#pinBoardPost": { bundle: "board", risk: "low", stage: "Y6" },
  "src/app/mobile/board/[id]/actions.ts#restoreBoardComment": { bundle: "board", risk: "low", stage: "Y6" },
  "src/app/mobile/board/[id]/actions.ts#searchMentions": { bundle: "board", risk: "read", stage: "Y5-6" },
  "src/app/mobile/board/[id]/actions.ts#toggleBoardReaction": { bundle: "board", risk: "low", stage: "Y6" },
  "src/app/mobile/board/[id]/actions.ts#unpinBoardPost": { bundle: "board", risk: "low", stage: "Y6" },
  "src/app/mobile/board/[id]/actions.ts#updateBoardPost": { bundle: "board", risk: "low", stage: "Y6" },

  // src/app/mobile/board/actions.ts
  "src/app/mobile/board/actions.ts#loadMoreBoardPosts": { bundle: "board", risk: "read", stage: "Y5-6" },

  // src/app/mobile/board/compose/actions.ts
  "src/app/mobile/board/compose/actions.ts#createBoardPost": { bundle: "board", risk: "medium", stage: "Y6" },

  // src/app/mobile/bugs/actions.ts
  "src/app/mobile/bugs/actions.ts#createBugReportAction": { bundle: "bug_reports", risk: "low", stage: "Y6" },
  "src/app/mobile/bugs/actions.ts#deleteBugReportAction": { bundle: "bug_reports", risk: "low", stage: "Y6" },
  "src/app/mobile/bugs/actions.ts#setBugReportStatus": { bundle: "bug_reports", risk: "low", stage: "Y6" },
  "src/app/mobile/bugs/actions.ts#updateBugReportAction": { bundle: "bug_reports", risk: "low", stage: "Y6" },

  // src/app/mobile/cleaning/actions.ts
  "src/app/mobile/cleaning/actions.ts#cancelCleaningSession": { bundle: "cleaning", risk: "medium", stage: "Y6" },
  "src/app/mobile/cleaning/actions.ts#closeStaleCleaningSession": { bundle: "cleaning", risk: "low", stage: "Y6" },
  "src/app/mobile/cleaning/actions.ts#completeCleaningSession": { bundle: "cleaning", risk: "medium", stage: "Y6" },
  "src/app/mobile/cleaning/actions.ts#startCleaningSession": { bundle: "cleaning", risk: "medium", stage: "Y6" },

  // src/app/mobile/linen-return/new/actions.ts
  "src/app/mobile/linen-return/new/actions.ts#createLinenReturnRecord": { bundle: "linen", risk: "low", stage: "Y6" },

  // src/app/mobile/linen-return/record/[id]/actions.ts
  "src/app/mobile/linen-return/record/[id]/actions.ts#updateLinenReturnRecord": { bundle: "linen", risk: "medium", stage: "Y6" },

  // src/app/mobile/lost-found/new/actions.ts
  "src/app/mobile/lost-found/new/actions.ts#createLostItem": { bundle: "lost_found", risk: "low", stage: "Y6" },

  // src/app/mobile/maintenance/new/actions.ts
  "src/app/mobile/maintenance/new/actions.ts#createMaintenanceReport": { bundle: "maintenance", risk: "low", stage: "Y6" },

  // src/app/mobile/orders/new/actions.ts
  "src/app/mobile/orders/new/actions.ts#createOrderRequest": { bundle: "orders", risk: "low", stage: "Y6" },

  // src/app/mobile/requests/lost-found/actions.ts
  "src/app/mobile/requests/lost-found/actions.ts#updateLostItemHandling": { bundle: "lost_found", risk: "medium", stage: "Y6" },

  // src/app/mobile/requests/maintenance/actions.ts
  "src/app/mobile/requests/maintenance/actions.ts#updateMaintenanceHandling": { bundle: "maintenance", risk: "medium", stage: "Y6" },

  // src/app/mobile/shift/actions.ts
  "src/app/mobile/shift/actions.ts#requestShiftCancel": { bundle: "cleaning", risk: "low", stage: "Y6" },
  "src/app/mobile/shift/actions.ts#toggleMyShift": { bundle: "cleaning", risk: "low", stage: "Y6" },

  // src/app/mobile/shift/today/actions.ts
  "src/app/mobile/shift/today/actions.ts#closeStaleMyRoom": { bundle: "cleaning", risk: "low", stage: "Y6" },
  "src/app/mobile/shift/today/actions.ts#finishMyRoom": { bundle: "cleaning", risk: "medium", stage: "Y6" },
  "src/app/mobile/shift/today/actions.ts#startMyRoom": { bundle: "cleaning", risk: "medium", stage: "Y6" },
  "src/app/mobile/shift/today/actions.ts#undoFinishMyRoom": { bundle: "cleaning", risk: "low", stage: "Y6" },

  // src/app/mobile/suggestions/actions.ts
  "src/app/mobile/suggestions/actions.ts#createStaffSuggestion": { bundle: "suggestions", risk: "low", stage: "Y6" },
  "src/app/mobile/suggestions/actions.ts#createStaffSuggestionComment": { bundle: "suggestions", risk: "low", stage: "Y6" },
  "src/app/mobile/suggestions/actions.ts#deleteStaffSuggestion": { bundle: "suggestions", risk: "medium", stage: "Y6" },
  "src/app/mobile/suggestions/actions.ts#deleteStaffSuggestionComment": { bundle: "suggestions", risk: "low", stage: "Y6" },
  "src/app/mobile/suggestions/actions.ts#updateStaffSuggestion": { bundle: "suggestions", risk: "low", stage: "Y6" },
  "src/app/mobile/suggestions/actions.ts#updateStaffSuggestionComment": { bundle: "suggestions", risk: "low", stage: "Y6" },
  "src/app/mobile/suggestions/actions.ts#updateStaffSuggestionStatus": { bundle: "suggestions", risk: "low", stage: "Y6" },

  // src/app/mobile/tasks/[id]/actions.ts
  "src/app/mobile/tasks/[id]/actions.ts#restoreTaskToProject": { bundle: "tasks", risk: "low", stage: "Y6" },
  "src/app/mobile/tasks/[id]/actions.ts#setTaskProgress": { bundle: "tasks", risk: "low", stage: "Y6" },

  // src/app/mobile/tasks/projects/actions.ts
  "src/app/mobile/tasks/projects/actions.ts#leaveProject": { bundle: "tasks", risk: "low", stage: "Y6" },

  // src/app/mobile/users/actions.ts
  "src/app/mobile/users/actions.ts#createMobileInviteCode": { bundle: "people", risk: "high", stage: "Y7" },
  "src/app/mobile/users/actions.ts#deleteMobileInviteCode": { bundle: "people", risk: "medium", stage: "Y6" },
  "src/app/mobile/users/actions.ts#setMobileInviteActive": { bundle: "people", risk: "medium", stage: "Y6" },
};
