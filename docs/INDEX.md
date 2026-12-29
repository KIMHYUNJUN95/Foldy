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
| [Admin Shell](./product/05-admin-shell.md) | Living | PC 관리자 공통 화면 — 메뉴 안내 · 상단 예약 검색 · 공통 동작 |
| [Sidebar 2A](./product/sidebar-2a.md) | Living | 왼쪽 메뉴 2A — 메뉴 분류 · 용어 · 자동 확장 · 핀 고정 · 가로 탐색 |
| [Building Map Motion](./product/building-map-motion.md) | Living | 오늘의 건물 모형 단지 — PC 대시보드 · 모바일 홈 · 예약 캘린더 건물 선택 |
| [Property and Room Model](./product/06-property-room-model.md) | Confirmed | Property/room structure |
| [Cleaning Workflow](./product/07-cleaning-workflow.md) | Confirmed | Cleaning timer and records |
| [Maintenance Workflow](./product/08-maintenance-workflow.md) | Confirmed | Maintenance request workflow |
| [Lost and Found Workflow](./product/09-lost-found-workflow.md) | Confirmed | Lost item lifecycle |
| [Order Request Workflow](./product/10-order-request-workflow.md) | Confirmed | Order/supply request workflow |
| [Announcement Workflow](./product/11-announcement-workflow.md) | Confirmed | Announcements (comments deleted 2026-11-20) |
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
| [Self Check-in Kiosk](./product/43-self-checkin-kiosk.md) | 개발 중단(2026-12-24) — 규제 확인 뒤 다시 판단 | Building-tablet self check-in — decision record (23 decisions, Hotelsmart survey) |
| [Self Check-in QA · Rollout Plan](./planning/20-self-checkin-qa-rollout-plan.md) | Draft | QA gates, device checklist, pilot → all buildings, staff ops guide, schedule |
| [CLAUDE.md Rules — Detail](./planning/21-claude-rules-detail.md) | Active | Full wording of the project rules; root `CLAUDE.md` is the short version (2026-11-15) |
| [PMS Productization — Workflow · Tracker](./planning/22-pms-productization-workflow.md) | 진행 중 | Per-stage workflow (design → confirm → implement → review → two-org test → commit), done/open checklist for stages 0~6, open decisions K1~K4 |
| [Mobile Native — React Native (Expo) Decision](./planning/23-mobile-native-rn-decision.md) | 결정 · CS 시험판 합격 | Staff mobile app rebuilt in RN/Expo after PMS stage-0 check; scope, timing R0~R5, libraries, API layer, what changes in 17/19/22 (2026-12-08) |
| [Staff App R2 Design](./planning/23a-rn-r2-design.md) | 확정 · 진행 중 | Login, Bearer API over shared cores, web-view session, CS endpoints, app shell, security tests, decisions (2026-12-23) |
| [Notification Batch — Plan · Schedule · Workflow](./planning/24-notification-batch-plan.md) | 구현 중 — N1~N4 · 알림 B1 main 반영 | 알림 일괄 구현 추천안(직접 만든 엔진 + 웹 푸시/Expo 푸시 · 따라가기 · 근무 중 먼저 · 확인 → 다음 사람 · 아침 요약) · 우선순위 목록 · 단계 N0~N6 · 결정 대기 (2026-12-10) |
| [Notification Catalog](./planning/24a-notification-catalog.md) | 확정(N0) | 24 부록 — 알림 사건마다 받는 사람 · 채널 · 출처 표 |
| [Notification Native-grade Settings](./planning/24b-notification-native-settings.md) | 결정 확정(2026-12-15) · B1 main 반영 | 24 부록 — 받는 때 · 울림 단계 · 급한 알림 확인 · 기기 상태, 결정 B-1~B-13 |
| [Privacy Policy Update Draft](./planning/27-privacy-policy-draft.md) | 초안(2026-12-24) · 앱 반영 전 | 개인정보처리방침 보완 — 손님 메시지 AI · 번역 · 접속 기록 문안(ko · ja · en) · 확인할 것 |
| [Self Check-in PRD](./product/44-self-checkin-prd.md) | Draft | Requirements (FR/NFR), personas, journeys, KPIs, risks, acceptance criteria |
| [Self Check-in Staff Call](./product/46-self-checkin-staff-call.md) | Living | Tablet ↔ staff call on demand — decisions, states, API contract, LiveKit tokens, screens |
| [Guest Messaging](./product/47-guest-messaging.md) | Living — 1~6단계 배포(2026-11-13) | OTA guest messages via Beds24 (webhook-first, credit budget, channel adapter), auto messages, waiting-time display, usage view, building info card, message → task |
| [PMS Productization](./product/50-pms-productization.md) | 기획 | Selling Foldy to other operators — current structure audit, Beds24 API v2 scope, Japan rules (명부 · 숙박세 · 적격청구서), decisions D1~D10, phase plan (4차: 0 바닥 → 1~4 주력 · 집주인 → 5 판매 준비 …) |
| [AI Guest Messaging Product](./product/51-ai-guest-messaging-product.md) | 기획 | 주력 ① — multi-company AI replies, knowledge base, self-setup wizard, AI handoff queue shared by all three main products |
| [AI Guest Messaging — Stage 1 Design](./product/51a-ai-guest-messaging-stage1-design.md) | 설계 | 1단계 상세 설계 — 권한 키 · 표 · 흐름 · 대기함↔알림 · 묶음 A~H · 시험 (2026-12-14 컨펌) |
| [Ask Yura — Chat Design](./product/51b-yura-chat-design.md) | 구현 — Y1~Y4b main 반영 | 「유라에게 묻기」 채팅 상세 설계 |
| [Yura Actions Plan](./product/51c-yura-actions-plan.md) | 진행 중 — Y5(읽기) 진행 · Y6 · Y7(쓰기) 구현 전 | 유라의 모든 조작 계획 — 읽기 · 쓰기를 사용자 권한대로, 액션 등록 규칙(§7) |
| [AI Auto-Reply](./product/51d-ai-auto-reply.md) | 운영 반영 · 자동 발송 스위치 꺼짐 | AI 자동 응답(묶음 G) — 비교 · 자동 발송 · 설정 · 대화 화면 · 올리는 순서 (2026-12-24) |
| [AI Performance](./product/51e-ai-performance.md) | 구현 · 운영 적용 전 | AI 응대 관리 › 성과 — 숫자의 뜻 · 상태 · 권한 · 적용 순서 (2026-12-30) |
| [Owner Management](./product/52-owner-management.md) | 기획 | 운영대행(B) — owners, contracts (fee type as settings), monthly owner statements (Excel + PDF), owner portal `/portal` |
| [AI Pricing Product](./product/53-ai-pricing-product.md) | 기획 | 주력 ② — PriceLabs A+, price-owner lock per date × room, overrides, change log source |
| [Self Check-in Productization](./product/54-self-checkin-productization.md) | 기획 | 주력 ③ — remove company hardcoding, door codes as secrets (Vault), regional legal rule table |
| [Reports](./product/55-reports.md) | 기획 | Beds24-style reports without 60 copies — one report = measure × date basis (stay-night split · check-in · check-out · booking · invoice · payment) × grouping × filters, named presets, Excel + PDF |
| [Integrations Settings](./product/56-integrations-settings.md) | 구현(1차) | 설정 › 연결 — Slack(알림마다 채널 · 웹훅 · 끊기) · Beds24(코드 넣기 → 확인 → 끝 · 다시 연결 · 끊기 · 연결 더하기 · 기본 연결로 받기), PC `/admin/settings/integrations` · 모바일 `/mobile/settings/integrations`, PMS 0-C-3 |
| [Integrations Provider Scopes](./product/56a-integrations-provider-scopes.md) | 조사(2026-12-08) · 구현 전 | 56 부록 — 서비스별 읽기 · 쓰기 · 지우기 · 받기 권한 표 · 인증 · 제한 · 「최대 범위」 스코프(Beds24 · PriceLabs · Slack · Telegram · LINE WORKS · Teams · LINE · WhatsApp · 카카오 · Google Calendar · freee · RemoteLOCK · 원격 MCP) |
| [Webhooks](./product/56b-webhooks.md) | 결정 · 시안 확정(2026-12-24) · 구현 중 | 56 부록 — 회사가 지정한 주소(Zapier · Make · n8n)로 알림 사건 보내기: 결정 W1~W6 · 서명 · 다시 보내기 · 보안 · 화면 |
| [Activity Log](./product/57-activity-log.md) | 구현(1~3단계 — 바닥 · 화면 · 기능별 기록, 운영 반영 2026-12-07) | 「로그」 — 직원 · 시스템 행동 기록 한 곳, `activity_log.view` + 민감 줄은 기능 권한, IP · 기기 대표 · 개발자만, 보관 7/2/1년 · 고칠 수 없음, 1분 묶기, Excel + PDF |
| [Service Pause](./product/58-service-pause.md) | 운영 반영 끝(2026-12-14) | 서비스 점검 모드 — Foldy 전체 접속 막기 · 열린 화면 실시간 덮개 · 안내 문구(ko · ja · en · 추천 문구) · 운영자 통과 · 웹훅/크론 계속, `/ops/service-pause` |
| [Guest Country](./product/59-guest-country.md) | 구현(1차 · 운영 반영 · 과거 예약 채우기 끝 2026-12-17) | 「국가별 예약」 — 나라별 예약 · 박수 · 건물별 분포, 판정 근거(채널 · 번호 · 언어 추정) 저장 · 모름 항상 표시, 어드민, PC + 모바일, Excel + PDF |

