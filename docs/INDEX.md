# Documentation Index

## Purpose

This index helps humans and AI assistants understand the Foldy documentation structure.

Status labels:

```txt
Confirmed: Decision is currently accepted.
Draft: Direction exists but needs more review before implementation.
Future: Documented for later, not MVP.
Living: Must be updated continuously.
Historical: Retained for decision history but superseded by a newer document or the current implementation.
```

## Start Here

| Document | Status | Purpose |
|---|---:|---|
| [README](../README.md) | Living | Project entry point |
| [Project Brief](./planning/00-project-brief.md) | Living | Product summary and context |
| [Decision Log](./planning/01-decision-log.md) | Living | Confirmed decisions |
| [Project Workflow](./planning/04-project-workflow.md) | Confirmed | How the project is run |
| [AI Collaboration Rules](./planning/05-ai-collaboration-rules.md) | Confirmed | Rules for Codex/Claude/Cursor/other AI |

## Planning Docs

| Document | Status | Purpose |
|---|---:|---|
| [Project Brief](./planning/00-project-brief.md) | Living | Project identity and context |
| [Decision Log](./planning/01-decision-log.md) | Living | Source of confirmed decisions |
| [Project Workflow](./planning/04-project-workflow.md) | Confirmed | Work process |
| [AI Collaboration Rules](./planning/05-ai-collaboration-rules.md) | Confirmed | Shared AI rules |
| [Current Status](./planning/06-current-status.md) | Living | Completed/in-progress/remaining tracker |
| [QA Checklist Announcement Images](./planning/07-qa-checklist-announcement-images.md) | Living | Historical QA checklist for announcement-image rollout |
| [QA Checklist](./planning/13-qa-checklist.md) | Living | Full system QA and release-readiness checklist |
| [Rollout Guide](./planning/14-rollout-guide.md) | Living | Internal rollout sequence and operational checks |
| [Admin Dashboard Workflow](./planning/16-admin-dashboard-workflow.md) | Living | Active workflow board for dashboard planning and implementation |

## Product Docs

