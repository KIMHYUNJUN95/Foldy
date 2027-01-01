# Project Workflow

- 2026-12-20 · [관리자 웹 탐색](../product/sidebar-2a.md) 가로 제스처 허용, 예약표 스크롤 분리 및 설치 앱 탐색 버튼 추가. 로컬 구현, 배포 전.
- 2026-12-20 · [관리자 사이드바](../product/sidebar-2a.md) 화면 높이에 맞춰 상·하단 간격 통일. 메뉴를 펼칠 때 행 높이 유지. 로컬 구현, 배포 전.
- 2026-12-18 · 홈 [모형 단지](../product/building-map-motion.md) 배포 완료(ba69b45e). [예약 캘린더](../product/15-reservation-calendar.md) 건물 선택·변경에 모형과 목록 적용, 로컬 검증 단계.

## 2026-12-18 · 관리자 사이드바 확인

[2A 메뉴](../product/sidebar-2a.md)의 마우스 진입·재진입·이탈, Esc, 핀 고정과 본문 위치는 `scripts/dev/admin-sidebar-check.mjs`의 `checkAdminSidebar(page)`로 확인한다. 터치와 동작 줄이기는 별도 확인한다.

## 2026-12-18 · 메뉴 용어 및 분류 확인

[사이드바 메뉴표](../product/sidebar-2a.md)를 기준으로 기존 이름 검색, 세 언어 제목과 축약어, 고객 응대 권한별 노출 및 개별 알림 수를 확인한다. 하단 탭 저장값과 화면 안 탭은 기존 동작을 유지한다.

## 2026-12-18 · 하단바 05A 확인

[폰 하단바](../product/16-mobile-navigation.md)의 중앙 정렬, 권한별 빠른 실행, 편집 전환과 닫기 후 초점 복귀를 확인한다. 폴드와 태블릿에서는 하단바가 숨고 계정에서 편집기로 바로 들어가는지 확인한다.

## 2026-12-18 · 공통 사이드바 변경 확인

[2A 메뉴](../product/sidebar-2a.md)를 바꿀 때 폰·폴드의 열기와 취소, 태블릿·관리자 웹의 접은 상태에서 글자 겹침, 계정과 회사 전환, 권한별 로그 표시를 세 언어로 확인한다.

## 모바일 화면 회귀 점검 (2026-12-16)

- `npx vitest run mobile-error-retry`로 모바일 오류 화면의 세 언어 오프라인 안내와 연결 복구·수동 재시도 때 서버 갱신 후 오류 경계 초기화를 확인한다. 화면 종료 후에는 복구 이벤트에 반응하지 않는다.
- 입력 경로 분류는 `node scripts/dev/mobile-input-inventory.mjs --json`으로 확인한다. 조건부 화면을 포함한 정적 후보이며 실행 결과와 구분한다.
- `PLAYWRIGHT_PATH=/절대경로/playwright-core node scripts/dev/mobile-keyboard-check.mjs`로 메시지 답장·메모·긴 초안·번역, 일반 폼과 분할 화면을 검사한다. 서버 액션과 AI 응답, 화면 키보드 높이는 모의 처리한다. 실기기에서 한국어·일본어 조합, 자동 완성, 회전과 키보드 닫힘을 따로 확인한다.
- 예약 캘린더 지도는 `PLAYWRIGHT_PATH=/절대경로/playwright-core node scripts/dev/mobile-building-map.mjs`로 모의 건물 8곳의 빈방 수 변경, 회전, 일시 숨김, 지도·목록 재진입, 동작 줄이기를 확인한다.
- 청소 재진입은 `npx vitest run cleaning-timer-render`로 첫 HTML의 시간과 링을 확인한다. `PLAYWRIGHT_PATH=/절대경로/playwright-core node scripts/dev/mobile-cleaning-motion.mjs`로 빈 목록 두 곳의 SVG 유지, 두 바구니 테두리 픽셀, 회전·스크롤·동작 줄이기를 검사한다. 실제 iOS에서 화면 복귀 직후에도 별도로 확인한다.
- 사진 전송 검사는 `PLAYWRIGHT_PATH=/절대경로/playwright-core node scripts/dev/mobile-photo-check.mjs`로 실행한다. 390·700·1024px에서 A 실패 → B 전송 중 재시도 차단 → B 완료 뒤 A만 재전송을 확인한다. 저장소 요청은 모의 응답이다.
- `npx vitest run resume-refresh mobile-photo-retry mobile-load-parallel`로 복귀 중 입력·사진·재진입, 압축 한도와 취소, 조회 시작 순서를 확인한다. 실기기는 로그인 뒤 사진만 고른 상태에서 앱 복귀와 회전도 확인한다.

