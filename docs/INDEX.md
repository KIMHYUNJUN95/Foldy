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
| [Product Requirements (소개)](./product/00-product-requirements.md) | Living | Product summary and context (merged with the old project brief, 2026-12-09) |
| [Decision Log](./planning/01-decision-log.md) | Living | Confirmed decisions |
| [Project Workflow](./planning/04-project-workflow.md) | Confirmed | How the project is run |
| [AI Collaboration Rules](./planning/05-ai-collaboration-rules.md) | Confirmed | Rules for Codex/Claude/Cursor/other AI |

## Planning Docs

| Document | Status | Purpose |
|---|---:|---|
| [Session Start](./planning/00-session-start.md) | Living | Short summary injected at session start (hook) |
| [Decision Log](./planning/01-decision-log.md) | Living | Source of confirmed decisions |
| [Project Workflow](./planning/04-project-workflow.md) | Confirmed | Work process |
| [AI Collaboration Rules](./planning/05-ai-collaboration-rules.md) | Confirmed | Shared AI rules |
| [Current Status](./planning/06-current-status.md) | Living | Completed/in-progress/remaining tracker |
| [App Release Plan](./planning/17-app-release-plan.md) | Living | iOS / Android release plan and checklist (staff app moves to RN — see 23) |
| [Store Review Kit](./planning/18-store-review-kit.md) | Living | App store review materials |
| [Open Tasks](./planning/19-open-tasks.md) | Living | User decisions pending and user-only to-dos (work order lives in 22) |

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
| [Recruit Workflow](./product/30-recruit-workflow.md) | Living | Recruiting (company-only feature, switch D11) |
| [Ops Admin Area](./product/32-ops-admin-area.md) | Living | `/admin/ops` area |
| [Calendar Write Features](./product/33-calendar-write-features.md) | Living | Sales calendar write features |
| [Metrics and Automation](./product/34-metrics-and-automation.md) | Living | Metrics and automation |
| [Room Links](./product/35-room-links.md) | Living | OTA room links |
| [Automation Control](./product/36-automation-control.md) | Living | Automation control room |
| [Cleaning Shift Assignment](./product/37-cleaning-shift-assignment.md) | Living | Cleaning shift assignment |
| [Part-time Payslip Excel Spec](./product/38-part-time-payslip-excel-spec.md) | Draft | Payslip Excel format (implementation on hold) |
| [Part-time Payroll Automation Plan](./product/39-part-time-payroll-automation-plan.md) | Living | Payroll automation plan and implementation notes |
| [Part-time Payroll Workflow](./product/40-part-time-payroll-workflow.md) | Living | Payroll approval / payment workflow |
| [Residence Card Workflow](./product/41-residence-card-workflow.md) | Living | Residence card documents |
| [Residence Card NFC Verification](./product/42-residence-card-nfc-verification.md) | Future | NFC chip check (after release) |
| [Guest Message Analysis](./product/48-guest-message-analysis.md) | Historical | Evidence data for 49 |
| [Guest Message AI Reply Assist](./product/49-guest-message-ai-reply-assist.md) | Living | Own-company AI reply helper (51 is the multi-company design) |
| [Cleaning Rules Table](./product/45-cleaning-rules-table.md) | Living | Source of truth for cleaning · assignment behavior (room states, assignment changes, record counting, daily load cap) |
| [Self Check-in Kiosk](./product/43-self-checkin-kiosk.md) | Living — 구현 진행 중 | Building-tablet self check-in — decision record (23 decisions, Hotelsmart survey) |
| [Self Check-in QA · Rollout Plan](./planning/20-self-checkin-qa-rollout-plan.md) | Draft | QA gates, device checklist, pilot → all buildings, staff ops guide, schedule |
| [CLAUDE.md Rules — Detail](./planning/21-claude-rules-detail.md) | Active | Full wording of the project rules; root `CLAUDE.md` is the short version (2026-11-15) |
| [PMS Productization — Workflow · Tracker](./planning/22-pms-productization-workflow.md) | 진행 중 | Per-stage workflow (design → confirm → implement → review → two-org test → commit), done/open checklist for stages 0~6, open decisions K1~K4 |
| [Mobile Native — React Native (Expo) Decision](./planning/23-mobile-native-rn-decision.md) | 결정 · 시작 전 | Staff mobile app rebuilt in RN/Expo after PMS stage-0 check; scope, timing R0~R5, libraries, API layer, what changes in 17/19/22 (2026-12-08) |
| [Self Check-in PRD](./product/44-self-checkin-prd.md) | Draft | Requirements (FR/NFR), personas, journeys, KPIs, risks, acceptance criteria |
| [Self Check-in Staff Call](./product/46-self-checkin-staff-call.md) | Living | Tablet ↔ staff call on demand — decisions, states, API contract, LiveKit tokens, screens |
| [Guest Messaging](./product/47-guest-messaging.md) | Living — 1~6단계 배포(2026-11-13) | OTA guest messages via Beds24 (webhook-first, credit budget, channel adapter), auto messages, response targets, usage view, building info card, message → task |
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
| [White Redesign](./design/05-white-redesign.md) | Living | White redesign rules (implemented 2026-10-15 onward) |
| [Self Check-in Wireframes](./design/self-checkin-wireframes/README.md) | Draft | Self check-in wireframes |

