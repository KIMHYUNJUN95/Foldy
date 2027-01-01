import type { YuraExcludedAction } from "./types";

/**
 * 유라가 **도구로 만들지 않는** 서버 액션(문서 51c §2-2 · §5-7 · §7-2). 열쇠 = `파일 경로#함수 이름`.
 * 도구가 없으니 모델이 부를 방법 자체가 없다 — 「화면에서 해 주세요」로 안내한다.
 *
 * 이유 코드: forbidden(절대 금지) · secret(비밀값) · file_in(사진 · 파일이 입력) · file_out(결과가 파일) ·
 * screen_only(화면 보조 · 화면에서만) · replaced(같은 일을 하는 다른 액션을 씀) · platform(운영자 전용) · auth(로그인 · 가입).
 * forbidden · auth · platform 은 도구 · 예정 목록으로 옮길 수 없다(등록 테스트가 막는다) — 옮기려면 51c §5-7 결정부터 바꾼다.
 */
export const YURA_EXCLUDED_ACTIONS: Readonly<Record<string, YuraExcludedAction>> = {
  // src/actions/activity-log-redact.ts
  "src/actions/activity-log-redact.ts#redactActivityLogSubjectAction": { note: "남긴 기록을 지움", reason: "forbidden" },

  // src/actions/activity-log.ts
  "src/actions/activity-log.ts#loadActivityDetailExtrasAction": { note: "예약 묶음은 reservation_detail, 역할은 직원 묶음 — 보낸 답장 원문은 손님 메시지 도구가 자기 권한 · 가리기로 보여 준다", reason: "replaced" },
  "src/actions/activity-log.ts#exportActivityLogReport": { note: "결과가 파일 — 화면의 내보내기 버튼으로", reason: "file_out" },
  "src/actions/activity-log.ts#exportActivityLogWorkbook": { note: "결과가 파일 — 화면의 내보내기 버튼으로", reason: "file_out" },

  // src/actions/ai-handoffs.ts
  "src/actions/ai-handoffs.ts#markHandoffSeen": { note: "유라가 읽었다고 사람이 본 것이 아님", reason: "screen_only" },

  // src/actions/ai-performance.ts
  "src/actions/ai-performance.ts#exportAiPerformanceReport": { note: "결과가 파일 — 화면의 내보내기 버튼으로", reason: "file_out" },
  "src/actions/ai-performance.ts#exportAiPerformanceWorkbook": { note: "결과가 파일 — 화면의 내보내기 버튼으로", reason: "file_out" },

  // src/actions/ai-setup.ts
  "src/actions/ai-setup.ts#estimatePastConversations": { note: "가져오기 시작 창의 예상 금액 · 한도 어림 — 시작은 화면에서", reason: "screen_only" },
  "src/actions/ai-setup.ts#getAiSettingsPage": { note: "ai_settings_status 가 같은 본체를 읽는다 — 서명 · 동의한 사람 이름은 빼고", reason: "replaced" },
  "src/actions/ai-setup.ts#getAiSetupState": { note: "ai_settings_status 가 상태 · 동의 · 세팅 단계를 준다", reason: "replaced" },
  "src/actions/ai-setup.ts#getAiTestQuestions": { note: "시험 창에 띄울 손님 질문 원문", reason: "screen_only" },
  "src/actions/ai-setup.ts#getPastConversationImport": { note: "ai_settings_status 가 대시보드에서 같은 본체를 읽는다", reason: "replaced" },
  "src/actions/ai-setup.ts#askAiTest": { note: "유라가 유라를 시험할 일이 없음", reason: "screen_only" },
  "src/actions/ai-setup.ts#finishAiSetup": { note: "유라가 자기 설정을 바꾸지 않는다", reason: "forbidden" },
  "src/actions/ai-setup.ts#revokeAiConsent": { note: "법적 동의는 사람이 직접", reason: "forbidden" },
  "src/actions/ai-setup.ts#saveAiSetupProfile": { note: "유라가 자기 설정을 바꾸지 않는다", reason: "forbidden" },
  "src/actions/ai-setup.ts#setAiSetupStep": { note: "유라가 자기 설정을 바꾸지 않는다", reason: "forbidden" },
  "src/actions/ai-setup.ts#signAiConsents": { note: "법적 동의는 사람이 직접", reason: "forbidden" },

  // src/actions/ai-auto-reply.ts
  "src/actions/ai-auto-reply.ts#getAutoReplyView": { note: "auto_reply_status 가 같은 본체(loadAutoReplyView)를 읽는다 — 인계 낱말 · 안내 문구는 빼고", reason: "replaced" },
  "src/actions/ai-auto-reply.ts#listAutoReplyComparisons": { note: "손님 글 · 직원 답 · AI 답 원문이 줄마다 실린다 — 주제별 점수는 auto_reply_status 가 준다", reason: "screen_only" },
  "src/actions/ai-auto-reply.ts#listConversationAutoReply": { note: "대화 옆의 답 본문 — 대화마다의 AI 상태는 conversation_ai_state 가 준다", reason: "screen_only" },
  "src/actions/ai-auto-reply.ts#listWaitingAutoReplies": { note: "auto_reply_status 가 같은 조건으로 수만 센다(본체는 300줄에서 잘린다)", reason: "replaced" },
  "src/actions/ai-auto-reply.ts#translateAutoReplyComparisons": { note: "비교 화면의 번역 보기 — 유라는 스스로 옮겨 말한다", reason: "screen_only" },

  // src/actions/beds24-connection.ts
  "src/actions/beds24-connection.ts#connectBeds24WithInviteCode": { note: "화면은 src/actions/beds24-integration.ts 의 같은 일을 부른다(얇은 감싸기) — 유라 판정은 그쪽 줄에 둔다", reason: "replaced" },
  "src/actions/beds24-connection.ts#reconnectBeds24WithInviteCode": { note: "화면은 src/actions/beds24-integration.ts 의 같은 일을 부른다(얇은 감싸기) — 유라 판정은 그쪽 줄에 둔다", reason: "replaced" },
  "src/actions/beds24-connection.ts#setGuestMessagesFallbackToPrimary": { note: "화면은 src/actions/beds24-integration.ts 의 같은 일을 부른다(얇은 감싸기) — 유라 판정은 그쪽 줄에 둔다", reason: "replaced" },

  // src/actions/beds24-credit.ts
  "src/actions/beds24-credit.ts#loadBeds24CreditCalls": { note: "호출 한 건마다 직원 이름이 실린다 — 합계는 connection_usage", reason: "screen_only" },
  "src/actions/beds24-credit.ts#loadBeds24CreditDetail": { note: "connection_usage 가 같은 본체를 읽는다 — 직원 이름은 빼고", reason: "replaced" },
  "src/actions/beds24-credit.ts#loadBeds24CreditSummary": { note: "connection_usage 가 남은 양 · 오늘 합계까지 준다", reason: "replaced" },

  // src/actions/beds24-integration.ts
  "src/actions/beds24-integration.ts#getBeds24IntegrationStatus": { note: "integration_status 가 같은 본체를 읽는다 — 숙소 번호 · 비밀값 끝자리는 빼고", reason: "replaced" },
  "src/actions/beds24-integration.ts#connectBeds24": { note: "초대 코드가 입력 — 비밀값이 대화에 실린다", reason: "secret" },
  "src/actions/beds24-integration.ts#disconnectBeds24Connection": { note: "연결이 끊겨 예약 · 손님 메시지 동기화가 멈춘다 — 받는 곳 연결 끊기와 같은 판정(51c §5-7)", reason: "forbidden" },
  "src/actions/beds24-integration.ts#issueBeds24WebhookSecretAction": { note: "웹훅 비밀값이 결과로 나온다 — 화면에서만", reason: "secret" },
  "src/actions/beds24-integration.ts#reconnectBeds24": { note: "초대 코드가 입력 — 비밀값이 대화에 실린다", reason: "secret" },

  // src/actions/checkin/calls.ts
  "src/actions/checkin/calls.ts#acceptStaffCall": { note: "통화는 화면에서", reason: "screen_only" },
  "src/actions/checkin/calls.ts#endStaffCall": { note: "통화는 화면에서", reason: "screen_only" },
  "src/actions/checkin/calls.ts#getStaffCallStatus": { note: "통화는 화면에서", reason: "screen_only" },
  "src/actions/checkin/calls.ts#getStaffCallStay": { note: "통화는 화면에서", reason: "screen_only" },

  // src/actions/checkin/devices.ts
  "src/actions/checkin/devices.ts#issueCheckinEnrollmentCode": { note: "등록 코드가 대화에 남음", reason: "secret" },
  "src/actions/checkin/devices.ts#revokeCheckinDevice": { note: "높음이지만 열지 않고 화면에서만(51c §9 질문 4) — 현장 기기가 멈춤", reason: "screen_only" },

  // src/actions/checkin/settings.ts
  "src/actions/checkin/settings.ts#getCheckinStaffCallSetting": { note: "checkin_settings 가 건물마다 함께 보여 준다", reason: "replaced" },

  // src/actions/checkin/stays.ts
  "src/actions/checkin/stays.ts#markCheckinStayVerified": { note: "높음이지만 열지 않고 화면에서만(51c §9 질문 4) — 본인 확인은 법으로 남기는 기록 — 사람이 서류를 본 뒤여야 함(§9 질문 4)", reason: "screen_only" },
  "src/actions/checkin/stays.ts#openCheckinDocument": { note: "여권 사진 · 체크인 코드", reason: "secret" },
  "src/actions/checkin/stays.ts#revealCheckinCode": { note: "여권 사진 · 체크인 코드", reason: "secret" },

  // src/actions/complaints.ts
  "src/actions/complaints.ts#deleteComplaintAction": { note: "높음이지만 열지 않고 화면에서만(51c §9 질문 4) — 바로 지워짐", reason: "screen_only" },
  "src/actions/complaints.ts#deleteComplaintCommentAction": { note: "높음이지만 열지 않고 화면에서만(51c §9 질문 4) — 바로 지워짐", reason: "screen_only" },
  "src/actions/complaints.ts#translateReviewPartAction": { note: "유라가 직접 번역. 가드가 넓다(§5-4)", reason: "screen_only" },
  "src/actions/complaints.ts#uploadComplaintCommentImageAction": { note: "사진 · 파일이 입력 — 화면에서만", reason: "file_in" },
  "src/actions/complaints.ts#uploadComplaintImageAction": { note: "사진 · 파일이 입력 — 화면에서만", reason: "file_in" },

  // src/actions/guest-message-candidates.ts
  "src/actions/guest-message-candidates.ts#markGuestInfoCandidatesSaved": { note: "화면 흐름용", reason: "screen_only" },

  // src/actions/guest-message-tasks.ts
  "src/actions/guest-message-tasks.ts#getGuestMessageLinkForTarget": { note: "수리 · 분실물 · 불만 한 건 도구가 이어진 대화를 직접 읽는다(Y5-5) — 이 액션은 읽기 실패를 「없음」으로 돌려줘서 쓰지 않는다", reason: "replaced" },
  "src/actions/guest-message-tasks.ts#getTaskFormContext": { note: "할 일 만들기 양식 채우기용 — 화면에서만", reason: "screen_only" },

  // src/actions/guest-messages-access-codes.ts
  "src/actions/guest-messages-access-codes.ts#getConversationAccessCodes": { note: "출입 번호", reason: "secret" },

  // src/actions/guest-messages-backfill.ts
  "src/actions/guest-messages-backfill.ts#getGuestMessageBackfillStatus": { note: "지난 메시지 가져오기 진행 표시용 — 화면에서만", reason: "screen_only" },

  // src/actions/guest-messages-assist.ts
  "src/actions/guest-messages-assist.ts#getReplyAssist": { note: "열기만 해도 바깥 모델 비용이 들고 DB 에 적는다 — 읽기 도구가 될 수 없다(51c Y5-4b)", reason: "screen_only" },

  // src/actions/guest-messages-compose.ts
  "src/actions/guest-messages-compose.ts#getComposerInserts": { note: "실제 출입 번호를 꺼내고 감사 기록이 남는다 — 정해 둔 문구는 saved_replies 도구가 답한다(51c Y5-4b)", reason: "secret" },

  // src/actions/guest-messages.ts
  "src/actions/guest-messages.ts#getGuestConversation": { note: "유라는 같은 본체를 코드 보기를 끄고 직접 읽음 — 이 액션은 어드민에게 가리지 않은 글을 줌(51c Y5-4a)", reason: "replaced" },
  "src/actions/guest-messages.ts#getGuestConversationRows": { note: "화면 다시 그리기용", reason: "screen_only" },
  "src/actions/guest-messages.ts#listGuestConversations": { note: "유라는 같은 본체를 코드 보기를 끄고 직접 읽음 — 이 액션은 어드민에게 가리지 않은 글을 줌(51c Y5-4a)", reason: "replaced" },
  "src/actions/guest-messages.ts#listMoreGuestConversations": { note: "끝난 대화 더 보기 — 유라는 처음 묶음만 읽고 더 있음을 알림(51c Y5-4a)", reason: "replaced" },
  "src/actions/guest-messages.ts#prepareGuestReplyPhotoUpload": { note: "사진 · 파일이 입력 — 화면에서만", reason: "file_in" },
  "src/actions/guest-messages.ts#previewReplyTranslation": { note: "유라가 직접 번역하므로 필요 없음(번역 비용만 듦)", reason: "screen_only" },
  "src/actions/guest-messages.ts#searchGuestConversations": { note: "유라는 같은 본체를 코드 보기를 끄고 직접 읽음 — 이 액션은 어드민에게 가리지 않은 글을 줌(51c Y5-4a)", reason: "replaced" },
  "src/actions/guest-messages.ts#translateGuestMessage": { note: "유라가 직접 번역하므로 필요 없음(번역 비용만 듦)", reason: "screen_only" },

  // src/actions/knowledge-base.ts
  "src/actions/knowledge-base.ts#createDefaultKnowledgeTopics": { note: "처음 설정용", reason: "screen_only" },
  "src/actions/knowledge-base.ts#deleteKnowledgeItem": { note: "높음이지만 열지 않고 화면에서만(51c §9 질문 4) — 바로 지워짐(:568)", reason: "screen_only" },
  "src/actions/knowledge-base.ts#getHandoffKbSuggestion": { note: "넘긴 일을 닫을 때 지식 후보 양식을 채우는 값 — 화면에서만(51c Y5-4b)", reason: "screen_only" },
  "src/actions/knowledge-base.ts#translatePastReplies": { note: "검토 패널의 근거 답장 번역 — 유라는 스스로 옮겨 말한다", reason: "screen_only" },

  // src/actions/knowledge-gaps.ts
  "src/actions/knowledge-gaps.ts#translateKnowledgeGapQuestions": { note: "답변 필요 화면의 번역 보기 — 유라는 스스로 옮겨 말한다", reason: "screen_only" },

  // src/actions/knowledge-equipment.ts
  "src/actions/knowledge-equipment.ts#deleteEquipmentKind": { note: "높음이지만 열지 않고 화면에서만(51c §9 질문 4) — 설비와 값이 바로 지워짐", reason: "screen_only" },

  // src/actions/knowledge-reference.ts
  "src/actions/knowledge-reference.ts#createReferenceUploadUrl": { note: "파일 올리기", reason: "file_in" },
  "src/actions/knowledge-reference.ts#deleteReferenceSource": { note: "높음이지만 열지 않고 화면에서만(51c §9 질문 4) — 파일 · 조각까지 바로 지워짐", reason: "screen_only" },
  "src/actions/knowledge-reference.ts#finalizeReferenceUpload": { note: "파일 올리기", reason: "file_in" },

  // src/actions/member-tier.ts
  "src/actions/member-tier.ts#changeMemberTier": { note: "유라가 권한을 올려 주는 길이 됨", reason: "forbidden" },

  // src/actions/notification-channels.ts
  "src/actions/notification-channels.ts#loadNotificationChannelSettings": { note: "notification_channels 가 같은 규칙으로 읽는다 — 본체는 건물 · 셀프 체크인 읽기 실패를 삼킨다", reason: "replaced" },

  // src/actions/notification-settings.ts
  "src/actions/notification-settings.ts#acknowledgeNotificationIncident": { note: "「내가 봤다」는 사람이 실제로 본 것이어야 함", reason: "forbidden" },
  "src/actions/notification-settings.ts#saveNotificationOffHoursRecipients": { note: "높음이지만 열지 않고 화면에서만(51c §9 질문 4) — 밤에 체크인 급한 호출이 누구에게 가는가", reason: "screen_only" },

  // src/actions/notification-webhooks.ts
  "src/actions/notification-webhooks.ts#listNotificationWebhookDeliveries": { note: "webhook_delivery_status 가 7일 합계와 까닭 종류를 준다 — 한 건씩은 화면에서", reason: "replaced" },
  "src/actions/notification-webhooks.ts#loadNotificationWebhooks": { note: "notification_channels · webhook_delivery_status 가 나눠 준다 — 주소 · 비밀값 끝자리는 빼고", reason: "replaced" },

  // src/actions/notifications.ts
  "src/actions/notifications.ts#getNotificationBadge": { note: "my_notifications 가 같은 본체(countUnreadNotifications)로 안 읽은 수를 준다", reason: "replaced" },
  "src/actions/notifications.ts#getNotificationFollowId": { note: "「따라가기」 되돌리기용 줄 id — 화면 보조", reason: "screen_only" },
  "src/actions/notifications.ts#getNotificationIncident": { note: "입력이 급한 알림 한 줄의 사건 id — 그 줄을 연 화면이 맡기 단추를 다시 그리는 보조다(my_notifications 는 이 id 를 주지 않는다). 읽기 실패를 「사건 없음」(null)으로 돌려줘 답에 쓸 수도 없다", reason: "screen_only" },
  "src/actions/notifications.ts#loadOlderNotifications": { note: "my_notifications 가 같은 본체(listNotificationsForUser)를 쓴다 — 화면의 「더 보기」", reason: "replaced" },

  // src/actions/ops-automation.ts
  "src/actions/ops-automation.ts#loadAssigneeBoard": { note: "청소 명단에 적을 담당 이름표 — 입력 칸을 채우는 화면 보조", reason: "screen_only" },
  "src/actions/ops-automation.ts#loadAutomationLive": { note: "automation_status 가 나눠 읽는다 — 본체는 실행 기록 읽기 실패를 빈 목록으로 삼키고 봇 토큰을 푼다", reason: "replaced" },
  "src/actions/ops-automation.ts#loadAutomationRunMessage": { note: "보낸 글 원문 — 손님 · 직원 이름이 실린다", reason: "screen_only" },
  "src/actions/ops-automation.ts#previewAutomationMessage": { note: "보낼 글 미리 보기 — 손님 · 직원 이름이 실린다", reason: "screen_only" },

  // src/actions/ops-calendar-search.ts
  "src/actions/ops-calendar-search.ts#loadOpsReservationPlacement": { note: "예약이 놓인 줄을 찾는 화면용 읽기 — 유라는 reservation_detail 로 답하고, reservation_move_targets 의 읽기가 안에서 부른다", reason: "replaced" },

  // src/actions/ops-calendar.ts
  "src/actions/ops-calendar.ts#loadOpsSalesSummary": { note: "핵심 묶음의 sales_summary 가 같은 본체(getOpsSalesSummary)를 읽는다", reason: "replaced" },
  "src/actions/ops-calendar.ts#loadReservationMoveMonth": { note: "모바일 옮기기 달력의 막힌 날 칠하기용 — 옮길 수 있는지는 reservation_move_targets 가 날짜를 받아 답한다", reason: "screen_only" },
  "src/actions/ops-calendar.ts#submitReservationCancel": { note: "높음이지만 열지 않고 화면에서만(51c §9 질문 4) — 되돌리기 없음. Y7 에서도 맨 마지막(§9 질문 4)", reason: "screen_only" },

  // src/actions/orders.ts
  "src/actions/orders.ts#canCurrentUserProcessOrders": { note: "주문 화면의 처리 단추를 보일지 정하는 화면 보조 — 주문 읽기는 회사 사람 누구나라 읽기 도구(Y5-5)의 문에는 쓰지 않는다. 처리 권한은 쓰기 도구(Y6)가 액션 안에서 다시 본다", reason: "screen_only" },

  // src/actions/organization-switch.ts
  "src/actions/organization-switch.ts#switchOrganization": { note: "대화 도중 회사가 바뀌면 다음 도구가 다른 회사로 감", reason: "forbidden" },

  // src/actions/payroll-approval.ts
  "src/actions/payroll-approval.ts#approvePayroll": { note: "결재는 그 사람 본인이 하는 일", reason: "forbidden" },
  "src/actions/payroll-approval.ts#undoPayrollApproval": { note: "결재는 그 사람 본인이 하는 일", reason: "forbidden" },

  // src/actions/payroll-bank.ts
  "src/actions/payroll-bank.ts#confirmMemberBank": { note: "계좌 번호가 대화에 남음 · 급여 보낼 곳이 바뀜", reason: "forbidden" },
  "src/actions/payroll-bank.ts#getMemberBank": { note: "계좌 번호가 대화에 남음 · 급여 보낼 곳이 바뀜", reason: "forbidden" },
  "src/actions/payroll-bank.ts#saveMemberBank": { note: "계좌 번호가 대화에 남음 · 급여 보낼 곳이 바뀜", reason: "forbidden" },

  // src/actions/payroll-exports.ts
  "src/actions/payroll-exports.ts#exportPayrollBookReport": { note: "모두의 급여가 파일로 나감 — 화면 링크만", reason: "forbidden" },
  "src/actions/payroll-exports.ts#exportPayrollBookWorkbook": { note: "모두의 급여가 파일로 나감 — 화면 링크만", reason: "forbidden" },
  "src/actions/payroll-exports.ts#exportPayslipsReport": { note: "모두의 급여가 파일로 나감 — 화면 링크만", reason: "forbidden" },
  "src/actions/payroll-exports.ts#exportPayslipsWorkbook": { note: "모두의 급여가 파일로 나감 — 화면 링크만", reason: "forbidden" },
  "src/actions/payroll-exports.ts#exportTaxAccountantReport": { note: "모두의 급여가 파일로 나감 — 화면 링크만", reason: "forbidden" },
  "src/actions/payroll-exports.ts#exportTaxAccountantWorkbook": { note: "모두의 급여가 파일로 나감 — 화면 링크만", reason: "forbidden" },

  // src/actions/push-subscriptions.ts
  "src/actions/push-subscriptions.ts#getPushSubscriptionState": { note: "브라우저 · 기기 값이 입력", reason: "screen_only" },
  "src/actions/push-subscriptions.ts#listPushDevices": { note: "「이 기기」 판정에 브라우저의 받는 주소가 입력으로 든다. 결과에 주소 · 토큰은 없지만 기기 id · 브라우저 정보가 있고, 브라우저 구독만 있어 앱 기기가 빠진다 — 「내 기기 목록」 으로 답하면 틀린다. 기기 관리는 알림 설정 화면에서", reason: "screen_only" },
  "src/actions/push-subscriptions.ts#removePushDevice": { note: "브라우저 · 기기 값이 입력", reason: "screen_only" },
  "src/actions/push-subscriptions.ts#removePushSubscription": { note: "브라우저 · 기기 값이 입력", reason: "screen_only" },
  "src/actions/push-subscriptions.ts#savePushSubscription": { note: "브라우저 · 기기 값이 입력", reason: "screen_only" },
  "src/actions/push-subscriptions.ts#updatePushDevice": { note: "브라우저 · 기기 값이 입력", reason: "screen_only" },

  // src/actions/reservation-messages.ts
  "src/actions/reservation-messages.ts#loadReservationMessages": { note: "예약 → 대화 찾기에만 쓰고(guest_conversation 의 reservationId) 글은 코드 보기를 끈 본체로 다시 읽음(51c Y5-4a)", reason: "replaced" },

  // src/actions/request-delete.ts
  "src/actions/request-delete.ts#deleteLostItem": { note: "높음이지만 열지 않고 화면에서만(51c §9 질문 4) — 기록 + 사진까지 바로 지워짐", reason: "screen_only" },
  "src/actions/request-delete.ts#deleteMaintenanceReport": { note: "높음이지만 열지 않고 화면에서만(51c §9 질문 4) — 기록 + 사진까지 바로 지워짐", reason: "screen_only" },
  "src/actions/request-delete.ts#deleteOrderRequest": { note: "높음이지만 열지 않고 화면에서만(51c §9 질문 4) — 기록 + 사진까지 바로 지워짐", reason: "screen_only" },

  // src/actions/room-access-codes.ts
  "src/actions/room-access-codes.ts#deleteRoomAccessCode": { note: "높음이지만 열지 않고 화면에서만(51c §9 질문 4) — 바로 지워짐", reason: "screen_only" },
  "src/actions/room-access-codes.ts#revealRoomAccessCode": { note: "번호를 채팅에 치거나 보이게 됨", reason: "secret" },
  "src/actions/room-access-codes.ts#saveRoomAccessCode": { note: "번호를 채팅에 치거나 보이게 됨", reason: "secret" },

  // src/actions/slack-integration.ts
  "src/actions/slack-integration.ts#getSlackIntegrationStatus": { note: "integration_status · notification_channels 가 같은 본체를 읽는다", reason: "replaced" },
  "src/actions/slack-integration.ts#listSlackChannels": { note: "Slack 에 실제로 물어보는 채널 고르기 목록 — 바깥 호출", reason: "screen_only" },
  "src/actions/slack-integration.ts#disconnectSlack": { note: "비밀값이 대화에 실림 · 모든 Slack 알림이 멈춤", reason: "forbidden" },
  "src/actions/slack-integration.ts#saveSlackWebhook": { note: "비밀값이 대화에 실림 · 모든 Slack 알림이 멈춤", reason: "forbidden" },

  // src/actions/staff-documents.ts
  "src/actions/staff-documents.ts#discardStaffIdUpload": { note: "사진 · 파일이 입력 — 화면에서만", reason: "file_in" },
  "src/actions/staff-documents.ts#prepareStaffIdUpload": { note: "사진 · 파일이 입력 — 화면에서만", reason: "file_in" },
  "src/actions/staff-documents.ts#saveStaffIdDocumentByAdmin": { note: "절대 하지 않는 것(51c §5-7)", reason: "forbidden" },

  // src/actions/support-access.ts
  "src/actions/support-access.ts#decideSupportAccess": { note: "바깥 사람에게 회사 데이터를 여는 결정", reason: "forbidden" },

  // src/actions/task-context.ts
  "src/actions/task-context.ts#fetchPickerBuildings": { note: "할 일 만들기 창의 건물 고르개", reason: "screen_only" },
  "src/actions/task-context.ts#fetchPickerRooms": { note: "할 일 만들기 창의 객실 고르개", reason: "screen_only" },
  "src/actions/task-context.ts#fetchRoomReservations": { note: "세션만 보고 서비스 키로 예약을 읽는다(확인함). 유라는 권한을 보는 `find_reservations` 를 쓴다(§5-4)", reason: "replaced" },
  "src/actions/task-context.ts#searchReservations": { note: "세션만 보고 서비스 키로 예약을 읽는다(확인함). 유라는 권한을 보는 `find_reservations` 를 쓴다(§5-4)", reason: "replaced" },

  // src/actions/task-report-schedule.ts
  "src/actions/task-report-schedule.ts#getReportSchedule": { note: "하루치만 본다 — 유라는 `my_report_schedule` 로 날짜마다 본다. 읽기 실패를 「예약 없음」 으로 삼킨다(Y5-6b-2)", reason: "replaced" },

  // src/actions/users.ts
  "src/actions/users.ts#deleteMember": { note: "로그인 막기 · 계정까지 지워짐", reason: "forbidden" },
  "src/actions/users.ts#setMemberStatus": { note: "로그인 막기 · 계정까지 지워짐", reason: "forbidden" },

  // src/actions/yura-actions.ts
  "src/actions/yura-actions.ts#cancelYuraCardAction": { note: "확인 카드의 버튼 — 사람만 누른다. 모델이 스스로 확인할 수 없다", reason: "forbidden" },
  "src/actions/yura-actions.ts#getYuraBundleLevelsAction": { note: "유라의 회사 스위치 — 설정 화면에서", reason: "forbidden" },
  "src/actions/yura-actions.ts#recheckYuraCardAction": { note: "확인 카드의 버튼 — 사람만 누른다. 모델이 스스로 확인할 수 없다", reason: "forbidden" },
  "src/actions/yura-actions.ts#reviewYuraCardAction": { note: "확인 카드의 버튼 — 사람만 누른다. 모델이 스스로 확인할 수 없다", reason: "forbidden" },
  "src/actions/yura-actions.ts#runYuraCardAction": { note: "확인 카드의 버튼 — 사람만 누른다. 모델이 스스로 확인할 수 없다", reason: "forbidden" },
  "src/actions/yura-actions.ts#setYuraBundleLevelAction": { note: "유라가 자기 설정을 바꾸지 않는다", reason: "forbidden" },
  "src/actions/yura-actions.ts#undoYuraCardAction": { note: "확인 카드의 버튼 — 사람만 누른다. 모델이 스스로 확인할 수 없다", reason: "forbidden" },

  // src/actions/yura-chat.ts
  "src/actions/yura-chat.ts#deleteYuraConversationAction": { note: "유라가 자기 기록을 스스로 지우지 않는다 — 화면에서", reason: "forbidden" },
  "src/actions/yura-chat.ts#deleteYuraMemoryAction": { note: "유라가 자기 기록을 스스로 지우지 않는다 — 화면에서", reason: "forbidden" },
  "src/actions/yura-chat.ts#setYuraMemoryEnabledAction": { note: "유라가 자기 설정을 바꾸지 않는다", reason: "forbidden" },

  // src/app/account/actions.ts
  "src/app/account/actions.ts#deleteAccount": { note: "되돌릴 수 없음", reason: "forbidden" },

  // src/app/account/id-card/actions.ts
  "src/app/account/id-card/actions.ts#readIdCard": { note: "재류카드 — 사진 + 개인 정보 + 실물과 맞춰 보기", reason: "forbidden" },
  "src/app/account/id-card/actions.ts#reviewIdDocument": { note: "재류카드 — 사진 + 개인 정보 + 실물과 맞춰 보기", reason: "forbidden" },
  "src/app/account/id-card/actions.ts#submitIdCard": { note: "재류카드 — 사진 + 개인 정보 + 실물과 맞춰 보기", reason: "forbidden" },

  // src/app/account/id-card/print/actions.ts
  "src/app/account/id-card/print/actions.ts#recordIdDocumentPrint": { note: "화면 보조 — 유라가 부를 일이 없다", reason: "screen_only" },

  // src/app/admin/announcements/actions.ts
  "src/app/admin/announcements/actions.ts#cleanupAnnouncementImagePaths": { note: "화면 보조 — 유라가 부를 일이 없다", reason: "screen_only" },
  "src/app/admin/announcements/actions.ts#countAnnouncementRecipients": { note: "공지 작성 폼의 받는 사람 수 미리 보기 — 화면 보조", reason: "screen_only" },
  "src/app/admin/announcements/actions.ts#deleteAnnouncement": { note: "위 콘솔 액션", reason: "replaced" },
  "src/app/admin/announcements/actions.ts#deleteAnnouncementConsole": { note: "높음이지만 열지 않고 화면에서만(51c §9 질문 4) — 사진까지 바로 지워짐", reason: "screen_only" },

  // src/app/admin/attendance/actions.ts
  "src/app/admin/attendance/actions.ts#exportAttendanceWagesReport": { note: "결과가 파일 — 화면의 내보내기 버튼으로", reason: "file_out" },
  "src/app/admin/attendance/actions.ts#exportAttendanceWagesWorkbook": { note: "결과가 파일 — 화면의 내보내기 버튼으로", reason: "file_out" },
  "src/app/admin/attendance/actions.ts#exportMonthlyPayrollReport": { note: "급여 금액이 파일로 나감", reason: "file_out" },
  "src/app/admin/attendance/actions.ts#exportMonthlyPayrollWorkbook": { note: "급여 금액이 파일로 나감", reason: "file_out" },
  "src/app/admin/attendance/actions.ts#exportMonthlyTransportReport": { note: "결과가 파일 — 화면의 내보내기 버튼으로", reason: "file_out" },
  "src/app/admin/attendance/actions.ts#exportMonthlyTransportWorkbook": { note: "결과가 파일 — 화면의 내보내기 버튼으로", reason: "file_out" },
  "src/app/admin/attendance/actions.ts#exportUserPayrollReport": { note: "급여 금액이 파일로 나감", reason: "file_out" },
  "src/app/admin/attendance/actions.ts#exportUserPayrollWorkbook": { note: "급여 금액이 파일로 나감", reason: "file_out" },
  "src/app/admin/attendance/actions.ts#refreshAdminTransportReceiptUrlsAction": { note: "화면 보조 — 유라가 부를 일이 없다", reason: "screen_only" },

  // src/app/admin/attendance/leave/actions.ts
  "src/app/admin/attendance/leave/actions.ts#exportLeaveBalanceReport": { note: "결과가 파일 — 화면의 내보내기 버튼으로", reason: "file_out" },
  "src/app/admin/attendance/leave/actions.ts#exportLeaveBalanceWorkbook": { note: "결과가 파일 — 화면의 내보내기 버튼으로", reason: "file_out" },
  "src/app/admin/attendance/leave/actions.ts#exportLeaveLedgerReport": { note: "결과가 파일 — 화면의 내보내기 버튼으로", reason: "file_out" },
  "src/app/admin/attendance/leave/actions.ts#exportLeaveLedgerWorkbook": { note: "결과가 파일 — 화면의 내보내기 버튼으로", reason: "file_out" },

  // src/app/admin/attendance/leave/detail-actions.ts
  "src/app/admin/attendance/leave/detail-actions.ts#loadApplicantLeaveSummary": { note: "휴가 신청 창의 잔여 미리 보기 — `staff_leave_balances` 가 화면의 직원별 잔여(`listAdminLeaveBalances`)로 답한다", reason: "replaced" },
  "src/app/admin/attendance/leave/detail-actions.ts#loadLeaveApprovalDetail": { note: "권한 없음과 없는 신청을 똑같이 null 로 준다 — `leave_approval_request` 가 권한을 먼저 보고 같은 본체(`getAdminLeaveApprovalDetail`)를 부른다", reason: "replaced" },

  // src/app/admin/attendance/roster/actions.ts
  "src/app/admin/attendance/roster/actions.ts#loadAdminAttendanceRoster": { note: "범위 밖 날짜를 조용히 오늘로 바꾼다 — `staff_attendance_roster` 가 거절한 뒤 같은 본체(`getAttendanceRoster`)를 부른다", reason: "replaced" },

  // src/app/admin/cleaning-assign/actions.ts
  "src/app/admin/cleaning-assign/actions.ts#answerTraineeCheck": { note: "입력이 복잡한 화면 전용", reason: "screen_only" },
  "src/app/admin/cleaning-assign/actions.ts#saveAssignRules": { note: "입력이 복잡한 화면 전용", reason: "screen_only" },

  // src/app/admin/cleaning-assign/compare/actions.ts
  "src/app/admin/cleaning-assign/compare/actions.ts#exportCompareReport": { note: "결과가 파일 — 화면의 내보내기 버튼으로", reason: "file_out" },
  "src/app/admin/cleaning-assign/compare/actions.ts#exportCompareWorkbook": { note: "결과가 파일 — 화면의 내보내기 버튼으로", reason: "file_out" },

  // src/app/admin/cleaning-assign/work-condition-actions.ts
  "src/app/admin/cleaning-assign/work-condition-actions.ts#deleteSiteWorkConditions": { note: "높음이지만 열지 않고 화면에서만(51c §9 질문 4) — 바로 지워짐", reason: "screen_only" },

  // src/app/admin/cleaning/actions.ts
  "src/app/admin/cleaning/actions.ts#exportCleaningHistoryReport": { note: "결과가 파일 — 화면의 내보내기 버튼으로", reason: "file_out" },
  "src/app/admin/cleaning/actions.ts#fetchAdminCleaningHistory": { note: "유라는 `cleaning_records` 가 같은 본체(getAdminCleaningHistory)를 직접 읽는다 — 이 액션의 가드는 권한이 없으면 화면을 옮겨 버려(redirect) 도구에서 부를 수 없다", reason: "replaced" },
  "src/app/admin/cleaning/actions.ts#exportCleaningHistoryWorkbook": { note: "결과가 파일 — 화면의 내보내기 버튼으로", reason: "file_out" },

  // src/app/admin/complaints/actions.ts
  "src/app/admin/complaints/actions.ts#translateReviewAction": { note: "유라가 직접 번역. 가드가 넓다(§5-4)", reason: "screen_only" },
  "src/app/admin/complaints/actions.ts#uploadManualComplaintImageAction": { note: "사진 · 파일이 입력 — 화면에서만", reason: "file_in" },

  // src/app/admin/complaints/export-actions.ts
  "src/app/admin/complaints/export-actions.ts#exportComplaintsReport": { note: "결과가 파일 — 화면의 내보내기 버튼으로", reason: "file_out" },
  "src/app/admin/complaints/export-actions.ts#exportComplaintsWorkbook": { note: "결과가 파일 — 화면의 내보내기 버튼으로", reason: "file_out" },

  // src/app/admin/linen-return/actions.ts
  "src/app/admin/linen-return/actions.ts#deleteAdminLinenRecord": { note: "높음이지만 열지 않고 화면에서만(51c §9 질문 4) — 바로 지워짐", reason: "screen_only" },
  "src/app/admin/linen-return/actions.ts#exportLinenReturnReport": { note: "결과가 파일 — 화면의 내보내기 버튼으로", reason: "file_out" },
  "src/app/admin/linen-return/actions.ts#exportLinenReturnWorkbook": { note: "결과가 파일 — 화면의 내보내기 버튼으로", reason: "file_out" },

  // src/app/admin/lost-found/actions.ts
  "src/app/admin/lost-found/actions.ts#deleteLostItemById": { note: "높음이지만 열지 않고 화면에서만(51c §9 질문 4) — 되돌릴 수 없다", reason: "screen_only" },

  // src/app/admin/maintenance/actions.ts
  "src/app/admin/maintenance/actions.ts#deleteMaintenanceReportById": { note: "높음이지만 열지 않고 화면에서만(51c §9 질문 4) — 아래 §4-20 과 같은 일", reason: "screen_only" },

  // src/app/admin/messages/actions.ts
  "src/app/admin/messages/actions.ts#deleteSavedReplyAction": { note: "높음이지만 열지 않고 화면에서만(51c §9 질문 4) — 바로 지워짐", reason: "screen_only" },
  "src/app/admin/messages/actions.ts#reorderSavedRepliesAction": { note: "끌어서 순서 바꾸기", reason: "screen_only" },

  // src/app/admin/messages/auto-actions.ts
  "src/app/admin/messages/auto-actions.ts#deleteAutoRuleAction": { note: "높음이지만 열지 않고 화면에서만(51c §9 질문 4) — 이후 손님에게 자동으로 나가는 것이 바뀜", reason: "screen_only" },
  "src/app/admin/messages/auto-actions.ts#getAutoRunsByIdsAction": { note: "화면 다시 그리기용", reason: "screen_only" },
  "src/app/admin/messages/auto-actions.ts#previewAutoRuleAction": { note: "저장 전 미리보기(양식 입력이 인자) — 화면에서만", reason: "screen_only" },

  // src/app/admin/notification-actions.ts
  "src/app/admin/notification-actions.ts#getAdminNotifications": { note: "my_notifications 가 같은 본체(listNotificationsForUser)를 쓴다 — PC 알림 패널 다시 읽기", reason: "replaced" },

  // src/app/admin/ops/countries/actions.ts
  "src/app/admin/ops/countries/actions.ts#exportOpsCountriesReport": { note: "유라는 읽기 함수 `getOpsCountriesData` 를 쓴다", reason: "file_out" },
  "src/app/admin/ops/countries/actions.ts#exportOpsCountriesWorkbook": { note: "유라는 읽기 함수 `getOpsCountriesData` 를 쓴다", reason: "file_out" },

  // src/app/admin/ops/occupancy/actions.ts
  "src/app/admin/ops/occupancy/actions.ts#exportOpsOccupancyReport": { note: "〃", reason: "file_out" },
  "src/app/admin/ops/occupancy/actions.ts#exportOpsOccupancyWorkbook": { note: "〃", reason: "file_out" },

  // src/app/admin/ops/revenue/actions.ts
  "src/app/admin/ops/revenue/actions.ts#exportOpsRevenueReport": { note: "`getOpsRevenueData`", reason: "file_out" },
  "src/app/admin/ops/revenue/actions.ts#exportOpsRevenueWorkbook": { note: "`getOpsRevenueData`", reason: "file_out" },

  // src/app/admin/ops/revenue/compare/actions.ts
  "src/app/admin/ops/revenue/compare/actions.ts#exportOpsCompareReport": { note: "`getOpsRevenueCompareData`", reason: "file_out" },
  "src/app/admin/ops/revenue/compare/actions.ts#exportOpsCompareWorkbook": { note: "`getOpsRevenueCompareData`", reason: "file_out" },

  // src/app/admin/ops/room-links/actions.ts
  "src/app/admin/ops/room-links/actions.ts#deleteManualBuilding": { note: "높음이지만 열지 않고 화면에서만(51c §9 질문 4) — 바로 지워짐. 건물은 방 · 링크까지 같이", reason: "screen_only" },
  "src/app/admin/ops/room-links/actions.ts#deleteManualRoom": { note: "높음이지만 열지 않고 화면에서만(51c §9 질문 4) — 바로 지워짐. 건물은 방 · 링크까지 같이", reason: "screen_only" },

  // src/app/admin/orders/actions.ts
  "src/app/admin/orders/actions.ts#exportOrdersReport": { note: "결과가 파일 — 화면의 내보내기 버튼으로", reason: "file_out" },
  "src/app/admin/orders/actions.ts#exportOrdersWorkbook": { note: "결과가 파일 — 화면의 내보내기 버튼으로", reason: "file_out" },

  // src/app/admin/recruit/actions.ts
  "src/app/admin/recruit/actions.ts#deleteApplication": { note: "높음이지만 열지 않고 화면에서만(51c §9 질문 4) — 지원서 + 이력서 파일까지", reason: "screen_only" },
  "src/app/admin/recruit/actions.ts#exportRecruitReport": { note: "결과가 파일 — 화면의 내보내기 버튼으로", reason: "file_out" },
  "src/app/admin/recruit/actions.ts#exportRecruitWorkbook": { note: "결과가 파일 — 화면의 내보내기 버튼으로", reason: "file_out" },
  "src/app/admin/recruit/actions.ts#openApplicationResume": { note: "이력서 주소 — 화면에서 열기", reason: "secret" },

  // src/app/admin/settings/actions.ts
  "src/app/admin/settings/actions.ts#activateInviteCode": { note: "위 모바일 3개가 같은 일을 결과값으로 돌려줌", reason: "replaced" },
  "src/app/admin/settings/actions.ts#createInviteCode": { note: "위 모바일 3개가 같은 일을 결과값으로 돌려줌", reason: "replaced" },
  "src/app/admin/settings/actions.ts#deactivateInviteCode": { note: "위 모바일 3개가 같은 일을 결과값으로 돌려줌", reason: "replaced" },
  "src/app/admin/settings/actions.ts#deleteInviteCode": { note: "위 모바일 3개가 같은 일을 결과값으로 돌려줌", reason: "replaced" },

  // src/app/admin/settings/attendance/actions.ts
  "src/app/admin/settings/attendance/actions.ts#deleteAttendanceSiteAction": { note: "높음이지만 열지 않고 화면에서만(51c §9 질문 4) — 되돌릴 수 없다", reason: "screen_only" },
  "src/app/admin/settings/attendance/actions.ts#issueAttendanceSiteQr": { note: "옛 QR 이 바로 못 쓰게 됨 — 현장 출근이 막힘", reason: "forbidden" },

  // src/app/admin/settings/properties/actions.ts
  "src/app/admin/settings/properties/actions.ts#regenerateGuestLinkAction": { note: "이미 손님에게 보낸 링크가 깨짐(어드민만 :454)", reason: "forbidden" },
  "src/app/admin/settings/properties/actions.ts#reorderBuildingsAction": { note: "화면 보조 — 유라가 부를 일이 없다", reason: "screen_only" },

  // src/app/admin/tasks/actions.ts
  "src/app/admin/tasks/actions.ts#generateConsoleReport": { note: "src/actions/task-report.ts 의 generateDailyReport 를 그대로 부른다(얇은 감싸기) — 유라 판정은 그쪽 줄에 둔다", reason: "replaced" },
  "src/app/admin/tasks/actions.ts#getConsoleProjectDetail": { note: "유라는 `project` 로 읽는다 — 사진 주소 · 사람 id 가 없고 읽기 실패를 가른다(Y5-6b-2)", reason: "replaced" },
  "src/app/admin/tasks/actions.ts#getConsoleTaskDetail": { note: "유라는 `task` 로 읽는다 — 사진 주소 · 사람 id 가 없고 읽기 실패를 가른다(Y5-6b-2)", reason: "replaced" },
  "src/app/admin/tasks/actions.ts#reorderConsoleDateTasks": { note: "끌어서 순서 바꾸기", reason: "screen_only" },
  "src/app/admin/tasks/actions.ts#reorderConsoleTasks": { note: "끌어서 순서 바꾸기", reason: "screen_only" },

  // src/app/announcements/popup-actions.ts
  "src/app/announcements/popup-actions.ts#dismissPopupForWeek": { note: "화면 보조 — 유라가 부를 일이 없다", reason: "screen_only" },

  // src/app/auth/actions.ts
  "src/app/auth/actions.ts#getNativeGoogleSignInUrl": { note: "비밀번호가 대화에 실리면 안 됨", reason: "auth" },
  "src/app/auth/actions.ts#requestPasswordReset": { note: "비밀번호가 대화에 실리면 안 됨", reason: "auth" },
  "src/app/auth/actions.ts#resendSignupConfirmation": { note: "비밀번호가 대화에 실리면 안 됨", reason: "auth" },
  "src/app/auth/actions.ts#setLocaleCookie": { note: "비밀번호가 대화에 실리면 안 됨", reason: "auth" },
  "src/app/auth/actions.ts#signInWithEmailPassword": { note: "비밀번호가 대화에 실리면 안 됨", reason: "auth" },
  "src/app/auth/actions.ts#signInWithGoogle": { note: "비밀번호가 대화에 실리면 안 됨", reason: "auth" },
  "src/app/auth/actions.ts#signOut": { note: "비밀번호가 대화에 실리면 안 됨", reason: "auth" },
  "src/app/auth/actions.ts#signUpWithEmail": { note: "비밀번호가 대화에 실리면 안 됨", reason: "auth" },
  "src/app/auth/actions.ts#updatePassword": { note: "비밀번호가 대화에 실리면 안 됨", reason: "auth" },

  // src/app/mobile/attendance/actions.ts
  "src/app/mobile/attendance/actions.ts#getCorrectionStartReference": { note: "정정 요청 폼의 출근 시각 미리 채우기 — 화면 보조(기록은 my_attendance)", reason: "screen_only" },
  "src/app/mobile/attendance/actions.ts#submitAttendanceScan": { note: "QR · 위치 · 기기 증명이 입력. 대신 찍으면 부정 출근", reason: "forbidden" },

  // src/app/mobile/attendance/transport/actions.ts
  "src/app/mobile/attendance/transport/actions.ts#addTransportItemImageAction": { note: "사진 · 파일이 입력 — 화면에서만", reason: "file_in" },
  "src/app/mobile/attendance/transport/actions.ts#refreshTransportReceiptUrlsAction": { note: "사진 · 파일이 입력 — 화면에서만", reason: "file_in" },

  // src/app/mobile/board/[id]/actions.ts
  "src/app/mobile/board/[id]/actions.ts#getBoardAttachmentDownloadUrl": { note: "유라가 읽어도 「읽음」으로 치지 않는다", reason: "screen_only" },
  "src/app/mobile/board/[id]/actions.ts#markBoardPostRead": { note: "유라가 읽어도 「읽음」으로 치지 않는다", reason: "screen_only" },
  "src/app/mobile/board/[id]/actions.ts#searchMentions": { note: "댓글 입력창의 사람 찾기 — 화면 보조, 유라는 사람을 고르지 않는다", reason: "screen_only" },

  // src/app/mobile/board/actions.ts
  "src/app/mobile/board/actions.ts#loadMoreBoardPosts": { note: "board_posts 가 같은 본체(getBoardFeed)를 쓴다 — 화면의 「더 보기」", reason: "replaced" },

  // src/app/mobile/bugs/actions.ts
  "src/app/mobile/bugs/actions.ts#uploadBugReportImageAction": { note: "사진 · 파일이 입력 — 화면에서만", reason: "file_in" },

  // src/app/mobile/complaints/review-sync-actions.ts
  "src/app/mobile/complaints/review-sync-actions.ts#syncReviewsNowStep": { note: "여러 번 이어 불러야 하는 단계형 + Beds24 크레딧", reason: "screen_only" },

  // src/app/mobile/linen-return/record/[id]/actions.ts
  "src/app/mobile/linen-return/record/[id]/actions.ts#deleteLinenReturnRecord": { note: "높음이지만 열지 않고 화면에서만(51c §9 질문 4) — 바로 지워짐", reason: "screen_only" },

  // src/app/mobile/tasks/[id]/actions.ts
  "src/app/mobile/tasks/[id]/actions.ts#addTaskUpdate": { note: "`redirect()` 가 43곳. 콘솔 액션이 같은 일을 함", reason: "replaced" },
  "src/app/mobile/tasks/[id]/actions.ts#completeTask": { note: "`redirect()` 가 43곳. 콘솔 액션이 같은 일을 함", reason: "replaced" },
  "src/app/mobile/tasks/[id]/actions.ts#deleteTask": { note: "`redirect()` 가 43곳. 콘솔 액션이 같은 일을 함", reason: "replaced" },
  "src/app/mobile/tasks/[id]/actions.ts#deleteTasksInList": { note: "`redirect()` 가 43곳. 콘솔 액션이 같은 일을 함", reason: "replaced" },
  "src/app/mobile/tasks/[id]/actions.ts#dismissOverdueTasks": { note: "`redirect()` 가 43곳. 콘솔 액션이 같은 일을 함", reason: "replaced" },
  "src/app/mobile/tasks/[id]/actions.ts#moveTaskToInbox": { note: "`redirect()` 가 43곳. 콘솔 액션이 같은 일을 함", reason: "replaced" },
  "src/app/mobile/tasks/[id]/actions.ts#moveTaskToToday": { note: "`redirect()` 가 43곳. 콘솔 액션이 같은 일을 함", reason: "replaced" },
  "src/app/mobile/tasks/[id]/actions.ts#moveTaskToTomorrow": { note: "`redirect()` 가 43곳. 콘솔 액션이 같은 일을 함", reason: "replaced" },
  "src/app/mobile/tasks/[id]/actions.ts#removeTaskParticipant": { note: "`redirect()` 가 43곳. 콘솔 액션이 같은 일을 함", reason: "replaced" },
  "src/app/mobile/tasks/[id]/actions.ts#reopenTask": { note: "`redirect()` 가 43곳. 콘솔 액션이 같은 일을 함", reason: "replaced" },
  "src/app/mobile/tasks/[id]/actions.ts#reorderDateTasks": { note: "`redirect()` 가 43곳. 콘솔 액션이 같은 일을 함", reason: "replaced" },
  "src/app/mobile/tasks/[id]/actions.ts#reorderTasks": { note: "`redirect()` 가 43곳. 콘솔 액션이 같은 일을 함", reason: "replaced" },
  "src/app/mobile/tasks/[id]/actions.ts#rescheduleOverdueTo": { note: "`redirect()` 가 43곳. 콘솔 액션이 같은 일을 함", reason: "replaced" },
  "src/app/mobile/tasks/[id]/actions.ts#restoreTask": { note: "`redirect()` 가 43곳. 콘솔 액션이 같은 일을 함", reason: "replaced" },
  "src/app/mobile/tasks/[id]/actions.ts#restoreTasksInList": { note: "`redirect()` 가 43곳. 콘솔 액션이 같은 일을 함", reason: "replaced" },
  "src/app/mobile/tasks/[id]/actions.ts#shareTaskWithUsers": { note: "`redirect()` 가 43곳. 콘솔 액션이 같은 일을 함", reason: "replaced" },
  "src/app/mobile/tasks/[id]/actions.ts#skipOccurrenceOn": { note: "`redirect()` 가 43곳. 콘솔 액션이 같은 일을 함", reason: "replaced" },
  "src/app/mobile/tasks/[id]/actions.ts#unskipOccurrenceOn": { note: "`redirect()` 가 43곳. 콘솔 액션이 같은 일을 함", reason: "replaced" },
  "src/app/mobile/tasks/[id]/actions.ts#updateTaskCore": { note: "`redirect()` 가 43곳. 콘솔 액션이 같은 일을 함", reason: "replaced" },

  // src/app/mobile/tasks/new/actions.ts
  "src/app/mobile/tasks/new/actions.ts#createTask": { note: "`createConsoleTask`", reason: "replaced" },
  "src/app/mobile/tasks/new/actions.ts#quickCreateTask": { note: "`createConsoleTask`", reason: "replaced" },
  "src/app/mobile/tasks/new/actions.ts#quickCreateTodayTask": { note: "`createConsoleTask`", reason: "replaced" },
  "src/app/mobile/tasks/new/actions.ts#quickCreateTomorrowTask": { note: "`createConsoleTask`", reason: "replaced" },

  // src/app/mobile/tasks/projects/actions.ts
  "src/app/mobile/tasks/projects/actions.ts#addProjectSection": { note: "콘솔 액션", reason: "replaced" },
  "src/app/mobile/tasks/projects/actions.ts#createProject": { note: "콘솔 액션", reason: "replaced" },
  "src/app/mobile/tasks/projects/actions.ts#deleteProject": { note: "콘솔 액션", reason: "replaced" },
  "src/app/mobile/tasks/projects/actions.ts#deleteProjectSection": { note: "콘솔 액션", reason: "replaced" },
  "src/app/mobile/tasks/projects/actions.ts#inviteProjectMembers": { note: "콘솔 액션", reason: "replaced" },
  "src/app/mobile/tasks/projects/actions.ts#removeProjectMember": { note: "콘솔 액션", reason: "replaced" },
  "src/app/mobile/tasks/projects/actions.ts#renameProjectSection": { note: "콘솔 액션", reason: "replaced" },
  "src/app/mobile/tasks/projects/actions.ts#reorderProjectSections": { note: "화면 보조 — 유라가 부를 일이 없다", reason: "screen_only" },

  // src/app/onboarding/actions.ts
  "src/app/onboarding/actions.ts#completeProfile": { note: "유라는 가입 뒤에만 있다", reason: "auth" },
  "src/app/onboarding/actions.ts#joinOrganizationWithInviteCode": { note: "유라는 가입 뒤에만 있다", reason: "auth" },
  "src/app/onboarding/actions.ts#joinWithInviteCode": { note: "유라는 가입 뒤에만 있다", reason: "auth" },
  "src/app/onboarding/actions.ts#previewInviteCode": { note: "유라는 가입 뒤에만 있다", reason: "auth" },
  "src/app/onboarding/actions.ts#submitOnboardingProfile": { note: "유라는 가입 뒤에만 있다", reason: "auth" },

  // src/app/ops/console-actions.ts
  "src/app/ops/console-actions.ts#createOpsOrganization": { note: "회사 경계를 넘는 조작", reason: "platform" },
  "src/app/ops/console-actions.ts#deleteOpsOrganization": { note: "회사 경계를 넘는 조작", reason: "platform" },
  "src/app/ops/console-actions.ts#renameOpsOrganization": { note: "회사 경계를 넘는 조작", reason: "platform" },
  "src/app/ops/console-actions.ts#requestOpsAccess": { note: "회사 경계를 넘는 조작", reason: "platform" },
  "src/app/ops/console-actions.ts#setOpsOrganizationFeature": { note: "회사 경계를 넘는 조작", reason: "platform" },
  "src/app/ops/console-actions.ts#setOpsOrganizationLocale": { note: "회사 경계를 넘는 조작", reason: "platform" },
  "src/app/ops/console-actions.ts#startOpsSupportView": { note: "회사 경계를 넘는 조작", reason: "platform" },

  // src/app/ops/notice-actions.ts
  "src/app/ops/notice-actions.ts#createPlatformNotice": { note: "운영자 전용 — 회사 경계를 넘는다", reason: "platform" },
  "src/app/ops/notice-actions.ts#deletePlatformNotice": { note: "운영자 전용 — 회사 경계를 넘는다", reason: "platform" },
  "src/app/ops/notice-actions.ts#updatePlatformNotice": { note: "운영자 전용 — 회사 경계를 넘는다", reason: "platform" },

  // src/app/ops/operators/actions.ts
  "src/app/ops/operators/actions.ts#addOpsOperator": { note: "운영자 전용 — 회사 경계를 넘는다", reason: "platform" },
  "src/app/ops/operators/actions.ts#removeOpsOperator": { note: "운영자 전용 — 회사 경계를 넘는다", reason: "platform" },

  // src/app/ops/service-pause/actions.ts
  "src/app/ops/service-pause/actions.ts#endServicePause": { note: "서비스 전체가 멈춤", reason: "platform" },
  "src/app/ops/service-pause/actions.ts#startServicePause": { note: "서비스 전체가 멈춤", reason: "platform" },
  "src/app/ops/service-pause/actions.ts#updateServicePauseMessage": { note: "서비스 전체가 멈춤", reason: "platform" },
};