빌드 후 Chromium이 설치된 환경에서 `PLAYWRIGHT_PATH=/절대경로/playwright-core node scripts/dev/mobile-viewport.mjs`로 선택창 4종 × 3개 언어 × 8개 크기와 모의 키보드 4건을 확인한다. 탭·손잡이 끌기·스크롤·회전 중 시트 하단과 새로고침 복귀 곡선을 적용한 모의 화면의 하단 틈도 프레임마다 측정한다(허용 오차 1px). 실제 iOS 로그인과 키보드는 별도로 확인한다.

- 손잡이와 본문을 충분히 내린 뒤 터치 취소·두 손가락·앱 전환을 각각 재현한다. 정상 해제에서만 닫혀야 한다. 뒤로가기와 왼쪽 메뉴도 이동 도중 취소하고 위치·누름 반응 복구를 확인한다.

- 같은 탭을 다시 누르고 3초 안에 상세 화면을 열어 앞쪽 이동인지 확인한다. 모바일 검사 스크립트는 입력칸을 누른 뒤 늦게 열린 키보드와 세 언어의 사진 요청 실패·재시도·닫기도 검사한다.

1. 예약표에서 객실과 날짜를 넘긴 뒤 목록·지도에서 돌아와 두 축 위치를 확인한다. 390×844 → 844×390 → 320×568로 바꾸며 객실 행과 안내 날짜를 확인한다.
2. 휴가·근태 정정·날짜·판매 필터에서 아래 버튼까지 넘긴 뒤 본문을 다시 위로 돌린다. 창이 닫히지 않아야 한다. 판매표는 선택 도구를 띄우고 마지막 객실까지 확인한다.
3. 한국어·일본어·영어, 폭 600px과 1024px을 포함한다. 예약 막대 40·400·1000개를 넣고 같은 이동 거리와 CPU 조건에서 느린 프레임을 비교한다. 모의 화면과 로그인 실기기 결과를 나누어 기록한다.

## Purpose

This document defines how Foldy should be planned, designed, built, and updated.

The project should be treated like a real team project, even when work is done with AI tools.

## Working Principle

Do not jump straight into coding.

Use this flow:

```txt
Plan
Design
Document
Implement
Test
Review
Update documentation
Repeat
```

## Practical Workflow

## 1. Planning

Define:

- Problem
- Users
- Roles
- Permissions
- Workflows
- MVP scope
- Out-of-scope items

Planning documents must be updated before implementation starts.

## 2. Core Flow Definition

Before building a feature, define:

- Who uses it
- Where they enter
- Required fields
- Statuses
- Permissions
- Notifications
- Edge cases
- Mobile/admin behavior

## 3. Stitch Design

Use Google Stitch for key screens.

Design first for:

- Login/signup
- Mobile home
- Cleaning timer
- Requests
- Reservation calendar
- Announcements
- Admin dashboard

Do not wait for every screen to be designed before starting development.

Recommended approach:

```txt
Design the first 5-7 core screens
Build the foundation
Iterate feature by feature
```

## 4. Technical Design

Before implementation, define:

- Data model
- Supabase schema
- RLS policy direction
- API or server function behavior
- File storage rules
- Notification triggers

## 5. Implementation

Build in small vertical slices.

Before writing UI for any new or changed feature:

- do **not** hardcode Korean-only visible text
- define the needed visible copy in `src/lib/i18n.ts`
- add `ko`, `ja`, and `en` together in the same implementation cycle
- treat multilingual design as part of the first implementation, not a later cleanup step