| Document | Status | Purpose |
|---|---:|---|
| [Product Requirements](./product/00-product-requirements.md) | Living | Overall product requirements |
| [User Roles](./product/01-user-roles.md) | Confirmed | Role definitions |
| [Feature Map](./product/02-feature-map.md) | Living | Product module map |
| [Multilingual Strategy](./product/03-multilingual-strategy.md) | Confirmed | Korean/Japanese/English rules |
| [Organization and Invitations](./product/04-organization-invitations.md) | Confirmed | Org, membership, invite flow |
| [Admin Dashboard IA](./product/05-admin-web-ia.md) | Living | Admin dashboard principles, IA, and module priorities |
| [Property and Room Model](./product/06-property-room-model.md) | Confirmed | Property/room structure |
| [Cleaning Workflow](./product/07-cleaning-workflow.md) | Confirmed | Cleaning timer and records |
| [Maintenance Workflow](./product/08-maintenance-workflow.md) | Confirmed | Maintenance request workflow |
| [Lost and Found Workflow](./product/09-lost-found-workflow.md) | Confirmed | Lost item lifecycle |
| [Order Request Workflow](./product/10-order-request-workflow.md) | Confirmed | Order/supply request workflow |
| [Announcement Workflow](./product/11-announcement-workflow.md) | Confirmed | Announcements (comments deleted 2026-11-20) |
| [Recurring Work Scheduler](./product/12-recurring-work-scheduler.md) | Confirmed | Periodic work management |
| [Inventory Future Module](./product/13-inventory-future-module.md) | Future | Inventory later |
| [Notification Design](./product/14-notification-design.md) | Living | Implemented and planned notification triggers |
| [Reservation Calendar](./product/15-reservation-calendar.md) | Confirmed | Beds24 calendar requirements |
| [Mobile Navigation](./product/16-mobile-navigation.md) | Confirmed | Mobile tabs and home layout |
| [User Profile and Directory](./product/17-user-profile-directory.md) | Confirmed | Profile and user directory |
| [Todo / Task Workflow](./product/18-todo-task-workflow.md) | Living | Implemented CS follow-up and operational task memory |
| [Linen Defect Workflow](./product/19-linen-defect-workflow.md) | Living | Implemented property-scoped linen defect workflow |
| [Attendance / Payroll Workflow](./product/21-attendance-payroll-workflow.md) | Living | Implemented PWA attendance and hourly gross-pay operations |
| [Staff Suggestions Workflow](./product/22-staff-suggestions-workflow.md) | Living | Implemented staff suggestion and feedback workflow |
| [Board Workflow](./product/23-board-workflow.md) | Living | Implemented free internal board for active members |
| [Project Workflow](./product/23-project-workflow.md) | Living | Implemented project boards and task coordination |
| [Attendance Workflow](./product/24-attendance-workflow.md) | Living | Implemented attendance mobile UX and screen behavior |
| [Bug Report Workflow](./product/25-bug-report-workflow.md) | Living | Foldy product/system issue reporting workflow (1차 구현 2026-06-25) |
| [Complaint Workflow](./product/25-complaint-workflow.md) | Living | Customer complaint intake and tracking workflow (모바일 1차 구현) |
| [Annual Leave Workflow](./product/26-annual-leave-workflow.md) | Living | Annual-leave request, approval, balance, calendar, document, and export workflow |
| [Permission Override Workflow](./product/27-permission-override-workflow.md) | Living | Time-bound per-user feature permission exceptions |
| [Admin Todoist Console](./product/28-admin-todoist-console.md) | Living | Desktop Todoist/task operations console |
| [Cleaning Rules Table](./product/45-cleaning-rules-table.md) | Living | Source of truth for cleaning · assignment behavior (room states, assignment changes, record counting, daily load cap) |
| [Self Check-in Kiosk](./product/43-self-checkin-kiosk.md) | Draft | Building-tablet self check-in — decision record (23 decisions, Hotelsmart survey) |
| [Self Check-in QA · Rollout Plan](./planning/20-self-checkin-qa-rollout-plan.md) | Draft | QA gates, device checklist, pilot → all buildings, staff ops guide, schedule |
| [CLAUDE.md Rules — Detail](./planning/21-claude-rules-detail.md) | Active | Full wording of the project rules; root `CLAUDE.md` is the short version (2026-11-15) |
| [PMS Productization — Workflow · Tracker](./planning/22-pms-productization-workflow.md) | 진행 중 | Per-stage workflow (design → confirm → implement → review → two-org test → commit), done/open checklist for stages 0~6, open decisions K1~K4 |
| [Mobile Native — React Native (Expo) Decision](./planning/23-mobile-native-rn-decision.md) | 결정 · 시작 전 | Staff mobile app rebuilt in RN/Expo after PMS stage-0 check; scope, timing R0~R5, libraries, API layer, what changes in 17/19/22 (2026-12-08) |
| [Self Check-in PRD](./product/44-self-checkin-prd.md) | Draft | Requirements (FR/NFR), personas, journeys, KPIs, risks, acceptance criteria |
| [Self Check-in Staff Call](./product/46-self-checkin-staff-call.md) | Living | Tablet ↔ staff call on demand — decisions, states, API contract, LiveKit tokens, screens |
| [Guest Messaging](./product/47-guest-messaging.md) | 구현 중(2~6단계 커밋 전) | OTA guest messages via Beds24 (webhook-first, credit budget, channel adapter), auto messages, response targets, usage view, building info card, message → task |
| [PMS Productization](./product/50-pms-productization.md) | 기획 | Selling Foldy to other operators — current structure audit, Beds24 API v2 scope, Japan rules (명부 · 숙박세 · 적격청구서), decisions D1~D10, phase plan (4차: 0 바닥 → 1~4 주력 · 집주인 → 5 판매 준비 …) |
| [AI Guest Messaging Product](./product/51-ai-guest-messaging-product.md) | 기획 | 주력 ① — multi-company AI replies, knowledge base, self-setup wizard, AI handoff queue shared by all three main products |
| [Owner Management](./product/52-owner-management.md) | 기획 | 운영대행(B) — owners, contracts (fee type as settings), monthly owner statements (Excel + PDF), owner portal `/portal` |
| [AI Pricing Product](./product/53-ai-pricing-product.md) | 기획 | 주력 ② — PriceLabs A+, price-owner lock per date × room, overrides, change log source |
| [Self Check-in Productization](./product/54-self-checkin-productization.md) | 기획 | 주력 ③ — remove company hardcoding, door codes as secrets (Vault), regional legal rule table |
| [Reports](./product/55-reports.md) | 기획 | Beds24-style reports without 60 copies — one report = measure × date basis (stay-night split · check-in · check-out · booking · invoice · payment) × grouping × filters, named presets, Excel + PDF |
| [Integrations Settings](./product/56-integrations-settings.md) | 구현(1차) | 설정 › 연결 — Slack(알림마다 채널 · 웹훅 · 끊기) · Beds24(코드 넣기 → 확인 → 끝 · 다시 연결 · 끊기 · 연결 더하기 · 기본 연결로 받기), PC `/admin/settings/integrations` · 모바일 `/mobile/settings/integrations`, PMS 0-C-3 |
| [Integrations Provider Scopes](./product/56a-integrations-provider-scopes.md) | 조사(2026-12-08) · 구현 전 | 56 부록 — 서비스별 읽기 · 쓰기 · 지우기 · 받기 권한 표 · 인증 · 제한 · 「최대 범위」 스코프(Beds24 · PriceLabs · Slack · Telegram · LINE WORKS · Teams · LINE · WhatsApp · 카카오 · Google Calendar · freee · RemoteLOCK · 원격 MCP) |
| [Activity Log](./product/57-activity-log.md) | 구현(1단계 바닥) | 「로그」 — 직원 · 시스템 행동 기록 한 곳, `activity_log.view` + 민감 줄은 기능 권한, IP · 기기 대표 · 개발자만, 보관 7/2/1년 · 고칠 수 없음, 1분 묶기, Excel + PDF |

