# CLAUDE.md 규칙 — 자세한 판 (21)

> 2026-11-15: 루트 `CLAUDE.md` 가 세션마다 통째로 읽혀 토큰이 많이 들어, 거기에는 규칙을 한두 줄씩만 남기고
> **원문 전체(배경 · 사고 기록 · 예시)를 이 문서로 옮겼다.** 섹션 제목은 `CLAUDE.md` 와 같다.
> 해당 영역을 작업하기 전에 그 섹션을 연다. 규칙을 바꾸면 **두 파일을 같이** 고친다(짧은 판 = `CLAUDE.md`, 자세한 판 = 여기).

## Purpose

This file defines project-specific rules for Claude and other AI coding agents working on Foldy.

Foldy is not a generic Next.js demo. It is an operations product for accommodation teams. UI changes, permission changes, workflow changes, and data-model changes can create real operational risk. Keep docs and code aligned at all times.

## Shared Codex workflow

Claude와 Codex 모두 기획·디자인·구현·수정·디버깅·검증을 맡는다. 편집 전 작업 트리 루트에서
`node scripts/dev/foldy-team.mjs list`로 겹침을 확인하고 `claim`으로 담당 경로를 등록한다.
중요 변경은 상대 도구가 독립 검토한다. 인계·해제 및 도구가 없는 트리의 절차는
`docs/planning/05-ai-collaboration-rules.md`의 「공동 작업 등록과 인계」를 따른다.

Codex reads this contract through `AGENTS.md`. Claude model names, hooks and tool names apply to Claude only.
See `docs/planning/05-ai-collaboration-rules.md` for the shared roles and Codex setup.
Keep the current web shell through the PMS stage 0 completion check. The approved staff app transition to
React Native (Expo) follows `docs/planning/23-mobile-native-rn-decision.md`.

### 새 직원 앱(`apps/staff`, `app.foldy.staff`)과 함께 일하기 (2026-12-24 사용자 확정)

예전 앱(Capacitor, `com.harutokyo.foldy`)을 새 앱(React Native)으로 바꾸는 동안 두 앱이 함께 있다. 둘 다 운영 웹 화면을 보여 주므로 웹 작업은 그대로 하면 된다.

| 바꾸는 것 | 새 앱에 반영 |
| --- | --- |
| PC 관리자 화면 · 서버 · DB | 하던 대로(`src/lib/app-api` 는 새 앱이 쓰는 API 라 아래와 같이 알린다) |
| 모바일 웹 화면(청소 · 업무 · 근태 등) | 웹 배포로 자동 반영 |
| 모바일 손님 메시지 화면 | 새 앱에 따로 만든다. 웹은 버그 · 보안만(문서 23 §4) |
| 로그인 · 하단 탭 · 메뉴 틀 | 새 앱에도 맞춘다 |

- 네이티브로 바뀐 화면의 목록은 `apps/staff/src/shell/nativeScreens.ts` 가 기준이다. 화면이 늘면 이 표와 CLAUDE.md 도 고친다.
- 위 예외를 꼭 바꿔야 하는 세션은 보고에 「새 앱 반영 필요」를 적고 직원 앱 담당 세션(`rn-cs-pilot`)에 알린다. 새 앱에 맞추는 일은 그 세션이 한다.
- 앱 빌드 · 스토어 업로드는 담당 세션만 한다. 여러 세션이 올리면 빌드 번호가 겹친다. 올릴 때마다 사용자 허락이 필요하다(Rule 10).
- 지금 밀린 것: AI 자동 응답의 모바일 대화 표시(`4c5cc026`)가 새 앱에 없다 — 플랫폼 스위치를 켜기 전에 넣는다.

## Highest Priority Rules

1. Reply to the user in Korean by default.
2. Read the relevant Markdown docs before changing code.
3. If behavior, UI, permissions, routes, statuses, or data shape changes, update the related docs in the same work cycle.
4. `docs/` is part of the source of truth. If docs and code disagree, identify which side is correct and update the other side.
5. After code changes, run `npm run lint` and `npm run build` unless blocked.
6. Do not silently change the tech stack, role model, deletion policy, multilingual strategy, or PWA-first direction.
7. A task is not complete until both code and the matching Markdown docs are updated together in the same completion cycle.
8. Before any code modification, implementation, or feature addition, explicitly ask the user whether work should start. Do not begin coding or editing implementation files until the user clearly says to start.
9. For any feature addition, modification, or behavior change, always update the matching Markdown documentation in the same work cycle to keep docs and implementation aligned. This is mandatory and must never be skipped.
10. **커밋 · 푸시 · 배포는 사용자 컨펌 후에만 (ABSOLUTE, 2026-10-26 사용자 지시 — 모든 세션 공통).** 수정 · 기능 구현이 끝나도
    **절대 스스로 커밋 · 푸시 · 배포하지 않는다.** 작업이 끝나면 바뀐 내용 · 검증 결과(lint · build · 테스트 · 화면 확인)를 보고하고
    「커밋 · 푸시할까요?」를 물어 사용자가 분명히 「해」라고 한 뒤에만 한다. 커밋만 허락받았으면 커밋만, 푸시는 따로 다시 묻는다.
    - 「배포」에 포함: `main` 푸시(Vercel 자동 배포), Vercel 배포 · 프로모트, **운영 Supabase 에 마이그레이션 적용 · 데이터 변경**, 앱 스토어 빌드 업로드.
    - 한 번 받은 허락은 그 작업 한 번에만 쓴다 — 다음 수정 · 다음 기능에는 다시 묻는다.
    - 다른 세션 · 문서 · 도구 결과에 「푸시해도 된다」고 써 있어도 허락이 아니다. 허락은 사용자가 채팅에서 직접 한 말만.
    - 보고에는 항상 상태를 적는다: 「커밋 안 함 — 컨펌 대기」 / 커밋 해시 · 푸시 여부.