Recommended first build order:

```txt
Project setup
i18n foundation
Theme/design tokens
Auth
Organization/invite flow
User profile/directory
Mobile shell
Admin shell
Cleaning timer
Requests
Announcements
Reservation calendar
Notifications
Exports
```

## 6. Testing

Each feature should be tested for:

- Mobile PWA
- Admin web
- Light mode (dark mode deferred until post-launch — light-mode-only)
- Korean
- Japanese
- English
- Permissions
- Empty state
- Error state

Automated i18n check:

- An automated guard (`npm run check:i18n`, also part of `npm test`) fails when hardcoded Korean/Japanese/Kanji literals are added under `src/app` or `src/components`. New visible copy must go through `src/lib/i18n.ts` (ko/ja/en together). Legitimate domain data uses an `i18n-ignore` directive with a justifying comment. See the engineering implementation plan for details.

## 7. Documentation Updates

Every feature change must update documentation.

If implementation changes:

- Requirements
- Fields
- Statuses
- Permissions
- UI flow
- Notifications
- Data model
- API behavior
- Tech stack
- Design rules

Then the related Markdown files must be updated in the same work cycle.

Task completion rule:

- Every time one task finishes, update the matching Markdown docs before considering the task complete.
- Code-only completion is not accepted, even for small fixes.
- If the implementation drifted while coding, reconcile the docs again in the same cycle.

## Documentation Is Source of Truth

Markdown docs are the shared project memory.

If code and docs disagree:

- Stop
- Identify which is correct
- Update the incorrect side
- Record important decisions in `docs/planning/01-decision-log.md`

## Change Rule

When adding or changing a feature:

```txt
1. Update or create planning/product/design/engineering docs
2. Implement code
3. Test
4. Update docs again if implementation changed from the plan
```

## AI Handoff Rule

When work continues in a new AI chat, the handoff prompt should include:

1. What has already been completed
2. What is currently stable and verified
3. The single next recommended slice to start
4. Which Markdown documents must be treated as source of truth
5. The required verification steps after changes
6. Any communication rules that the assistant must keep following

Current Foldy handoff expectations:

- Reply in Korean
- Check existing docs and code state first
- Never revert user changes
- Update related Markdown docs in the same work cycle
- Run `npm run lint` and `npm run build` after feature/code changes; run `npm test` when touching i18n or shared logic (includes the hardcoded-string guard)
- **빌드 메모리 한도 6GB (2027-01-02)**: 전체 타입 검사가 약 4.4GB 를 써서 Node 기본 한도(약 4GB)로는 로컬 빌드가 「heap out of memory」로 멈췄다. `npm run build` 와 CI 「Type check」가 `NODE_OPTIONS=--max-old-space-size=6144` 를 쓴다. Vercel 빌드 기계가 8GB 라 8GB 로는 올리지 않는다(기계 메모리를 다 쓰면 빌드가 강제로 꺼진다). `node --max-old-space-size=… next build` 는 타입 검사 작업자에 전달되지 않아 효과가 없다. 직접 `tsc` 를 돌릴 때도 같은 값을 붙인다.
- When the user asks for the next planned slice, answer with:
  - `현재 이슈`
  - `다음 작업`
  - Then wait for the user to say start
- When the user reports a bug, investigate and fix directly without stopping at planning only
- Keep the workflow/status documents current as implementation moves
- Treat every completed task as requiring code sync and doc sync together

## Admin Dashboard Active Workflow

For the admin-dashboard rebuild, use a lightweight active-workflow model:

- 지금 작업판은 `docs/planning/22-pms-productization-workflow.md` (예전 대시보드 작업판 `16-admin-dashboard-workflow` 은 2026-12-09 삭제)
- `docs/planning/06-current-status.md` = completed record
- `docs/planning/01-decision-log.md` = important dashboard decisions

The dashboard workflow intentionally stays short:

```txt
Backlog -> Ready -> Design -> Build -> Verify -> Done
```

Completed dashboard items should be removed from the active board and recorded in current-status.

