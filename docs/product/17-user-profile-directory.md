# User Profile and Directory

## PC 직원 관리 검색 (2026-12-17)

이름과 이메일은 대소문자 구분 없이 일부만 입력해도 찾는다. 전화번호는 숫자 두 자리 이상으로 찾으며 앞의 +와 공백, 괄호, 마침표, 붙임표는 무시한다. 이메일이나 이름에 포함된 숫자만으로 다른 직원의 전화번호를 찾지 않는다.

## Purpose

Foldy needs personal profile management and a company user directory.

Users should be able to manage their own basic information, and all members should be able to see who is registered in the organization.

## My Profile

Each user should be able to view and edit their own profile.

Editable fields:

```txt
name
age
phone_number
profile_photo
preferred_language
```

(Theme preference was removed 2026-06-08 — the app is light-mode-only; dark mode deferred post-launch. The `profiles.theme_preference` DB column remains in schema only and is not used by the app.)

Language selection:

- User selects language during signup.
- User can change language later from My Profile.

Signup required fields:

- Name
- Email or social login
- Language
- Invitation link or invite code
- Phone number

Implementation note:

- Initial profile completion is available at `/onboarding`.
- The current onboarding flow captures name, date of birth, gender, phone number, preferred language, and an optional invite code.
- Phone number is contact information, **not a unique field** (2027-01-02; `202702200101_profiles_phone_not_unique.sql`,
  운영 적용 끝 2027-01-02). Several accounts may save the same number, so neither onboarding nor `/account` reports a duplicate.
  A badly formatted number (`phone_invalid`) still returns the wizard to the phone step.
- Age and profile photo remain deferred to the later My Profile screen.

Optional after signup:

- Age
- Profile photo

Social login may prefill email, name, and profile photo, but the user can edit profile information.

Theme preference:

- Removed 2026-06-08. The app is light-mode-only for the MVP/internal rollout; dark mode (and the System/Light/Dark preference) is deferred until post-launch. The `profiles.theme_preference` column still exists in the DB but is no longer read or written by the app.

Implementation note:

- `/account` now provides the first editable My Profile screen.
- The current version supports name, date of birth, phone number, language, and gender.
- Existing accounts with missing `birth_date` and/or `gender` are not forced back into onboarding; instead, `/account` shows a gentle completion prompt and lets the user save the missing fields there.
- Mobile `date of birth` input now uses the same full-width field width contract as the other profile inputs, so the native date control does not overflow or render wider than the surrounding form fields on mobile WebKit.
- The page is reachable from the account icon in both admin and mobile shells.
- Age and profile photo are still deferred.

### 계정 화면 — 화이트 리디자인(모바일) (2026-10-15, 시안 Account-Phone)

`/account` 가 모바일 셸로 열릴 때(`?mode=mobile` — 모바일 머리의 프로필 버튼 · 사이드 메뉴, 또는 기본 모드가 모바일인 사람)만
새 화면(`src/components/account/account-mobile.tsx` · `account-white.css`, 접두어 `acw-`). **관리 콘솔(PC) 쪽 탭 화면은 그대로.**

- (2026-11-20 unslop) 굵기는 600 이 상한(이름 · 아바타 · 켠 언어 칸 · 로그아웃 · 시트 제목 · 저장 단추), 생년월일은 「1995.03.07」(`dotDateKey`),
  저장 단추 색은 `var(--primary)`. PC 계정 화면(`src/app/account/page.tsx` · `account-settings.tsx`)도 굵은 글자를 600 으로. 화면 배치 · 폴드 · 태블릿 동작은 그대로.
  줄 공용 규칙(`.acw-row`): 라벨은 꺾지 않고(ja 「下部タブの編集」 등) 값이 줄어들며 말줄임, 라벨이 데이터라 아주 길면(조직 이름) 72% 에서 말줄임해 값 자리를 남긴다.
- 위: 이니셜 원 · 이름 · 「조직 · 역할」. 저장됨 / 오류 / 프로필 채우기 안내는 옅은 회색 칸 한 줄.
- 묶음 줄(작은 회색 묶음 이름 + 가는 가로줄, 실제 기능만):
  - **내 정보** — 이름 · 생년월일 · 전화번호 · 성별: 줄을 누르면 공용 `BottomSheet` 에서 그 칸 하나만 고쳐 「저장」. 비어 있으면 빨간 「입력 안 함」.
    생년월일은 기기 날짜 입력 대신 「1999.09.11」 단추 → 공용 날짜 시트(달 이름을 눌러 연도 바로 고르기, 오늘까지만)가 고치기 시트 위에 한 겹 더 뜬다(2026-12-01, `DateSheetField`).
    **언어**는 바로 바뀌는 3칸(한국어 · 日本語 · EN) — 누르면 곧바로 저장되고 화면이 그 언어로 다시 그려진다.
    저장은 기존 `updateAccountProfile` 그대로 — 이 액션이 이름 · 전화 · 성별 · 언어를 한꺼번에 받으므로 나머지 값은 숨은 칸으로 함께 보낸다.
  - **조직** — 조직 이름 · 역할(읽기만).
  - **앱** — 하단 탭 편집(지금 탭 이름들) → 셸의 가운데 편집 버튼이 여는 시트를 그대로 연다(`.tabbar__fab` 를 누름 — 셸 코드를 건드리지 않으려는 연결).
  - **게시판** — 차단한 사용자 N명 · 내가 신고한 글 · 댓글 N개 → 시트 안에 기존 `BlockedUsersList` · `MyReportsList`(`bare` — 상자 · 제목 없이).
  - **도움** — 제안함 · 버그 신고 · 이용약관 · 개인정보 처리방침 · 고객지원(시안은 약관 두 개를 한 줄로 묶었지만 앱 심사용 고객지원까지 세 줄로 나눔).
- 아래: 회색 「로그아웃」(기존 `signOut`) · 작은 빨간 「계정 삭제」(기존 `DeleteAccountSheet` 확인 시트) · 버전(앱이면 「Foldy 1.0.0 (24)」, 웹은 「Foldy · 웹」).
- 폴드 · 태블릿: 가운데 540px 한 칼럼. 움직임: 묶음이 차례로 떠오름 · 줄 누름 · 언어 손잡이 미끄러짐 · 저장 중 도는 표시. 동작 줄이기면 끔.
- 문구 `accountProfile.white.*`(ko/ja/en) + 기존 `onboarding` · `common` · `legal` 문구.

