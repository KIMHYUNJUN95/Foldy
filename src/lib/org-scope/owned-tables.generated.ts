// 이 파일은 생성물이다 — 손으로 고치지 않는다.
// 다시 만들기: `npx tsx scripts/dev/org-owned-tables.ts` (src/types/database.ts 를 바꾼 뒤).
// 가드: src/lib/__tests__/org-scoped-queries.test.ts 가 낡았는지 확인한다. 설계: docs/engineering/17-multi-tenant-foundation.md §3-2.

/** `organization_id` 칸이 있는 표(조직 소유 표). */
export const ORG_OWNED_TABLES = [
  "audit_log", // checkin
  "consents", // checkin
  "deletions", // checkin
  "devices", // checkin
  "enrollment_codes", // checkin
  "guest_documents", // checkin
  "guests", // checkin
  "property_settings", // checkin
  "sessions", // checkin
  "staff_calls", // checkin
  "stay_rooms", // checkin
  "stay_tokens", // checkin
  "stays", // checkin
  "access_code_reveals", // public
  "access_codes", // public
  "ai_auto_building_settings", // public
  "ai_auto_policies", // public
  "ai_auto_replies", // public
  "ai_auto_samples", // public
  "ai_consents", // public
  "ai_draft_outcomes", // public
  "ai_eval_results", // public
  "ai_eval_sets", // public
  "ai_handoffs", // public
  "ai_import_job_items", // public
  "ai_import_jobs", // public
  "ai_import_text_hashes", // public
  "ai_org_settings", // public
  "ai_runs", // public
  "announcement_comments", // public
  "announcement_popup_dismissals", // public
  "announcement_reads", // public
  "announcements", // public
  "annual_leave_baselines", // public
  "annual_leave_requests", // public
  "attendance_attempt_logs", // public
  "attendance_breaks", // public
  "attendance_correction_requests", // public
  "attendance_export_logs", // public
  "attendance_month_snapshots", // public
  "attendance_open_session_reminders", // public
  "attendance_org_settings", // public
  "attendance_pay_allowances", // public
  "attendance_qr_tokens", // public
  "attendance_session_audits", // public
  "attendance_sessions", // public
  "attendance_sites", // public
  "attendance_trusted_devices", // public
  "audit_logs", // public
  "auto_message_rules", // public
  "auto_message_runs", // public
  "automation_destinations", // public
  "automation_jobs", // public
  "automation_runs", // public
  "automation_setting_logs", // public
  "beds24_block_logs", // public
  "beds24_credit_usage", // public
  "beds24_deferred_refreshes", // public
  "beds24_integration_sync_state", // public
  "beds24_price_jobs", // public
  "beds24_property_rates_state", // public
  "beds24_webhook_events", // public
  "board_comments", // public
  "board_posts", // public
  "board_reports", // public
  "bug_reports", // public
  "building_listing_links", // public
  "buildings", // public
  "buildings_retired_guest_links", // public
  "cleaning_assign_setting_logs", // public
  "cleaning_assign_settings", // public
  "cleaning_assignments", // public
  "cleaning_fixed_staff", // public
  "cleaning_list_assignees", // public
  "cleaning_list_extra_rooms", // public
  "cleaning_room_holds", // public
  "cleaning_room_settings", // public
  "cleaning_sessions", // public
  "cleaning_shift_applications", // public
  "cleaning_staff_profiles", // public
  "complaint_comments", // public
  "customer_complaints", // public
  "device_push_tokens", // public
  "employment_type_history", // public
  "equipment_fill_runs", // public
  "equipment_findings", // public
  "equipment_kinds_custom", // public
  "equipment_values", // public
  "external_reviews", // public
  "guest_conversations", // public
  "guest_message_backfill_state", // public
  "guest_message_channel_state", // public
  "guest_message_links", // public
  "guest_message_outbox", // public
  "guest_message_saved_replies", // public
  "guest_message_translations", // public
  "guest_messages", // public
  "guest_reply_assist_events", // public
  "guest_reply_candidate_runs", // public
  "guest_reply_candidates", // public
  "guest_reply_pairs", // public
  "guest_saved_reply_embeddings", // public
  "hourly_rate_history", // public
  "invite_codes", // public
  "job_application_deletions", // public
  "job_applications", // public
  "knowledge_candidates", // public
  "knowledge_item_texts", // public
  "knowledge_items", // public
  "knowledge_mask_reports", // public
  "knowledge_source_chunks", // public
  "knowledge_source_dismissals", // public
  "knowledge_source_sweeps", // public
  "knowledge_sources", // public
  "knowledge_topics_custom", // public
  "linen_items", // public
  "linen_return_records", // public
  "lost_items", // public
  "maintenance_reports", // public
  "member_bank_account_changes", // public
  "member_bank_accounts", // public
  "membership_permission_overrides", // public
  "membership_permission_overrides_j3_archive", // public
  "memberships", // public
  "notification_acks", // public
  "notification_channel_subscriptions", // public
  "notification_channels", // public
  "notification_deliveries", // public
  "notification_follows", // public
  "notification_off_hours_recipients", // public
  "notification_org_settings", // public
  "notification_preferences", // public
  "notification_scheduled_runs", // public
  "notification_scopes", // public
  "notification_sent_marks", // public
  "notification_slack_queue", // public
  "notification_usage_daily", // public
  "notification_webhook_daily_counts", // public
  "notification_webhook_deliveries", // public
  "notification_webhooks", // public
  "notifications", // public
  "ops_manual_booking_requests", // public
  "ops_room_month_stats", // public
  "ops_stats_months", // public
  "order_requests", // public
  "org_payroll_settings", // public
  "organization_features", // public
  "organization_file_purge_jobs", // public
  "organization_integrations", // public
  "organization_secret_refs", // public
  "organization_settings", // public
  "organization_slack_targets", // public
  "payroll_member_settings", // public
  "payroll_month_approval_events", // public
  "payroll_month_approvals", // public
  "payroll_month_inputs", // public
  "payroll_payment_checks", // public
  "platform_access_grants", // public
  "platform_admin_events", // public
  "price_change_logs", // public
  "projects", // public
  "properties", // public
  "property_operation_infos", // public
  "push_subscriptions", // public
  "reservation_internal_notes", // public
  "reservations", // public
  "review_translations", // public
  "room_block_snapshots", // public
  "room_blocks", // public
  "room_daily_rates", // public
  "room_link_buildings", // public
  "room_link_rooms", // public
  "room_listing_links", // public
  "rooms", // public
  "staff_document_print_logs", // public
  "staff_id_documents", // public
  "staff_id_ocr_reads", // public
  "staff_suggestion_comments", // public
  "staff_suggestion_events", // public
  "staff_suggestion_references", // public
  "staff_suggestions", // public
  "task_occurrence_order", // public
  "task_occurrence_state", // public
  "task_report_schedules", // public
  "tasks", // public
  "teams", // public
  "translation_usage", // public
  "transport_reimbursement_item_images", // public
  "transport_reimbursement_items", // public
  "transport_reimbursement_reports", // public
  "user_blocks", // public
  "work_conditions", // public
  "yura_action_proposals", // public
  "yura_bundle_settings", // public
  "yura_conversations", // public
  "yura_memories", // public
  "yura_messages", // public
] as const;

export type OrgOwnedTable = (typeof ORG_OWNED_TABLES)[number];

/** `organization_id` 없이 외래 키로 부모를 따라가는 표 — 조직은 부모 행이 정한다. */
export const ORG_CHILD_TABLES = [
  { table: "board_post_reads", schema: "public", parent: "board_posts", column: "post_id", source: "fk" },
  { table: "board_reactions", schema: "public", parent: "board_posts", column: "post_id", source: "fk" },
  { table: "linen_return_record_items", schema: "public", parent: "linen_return_records", column: "return_record_id", source: "manual" },
  { table: "project_participants", schema: "public", parent: "projects", column: "project_id", source: "fk" },
  { table: "project_sections", schema: "public", parent: "projects", column: "project_id", source: "fk" },
  { table: "task_participants", schema: "public", parent: "tasks", column: "task_id", source: "fk" },
  { table: "task_updates", schema: "public", parent: "tasks", column: "task_id", source: "fk" },
] as const;

export type OrgChildTable = (typeof ORG_CHILD_TABLES)[number]["table"];

const ownedSet: ReadonlySet<string> = new Set(ORG_OWNED_TABLES);

export function isOrgOwnedTable(table: string): table is OrgOwnedTable {
  return ownedSet.has(table);
}