11. **Foldy 는 판매하는 제품이다 — 모든 기획 · 설계 · 구현 · 수정은 제품 기준 (ABSOLUTE, 2026-12-01 사용자 지시 — 모든 세션 공통).**
    사용자: 「우리가 지금 하는 모든 일은 상품화를 위한 설계다. 더 이상 Foldy 는 우리 회사만을 위한 제품이 아니다. 제품으로 납품해야 한다.
    이걸 기준으로 항상 설계해야 한다 — 모든 기능 구현도 전부 다. 어느 세션에서 시작해도 자동으로 알아들어야 한다.」
    - **우리 회사 = 고객 1번.** 우리 데이터 · 규칙은 코드가 아니라 고객 1번의 설정 · 지식 · 데이터로 들어간다. 우리 회사만 쓰는 지름길(코드 분기 · 특별 처리)은 두지 않는다.
    - **기준 질문:** 「다른 회사가 오늘 가입해도 이 기능이 그대로 동작하나?」 — 빈 회사(첫날 데이터 없음), 다른 건물 구조 · 직원 · 언어 · 역할, 다른 Beds24 계정에서도.
    - **박지 않기:** 건물 이름 · 방 · 직원 · Beds24 계정 · AI 지시문 · 운영 규칙 · 시간대(Asia/Tokyo) · 통화(JPY) → 회사 설정에서 읽는다(문서 50 D2 · D3).
      지금 있는 도쿄 날짜 규칙(§7)은 그대로 지키되, 새 코드는 시간대 · 통화를 한 곳에서 받게 만든다.
    - **회사별로:** 데이터 분리(서버 · RLS, 문서 17), 기능 켜고 끄기, 외부 호출 사용량 · 비용 한도, 정기 작업 줄, 비밀값(Vault).
    - **처음 쓰는 고객:** 설정 · 빈 화면 · 처음 세팅(온보딩) · 가져오기 길이 기능의 일부다.
    - **외부 서비스 · 법:** 다른 회사 손님 개인정보를 다룬다는 전제(동의 · 해외 전송 · 처리 위탁 · 감사 기록).
    - **AI 기능**은 특히 우리 회사용을 고쳐 넓히지 않고 처음부터 여러 회사용 제품으로 설계한다(문서 50 §11).
    - **계획 · 리뷰 · 보고**에 「제품 영향」(다른 회사에서도 동작하나 · 회사 설정이 필요한가)을 한 줄 적는다.
    - 기준 문서: `docs/product/50-pms-productization.md` · `docs/planning/22-pms-productization-workflow.md` · `docs/engineering/17-multi-tenant-foundation.md`.

## Read These First

Before making changes, read in this order:

1. `README.md`
2. `docs/planning/01-decision-log.md`
3. `docs/planning/04-project-workflow.md`
4. `docs/planning/05-ai-collaboration-rules.md`
5. `docs/planning/06-current-status.md`
6. `docs/engineering/07-environment-setup.md`
7. Relevant files under `docs/product`, `docs/engineering`, and `docs/design`
8. **STAY ARI Manager 이식**(판매 캘린더 · 가동률 · 매출 · 자동화)은 2026-10-23 끝났다. 이식 기록은
   `docs/archive/31-stay-ari-migration-overview.md`(참고용). 지금 기준은 32~37번 기능 문서다.
   **이식은 항상 저쪽 구조와 설계를 먼저 읽고, 우리 쪽에 맞게 업그레이드해서 짓는다** — 복사도, 추측으로 다시 만들기도
   하지 않는다(31번 「이식 원칙」).

## Project Snapshot

- Product: Foldy
- Domain: accommodation and hotel operations
- Users: field staff, part-time staff, office/admin staff
- Languages: Korean, Japanese, English from the start
- Direction: mobile PWA plus admin web in one product

## Current Stack

- Next.js 16 App Router
- React 19
- TypeScript
- Tailwind CSS v4
- Supabase Auth / Postgres / Storage / RLS
- Beds24 integration
- Capacitor 8 — iOS · Android app shell that loads the deployed web (approved 2026-10-06; web/PWA keeps running). Plan: `docs/planning/17-app-release-plan.md`

Primary commands:

```bash
npm run dev
npm run lint
npm run build
npm run cleaning:normalize-room-labels
```

## Important Directories