## Engineering Docs

| Document | Status | Purpose |
|---|---:|---|
| [Beds24 Integration](./engineering/01-beds24-integration.md) | Living | Implemented webhook and reconciliation integration; every Beds24 call goes through `beds24Fetch` and is logged for credit usage (who · where · cost, 30 days) |
| [Platform Architecture](./engineering/02-platform-architecture.md) | Confirmed | PWA/admin/backend architecture |
| [Deployment Strategy](./engineering/03-deployment-strategy.md) | Confirmed | Vercel web deploy + Capacitor shell build (early part is a 2026-06 memo) |
| [Data Model](./engineering/04-data-model.md) | Living | Implemented Supabase/PostgreSQL schema contract |
| [RLS Permissions](./engineering/05-rls-permissions.md) | Living | Implemented RLS and server-side permission contract |
| [Environment Setup](./engineering/07-environment-setup.md) | Living | Environment variables and service setup |
| [Linen Defect Technical Design](./engineering/08-linen-defect-technical-design.md) | Living | Implemented linen schema, RLS, and action design |
| [Todo / Task Technical Design](./engineering/09-todo-task-technical-design.md) | Living | Implemented task, sharing, recurrence, and calendar design |
| [Attendance / Payroll Technical Design](./engineering/11-attendance-payroll-technical-design.md) | Living | Implemented attendance and hourly gross-pay technical design |
| [Staff Suggestions Technical Design](./engineering/12-staff-suggestions-technical-design.md) | Living | Implemented visibility-aware suggestion technical design |
| [Bug Report Technical Design](./engineering/13-bug-report-technical-design.md) | Living | Implemented bug-report schema, RLS, actions, and notification design |
| [Permission Architecture](./engineering/14-permission-architecture.md) | Living | Role + per-user grant/deny permission structure (source of truth for 27) |
| [Self Check-in Technical Design](./engineering/16-self-checkin-technical-design.md) | Draft | Kiosk tablet stack (Kotlin · Jetpack Compose native app), checkin schema, API |
| Multi-tenant appendix | Draft | [17a 0-A·B·E](./engineering/17-appendix/17a-0ABE.md) · [17b 0-C](./engineering/17-appendix/17b-0C.md) · [17c 0-D](./engineering/17-appendix/17c-0D.md) · [17e 0-G](./engineering/17-appendix/17e-0G.md) · [17f 0-J 역할](./engineering/17-appendix/17f-0J-roles.md) |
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
| [QA Checklist Announcement Images](./archive/07-qa-checklist-announcement-images.md) | 공지 사진 QA 기록 |
| [QA Checklist](./archive/13-qa-checklist.md) | 전체 QA · 출시 준비 점검표(끝난 일의 기록) |
| [Rollout Guide](./archive/14-rollout-guide.md) | 사내 배포 순서 기록 |
| [Admin Dashboard Workflow](./archive/16-admin-dashboard-workflow.md) | 관리자 대시보드 기획 · 구현 보드 기록 |
| [Room Mapping Parity](./archive/15-room-mapping-parity.md) | 객실 매핑 대조 기록 |

## Current Delivery Checklist

- [x] Core mobile and admin surfaces implemented
- [x] Data model and feature-specific RLS documented
- [x] Supabase project direction confirmed
- [x] Environment variable names documented
- [x] i18n key strategy and hardcoded-string guard established
- [x] Light-mode-only warm-ivory theme contract established
- [ ] Complete physical-device/browser E2E and rollout checks (old checklist: `archive/13-qa-checklist.md`; current list: `planning/19-open-tasks.md`)
- [ ] Verify migration history and required secrets separately for each deployment environment

## Open Decisions To Resolve Soon

- Remaining physical-device QA and production rollout checks (`planning/19-open-tasks.md`)
- Native app direction decided 2026-12-08: staff mobile app moves to React Native (Expo) after PMS stage 0 (`planning/23-mobile-native-rn-decision.md`). Any dark-mode direction still requires a new explicit decision

## Maintenance Rule

When a document changes status or a new document is added, update this index.