## Design Docs

| Document | Status | Purpose |
|---|---:|---|
| [White Redesign](./design/05-white-redesign.md) | Living | 지금 디자인 기준 — 흰 바탕 + 보라 `#7A52E6` · 한글/일본어 글꼴 규칙 (2026-10-15 구현) |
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
| [Native App QA](./engineering/native-qa.md) | Living | 직원 앱 오류 분류와 반복 검사 |
| [Linen Defect Technical Design](./engineering/08-linen-defect-technical-design.md) | Living | Implemented linen schema, RLS, and action design |
| [Todo / Task Technical Design](./engineering/09-todo-task-technical-design.md) | Living | Implemented task, sharing, recurrence, and calendar design |
| [Attendance / Payroll Technical Design](./engineering/11-attendance-payroll-technical-design.md) | Living | Implemented attendance and hourly gross-pay technical design |
| [Staff Suggestions Technical Design](./engineering/12-staff-suggestions-technical-design.md) | Living | Implemented visibility-aware suggestion technical design |
| [Bug Report Technical Design](./engineering/13-bug-report-technical-design.md) | Living | Implemented bug-report schema, RLS, actions, and notification design |
| [Permission Architecture](./engineering/14-permission-architecture.md) | Living | Role + per-user grant/deny permission structure (source of truth for 27) |
| [Self Check-in Technical Design](./engineering/16-self-checkin-technical-design.md) | Draft | Kiosk tablet stack (Kotlin · Jetpack Compose native app), checkin schema, API |
| Multi-tenant appendix | Draft | [17a 0-A·B·E](./engineering/17-appendix/17a-0ABE.md) · [17b 0-C](./engineering/17-appendix/17b-0C.md) · [17c 0-D](./engineering/17-appendix/17c-0D.md) · [17e 0-G](./engineering/17-appendix/17e-0G.md) · [17f 0-J 역할](./engineering/17-appendix/17f-0J-roles.md) · [17g J6c 옛 역할 지우기](./engineering/17-appendix/17g-J6c-role-removal.md) |
| [Guest Search No-links Runbook](./engineering/18-guest-search-no-links-runbook.md) | Living | 고객 메시지 검색 색인에서 링크 빼기 — 운영 적용 3단계 · 확인 · 되돌리기, 47 · 04 · 05 에 옮길 내용 |
| [Multi-tenant Foundation](./engineering/17-multi-tenant-foundation.md) | Draft | PMS 제품화 0단계 설계 — 조직별 Beds24 연결 · 건물 데이터 · 조직 고르기 · 조직 분리 점검 · 지역 설정 (부록 `17-appendix/`, 0-F 조직 조건 목록 [`17d`](./engineering/17-appendix/17d-org-scope-inventory.md) — 자동 생성) |