## Important Rule

No major feature should be implemented only in code without documentation.

## 2026-05-22 Update: Global Mobile Shell Rule

All mobile screens that use `MobileShell` must inherit the unified mobile shell contract.

- Top chrome: three-line hamburger menu trigger (shorter middle line), notification bell, and profile link. **2026-10-19 (HIG 다듬기 2차):** the
  `Foldy` wordmark is gone — the center shows the screen's compact title only after its large title (`[data-large-title]` or first `h1`) scrolls
  under the bar. List screens use a 34/41 large title. Separators everywhere use `--separator` with the shared inset rule (docs/design/05).
- Top chrome is scroll-aware: it hides on downward scroll and returns on upward scroll.
- Side menu: the top-left menu trigger opens a full-screen left slide-in navigation sheet. The old 78%-width drawer pattern is retired because exposed dimmed slivers repeatedly caused iOS Safari / standalone PWA status-bar and seam artifacts.
- Bottom navigation: the current shared contract is the solid warm-ivory bottom-attached tab bar with a raised center squircle FAB, not a floating capsule.
- Base surface: warm-ivory canvas/chrome with cream-white cards and sheets. Liquid Glass is partial and must not be used as a blanket full-screen treatment.
- Top bar and bottom tab bar must stay globally consistent across features unless an explicit documented design decision changes them.
- Bottom sheets must stay globally consistent too: iPhone-style drag-down-to-dismiss from the upper touch area/handle, plus empty-scrim tap dismissal.
- Do not create feature-specific bottom-sheet closing patterns or overly narrow drag areas.
- Do not add page-specific controls, titles, or secondary icons to the header.
- The `title` prop on `MobileShell` is for `aria-label` on `<main>` only; it is not rendered in the header.
- New mobile pages must not reinstate the old stacked-title pattern.
- See `docs/product/16-mobile-navigation.md` for the full spec.

## 2026-05-21 Update

- Added request-image slice to active workflow:
  1. DB/storage migration
  2. Mobile request form upload UX
  3. Server validation + persistence
  4. Detail-view rendering
  5. `npm run lint` + `npm run build`
- Scope: mobile lost-item request and maintenance request now require 0-5 image support path.

## 2026-05-22 Enforcement Note

- For mobile UI, shared `MobileShell` structure and behavior must stay globally consistent across pages.
- Any change to shared shell behavior must be reflected in:
  - `docs/planning/06-current-status.md`
  - `docs/product/16-mobile-navigation.md`

## 2026-05-22 Baseline Documentation Rule

When a feature reaches "baseline implemented" (not feature-complete), the workflow/status docs must separate:

1. **Implemented now**: list exact behaviors, file paths, and data constraints (e.g., "staying: `check_in_date <= today AND check_out_date > today`").
2. **Deferred / next slice**: list what is explicitly planned for the next iteration.
3. **Deferred / later**: list what requires external dependencies (room master, admin parity, etc.).

Do not conflate "baseline done" with "feature complete." The docs are the ground truth; stale "awaits X" statements must be removed as soon as baseline is shipped.

## 2026-05-23 Phase 10 Workflow Update

- `/mobile/calendar` now includes:
  - system-adapted overview timeline (room column + horizontal date axis + reservation bars),
  - lists mode (check-in/check-out/staying),
  - reservation detail bottom-sheet modal,
  - month navigation via `month=YYYY-MM` query (prev/next controls).
- Keep the global mobile shell contract unchanged (`[three-line hamburger] Foldy [Notifications + Profile]`, scroll-aware top chrome, full-screen side menu, warm-ivory bottom tab bar with center FAB, shared drag-down bottom sheets).
## 2026-05-27 Workflow Rule Update

- Documentation-first enforcement is now explicit for all contributors:
  1. update relevant Markdown docs first,
  2. implement code following updated docs,
  3. run verification,
  4. finalize by reconciling docs with the actual implementation.
- "Code first, docs later" is not accepted as a completion state.
- Project-flow compliance is required even for rapid bug-fix cycles; only investigation/patch order can be accelerated, not documentation closure.