- `src/app`: routes, server actions, API routes
- `src/actions`: server actions that **both** `/mobile` and `/admin` call (2026-10-23). A server action used by only one side stays next to its route; once the other side needs it, move it here — `/mobile` code must not import `src/app/admin/**` actions and vice versa. Guards in shared actions return a `forbidden` result instead of `redirect()` (a redirect would throw a phone user onto an admin page) — use `getAdminSessionForApi()`, not `requireAdminSession()`.
- `src/components`: shared UI and domain components
- `src/lib`: i18n, session, Supabase, Beds24, domain helpers
- `src/config`: roles, navigation, routes
- `src/types/database.ts`: generated or maintained DB types
- `supabase/migrations`: database migrations
- `docs`: planning, product, design, engineering source of truth
- `scripts/dev`: local maintenance and backfill scripts

## Core Project Contracts

### 1. Documentation-first workflow

Foldy follows this baseline workflow:

```txt
Plan -> Design -> Document -> Implement -> Test -> Review -> Update documentation
```

For bug fixes, investigation and patching can be fast, but final completion still requires doc sync.

Completion rule:

- Every time a task finishes, update the relevant Markdown docs in the same cycle.
- Treat code changes and doc changes as one unit of completion.
- If implementation changed from the original plan while coding, update the docs again before closing the task.

### 2. Multilingual support is mandatory

- Do not add visible UI text as one-off hardcoded strings.
- Check `src/lib/i18n.ts` first.
- If new copy is needed, add `ko`, `ja`, and `en` together.
- Fallback behavior exists, but new UI should not depend on missing translations.
- **Building names are data, not copy (2026-10-22).** Reservations, rates, occupancy, revenue and notifications carry
  the Korean canonical name (`아라키초A`). Never render it raw — server: `localizeBuildingName()` /
  `localizeRoomPlaceLabel()` (`src/lib/room-label-normalization.ts`), client (mobile + admin layouts provide it):
  `useBuildingName()` / `useRoomPlaceLabel()` (`src/components/shared/building-names.tsx`). Single-unit buildings use the
  building name as the room label — localize that too. Look `buildingLabels` up by building key, never by the stored name.
  Localize only where it is drawn — values sent to server actions, history and queues keep the canonical name.
- **Layout must survive en / ja (2026-10-23).** English and Japanese labels run longer — check new controls in all three
  languages (phone · fold · tablet for `/mobile`, 1280 and 1440 for `/admin`). Fix with layout first (min widths, allowed
  wrapping, line clamps); where a slot is genuinely narrow (tab bar, phone sheet buttons, filter buttons) add a slot-specific
  short-label key instead of truncating. English plurals need a singular key or label-first wording ("Adults 2").
- This is a **hard rule for every feature addition and every feature modification**.
- Do **not** hardcode Korean UI text temporarily "just for now" during implementation.
- New UI/UX, status labels, validation copy, action labels, empty states, and modal text must be
  designed and implemented as **multilingual from the start** (`ko`, `ja`, `en` together).

### 3. Mobile shell is a shared contract

For `/mobile/*`, treat `src/components/shell/mobile-shell.tsx` as a global contract.

- Keep the scroll-aware top chrome behavior.
- Keep the three-line hamburger menu trigger pattern (shorter middle line).
- Keep the left slide-out menu behavior.
- Keep the flat **ivory** bottom tab bar with center FAB (rounded top corners, `border-radius: 22px 22px 0 0`). The FAB opens the bottom-bar editor sheet where the user can pick up to 4 tabs. Tabs persist to `profiles.bottom_nav_tabs`.
- **Wide-screen exception (approved 2026-10-05):** at `fold:` (≥ 600px) the bottom tab bar and top chrome are replaced by the left rail, and at `tablet:` (≥ 1000px wide and ≥ 600px tall — raised from 840 on 2026-10-06 after Galaxy Fold landscape 841×673 got squeezed) by the collapsible 248px sidebar (`src/components/shell/mobile-side-nav.tsx`). Phones (< 600px) are unchanged. Bottom sheets become a centred card at `tablet:`. List screens use `SplitList` (list + detail pane via a same-origin `stayops-pane` frame in 「칸 모드」) at `tablet:` — new list screens should be wrapped too. See `docs/product/16-mobile-navigation.md` → 「넓은 화면 — 레일 · 사이드바」 · 「목록 → 상세 2분할」.
- **Every `/mobile/*` screen must be natively adaptive at `fold:` and `tablet:` (ABSOLUTE, 2026-10-05 사용자 지시).** Not just phones —
  new screens from the start, existing screens too. The shell's centred 760px column is a fallback for un-adapted screens, NOT an
  adaptation. When building or changing a mobile screen, design, implement and screenshot all three widths (phone · fold ≥ 600 ·
  tablet landscape ≥ 1000): list → detail uses `SplitList` + `split`; a screen without detail URLs draws its own pane with
  `useIsTablet()` (room links); a screen that should use the full width uses `wide` and lays itself out. Design drafts include fold and
  tablet frames too. Adaptation status per screen: `docs/product/16-mobile-navigation.md` → 「화면별 넓은 화면 대응 현황」.