## Archive

지금 기준이 아닌 지난 계획 · 끝난 작업 기록(2026-10-26 옮김). 참고만 한다.

| Document | Purpose |
|---|---|
| [STAY ARI Migration Overview](./archive/31-stay-ari-migration-overview.md) | 판매 캘린더 · 자동화 이식 기록(2026-10-23 끝) |

## Current Delivery Checklist

- [x] Core mobile and admin surfaces implemented
- [x] Data model and feature-specific RLS documented
- [x] Supabase project direction confirmed
- [x] Environment variable names documented
- [x] i18n key strategy and hardcoded-string guard established
- [x] Light-mode-only white + purple (#7A52E6) theme contract established (see design/05-white-redesign.md)
- [ ] Complete physical-device/browser E2E and rollout checks (current list: `planning/19-open-tasks.md`)
- [ ] Verify migration history and required secrets separately for each deployment environment

## Open Decisions To Resolve Soon

- Remaining physical-device QA and production rollout checks (`planning/19-open-tasks.md`)
- Native app direction decided 2026-12-08: staff mobile app moves to React Native (Expo) after PMS stage 0 (`planning/23-mobile-native-rn-decision.md`). Any dark-mode direction still requires a new explicit decision

## Maintenance Rule

When a document changes status or a new document is added, update this index.
