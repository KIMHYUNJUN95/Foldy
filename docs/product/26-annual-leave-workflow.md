# Annual Leave / 연차 Workflow

> **2026-07-13 — 승인자 관리 sub-tab removed.** Approver granting is unified onto the **Users
> screen** (`/admin/users/[id]`), where payroll-admin, leave-approver, platform-developer,
> `manage_users`, and time-bound permission overrides are managed together. The former
> 연차 콘솔 **승인자 관리** sub-tab (`leave-approvers-view.tsx`) was removed and the leave section now has
> **5 sub-tabs** (승인 심사 / 팀 캘린더 / 직원 잔여·부여 / 문서 / 이력). The backend helpers
> (`listAdminApprovers` / `setLeaveApprover` in `annual-leave-admin-server.ts`) are retained as shared
> backend helpers. Historical entries below
> that describe the 승인자 관리 tab record its prior state and are kept for provenance. See
> `docs/product/27-permission-override-workflow.md` and `docs/product/05-admin-web-ia.md`.

Status: **implemented across mobile and admin.** Hire-date/balance setup, request submission,
draft resume/cancel/history/calendar, admin proxy/self request, approval/rejection/revoke, team calendar,
employee balance/grant management, document numbering and printable 休暇届, ledger, and Excel/
print-to-PDF exports are wired to real data. Approver assignment lives on `/admin/users/[id]`. This is
the target annual-leave workflow
for salary-based regular employees. Hourly staff are excluded. The goal is to remove paper approvals
while keeping the current company form (photographed 2026-07-06, see "Paper form reference" below) as
the visual and document reference.

## Goal

- employee submits annual-leave request from either mobile or admin dashboard
- one approver out of two company approvers can approve it
- approval automatically generates the official company leave document
- electronic signature is supported
- staff and admins can review leave history through a calendar

## Confirmed policy

- target users are salary-based regular employees only
- hourly staff are excluded
- leave becomes available exactly 6 months after hire date
- first grant at eligibility is 10 days
- after that, the accrual increases by tenure year
- basic accrual tops out at 20 days
- 4-year bonus leave is separate from the accrual cap and adds 4 more days
- leave type includes full-day leave plus morning and afternoon half-day leave
- date calculation is based exactly on the hire date
- either the VP or the CEO can approve the request
- one approval is enough to complete approval

### Paper form reference (photographed 2026-07-06)

The actual company form is titled 休暇届 (leave notification). Fields: 申請日 (application date), 氏名
(name), 期間 (period), 休暇区分 (leave category — 有給休暇/paid, 慶弔休暇/bereavement, 特別休暇/special,
その他/other, exactly the four types already implemented), 事由 (reason), 緊急連絡先 (emergency
contact). Bottom approval row has three stamp boxes: **本人**(applicant) / **部署長**(department
head) / **専務**(senior managing director). Confirmed: 部署長 on this form is the company's 대표/CEO,
so the two stamp boxes map to "either VP or CEO approves" above — not a 3-step sequential chain.

### Approval workflow policy (confirmed 2026-07-06)

- Approver = any member flagged as an approver; either the department-head/대표(CEO)-flagged member
  or the senior-managing-director/전무-flagged member approving completes the request (one approval).
- Attachments are optional (not required to submit).
- Electronic signature is an approval **stamp**: clicking "approve" records the approver's name and
  timestamp, filling the corresponding stamp box on the eventual printed document. Not a drawn/canvas
  signature.
- Document output replicates the paper form in a print-optimized HTML view with browser print-to-PDF.
  A server-generated PDF library is not used because the current output contract does not require it.
- Rejecting a request does NOT require a reason (confirmed 2026-07-06) — unlike attendance-correction
  rejection, which does. Any future reject action/UI for leave should make the reason field optional,
  not mandatory.

### Where approval happens (confirmed 2026-07-06; approval queue implemented 2026-07-07)

The approval queue and approve/reject action are an **admin web dashboard** feature
(`/admin/attendance/leave`, mirroring the existing correction-review queue at
`/admin/attendance/queue`), not a mobile screen. Mobile is the employee-facing surface (submit/view
own requests); the PC dashboard is the manager-facing surface (review/approve org-wide). Document
output is implemented in the document sub-tab from approved request data.

### Leave types (confirmed 2026-07-06)

There are four request types, each with different balance/payment behavior — they are NOT four
labels on the same pool:

| Type (code key) | Label | Behavior |
| --- | --- | --- |
| `annual` | 경조 휴가 (bereavement) | Fixed 3 paid days per request, company-granted, independent of the
  hire-date accrual pool below. Any days beyond 3 for the same occasion must come from the
  employee's own 유급 휴가 (paid-leave) balance. |
| `paid` | 유급 휴가 (paid leave) | Draws from the hire-date accrual pool (the accrual table below). |
| `special` | 특별휴가 (special leave) | Draws only from the one-time 4-year +4-day bonus pool — never
  mixed with the 유급 휴가 pool. |
| `other` | 기타 (other) | Unpaid. No balance is deducted. |