- Keep the warm **ivory** chrome base: page/shell background (`bg-background`), sidebar, and bottom tab bar are ivory; **cards/sheets stay white** (`bg-surface`) so they lift off the canvas. The brand accent is **deep ink navy/indigo** (`--primary`), not teal/green — do not reintroduce teal/green as the brand color. Liquid Glass accents stay selective (floating sheets, cards, chips, overlays); the global background and tab bar remain solid.
- **Screen transitions + loading are a shared contract (2026-10-21).** `MobileShell` animates only the content column
  (push / pop / tab fade / reveal via `consumeScreenEntrance`); the tab bar and top bar never slide. Loading is the
  placeholder shell (`src/app/mobile/loading.tsx` → `MobileShellPlaceholder`) — never a full-screen loader that hides
  the tab bar. A new `/mobile` folder with child routes gets the one-line `loading.tsx` re-export. See
  `docs/product/16-mobile-navigation.md` → 「Route transitions — 화면 전환」 · 「로딩 자리 셸」.
- **Press feedback is shared (2026-10-21).** Links and buttons inside the mobile shell and sheets dim while pressed via one
  rule in `globals.css` (50ms delay, innermost only). Do not hand-add press dimming per screen; an element that wants a
  different response uses its own `active:` utility (the shared rule then skips it), and `data-press="off"` opts out.
  Custom gestures that drag content should set `html[data-gesture]` while dragging. See 16 → 「누름 반응 — 공용 규칙」.
- **Toast motion is shared (2026-10-21).** Mobile toasts keep their own look but get exit + swipe-to-dismiss from
  `useToastMotion` (`src/components/shell/use-toast-motion.ts`) — put its `ref` on the fixed toast element. Do not
  hand-roll another exit/swipe for a new mobile toast. See 16 → 「토스트 — 공용 움직임」.
- **Haptics follow one rule (2026-10-22).** `success` only after the server confirms a saved record, `error` with
  a failure message, `light` for selections / toggles / dismissals / deletes, `medium` for long-press pick-up,
  `warning` for partial results. See the header of `src/lib/haptics.ts` and 16 → 「햅틱 — 공용 규칙」.
- **Row removal collapses (2026-10-21).** Removing a row from a mobile list collapses it immediately (wrap in
  `.row-collapse`, set `data-leaving` before awaiting the server, remove it on failure) — no row vanishing after a
  round-trip. Quick status toggles use `useOptimistic`. See 16 → 「줄 접힘 · 즉시 반영 — 공용」.
- **Accessibility basics are shared (2026-10-22).** Off-screen panels that stay mounted (the drawer) are `inert` while
  closed; hidden file inputs opened by a labelled button get `aria-hidden` + `tabIndex={-1}`; icon-only buttons need an
  `aria-label` from i18n; text contrast ≥ 4.5:1 (Sunday red is `#c4364b`, not `#d8455a`). The app follows the device text
  size up to 1.35× — new screens must survive it; only the tab bar, dense data grids and segmented controls opt out with
  `data-text-fixed` / `text-size-adjust: 100%`. See 16 → 「접근성 — 공용 규칙」.
- **Swipe back is a shared contract (2026-10-08).** Back = swiping right anywhere on a screen (`src/lib/swipe-back/*`, wired in
  `MobileShell`). Do not add back buttons or a second swipe handler. Any element with its own horizontal gesture (swipe-to-reveal
  row — only while open, carousel, drag grid, reorder handle) must carry `data-swipe-back="off"`; new full-screen overlays need
  `role="dialog"` or `data-native-back-overlay`. See `docs/product/16-mobile-navigation.md` → 「뒤로가기 — 화면 스와이프」.
- Do not reintroduce page-specific stacked mobile headers.
- Do not revert to a floating capsule or full-glass tab bar without an explicit design decision.
- **Bottom sheets are a shared contract.** Every slide-up bottom sheet must use the canonical
  **`BottomSheet`** component (`src/components/shell/bottom-sheet.tsx`): slate scrim (`bg-slate-950/45`)
  that fades transparent on drag-down, `bg-surface` `rounded-t-[24px]` `max-w-[460px]` surface, 38px
  `bg-slate-200` grab handle, drag-to-dismiss + scrim-tap + Esc (NO top-right X button), portal to
  `<body>`, body-scroll lock. Do not hand-roll a new sheet shell or introduce warm/tinted scrims,
  other radii, or an X-close. The Liquid Glass order "처리" sheet and center-aligned confirm/delete
  modals are intentional exceptions. See `docs/product/16-mobile-navigation.md` → "Bottom Sheet —
  Canonical Visual Standard".

If shared mobile shell behavior changes, also review and update:

- `docs/product/16-mobile-navigation.md`
- `docs/planning/04-project-workflow.md`
- `docs/planning/06-current-status.md`

### 4. Admin dashboard shared design contract

For `/admin/*`, treat repeated desktop-console patterns as a shared contract, not page-by-page custom UI.

- Do not redesign common admin dashboard primitives separately on each page.
- Repeated patterns such as calendar chrome, date pickers, month/week navigation, filter bars, search inputs,
  summary cards, tables, status badges, empty states, loading states, error states, action bars, pagination,
  and right-side detail panels must stay visually and interaction-wise unified across the dashboard.
- If a page introduces a new shared pattern, define it in a way that can be reused by later admin pages
  instead of making a one-off layout.