Possible future fields:

```txt
nickname
emergency_contact
department/team
memo
```

## User Directory

**서류 상태(2026-10-23)**: `DirectoryMemberVM.idDoc`(확인 대기 · 만료 · 재제출) — `staff_documents.view` 가 있을 때만 서버가 채운다. PC 목록은 이름 옆 칩 + 필터 줄 「확인 대기 N」, 모바일은 줄 오른쪽 칩 + 거르기 줄 「확인 대기 N」. 문서 41 §10.

**재류카드 A4 인쇄(R3, 2026-10-23)**: PC 목록 필터 줄 오른쪽 「재류카드 인쇄」(서류 있는 사람이 한 명이라도 보일 때 = `staff_documents.view`) → 고르기 모드 — 줄을 누르면 고름(동그라미 체크 · 옅은 보라 배경, 서류 없는 줄은 흐리게 · 못 누름), 「서류 있는 사람 모두」(지금 거른 목록, 최대 50명) · 「취소」 · 「N명 인쇄」(새 탭 `/account/id-card/print?u=…`, 한 사람당 A4 한 장). 고르는 동안 줄을 눌러도 패널이 열리지 않는다. 상세 패널(PC · 모바일) 「신분 서류」 칸 머리에 「인쇄」(한 사람, 앱에서는 숨김). `MemberPanelVM.idDocument.printHref`. 문서 41 §10 「R3 구현」.

All registered organization members should be visible in a user directory.

Purpose:

- See who has joined
- Find staff contact information
- Call another staff member quickly
- Check role

Directory should show:

```txt
name
role
phone_number
profile_photo
status
```

Implementation notes:

Mobile directory (`/mobile/directory`) — 화이트 리디자인(2026-10-14, 시안 Dir-Phone · Dir-Fold · Dir-Tablet):

- Available in the mobile shell as the directory tab (bottom tab or side menu). Client view: `src/components/directory/directory-view.tsx` (`drw-*` in `directory.css`).
- Phone numbers are shown hyphenated (`formatPhoneDisplay` — `090-1234-5678` · `+82-10-…`); `tel:` and copy keep the raw value. Press feedback is the shared mobile rule (no per-screen scale / tint, 2026-10-26).
- Shows all active/invited org members, **grouped by role**: 관리 · 사무실(개발자 · 어드민 · 오피스 관리자 · CS) / 현장(현장 관리자 · 직원) / 파트타임, each group with a head count. Inside a group: role priority, then name.
- Head: 「직원 목록」 + `조직 · N명`, search box (name · role · phone digits, 2+ digits).
- Row: avatar initial · name (+ 「나」) · `역할 · 번호`. The call button is a `tel:` link (press: scale + light haptic).
- **No call button** for members without a phone number (`역할 · 전화번호 없음`) and for yourself — a greyed-out dead button read as broken.
- Fold (≥ 600px): one line per person — name · role | number | call. (The old 2-column cards wrapped the number.)
- Tablet landscape: list 380px + right profile pane drawn by the screen itself with `useIsTablet()` (no detail URL). Pane: avatar · name · `역할 · 소속`, [전화] [번호 복사 → ✓ 복사됨], then 전화 / 역할 / 소속 / 가입. Before picking: a hint line.
- Motion: rows rise in order, call press, check draw on 복사됨, pane blur → sharp. Off under reduced motion.
- Uses service-role query to load memberships, profiles and teams (bypasses RLS for directory visibility).
- **HIG 다듬기 2차 (2026-10-20, 시안 A2Dir-* · 지금 A2DirNow-* 나란히)** — 기능 · 배치는 그대로, `directory.css` 끝 블록만:
  - 줄 사이 선: 화면 끝(0)부터 긋던 것 → **글자 시작점 52부터**(이니셜 40 + 간격 12, 공용 구분선 규칙 · 태블릿은 줄 안쪽 여백 10 을 더해 62). 묶음 첫 줄 · 고른 줄 위아래는 선 없음.
  - 묶음 제목 12/600 회색 → **17/600 먹색 · 높이 44**, 인원수 15. 이름 15/600 → 16/500.
  - 「나」: 옅은 보라 상자 11 → **상자 없는 보라 글자 13**(색 알약 금지).
  - 검색 「✕」 누르는 자리 44(보이는 32) · 돋보기 17. 입력 글자 16 그대로(iOS 확대 방지).
  - 「조직 · N명」 · 빈 화면 · 폴드 번호 15. 태블릿 프로필: 역할 줄 15 · 버튼 48 → 50 · 정보 줄 이름 15 / 값 16 · 안내 15.