Implemented in `src/components/attendance/leave-form.tsx`: selecting 경조 휴가 auto-fills a fixed
3-day range and hides the half-day toggle (bereavement isn't taken as a half day); selecting 기타
shows an "unpaid" hint. Implemented in `src/lib/annual-leave.ts`: `computeAnnualLeaveSummary` returns
`baseRemaining` (유급 휴가 pool) and `bonusRemaining` (특별휴가 pool) as two separate numbers, with
independent `usedDays`/`specialUsedDays` inputs so usage from one type can never draw down the other.

### Accrual table (confirmed 2026-07-06)

Grants are calculated purely from hire date, as a sequence of dated events:

| Timing from hire date | Grant |
| --- | --- |
| +6 months | 10 days (first grant) |
| +1y6m | 11 days |
| +2y6m | 12 days |
| +3y6m | 14 days |
| +4y6m | 16 days |
| +5y6m | 18 days |
| +6y6m onward, yearly | 20 days (cap, repeats every year after) |
| +4 years (one-time, separate) | +4 bonus days (outside the 20-day cap) |

Reference implementation: `src/lib/annual-leave.ts` (`getScheduledGrants`), covered by
`src/lib/__tests__/annual-leave.test.ts`.

### Carryover / expiration (partially confirmed 2026-07-06)

- Unused leave from a given grant lapses **2 years** after that grant's date — confirmed.
- What happens to leave older than 2 years (e.g., whether some categories are exempt, or whether
  the 2-year window itself may later change) is **still unconfirmed** — pending an internal company
  check. `LEAVE_EXPIRY_YEARS` in `src/lib/annual-leave.ts` is kept as a single named constant so this
  can be adjusted later without touching the grant schedule.
- The employee's self-entered starting balance (see below) is treated as opaque — the engine does not
  apply the 2-year expiration to it, since its underlying grant history/dates aren't known. Only
  automatic grants issued after that entry point are tracked with a 2-year expiry.

### Backend — Phase 1 build snapshot (implemented 2026-07-06; superseded by later phases)

This section records the first narrow slice (`profiles.hire_date` + self-entered balance baseline,
migration `202607060001_annual_leave_hire_date_baseline.sql`). Request, approval, document, and admin
workflows were implemented in the later phases documented below.

- The employee enters their own hire date **and** current remaining leave balance directly (no
  admin-mediated request), from the "hire date missing" screen (`leave-exception.tsx`, `missing`
  variant). Saved via `setAnnualLeaveBaselineAction` (`src/app/mobile/attendance/leave/actions.ts`,
  service-role) into `profiles.hire_date` + the `annual_leave_baselines` table (see
  `docs/engineering/04-data-model.md`). No admin edit UI yet, and hourly-staff exclusion is not
  enforced at this layer yet — both still open work.
- `leave-home.tsx` now receives the computed summary (`computeAnnualLeaveSummary`) as a prop from the
  server page (`src/app/mobile/attendance/leave/page.tsx`, which reads the DB via
  `getMyAnnualLeaveSummary`) instead of reading `localStorage` — the earlier localStorage bridge has
  been removed. Recent-requests list and accrual rule copy are still static mock data — usage-day
  deduction is not wired to real submitted/approved leave requests yet (there is no leave-request
  table; that's part of the not-yet-designed approval workflow above).
- Hire-date selection uses the canonical bottom-sheet pattern (`src/components/attendance/hire-date-picker.tsx`),
  not a native `<input type="date">` — the native control's own calendar chrome isn't localized by this
  app and was rendering Korean regardless of the selected language, violating the ko/ja/en rule. This
  picker does real month/year navigation (any past date is selectable; future dates are disabled).
  Tapping the month/year label switches to a year-stepper + 12-month grid (jump straight to a given
  year instead of paging month-by-month, since hire dates can be many years back).

### Backend — Phase 2, stage 1 build snapshot (implemented 2026-07-06; superseded)

This slice added request submission + self-cancel. Migration
`202607060002_annual_leave_requests.sql` adds `annual_leave_requests` and
`memberships.leave_approver_role`; approval, queue, and document output were completed in later stages.

- `leave-form.tsx` submits/saves-draft via `submitLeaveRequestAction`
  (`src/app/mobile/attendance/leave/actions.ts`); its date pickers were converted from a hardcoded
  July-2026 mock calendar to a real month/year-navigating one (`leave-date-picker.tsx`, mirroring
  `hire-date-picker.tsx`) — necessary, since submitting fake hardcoded dates to a real backend would
  have been actively wrong.
- `leave-home.tsx`'s recent-requests list and pending-count mini-stat, and `leave-history.tsx`'s full
  list + status filter + self-cancel, all read real data now — no more `RECENT`/`REQS` mock arrays.
- `leave-done.tsx` and `leave-cancel-done.tsx` (redesigned 2026-12-01) read the real request via `?id=`
  (server re-read, never trusting the URL). Layout: 44px round mark + 28/34 title + grey subtitle, 48px
  value rows with 0.5px separators, inline buttons at the end of the content ("연차 홈" grey 1fr /
  "신청 내역 보기" purple 2fr — no fixed bottom bar), two columns at `tablet:`. Done screen rows: type ·
  dates (Intl, e.g. "12월 7일 (월) – 12월 8일 (화)", one day if same) · days (English day/days) ·
  emergency contact · request no. Progress is 3 steps: submitted (time formatted in Asia/Tokyo) →
  waiting for approval (current; "one of the approvers confirms" — approvers are the vice president /
  CEO, one is enough, no hard-coded approver name) → confirmed on approval (leave form auto-created).
  Cancel screen: "신청을 취소했어요 / 승인 전에 취소해서 남은 연차는 그대로예요" with dates + days only —
  balance is deducted only on approval and only `requested` requests can be cancelled, so there is no
  "restored +N" line. Formatting helpers: `src/lib/annual-leave-done-format.ts`.
- Usage deduction (approved requests reducing `computeAnnualLeaveSummary`'s `usedDays`/
  `specialUsedDays`) is still not wired — there's no way for a request to reach `approved` status yet.

### Backend — Phase 2, stage 2 (implemented 2026-07-07)

This dated stage added approval review; document output followed on 2026-07-08. No new migration was needed;
this stage reuses the approval/reject columns already added by `202607060002_annual_leave_requests.sql`
(`approved_by_user_id`/`approved_role`/`approved_at`/`rejected_by_user_id`/`rejected_reason`/
`rejected_at`) and `is_leave_approver()` / `memberships.leave_approver_role`.

- New route `/admin/attendance/leave` with a new "연차"/"年次"/"Leave" tab in the attendance console
  subnav (`src/components/admin/attendance/attendance-subnav.tsx`). Server page
  (`src/app/admin/attendance/leave/page.tsx`) gates on `requireAdminPageSession` + `is_leave_approver`
  — non-approvers see a permission-denied card instead of the queue.
- Backend: `src/lib/annual-leave-approvals-server.ts` — `getAdminLeaveQueue` (org-wide request queue +
  summary), `getAdminLeaveApprovalDetail` (request detail + computed balance impact + same-period
  overlapping leave), `approveLeaveRequestForApprover` (the approval "stamp": `status` → `approved`,
  records `approved_by_user_id`/`approved_role`/`approved_at`, only from `requested`),
  `rejectLeaveRequestForApprover` (`status` → `rejected`, reason optional, per confirmed policy). All
  four are service-role, organization-isolated, and re-verify the caller is an approver (platform admin
  or a membership with `leave_approver_role` set). Server actions:
  `src/app/admin/attendance/leave/actions.ts` (approve/reject), `detail-actions.ts` (detail wrapper).
- Frontend: `src/components/admin/attendance/leave-queue-client.tsx` — 3 summary cards (승인 대기 건수·
  일수 / 이번 주 승인 휴가자 / 잔여 부족·미도래 경고), status-group tabs (승인 대기/승인 완료/반려·취소/
  전체, client-side filter), leave-type filter (유급/경조/특별/기타), search, table, right-side detail
  panel (request info · balance impact · same-period overlap · approval timeline · approve-stamp/reject
  actions). i18n: `admin.leaveConsole.*` + `attendanceConsole.tabLeave` added ko/ja/en.
- **Toolbar refinements (2026-07-07):** summary card 1 counts requests in 건/件/cases (not 명/people);
  the sort control is a real dropdown (신청 순 / 일수 많은 순); the type & sort chip popovers drop
  straight down under their trigger (`ChipDropdown` gained `align`/`fitTrigger` props, defaults keep the
  attendance queue's existing right-align). Branch/building filter was intentionally dropped (Foldy
  has no user↔building association in the schema; confirmed not needed 2026-07-07).
- **Pixel-fidelity pass, Phase 1 (implemented 2026-07-07):** sort now has all 4 handoff options (신청
  순/기간 임박순/일수 많은 순/이름순, client-side). Pending requests whose start date is within 5 days
  get a left-edge orange row indicator (`.qtbl tr.urgent`, Tokyo-date based). The detail drawer's "잔여
  영향" (balance impact) block now renders the handoff's visual before→after progress bar
  (`.limpact`/`.limpact__bar`, added to `admin-console.css`) instead of a plain text line. The 5-view
  sub-tab bar (승인 심사/팀 캘린더/직원 잔여·부여/승인자 관리/문서) is now clickable — the 4
  not-yet-built views render a shared "곧 제공됩니다" (`lvsoon`) placeholder card instead of doing
  nothing when clicked.
- **Admin request creation — proxy + self (implemented 2026-07-07):** the toolbar has two buttons —
  **대리 신청** (file a request on behalf of an active employee, employee picker) and **내 연차 신청**
  (the admin's own request). Both open `leave-request-modal.tsx` and submit through
  `createAdminLeaveRequestAction` → `createAdminLeaveRequest` (`src/lib/annual-leave-admin-server.ts`),
  which reuses `createLeaveRequest`, snapshots the target's `profiles.name` as `applicant_name`, and
  normalizes day count exactly like the mobile form (경조=fixed 3 full days, half-day=0.5 single day,
  else inclusive range). The request enters the queue as `requested`. Target must be an **active** org
  member (`listLeaveApplicants` returns active-only). Any admin-web user may create for self or proxy
  (the console is a management surface; the page gate already restricts to admin-web roles).
- **Historical stage-2 gaps (later status noted):**
  - Branch/building filter and queue export: excluded.
  - Approved usage feedback was not part of this dated slice; it is now wired through
    `sumApprovedLeaveUsage`, so mobile/admin balances agree.
  - No notification is sent to the applicant on approve/reject in this slice.

### Admin sub-tabs — historical design pass (2026-07-08; later backend-wired)

The remaining sub-tabs first shipped as static design views. The next sections document their real
backend wiring; they no longer run on mock-only data.

- **팀 캘린더** (`leave-team-calendar.tsx`): TimeTree-style month grid, continuous multi-day bars,
  greedy lane packing for overlaps, AM/PM half-day badges, arbitrary year/month navigation.
- **직원 잔여·부여** (`leave-balance-view.tsx`): balance table + staff detail drawer with grant-schedule
  timeline and an inline hire-date/grant editor (mock only — no recalculation persisted).
- **승인자 관리** (`leave-approvers-view.tsx`): approver summary banner + member table with toggle
  switches; the current admin's own row is locked; minimum-one-approver guard is UI-only here.
- **문서 (休暇届)** (`leave-documents-view.tsx`): 296px staff list (approved-document holders only) →
  document row list (문서번호/유형/기간/일수/승인자) → an A4 (210mm×297mm) form viewer that
  auto-scales to the stage width and reproduces the actual company 休暇届 form (title with double
  underline, 申請日 fill-in date, 氏名/期間/休暇区分/事由/緊急連絡先 table, 本人/部署長/専務 stamp
  row with a red circular seal on the deciding approver's box). "인쇄/PDF" calls `window.print()`;
  `@media print` (global, not `.adm`-scoped) hides everything except `#docSheet` and forces
  `@page { size: A4; margin: 0 }`. The 休暇届 form text itself (title, field labels, 上記の通り…) is the
  actual Japanese company form wording, not app UI copy, so it is hardcoded rather than run through
  `dictionary.*` — only the surrounding screen chrome (staff-list header, buttons, meta line) is
  translated ko/ja/en via `admin.leaveConsole.docs*`.
  - Uses the existing `--font-noto-jp` (Noto Sans JP, already loaded in `src/app/layout.tsx`) rather
    than adding a new Noto Serif JP font load; letter-spacing/size were matched to the handoff instead.
  - Document output as a **real, backend-generated** artifact is now built — see "문서 (休暇届) — backend
    wiring (2026-07-08)" below.

### 문서 (休暇届) — backend wiring (2026-07-08)

The 休暇届 is now generated from the real approved request (no separate documents table — the printable
form is derived from the `annual_leave_requests` row; only the number is persisted):

- **Document number `AL-YYYY-MM-NNN`** — `YYYY-MM` is the approval month (Asia/Tokyo), `NNN` a zero-padded
  per-organization/month sequence. Assigned when a request is approved, in `approveLeaveRequestForApprover`
  (`src/lib/annual-leave-approvals-server.ts`) as a **best-effort** step: it never blocks the approval, and
  on a unique-violation race with a concurrent approval it recomputes and retries. Migration
  `202607080001_annual_leave_document_number.sql` adds `annual_leave_requests.document_number` + a partial
  unique index `(organization_id, document_number)` and **backfills** existing approved requests. **This
  migration must be applied** for numbers to appear; until then `listLeaveDocuments` returns `[]` and the
  approval still succeeds (numberless).
- **View data** — `listLeaveDocuments` (`src/lib/annual-leave-admin-server.ts`) returns approved requests
  that have a document number, joined with the applicant's org role and the approver's name; the client
  (`leave-documents-view.tsx`) groups by employee and renders the A4 休暇届. The stamp box is filled by the
  approver's `approved_role`: `department_head` → 部署長, `senior_managing_director` → 専務; 本人 shows the
  applicant's initial. **0-J J3c (2026-12-10): the 「承認」 box now always shows the actual approver's first character
  (`approved_by` → name, same `leaveStampChar` as 本人, `src/lib/leave-document-stamp.ts`); no name → generic 「印」. The
  role-based single-person stamp (`LEAVE_STAMP_ROLE`) is gone; `approved_role` is kept but written as null and not read.** 申請日 = submitted_at (Tokyo). "인쇄/PDF" still calls `window.print()`.
- Empty state (`docsEmptyTitle`/`docsEmptyBody`) shown when there are no approved documents yet.
- Not carried over: the mock's "원본 신청 보기" button (would deep-link to the request detail) was dropped;
  a real print/PDF **template** beyond the on-screen A4 form is still a possible follow-up.

### Admin sub-tabs — backend wiring (implemented 2026-07-08)

Three of the four sub-tabs are now wired to real Supabase data (문서 is covered separately above).
No new migration was needed for these three — this reuses `annual_leave_requests`,
`annual_leave_baselines`, `profiles.hire_date`, and `memberships.leave_approver_role`.

- **팀 캘린더** (`leave-team-calendar.tsx`): now driven by the org-wide **approved** requests the queue
  client already holds (`initialItems.filter(status === "approved")`) — no separate fetch. Each bar
  carries its real request id; clicking a bar opens the **same request detail drawer** as the review
  queue (`LeavePanel`, keyed by request id), reused read-only for approved requests (its
  approve/reject actions are hidden when `status !== "requested"`). This mirrors the handoff, where a
  calendar bar's `data-panel` points at `req:<id>`.
  - **Empty day cell → new request (2026-07-08):** clicking an empty day cell opens a small popover
    (대리 신청 / 내 연차 신청) that launches `leave-request-modal.tsx` with that date pre-filled
    (`prefillDate`). Bars and empty cells never conflict — `.ttbars` is `pointer-events:none` with only
    `.ttbar` clickable, so bar clicks open the detail drawer and empty-space clicks fall through to the
    cell handler. A hover "+" affordance on cells signals the action; the popover closes on scrim-click
    or Esc.
- **직원 잔여·부여** (`leave-balance-view.tsx`): server `listAdminLeaveBalances`
  (`src/lib/annual-leave-admin-server.ts`) returns one row per active salary-based employee
  (오늘 시급인 사람 제외 — 고용 형태 이력의 그날 줄, 줄이 없으면 결정 6 기본값(아르바이트만 시급), 회사 이력 한 번 읽기 · 0-J J3d 2026-12-10), with balances from `computeAnnualLeaveSummary`.
  **Approved** 유급 leave is deducted from the base pool and **approved** 특별 leave from the bonus
  pool (경조/기타 draw from neither) — this is the point where approved usage finally feeds the balance
  calc for the admin view. `grant` is reported as `remaining + used` so "remaining / grant" always
  reconciles; 소멸 예정 surfaces the earliest bucket lapsing within 180 days; 미도래 = no baseline yet.
  The drawer's hire-date/grant editor persists via `saveEmployeeLeaveBaseline` →
  `setAnnualLeaveBaselineForUser` (writes `profiles.hire_date` + upserts `annual_leave_baselines`),
  behind `saveEmployeeLeaveBaselineAction` (approver-gated). Employee role labels come from
  `dictionary.roles`.
- **승인자 관리** (`leave-approvers-view.tsx`): server `listAdminApprovers` lists active non-hourly
  members (current approvers first), `isApprover = leave_approver_role is not null`. The toggle grants
  /revokes via `setLeaveApprover` → `setLeaveApproverAction` (approver-gated) writing
  `memberships.leave_approver_role`. **Confirmed 2026-07-08:** the mock's plain on/off toggle is kept;
  enabling stores `'department_head'` by default (the `'department_head'`=部署長 vs
  `'senior_managing_director'`=専務 distinction only affects the eventual stage-3 document stamp box —
  `is_leave_approver()` only checks for a non-null value, so either grants approval today). Server-side
  guards: the current admin can't remove their own right (their row shows a 잠금 chip, `locked`), and
  the org must always keep **at least one** approver (`min_one_approver`). The **소속** column has no
  data source — Foldy has no user↔building association (same reason the queue's branch filter was
  dropped 2026-07-07) — so it renders "—".
- Management writes (`saveEmployeeLeaveBaselineAction`, `setLeaveApproverAction`) re-verify the caller
  is a leave approver server-side via `isSessionLeaveApprover` (exported from
  `annual-leave-approvals-server.ts`), on top of the page-level `requireAdminPageSession` gate.
- **Still not built:** applicant notification on approve/reject. (Hourly-staff exclusion now reads
  `employment_type_history` as of the leave start date / today — 0-J J3d 2026-12-10, `src/lib/employment-type.ts`; no row → role default: 아르바이트만 시급.) (문서 real generation is
  now built — see "문서 (休暇届) — backend wiring".)

## Recommended user entry flow

### Mobile

1. New employee signs up with an employee code.
2. The signup flow asks for hire date if it is missing.
3. Existing users who do not have a hire date yet are prompted the first time they open annual leave.
4. The mobile home shows a clear annual-leave entry card.
5. The request form opens from that card.

### Admin

1. Admins can open the same annual-leave request form from the dashboard.
2. Admins can edit missing hire dates from the employee detail screen.
3. Admins can review requests in an approval queue.
4. Approved requests automatically generate the signed document.

## Screens to build

- annual leave home / shortcut card — **built**
- annual leave request form — **built**
- annual leave history — **built** (list + filter + self-cancel + resume/continue/swipe-delete drafts)
  — 임시저장 밀어서 지우기는 서버를 기다리지 않고 줄이 바로 접힌다(2026-10-21 공용 `.row-collapse`). 실패하면 다시 펴지고 오류 햅틱.
- annual leave history calendar — **built** (mobile L5, real month navigation + real approved-only,
  org-wide data)
- request detail / approval status — **built** (read-only detail sheet in history)
- hire-date missing prompt — **built**
- approval queue (`/admin/attendance/leave`) — **built** (2026-07-07)
- request detail drawer (approver-facing, with approve/reject) — **built** (2026-07-07, right-side
  panel in `leave-queue-client.tsx`); an approved request also has a **승인 취소(revoke)** action
  (2026-07-09) that sets it to `cancelled` (balance auto-restored, dropped from calendar/documents)
- backdated requests — leave can be filed for **past dates** on both mobile and dashboard (2026-07-09;
  e.g. urgent leave taken first, paperwork filed after). Only the mobile picker had blocked past days.
- admin dashboard team calendar / employee balance-grant management / approver management sub-tabs —
  **built + backend-wired** (2026-07-08); team calendar bar → read-only request detail drawer
- admin dashboard 문서 (休暇届) sub-tab — **built + backend-wired** (2026-07-08): AL-YYYY-MM-NNN number on
  approval, 休暇届 rendered from the real approved request
- admin dashboard 이력 (승인 장부) sub-tab — **built** (2026-07-09): read-only ledger of every request
  (draft excluded) with 신청자·유형·기간·일수·상태·처리자·처리일시·문서번호·사유, status filter, search,
  and a **date range filter (added 2026-07-14)** + **Excel/PDF export (2026-07-14; the earlier
  client-side Blob CSV was removed)**. Server: `listLeaveLedger`. See "2026-07-14 이력·잔여 내보내기 +
  날짜 피커 공용화" below.
- employee leave balance/grant management — built; a separate grant-event ledger remains optional
- document preview / print — **built** (on-screen A4 + `window.print()`); a dedicated PDF export template
  beyond browser print is a possible follow-up

### Mobile UX notes

- All typing fields on the mobile leave forms (reason `.ftext`, emergency-contact `.finput input`,
  and the baseline-setup number input) use `font-size: 16px`. iOS Safari auto-zooms the viewport
  when focusing a text field smaller than 16px; 16px keeps the page at its mobile size on focus while
  leaving pinch-zoom available elsewhere. Do not lower these below 16px (fixed 2026-07-06).

## Document output

- the company leave form should keep the current paper layout as the reference (photo on file, see
  "Paper form reference" above)
- print output should match the same layout; PDF is a stretch goal — no PDF-generation library exists
  in this project yet, so the interim plan is a print-optimized HTML view (browser print-to-PDF)
- the approved document should be generated automatically after approval
- the document should include the request details, approval timestamp, approver identity, and the
  stamp (button-click approval, not a drawn signature — confirmed 2026-07-06)
- the selected leave type should be visually marked with the matching color in the generated form
- the request form should keep the same leave-type options as the paper form and carry the selected
  option into the output with an automatic color fill
- morning half-day and afternoon half-day requests should be supported in the same form and output

## Calendar requirements

- **confirmed 2026-07-06:** the mobile calendar (L5) shows every employee's leave, including the
  viewer's own — not a self-only view. Only **approved** leave appears; pending/rejected/draft/
  cancelled requests are never shown org-wide (RLS: `annual_leave_requests_org_approved_select`,
  migration `202607060003`).
- admins have a team-wide calendar view on the dashboard using the same approved-only source and the
  shared request detail panel.

## Open questions

- whether leave older than the confirmed 2-year carryover window behaves differently for any leave
  category, and whether the 2-year window itself is final (pending company confirmation)
- exact print/PDF fidelity requirements against the paper form once stage 3 is scoped

## 2026-07-14 이력·잔여 내보내기 + 날짜 피커 공용화

Part of a console-wide export/date-picker unification (see `docs/product/07-cleaning-workflow.md`,
`docs/product/09-lost-found-workflow.md`, `docs/product/10-order-request-workflow.md` for the same
pattern applied to other admin lists).

- **이력 (`leave-ledger-view.tsx`) — new date range filter.** The ledger previously had no date filter
  (status filter + search only). It now also has a date range control (shared `AdminDateRangePicker`),
  filtering client-side on each entry's `processedAt`. The initial range spans the earliest to the
  latest `processedAt` in the loaded set (today if no entries), so nothing is hidden on first paint —
  narrowing is opt-in.
- **이력 export = Excel + PDF (was client-side Blob CSV).** `exportLeaveLedgerWorkbook` /
  `exportLeaveLedgerReport` (`src/app/admin/attendance/leave/actions.ts`) replace the old in-browser CSV
  Blob download. Approver-gated (`isSessionLeaveApprover`). The client sends the rows it is currently
  showing (status/search/date filtering already happened client-side over an already-hydrated array);
  every visible label is still resolved server-side from the actor's own locale.
- **잔여 (`leave-balance-view.tsx`) — export button implemented (was a toast-only stub).**
  `exportLeaveBalanceWorkbook(userId?)` / `exportLeaveBalanceReport(userId?)` (same actions file) —
  approver-gated, re-queries `listAdminLeaveBalances` server-side (a snapshot, not date-filtered). The
  toolbar button exports **all** staff; the staff detail drawer footer button exports that **one**
  employee only (`userId` passed through).
- Both new export pairs render through the canonical admin table exporters
  (`src/lib/admin-table-workbook.ts` / `admin-table-report.ts`) — the same green-ledger template used
  across the whole admin console.
- **연차 신청 모달 (`leave-request-modal.tsx`)** — start/end date fields changed from native
  `<input type="date">` to the shared `AdminDatePicker`. End date stays read-only when the leave type is
  경조 (bereavement, fixed 3 days) or a half-day type.
- **잔여 탭 드로어의 입사일 수정** — the hire-date field in the employee detail drawer's inline editor
  also changed from a native `<input type="date">` to `AdminDatePicker`.

## Next step

Approval review (stage 2), the team calendar / balance / approver sub-tabs, and 문서 (休暇届, stage 3 —
AL-YYYY-MM-NNN number on approval + form generated from the approved request) are all implemented and
backend-wired (2026-07-08). Approved usage feeds both the admin balance view and — as of 2026-07-09 — the
**mobile** self-summary + the request-modal preview, via the shared `sumApprovedLeaveUsage` helper
(`annual-leave-server.ts`), so mobile and admin balances always agree. The document-number migration
`202607080001` has been applied to production. Remaining follow-up work, in no fixed order: applicant
notification on approve/reject (**deferred** to the end-of-development notification redesign);
hourly-staff exclusion by real
`employment_type` rather than membership role; and a dedicated PDF export template beyond browser print.

## 신청자 이름 · 일수는 서버가 정한다 (2026-10-01)

직원 신청(`submitLeaveRequestAction`)이 화면이 보낸 `applicantName` 과 `daysCount` 를 그대로 저장했다.
화면만 바꾸면 **남의 이름으로 신청**(관리자 큐·팀 캘린더에 그 이름으로 뜬다)하거나 **10일 기간을 0.5일로**
낼 수 있었다. 관리자 대리 신청은 처음부터 서버에서 정했다.

- 이름: 세션 프로필 이름(없으면 `attendance.userFallback`). 액션 입력에서 `applicantName` 제거.
- 기간·단위·일수: `normalizeLeaveDays` (`src/lib/annual-leave.ts`, 순수) — 경조=시작일부터 고정 3일 종일,
  반차=시작일 하루 0.5일, 그 외=양끝 포함 일수. 액션 입력에서 `daysCount` 제거. 관리자 대리 신청
  (`createAdminLeaveRequest`)도 같은 함수를 쓴다. 테스트 `src/lib/__tests__/annual-leave.test.ts`.
- 화면 동작은 그대로다 — 폼이 이미 같은 규칙으로 보여 주고 있었다.

## 승인 화면 실시간 갱신 (2026-10-15)

- PC 연차 승인 화면(`/admin/attendance/leave`)은 새로고침 없이 바뀐다 — 직원이 신청 · 취소하거나 다른 승인자가
  승인 · 반려하면 열어 둔 화면의 목록 · 탭 숫자 · 근태 탭 배지가 바로 갱신된다(새 줄은 LiveWash 로 위에서 끼어든다).
- 방식: 테이블 변경 신호만 받고 서버 렌더를 다시 받는다(공용 `AdminLiveRefresh`). 클라이언트 목록은 서버 목록이 새로 오면
  그대로 받는다(서버가 기준). DB: `docs/engineering/04-data-model.md` → 「2026-10-15 `annual_leave_requests` — Realtime 활성화」.

## 결재 권한 = 권한 키 `leave.approve` (2026-10-21)

결재자는 더 이상 `memberships.leave_approver_role` 표시가 아니라 권한 키 `leave.approve`(역할 기본 어드민, 사람마다 켜고 끔)로 정한다.
`getLeaveApproverRole` · DB `is_leave_approver()` 둘 다. 휴가계 도장 칸은 예전 기본값(전무)을 그대로 쓴다 **(0-J J3c 에서 바뀜: 「承認」 칸 = 실제 승인자 이름 첫 글자, 이름 없으면 「印」 · `approved_role` 은 null 로 씀)**. 승인자 목록 · 토글 헬퍼
(`listAdminApprovers` · `setLeaveApprover`)와 사용자 화면의 「연차 결재자」 토글은 지웠다 — 사용자 화면의 「연차 — 결재」 줄로 켜고 끈다.
상세 `docs/product/27-permission-override-workflow.md` 「역할 = 기본 틀」.

## 버그 수정 — 자가 설정 1회 · 신청 자격 · 취소 경쟁 (2026-10-26)

- **본인 잔여 설정은 처음 한 번만.** 모바일 「입사일 + 남은 연차」 저장(`setAnnualLeaveBaselineAction`)이 매번 덮어써서 직원이 잔여를
  언제든 다시 채우고 입사일을 바꿀 수 있었고, 이 화면이 특별휴가 값을 안 보내 관리자가 넣은 특별휴가가 0 이 됐다.
  이제 `setAnnualLeaveBaselineForUser(..., "self_once")` — 기준 행이 있으면 `already_set`(화면: `leave.exSetupAlreadySet` 「이미 등록돼 있어요.
  바꾸려면 사무실에 요청해 주세요」), upsert 대신 insert(동시 두 번 = 유니크 충돌 → `already_set`), 입사일은 기준 행이 들어간 뒤에 쓴다(실패하면 기준 행을 되돌림).
  특별휴가는 본인 경로에서 받지 않는다. 이후 수정은 관리자 「잔여」 화면(`saveEmployeeLeaveBaseline`, 덮어쓰기 그대로)에서만.
- **차감 규칙은 그대로 (보류 · 사용자 결정 필요).** 리뷰에서 「기준 잔여 전에 쓴 휴가를 다시 뺀다」는 지적이 있었지만, 관리자 잔여 화면은
  부여 칸에 «잔여 + 사용»을 채워 저장하므로 지금의 «승인된 휴가 전부 차감»과 맞물려 있다. 규칙만 바꾸면 관리자 저장 · 기존 행의 잔여가
  부풀어 올라 되돌렸다. 본인 첫 설정 화면이 받는 숫자가 «지금 남은 일수»인지 «부여 일수»인지 정한 뒤 두 경로를 함께 맞춘다.
- **신청 자격(서버).** 유급(`paid`) · 특별(`special`)은 시급직(연차 대상 아님 — 확정 정책)이면 `hourly_excluded` — 0-J J3d(2026-12-10)부터 역할이 아니라 **휴가 시작일의 고용 형태**
  (`isLeaveHourlyOn` — `employment_type_history` 그날 줄, 줄 없으면 결정 6 기본값: 아르바이트만 시급 · 아르바이트 리더는 시급 아님. 읽기 실패 `read_failed`),
  기준 잔여가 없으면 `baseline_required` 로 거절한다. 경조 · 기타는 잔여와 무관해 그대로. 화면 문구 `leave.fHourlyPaidErr` · `fBaselineRequiredErr`
  (· 이미 제출된 임시 저장 `fNotEditableErr`).
- **취소 · 임시 저장 수정 · 삭제 경쟁.** 읽고 나서 쓰기 전에 관리자가 승인하면 승인된 휴가가 「취소」로 덮어써졌다. 쓰기에도 상태 조건을 건다 —
  취소는 `.eq("status", 읽은 상태)` 후 0행이면 `not_cancellable`, 임시 저장 이어쓰기 · 삭제는 `.eq("status","draft")`(0행이면 `not_editable`).
- **취소 실패 표시.** 신청 내역 「취소하기」가 실패하면 아무 반응이 없었다 → 확인 시트 안에 문구(`leave.cancelNotCancellable` · `cancelFailed`) + 햅틱 `error`.

## 버그 수정 — 관리자 결재 · 대리 신청 · 이력 내보내기 (2026-10-26)

- **승인 · 반려 · 승인 취소 0행.** 상태 조건을 건 갱신에 `.select("id")` 를 붙여 0행(그 사이 다른 결재자가 처리)이면 승인 · 반려는
  `not_requested`, 승인 취소는 `not_approved` → 패널에 「이미 처리된 신청입니다」(`errNotRequested`).
- **같은 사람 휴가 겹침.** 승인 직전에 같은 사람의 **승인된** 휴가 중 날짜가 겹치는 게 있으면 `overlap`(`errOverlap`)으로 거절 — 잔여가
  두 번 빠지지 않게. 같은 날 오전 반차 + 오후 반차는 겹침이 아니다(`leaveSpansOverlap`, `src/lib/annual-leave.ts`).
  잔여 초과 승인은 **막지 않는다**(결재 화면의 잔여 미리보기 경고만 — 정책 결정 대기).
- **관리자 대리 신청 권한.** `createAdminLeaveRequestAction` — 남의 이름으로 내는 대리 신청은 휴가 승인권자(`isSessionLeaveApprover`)만,
  본인 신청은 누구나. 시급직 대상의 유급 · 특별휴가는 모바일과 같이 `hourly_excluded`(`formErrHourlyExcluded`).
- **이력 내보내기.** `exportLeaveLedgerWorkbook/Report` 가 화면이 보낸 줄 대신 **조건**(상태 · 검색어 · 처리일 범위)만 받아 서버에서
  `listLeaveLedger` 로 다시 읽고 같은 규칙(`filterLeaveLedger`)으로 거른다 — 화면과 결과가 같고, 클라이언트가 만든 줄은 파일에 들어가지 않는다.
- **남은 것(이번엔 안 고침).** 연차 소멸 순서(FIFO) 문제는 별도로 다룬다.

## 점검 수정 1차 — 잔여 계산 · 승인 · 일수 (2026-11-11)

기능별 점검(2026-11-11)에서 나온 연차 문제를 사용자 승인(추천안)대로 고쳤다. 마이그레이션 `202611110002_leave_transport_hardening.sql`.
**코드 먼저 배포해도 된다** — 새 칸 · 함수가 없으면 예전 방식으로 동작하고, 마이그레이션 뒤 새 방식으로 바뀐다.

**잔여 계산 (`src/lib/annual-leave.ts` → `computeAnnualLeaveSummary`)**
- **H3 · 사용 순서.** 승인된 휴가를 **날짜 순서대로**, 그날 살아 있는 부여분 중 **소멸이 가장 빠른 것부터** 뺀다(이전: 날짜와 상관없이 합만
  뺐다 — 기준일 전 · 소멸된 부여분에서 빠지는 일이 있었다. 예: 2020-01-01 입사 → 26일이 아니라 15일). 기준일 뒤 · 앞으로 쓸 휴가도 그날 기준.
- **넘침(`baseOverflow` · `bonusOverflow`).** 쓸 수 있는 부여분이 없는 날의 사용은 넘침으로 남고 잔여는 **음수가 될 수 있다**(숨기지 않는다).
- **M9 · 기준 잔여 나누기.** 관리자가 넣은 기준 잔여는 기준일에 살아 있는 부여분들에 **새것부터** 나눠 넣고 각 부여분의 소멸일을 따른다.
  넘는 몫은 가장 새 부여분, 살아 있는 부여분이 없으면 소멸 없음. 기준 잔여는 기준일 전 휴가에도 쓸 수 있다.
- **달 끝.** 8/31 + 6개월 = 2/28(굴려서 3/3 이 되지 않는다).
- **읽기 오류.** 잔여 · 큐 · 휴가계 · 이력 읽기가 실패하면 빈 값(=0일)을 보여 주지 않고 오류로 던진다(`LeaveReadError`). 1,000행 넘는 목록은 나눠 읽는다.

**일수 — 안 A (사용자 결정 2026-11-11)**
- 일수 = 기간 일수 − **뺀 날짜**(`excluded_dates`, 원래 휴무라 신청자가 뺀 날). 주말 자동 제외는 하지 않는다.
- 뺀 날짜는 하루 단위(종일) · 연차 아닌 종류에서만, 기간 안 · 실제 날짜 · 중복 없음 · 전부 빼기 금지(`invalid_excluded_dates`). 결재자가 확인한다.
- 기간은 최대 60일(`too_long`, `MAX_LEAVE_REQUEST_DAYS`). 겹침 판정에는 뺀 날짜도 기간 안으로 본다(단순 · 안전).
- 화면에 뺀 날짜를 고르는 칸은 **2차(화면)** 에서 붙인다. 지금은 서버만 받는다.

**승인 (`approveLeaveRequestForApprover`)**
- **M6 · 자기 승인 금지** → `self_approval`(`errSelfApproval`). **예외(0-J J3c): 어드민 혼자인 회사의 본인 신청 — 아래 「어드민 혼자인 회사의 본인 승인」.**
- **M7 · 잔여 초과는 사유 필수.** 승인하면 잔여가 넘치는 신청은 사유(500자 이내) 없이는 `over_balance`. 사유는 `balance_override_reason` 에 남는다.
  결재 패널(`leave-queue-client.tsx`)은 경고 + 사유 칸을 보여 주고, 사유를 쓰기 전에는 0.6초 꾹 승인 단추가 잠긴다.
- **M8 · 한 거래 승인.** DB 함수 `approve_annual_leave_request_atomic`(service_role 전용) — 행 잠금 · 같은 사람 잠금 · 반차까지 본 겹침 ·
  계산 뒤 다른 승인이 들어왔는지(`stale`, 한 번 다시 계산해 재시도) · 문서 번호(숫자 최대 + 1, 1000번 넘어도 잘리지 않음)를 한 번에 한다.
  함수가 아직 없으면 예전 순서(겹침 확인 → 상태 조건 갱신)로 승인한다.
  **0-J J6c 1단계(2026-12-18 · 운영 미적용 `202701180201`)**: `p_approved_role` 은 생략할 수 있다(기본 null — 뒤 두 인자 `p_override_reason` · `p_expected_used_days` 도 기본 null). 지금 앱은 그대로 셋 다 보낸다. 17g §4.
- **승인 때 자격 다시 확인** — 시급직(`hourly_excluded`, 그 신청 시작일의 고용 형태 — J3d) · 기준 잔여 없음(`baseline_required`). 플랫폼 관리자가 승인해도 도장 칸이 비지 않는다.
- 결재 상세에 `overBalance` · `otherPendingDays`(같은 사람 대기 중 일수) · `baselineProvisional` · `submittedVia` 가 온다.

**기준 잔여 확인 (M11)**
- 본인이 처음 넣은 기준 잔여는 **「확인 전」**(`confirmed_at` 없음)으로 남고, 결재자가 확인(`confirmEmployeeLeaveBaselineAction`, 본인 것은 `self_confirm`)
  하거나 관리자가 저장하면 확인됨. 미래 입사일 · 없는 날짜는 거절(`future_hire_date` · `invalid_dates`).
- **기존 행은 「확인됨」(사용자 결정 2026-11-11).** 마이그레이션이 칸을 처음 만들 때 한 번만 기존 행을 확인됨으로 채운다(`confirmed_at` = 기존 `updated_at`,
  확인자 null, 수정 시각은 그대로). 다시 돌려도 그 뒤 본인이 넣은 「확인 전」 행은 바뀌지 않는다.

**기타**
- 신청 경로 `submitted_via`(mobile · admin · admin_proxy)를 남기고 결재 흐름에 표시한다.
- 승인된 휴가를 조직 전원이 읽던 RLS 정책(`annual_leave_requests_org_approved_select`)을 뺐다 — 사유 · 긴급 연락처까지 보였다.
  팀 캘린더는 서버(service_role)가 필요한 칸만 읽으므로 그대로 동작한다.
- 휴가 사진 Storage 삭제는 본인 또는 `leave.approve` 만.
- 잔여 내보내기의 「이번 달 사용」 칸은 그 달 사용만(`usedThisMonth`).

**리뷰 뒤 고친 것 (2026-11-11)**
- **배포 순간 주의:** 새 계산은 기준 잔여도 소멸일을 따르므로, 배포 시점에 기준 잔여가 이미 소멸된 직원은 잔여가 줄어든다.
- 모바일 연차 홈의 「부여 · 사용」 막대는 살아 있는 묶음만 센다(`baseLeaveBarTotals`) — 소멸된 묶음까지 더해 「사용」이 부풀어 보였다.
  **의도한 동작이다** — 카드의 「부여 · 사용」은 지금 살아 있는 묶음 기준이고, 소멸된 묶음에서 쓴 일수는 세지 않는다(전체 사용 이력은 신청 내역에서 본다).
- 결재 패널 상세 읽기가 실패하면 오류 문구 + 「다시 시도」(`errDetailLoadFailed` · `detailRetry`). 예전에는 승인 단추가 영영 잠겼다.
- 기준 잔여 읽기 실패는 서버 액션 결과 `read_failed` 로 돌려준다(던지지 않음). 연차 홈은 「입사일 미등록」 대신 「불러오지 못함」 +
  다시 시도(`exLoadFailedT` · `exLoadFailedS` · `exLoadFailedRetry`), 신청 화면은 잔여 미리보기 없이 연다.

## 어드민 혼자인 회사의 본인 승인 (0-J J3c, 2026-12-10 · 커밋 전 · 운영 미적용)

사용자 결정(추천안): 연차 승인은 `leave.approve`(어드민 단계) 한 번. 자기 승인 금지(M6 `self_approval`)는 그대로 두되 **한 경우만** 푼다.

- **조건:** 신청자가 `leave.approve` 를 갖고, 그 회사에 **신청자 말고** `leave.approve` 를 가진 **활성 · 플랫폼 운영자 아닌** 멤버가 0 명. 운영자(지원 보기)는 세지 않고 신청자로도 보지 않는다.
- **언제:** **본인이 낸 본인 신청**을 낼 때(모바일 · 관리자 콘솔 「내 연차 신청」, 임시 저장 제외) 서버가 바로 확인 → 맞으면 그 자리에서 승인(`approved_by` = 본인, `approval_kind = 'sole_admin_self'`).
  ★ **대리 신청은 하지 않는다**(수정 1차 2026-12-10): 남이 혼자인 어드민 이름으로 낸 신청은 대기로 남고, 어드민 본인이 승인 단추를 누르면 그때 판정한다.
  DB 함수도 낸 · 누른 사람(`p_actor_user_id`)이 신청자와 다르면 `not_self`(앱 오류 `forbidden`)로 막는다. 플랫폼 운영자의 신청은 시도하지 않는다.
  「다른 결재자」 수는 멤버십 상태로만 센다 — 로그인 정지(auth) 계정을 따로 빼지 않는다(정지는 활성 멤버십이 없을 때만 걸린다 · 세면 대기라 안전한 쪽).
  판정(세기)은 DB 함수 `approve_annual_leave_request_sole_admin` 안에서 승인 쓰기와 같은 거래로 — 신청 줄 → 회사 멤버십 → 조직 줄 순서로 잠근 뒤 센다(동시에 두 번째 어드민이 들어오거나 단계가 올라가면 기다렸다가 다시 센다).
- **다른 규칙은 그대로:** 시급직 제외 · 기준 잔여 필요 · 잔여 초과(사유 필요) · 겹침 · 동시 승인(`stale`). 하나라도 걸리면 승인하지 않고 **대기로 남는다**(본인이 나중에 사유를 넣고 승인하거나 고친다).
- **어드민 2명 이상:** 지금과 같다 — 본인 신청은 다른 결재자가 승인, 본인이 누르면 `self_approval`.
- ★ **이미 대기 중인 신청:** 일괄로 바꾸지 않는다. 나중에 어드민이 혼자가 된 뒤 본인 신청의 「승인」을 누르면 서버가 위 함수로 보낸다(다시 내도 같음). 다른 결재자가 있으면 여전히 `self_approval`.
- **함수가 아직 없으면**(앱이 DB 보다 먼저 나간 경우) 본인 신청은 예전 승인 길로 가지 않고 대기로 남는다(닫힌 쪽).
- **표시:** 신청 끝 화면 3단계 모두 끝(「본인 승인」 문구) · 관리자 콘솔 본인 신청 토스트 「본인 승인으로 확정」 · 휴가계 목록 줄 끝 「· 본인 승인」 · 서류 「承認」 칸 = 신청자 도장 + 작은 「本人承認」(ko 본인 승인 / ja 本人承認 / en Self-approved). 서류 머리글(本人 · 部署長 · 承認)은 그대로.
- **기록:** 활동 로그 `attendance_leave_self_approve`(제출 때 `path: submit` · `submitted_via` mobile | admin — 대리 갈래 없음 · 승인 단추 때는 승인 기록에 함께).
- 시험: `j3c-leave-sole-admin.test.ts` · `annual-leave-approve-hardening.test.ts`(결과표) · 로컬 `scripts/dev/0j-j3c-sole-admin-sim.sql` · `0j-j3c-sole-admin-concurrency.sh`.
- **나중 후보(만들지 않음):** 회사 설정으로 「매니저 1차 확인」을 켜는 선택(어드민 승인 전에 매니저가 먼저 보는 단계) — 요청이 오면 그때 설계.

## 점검 수정 2차 — 화면 (2026-11-11)

- **뺀 날짜(안 A) 고르기.** 모바일 신청(`leave-form.tsx`) · PC 대리/본인 신청 모달(`leave-request-modal.tsx`): 종일 · 경조 아닌 종류에서 기간이
  이틀 이상이면 「원래 휴무인 날」 날짜 줄이 나온다. 누르면 그날이 빠지고(취소선 + 「원래 휴무」) 일수가 바로 줄어든다. 마지막 하루는 뺄 수
  없다(진동 `error` + 「하루는 남겨야…」). 기간을 바꾸면 기간 밖 날짜는 버린다. 도우미: `leaveRangeDates` · `toggleExcludedDate` ·
  `pruneExcludedDates`(`src/lib/annual-leave.ts`).
- **뺀 날짜 보기.** 결재 패널(「원래 휴무로 뺀 날」 줄) · 휴가계 용지(期間 칸 아래 「公休日除く：11/22・11/23」, 용지 문구라 일본어 고정) ·
  모바일 신청 내역 상세 시트. 줄 만들기: `formatExcludedDates`(`src/lib/annual-leave-copy.ts`).
- **결재 패널.** 대기 중인 다른 신청 일수 · 기준 잔여 「확인 전」 이름표 · 잔여 초과 승인 사유를 보여 준다. 승인 · 반려 · 승인 취소 호출이
  던지면 오류 문구(`errNetwork`).
- **잔여 화면(PC).** 「확인 전」 이름표 + 패널의 「확인」 단추(`confirmEmployeeLeaveBaselineAction`, 본인 것은 `errSelfConfirm`) ·
  음수 잔여는 빨강 + 「n일 초과」 · 「이번 달 사용」 열은 `usedThisMonth` · 편집 칸이 비면 0 으로 저장하지 않는다(`parseLeaveDayAmount`).
- **오류 문구.** 서버 코드마다 전용 문구 — 모바일 신청 `leaveSubmitErrorText`(too_long · invalid_excluded_dates · invalid_dates ·
  read_failed · network …), 기준 잔여 첫 입력 `leaveBaselineSetupErrorText`(future_hire_date · invalid_dates …), PC 모달
  `adminLeaveFormErrorText`. 모바일 신청 · 첫 입력은 호출이 던져도(오프라인) 단추가 잠기지 않는다.
- **첫 입력 확인.** 「입사일 + 남은 연차」는 한 번만 넣을 수 있어 저장 전에 확인 시트(공용 BottomSheet)를 한 번 보여 준다.
- **PC 모달.** 역할은 번역된 이름으로(원시 키 금지), 입력 중이면 Esc · 바깥 누르기 · 닫기에서 확인.
- **날짜 · 시간대.** 신청 내역 머리글은 도쿄 올해 · 올해 건수(`countLeaveRequestsInYear`), PC 팀 달력은 부모가 넘긴 도쿄 오늘, 모바일 달력
  달 이름은 `timeZone: "UTC"`, `?ym` 은 공용 `resolveYmParam`(실제 달, 앞 2년 · 뒤 5년).
- **리뷰 뒤(2026-11-11).** 뺀 날짜는 보여 주기 · 보내기 · 일수가 `effectiveExcludedDates` 하나를 쓴다(반차 · 경조로 기간이 줄어도
  어긋난 날이 남지 않음, 모바일 · PC 같음). 승인이 `over_balance` 로 돌아오면 상세를 다시 읽어 사유 칸을 띄운다. 초과 경고 숫자는 서버가
  내려주는 `overflowDays`(승인 판정과 같은 값). 경조 · 기타 승인은 「그 사이 다른 승인」 확인을 건너뛴다(`p_expected_used_days` null).
  결재 큐 요약은 대기 건의 기준 잔여 · 승인 기록을 한 번에 읽고, 승인은 기준 잔여를 한 번만 읽는다. 연차 화면은 잔여 · 휴가계 · 이력
  읽기가 실패해도 그 탭만 오류(`AdminLoadError`)이고 결재 큐는 그대로. PC 신청 모달의 닫기 확인은 모달 아래 줄(근무 직접 입력 모달과 같음),
  날짜 창이 열려 있으면 Esc 는 날짜 창만, 날짜 창이 열리면 모달 안에서 보이게 스크롤, 칸 이름표와 나눔 단추 사이 여백을 붙였다.
  표기: ko 는 「특별 휴가」로 통일(유급 휴가 · 경조 휴가와 같게). en 모바일 칩 「Special」은 좁은 칸 전용 짧은 이름이라 그대로, ja 는 이미 「特別休暇」 하나.
- **기타.** 취소 완료 화면은 주소 값이 아니라 `?id` 로 본인 신청을 다시 읽는다(취소된 신청이 아니면 내역으로) · `?state=waiting`
  미리보기는 개발 환경에서만 · 휴가계 탭이 처음 0건이어도 이후 문서가 오면 첫 직원으로 · 결재 · 잔여 표의 줄은 키보드(Enter · Space)로도 연다 ·
  팀 달력 화살표에 `aria-label`.

## 알림 (N3, 2026-12-13)

- 신청(임시 저장 · 어드민 혼자 본인 자동 승인 제외 — 대시보드 본인 신청 · 대신 신청 `admin_proxy` 도 보냄, 대신 신청은 낸 관리자가 빠짐) → `leave.approve` 권한자에게 `leave.requested`(대시보드 연차 결재 `?requestId=` 로), 승인 · 반려 → 신청한 사람에게 `leave.decided`. 원본 `src/lib/notifications/sources/leave.ts` (커밋 전 · 운영 미적용 — 저장 종류(enum)는 마이그레이션 `202612230101` 에 들어 있다. 그 마이그레이션 적용 → 코드 배포 순서, 24 N3 줄 참고).

## 2026-12-18 0-J J6c 2단계 — 옛 역할 정리 (커밋 전)

- 아르바이트(유급 · 특별 휴가 불가 · 연차 대상 아님) 판정은 고용 형태 이력만 본다. 이력 줄이 없으면 정직원 — 역할로 짐작하지 않는다.
- 승인 RPC 에 `p_approved_role` 을 보내지 않는다(`approved_role` 은 null, 3단계에서 칸 지움).
- 신청 · 잔여 · 원장 화면과 엑셀 · PDF 의 사람 칸은 「단계 · 팀」.