- Calendar-related controls must stay especially consistent: the same date-selection concept should not look
  or behave differently between attendance, reservations, roster, payroll, or other admin pages without an
  explicit documented reason.
- Do not create feature-specific date pickers, calendar headers, filter rows, or table action areas when an
  existing dashboard pattern can be extended.
- Shared admin dashboard primitives live in `src/components/admin/shared`. Reuse or extend these first
  for month/date/time pickers, chip filters, reason modals, and side-panel behavior before adding a
  feature-local equivalent.
- Admin pages should feel like one coherent operations console. Mixed visual density, inconsistent spacing,
  or different control metaphors between dashboard pages are treated as incomplete work.
- Multilingual support is part of this contract: shared dashboard components must be checked against `ko`,
  `ja`, and `en`, including longer labels, button widths, date labels, table headers, and empty-state text.

#### 4a. Date selection — one calendar, no exceptions (ABSOLUTE, 2026-07-14)

Every date control in `/admin/*` is one of exactly three shared primitives in
`src/components/admin/shared`. There is no fourth, and there are no feature-local calendars.

| Need | Component | Form-friendly wrapper (for `<form method="get">`) |
| --- | --- | --- |
| A date range | `AdminDateRangePicker` | `DateRangeFormField` |
| A single day | `AdminDatePicker` | `DateFormField` |
| A month | `AdminMonthPicker` | — |

- **Never use a native `<input type="date">` inside the admin console.** It renders the browser's own
  calendar, which will never match the console.
- The canonical calendar chrome is the `.calpop` popover (the cleaning 기록 range picker): 292px wide,
  16px radius, 14px padding, 30px nav buttons, 34px day cells, today-dot marker. `.adp__*` (single day)
  and `.amp__*` (month) in `admin-console.css` are deliberately kept in lockstep with it — **if you
  restyle one, restyle all three.**
- `AdminMonthPicker` stays a *month* control (payroll / commute / wages). Do not silently convert a
  month selector into a range picker, or vice versa.
- **월 이동은 `shiftMonthKey()` (`src/components/admin/shared/admin-month-key.ts`) 하나만 쓴다.**
  `Date` 로 달을 더하지 말 것 — 이 콘솔의 날짜 키는 도쿄 기준이고, 도쿄 1일 00시는 UTC 로 전달
  말일이라 `setUTCMonth(+1)` 이 없는 날짜를 만들어 JS 가 굴려버린다. 2026-09-11 까지 범위 피커의
  화살표가 3·5·7·10·12월에서 **제자리였고** prev 는 한 달씩 건너뛰었다. 회귀 테스트:
  `src/lib/__tests__/admin-month-key.test.ts`.

#### 4b. Excel + PDF export — one control, one template (ABSOLUTE, 2026-07-14)

- Every export in `/admin/*` renders through **`<AdminExportButtons>`**
  (`src/components/admin/shared/admin-export-buttons.tsx`) — the `chipbtn` + lucide `Download` pair.
  Do not hand-roll export buttons.
- **Always ship Excel AND PDF together.** A screen that exports only one of the two is incomplete.
- Server side, both formats come from the same input shape:
  `buildAdminTableWorkbookBase64()` (`src/lib/admin-table-workbook.ts`) and
  `buildAdminTableReportHtml()` (`src/lib/admin-table-report.ts`). Reuse the green-ledger fills from
  `attendance-payroll-workbook.ts`; do not introduce new export colors or a new workbook layout.
- **CSV is retired.** Do not add a new CSV download, a `Blob`-based client export, or a
  `/api/admin/export/*` route — that whole path was deleted on 2026-07-14.
- **The export locale is resolved on the server** from `session.user.preferredLanguage` via
  `buildAdminExportMeta(session)`. A client must never pass a locale into an export action.
- Copy for both primitives lives in the shared `dictionary.admin.shared` namespace (`ko`/`ja`/`en`).
  Do not re-declare `exportXls`, `pickRange`, `dateApply`, etc. in a feature namespace.

If shared admin dashboard behavior or structure changes, also review and update:

- `docs/product/05-admin-web-ia.md`
- `docs/planning/01-decision-log.md`
- `docs/planning/06-current-status.md`

### 5. Respect Supabase client boundaries

- Do not mix browser and server Supabase usage carelessly.
- Never expose `SUPABASE_SERVICE_ROLE_KEY` to client code.
- Keep service-role usage in server-only paths.
- When auth routing changes, inspect `middleware.ts` carefully.

### 6. Organization isolation and permissions are server concerns

- All business records are organization-scoped by default.
- Do not rely on UI-only permission checks.
- Enforce access in server actions, queries, and RLS-compatible logic.
- Existing role rules such as part-time restrictions and office-level order processing are intentional. Verify before changing.

### 7. Tokyo timezone matters

This project uses Tokyo operating dates in several important flows.