- **unslop 2차 (2026-11-27, 요청함 · 연락처 시안)** — 얼굴 동그라미 회색(#f1f0f5 · 글자 #4b4858 600), 나(`isSelf`)만 옅은 보라(#efe9fd · #5a30cf). 역할은 이름(+ 「나」) 옆 13/500 회색 글자(`roleTag`, `src/lib/directory-role-tag.ts`): 아르바이트는 묶음 이름과 같아 안 보임, 아르바이트 리더 → 「리더」, 현장 관리자 → 「관리자」, 관리 · 사무실 역할과 개발자 표시는 역할 이름 그대로 — 문자열 자르기가 아니라 역할 코드 기준(en 「Part-timer」 ↔ 묶음 「Part-time」이 깨지지 않게). 둘째 줄은 번호만(없으면 「전화번호 없음」), 폴드는 번호가 오른쪽 칸이라 둘째 줄 없음. 태블릿: 고른 줄 #f4f4f6(막대 없음), 프로필 정보 줄은 「가입」만(전화 · 역할은 머리 · 단추와 겹쳐 뺌), 안내는 칸 세로 · 가로 가운데. 전화 단추 보라 · 44px 그대로. 검색은 여전히 역할 이름 전체로 찾는다.
  - **0-J J6c 2단계(2026-12-18, 17g §7-1)로 바뀜:** 묶음 = 「사무실 · 현장 정직원 · 아르바이트 · 팀 없음」(아르바이트는 팀과 상관없이, 고용 이력이 없으면 아르바이트로 짐작하지 않고 팀으로, 팀도 없으면 「팀 없음」). 이름 옆 글자(`nameTag`)는 어드민 · 매니저 · 개발자만 단계 이름, 색 `#6b6878`. 묶음 안은 나 → 단계(개발자 표시는 순서에 안 섞음). 검색 = 이름 · 단계 · 팀 · 고용 형태 · 전화(안내 「이름 · 팀 · 전화번호」). 태블릿 상세 = 「단계 · 고용 형태 · 팀」. 「리더」 · 「관리자」 짧은 말은 없어짐. 구현 `src/lib/directory-role-tag.ts`(`directoryGroupOf` · `directoryTierRank` · `directoryNameTag` · `directoryDetailLabel`).

Admin user management (`/admin/users`) — 화이트 리디자인(2026-10-14, 시안 Users-PC · UsersGrant-PC · UsersDeact-PC):

> **2026-10-28 소속(현장 · 사무실) 화면에서 뺌 (사용자 결정 — 역할로 이미 정해진다).** PC 「전체 소속」 거르기 · 표의 소속 열 ·
> 패널 머리 「역할 · 소속」의 소속 · 소속 바꾸기 칸, 모바일 거르기 시트의 소속 줄 · 목록 줄 · 상세의 소속 칸(개발자 본인 줄 포함),
> 직원 목록(`/mobile/directory`) 프로필의 소속을 모두 뺐다. 거르기 이름은 「역할 · 상태」. 서버 액션 `setMemberTeam` 도 지웠다.
> DB `memberships.team_id` · `teams` 표와 지난 이력(「소속 A → B」)은 그대로 남는다(마이그레이션 없음 — 되돌릴 수 있다).
> **0-J J6c 1단계(2026-12-18 · 운영 미적용 `202701180201`)**: 새 멤버의 기본 팀은 역할이 아니라 **단계**로 정한다 — 어드민 단계 = 사무, 매니저 · 스태프 단계 = 현장(매니저 단계의 옛 CS 담당 새 멤버도 현장). 이미 있는 멤버의 팀은 그대로. 17g §4.
> 아래 글에서 「소속」이 나오는 곳은 이 날 이전 설명이다.

- Tabs 「멤버 N · 초대 N · 서류 N」(2026-11-19; shared `.lviews`; invite count = codes usable now) + search (name · email · phone digits) on one line; filters 역할 · 상태 below (소속 뺌 2026-10-28).
- Table: 이름+이메일 (「나」 on yourself) · 역할 · 전화 · 상태 · 가입일. No save buttons in rows anymore.
- Clicking a row opens the **right panel** (`?member=<membershipId>`, shared `.panel`). The old profile page `/admin/users/[id]` now redirects there.
- Panel: avatar · name · 역할, trash (delete member → confirm modal) · close. 이메일 / 전화 / 가입. Then 역할 (dropdown) · 상태 (활성 · 비활성).
  - Role and team **save immediately** with a toast. Choosing 비활성 opens a confirm modal (그대로 두기 / 비활성으로 바꾸기) because it blocks sign-in (auth ban — only when no other org keeps an active membership, see below). 활성 saves immediately.
  - Each actor only sees roles they may assign (0-J J3c: `rolesAssignableBy(actorRankInOrg)` — admin tier = all roles, manager tier = staff-tier roles; `officeAdminAssignableRoles` removed); the server still enforces it.
- **0-J J3(2026-12-10 · 커밋 전): 권한 목록은 읽기 전용** — 권한 = 단계(어드민 · 매니저 · 스태프)라 사람별 켜기 · 끄기가 없다. 목록 위 안내 한 줄(ko · ja · en), 부여 · 회수 문은 서버가 `forbidden`. 아래 스위치 규칙은 J3 전 기록(J5 에서 화면을 단계 보기로 바꿈).
- 권한 — one list of switches (owner/전무/developer only; others see a one-line note). Each row says where it comes from: 역할로 받음 · 개인 부여(· 기한) · 개인 차단 · 꺼짐. Rules (server contract unchanged, `27-permission-override-workflow.md`):
  - **→ 0-J J5 ④(2026-12-13)에서 바뀜**: 사람별 스위치 목록 없음, 「권한 보기」 → 단계별 권한 표(읽기 전용). `docs/product/05-admin-web-ia.md` 「J5 ④」.
  - off → on: grant override; on (from role) → off: deny override (only when the key allows deny and the role isn't deny-immune — otherwise the switch is disabled 「역할로 받음 · 끌 수 없음」).
  - grant/deny override → toggle back: revoke that override.
  - Keys that ask for an expiry (`asksExpiry`) expand the row: **무기한** · 1주 · 1개월 · 3개월 · 날짜 고르기 (shared `AdminDatePicker`) → [무기한으로 켜기/끄기] or [M월 D일까지 켜기/끄기]. Expiry = end of that Tokyo day; 무기한 = no `expires_at` (2026-10-20 사용자 결정, `27-permission-override-workflow.md`). Default chip stays 1개월. Reason is left empty (optional since 2026-09-30).
  - Expiry within 7 days and personal blocks are red; everything else grey.
  - **최근 변경(2026-10-20 권한 정리 ④ A)** — 패널 맨 아래(모바일 상세도 맨 아래)에 최근 10개: 「역할 직원 → CS 직원」 · 「급여 담당 켬」 ·
    「주문 처리 개인 부여 · 무기한」 · 「비활성 · 개인 지정 2개 회수」 + 「10/20 12:15 · 누가」. 기록은 기존 `audit_logs`(target_type `membership`,
    `src/lib/user-audit.ts`), 글은 보는 사람 언어로 `member-history.ts` 가 만든다. 사용자 관리의 모든 변경(역할 · 상태 · 소속 · 플래그 · 개발자 지정 ·
    개인 부여/차단/회수 · 삭제)과 초대코드(만들기 · 끄기/켜기 · 삭제, target_type `invite_code` — 화면엔 아직 없음)가 남는다. 기록 실패는 본 동작을 되돌리지 않는다.
  - **비활성 · 삭제 시 개인 지정 자동 회수(2026-10-20 권한 정리 ④ B)** — 상태를 활성이 아닌 것으로 바꾸거나 삭제하면 그 사람의 이 조직 개인 부여 · 차단을
    전부 회수한다(`revokeAllMemberOverrides`, 기록 남김). 다시 활성으로 돌려도 살아나지 않는다 — 필요한 것만 다시 켠다. 역할 변경 때는 그대로 둔다.
    비활성 확인 창 문구에 「개인 부여 · 차단은 회수돼요」.
  - Role-only feature gates (2026-10-20 권한 정리 ③ — 공지 작성, 청소 기록 보기, 컴플레인, 린넨, 요청 삭제, 버그 검토, 게시판 관리 등) also appear
    when the member's role has them, as 「역할로 받음 · 끌 수 없음」 — so the list shows what the person can actually do. They cannot be granted or blocked individually yet.
  - Also in the list: 급여 담당 · 연차 결재자 (membership flags), 일일 보고서 — 파트타임 허용 (only for part-time, `profiles.can_generate_report`), 개발자 지정 (developer viewer only). Developer-only keys (`user.manage`) are hidden from non-developers.
- Your own row: no role/status/permission controls (「내 역할 · 권한은 여기서 바꿀 수 없어요.」), no delete.
- Delete member: confirm modal (그대로 두기 / 삭제). Blocked with a message when the member has attendance / cleaning / leave history (deactivate instead).
- **0-J J3c(2026-12-10 · 커밋 전): 대표 역할 없음 — 보호 대상 · 마지막 어드민은 단계 기준.** 어드민 · 매니저 단계(또는 단계 모름) 대상은 **그 회사 어드민 단계만** 바꾼다(`targetLock` · `canChangeTarget`, 매니저는 같은 매니저도 못 바꿈). 줄 수 있는 역할 = `rolesAssignableBy`. **마지막 어드민** = 그 회사 활성 · 운영자 아닌 어드민 단계 멤버 — 0 이 되는 단계 내림 · 비활성 · 빼기 · 탈퇴는 `last_owner`(오류 이름 그대로, 화면은 「마지막 어드민」). 아래 owner · 전무 기준 설명은 J3c 전 기록.
- **보호 대상 · 마지막 대표 · 삭제/비활성 범위 (2026-10-19)** — 판정은 순수 함수 `src/lib/user-management-guard.ts`, 서버 액션(`src/actions/users.ts`)이 최종 판단. 회귀 테스트 `src/lib/__tests__/user-management-guard.test.ts`.
  - 대상이 **owner · 전무**면 역할 · 소속 · 상태 · 권한 · 플래그 · 삭제 등 패널의 모든 변경은 **그 조직의 owner · 전무 또는 개발자만**. 대상이 **개발자**(`platform_admins` 활성)면 **개발자만**. `user.manage` 위임만 받은 사람은 불가(`protected_member`). 패널은 그런 대상에 컨트롤 · 「멤버에서 빼기」를 숨기고 한 줄 안내(「어드민 계정은 …」 / 「개발자 계정은 개발자만 …」)를 보여 준다.
  - 역할 변경의 「줄 수 있는 역할」(`officeAdminAssignableRoles` 밖)도 **대상 조직의** owner · 전무인지로 판정한다(세션 역할이 다른 조직 것일 수 있다).
  - **마지막 활성 owner** 는 owner 가 아닌 역할로 바꾸기 · 비활성 · 삭제가 막힌다(`last_owner`). 패널은 역할 드롭다운 · 「비활성」 · 「멤버에서 빼기」를 막고 안내 문구를 띄운다. 전무는 owner 수에 세지 않는다. **활성 플랫폼 운영자인 owner 도 세지 않는다**(0-J J3c — 실제 대표가 0 이 되는 변경은 운영자 owner 가 남아도 막힘, DB 트리거와 같은 규칙).
  - **삭제**는 이 조직 멤버십만 지운다. 그 사람에게 **다른 조직 멤버십(상태 무관)** 이 있으면 profile · 로그인 계정은 남긴다. 다른 조직 멤버십이 없을 때만 계정 전체 삭제 — **auth 로그인을 먼저** 지우고(실패하면 아무것도 안 지우고 `delete_failed`), 그 뒤 멤버십 → profile(오류 확인). 전에는 멤버십 · profile 을 지운 뒤 auth 삭제가 실패하면 로그인만 남았다(2026-10-26 버그 수정). 활동 기록 검사(근태 · 청소 · 연차)는 **이 조직 기록만** 센다(PMS 0-F, 2026-12-07 — 전엔 조직 무관). **이 조직에 신분 서류(재류카드 · 마이넘버 카드 앞면)가 있으면 삭제 대신 비활성**(`has_id_documents`, 2026-10-23 — 퇴사 후 3년 보관, `41-residence-card-workflow.md` §6).
  - **비활성(auth ban)** 기준은 「바뀐 뒤 어느 조직에도 활성 멤버십이 없으면 로그인 차단」 하나. 다른 조직에 활성 멤버십이 있으면 이 조직 멤버십 상태만 바뀌고 로그인은 막지 않는다. 활성으로 바꾸면 항상 차단 해제. 확인 창 문구도 그 경우 「이 조직에서만 …」으로 바뀐다. **로그인 차단 · 해제를 먼저** 하고 상태를 저장한다 — 차단이 실패하면 상태도 안 바뀌고, 상태 저장이 실패하면 차단을 되돌린다(2026-10-26 — 전에는 「비활성」으로 보이는데 로그인되는 상태가 남을 수 있었다).
- Motion: rows rise in order, switch knob slide, expiry row unfolds, button press. Off under reduced motion.
- Code: `src/components/admin/users/users-console.tsx` + `users-white.css` (`usw-*`). Scope guard: the list is org-scoped; the panel only opens for a membership in that list.

Invite codes (`/admin/users/invites`) — same redesign (시안 Invite-PC):

- **조직 분리(PMS 0-F 3단계, 2026-12-07):** 목록 · 만들기 폼은 **지금 고른 회사만**(조직 고르는 줄 없음). **조직 없는 개발자(플랫폼) 세션은 목록 · 만들기 폼을 비우고 「회사를 고른 뒤 관리」 안내(`wInvPickCompany`, ko · ja · en)만** 보인다 — 예전엔 만들 수는 있는데 목록이 비어 끄기 · 지우기를 못 했다. 만들기 · 끄기/켜기 · 삭제도 서버(`invite-codes-server.ts` `inviteOrgAllowed`)가 세션 조직 밖이거나 세션 조직이 없으면(플랫폼 세션 포함) `forbidden` — 폼의 `organizationId` 를 믿지 않는다. 개발자는 회사를 골라 들어간 뒤 그 회사 세션으로 관리한다(여러 회사 한 화면은 0-G). 모바일 `/mobile/users/invites` 도 같다. 직원 삭제(`deleteMember`)는 다른 소속이 0개여도 다른 회사에 근태 · 청소 · 연차 이력이 있으면 이 회사 멤버십만 지운다 — 로그인 계정은 남지만 어느 회사 화면에도 못 들어가고, 초대 코드로 다시 합류할 수 있다(이 동작 그대로 두기로 2026-12-07 사용자 확정). 단 이 세 표만 보므로, 다른 회사 기록이 프로필에 연쇄 삭제로 묶인 다른 표(교통비 · 급여 설정 · 게시판 등)에만 있으면 여전히 계정 전체가 지워진다(0-F 이전부터 같음, 문서 05-rls).

- Left: 「새 초대코드」 — 조직 · **단계**(0-J J5 ⑦ 2026-12-14: 역할 대신 단계 `SegmentedControl` — 매니저는 스태프만 보여 글자로 · 어드민만 「고용 형태」 드롭다운, 기본 「나중에 정하기」; 목록 열 「단계」 + 고용 형태 작게, 이름 아래 「책임자 {이름}」 · 책임자가 그 단계를 더는 못 주면 기한 칸 「멈춤」(빨강) — 다시 켜면 켠 사람이 책임자, 고용 형태 코드는 어드민만 켬. 목록은 내가 줄 수 있는 단계의 코드만 — J5 ⑦ 고치기 1) (회색 채운 칸 + 라벨 위, 2026-11-19 — 예전 label-in-border 아님), then the auto-filled summary (코드 + regenerate · 이름 · 만료일 (N일) · 최대 사용 횟수), 「세부 설정 바꾸기」 opens the editable fields, [초대코드 만들기].
- Right: table 코드 · 이름 · 역할 · 사용 (purple bar, grey when ended) · 기한, state = 「M월 D일까지」 / 꺼 둠 / 다 씀 / 「M월 D일 만료」(year shown when not this year). Ended codes are grey rows.
- Row icons with tooltips: 코드 복사 (→ ✓ 복사됨 for 1.6s) · 코드 끄기 / 다시 켜기 · 코드 삭제 (confirm modal 그대로 두기 / 삭제; joined members stay).

## Phone Action

Users should be able to tap a phone button to call another user.

Mobile/PWA behavior:

```txt
tel:{phone_number}
```

## Visibility

Confirmed:

- Organization members can see other organization members.
- Members can see phone numbers for calling.
- **(2026-11-11 사용자 결정)** 동료가 볼 수 있는 프로필 칸은 **이름 · 전화뿐**이다. 생년월일 · 성별 · 국적 · 입사일 · 가타카나 · 영문 이름은
  본인 · 사용자 관리 화면(서버가 service role 로 읽음) · 플랫폼 개발자만. DB 칸 권한으로 막는다(05-rls-permissions.md → profiles).

Open privacy questions:

- Should age be visible to everyone or only editable in My Profile?
- Should phone number be required?
- Should deactivated users appear in the directory?

## Admin Management

Admin-capable roles should be able to:

- View all users
- Search users
- Filter by role/status
- Change role
- Deactivate user

Regular users should not be able to change another user's role or status.

Server rules (2026-11-11 사용자 관리 점검):

- **문 = 세션 조직.** `/admin/users` · `/mobile/users/*` 는 「세션 조직(보여 줄 명단의 조직)에서 사용자 관리 가능」일 때만 열린다
  (`actorCanManageUsersInOrg(…, session.organization.id)`). 전에는 다른 조직에서의 관리 권한으로 세션 조직 명단이 열렸다.
- **역할 경합:** ~~`setMemberRole(membershipId, role, expectedRole?)`~~ — **0-J J6c 2단계(2026-12-18)에서 삭제.** 단계 변경은 `changeMemberTier` → RPC `change_member_tier` / `apply_membership_change`(8인자, `p_expected_tier` · `p_expected_status` 가 지금 값과 다르면 `stale`).
- **대표 판정은 대상 조직의 역할로**(첫 멤버십 역할이 아님).
- **0-J J3:** 역할 변경 · 정지 · 삭제가 개인 부여 · 차단을 더 회수하지 않는다(판정에 안 쓰임 · J6 에서 표 정리). 역할 바꾸기는 단계를 돌려주고 다시 활성이 되어도 단계는 그대로(R-J10). 매니저는 스태프 단계 사람만 바꾸고 스태프 · 아르바이트 역할만 줄 수 있다(J-D3 임시 문).
- **변경 + 권한 회수는 한 거래:** 역할 변경 · 비활성/정지 · 삭제는 멤버십 변경과 개인 부여 · 차단 회수를 한 DB 거래로 한다(실패면 둘 다 안 됨,
  `save_failed` / `delete_failed`). 로그인 잠금은 정지 땐 거래 뒤, 활성화 땐 거래 앞(실패하면 되돌림). 완전 삭제는 거래 뒤에 로그인 계정을 지우고,
  그게 실패하면 빈 로그인을 잠근다. 자세한 순서: 05-rls-permissions.md 「멤버십 변경 · 삭제는 한 거래 함수로」.
- **마지막 대표:** 앱 확인 + DB 트리거(`memberships_enforce_last_owner`) 둘 다. 트리거 오류도 `last_owner` 로 돌려준다. 회원 탈퇴도 마지막 활성
  대표면 `{ error: "last_owner" }`.
- **상태 `invited` 는 수동 지정 불가**(`invalid_member`) — 로그인이 잠긴 채 스스로 풀 길이 없었다.
- **완전 삭제 이력 확인:** 근태 · 청소 · 연차 · 신분 서류 개수 조회가 하나라도 실패하면 `delete_failed`(0 으로 보지 않는다).
- **권한 회수(개별):** 그 사람의 활성 지정이 아니면 `invalid_override`, 기록 없음.
- **회원 탈퇴:** `deleteUser` 결과를 보고 실패면 `{ error: "delete_failed" }`(전엔 무시하고 로그인 화면으로). 플랫폼 개발자면 `platform_admins.is_active` 를 끈다 — 활성 개발자 판정(`is_platform_admin()` · 개발자 표시 · 보호 대상)에서 빠진다. 첫 개발자 등록 판정(`claim_first_platform_admin` · 온보딩 개수)은 활성 여부와 무관하게 행이 하나라도 있으면 막으므로 바뀌지 않는다(탈퇴로 「첫 개발자」 자리가 열리지 않는다).
- **계정 저장:** 바뀐 칸만 검사 · 저장 — 언어만 바꿀 때 예전 형식 전화 · 빈 성별 때문에 막히지 않는다.

로그인 잠김 표시 · 잠금 풀기 (2026-12-02, `202612020005` — 05-rls-permissions.md 「로그인 계정 잠금 · 보안 문자 · 공개 입구 IP 제한」):

- 같은 이메일로 24시간 안에 비밀번호를 10번 틀리면 로그인이 잠긴다(저절로 안 풀림). 잠긴 멤버는 PC 사용자 관리 목록 줄 · 모바일 직원 목록 줄에
  빨간 「로그인 잠김」 칩, 상세(PC 패널 설정 구획 · 모바일 상세 설정)에 「로그인」 줄 — 칩 + 「잠금 풀기」 단추 + 「본인이 맞는지 확인한 뒤에 풀어 주세요」 안내.
- 「잠금 풀기」 = `unlockMemberLogin(membershipId)`(`src/actions/users.ts`) — 다른 멤버 변경과 같은 문(같은 조직 · 사용자 관리 권한 · 보호 대상 제외).
  이미 풀렸으면 `not_locked`(「이미 잠금이 풀린 계정이에요」). 감사 기록 `member.login_unlock` → 「최근 변경」에 「로그인 잠금 풀기」. 읽기 전용 화면에서는 단추 없음.
- 본인은 잠김 화면의 「비밀번호 재설정 메일 받기」 또는 잠길 때 자동으로 온 재설정 메일로 새 비밀번호를 정하면 풀린다.

## 모바일 사용자 관리 (2026-10-20)

시안 「사용자 관리 · 모바일 시안」 https://claude.ai/artifact/UsmRsgn8tB5DGr4tDwaX7E (보드 25, 스킬 ui-ux-pro-max · apple-hig ·
emil-design-eng · frontend-design). 대시보드 `/admin/users`(멤버 · 패널 · 멤버 초대)의 모바일판이다. **새 권한도, 새 서버 판정도 없다.**

| 무엇 | 어디 |
| --- | --- |
| 입장 | 대시보드와 같은 문 — 개발자 · 어드민(역할, 2026-10-20)이거나 `user.manage` 개인 부여(`actorCanOpenUserManagement`, `src/app/mobile/users/gate.ts`). 아니면 `/mobile` 로. 메뉴 「사용자」(사이드 메뉴 · 레일 · 사이드바 · 하단 탭 후보)도 같은 키로만 보인다(`src/config/navigation.ts`) |
| 데이터 | `src/lib/user-management-data.ts`(`loadUserDirectory` · `loadMemberPanel` · `loadUsableInviteCount`) — 대시보드 페이지에서 빼서 둘이 같이 쓴다 |
| 멤버 액션 | `src/actions/users.ts` 그대로(역할 · 소속 · 상태 · 권한 · 플래그 · 개발자 지정 · 삭제). 바꾸면 `/admin/users` · `/mobile/users` 둘 다 다시 그린다 |
| 초대코드 액션 | 본체 `src/lib/invite-codes-server.ts`(만들기 · 끄기/켜기 · 삭제 · 줄 수 있는 역할 · 고를 수 있는 조직). 대시보드 폼 액션(`/admin/settings/actions.ts`)은 결과를 주소 쿼리로, 모바일 액션(`src/app/mobile/users/actions.ts`)은 결과를 그대로 돌려준다 |

화면(`src/components/mobile/users/*`, `mobile-users.css`):

- **목록** `/mobile/users` — 큰 제목 34 · 「멤버 · 초대 · 서류」 탭(주소가 다른 세 화면, 2026-11-19) · 검색(이름 · 이메일 · 전화 2자리 이상) ·
  「역할 · 상태 ⌄」 버튼 하나 → 거르기 시트(칩 · 「n명 보기」, 고른 값이 버튼 글자가 됨) · 활성 / 비활성 묶음(17). 줄 = 이름(나) / 역할.
  결과가 없으면 「조건에 맞는 멤버가 없어요」 + 조건 지우기.
  `staff_documents.view` 가 있으면 거르기 줄에 「확인 대기 N」 토글(N>0 일 때만)과 줄 끝 서류 칩(확인 대기 · 만료됨 · 만료 임박 · 재제출 대기)이 보인다 — 문서 41 §10.
- **상세** `/mobile/users/{membershipId}` — 이름 · 역할(2026-11-19: 빨간 휴지통 대신 맨 아래 「멤버에서 빼기」 글 단추 — 바꿀 수 있고 마지막 대표가 아닐 때만) → 연락처(전화는 하이픈 표시 · 누르면 걸기)
  → 역할 ›(역할 시트 — 체크, 고르면 바로 저장 + 알림 「되돌리기」 6초 줄) · 상태(비활성은 확인 시트, 먹색 버튼 — 다시 켤 수 있어서;
  바꾼 뒤 「되돌리기」) → 권한 스위치(둘째 줄 = 역할로 받음 · 개인 부여 · 기한 · 개인 차단, 7일 안 만료 · 차단은 빨강). 기한을 묻는 권한은 그 줄이
  옅은 보라로 펼쳐져 **무기한** · 1주 · 1개월 · 3개월 · 날짜(공용 날짜 시트, 내일부터). 삭제 확인은 빨간 버튼 + 「되돌릴 수 없어요」.
  나 · 어드민 · 개발자 계정은 자물쇠 안내 + 값만.
  **→ 0-J J5 ④(2026-12-13)**: 권한 스위치 · 기한 시트 없음 — 「권한 보기」 → `/mobile/users/{membershipId}/permissions` 단계별 권한 표(읽기 전용, 16 「J5 ④」).
- **초대코드** `/mobile/users/invites` — 새 초대코드(조직이 여럿일 때만 조직 줄 · **단계**(J5 ⑦ — 이름 위 · 고르기 아래 꽉 찬 폭) · 고용 형태 ›(어드민만, 기본 「나중에 정하기」) · 코드 ↻ · 기한 · 횟수, 「세부 설정 바꾸기」로 코드 · 이름 ·
  (2026-12-01 unslop) 목록은 코드 밑에 코드 이름 한 줄 · 쓰는 중 먼저 + 아래 「끝난 코드 n」 묶음 · 쓰는 중 메타의 기한은 「N일 남음」(끝난 코드는 꺼 둠 / 다 씀 / 만료 날짜) · 끝난 줄은 복사 단추를 숨기되 ⋯ 열 자리는 유지 · 코드 굵기 500.
  기한(날짜 시트) · 횟수를 덮어씀) → 코드 목록(고정폭 코드 · 「단계(· 고용 형태) · 사용 / 최대회 · 기한」 · 복사 → 「✓ 복사됨」 1.5초 · 「⋯」 = 끄기/다시 켜기 · 삭제 → 확인).
  만든 직후에는 목록이 위로 오고 새 코드가 옅은 보라. 삭제는 확인 뒤 줄이 **바로 접힌다**(줄 접힘 공용 `.row-collapse`, 실패하면 다시 펴짐 · 햅틱 light — 2026-10-26).
  초대코드 기본 역할의 「줄 수 있는 역할」은 서버가 **그 조직의 멤버십 역할**로 판정한다(`selectableInviteRolesInOrg` — 세션 역할은 다른 조직 것일 수 있다, 2026-10-26).
- **넓은 화면** — 폴드: 레일 + 셸 가운데 칸. 태블릿 가로: 목록 \| 상세 칸(`SplitList`, `SPLIT_DETAIL_PATTERNS.users`, 고른 줄 옅은 보라 · 테두리 없음).
  초대코드는 상세 주소가 없어 한 단. 시트는 태블릿에서 가운데 카드(공용 BottomSheet).
- **알림** — 한 줄 알약(판매 캘린더와 같은 모양): 역할 · 상태 = 「되돌리기」 + 6초 줄, 스위치 · 소속 = 글만 2초(스위치가 곧 되돌리기), 실패 = 빨간 기운 + 이유 5초
  (낙관적으로 넘어갔던 스위치 · 값은 제자리로).

시안과 다르게 둔 것: 불러오는 중 · 불러오지 못함(시안 ⑮ ⑯)은 앱 공용 로딩(`/mobile/loading.tsx` — 2026-10-21부터 탭바를 그대로 둔 로딩 자리 셸) · 공용 오류 화면을 쓴다. 상세 위 줄은 셸 머리 그대로(시안의 작은 「멤버」 제목 없음).

- **급여 설정 구역(2026-10-25, 알바 급여 P1)**: 멤버 상세 「역할 · 소속 · 상태」 아래(읽기 전용 상세에선 그 뒤). 보는 사람에게 `wages.manage` 가 있을 때만.
  시급(보기) · 지급 방식 · 원천세 구분(甲乙丙 세그먼트 + 뜻 한 줄) · 부양 인원(甲일 때만) · 일본 이름 · 입사일(보기) · 雇用保険(켜면 가입일 시트).
  고르면 바로 저장 + 되돌리기 알림, 「확인 필요 n」은 빨간 점 + 먹색 글. 월급제는 「세무사 담당」 한 줄. 폰 한 열 · 폴드 두 열 · 태블릿 오른쪽 칸 한 열.
  `docs/product/39` 「P1 구현」.

### 직원 목록 unslop 다듬기 (2026-11-19, 2차 3순위 — PC + 모바일)

시안 캔버스 7B3iDUgJ…(지금 vs 제안). 사용자 결정 5개 + 버그 3개. **서버 액션 · 권한 · 마지막 소유자 잠금 · 7454633f 동작은 그대로**, 색 · 글꼴 · 배치 · 폴드 레일 · 태블릿 2분할도 그대로.

- **탭** — PC · 모바일 모두 「멤버 · 초대 · 서류」(새 키 없음 — 기존 키 `tabMembers` · `tabInvites` 값을 짧게, 서류는 `mTabDocs` 공용. en 「Members · Invites · Docs」). 초대 화면 제목도 「사용자」(멤버 화면과 같은 머리). PC 초대 화면에서 탭이 밀리던 것은 탭 줄의 인라인 `margin: 0` 을 빼서 `.usi > .lviews` 2px 이 `.usw-bar` 2px 과 같게 고침. 모바일 머리 부제는 한 줄(넘치면 「…」) — en 부제가 두 줄이 돼 탭 줄을 밀던 것.
- **켠 탭 숫자는 회색** — 공용 `.adm .lviews .on .cnt` 를 `--adm-muted` 로(보라는 주 단추 · 선택에만). 이 규칙을 쓰는 곳: 사용자 관리 탭(멤버 · 초대 · 서류) · 근태 교통비 탭(`attendance-transport-client.tsx`). 숫자를 안 쓰는 다른 `.lviews`(채용 · 리넨 · 분실물 · 수리 · 발주 · 캘린더 · 컴플레인 · 연차 보기)는 바뀐 것 없음. 모바일 `.muw-tabs` 숫자도 회색.
- **상태 표시** — 서류 칩(확인 대기 · 만료 · 재제출 대기) · 「확인 대기 N」 거르기 · 재류카드 상태(`.idp__chip`)가 색 알약 → **6px 점 + 잉크 글자**(점: 주황 확인 대기 · 90일 이내 / 초록 확인됨 / 회색 반려 · 재제출 / 빨강 30일 이내 · 만료). 글씨만 있던 `.sdc-st` · `.muw-dst` 는 점 없이 기본 600, 누르는 링크 모양(`.is-link`)만 500.
- **굵기 600 상한**, 재류카드 값(`.idp__kv dd` · `/account/id-card` 요약)은 500. 보라 `#7a52e6` 직접 값은 `var(--primary)` 계열로.
- **누르는 크기** — PC 40px(검색 · 버튼 · 세그먼트 · 날짜 · 복사 · 다시 만들기 · 「확인 대기만」), 모바일 44px(재류카드 버튼 · 인쇄 · 번호 복사 · 확인 링크 · 활성/비활성 · 현금/계좌 · 갑/을/병 · 부양 수 ± · 「켜진 것만」 · 도움말은 보이는 크기 그대로 누르는 자리만 넓힘). PC 는 거르기 · 활성/비활성 · 전화 링크(`::after`) 도 40. 관리자 콘솔(`.adm`) 안 재류카드 버튼 · 인쇄 · 번호 복사 · 확인 링크는 40. 공용이라 손대지 않은 것: PC `.lviews` 탭(34) · 모바일 셸 알림/프로필(38) · 공용 스위치(51×31).
- **전화번호** 하이픈 표시(`formatPhoneDisplay`, 저장 값은 E.164 그대로). **국적** 두 글자 코드는 화면 언어 나라 이름(`nationalityTextDisplay`).
- **재류자격** — 카드 원문(일본어)을 저장하고, 화면 언어 사전(`idCard.residenceStatusNames`, ko · en 번역 / ja 원문)에 있으면 「번역 + 작게 원문」(`.rs-orig`), 없으면 원문만(`residenceStatusDisplay`). 목록 한 줄 요약은 번역만(PC 서류 표 칸은 `title` 로 「번역 원문」 전체). 번역과 원문 사이는 띄어쓰기 한 칸(`ResidenceStatusText` · `residenceStatusText`), `.rs-orig` 모양은 `src/components/identity/residence-status.css` 한 곳 — PC 서류 화면이 재류카드 CSS 를 안 불러 원문이 붙어 보이던 것. 사전에 기능실습(技能実習) · 고도전문직(高度専門職)을 더해 `RESIDENCE_STATUSES` 전부가 세 언어에 있음(시험).
- **J6a(2026-12-14)**: 영어 복수형 — 모바일 초대 줄(`mInvMeta`)만 단어 앞 표기(「Uses 1 / 5」, 「1 uses」 없앰). PC 초대 목록은 숫자만 보이고 `wInvTimes` 가 단수 · 복수를 이미 처리 · 초대 목록 책임자 이름이 PC 1280 에서 잘리지 않게 줄 바꿈(+ 마우스 올리면 전체 이름) · 모바일 사람 목록 부제는 단계 문구(ko · ja · en). 개인 부여 · 회수 서버 액션(`grantPermissionOverrideAction` · `revokePermissionOverrideAction`)과 안 쓰던 역할 문구 98개 삭제.
- **초대 칸** — 회색 채운 칸 + 라벨 위(테두리 없음, 누르면 흰 바탕 + 보라 2px 링).
- **초대 목록 표 칸 폭**(`.usi-th/.usi-tr`) — 코드 112 · 이름 나머지(최소 120, J6a 2026-12-14 — 긴 책임자 이름이 2줄 안에) · 단계 96 · 사용 72 · 기한 136(날짜 · 남은 날 두 줄, 안 잘림) · 단추 124(아이콘 3개) · 칸 사이 12. 1280 에서 목록 폭 764(좌우 여백 빼면 740) → 이름 108, 1440 에서 268(화면 확인). 복사 직후에는 같은 40×40 단추 안에서 아이콘만 체크로 바뀌고(1.6초, 글자 「복사됨」 은 숨김 상태 글 · `aria-label` 로만), 단추 칸 폭은 그대로 — 예전 글자 칩이 기한 칸을 덮던 것(ja 74px 넘침). 머리글은 한 줄(`nowrap`). 역할 칸을 136 으로 넓혔을 때 이름 칸이 16px 로 눌리던 것을 고침.
- **멤버에서 빼기** — 머리의 빨간 휴지통을 없애고 상세 맨 아래 빨간 글 단추 「멤버에서 빼기」(PC 40 · 모바일 44). 보이는 조건(바꿀 수 있음 · 마지막 대표 아님) · 확인 단계는 그대로.
- **버그** — ① 초대 만들기의 처음 조직이 늘 목록 첫 조직이라 다른 조직 코드를 만들 뻔함 → 지금 조직(`pickDefaultInviteOrganization`, PC · 모바일). ② 날짜 모양이 화면마다 달랐음 → 한 가지 「2026.11.19」(`dotDateKey` · `dotDateOfIso`, `timestamptz` 는 도쿄 날짜). 바뀐 곳: 초대 만료 요약 · 초대 목록(이제 **늘 연도 포함**) · 변경 기록 날짜 · 권한 만료일 · 재류카드 제출일 · 확인일. 제출 · 확인 시각(`submittedAt` · `confirmedAt`)은 `slice(0,10)`(UTC 날짜) 대신 `dotDateOfIso` 로 도쿄 날짜 — 오전 0~9시 제출이 전날로 찍히던 것(시험). 가입일 · 채용 · 컴플레인 · 리넨 · 조직 설정이 이미 이 모양이라 맞춤. 초대 폼 처음 값(조직 · 코드 · 만료일 · 최대 사용)은 `inviteFormDefaults()`(`src/lib/invite-code-gen.ts`) 하나를 PC · 모바일 초대 화면이 같이 씀. ③ `/account/id-card` 는 같은 표시 규칙으로 계속 동작(요약 · 확인 대기 · 재류자격 번역).
- 표시 규칙 한 곳: `src/lib/users-display.ts`, 시험 `src/lib/__tests__/users-display.test.ts` · `member-history.test.ts`.