## Design Docs

| Document | Status | Purpose |
|---|---:|---|
| [Design Direction](./design/00-design-direction.md) | Confirmed | Warm ivory + deep navy + selective Liquid Glass + readability |

## Engineering Docs

| Document | Status | Purpose |
|---|---:|---|
| [Beds24 Integration](./engineering/01-beds24-integration.md) | Living | Implemented webhook and reconciliation integration; every Beds24 call goes through `beds24Fetch` and is logged for credit usage (who · where · cost, 30 days) |
| [Platform Architecture](./engineering/02-platform-architecture.md) | Confirmed | PWA/admin/backend architecture |
| [Deployment Strategy](./engineering/03-deployment-strategy.md) | Confirmed | Vercel/PWA/internal deployment |
| [Data Model](./engineering/04-data-model.md) | Living | Implemented Supabase/PostgreSQL schema contract |
| [RLS Permissions](./engineering/05-rls-permissions.md) | Living | Implemented RLS and server-side permission contract |
| [Environment Setup](./engineering/07-environment-setup.md) | Living | Environment variables and service setup |
| [Linen Defect Technical Design](./engineering/08-linen-defect-technical-design.md) | Living | Implemented linen schema, RLS, and action design |
| [Todo / Task Technical Design](./engineering/09-todo-task-technical-design.md) | Living | Implemented task, sharing, recurrence, and calendar design |
| [Attendance / Payroll Technical Design](./engineering/11-attendance-payroll-technical-design.md) | Living | Implemented attendance and hourly gross-pay technical design |
| [Staff Suggestions Technical Design](./engineering/12-staff-suggestions-technical-design.md) | Living | Implemented visibility-aware suggestion technical design |
| [Bug Report Technical Design](./engineering/13-bug-report-technical-design.md) | Living | Implemented bug-report schema, RLS, actions, and notification design |
| [Self Check-in Technical Design](./engineering/16-self-checkin-technical-design.md) | Draft | Kiosk tablet stack (Capacitor + Kotlin plugins), checkin schema, API, native plugins |
| [Multi-tenant Foundation](./engineering/17-multi-tenant-foundation.md) | Draft | PMS 제품화 0단계 설계 — 조직별 Beds24 연결 · 건물 데이터 · 조직 고르기 · 조직 분리 점검 · 지역 설정 (부록 `17-appendix/`, 0-F 조직 조건 목록 [`17d`](./engineering/17-appendix/17d-org-scope-inventory.md) — 자동 생성) |

## Archive

지금 기준이 아닌 지난 계획 · 끝난 작업 기록(2026-10-26 옮김). 참고만 한다.

| Document | Purpose |
|---|---|
| [Technical Options](./archive/00-technical-options.md) | 초기 기술 스택 비교 |
| [Implementation Plan](./archive/06-implementation-plan.md) | 초기 MVP 단계별 개발 순서 · 이력 |
| [MVP Priority](./archive/03-mvp-priority.md) | 초기 모바일 우선순위 |
| [Feature Batch Plan](./archive/15-feature-batch-plan.md) | 2026-06 기능 묶음 계획(구현 완료) |
| [STAY ARI Migration Overview](./archive/31-stay-ari-migration-overview.md) | 판매 캘린더 · 자동화 이식 기록(2026-10-23 끝) |

## Current Delivery Checklist

- [x] Core mobile and admin surfaces implemented
- [x] Data model and feature-specific RLS documented
- [x] Supabase project direction confirmed
- [x] Environment variable names documented
- [x] i18n key strategy and hardcoded-string guard established
- [x] Light-mode-only warm-ivory theme contract established
- [ ] Complete physical-device/browser E2E and rollout checks tracked in `planning/13-qa-checklist.md`
- [ ] Verify migration history and required secrets separately for each deployment environment

## Open Decisions To Resolve Soon

- Remaining physical-device QA and production rollout checks (`planning/13-qa-checklist.md`)
- Any future dark-mode or native-app direction requires a new explicit decision

## Maintenance Rule

When a document changes status or a new document is added, update this index.