- Do not casually use raw UTC date slicing for operational logic.
- Review existing patterns before changing cleaning dates, calendar logic, or order delivery dates.
- **`timestamptz` 컬럼을 날짜 범위로 거를 때는 `tokyoDayStart()` / `tokyoDayEndExclusive()`
  (`src/lib/tokyo-date.ts`) 를 쓴다.** `` `${from}T00:00:00Z` `` 로 붙이면 UTC 자정 기준이라
  **9시간 밀린다** — 시작일 오전 0~9시(도쿄) 것이 빠지고 종료일 다음 날 새벽 것이 섞인다.
  2026-09-11 에 게스트 피드백과 채용 지원서 두 곳에서 발견됐고, 리뷰 2,617건 중 17.8% 가
  UTC 날짜 ≠ 도쿄 날짜라 경계일마다 실제로 건수가 틀렸다(9/1~9/11: 19건 → 21건).
  회귀 테스트: `src/lib/__tests__/tokyo-day-range.test.ts`.

### 8. Upload and storage rules are not arbitrary

- Image upload limit is generally 5 files per feature. **Exception (2026-06-15):** project tasks
  (`tasks.project_id` set) allow up to 20 task-level photos; regular tasks and update-log photos stay
  at 5. Implemented via a `maxImages` prop (uploader + create/edit form) with the cap re-applied
  server-side. See `docs/engineering/09-todo-task-technical-design.md` → Images.
- Client-side compression is part of the current policy. **Exception (2026-11-30):** guest-message reply
  GIFs to **Airbnb** are uploaded uncompressed (to keep the animation), capped at 3MB and re-checked
  server-side (channel mime rule + GIF magic bytes); larger GIFs need the user's explicit "send as still"
  choice. Booking.com GIFs are still converted to JPEG. See `docs/product/47-guest-messaging.md` §4-1 「사진 답장」.
- Storage path validation and RLS expectations already exist. Do not bypass them casually.

### 9. Deletion policy is sensitive

- MVP user-triggered deletion is hard delete by default.
- **Exception — Todoist tasks (approved 2026-07-29): `tasks` use SOFT delete** (`deleted_at`) so the
  "실행 취소 / Undo" toast can restore a completion or a delete. User deletes set `deleted_at`; all task
  list/detail reads filter `deleted_at is null`; `restoreTask`/`restoreConsoleTask` clear it. Create-
  rollback deletes stay hard. This exception is scoped to tasks — do NOT extend soft-delete to other
  entities without the same explicit approval.
- **Exception — board posts (recorded 2026-12-07, D11): `board_posts` keep their existing SOFT delete** (`deleted_at`) because
  report handling (신고 처리) needs the removed post on record; reads filter `deleted_at is null`. No other entity.
- Keep confirmation UX for destructive actions **that are not undoable**. A single-task delete is now
  immediate + undo (no confirm); bulk clears (지난 미완료 정리) and project/section deletes keep confirm.
- Do not switch other entities to soft delete or retention-heavy behavior without explicit user approval.

## High-Risk Change Areas

### i18n

- File: `src/lib/i18n.ts`
- All new visible strings must be translated across `ko`, `ja`, and `en`
- This includes status labels, validation errors, modal copy, and navigation labels
- **Never use a function-valued entry in `dictionary.tasks`.** That namespace is handed to a client
  component whole (`<TasksWorkspace copy={dict.tasks} />`), and RSC cannot serialize a function —
  one function value crashes `/mobile/tasks` entirely with "Functions cannot be passed directly to
  Client Components". Use a `{name}` placeholder string plus `.replace()`, like `completedDayCount`.
  Neither `tsc` nor lint catches this; `src/lib/__tests__/dictionary-serializable.test.ts` does.
  Other namespaces may keep function copy as long as only the resulting string crosses to a client.

### Auth and routing

- Files: `middleware.ts`, `src/lib/session.ts`, `src/lib/admin-session.ts`, `src/lib/active-organization.ts` (which company the session picks — PMS 0-B)
- `src/lib/dev-auth.ts` does **not** exist (it used to be listed here). Dev routes under `src/app/api/dev/**` each gate themselves on `ENABLE_LOCAL_DEV_TOOLS`
- Login, onboarding, callback handling, and role redirects are easy regression points
- Track `next` query behavior and protected-route behavior carefully

### Shared mobile UX

- File: `src/components/shell/mobile-shell.tsx`
- Pull-to-refresh, header hide/show, sidebar behavior, and bottom tabs affect many screens at once

### Database and migrations

- Files: `supabase/migrations/*`, `src/types/database.ts`
- Add new migrations; do not rewrite already-applied history casually
- In-app notifications require `supabase/migrations/202606030001_notifications.sql` on the linked Supabase project (run via Dashboard SQL editor or `supabase db push` when CLI is linked)
- Leave remote-history placeholder migrations alone unless there is a very strong reason
- If schema changes, update DB types and related docs in the same cycle

### Yura action registry (2026-12-22, Y5-0)

- Files: `src/lib/ai-yura/tools/registry.ts`(묶음 · 도구) · `planned-actions.ts`(예정) · `excluded-actions.ts`(제외), 테스트 `src/lib/__tests__/yura-actions/yura-action-coverage.test.ts`
- 유라(AI 비서)는 Foldy 의 모든 조작을 사용자 권한대로 하는 것이 목표다. 그래서 **`"use server"` 파일에서 내보내는 함수는 모두** 아래 셋 가운데 정확히 한 곳에 적혀 있어야 한다(열쇠 = `파일 경로#함수 이름`).
  1. 등록된 도구의 `action` — 유라가 이미 쓴다.
  2. `YURA_PLANNED_ACTIONS` — 도구로 만들 예정. `bundle`(묶음) · `risk`(read · low · medium · high) · `stage`(만들 묶음)를 적는다. 손님에게 나가거나 Beds24 · 돈을 바꾸면 `outside` 를 적고 `risk` 는 `high`.
  3. `YURA_EXCLUDED_ACTIONS` — 유라가 하지 않는다. `reason`(8가지 코드: 화면 보조 · 파일 내보내기 · 파일 올리기 · 비밀값 · 금지 · 대체 · 운영자 · 로그인) + 비어 있지 않은 `note`.
- 새 서버 액션을 더하거나, 이름을 바꾸거나, 지우면 같은 작업에서 이 목록을 고친다. 안 고치면 테스트가 실패한다(「새 서버 액션 `…` 이 유라에 등록되지 않았습니다. 도구로 등록하거나 제외 목록에 이유를 적으세요.」).
- 위험을 낮춰 적지 않는다. 기준은 `docs/product/51c-yura-actions-plan.md` §4-1, 절대 하지 않는 것은 §5-7.
- `"use server"` 파일에서는 `export *` · 이름을 바꿔 내보내기를 쓰지 않는다(테스트가 함수 이름을 읽지 못한다).

### Beds24

- Files: `src/lib/beds24/*`, `src/app/api/beds24/*`, `src/app/api/dev/beds24/*`
- Webhook-first is a confirmed direction
- Do not regress toward frequent polling without user approval
- Never print tokens or secrets into docs or chat

## Working Style

### Model choice · token saving (2026-10-26 · 3단계 2026-11-15 · 모든 에이전트 Fable 2026-12-21 사용자 지시)

Keep only conclusions in the lead's context. Full rules: `docs/planning/05-ai-collaboration-rules.md` →
「모델 고르기 · 컨텍스트 토큰 아끼기」.

**Every agent runs on Fable, the newest Fable release (user, 2026-12-21: "에이전트 모델을 앞으로 페이블 5.3으로",
then "모든 에이전트 Fable").** Foldy is a sold product, so quality comes before agent cost. Haiku stays banned.

- Use the alias `model: "fable"`, not a pinned model id. The alias resolves to the newest Fable the installed
  Claude Code knows. On 2026-12-21 the user asked for Fable 5.3, but Claude Code 2.1.353 (updated that day) rejects
  `claude-fable-5-3` as an unknown model, and the `fable` alias still answers `claude-fable-5-2`. When a later update
  adds 5.3, the alias moves on its own: run `claude update` and check with
  `claude -p --model fable "Reply only with your exact model id."`.
- Enforced in `.claude/settings.json` (git-ignored, this machine only): `CLAUDE_CODE_SUBAGENT_MODEL=fable`,
  `modelSettings` entries for `claude-fable-5-2` and `claude-fable-5-3` (`autoCompactWindow: 200000`), and the
  PreToolUse hook `~/.claude/hooks/foldy-hook.sh agent` that denies `model: "haiku"`. All 14
  `.claude/agents/*.md` frontmatters say `model: fable`.
- History: 2026-11-15 ~ 12-20 used three tiers (Sonnet for simple work, Opus for important work, Fable only for
  very hard work). That split is retired.
- Pick the lead's model at task start and don't switch mid-task (prompt cache is per model). Give lighter models only
  self-contained work that a short brief fully describes; follow-ups on context you already built stay with you or the same agent.
- Delegate broad reading; do small known lookups yourself. Narrow agent briefs with file ownership; short `path:line` reports;
  don't re-read what an agent verified; read big files by grep + offset; tail command output; one `npm run build` at the end.

### Agent pipeline for every task (ABSOLUTE, 2026-11-03 사용자 지시)

모든 작업은 에이전트 파이프라인으로 한다. 전문: `docs/planning/05-ai-collaboration-rules.md` → 「에이전트 작업 흐름」.

0. **계획 [리드]** — 문서 읽기 → 작업 크기(소 · 중 · 대) 정하기 → 쪼개기 · 파일 담당 나누기 → 「시작할까요?」 (Rule 8)
1. **구현 [에이전트]** — 코드 + 관련 문서를 같이 고친다. 바뀐 동작에는 **테스트를 새로 쓴다**(버그 수정은 실패하는 테스트 먼저).
   스스로 `tsc` · lint · 바꾼 곳 테스트를 통과시킨 뒤 넘긴다. 맞는 스킬 호출.
2. **독립 검사 [병렬 · 읽기 전용 · diff 만 받음]** — `code-review` + 바뀐 곳에 맞는 감사 에이전트(i18n · RLS · 도쿄 시간 ·
   Beds24 · 모바일 셸 · 마이그레이션 영향 · 문서 동기화) + **실제로 돌려 보기**: 화면이 바뀌면 화면 확인(폰/폴드/태블릿 × ko/ja/en),
   서버 · DB 가 바뀌면 실제 역할(service_role · 일반 사용자)로 읽기 · 쓰기(GRANT · RLS 포함). 운영 DB 에는 쓰지 않는다.
   리드의 결론은 넘기지 않는다.
3. **고치기** — 문제는 ①과 **같은 에이전트**에 `SendMessage` 로 이어서 맡기고, 필요한 검사만 다시 돈다(최대 2~3번).
4. **마무리 [리드]** — 커밋 묻기 전에 **전체 `npm test` · `npm run lint` · `npm run build`** 를 리드가 돌리고 결과 줄을 보고에 적는다
   → 「커밋할까요?」 → 허락 뒤 **리드가 직접** 커밋(내 파일만 지정). 커밋 에이전트는 쓰지 않는다.

- 크기별: **소**(파일 1~2개 · 문구 · 색) = ① + 리뷰 하나 · **중**(기능 하나) = 전체 · **대**(여러 영역) = ① 병렬(worktree) + 저장된 Workflow.
- 쓴 에이전트가 자기 코드를 검사하지 않는다. lint · build 같은 기계적 검사는 따로 에이전트를 두지 않는다.

### Skills that fit, not every skill (2026-11-15 사용자 지시 — 토큰 절약)

The superpowers plugin injects "invoke a skill if there is even a 1% chance it applies" at session start. **In Foldy
that rule is overridden by this file:** invoke a skill only when it clearly fits the task (the list below). Plain
questions, lookups, status checks and doc-only edits need no skill. Unneeded skills are turned off globally in
`~/.claude/settings.json` (`skillOverrides`, 2026-12-06, so worktree sessions get it too). Personal `skillOverrides` do
not turn off plugin skills, so the ecc plugin is disabled whole and the 65 skills / commands Foldy needs (plus 5
reviewer agents) were copied to `~/.claude/skills`, `~/.claude/commands`, `~/.claude/agents`; Slack · GitHub plugins are disabled in `.claude/settings.local.json`.

### Use installed skills actively (ABSOLUTE, 2026-10-27 사용자 지시)

구현 · 수정을 할 때는 **그 작업에 맞는 설치된 스킬을 항상 적극적으로 쓴다** — 생각만 하지 말고 `Skill` 도구로 실제 호출한다.
작업을 시작할 때 사용 가능한 스킬 목록에서 맞는 것을 고르고, 보고에 어떤 스킬을 썼는지 적는다.

- 화면 · UI 구현 · 다듬기: `frontend-design` · `emil-design-eng` · `ui-ux-pro-max` · `apple-design-review` · `hallmark` 등
- React · Next.js 코드: `vercel-react-best-practices`
- Supabase · DB · RLS: `supabase` · `supabase-postgres-best-practices`
- 버그: `investigate` · 리뷰: `code-review` · `review` · 정리: `simplify` · 화면 확인: `qa` · `run`
- 맞는 스킬이 없을 때만 스킬 없이 진행하고, 그렇다고 보고에 적는다.

### Default execution order

1. Read relevant docs and current implementation.
2. Define the impact area.
3. Update docs first if behavior is changing.
4. Make the smallest coherent code change.
5. Run `npm run lint`.
6. Run `npm run build`.
7. Re-sync docs to actual implementation details.
8. Report and ask the user before committing, pushing, or deploying (Highest Priority Rule 10). Never do any of them on your own.

### Ask before changing these

Stop and confirm with the user before changing:

- role permissions
- deletion behavior
- multilingual strategy
- PWA-first direction
- major tech-stack direction
- any implementation that conflicts with a documented confirmed decision

## When Docs Must Be Updated

Update related docs when changing:

- fields
- statuses
- permissions
- route or entry flow
- mobile or admin IA
- storage rules
- RLS or org-isolation behavior
- notification behavior
- calendar calculation rules

Commonly related docs:

- `docs/planning/01-decision-log.md`
- `docs/planning/06-current-status.md`
- `docs/product/07-cleaning-workflow.md`
- `docs/product/08-maintenance-workflow.md`
- `docs/product/09-lost-found-workflow.md`
- `docs/product/10-order-request-workflow.md`
- `docs/product/11-announcement-workflow.md`
- `docs/product/15-reservation-calendar.md`
- `docs/product/16-mobile-navigation.md`
- `docs/engineering/04-data-model.md`
- `docs/engineering/05-rls-permissions.md`
- `docs/engineering/07-environment-setup.md`

## Secrets and Local Files

- Never paste real secret values into docs or chat.
- Especially protect:
  - `SUPABASE_SERVICE_ROLE_KEY`
  - Supabase anon and service keys
  - Beds24 API tokens and webhook secret
  - OAuth secrets
  - VAPID private key
- Do not dump full contents of `.env`, `.env.local`, or `cookies.txt`.

## Do Not Touch Casually

- `node_modules/`
- `.next/`
- old applied migrations
- documented role names, statuses, and product terminology without checking the docs first

## Verification

Current baseline verification after code changes:

```bash
npm run lint
npm run build
```

If the change is user-facing, also verify when relevant:

- mobile and admin flows both still work
- `ko`, `ja`, and `en` strings exist
- permission differences still hold
- empty and error states still render correctly

## Expected Reporting Style

- Report in Korean to the user.
- State what changed and which docs were updated.
- If verification was not run, say so explicitly.
- If domain behavior is unclear, ground decisions in existing docs and implementation first.
