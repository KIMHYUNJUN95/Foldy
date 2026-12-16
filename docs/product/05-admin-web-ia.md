# Admin Dashboard IA

## 2026-12-16 캘린더 「건물 정보」 편집 창 — 방 번호 칸 → 「지식베이스에서 관리」 (E0g · 커밋 전)

- `/admin/calendar` 「건물 정보」 편집 창에서 **방별 출입 번호 입력 칸을 뺐다**. 그 자리에 힌트 한 줄(`wRoomCodesInKbHint`) + 「지식베이스에서 관리」 링크(`/admin/ai-replies`, 같은 대시보드 안 — 모바일로 넘어가지 않음). 문구 `wRoomCodesInKb` · `wRoomCodesInKbHint`(ko · ja · en). 주소 · 공용 출입 번호 · 메모 편집은 그대로.
- 저장(`savePropertyOperationInfo`)은 방 번호를 받지 않는다 — 입력 모양(`PropertyInfoInput`)에 `roomAccess` 가 없고, 옛 화면이 보내도 검사(`validatePropertyInfoInput`)가 쓰지 않는다(무시). DB 칸은 늘 `[]`(check). 방 번호는 지식베이스 「방 비밀번호 줄」(51a §10-10)에서만 넣기 · 바꾸기 · 지우기. 근거 51a §10-9a.

## 2026-12-15 「AI 답장」 탭 › 「지식베이스」 `/admin/ai-replies` (AI 손님 메시지 묶음 E0 · 커밋 전)

- **자리**: 사이드바 「손님 메시지」 줄의 섹션 탭 「메시지 · **AI 답장** · 피드백」(`adminNavSections.messages`, 권한 `guest_messages.view`). 탭 안 두 번째 줄 탭 「지식베이스」(지금은 하나). 탭 숫자 = 승인 대기 후보 수(0이면 없음), **사이드바 줄 숫자에는 더하지 않음**(`excludeFromBadge`).
- **화면**: 위 숫자 줄(N% 채움 · 주제 · 건물) → 보기 바꾸기 「답 표 · 승인 대기 N」 → 답 표(공용 `AdmDropdown` 건물 · 상태 거르기 + 찾기 + 범례, 주제 × 건물 표 · 주제 열 고정 · 세로 구분선 없음 · 0.5px #E4E3E9 줄) / 승인 대기(묶음별 · 옅은 배경 선택 · 아래 고정 묶음 버튼 줄). 칸 · 후보를 누르면 공용 오른쪽 패널(`.panel`, 덮개 없음). 기간 = `AdminDateRangePicker` · 끝내기 날 = `AdminDatePicker`. 확인 창 = 공용 `.modal`. 토스트 = `useAdminToast`(되돌리기 5초). 「체크인 방법」 · 「와이파이」 건물 칸 패널의 방 비밀번호 줄 — 어드민만 넣기 · 바꾸기(패널 안 입력칸, 저장 뒤 값 안 보임) · 지우기(확인 창) · 「방 확인 필요」 방 고르기, 매니저 · 지원 보기는 상태만(2026-12-16). 자세한 규칙 51a §10-10.
- 첫날 빈 상태 「N개 주제로 시작」 · 「안내문 가져오기」(어드민만 — E1 부터 「가져오기」 보기로 넘어감) · 로딩 뼈대 · 오류 「다시 시도」 · 지원 보기 읽기만. 1280 · 1440 × ko · ja · en 가로 넘침 없음 확인.
- **E1 「가져오기」 보기(2026-12-15 · 커밋 전)**: 보기 바꾸기 세 번째 「가져오기」 — 마지막 실행 · 「지금 가져오기」(어드민만, 쿨다운 · 도는 중 표시 — 시작만 하고 바로 돌아와 끝날 때까지 다시 읽고 결과 토스트) · 안내 줄 · 실행 기록 표(줄 → 공용 오른쪽 패널, 결과별 항목 묶음 · 「승인 대기 보기」). 승인 대기의 가져온 후보는 칸 이름 · 언어별 글 · 「비슷한 답 n번」, 「자료와 다름」(호박색 글, 합쳐 승인 불가)은 지금 자료와 나란히 + 「이 글로 바꾸기 / 자료가 맞음」. 시각은 회사 시간대(없으면 「—」). 보기를 바꾸면 실행 패널 닫힘. 모바일 화면 없음. 자세한 규칙 51a §10-12.
- **E2 「참고 자료」 보기(2026-12-16 · 커밋 전)**: 보기 바꾸기 네 번째. 회사 사용량 막대(파일 · 쪽 · MB, 링크는 개수) · 자료 표(쓰는 곳 · 언어 · 상태 점 + 말 · 마지막 읽음 · 다시 읽기) · 줄 → 공용 오른쪽 패널(상태 · 지금 다시 읽기 · 「직접만」 · 가린 값 •••• · 「가리기가 잘못됐어요」 신고와 처리 · 읽은 기록 · 지우기 확인 창 · 실패한 링크 「주소 고치기」) · 「자료 넣기」 패널(링크 · 파일 · 글 붙여 넣기, 쓰는 곳 회사/건물/방). 매니저는 보기 + 가리기 신고(넣기 · 지우기 · 다시 읽기 · 고치기 없음), 빈 회사는 유라 빈 상태. 메시지 근거 칩(자료) → `?view=reference&source=<id>`. 1280 · 1440 × ko · ja · en 확인. 자세한 규칙 51a §10-16.

## 2026-12-14 「넘긴 일」 `/admin/handoffs` (AI 손님 메시지 1단계 묶음 C · 커밋 전)

- **메뉴**: 사이드바 **맨 위 독립 줄**(묶음 `top` — 묶음 이름 없음) 「넘긴 일」(`id: "handoffs"`), 숫자 = 안 맡은 일(레이아웃 `countUnclaimedHandoffs`). `guest_messages.view` + `reply` 가 없으면 메뉴가 숨고 주소로 들어와도 `AdminNoAccess`.
- **세 칸**(세로 구분선 · 카드 테두리 없음): 왼쪽 목록 = 필터(출처 · 건물 `AdmDropdown`) + 묶음 「안 맡음 · 내가 맡음 · 다른 사람」 + 접힌 「끝남 N · 최근 7일」, 고른 줄은 옅은 바탕만. 가운데 = 손님 메시지 대화 머리 그대로 + 회색 띠(까닭 · 타이머 — 늦으면 빨강 · 메모 · 버튼) + 대화 + 아래:
  - 안 맡음: 띠에 「닫기」(까닭 고르기 팝오버) · 「업무 만들기」 · 「맡기」.
  - 내가 맡음: 「닫기」 · 「업무 만들기」 + 「다음부터 AI 가 답하게」 스위치 + 답장 칸(「보내고 닫기」 — 사진 · AI 초안 id 도 같은 `sendAndCloseHandoff` 한 길, 되돌리기 토스트를 「보냈어요」가 덮지 않음. 그 사이 남이 가져갔거나 닫았으면 되돌리기 없이 「보냈어요 · 다른 사람이 맡아서 닫지 않았어요」/「… 이미 닫았어요」 + 큐 다시 읽기. 보내기 꺼짐이면 토스트 앞이 「저장했어요 · 보내기가 켜지면 나가요」. 자리 표시 같은 검증 막힘은 띠 「보내기 실패」를 띄우지 않음, 다시 보내면 지난 띠는 내림. 같은 대화의 다른 열린 일까지 닫히면(`closedHandoffIds`) 「보내고 넘긴 일 N건을 닫았어요 · 되돌리기」 — 되돌리기는 전부에, 실패하면 접히던 줄을 제자리로).
  - 새 말 점: 안 맡은 일 · 내가 맡은 일을 열면 `markHandoffSeen(id, seenAt)` — 서버가 `cleared` 일 때만 끄고(그때만 「바뀜」 신호, 호출은 조용한 읽기로), 실패하면 5초 뒤 한 번 더(화면을 떠나면 취소).
  - 다른 사람: 「업무 만들기」 · 「내가 가져오기」(확인 팝오버).
  오른쪽 = 손님 메시지의 예약 패널 그대로(`ReservationPanel` 재사용) — 업무 만들기 중엔 `TaskCreateForm`.
- 주소 `?handoff=<id>` 로 같은 일을 연다(알림 · 새로고침). 닫으면 줄이 접히고 「닫았어요 · 되돌리기」(`AdminToast` 액션).
- **메시지함 답장이 넘긴 일을 닫으면** `/admin/messages` 에 「넘긴 일도 닫았어요 · 되돌리기」 토스트 하나(여러 건이면 「넘긴 일 N건도 함께 닫았어요」, 되돌리기는 전부 · 실패하면 오류 문구, 보내기 꺼짐이면 「저장했어요 · …」를 같은 토스트에). 남이 맡은 일은 닫히지 않아 토스트도 없다. 대화 머리 손님 이름 옆에 작은 보라 「넘긴 일」 표시(`HandoffInboxMark`) — 열린(open · claimed) 넘긴 일이 있고 답할 권한(`guest_messages.reply`)이 있을 때만, 누르면 `/admin/handoffs?handoff=<id>`. 서버는 `getGuestConversation` 이 `thread.openHandoff` 를 RLS 세션 클라이언트로 채운다. 답장으로 닫히거나 되돌리면 대화를 다시 읽어 표시가 사라지고 돌아온다.
- 지원 보기(운영자) 세션은 읽기만 — 띠 버튼 · 답장 칸 · 업무 만들기 대신 「지원 보기에서는 읽기만 할 수 있어요」, 1분 다시 읽기 멈춤(서버도 쓰기 forbidden). 거절(forbidden)은 「지금은 할 수 없어요. 답장 · 닫기는 맡은 사람만, 되돌리기는 닫은 사람만…」(ko · ja · en). 다시 읽기 실패는 목록 위 공용 오류 줄. 「N번」은 en 「1 time / N times」. 기한 지남은 띠 · 목록 모두 빨강 「기한 지남 · N분」(60분 넘으면 「1시간 45분」).
- 빈 상태 = 유라(AI 꺼짐이면 관리 권한자에게 「AI 설정」 → `/admin/messages?tab=settings`). 모바일 화면 링크 없음. 문서 51a §9.

## 2026-12-07 메뉴 합치기 4/4 — 「공지 · 게시판」 · 「손님 메시지」 = 메시지 | 피드백 · 「문의 · 버그 신고」 (0-H, 커밋 `87c5b97a`)

- **공지 · 게시판**: 사이드바 「공지」 줄(`id: "announcements"`) 이름을 **「공지 · 게시판」**(`お知らせ・掲示板` · `Notices & board`, 모바일과 같은 말)으로, 「게시판 신고」 줄(`board-reports`)은 뺐다. `/admin/announcements` · `/admin/board-reports` 맨 위에 **「공지 | 게시판 신고」** 탭 줄(`AdminSectionTabs`, `adminNavSections.announcements`). 게시판 신고 탭은 `board.moderate` 가 있을 때만 — 없으면 공지 하나만 남아 **탭 줄 없음**(메뉴 이름은 그대로). 두 화면 모두 `activeItem="announcements"` · 위 줄 제목 「공지 · 게시판」. `/admin/board-reports` 의 서버 문(`canModerateBoard` → `/admin`)은 그대로.
- **손님 메시지 | 피드백**: 「게스트 피드백」 줄(`complaints`)을 뺐다. 「손님 메시지」 줄(`messages`)은 줄 자체의 권한 키를 없애고 탭(`adminNavSections.messages`)으로 판정 — 메시지 탭만 `guest_messages.view`, 피드백 탭은 전원. **메시지를 못 보는 사람에겐 줄이 「게스트 피드백」 이름 · 아이콘으로 `/admin/complaints` 로 가고 탭 줄이 없다**(`presentAdminNavItem` — 모바일 2/4 `presentMobileNavItem` 과 같은 규칙, id 는 `messages` 그대로라 활성 표시 · 숫자 키가 맞는다). 화면 제목도 같은 판정(`adminSectionTitle`): 탭이 있으면 「손님 메시지」, 없으면 「게스트 피드백」. 메시지 권한 없이 `/admin/messages` 주소로 들어오면 「권한 없음」 대신 `/admin/complaints` 로 보낸다(피드백은 관리자 전원).
- 메시지 화면은 3단 전체 높이(`.gm-page`, flex 기둥)라 탭 줄을 그 기둥 안 맨 위 한 줄(`.gm-sectabs`, `flex: none`)로 두고, 그 아래 기존 「대화 · 자동 안내 · 정해 둔 문구 · 설정」 탭 줄 — 3단은 남은 높이를 채운다(시안 그대로). 피드백 화면 안 외부 리뷰 · 수동 컴플레인 · 건물 · 객실별 보기는 그대로.
- **사이드바 판정 공용화**: `admin-shell.tsx` 는 `canSeeAdminNavItem`(권한 키 · 기능 스위치 · 합친 메뉴는 탭 하나라도 보이면) → `presentAdminNavItem` 으로 그린다. 로딩 자리도 같은 모양(`/admin/complaints` · `/admin/board-reports` → `adminSectionMenuIdForPath`).
- **숫자**: 레이아웃이 `mergeAdminSectionBadges` 로 합친 줄 숫자 = 이 사람에게 보이는 탭 숫자 합(지금 실제 숫자는 손님 메시지 「답장 기다림」뿐). 탭 줄은 탭 id 숫자를 탭 옆에 그린다(`AdminSectionTabs` 가 메뉴 숫자 컨텍스트를 읽음 → 「메시지 3」). 시안의 「피드백 4」 · 「게시판 신고 2」는 지금 메뉴 숫자가 없어 그리지 않는다(새로 세면 화면마다 조회가 늘어남).
- **문의 · 버그 신고**: 화면에 보이는 이름만 「버그 신고」 → 「문의 · 버그 신고」(`お問い合わせ・バグ報告` · `Support & bug reports`) — 모바일 서랍 아래 줄 · 태블릿 사이드바 아이콘(`aria-label` · `title`) · 계정 「도움」 · 화면 제목. id `bugs` · 주소 `/mobile/bugs` · DB 값 · 알림 문구는 그대로.
- 테스트 `src/lib/__tests__/menu-merge-admin-sections.test.ts`(권한별 탭 · 권한 없음 · 빈 새 회사 · 주소 → 메뉴 · 숫자 합 · 이름).

## 2026-12-07 메뉴 합치기 3/4 — 「비품 · 리넨」 = 주문 | 리넨 반품 (0-H, 커밋 `e40abcdd`)

- 사이드바 「주문/비품」 줄(`id: "orders"`)의 이름을 **「비품 · 리넨」**(`備品・リネン` · `Supplies & linen`)으로, 「린넨 반품」 줄(`linen-return`)은 뺐다.
- `/admin/orders` · `/admin/linen-return` 두 화면 맨 위(보기 줄 위)에 **「주문 | 리넨 반품」 탭 줄** — 공용 `src/components/admin/shared/admin-section-tabs.tsx`(작은 알약 링크, 고른 탭만 옅은 보라 바탕). 공용 탭이 없어 새로 만들었다(`UsersSectionTabs` 는 사용자 화면 전용 · `.lviews` 보기 고르기와 같은 모양이라 바로 아래 보기 줄과 겹쳐 보임). 탭 목록은 `navigation.ts` 의 `adminNavSections` · `resolveAdminSectionTabs()`(권한 · 기능 스위치 거름, 2개 미만이면 줄 없음). 지금 두 화면 모두 관리자 세션만 보면 열려 탭은 둘 다 보인다.
- 두 주소 그대로 · 두 화면 모두 `activeItem="orders"`, 위 줄 제목 「비품 · 리넨」. 로딩 자리(`admin-route-loading.tsx`)는 `adminSectionMenuIdForPath()` 로 같은 줄을 켠다.
- 주문 내보내기(Excel · PDF) 제목은 메뉴 이름 대신 탭 이름 「주문」(`admin.ordersTab`).
- 탭에 숫자는 없다(시안의 「주문 3」은 그리지 않음 — 화면 안 요약 카드가 같은 숫자를 보여 줌).

## 2026-12-07 회사별 기능 스위치(D11 · `organization_features`)

- 관리자 사이드바도 `canSeeFeatureNavItem` 으로 거른다 — 채용(`recruit`) · 반복 업무/할 일 콘솔(`tasks`). 주소 직접 열기(`/admin/recruit` · `/admin/tasks`)는 `/admin` 으로 보낸다.
- 대시보드 홈: 할 일이 꺼진 회사는 「할 일」 카드를 그리지 않고(`AdminDashboardData.todos = null`) 할 일 실시간 구독도 하지 않는다. 알림 종 · 목록에서 꺼진 기능(할 일 · 프로젝트 · 제안함)의 옛 알림은 빠진다.
- 손님 메시지 「업무 만들기」는 할 일이 꺼지면 「할 일」 종류만 빠진다.
- 새 회사는 기본 꺼짐, 마이그레이션 `202612070006` 적용 때 있던 회사는 켬. 끄면 데이터는 그대로. 설계 `docs/engineering/17-multi-tenant-foundation.md` §2-7.

## Purpose

이 문서는 Foldy 관리자 대시보드의 단일 기준 문서다.

- 모바일 앱은 현장 실행용 표면이다.
- 관리자 대시보드는 데스크톱/노트북 중심 운영 콘솔이다.
- 두 표면은 연결되지만 같은 화면의 반응형 변형이 아니다.

이 문서는 관리자 대시보드의 원칙, 정보구조, 공통 UX 패턴, 모듈 우선순위를 정의한다.
모바일 고유 UX는 `docs/product/16-mobile-navigation.md` 와 각 기능 문서가 계속 맡는다.

## Status

2026-06-29 기준 관리자 대시보드 리빌드 방향이 확정되었다.

- 기존 `/admin` 구현은 참고 자산일 뿐이며, 이번 대시보드 작업 중 재구성될 수 있다.
- 현재 코드의 역할/화면 범위는 이 문서와 완전히 일치하지 않을 수 있다.
- 앞으로 대시보드 관련 구현은 이 문서를 기준으로 정렬한다.

### Implemented (2026-06-29)

- **Dashboard Home** 가 데스크톱 운영 콘솔로 구현됨.
  - Shell: 그룹형 IA 사이드바(Home / Operations / Work·Comms / Management) +
    조직 컨텍스트 + 콘솔 헤더(크럼 · 전역 검색 · 알림 · 계정). (「모바일 보기」 진입은 2026-12-11 N2.5 에 뺌)
    `src/components/shell/admin-shell.tsx`.
  - Home: ops summary bar + 최상단 우선 블록 카드(진행 중 청소 · 요청 ·
    중요 공지 · 오늘 할 일 · 예약 체크인/아웃). 모든 블록은
    `getAdminDashboard`(`src/lib/admin-dashboard.ts`)로 실데이터 연동되고 각 모듈로
    진입한다. `src/components/admin/dashboard-home.tsx`.
    **이상 근태/정정 블록은 홈에 없다**(2026-10-29) — 화면에 그리지 않는 근태 검토 조회(근무 8개)가
    남아 있어서 지웠다. 근태 확인은 근태 탭의 검토 목록 배지 · 근태 개요에서 한다.
  - **진행 중 청소 카드**는 행 클릭 시 **우측 상세 슬라이드 패널**(작업 정보 · 활동 기록 · 완료/메시지
    액션)을 연다. 체크리스트는 Foldy 청소 데이터 모델에 없어 제외하고 실제 보유 필드(담당/시작/경과/유형/
    상태)만 표시한다. 다른 모듈의 우측 패널·자동 갱신·알림/조직 전환 팝오버는 후속 슬라이스다.
  - 사이드바는 디자인 핸드오프 기준 **다크 웜-에스프레소 레일**(골드 액티브 액센트) + 아이보리 콘텐츠이고,
    섹션은 **운영 / 인력 / 정보** 3그룹이다. 브랜드 마크는 실제 앱 아이콘(`/icon-192.png`)을 쓴다.
  - **사이드바는 아이콘 레일이고, 마우스를 올릴 때만 펼쳐진다**(2026-09-24).
    평소 `64px`, 올리면 `248px`. **조작 수단은 커서뿐이다** — 접기/펴기 버튼을 두지 않으므로
    저장할 상태도, 그리기 전에 복원할 것도 없다. 규칙이 전부 CSS 안에서 끝나고 React 는
    관여하지 않는다.
    판매 캘린더는 객실 90개 × 30일이 가로로 깔려 **248px 가 날짜 약 5일치**이고, 눌러앉아
    가격을 조정하는 동안 메뉴를 쓸 일이 거의 없다. 반대로 청소·채용처럼 들락날락하는 화면에서는
    사이드바가 제값을 하므로 **없애지 않고 접는다.**
    - **펼침은 본문을 밀지 않는다.** 레일이 격자에서 64px 자리를 계속 차지하고 펼쳐진 폭만
      본문 위로 떠오른다. 밀어내면 마우스가 왼쪽을 스칠 때마다 격자 2,700칸이 다시 배치되고
      날짜 칸이 흔들린다 — 가격을 읽는 화면에서 그건 못 쓴다.
    - 중심을 맞출 때 **테두리가 자리를 먹는 것**을 빼먹으면 안 된다. 이 콘솔은
      `box-sizing: border-box` 라 조직 버튼의 `width: 100%` 안에 테두리 1px × 2 가 들어간다.
      여백을 17 로 두면 내용이 28px 이 되는데 로고는 30px 에 `flex: 0 0 auto` 라 줄지 않아
      **2px 넘치고 `overflow: hidden` 이 오른쪽을 잘라낸다**(둥근 모서리가 한쪽만 깎여 보인다).
      여백 16 → 상자 32 − 테두리 2 = 내용 30 = 로고 30 으로 딱 맞는다.
    - **접었을 때 조직 전환 버튼의 테두리·바탕은 지운다.** 로고가 30×30 인데 상하 패딩과
      테두리가 남으면 30×48 짜리 세로 알약이 되어 정사각 로고를 감싼 모양이 어색해진다.
      접힌 상태에서 그 테두리는 묶어 줄 글자가 없어 역할도 없다. 패딩은 남긴다 — 없애면
      줄 높이가 줄어 아래 메뉴가 통째로 올라간다.
    - **레일에서 아이콘 중심을 전부 32px 에 맞춘다.** 앱 마크 38px · 조직 로고 30px ·
      메뉴 아이콘 18px 로 크기가 다르므로 왼쪽만 맞추면 중심이 37·37·31 로 갈린다.
    - **글자는 줄바꿈시키지 않는다**(`nowrap` + `min-width: 0`). 64px 안에서 「게스트 피드백」이
      네 줄이 되면 행 높이가 폭발한다 — 투명하게만 만들고 자리를 두면 이게 그대로 일어난다.
    - **폭·여백·투명도가 같은 곡선과 같은 지연으로 움직인다**(`170ms`, 지연 `120ms`).
      폭만 애니메이션하고 여백이 즉시 튀면 아이콘이 먼저 점프하고 상자가 뒤따라온다.
      지연이 없으면 마우스가 지나가기만 해도 펼쳐지고, 나갈 때도 같은 지연이 걸려 메뉴로
      비스듬히 가는 동안 접히지 않는다. `prefers-reduced-motion` 에서는 전부 0초.
    - 글자는 `display:none` 이 아니라 **투명도**로 다룬다. `display` 는 지연시킬 수 없고,
      그룹 제목은 높이를 가지므로 없애면 세로가 통째로 출렁인다. 투명도면 높이가 유지돼
      아이콘이 제자리에 있고 그 빈 줄이 묶음 사이 간격 노릇도 한다.
    - 레일 규칙은 사이드바 기본 규칙 **뒤에** 둔다. 특이도가 같아 순서가 승부를 가른다 —
      앞에 두면 기본값이 이겨 레일이 적용되지 않는다.
  - **사이드바 스크롤바는 평소에 보이지 않는다**(2026-09-24). 에스프레소 바탕 위에 브라우저 기본
    스크롤바(밝은 회색 + 화살표)가 얹히면 앱 chrome 이 아니라 덧댄 창틀처럼 보인다. 메뉴가 뷰포트보다
    조금 길 뿐인데 세로 막대가 상시 노출되는 대가가 크다. 다만 아예 없애면 「더 있다」는 신호도 같이
    사라지므로 **사이드바에 마우스를 올리면** 얇고 옅은 막대가 떠오른다.
    같은 콘솔에서 `.subnav` 는 숨기기만, `.atp__col` 은 얇게 — 이 둘의 중간 규칙이다.
  - **메뉴 숫자(2026-10-23)**: 사이드바 항목 오른쪽에 `.navi__badge.amber`(펼쳤을 때) + 접힌 레일에선 아이콘 모서리 `.navi__dot`. 레이아웃(`src/app/admin/layout.tsx`)이 `AdminNavBadgesProvider` 로 내려 준다. 지금은 「사용자」 = 신분 서류 확인 대기 사람 수(`staff_documents.view` 가 있는 사람만). 숫자 알약은 라벨처럼 접힌 레일에선 `opacity: 0` 으로 숨기고 펼칠 때(hover · focus-within) 같이 나타난다 — 숨기지 않으면 레일 오른쪽 끝에 주황 조각이 비쳐 보였다(2026-10-26).
- **Admin Login** 구현됨 (2026-06-30). 데스크톱 콘솔 진입 화면을 split 레이아웃(좌측 다크 클레이
  브랜드 패널 + 우측 인증 폼)으로 통일했고, 전 상태(진입 · 이메일 로그인 · 가입 · 비밀번호 재설정 ·
  발송 완료 · 새 비밀번호 · 차단/정지/제거/비활성)에 적용했다. 실제 인증 흐름(`next`·온보딩·차단
  게이팅·언어 선택)은 그대로 보존했다. 파일: `src/app/auth/login/auth-frame.tsx`,
  `auth-console.css`(.authx), 재스타일된 `email-*-form.tsx`/`google-button.tsx`/`page.tsx`.
  i18n는 `auth.console`(ko/ja/en) 추가. 모바일/태블릿은 좁은 폭에서 브랜드 패널을 숨기고 폼만 노출한다.
  - **언어 선택은 폭에 따라 갈린다**(2026-09-29). 데스크톱 폭(>1080px, 브랜드 패널이 보이는 폭)에서는
    우측 상단 언어 pill 아래로 대시보드 `.dd` 와 같은 모양의 드롭다운(`.langdd__menu`, 바깥 클릭·Esc 닫힘)을
    펼친다. 그 이하 폭(모바일 진입)은 기존 모바일 `BottomSheet` 계약을 유지한다.
    파일: `src/app/auth/login/language-sheet.tsx`.

## Surface Boundary

관리자 대시보드는 독립 표면이다.

- 데스크톱/노트북은 `/admin`
- 모바일/태블릿은 `/mobile`
- 모바일/태블릿은 `/admin*` 를 직접 렌더링하지 않는다
- 대시보드 안에서 모바일 앱을 보는 기능은 허용되지만, 그것이 표면 통합을 의미하지는 않는다

즉 원칙은 아래와 같다.

- 앱은 앱이다
- 웹은 웹이다
- 데이터와 계정은 공유할 수 있다
- 하지만 UI, IA, 조작 흐름은 분리한다

## Installable Admin PWA (2026-07-03)

관리자 콘솔은 모바일 앱과 **분리된 독립 설치형 PWA**다. 오피스/관리 인력이 데스크톱에서
바탕화면·시작메뉴·독 아이콘으로 실행해 주소창·탭 없는 standalone 창으로 쓰도록 한다.

- 관리자 전용 매니페스트: `public/manifest-admin.webmanifest`
  - `id "/admin"`, `scope "/admin"`, `start_url "/admin"`, `display "standalone"`.
  - orientation 미지정(=any) — 모바일과 달리 세로 고정하지 않는다.
  - 아이콘은 **1차로 기존 모바일 세트(`/icons/*`)를 재사용**한다(전용 아이콘은 후속 과제).
- `src/app/admin/layout.tsx`가 `metadata.manifest`를 위 매니페스트로 오버라이드한다.
  Next.js 메타데이터는 세그먼트 단위로 병합되므로 `/admin/*`에서만 관리자 매니페스트가,
  그 외(`/mobile` 등)에서는 루트의 모바일 매니페스트가 노출된다.
- 결과: `/admin` 페이지에서 설치하면 "Foldy Admin"(id `/admin`) 앱이, `/mobile`에서 설치하면
  "Foldy"(id `/`) 앱이 각각 별개로 등록된다.
- 서비스워커(`public/sw.js`, scope `/`)와 오프라인 폴백(`/offline`)은 두 표면이 공유한다.

제약:

- macOS 는 Chrome/Edge 설치 또는 Safari 17+ 「파일 → Dock에 추가」로 설치한다(맥 설치 파일은 나중 — 아래).
- `scope "/admin"`이므로 스코프 밖(`/auth`, `/onboarding`) 이동은 standalone 창이 아닌 브라우저
  탭으로 열릴 수 있다. 관리자 셸의 일상 흐름은 `/admin` 내부에서 완결되어 현재 문제 없다.

### Windows 설치 파일 — Microsoft Store (2026-10-15)

진짜 설치 파일은 **Windows 먼저, Microsoft Store 로** 낸다(사용자 결정 2026-10-15, 무료 · 경고 없음).

- 같은 매니페스트를 PWABuilder 가 Store 용 MSIX 패키지로 감싼다 — 앱은 배포된 `/admin` 을 띄우므로
  **웹 배포가 곧 앱 갱신**이다. 서명은 Store 가 해 「알 수 없는 게시자」 경고가 없다.
- Store 용으로 매니페스트에 `lang` · `dir` · `categories`(business · productivity) ·
  `launch_handler`(`navigate-existing` — 아이콘을 다시 눌러도 새 창 대신 열린 창으로) ·
  `prefer_related_applications: false` 를 더했다.
- 로그아웃 상태의 `/admin` 은 `/auth/login?next=/admin` 으로 넘어간다 — 그 로그인 화면도 관리자 매니페스트를 알린다
  (`src/app/auth/login/page.tsx` `generateMetadata`, `next` 가 `/admin` 일 때만). 그래야 PWABuilder 가 모바일 「Foldy」를 집지 않는다.
- 패키지에는 **주소가 박힌다** — 자체 도메인(출시 계획 C1) 뒤에 새 주소로 패키지를 한 번 더 올린다.
- 단계 · 담당: `docs/planning/17-app-release-plan.md` 「PC 설치 파일」(W 항목).

맥 설치 파일은 나중에 한다. 그전까지 맥은 브라우저 주소 또는 위 방법으로 설치해 쓴다.
**2026-12-09 바뀜:** 대시보드는 웹 그대로. 다운로드 사이트(스토어 링크 + 「브라우저에 설치」)는 모바일(RN) 완료 뒤, 설치 파일(.dmg · .exe)이 실제로 필요해지면 **Electron**(Mac · Windows 같은 Chrome 엔진) — Tauri 는 쓰지 않는다. 상세 `docs/planning/23-mobile-native-rn-decision.md` §12.

## Core Principles

### 1. Full Admin Surface

관리자 대시보드는 단순 조회판이 아니다.

- 실행
- 등록
- 수정
- 삭제
- 상태 변경
- 검토
- 승인/반려
- 운영 관리

를 모두 수행할 수 있어야 한다.

원칙적으로 모바일에서 가능한 기능은 관리자 대시보드에서도 가능해야 한다.

### 2. Physical Exceptions Only

완전한 기능 대응 원칙의 예외는 물리 장치 제약뿐이다.

현재 확정된 예외:

- 출근/퇴근 QR 스캔 실행은 모바일 전용

하지만 아래는 대시보드에서 가능해야 한다.

- 출근 사이트 관리
- QR 생성/재발급/보관/이력 관리
- 근태 수동 생성/수정/무효화
- 정정 요청 검토
- 급여/교통비 검토 및 export

### 3. Execution And Management Together

대시보드는 모바일보다 더 강한 관리 표면이다.

- 모바일은 빠른 현장 실행에 최적화
- 대시보드는 여러 건 비교, 검토, 수정, 기록 추적, export, 조직 관리에 최적화

예외적으로 청소는 현장 실행보다 관리자 개입 중심으로 해석한다.

- 일반 청소 시작: 기본적으로 모바일 중심
- 일반 청소 완료: 기본적으로 모바일 중심
- 관리자 강제 완료: 대시보드 포함
- 기록 수정/보정/추적/export: 대시보드 포함

### 4. Same Brand, Different Layout

대시보드는 모바일과 같은 브랜드 톤을 유지한다.

- 색상
- 기본 무드
- 표면 질감
- 브랜드 감성

은 모바일과 맞춘다.

대신 레이아웃은 데스크톱 운영 콘솔에 맞게 재구성한다.

- 테이블
- 카드
- 우측 상세 패널
- 고밀도 필터
- 다중 정보 비교

가 기본 구조다.

### 5. Access Gate And Feature Gate Are Separate

관리자 대시보드 접근 방향은 아래와 같다.

- **(2026-07-13 기준, `canAccessAdminWeb`/`adminWebRoles`, `src/config/roles.ts`)**
  `part_time_staff`를 제외한 **전원**이 어드민 웹에 접근 가능하다: `developer_super_admin`, `owner`,
  `senior_managing_director`(전무), `office_admin`, `cs_staff`, `field_manager`, `staff`.
- **접근 가능(access)과 기본 착지 모드(default surface)는 별개다.** `field_manager`·`staff`는 어드민 웹을
  열 수 있지만 **기본 착지는 모바일**이다(`defaultsToAdminSurface`, `src/config/roles.ts`). 모드 간 전환은
  `canSwitchToFieldMode`(part_time 제외 전원 가능). 즉 현장 인력은 모바일이 홈이되, 필요 시 어드민 웹에 진입할 수 있다.

단, 세부 기능 권한은 지금 일괄 확정하지 않는다.

- 대시보드 접근 가능 여부
- 각 기능의 보기/수정/삭제/승인 권한

은 분리해서 관리한다.
모듈 구현 시점마다 해당 기능 문서와 서버 권한 규칙에서 확정한다.

## Primary Navigation

대시보드 좌측 내비게이션은 디자인 핸드오프 기준 **3개 묶음(운영 / 인력 / 정보)** 으로 정리한다.
(구현은 현재 존재하는 `/admin/*` 라우트만 노출하며, 모듈이 추가되면 해당 그룹에 편입한다.
`src/config/navigation.ts` 의 `adminNavGroupOf` / `adminNavGroupOrder` 가 단일 소스다.)

### 운영 (Operations)

- Dashboard Home (홈)
- Cleaning (청소)
- Cleaning Assignment (청소 배정, `/admin/cleaning-assign` — 2026-10-21, `cleaning.assign` 만 보임. 하루 · 월 보기, `/settings` 배정 설정, `/compare` 월 비교표(급여 열람 권한도 필요, Excel · PDF). `docs/product/37-cleaning-shift-assignment.md`)
- Maintenance (정비·시설)
- Lost & Found (분실물)
- Orders (주문·비품)
- **Self check-in (셀프 체크인)** — `/admin/checkin`(+ `/devices` · `/settings`), 사이드바 항목은 `checkin.view` 가 있는 사람만(2026-11-04, 시안 S1 · S1c · S1d · S7 · S7b · S8).
  탭 3개 — **오늘**(`checkin.view`): 공용 단일 날짜 피커(`AdminDatePicker`) + 건물 `AdmDropdown` + 요약(도착 · 체크인 됨 · 진행 중 · 도착 전 · 확인 필요) +
  할 일 순 묶음(확인 필요 → 진행 중 → 도착 전 → 끝남) 목록, 줄 → 오른쪽 패널(인원 경고 · 체크인 코드 칸 · 사람별 명부 탭 · 여권 사진/영상(`checkin.documents`, 누를 때 서명 URL) ·
  MRZ · 빠진 칸 · 동의 · 「확인함」). **기기**(`checkin.manage`): 목록 + 「기기 추가」(8자리 등록 코드, 한 번만 보임) + 이름 바꾸기 + 폐기(확인 창).
  **건물 설정**(`checkin.manage`): 건물 고르고 언어 · 환영 문구 · 약관 · 동영상 초 · 연락처 · 직원 PIN(「설정됨」만, 값은 안 보임) 저장, 서버 `invalid.field` 는 해당 구역 옆에 표시.
  탭은 링크(주소 이동), `checkin.manage` 가 없으면 「오늘」 탭만 보인다. 권한이 없으면 `AdminNoAccess`, 데이터가 아직 연결 전이면(`not_ready`) 「아직 준비 중」 빈 상태.
  **직원 통화(2026-11-06, docs/product/46 §6)**: `checkin.call` 이 있으면 관리자 레이아웃에 `StaffCallHost` 가 붙어 어느 화면에서든 오른쪽 아래 카드(닫기 · 받기 + 소리)가 뜨고, 받으면 오른쪽 440px 패널(영상 · 시간 · 손님 언어 · 누른 단계 · 예약 + 마이크 끄기 · 예약 보기 · 끊기)이 콘솔을 그만큼 밀어 낸다. 예약 보기는 `/admin/checkin?date&property` 로 이동하고 패널은 유지된다. 건물 설정의 「직원 통화」 켜기 · 끄기(`checkin.manage`, 기본 꺼짐 — 2026-11-17 부터 건물 고르기 밑 따로 묶음 + 「바로 저장돼요」)는 폼의 「저장」과 따로 누르면 바로 저장되고 폼의 동시 저장 검사 값(`updated_at`)을 바꾸지 않는다. 벨의 체크인 알림은 `checkin.view` 가 있을 때만 이동한다.
  새 공용 프리미티브는 만들지 않고 `AdminDatePicker` · `AdmDropdown` · `useAdminPanelA11y` · `AdminToast` · 공용 `.panel` / `.modal` 위에 화면 고유 스타일만
  `src/components/admin/checkin/checkin.css`(`.ck-*`)로 얹는다. 대신 입력(FR-S04) · 어제 이전 미체크인(S03) · 내보내기(S05)는 P1. docs/product/44 §4-4

### 인력 (People)

- Attendance / Payroll / Transportation (근태)
- Users / Members (멤버)

### 정보 (Information)

- Reservations / Calendar (예약)
- Announcements / Board (공지·게시판)
- **Board reports (게시판 신고)** — `/admin/board-reports`, 권한 키 `board.moderate`(2026-10-06). 대기 신고 표(내용 — 글/댓글 테두리 태그 + 한 줄 미리보기 + 작성자 ·
  사유 칩 · 신고 수 · 최근 신고(도쿄 「2026.11.19 14:05」 — 2026-11-20 unslop 부터 `boardDateTime` 하나, 패널 · 신고 메모 시각도 같은 모양, 숫자 `tabular-nums`)) + 우측 상세 패널(제목 「○○님의 글」, 본문 상자, 사유, 신고 메모, 신고 수 · 최근 신고)에서
  「문제없음」 / 「삭제」(확인 모달에 본문 미리보기). 공용 `.qtbl` · `.panel` · `.modal` · `.pill` · `.kv` · `.adm-toast` 위에 화면 고유 스타일만
  `board-reports-console.css`(`.brp-*`)로 얹는다. 아이콘은 항상 `.ic` 래퍼 안에(크기 1em).
  게시판 본문 콘솔은 아직 없다(사용자 결정 — 신고 처리만 먼저). docs/product/23-board-workflow.md §12-C
- Todoist (투두이스트) — 대시보드 콘솔은 다른 어드민 모듈의 "관리형" 패턴이 **아니라** Todoist 본연의
  워크스페이스(모바일 코어 패리티) + 사무실 **업무 지시**만. 기획 스펙: `docs/product/28-admin-todoist-console.md`.
  현재 라우트는 `/admin/tasks`이며 legacy `/admin/recurring-work`는 해당 화면으로 리다이렉트한다.
  2026-11-26 반복 다듬기: 줄 「N회 밀림」 회색 + 7회 넘으면 「밀린 회차 정리」, 상세 상태는 알약 하나(대기 ↔ 진행 중, 완료는 고리),
  건너뛴 날은 접힌 한 줄부터, 캘린더 칸은 「↻ 반복 N」 한 줄 + 나머지 2개. 상세는 28번 문서 같은 날짜 절.
- **Logs (로그 · 활동 기록, 2026-12-07)** — `/admin/activity-log`, 설정 바로 위, 권한 `activity_log.view`(없으면 `AdminNoAccess`).
  도구 줄 = 공용 `AdminDateRangePicker` · `AdmDropdown`(누가 · 기능 · 결과) · 찾기 · `AdminExportButtons`(Excel + PDF). 표는 엑셀처럼 촘촘한
  6열(열 너비만 끌기 · 두 번 눌러 맞추기, 사람마다 저장) · 1분 묶음 펼치기 · ↑↓/Enter/Esc/Space, 줄 → 공용 `.panel` 오른쪽 패널.
  키셋 「더 보기」. 세로 스크롤은 본문 하나(표 자체 스크롤 없음, 표 머리는 본문 스크롤에 붙음) · 이 화면만 스크롤바 숨김(2026-12-08).
  오른쪽 패널(2026-12-08)은 초까지 시각 · 직원 역할 · 예약 묶음(채널 번호 복사 · 지금 상태 · 손님/금액은 권한 있을 때만) ·
  「기록」 칸(보낸 곳 · 보관 기한) · 묶인 기록 N줄 — 열릴 때 서버 액션으로 덧붙여 읽는다. 상세는 `docs/product/57-activity-log.md` §9.
  공용 `AdminDateRangePicker` 의 빈 값 글(`emptyLabel`, 예: 「전체 기간」)은 `.v--empty` — 날짜용 고정폭 글꼴이 아니라 보통 글꼴 · 옅은 글색.
- Settings (설정)

향후 모듈(Linen Return · Complaints · Tasks/Projects · Suggestions · Bug Reports · Notifications ·
Permissions · Invite Codes · Attendance Sites/QR 등)은 위 3개 그룹의 성격에 맞춰 편입한다.

## Dashboard Home

`/admin` 홈은 KPI 판넬과 작업 허브가 결합된 운영 콘솔이어야 한다.

## Shared Dashboard UI System

관리자 대시보드의 표준 시각/상호작용 언어는 `src/components/admin/admin-console.css`의 콘솔 패턴과
`src/components/admin/shared`의 공용 프리미티브를 기준으로 한다. 기존 Tailwind 중심 관리자 화면은
즉시 전면 재작성하지 않지만, 새로 만드는 화면이나 수정하는 화면은 아래 기준을 먼저 확인한다.

- `AdminMonthPicker`, `AdminDatePicker`, `AdminTimePicker`, `AdminDateRangePicker`(단일 결합
  "시작일 – 종료일" 트리거 + 범위 선택 캘린더 팝오버, 2026-07-14 청소 기록 필터에서 처음 도입.
  팝오버는 `position:fixed` + 트리거 `getBoundingClientRect()` 기반 뷰포트 클램프 좌표라 스크롤
  가능한 조상의 `overflow`에 잘리지 않는다)
- **오른쪽 패널 하단 결정 줄**(`.panel__foot--decide`, 2026-10-27) — 승인 · 반려 같은 결정 버튼은 같은 크기(높이 40 · 모서리 10),
  무게는 모양으로만(반려 = `.btn--text-danger` 글자 · 중간 동작 = `.btn--ghost` 옅은 칸 · 주 동작 = `.btn--ok` 보라 칸, 채운 칸은 하나).
  보기 · 이동(영수증 보기 등)은 결정 줄에 넣지 않는다. 처리 끝난 건은 `.panel__foot--end` + `.btn--text`(재오픈). 지금: 교통비 · 정정 요청 · 검토 큐.
- **토스트** `useAdminToast()`(`src/components/admin/shared/admin-toast.tsx`, `.adm-toast` 하단 가운데) — `showToast` 는 글만, 1.8초 뒤 사라짐.
  `showActionToast(message, action)` 은 버튼 하나(「실행 취소」 등)를 단 토스트로 기본 6초(`ADMIN_TOAST_ACTION_MS`), 마우스를 올리거나
  초점이 들어오면 멈춘다(멈춤은 **그 토스트에만** — 바뀐 새 토스트는 처음부터 다시 센다, `adminToastTimerRuns`) — 지금: 청소 강제 완료 ·
  완료 취소(docs/product/07 「대리 완료 취소」), 급여 설정. 실패 · 오류 안내는 `showToast(message, false, ADMIN_TOAST_ERROR_MS)`(5초). 여러 명을 연달아 처리해 합쳐 세는
  「실행 취소」는 따로 `AdminUndoToast`(5초, 아래 「확정 · 승인 버튼 규칙」).
- `AdmDropdown`(`.dd`) — **어드민 콘솔의 단일 드롭다운 표준**. 네이티브 `<select>`와 필터 드롭다운을
  모두 대체한다. 값 편집·필터·정렬 어디서든 이 하나만 쓴다. 폼 제출용은 `DdFormSelect`(숨은 input
  래퍼)를 쓴다. CSS는 `src/components/admin/shared/adm-dropdown.css`(2026-11-16 `admin-console.css` 에서 분리 — 컴포넌트가 직접 가져오고, `admin-console.css` 를 가져오는 곳은 바로 뒤에 같이 가져와 예전 순서 그대로). **화면마다 다른
  드롭다운을 만들지 않는다**(구 칩형 `ChipDropdown`/`.adp` 드롭다운은 폐기·삭제됨, 2026-07-13).
  긴 목록은 메뉴 안에서 스크롤한다(2026-12-07) — 열 때 위 · 아래 남은 자리를 재서(모바일과 같은 `menuVerticalPlan`) 넓은 쪽으로 열고
  높이를 최대 420px(화면 CSS 가 더 작게 정했으면 그 값)로 묶는다. 화면 전체가 같이 내려가지 않는다. 스크롤바는 보이지 않는다(검색 메뉴의
  `.dd__scroll` 포함). 열면 고른 항목이 메뉴 안에서 보이는 자리로 온다. 휠 · 트랙패드 · 화살표 키로 내려간다.
  단, 달력형 `AdminDatePicker`/`AdminTimePicker`/`AdminMonthPicker`는 드롭다운이 아닌 별도 피커 컨트롤이다.
  **메뉴 폭 규칙(2026-11-16)**: 일반 메뉴는 **내용 폭**(`width: max-content`, 트리거보다 좁지 않게 `min-width: 100%`, 최대 `min(360px, 100vw - 32px)`)이고 옵션 글자는 한 줄 — 넘치면 말줄임(`.dd__opt__k`). 「답장 기다림 42」 같은 옵션이 좁은 트리거 폭에서 두 줄로 꺾이던 문제의 공용 해결. 메뉴가 화면 오른쪽으로 삐져나가면 열 때 한 번 재서 `.dd__menu--end`(오른쪽 맞춤)로 뒤집는다. `wide`(설명 `<small>` 있는 여러 줄 옵션) · `rich` · `searchable` 메뉴는 예전 폭 규칙(트리거 폭, wide 는 최소 280px) 그대로.
  네이티브 `<select>`를 폼에서 대체할 땐 `DdFormSelect`, 네이티브 `<input type="date">`를 폼에서
  대체할 땐 `DateFormField`(둘 다 숨은 input 래퍼)를 쓴다. 과거의 두 번째 커스텀 드롭다운
  `AdminSelectField`(`.selfield`)는 폐기·삭제됨(2026-07-14) — `.dd`만 쓴다.
  - **`placement`**(2026-11-13): `"down"`(기본) · `"up"`(`dd__menu--up`) — 화면 아래에 붙은 입력줄(손님 메시지 답장 작성기 번역 언어 등)은 위로 연다.
  - **키보드 · 닫기**(2026-11-13): 버튼에서 ↓ ↑ Enter Space 로 열림(키보드로 열면 등장 애니메이션 없음). 열리면 고른 옵션(없으면 첫 옵션)에 초점,
    ↓ ↑ Home End 로 옮김(끝에서 멈춤), Enter · Space 로 선택, Tab 은 닫고 초점을 버튼으로 돌려 다음 칸으로. `searchable` 이면 검색 입력에서 ↓ 로 목록에 들어간다.
    Esc 는 **캡처 단계에서 가로채** 이 메뉴만 닫는다(바깥 패널 · 모달의 Esc 가 같이 닫히지 않음). Esc · 선택으로 닫으면 초점이 버튼으로 돌아간다(바깥 클릭은 아님). 옵션 초점은 `.dd__opt:focus-visible`.
  - **모바일과 같이 쓴다**(2026-11-16): `/mobile` 화면도 이 드롭다운 하나를 쓴다 — 감싸는 칸에 `.dd-scope` 를 붙이면 같은 규칙이 걸린다(규칙은 `:is(.adm, .dd-scope) .dd…` — `.adm` 과 세부도가 같아 관리자 화면은 그대로). `.dd-scope` 는 드롭다운이 쓰는 토큰 11개(`--mono` 포함)만 받는다(값은 `.adm` 과 같음, `adm-dropdown-css.test.ts` 가 확인). `.dd-scope` 안에서만: 옵션 44px · 15px, 메뉴가 탭바 위까지 자리가 모자라면 위로 열고(`menuVerticalPlan`) 높이를 묶어 안에서 스크롤(양쪽 다 좁아도 최소 120px · 메뉴가 더 작으면 그 높이), 화면 좌우 8px 안으로 밀어 넣는다(`menuShiftX`). 관리자 콘솔의 뒤집기는 예전대로 오른쪽 맞춤(`.dd__menu--end`)만. 바깥 닫기는 `pointerdown`(iOS 는 누를 수 없는 자리 탭에 mousedown 을 안 보낸다). 트리거 모양은 화면이 덮어 쓴다(손님 메시지 = 회색 필터 칸). 16 「드롭다운 — 공용」.
- `AdminReasonModal`
- `useAdminPanelA11y`
- `AdminExportButtons` — 콘솔의 **유일한** 내보내기 컨트롤 (아래 참조)
- `admin-format` utilities for workbook download, yen formatting, and shared transport status pills
- `.panel__tool` (2026-09-24) — 우측 상세 패널 헤더의 **보조 동작** 버튼 자리(닫기 왼쪽).
  상태를 바꾸지 않는 동작만 여기 둔다. 하단 액션 바의 왼쪽(파괴)·오른쪽(진행) 자리는 반복 처리 중
  오조작을 막으려고 고정돼 있어, 성격이 다른 버튼을 끼우면 그 고정이 깨진다. 첫 사용처는 채용
  콘솔의 「인쇄」이고, 다른 콘솔 패널도 같은 자리를 그대로 쓴다.

같은 역할의 월/일자/시간 선택, 드롭다운, 사유 입력 모달, 우측 패널 동작을 기능별 폴더에 다시 만들지
않는다. 필요한 차이가 있으면 `src/components/admin/shared`의 프리미티브를 확장하거나 명시적인 디자인
결정으로 예외를 남긴다. `src/components/admin/attendance`는 이제 근태 도메인 화면 컴포넌트만 소유하고,
대시보드 전반에서 재사용 가능한 조작 프리미티브와 동일 출력의 포맷/다운로드 유틸은 shared 소유로 둔다.

### 캘린더 — 하나의 디자인, 예외 없음 (절대 규칙, 2026-07-14)

어드민 콘솔의 모든 날짜 컨트롤은 아래 **셋 중 하나**다. 네 번째는 없고, 기능별 자체 캘린더도 없다.

| 용도 | 컴포넌트 | 폼(`<form method="get">`)용 래퍼 |
| --- | --- | --- |
| 기간(범위) | `AdminDateRangePicker` | `DateRangeFormField` |
| 특정 하루 | `AdminDatePicker` | `DateFormField` |
| 특정 월 | `AdminMonthPicker` | — |

- `AdminDatePicker` 의 「오늘」은 기본 도쿄 오늘이다. 회사 운영일이 아니라 **보는 사람 기기 날짜**가 기준인 화면만 `todayKey` 를 넘긴다(지금은 `/ops/service-pause` 끝 시각 하나 — 문서 58).

- **네이티브 `<input type="date">` 사용 금지.** 브라우저 기본 캘린더가 떠서 콘솔과 절대 같아지지 않는다.
  (2026-07-14에 분실물·수리점검·주문 필터바, 연차 신청 모달, 연차 잔여 입사일 편집에서 전부 제거함.)
- 캐논 캘린더 크롬은 청소 기록 탭 범위 피커의 `.calpop` 팝오버다 — 폭 292px, radius 16px, padding 14px,
  30px nav 버튼, 34px 날짜 셀, 오늘 표시 점. `admin-console.css`의 `.adp__*`(단일일)과 `.amp__*`(월)은
  이와 **의도적으로 동일하게 유지**한다. 하나를 손보면 셋 다 손본다.
- **열리는 방향(2026-11-17)**: 단일 날짜 · 날짜 이동형 · 월 팝오버(`.adp__pop` · `.amp__pop`)는 열 때 그리기 전에 자리를 재서(`popover-align.ts` 의 `popoverAlign`) 버튼 왼쪽 끝에서 오른쪽으로 펼쳐도 오른쪽 경계(화면 끝 − 16px, 모달 몸통처럼 잘라 내는 상자가 있으면 그 끝) 안에 들어가면 버튼 왼쪽 맞춤(`data-align="start"`), 아니면 왼쪽으로 펼쳐 왼쪽 경계 안이면 예전처럼 오른쪽 맞춤(`end`), 양쪽 다 모자라면 자리가 넓은 쪽. 열려 있는 동안 창 크기 · 스크롤이 바뀌면 다시 잰다. 잘라 내는 상자를 찾다 `position: fixed` 조상을 만나면 화면 기준. 본문 맨 왼쪽 버튼(셀프 체크인 도착일 등)의 달력이 왼쪽 메뉴를 덮던 문제. 예전 모달 왼쪽 칸 예외(`.modal .fld2 > .fld:first-child`)는 이 판정이 맡는다. 범위 피커(`.calpop`)는 원래 화면 안 좌표로 `position: fixed` 라 그대로.
- 달력 앞 빈칸 클래스는 `is-blank`(`.adp__cell.is-blank`) — **`empty` 같은 일반 이름을 쓰지 않는다.** 공용 빈 상태 `.adm .empty`
  (padding 26px)와 겹쳐 `AdminDatePicker` 의 첫 주 줄만 52px 로 늘어나 있었다(2026-10-07 수정). 범위 피커는 `cald--pad`.
- **공용 규칙 정리 1묶음(2026-12-01)**: 할 일(투두이스트) 일정 팝오버의 작은 달력은 빠른 선택 · 시간 · 반복과 한 팝오버로 묶인
  통합 피커라 트리거형 `AdminDatePicker` 를 겹쳐 띄우지 않고, **격자만 공용 `.adp__hd/.adp__nav/.adp__wd/.adp__grid/.adp__cell`
  마크업**으로 그린다(예전 자체 `.cal-*` 모양 · 토요일 파랑 없음, 달 이동은 `shiftMonthKey`, 1일 요일 · 말일은 날짜 키 산술).
  연차 팀 캘린더 머리(« ‹ 달 › » · 오늘)는 화면 전체 달력 머리라 피커가 아니며 그대로 두고 달 이동만 `shiftMonthKey`(`leaveCalendarMonth`).
  연차 잔여 패널 「부여 일정」 달도 `shiftMonthKey` — 예전 `Date` 산술은 8/31 입사 + 6개월을 3월로 굴렸다(실제 부여는 2월 말일).
  모바일 `/account/id-card` 재류카드 · 마이넘버 만료일은 공용 `DatePickerSheet`(한 해 넘기기 · 마이넘버만 비우기, 대신 올리기 화면과 같음).
  생년월일은 공용 시트에 연도 바로 고르기가 없어 아직 OS 날짜 입력.
- `AdminMonthPicker` 에 선택 prop `onSelect(ym)`(2026-10-08) — 주면 주소(`?ym=`)를 바꾸지 않고 그 함수를 부른다. 한 화면에
  달 선택기가 둘인 매출 비교(A · B)용. 주지 않은 화면은 예전과 똑같다.
- 가동률 · 매출 · 매출 비교(PC, 2026-11-13 다듬기): 「낮다」 빨강은 가동률 60% 미만 하나(`OCCUPANCY_LINE`), 가동률 표기는 정수, KPI 첫 칸만 32px · 600(나머지 22px · 500), 채널 비율 합 100%, 비교는 B 기록이 없으면 「비교할 기록 없음」. 상세는 34번.
- `AdminDatePicker`(날짜 이동형)에 선택 prop `loadMarks(ym)` · `markLabel`(2026-10-21) — 날짜 아래 작은 빨간 숫자(0 · 없는 날은 안 그림).
  달력을 열 때 · 달을 넘길 때 그달 값을 불러오고, 주면 팝오버가 숫자가 들어갈 만큼 커진다(`.amp__pop--marks` 폭 372px · 칸 50px, 숫자 없는 날도 숫자 자리를 비워 둬 날짜가 한 줄로 맞는다, 넓어진 만큼 왼쪽이 잘리지 않게 날짜 컨트롤 왼쪽 끝에 붙는다(오른쪽 자리가 모자라면 오른쪽 맞춤 — 위 「열리는 방향」) —
  표준 292px · 34px 에서 벗어나는 유일한 변형, 숫자를 넣기 위한 것). 청소 배정 하루 보기의 「날짜별 미배정 방 수」용. 주지 않은 화면은 그대로.
  같은 날 `allowFuture` 인데도 「다음 날」 화살표 · 「다음 달」 버튼이 오늘 · 이번 달에서 막히던 것을 고쳤다(청소 현황 · 청소 배정).
- `AdminMonthPicker`는 **월 선택 개념 그대로 유지**한다(급여·교통비·수당). 월 선택을 범위 선택으로,
  또는 그 반대로 임의 변환하지 않는다 — 서로 다른 조작 개념이다.

#### 연 ▾ · 월 ▾ 드롭다운 · 휠 · 버튼의 연도 (2026-10-06)

몇 년 전 날짜를 고르려면 달마다 ‹ 를 수십 번 눌러야 했다(사용자 지적). `AdminDateRangePicker` 머리를 바꿨다:

- **‹ [2023년 ▾] [2월 ▾] ›** — 연을 누르면 **스크롤 목록**(올해 −8 ~ +2, 보고 있는 해가 밖이면 넓힌다, 열면 고른 해가 가운데),
  월을 누르면 **12칸**(월 선택기와 같은 `.amp__grid` · `.amp__m` — §4a 세 피커 같은 모양). 고르면 날짜 칸으로 돌아온다.
  고르던 시작 · 끝의 해 · 달은 테두리(`.is-draft`).
- **날짜 칸 위에서 휠** = 이전/다음 달(페이지는 같이 굴러가지 않는다).
- **시작일 – 종료일 직접 입력**(달력 맨 위 두 칸, 2026-10-06 「몇 년도 몇 월 며칠부터 몇 년도 몇 월 며칠까지」). 「2023-02-01」 ·
  「2023.2.1」 · 「2023/02/01」 · 「20230201」 · 「2023년 2월 1일」 · 「23.2.1」을 받는다(`parseTypedDate`, 테스트
  `admin-typed-date.test.ts`). 읽히는 날짜가 되는 순간 달력이 그 달로 가고 띠가 그려진다. 없는 날(2/30) · 막힌 날은 빨간 칸,
  Enter = 적용, 앞뒤가 바뀌면 바로잡아 넘긴다. 자리 표시는 지금 기간. 라벨 `typeStart` · `typeEnd`
  (`dictionary.admin.shared.dateTypeStart` · `dateTypeEnd`) — 공용 사전을 쓰는 화면 12곳에 연결했다.
- **올해가 아닌 기간은 버튼에 연도까지**(「2023년 2월 1일 – 2월 28일」). 올해 기간은 예전처럼 월 · 일만.
- 라벨에 `pickYear` · `pickMonth`(접근성 이름)를 선택으로 더했다(공용 `dictionary.admin.shared.datePickYear` · `datePickMonth`).
  주지 않은 화면도 그대로 동작한다.
- 발주 처리 모달(`orders-action-modal.tsx`)도 2026-11-10 부터 이 범위 피커를 그대로 쓴다(예전 `.calpop` 사본은 지웠다).

#### 고를 수 없는 날 — `isDateDisabled` (2026-09-28)

`AdminDateRangePicker` 에 선택 prop 두 개를 더했다. 주지 않으면 **예전과 똑같이** 동작한다.

- `isDateDisabled(date, pendingFrom)` — 그 날을 회색(`.cald.is-off`: 흐림 + 가로줄)으로 막는다.
  `pendingFrom` 은 시작을 찍고 끝을 기다리는 중일 때의 시작일이라, **끝으로 고를 수 있는 날**을
  따로 판정할 수 있다. 이 prop 을 주면 범위가 제약된 것으로 보고 ① 시작보다 앞을 누르면 앞뒤를
  바꾸지 않고 그 날부터 다시 고르며 ② 「이번 달」 바로가기를 숨긴다.
- `onMonthChange(monthKey)` — 달력이 보여 주는 달이 바뀔 때(열 때 포함). 그 달 데이터를 늦게
  읽는 화면이 쓴다.

첫 사용처는 판매 캘린더의 수동 예약 패널이다(팔린 밤·판매 중지 밤, 그리고 그 밤을 넘어가는
체크아웃을 막는다 → `33-calendar-write-features.md`). 단일일(`.adp__*`)·월(`.amp__*`) 피커에는
아직 막는 날 개념이 없다 — 필요해지면 같은 모양(`is-off`)으로 맞춘다.

#### 선택 구간 띠(`is-band`)의 마감 (2026-08-07)

두 가지를 같이 고쳤다.

1. **띠가 하루마다 끊겨 있었다.** `.calpop__grid` 에 `gap:2px` 가 있는데 띠를 날짜 버튼의
   `background` 로 칠하고 있어서, 실제 화면에서는 이어진 띠가 아니라 2px 간격의 점선처럼 보였다.
   좌우 2px `box-shadow` 로 그 틈을 띠 색으로 메운다.
   - **가상요소가 아니라 `box-shadow` 를 쓰는 이유:** `::before` + `z-index:-1` 은 `.calpop` 이
     쌓임 맥락일 때만 동작한다. 그런데 발주 처리 모달(`orders-action-modal.tsx`)은 같은 `.calpop`
     을 `position:static` 인라인으로 얹어 쓰기 때문에 그쪽에서는 띠가 카드 배경 밑으로 사라진다.
     `box-shadow` 는 쌓임 맥락과 무관하게 «배경 바로 바깥»에 그려져 두 사용처 모두에서 같다.
2. **띠가 끊기는 쪽 모서리가 각졌다.** 끊기는 자리는 세 군데다 — 주 경계(토→일), 달 첫날이
   주중이라 앞이 빈칸인 자리, 기간이 이웃 달로 이어져 격자 끝에서 잘리는 자리. 컴포넌트가
   이웃 칸의 띠 여부를 보고 안 닿는 쪽에만 `is-capl` / `is-capr` 를 붙이고, CSS 는 그쪽만 9px
   로 막는다(`.cald` 와 같은 반지름 — 콘솔의 모서리 언어를 따른다).

«시작·끝만 둥글게» 로 처리하면 주 경계에서 각진 모서리가 그대로 남는다. 이웃을 봐야 한다.

**캘린더 격자가 두 벌이다.** `AdminDateRangePicker` 와 `orders-action-modal.tsx` 가 `.calpop`
마크업을 각자 들고 있다(§4a 위반 상태, 선행 부채). 한쪽만 고치면 다른 쪽 띠가 사라지므로
**둘을 항상 같이 고친다.** 정리한다면 발주 모달을 공용 컴포넌트로 흡수하는 방향이다.

모바일 `requests/date-range-calendar.tsx` 도 같은 «이웃을 보고 막는» 규칙을 쓰되, 그쪽은 격자에
가로 간격이 없어 다리(box-shadow)가 필요 없고 셀이 원형이라 캡도 완전한 반원이다.

### Excel + PDF 내보내기 — 하나의 컨트롤, 하나의 템플릿 (절대 규칙, 2026-07-14)

- 콘솔의 모든 내보내기는 **`<AdminExportButtons>`**
  (`src/components/admin/shared/admin-export-buttons.tsx`)로 렌더한다 — `chipbtn` + lucide `Download`
  2개 조합. 화면마다 내보내기 버튼을 새로 만들지 않는다.
- **Excel과 PDF는 항상 함께 제공한다.** 둘 중 하나만 있는 화면은 미완성으로 본다.
- 서버 측에서 두 포맷은 **동일한 입력 구조**를 공유한다:
  `buildAdminTableWorkbookBase64()` (`src/lib/admin-table-workbook.ts`) 와
  `buildAdminTableReportHtml()` (`src/lib/admin-table-report.ts`). 초록 원장 서식(제목 병합행 → 헤더행 →
  번호 매긴 데이터행 → 합계행 → org/생성일시 푸터)은 `attendance-payroll-workbook.ts`의 상수를 재사용한다.
  새 색상이나 새 워크북 레이아웃을 만들지 않는다.
- **CSV는 폐기됐다.** 신규 CSV 다운로드, 클라이언트 `Blob` 내보내기, `/api/admin/export/*` 라우트를
  추가하지 않는다 — 해당 경로는 2026-07-14에 전부 삭제됐다.
- **내보내기 로케일은 서버가 결정한다.** `buildAdminExportMeta(session)`이
  `session.user.preferredLanguage`에서 해석한다. 클라이언트는 export 액션에 로케일을 넘기지 않는다.
- 두 프리미티브의 문구는 공용 `dictionary.admin.shared` 네임스페이스(`ko`/`ja`/`en`)에 있다. 기능별
  네임스페이스에 `exportXls`, `pickRange`, `dateApply` 같은 키를 다시 선언하지 않는다.
- **`wrap: true` 열의 행 높이는 빌더가 자동으로 계산한다 (2026-07-30).** 데이터 행 높이를 18pt로
  고정하면 메모·비고처럼 긴 열의 두 번째 줄부터가 파일에서 잘려 보인다(명시적 높이가 있으면
  Excel/LibreOffice가 자동 맞춤을 하지 않는다). `admin-table-workbook.ts`가 열 너비 대비 표시 폭으로
  줄 수를 추정해 필요한 만큼만 행을 키운다(전각 2칸 계산, 최대 12줄). 줄바꿈이 없는 행은 18pt 그대로다.
  **행 높이를 다시 상수로 고정하지 말 것** — 회귀 가드는 `src/lib/__tests__/admin-table-workbook.test.ts`.

**열 너비는 선언값이 최소값이다 (2026-09-10).** `AdminTableColumn.width` 는 고정 너비가 아니라
**하한**이고, 실제 값이 더 길면 그만큼 넓어진다(상한 42자, 좌우 여백 2자). 한글·가나는 라틴의 두
배 폭이라 문자 수로만 잡으면 자주 넘쳤다 — 채용 지원서 내보내기에서 「객실 클리닝 스태프」·
「체류 자격 만료 D-384」가 잘려 보였다. `wrap: true` 열은 넓히지 않는다: 그 열의 선언 너비는
줄바꿈 기준이기도 해서(`dataRowHeight`) 넓히면 행 높이가 함께 어긋난다.
회귀 가드: `src/lib/__tests__/admin-table-workbook.test.ts`.

적용 현황(2026-07-30 기준): 청소 기록 / 근태 급여 / 근태 교통비 / 근태 수당 / 연차 이력 / 연차 잔여 /
분실물 / 주문·비품 / 린넨 반품 — 전부 위 캐논을 따른다.

**확정 예외 — 수리·점검(`/admin/maintenance`)에는 내보내기가 없다 (2026-07-14, 사용자 결정).**
"Excel과 PDF를 항상 함께 제공한다"는 위 규칙은 **내보내기를 제공하는 화면**에 적용되는 것이지, 모든
화면이 내보내기를 가져야 한다는 뜻이 아니다. 수리·점검은 급여·정산처럼 외부로 넘길 산출물이 아니라
현장이 처리하고 콘솔이 감시하는 운영 기록이라, 내보낼 일이 없다고 판단했다. 버튼과 서버 액션
(`exportMaintenanceWorkbook` / `exportMaintenanceReport`)을 **모두 삭제**했다 — 다시 필요해지면
`buildAdminTableWorkbookBase64` / `buildAdminTableReportHtml`로 되살린다. 새 화면에 내보내기를 붙일
때는 여전히 Excel + PDF 2종을 함께, `<AdminExportButtons>`로만 제공한다.

**확정 예외 — 예약 캘린더 「인쇄」(`/admin/calendar/print`)는 Excel + PDF 규칙 밖이다 (2026-11-18, 사용자 결정).**
표 데이터 내보내기가 아니라 현장에 붙이는 A4 가로 월 보드(막대 그림)라 브라우저 인쇄 창으로 출력 · PDF 저장한다.
`<AdminExportButtons>` 를 붙이지 않고 새 Excel/PDF 도 만들지 않는다. 인쇄 화면도 콘솔 색(흰 시트 · `--primary` 계열 · 600)을 따른다 — `docs/product/15-reservation-calendar.md` 「unslop 다듬기」.

### 설정 섹션 — 마스터·디테일 (2026-07-31)

`/admin/settings` · `/admin/settings/organization` · `/admin/settings/attendance` 는 이 콘솔에서
마지막까지 구형 Tailwind `Card`/`Button` 으로 남아 있던 화면이었다. 2026-07-31 에 공용 `.adm`
프리미티브로 이식하면서 구조도 다른 콘솔과 맞췄다.

- **탭 바**: `SettingsSubnav`(`src/components/admin/settings/settings-subnav.tsx`). 시각 표현은 공용
  `.lvsubtabs`/`.lvsubtab` 를 그대로 쓴다 — 설정만의 탭 스타일을 새로 만들지 않는다. 근태 콘솔의
  `AttendanceSubnav` 와 같은 역할이다.
- **마스터·디테일**: 출퇴근 QR 과 조직 설정 모두 `좌측 목록 표 / 우측 상세`. 린넨·청소 콘솔의
  목록+상세 패턴과 같은 구조라, 설정 안에서 조작 방식이 화면마다 바뀌지 않는다.
- **목록은 상태를 보여준다**: 출퇴근 QR 좌측 표는 현장별 QR 상태를 `.pill` 로 노출한다
  (준비됨 / 조치 필요 / 미발급). 설정 인덱스 카드도 현장 수·QR 준비됨·조치 필요 카운트를 같이 보여준다.
- **페이지 전용 CSS 는 최소**: `settings-console.css` 에 마스터·디테일 그리드(`.setgrid`), 결과 배너
  (`.setnote`), QR 표면(`.setqr`), 발급 이력 행(`.sethist`) 정도만 둔다. 나머지는 전부 공용 프리미티브다.
- **권한 노출 일치**: 조직 설정은 플랫폼 개발자 전용이므로 인덱스 카드와 탭도 같은 조건으로만 노출한다
  (이전에는 카드가 모두에게 보이는데 페이지에서 튕겼다).

### 설정 — 화이트 리디자인 (2026-10-15, 시안 Settings-PC · SettingsOrg-PC · SettingsOrgNew-PC)

위 2026-07-31 구조를 흰 바탕으로 다시 그렸다. 바뀐 점:

- **랜딩 없음**: `/admin/settings` 는 카드 화면 대신 권한에 맞는 탭으로 보낸다 — 현장 관리 권한이 있으면
  `/admin/settings/attendance`, 개발자만이면 `/admin/settings/organization`(`?error=` 는 그대로 넘겨 탭 맨 위
  한 줄로 보임). 둘 다 없으면 「권한이 없어요」 한 줄.
- **탭**: 밑줄 탭 「출퇴근 현장 | 급여 | 조직 설정 · 개발자」(2026-11-12 한 줄로)(`SettingsSubnav`, `.stw-tabs`). 보이는 탭이 하나면 숨긴다.
  「급여」(2026-10-25, 알바 급여 P1)는 `payroll.manage` 가 있을 때만 — 현장 관리 권한 없이 급여 권한만 있으면 랜딩이 `/admin/settings/payroll` 로 보낸다.
  「연결」(2026-12-03, PMS 0-C-3)은 `integrations.read` 가 있을 때만 — 현장 · 급여 권한 없이 이것만 있으면 랜딩이 `/admin/settings/integrations` 로 보낸다.
  「판매 캘린더」(2026-12-07)는 `ops_calendar.write` 가 있을 때만(조직 탭 앞) — 앞의 권한이 없고 이것만 있으면 랜딩이 `/admin/settings/sales-calendar` 로 보낸다.
- **숙소 정보**(`/admin/settings/properties`, 2026-12-07 PMS 0-D ④): 회사가 있는 관리자 모두 탭이 보이고(랜딩: 앞 탭 권한이 하나도 없으면 여기로), 고치기는 `property_info.edit` 만 — 없으면 같은 화면이 읽기 전용 + 안내 한 줄. 안쪽 탭 「건물 | 방 링크」(방 링크 = 옛 `/admin/ops/room-links`, `room_links.access` 있을 때만 · 옛 주소는 보내기만 · 사이드바 「룸 링크」 줄 뺌). 안쪽 탭 줄 오른쪽에 「목록 순서가 캘린더 순서예요」(읽기 전용이면 「보기 전용」), 그 아래 왼쪽 「건물 N · 방 N」 · 오른쪽 「모든 종류」 거르기 + 「+ 건물 추가」. 목록은 **한 줄 행**(순서 · 이름과 「종류 · 방 N」 나란히 · Beds24 이름 + `#외부 id`, 52px, 0.5px `var(--separator)` 구분선, 고른 줄 #f4f1fd · 왼쪽 막대 없음) — 끌기 손잡이와 ⋯ 는 **줄에 마우스를 올리거나 키보드 포커스일 때만** 보이고 터치 기기(`hover: none`)에서는 항상 보인다. 손잡이로 끌어서 순서(들린 줄 1.02 + 겹 그림자, 나머지 200ms) · 손잡이 ↑↓ 키 · ⋯(위로 · 아래로 · 맨 위로 · 보관). 순서를 그사이 다른 사람이 바꿨으면 「다시 불러와 주세요」 토스트. 오른쪽 500px 패널(`?b=키`): 이름 3칸 · 종류 + 지도 링크 · 좌표(못 읽으면 직접) · 신주쿠 지도 밖 안내 · 주소 · 연결된 Beds24 숙소(이름 · `#id` · 「다른 건물로」) · 자물쇠 + 잠금 줄(키 · 기준 이름) · 아래 「보관」(왼쪽 고정)/복원 · 저장. **읽기 전용**(`property_info.edit` 없음)은 같은 패널을 칸 대신 글자로 — 자물쇠 안내 「건물 정보는 {고칠 수 있는 역할} 역할이 고칠 수 있어요」(역할 목록은 권한 정책에서) · 이름 3 · 종류 · 「지도 열기」 새 창 링크 · 주소(화면 언어 한 줄 + 다른 언어 작게) · 연결된 숙소(이름 · `#id` · 방 N) · 잠금 줄, 손잡이 · ⋯ · 아래 단추 없음. 「방 링크」 탭에는 건물 추가 단추가 없고 건물 목록 아래 안내 「건물은 「건물」 탭에서 추가해요」만. 「연결 안 된 숙소」 접기(건물에 붙이기 · 건물로 만들기 · 자동 연결 미리 보기) · 「보관한 건물」 접기 · 빈 회사 화면(연결 설정 · 직접 추가 · 3단계). 1180px 아래는 한 단. 문서 17c 「I. ④ 기록」.
- **판매 캘린더**(`/admin/settings/sales-calendar`, 2026-12-07): 회사마다 건물 · 방 규칙. 건물 한 줄에 스위치 둘(「임박 빈방에서 빼기」 · 「매출 합계에서 빼기」) +
  「큰방」(개수 · 「방 고르기」 → 줄 아래 방 버튼, 켜진 방은 옅은 보라 바탕 — 왼쪽 막대 · 테두리 없음). 방 버튼 하나 = 판매 캘린더 한 행(운영 중 유닛만, 같은 행 이름),
  켜면 그 행 뒤 유닛 전부. 누르면 바로 저장, 실패하면 되돌리고 빨간 한 줄. `?error=` 는 다른 설정 탭처럼 빨간 한 줄. 이 표만 칸 글이 줄을 바꾸고
  스위치 초점 고리가 잘리지 않게 공용 `.stw-tr > span`(한 줄 · 잘라 냄)을 `.stw-rules` 안에서만 푼다.
  건물 이름은 `useBuildingName()`. 건물이 없으면 빈 안내, 읽기 실패는 안내 한 줄. 표 아래 세 규칙 설명. `docs/product/33-calendar-write-features.md` 「회사별 건물 · 방 규칙」.
- **연결**(`/admin/settings/integrations`, 2026-12-03 PMS 0-C-3 1차): 왼쪽 목록(알림 보내기 = Slack 업무일지 · 자동화 알림 · 운영 알림 / 예약 · 가격 = Beds24 · PriceLabs 「준비 중」, 줄마다 상태 점 + 낱말) + 오른쪽 패널(`?item=slack|beds24`, 아무것도 안 고르면 안내 한 줄). Slack 패널 = 연결 · 알림마다 채널(줄 아래 펼침 고르기 · 새 채널) · 시험 · 다시 확인 · 웹훅(끝 4자리) · 끊기, Beds24 패널 = ① 코드 넣기 → ② 확인(빠진 권한 줄만 빨강) → ③ 끝 · 다시 연결 · 끊기 · 연결 더하기 · 「잠깐 기본 연결로 받기」. `integrations.manage` 가 없으면 단추 없이 읽기만. 화면 조각은 `src/components/integrations/*`(모바일과 같은 것). `docs/product/56-integrations-settings.md`.
- **Foldy 지원 접근**(`/admin/settings/support-access`, G5 2026-12-14 · 커밋 전): 탭은 어드민 단계에게만(`supportAccessTabProps`). 승인 대기(승인 · 거절 확인창 + 이유) · 열린 접근(「지금 닫기」) · 기록(상태 5개), 시각은 회사 시간대 + 도시 이름. 어드민 홈 위에는 대기 요청 한 줄 띠(어드민만). 기준: `docs/engineering/17-appendix/17e-0G.md` §6-4.
- **알림 B1**(`/admin/settings/notifications`, 2026-12-15 · 커밋 전): 왼쪽 200px 목차(이 기기 · 잠깐 끄기 · 내 알림 · 소리 · 진동 · 배지 · 미리 보기 · 내 기기 | 회사 알림, 스크롤 따라 옅은 보라 · 막대 없음) · 오른쪽 내용 최대 680px. 회사 알림은 `?view=company` — 사건 칸 「받는 때」 + 「울림」 4단계(추천보다 낮게만) · 회사 미리보기 + 잠금(어드민만, 매니저는 잠금 중 forbidden). 셸에 `AdminTabBadge` — 탭 제목 「(3) Foldy」 · 급한 것 「(!) (3) Foldy」 · `setAppBadge`(지원 시) · 열린 탭 소리. 24b §8.
- **알림**(`/admin/settings/notifications`, N4 2026-12-14 · 커밋 전): 탭은 회사가 있으면 보임(`SettingsSubnav showNotifications`). 왼쪽 = 내 알림(받는 방식 3개 · 알림마다 · 조용한 시간 · 따라가는 것은 개수 글만 — 모바일 링크 없음) + 회사 알림 묶음 줄(`automation.manage` 만), 오른쪽 = 고른 묶음 편집(알림마다 급함 · 보통 · 아침 요약, 받는 사람, 넘기는 분, 「직원이 끌 수 있어요」는 어드민만) + 아래 「저장하지 않은 변경 N곳 · 되돌리기 · 저장」 막대(`saveNotificationCompanySettings` 한 번). 공용 `SegmentedControl` · settings-white 그대로, 시각 칸(조용한 시간 · 근무 시간 · 기준 시각 · 아침 요약)은 공용 `AdminTimePicker`(모바일은 기기 시간 선택). 기준: 문서 24 기록 N4 A 갈래.
- **급여**(`/admin/settings/payroll`): 왼쪽 会社名 · 매월 지급일(1~28) · 専務 · 社長 결재자 · 雇用保険 근로자 부담률(연도별 줄, 없는 해는 「요율 입력」),
  오른쪽 400px 「앞으로 12달 지급일」(토 · 일 · 공휴일이면 앞 평일, 옮긴 달은 이유). 칸을 벗어나면(blur · Enter) 바로 저장 + 짧은 알림. `docs/product/39` 「P1 구현」.
- **출퇴근 현장**: 상자 없는 표(현장 + 인쇄 이름 · 연결 건물 · 반경 · QR 상태) + 오른쪽 패널. 위 한 줄
  「현장 N곳 · QR 준비됨 N · 조치 필요 N · 비활성 N곳 보기」 + 「전체 인쇄」 「새 현장」. 패널은 **QR 먼저**
  (상태 · 설명 · 발급일 · 「QR 다시 발급」 「인쇄」 — 인쇄는 준비됨일 때만) → 발급 이력(최근 3개) → 편집 칸
  (현장 이름 · 인쇄용 이름 · 연결 건물 · 위도/경도 + 「지도에서 보기 ↗」 · 허용 반경 50/100/150/200 + 직접 입력)
  → 맨 아래 「비활성화 · 현장 삭제(기록 없을 때만)」 글자 + 「변경 저장」. 기억된 기기는 조직 전체 목록이라 표 아래로.
- **확인 창**: QR 다시 발급(예전 QR 즉시 못 씀) · 현장 삭제 · 조직 삭제는 「그대로 두기 / 실행」 확인 창
  (`SettingsConfirm`). 비활성화는 되돌릴 수 있어 바로 실행.
- **칸 확인**: 위도(-90~90) · 경도(-180~180) · 반경(1m 이상 정수)은 칸을 벗어날 때 확인해 칸 아래에 빨간 한 줄
  (`SiteGeoFields`). 서버 검사는 그대로.
- **조직 설정**: 표(조직 + 슬러그 · 멤버 · 만든 날, 활성 아닌 조직은 슬러그 옆에 상태) + 패널(이름 칸 · 슬러그 ·
  멤버 · 「변경 저장」, 멤버 0명일 때만 「조직 삭제」). 「+ 새 조직」(`?org=new`)은 같은 패널 자리에 만들기 폼
  (이름 · 슬러그 — 비우면 이름으로, 나중에 못 바꿈 · 「나를 이 조직의 오너로 추가」).
- CSS 는 `settings-white.css`(`.stw-*`) 하나 — 옛 `settings-console.css` 는 지웠다.

### 설정 — 다듬기 (2026-11-12, 시안 PayNew · SiteNew · OrgNew)

위 화이트 리디자인을 한 번 더 다듬었다(화면 동작 · 서버 액션 · 권한은 그대로).

- **공통**: 세 탭 모두 머리 제목은 「설정」(`admin.settings.settingsTitle`), 탭 이름은 한 줄 「조직 설정 · 개발자」(작은 「개발자 전용」 꼬리표 없앰).
  패널의 저장 단추는 보통 너비로 패널 맨 아래 오른쪽, 위에 0.5px 구분선(`.stw-foot`). 아이콘 단추(`.stw-icon`)는 이름을 `aria-label` 로(사전).
- **급여**: 최대 1200px · 왼쪽 정렬, 섹션 사이 0.5px 선 · 제목 15px. 지급일은 「매월 [10] 일」 한 줄 — 자동 저장(칸을 벗어나면)이 서버에서
  확인되면 칸 옆 「✓ 저장됨」(이 칸만 토스트 대신). 「결재 순서」는 「1 · 전무 → 2 · 사장」 두 드롭다운 나란히(같은 사람 두 번 금지 안내).
  오른쪽은 다음 지급일 크게(「다음 지급 · 11월분」 · 「12월 10일 목요일」 · 「오늘부터 N일 뒤」) + 「그다음 지급일」 11줄(40px).
  옮긴 날은 보라 글자 없이 오른쪽 회색 이유(「10일이 일요일」). **다음 지급은 도쿄 오늘 기준** — 지난달분이 이번 달에 아직 안 나갔으면(지급일 당일 포함)
  그것부터 센다(`upcomingPaydaysFrom` · `daysBetweenKeys`, `src/lib/payroll-settings-rules.ts`).
  일본 서식 글꼴은 페이지 범위 `.stwp-jp` — 맨 `.jp` 는 연차 서류 A4 종이 규칙(`admin-console.css`)과 부딪혀 결재 칸이 A4 종이로 그려졌다(고침).
- **출퇴근 현장**: 위 한 줄 「현장 N곳 · QR 없음 N」(빨간 글자는 숫자 줄만, 링크 QR 이 틀리면 「QR 조치 필요 N」), 「전체 인쇄」는 프린터 아이콘, 「새 현장」 보라 단추.
  줄은 이름만(인쇄 이름은 현장 이름과 다를 때만 아래 줄 — `distinctPrintName`), 건물 없으면 회색 「—」, QR 없으면 빨간 「없음」.
  기억된 기기는 「기억된 기기 N대」 + 짧은 설명 + 비었을 때 회색 면(#F7F7F9) 가운데 글자.
  패널 머리는 「활성 · QR 없음」 + 이름 + (QR 준비됨이면) 오른쪽 위 프린터 아이콘(그 현장 인쇄). QR 이 없으면 회색 한 줄 + 진한 「QR 만들기」(같은 발급 액션),
  있으면 기존 QR 그림 · 상태 · 발급일 · 「QR 다시 발급」. 칸: 현장 이름 · 「QR 종이에 찍힐 이름 (영문)」(빈칸 안내 「비우면 현장 이름」) →
  「위치」: 건물 → 좌표 한 줄 「35.6938, 139.7034」 + 「좌표 고치기」(누르면 위도 · 경도 칸이 펼쳐짐, 비었거나 틀린 좌표면 처음부터 펼침) + 「지도에서 보기 ↗」
  → 허용 반경 한 줄 「50m · 100m · 150m · 200m · 직접」(직접 → m 칸). 맨 아래 왼쪽 회색 「비활성화」 · 오른쪽 「저장」, 삭제 못 하는 이유는 작은 회색 줄.
- **조직 설정**: 줄은 검은 네모 아바타 + 이름, 지금 조직 아래 회색 「지금 보고 있는 조직」(슬러그는 패널로), 멤버 · 만든 날 오른쪽 정렬.
  패널 머리 「활성 · YYYY.MM.DD에 만듦」 + 이름 + 오른쪽 위 빨간 휴지통(멤버가 있으면 꺼짐, 이유는 aria-label). 이름 칸 → 「주소 이름」(슬러그, 고정폭 + 복사 아이콘)
  · 「멤버 N명」 + 「사용자 관리로」(`/admin/users`) → 회색 안내(멤버 0명이어야 삭제) → 「저장」.

### 설정 — unslop 다듬기 (2026-11-20, 사용자 「구현시작하자」 · 추천안 5개)

화면 구성 · 색 · 글꼴 · 서버 액션 · 권한 · 급여 계산은 그대로. 바꾼 것만:

- **굵기 · 숫자**: 제목 · 아바타 굵기 600(700/800 없음), 다음 지급일 큰 날짜 26px/600. 목록 · 이력 · 연도 · 오른쪽 지급일 줄은 `tabular-nums`.
- **누르는 크기**: 아이콘 단추 40px, 고르기 단추 36px · 가로로 꽉 찬 반경 고르기(`.stw-seg.is-full`) 40px, 입력 칸 · 드롭다운 · 반경 직접 · 지급일 · 요율 칸 44px / 둥글기 12px.
  고르기 알약은 `transform` 으로만 움직인다(너비 전환 없음 — 칸 너비가 같다). 줄마다 등장 애니메이션은 껐다(자주 보는 목록).
- **색 토큰**: 생 `#7a52e6` → `var(--primary)` · 눌림 `--primary-hover` · 고리 `--primary-ring`, 옅은 줄 `#f3f3f6` → `var(--separator)`.
  입력 칸 초점은 고리 하나만 — 칸의 `:focus` 테두리(`--primary`) + 3px 옅은 고리, 브라우저 외곽선은 겹치지 않게 끈다. 단추 · 링크는 키보드 `:focus-visible` 2px 고리.
- **날짜**: QR 발급일 · 지난 QR 이력 · 기억된 기기(마지막 사용 · 만료) · 조직 만든 날 모두 도쿄 기준 「2026.11.20」(`dotDateOfIso`, 사용자 관리와 같은 표기).
- **문구**(설정 사전만): 「QR 다시 발급」 · 「지난 QR」 · 「마지막 사용」 · 기기 「해제」(설명 · 결과 문구도 해제로), 한 문장 안내의 끝 마침표 없앰,
  조직 삭제 확인 본문 「되돌릴 수 없어요」, 비활성 · 삭제 불가 안내는 「~요」 말투. 분실물 「폐기됨」은 그대로.
- **위험 동작 색**: 기억된 기기 목록의 「해제」 글 단추는 먹색(#3a3746) — 빨강은 확인 창의 실행 단추에만.
- **확인 창**: 실행 단추가 기다리는 동안 「지우는 중 · 해제하는 중 · 발급하는 중」(`SettingsConfirm` 의 `pendingLabel`, `confirmOkLabel` — `src/lib/settings-display.ts`),
  `disabled` + `aria-busy` 는 그대로. 확인 창 · 삭제 막기 · 결재 순서 · 마지막 소유자 막기 동작은 그대로.
- **급여 저장 표시**: 위쪽 빨간 알림 줄 · 저장 토스트를 없애고, 칸마다 옆에 「✓ 저장됨」(회사 이름 · 지급일 · 결재 순서 · 연도별 요율).
  오류는 그 칸 바로 아래 한 줄(`role="alert"`, 칸에 `aria-describedby` · 입력 칸은 `aria-invalid`). 계산 · 값 · 반올림 · 검사 규칙은 그대로.
  **칸마다 저장 상태 따로**(회사 이름 · 지급일 · 결재 1 · 결재 2 · 해마다 요율 — `SaveState` · `beginSave` · `touchSave` · `settleSaveResponse`, `src/lib/settings-display.ts`):
  서버 응답이 ok 면 낡은 응답이어도 그 칸의 「서버가 확인한 값」을 보낸 값으로 바꾸고, 「저장됨」 · 오류는 그 칸의 **마지막 요청 응답만** 바꾼다
  (칸을 다시 고치기 시작하면 기다리던 응답의 표시는 버림). 늦은 성공으로 서버 값이 화면과 달라졌는데 칸이 편집 중이 아니면 회사 이름 · 지급일은
  **화면 값을 다시 저장**(`needsResave`)하고, 결재 순서는 더 새 요청이 없을 때 **서버가 확인한 값으로 되돌린다**(`pickedValueAfter` — 실패 · 낡은 실패 포함).
  요율 저장 성공은 그해 편집 칸만 닫는다(그사이 연 다른 해는 그대로). 오류는 그 칸을 고치거나 다시 저장에 성공할 때까지 남고,
  「저장됨」은 칸마다 3초 뒤 사라진다(움직임 줄이기 설정이면 등장 애니메이션 없음). 「저장됨」은 칸 이름 밖 `role="status"` 로 읽힌다.
  오류 칸(빨간 테두리)에 초점이 가면 빨강은 두고 2px `--primary` 외곽선. 지급일 범위 오류는 칠 때 바로 사라진다(요율과 같게).
  요율 오류는 **그해 줄 바로 아래**(`role="alert"`, 편집이 닫힌 줄도 — 응답 전에 다른 해를 열거나 취소해도 실패가 보임). 그 해를 「수정」으로 다시 열면 지난 서버 오류는 지운다(`dismissError`).
  지급일은 1~28 이 아닌 글자를 다시 저장하지 않는다(`isValidPayDay` · `shouldResavePayDay`). 화면을 떠난 뒤 온 응답은 3초 타이머를 만들지 않는다.
- **확인 창 정렬**: 확인 창이 표의 오른쪽 칸 안에 그려져도 글은 왼쪽 정렬(`.stw-modal { text-align: start }`).
- **내 계정 줄**: 라벨은 꺾지 않고 값이 줄어들며 말줄임(라벨이 데이터라 아주 길면 72% 에서 말줄임) — 문서 17.
- **조직 설정 처음 선택**: `?org` 가 없으면 **지금 보고 있는 조직**, 그 조직이 목록에 없을 때만 첫 조직(`pickSettingsOrganization`).
  주소 이름(슬러그)이 비어 있으면(앱 밖 SQL · 시드로 만든 조직만 가능) 「—」 대신 「정하지 않음」.
- 내 계정 화면(`/account`)도 같은 굵기 600 · 생년월일 「1995.03.07」 — 문서 17.

### Home Top Priority Blocks

최상단 우선 정보는 아래 4묶음이다.

- 진행 중 청소
- 미처리 정비 / 분실물 / 주문
- 이상 근태 / 정정 요청
- 중요 공지 / 오늘 할 일

### Home Should Also Include

- 오늘 체크인 / 체크아웃 현황
- 예약/객실 운영 경고
- 새 알림
- 컴플레인/버그 리포트 요약
- 조직 전환 상태
- 전역 검색 진입

## Global Dashboard UX

### Global Search

대시보드 상단 전역 검색은 1차 필수다.

검색 대상:

- 사용자
- 건물 / 객실
- 예약
- 정비
- 분실물
- 주문
- 할 일
- 게시판 / 공지 / 제안함 / 버그 리포트
- 컴플레인

### Organization Switcher

하나의 계정이 여러 조직을 다룰 수 있으므로 대시보드 상단 조직 전환기를 둔다.

### Notification Center

알림 센터는 1차 포함이다.

- 벨 아이콘
- 읽음/안읽음
- 중요 알림 우선 표시
- 해당 상세 화면 deep link

**종 팝오버 — 화이트 리디자인(2026-10-15, 시안 NotifPop-PC · `src/components/admin/notification-bell.tsx`):**
위 막대의 종을 누르면 오른쪽 위를 기준으로 커지며(.96 → 1 + 페이드 160ms) 400px 팝오버가 열린다. Esc · 바깥 클릭으로 닫힘,
종의 안 읽은 수 배지는 그대로. 머리 「알림 · 안 읽음 N · 모두 읽음」(모두 읽음을 누르면 점이 위에서부터 차례로 사라짐), 줄은
모바일 알림 화면과 **같은 줄 모양**(`NotificationRowBody` — 짧은 제목 · 대상 · 시각 · 어디서 · 안 읽음 점, 같은 날 같은
종류는 묶어서 「N개 더」로 펼침 — 최근 20건을 묶어 6줄까지), 아래 「알림 전체 보기」(N2.5, 2026-12-11 — `/admin/notifications`, 화살표 없음).
줄을 누르면 그 알림의 **대시보드 주소**로 간다(읽음 처리는 하지 않는다 — 예전과 같음). 저장된 주소가 모바일 경로여도
`resolveAdminNotificationHref()`(`src/lib/notifications/admin-href.ts`)가 대시보드 주소로 바꾸고, 대시보드에 같은 화면이 없으면
`/admin/notifications?id=<id>`(알림 화면에서 그 줄을 펼쳐 둔 채로)로 간다. **종은 모바일 화면으로 넘어가지 않는다.** 줄 글자는 서버 액션 `getAdminNotifications`
가 로그인한 사람의 언어로 만든다(`src/lib/notifications/brief.ts`). 규칙 전체: `14-notification-design.md` 「알림 화면 — 화이트 리디자인」.

**알림 화면 `/admin/notifications` (N2.5, 2026-12-11 — 시안 캔버스 QGauDd9AK3PMmnL8uuzDzU, 커밋 전):**
대시보드 전용 알림 목록. `src/app/admin/notifications/page.tsx` · `src/components/admin/notifications/admin-notifications-console.tsx`.
- 서버에서 세션 · 회사 확인(`requireAdminPageSession`) 뒤 내 알림만 읽는다(받는 사람 = 나 · 회사 = 지금 회사 · 꺼진 기능 알림 제외). 최근 100건, 넘으면 아래에 안내 줄.
- 위 줄(N4, 2026-12-14 바꿈): 탭 「전체 N · 긴급 N · 따라가는 것」(`AdminSectionTabs`, 주소 `?tab=all|urgent|following`, 기본 전체 — N 은 안 읽음 수, 탭에만) · 종류 고르기(`AdmDropdown` — 전체 · 업무 · 공지 · 게시판 · 근태, 주소 `?type=`) · 「이게 뭐예요?」(펼침 안내) · 「모두 읽음」(조용한 글자 버튼) · 톱니(→ `/admin/settings/notifications`, 대시보드 설정으로만). **예전 `?filter=unread` 는 없앴다**(그 주소로 오면 전체 탭).
- 오른쪽 칸 「기능별」: 지금 목록의 줄을 여는 곳별로 센다(급한 알림은 「긴급」 하나로 맨 위, 0 개는 뺌) + 「회사에서 켠 기능만 보여요」. 「따라가는 것」 탭은 따라가는 사람 · 건물 · 예약 · 수리 요청 목록, 줄마다 「그만」.
- 급한 알림 줄(빨간 점 + 「긴급」 #c4364b)을 누르면 긴급 카드(가운데 카드 — 무슨 일 → 「내가 맡을게요」 → 남은 시간 · 「자세히」 지금 · 다음 · 그다음). 맡기는 공용 `acknowledgeNotificationIncident`. 카드는 모바일과 같은 `urgent-incident-sheet.tsx`(공용 `BottomSheet` 의 태블릿 모양)라 **창 높이가 600px 미만이면 아래 시트로 뜬다** — 대시보드 공용 가운데 모달(`admin/shared`)에는 이 모양이 없어 그대로 둔다. 맡은 시각은 회사 시간대. 「따라가는 것」 탭의 건물 줄은 숙소 설정의 그 건물로 연다(`/admin/settings/properties?b=<건물 키>`).
- 줄은 종 · 모바일과 **같은 줄 모양**(`NotificationRowBody`)에 오른쪽 「여는 곳」(할 일 · 공지 · 수리 · 발주 · 근태 · 직원 · 직원 서류 · 셀프 체크인 · 대시보드 / 「여기서 펼침」)을 붙인다. 묶음(「N개 더」)은 쓰지 않고 한 건씩.
- 줄을 누르면 읽음으로 바꾸고(낙관적, 실패하면 되돌리고 알림) — 대시보드 주소가 있으면 그 화면으로, 없으면(문의 · 버그 · 제안함 · 게시판 등) 줄 아래에 전체 문장 · 날짜 시각을 펼친다(`aria-expanded`). `?id=<id>` 로 오면 그 줄을 옅은 보라로 펼쳐 두고, 목록 밖이면 그 한 건을 맨 위에 붙인다(내 알림이 아니면 「찾을 수 없음」 안내).
- 「모두 읽음」은 확인 창 없이 바로 하고 「실행 취소」 토스트(`AdminUndoToast`) — 취소하면 그때 읽음이 된 알림만 다시 안 읽음으로.
- 빈 상태(안 읽음 없음 · 알림 없음 · 이 종류 없음) · 불러오기 실패(「다시 시도」) · 로딩(`admin/loading` 재사용). 누름 칸 40px 이상, 문구는 `admin.notificationsPage`(ko · ja · en).
- 새로 받는 주소: 발주 `/admin/orders?order=<id>`(그 발주를 펼친 채로 — 목록에 있을 때만) · 불만 `/admin/complaints?view=manual&new=1&reservationId=<id>`(접수 패널 열기, 쓰기 권한 있을 때만). 전체 대응표: `14-notification-design.md` 「대시보드 알림 주소」.
- 읽음 · 안 읽음 · 모두 읽음 서버 액션은 모바일 · 대시보드 공용 `src/actions/notifications.ts`(예전 `src/app/mobile/notifications/actions.ts` 를 옮김 — 범위 · 검사 · 쿼리는 세션을 받는 `src/lib/notifications/inbox-core.ts`).

**PC 토스트 (N4, 2026-12-14 — 커밋 전, `src/components/admin/notification-toasts.tsx` · 규칙 `src/lib/notifications/admin-toasts.ts`):**
종이 알림을 다시 받을 때(실시간 감시) **새로 생긴 안 읽은 알림만** 오른쪽 아래(380px, body 포털)에 띄운다 — 화면을 처음 열 때 받은 알림 · 「모두 읽음」 뒤 받은 줄은 띄우지 않는다.
- 일반: `role="status"`, 5초 뒤 사라짐(마우스를 올리면 기다림), 누르면 그 알림을 대시보드 안에서 연다(대시보드 주소 또는 `/admin/notifications?id=`). 닫기 X(i18n 라벨).
- 긴급(열린 사건): 누를 때까지 남음. 「무슨 일」만 `role="alert"`(1초마다 바뀌는 남은 시간은 읽어 주는 곳 밖) · 「내가 맡을게요」 · 「자세히」 + 남은 시간. 맡으면(나 또는 다른 사람) 초록 줄 「OO님이 맡음 · 2초 뒤 사라져요」 뒤 2초에 사라짐 — 종이 다시 읽을 때마다 떠 있는 토스트의 사건 상태를 새 상태로 맞추므로, 다른 사람이 맡아도 그 줄로 바뀐다(이름이 없으면 「누군가 맡음」). 종 읽기가 실패하면 토스트 기준을 만들지 않는다(다음 성공 때 한꺼번에 뜨지 않게). 긴급이 떠 있으면 일반은 글자색 · 그림자만 낮춘다(대비 유지).
- 한 번에 4개까지 — 넘치면 오래된 일반부터 뺀다(긴급은 남김). 새 것이 아래, 오른쪽에서 16px · 0.18s 들어옴, 움직임 줄이기면 투명도만. 모바일 화면 링크 없음.

### List / Detail Pattern

핵심 목록 화면은 아래 패턴을 기본으로 한다.

- 목록
- 우측 상세 패널
- 필요 시 전체 상세 페이지

즉 기본은 빠른 패널 검토이고, 긴 편집/복잡한 기록은 전체 페이지로 확장한다.

### Batch Actions

일괄 처리는 1차 필수가 아니다.

- 1차는 단건 실행/수정/검토 흐름 완성
- 2차에서 모듈별 일괄 처리 확장

### Real-Time Refresh

핵심 운영 모듈만 자동 갱신한다.

1차 자동 갱신 포함:

- 진행 중 청소
- 이상 근태 / 정정 요청
- 미처리 정비 / 분실물 / 주문
- 알림 센터
- 오늘 할 일
- 예약 / 체크인 / 체크아웃 현황

예약 현황(대시보드 홈 「예약 · 체크인 / 체크아웃」)은 **건물별로 묶는다**(2026-10-22). 건물 머리줄에 건물 이름과
「체크인 N · 체크아웃 N」, 그 아래 줄은 객실 · 손님 · 채널 · 체크인/체크아웃. 건물 순서는 판매 캘린더 운영 순서
(`CALENDAR_BUILDING_ORDER`), 건물 안은 객실 번호순. 모바일 홈 체크인 · 체크아웃 시트와 같은 규칙
(`groupByBuilding`, `src/lib/home-reservation-groups.ts`).

**2026-10-28 바뀜(시안 https://claude.ai/artifact/18tu6HCknfViQM3piKm7mZ, 사용자 「추천대로」)** — 하루 46줄(체크인 23 · 체크아웃 23)이
오른쪽 7칸에 두 줄 높이로 쌓여 스크롤이 길었다(약 3,000px). 이제:

- **방 하나 한 줄**: 「객실 · 체크아웃 손님 · 체크인 손님」(`pairByRoom`, 같은 건물 · 같은 객실을 짝짓는다 — 그날 18개 방이 나가고 들어옴).
  없는 쪽은 「—」. 채널은 이름 앞 색 점(Airbnb #FF385C · Booking.com #003B95 · 직접 #8B8898 · 그 밖 #D9D7E0) + 아래 범례, 마우스를 올리면 출처 글자.
  같은 날 나가고 들어오는 방은 색으로 따로 칠하지 않는다 — 두 칸이 다 차 있는 것으로 보이고, 구역 머리줄 숫자로 센다.
- **구역을 전체 폭으로**: 「오늘 체크인 · 체크아웃」 구역 머리줄에 「체크인 N · 체크아웃 N · 같은 날 나가고 들어옴 N」 + 「전체 보기 →」.
  건물 묶음은 여러 단(CSS `columns`, 한 단 최소 360px — 1440 은 3단 · 1280 은 2단), 묶음은 단을 넘어 쪼개지지 않는다. 세로선 없음.
- **오늘 할 일은 왼쪽 칸**(2026-11-13 — 예전엔 오른쪽 큐 아래): 진행 중 청소 바로 아래(위 여백 28px). **바로 체크된다**(같은 날 사용자 지적 — 예전엔 체크 칸 모양만 그린 표시용이었다):
  누르면 화면이 먼저 바뀌고 할 일 콘솔과 같은 `toggleConsoleComplete`(반복 할 일은 오늘 회차)로 저장, 성공하면 「「제목」 완료 · 실행 취소」
  토스트(공용 `AdminUndoToast`), 실패하면 되돌리고 「저장하지 못했어요」(`src/components/admin/dashboard-todos.tsx`, 문구 `todo*` ko/ja/en).
- 방이 하나뿐인 건물(오쿠보 등)은 객실 표시가 비어 오므로 객실 칸에 건물 이름을 쓴다(같은 날 지적 — 빈칸으로 보였다).
- 실시간 새 줄은 보라로 한 번 물든다(`LiveWash`). 묶음이 단을 넘나들어 예전의 「위에서 끼어드는」 움직임(`move`)은 뺐다.
- 모바일 홈은 아직 예전 방식(체크인 · 체크아웃 따로) — 다음 순서로 따로 시안.

나머지는 수동 새로고침 또는 재진입 기준으로 처리해도 된다.

## Foundational First Screens

대시보드 디자인은 아래 2개 화면부터 시작한다.

1. 로그인 화면
2. 홈 화면

이 두 화면이 대시보드 전체의 첫 인상, 톤, 구조, 정보 우선순위를 결정한다.

### Why These Two First

- 로그인 화면은 데스크톱 대시보드의 진입 규칙을 고정한다
- 홈 화면은 대시보드 전체 IA 와 운영 철학을 고정한다
- 이후 기능 화면은 홈에서 무엇을 먼저 보여주는지에 따라 구조가 정해진다

## Admin Login Screen

### Purpose

관리자 대시보드 로그인 화면은 데스크톱 사용자가 Foldy 운영 콘솔로 진입하는 첫 화면이다.

이 화면은:

- 하나의 계정 체계
- 데스크톱 우선 진입
- 운영 제품다운 신뢰감
- 다국어 지원
- 로그인 이후 정확한 표면 진입

을 동시에 보여줘야 한다.

### Core Rules

- 루트 데스크톱 진입은 로그인 화면으로 들어간다
- 모바일/태블릿은 대시보드 로그인 화면을 기본 표면으로 보지 않는다
- 로그인 성공 후에는 온보딩/권한/조직 상태를 반영해 다음 표면으로 이동한다
- 같은 계정 체계로 모바일 앱과 대시보드를 함께 사용한다
- 대시보드와 모바일 중 하나를 고르는 랜딩 화면은 두지 않는다

### 대시보드 전용 가입 화면 (2026-10-01)

PC 에서 가입하면 `/onboarding` 이 **모바일 마법사가 아니라 한 화면 폼**을 그린다
(`src/app/onboarding/desktop-onboarding.tsx` · `desktop-onboarding.css`). Claude Design
「PC 회원가입 전후 비교」의 2a 안이다.

- **분리 규칙:** 기기 표면(`getDeviceSurfaceFromHeaders`)이 `desktop` 일 때만 PC 화면이다. 모바일 · 판별 불가는
  기존 `onboarding-wizard.tsx` 그대로 — 두 화면은 컴포넌트 · CSS 를 공유하지 않는다. 서버 액션
  (`submitOnboardingProfile` · `joinWithInviteCode` · `previewInviteCode`)과 검증 규칙만 같이 쓴다.
- **레이아웃:** 로그인과 같은 split(왼쪽 에스프레소 브랜드 패널 + 오른쪽 폼, `.authx` 토큰). 브랜드 패널에
  단계(계정 만들기 ✓ → 프로필 · 팀 참여 → 시작하기). 좁은 폭(≤1080px)은 브랜드 패널을 숨기고 폼을 1단으로.
- **기본 정보(한 화면, 2단 그리드):** 이름 · 생년월일(YYYY / MM / DD 키보드 입력, 다 차면 다음 칸, 빈 칸에서
  Backspace 는 앞 칸, 만 14세 이상 · 실제 날짜 검사) · 성별(세그먼트) · 휴대폰 번호(국가번호는 **입력칸 아래 검색
  드롭다운** — ↑↓ · Enter · Esc, 하단 시트 없음).
- **팀 참여:** 초대코드 + 「팀 확인」 → 조직 · 역할 카드. 확인 안 하고 제출하면 Enter 한 번에 확인까지 한다.
  「코드 없이 나중에 입력」은 프로필 단계에서만(저장 후 `/onboarding` 의 초대코드 화면으로).
  프로필이 이미 있는 경우(`needs_membership` · 재가입)는 초대코드 칸만 보인다.
- **제출:** 폼 바로 아래 버튼 · Enter(키 표시는 두지 않는다). 주 버튼은 로그인 「이메일로 계속하기」와 같은 그라디언트 ·
  50px · 14.5px/800, 「코드 없이 나중에 입력」은 로그인 「이메일로 가입」 링크와 같은 남색 800. 빈 필수 칸은 제출을 누른 뒤에만
  빨갛게. 전화번호 중복은 그 칸 아래에.
  성공하면 같은 화면에서 완료 안내 → 「업무 시작하기」.
- 문구: `onboarding.desktop` (ko/ja/en) + 기존 `onboarding.steps` · `joinFlow` · `review` · `success` 재사용.

### Required Login States

디자인은 아래 상태를 수용할 수 있어야 한다.

- 기본 로그인 진입
- 이메일 로그인
- 이메일 회원가입
- 비밀번호 재설정 요청
- 새 비밀번호 설정
- 확인 메일 발송 완료
- 비밀번호 변경 완료
- 계정/멤버십 차단 상태

즉, 로그인 화면은 한 장의 정적 화면이 아니라 인증 상태를 담는 공통 프레임이다.

### Required Elements

- Foldy 브랜드 영역
- 운영 콘솔이라는 정체성을 보여주는 짧은 설명
- Google 로그인 진입
- 이메일 로그인 진입
- 언어 선택
- 오류/상태 메시지 배너 영역
- 비밀번호 재설정 진입
- 계정 차단/제거/비활성 상태 대응 영역

### Product Tone

로그인 화면은 일반 소비자용 마케팅 랜딩처럼 보이면 안 된다.

원하는 인상:

- 안정적
- 신뢰 가능
- 조용하지만 고급스러움
- 실무 제품답게 명확함
- 모바일과 같은 브랜드 감성

### Layout Direction

디자인 자유도는 열어두되, 아래 원칙은 유지한다.

- 데스크톱 폭을 전제로 한 구조
- 브랜드/설명 영역과 인증 영역의 시각적 위계 분리
- 인증 폼은 한눈에 읽히고 빠르게 입력 가능해야 함
- 언어 변경과 상태 메시지가 폼을 방해하지 않아야 함
- “처음 진입하는 관리자/사무실 사용자” 에게 불안감을 주지 않아야 함

### UX Notes For Design

- 대시보드 로그인 화면에서 모바일 앱 선택 버튼은 두지 않는다
- 하지만 데스크톱 관리자도 같은 계정으로 모바일 앱을 쓴다는 느낌은 줄 수 있다
- 보안/조직 운영 제품이라는 인상을 주는 보조 카피나 아이콘은 허용된다
- 입력량보다 상태 가독성이 더 중요하다

### What The Login Screen Is Not

- 제품 소개 랜딩 페이지
- 마케팅 사이트
- 대시보드/모바일 선택 페이지
- 복잡한 온보딩 설명 페이지

## Dashboard Home Screen

- 위 제목(2026-10-15): 「오늘의 운영 현황」 대신 상황별 인사말(시간대 · 월요일 · 월말에 맞는 묶음 안에서 랜덤, 예 「좋은 오후예요, {이름} 님」). 규칙 · 문구는 `docs/design/05-white-redesign.md` → 상황별 인사말, 문구 원본 `src/lib/greetings.ts`.

> **공용 프리미티브 화이트 리디자인(2026-10-13, 청소 화면과 함께):** 필터 줄의 작은 드롭다운(`AdmDropdown size="sm"`)은 상자 없는 글자 버튼
> (「전체 건물 ⌄」, 메뉴는 버튼보다 넓게), 오른쪽 상세 패널은 테두리 · 구분선 없는 흰 면 · 제목 Geist 굵게 · 키-값 줄 선 없음 · 아래 버튼 꽉 찬 보라 / 옅은 회색.
> 폼 안의 기본 크기 드롭다운은 그대로 테두리 칸이다. CSS: `admin-console.css` 맨 아래 「공용 오른쪽 상세 패널」.

> **대시보드 홈 다듬기(2026-11-13, 시안 https://claude.ai/artifact/KWU2drTT9xLhqxDxid8Qyj — 사용자 승인. 색 · 글꼴 · 「오늘의 건물」 지도 카드는 그대로)**:
> - 제목: 인사말(`GreetingLine`) 대신 도쿄 오늘 날짜(ko 「11월 13일 목요일」 · en 「Thursday, November 13」 · ja 「11月13日(木)」). 위 작은 줄(조직 · 역할)은 그대로. 모바일 홈 인사말은 그대로.
> - 숫자 줄: 「투숙 중인 방 25 / 33」 + 「오늘 가동률 76%」(예전 재실 객실 · 점유율), 체크인 칸 아래 「같은 날 나가고 들어옴 N」(0 이면 빈 자리), 단위(실 · 건) 숫자에서 뺌(en 「33rooms」 붙던 버그), 미처리 요청 설명은 짧은 종류 이름(`kind*Short` — en 「Maint 3 · Lost 2 · Orders 2」). 큰 숫자 굵기 600, 링크에 키보드 초점 링 + 누르면 살짝 작아짐.
> - 일별 막대 눈금은 `niceMax`(`src/lib/chart-scale.ts` — 1 · 1.5 · 2 · 2.5 · 3 · 4 · 5 · 6 · 7 · 8 · 10, 테스트 있음) — 최대 막대 ¥600,000 대는 ¥700,000. 월 막대는 눈금이 없어 이 함수를 쓰지 않고 가장 큰 달이 칸의 86% 까지 찬다. 월 막대 폭은 칸의 60%(40~160px), 칸 사이 틈 없이 밑줄 한 줄(2026-11-13 사용자 지적 — 72px 고정 · 끊긴 밑줄이라 넓은 화면에서 가늘고 비어 보였다). 구역 제목 옆 「운영 관리자만 보여요」 문장은 자물쇠 아이콘(툴팁 · `aria-label`).
> - 최근 6개월: 월 매출 막대 + 월 가동률 선 → 전체 폭 막대 하나. 이번 달만 실적(진보라, 아래 = `actualToDate`) + 예약 확정(옅은 보라, 위), 지난 달은 전부 실적. 고른 달(`?ym=`)과 상관없이 이번 달이 6개월 안에 있으면 늘 이번 달 1일~오늘 실적(요약의 `thisMonthActual`) + 나머지 예약 확정으로 쌓고, 이번 달 이후 달은 통째로 예약 확정 색, 이전 달은 실적 색(`splitMonthRevenue`, `src/lib/chart-scale.ts`, 테스트 3경우). 막대 `aria-label` 은 달마다 「매출 · 가동률」. 가동률 건물 목록 이름 칸 132px.
> - 구역 이름: 「즉시 처리해야 하는 큐」 → 「지금 처리할 일」(합계 숫자 뺌), 오른쪽 「즉시 처리 큐」 → 「요청」 + 숫자만. 요청 줄: 위치 꼬리 「-」 생략, 날짜는 도쿄 기준 「오늘 09:12」 · 「어제」 · 「11/10」(`formatRequestDate`, `src/lib/dashboard-format.ts`, 도쿄 자정 경계 테스트). 채널 범례는 「오늘 체크인 · 체크아웃」 머리줄 오른쪽으로.
> - 진행 중 청소: 유형이 키(`checkout`) 그대로 보이던 버그 → 사전 문구(「체크아웃 청소」, 카드와 오른쪽 패널 모두 `resolveCleaningTaskLabel`), 방 칸은 위 방 번호(mono) · 아래 건물 이름(방 하나 건물은 건물 이름만), 경과는 짧게 「34분」, 시작 시각 24시간. 「실시간」 점은 지도 카드와 같은 초록.
> - 모션(대시보드 홈 CSS만): 막대 · 월 막대 · 점의 튀는 스프링 → `cubic-bezier(.23, 1, .32, 1)`, 처음 그리기 전체 약 1초 안(막대 차례 10ms · 건물 막대 40ms), 무한 반복 제거(선 그래프 점 숨 · 고리 끝 빛 — 「실시간」 초록 점 맥박만 지도 카드와 같게 남음). RollNumber · 새 줄 보라 물들기 · 할 일 체크 · 막대 hover 말풍선 유지, `prefers-reduced-motion` 은 새 클래스 목록으로.
> - 간격 4px 격자 · 굵기 600 까지 · 색은 콘솔 토큰.
>
> **화이트 리디자인(2026-10-09, 확정 시안 그대로 — 사용자 결정)**: 상자 없는 한 장.
> - **운영 관리자(`canAccessOpsAdmin`)**: 숫자 줄 5칸(재실 · 체크인 · 체크아웃 · 진행 중 청소 · 미처리 요청) → **매출 · 가동률**(공용 `AdminMonthPicker` `?ym=` —
>   이번 달 매출 = 지난 날 실적 + 남은 날 예약 확정, 「N일까지 실적 · 전월 같은 기간 대비 %」, 날짜별 막대(실적 진한 보라 · 예약 확정 옅은 보라 · 오늘 테두리),
>   가동률 링 + 건물별 막대, 「매출 보기 · 가동률 보기」) → **최근 6개월**(막대 하나 — 막대 위 정확한 엔 · 아래 달 + 「가동률 N%」, 이번 달만 실적 + 예약 확정 쌓기. 예전 월 가동률 선 그래프는 없앴다). 숫자는 매출 화면과 같은 요약기
>   (`getDashboardOpsSummary` in `src/lib/ops-revenue-server.ts` — 기본 제외 건물 빼고 합). 실패해도 홈은 열린다.
>   **읽기(2026-10-19 속도, 숫자 그대로)**: 날짜별 막대용 그 달 예약 읽기는 요약기와 동시에 시작하고, 요약기의 「1일 ~ 오늘」 조각도 그 읽기로
>   계산한다(회귀 테스트 `ops-revenue-shared-window.test.ts`). 숫자 줄의 재실 · 체크인 · 체크아웃은 「오늘의 건물」 지도가 이미 읽은 예약
>   (체크인 ≤ 오늘 ≤ 체크아웃)에서 센다 — 같은 날 예약을 건수용 · 재실용으로 두 번 더 읽지 않는다(지도 읽기가 실패하면 그 셋은 0). 홈은 예약
>   신호만 받아 다시 읽는다(`Beds24LiveRefresh kinds={["reservations"]}`).
> - 그 아래에 **모든 관리자 공통** 구역: 지금 처리할 일(왼쪽 진행 중 청소 + 그 아래 오늘 할 일 · 오른쪽 요청 5개 + 「N건 더 보기」, 2026-11-13) → 오늘 체크인 · 체크아웃(전체 폭). 운영 관리자는 매출 · 가동률 · 최근 6개월 **아래에** 이것까지 전부 보고(2026-10-13 사용자 결정),
>   그 밖의 관리자는 매출 · 가동률 구역 없이 숫자 줄 → 큐 → 할 일 · 예약만 본다.
> - **「오늘의 건물」 지도 카드(2026-10-16, 시안 Motion-D-MapDash-PC — 사용자 결정 「이대로 구현」)**: (0-D ② 2026-12-07: 건물 자리 · 순서는 설정 › 숙소 정보 데이터 — 좌표 있는 활성 건물만, 하나라도 신주쿠 판 밖이면 카드가 빠진다. 문서 15 「건물 지도」.) 매출 · 가동률 · 최근 6개월(운영 관리자가 아니면 숫자 줄)
>   **바로 아래, 큐 위**에 더했다. 위의 구역은 하나도 빼지 않는다(사용자: 「매출 · 가동률이 없어지면 안 돼」).
>   - 지도: 예약 캘린더 건물 고르기와 **같은 모형 지도**(`BuildingMap` — 블록 벌리기 · 오쿠보A·B 맞붙임 · 처음 장면 탭마다 한 번 · 그 뒤 짧게)를
>     높이 640px · 반경 28px · 테두리 없는 옅은 보라 카드에 그린다. 블록은 1.4배(`blockScale`), 오른쪽 패널 자리만큼 왼쪽에 배치(`insetRight`),
>     위 제목 자리만큼 아래로(`insetTop`), 이름표는 제목 칸을 피한다(`avoid`).
>     STAY ARI 는 화면에서 조금 위로 옮겨 오쿠보 집들 위에 세운다(`nudge` — 2026-10-16 사용자 「스테이아리가 더 위쪽이어야 함」, 시안 배치. 모바일은 그대로).
>   - 처음 장면(2026-10-16 사용자 「모션이 너무 빠름」): 홈 아래쪽 카드라 열자마자 그리면 안 보는 사이에 끝났다. 이제 카드가 화면에 45% 들어올 때
>     지도 · 제목 · 패널을 마운트하고 **매번 긴 장면**(경계선 → 판이 눕고 → 건물이 솟음, `introMode="full"`)을 보여 준다. 제목 0.3초 · 패널 1.1초 · 소식 줄 1.5초부터
>     차례로. 건물 상세 ↔ 소식을 오갈 땐 바로. 움직임 줄이기면 장면 없이 바로 그린다.
>   - 왼쪽 위: 「실시간」 + 「N곳 · 객실 N · 빈 방 N」 + 밑줄 글자 필터 **오늘 상태 · 청소 · 체크인 · 아웃**(칩 아님). 필터는 이름표 오른쪽 표시만 바꾼다:
>     오늘 상태 = 빈 방 N(보라 채움) › 체크인 N › 청소 a/b › 체크아웃 N › 만실 순서로 하나 · 청소 = 청소 a/b(다 끝나면 「청소 끝」) · 체크인 · 아웃 = 「인 a · 아웃 b」.
>   - 오른쪽 유리 패널(344px): 평소 **「지금 일어나는 일」** — 오늘 청소 시작 · 완료, 오늘 들어온 예약(새 예약, 날짜 · 박 · 채널) 최근 8개.
>     줄을 누르면 그 건물을 고른다. 건물(이름표 · 블록)을 누르면 지도가 다가가고(1.5배) 패널이 **건물 상세**로 바뀐다 — 층수 · 이름 · 체크인 / 체크아웃 / 빈 방 ·
>     객실 칸(투숙 · 체크인 · 청소 중 · 빈 방 색) · 청소 진행 막대 · 오늘 일정(체크아웃 · 청소 남음 · 체크인 객실) · 「달력 보기」(`/admin/calendar?property=`) · 「청소 보기」.
>     「소식 보기」나 지도의 「전체 보기」 · 빈 곳을 누르면 처음 화면 + 소식으로 돌아온다.
>   - 실시간 움직임: 홈은 예약 웹훅 신호(`Beds24LiveRefresh`)와 다시 열기 때 서버 데이터를 다시 받는다. 받은 값이 **늘어난 건물만** 그 자리에서 한 번 움직인다 —
>     청소 완료 수가 늘면 초록 물결 두 번 + 블록이 잠깐 초록, 체크인 · 새 예약이 늘면 보라 빛기둥 + 고리 두 번(`pulses`). 새 소식은 맨 위에 끼어들며 잠깐 옅은 보라.
>     처음 그릴 땐 안 움직인다. 청소만 바뀐 경우는 다음 다시 읽기(신호 · 다시 열기) 때 반영된다 — 따로 주기적으로 읽지 않는다.
>   - 셈(`src/lib/admin-building-map.ts`): 예약 → 객실은 홈 체크인 · 아웃 목록과 같은 풀이(객실 마스터 기준), 청소 세션 라벨도 객실 마스터로 같은 객실에 붙인다.
>     객실 상태 = 오늘 체크인 › 오늘 밤 묵는 중(투숙) › 청소 중 › 빈 방. 빈 방 = 오늘 밤 아무도 안 묵는 객실(예약 캘린더 건물 고르기와 같은 셈).
>     청소 a/b = (오늘 체크아웃 객실 ∪ 오늘 청소를 시작한 객실) 가운데 끝난 수. 새 예약 = `reservations.created_at` 이 도쿄 기준 오늘.
>     좌표가 있는 건물(`property-locations.ts`)만 지도에 서고, 하나도 없거나 읽기에 실패하면 카드를 뺀다(홈은 열린다).
>   - 모든 관리자에게 보인다(매출 숫자는 없음). 구현: `src/components/admin/dashboard-building-map.tsx` + `.css`, 지도 옵션은 `building-map.tsx` 머리말. 문구 `dhMap*` (ko · ja · en).
> - **「이상 근태 · 정정 요청」 · 「중요 공지」 구역은 뺐다**(두 시안 모두에 없음 — 근태 · 공지 화면에서 본다).
> - 머리 줄: 72px 흰색, 「조직 · 운영」 + 제목, 오른쪽에 옅은 면 검색(테두리 없음) · 알림(「모바일 보기」 글자 버튼은 2026-12-11 N2.5 에 뺌) · 옅은 보라 이니셜. 설정 톱니는 뺐다(사이드바에 있음).
> - 아래 본문(이전 설계)은 구역 구성을 빼고 그대로 참고한다. 구현: `src/components/admin/dashboard-home.tsx` + `dashboard-home.css`.

### Purpose

홈 화면은 “오늘 운영에서 무엇이 중요한가” 를 가장 빠르게 보여주는 관리자 콘솔 첫 화면이다.

이 화면은:

- 숫자 요약
- 긴급 작업
- 검토 대기
- 운영 이상 상태
- 빠른 상세 진입

을 한 화면 안에서 균형 있게 보여줘야 한다.

### Home Type

홈은 아래 두 성격이 섞인 운영 콘솔이다.

- KPI / 현황 보드
- 오늘 해야 할 일 허브

즉 단순 숫자 카드 모음도 아니고, 단순 할 일 리스트도 아니다.

### Required Top-Priority Blocks

홈 최상단에서 우선 보여야 하는 정보 묶음:

- 진행 중 청소
- 미처리 정비 / 분실물 / 주문
- 이상 근태 / 정정 요청
- 중요 공지 / 오늘 할 일

### Required Secondary Blocks

최상단 다음으로 강하게 보여야 하는 정보:

- 예약 / 체크인 / 체크아웃 현황
- 알림 센터 진입
- 전역 검색
- 조직 전환
- 모바일 버전 보기 진입

### Header Requirements

홈 상단 공통 헤더에는 아래 요소가 들어가야 한다.

- 조직 전환기
- 전역 검색
- 알림
- 계정/프로필 진입
- 필요 시 모바일 버전 보기 진입

### Home Layout Direction

홈은 카드 몇 개만 띄우는 단순 대시보드가 아니라, 운영 밀도가 느껴져야 한다.

권장 구조:

- 상단: 조직 / 검색 / 알림 / 계정
- 첫 번째 구역: 오늘 운영 핵심 요약
- 두 번째 구역: 처리 대기 큐
- 세 번째 구역: 경고 / 이상 / 검토 필요
- 네 번째 구역: 공지 / 오늘 할 일 / 빠른 진입

### Interaction Pattern

홈의 모든 핵심 카드/행은 아래 중 하나로 바로 이어져야 한다.

- 우측 상세 패널
- 해당 모듈의 목록 화면
- 전체 상세 페이지

홈은 정보를 “보여주기만” 하면 안 되고, 즉시 운영 화면으로 이어져야 한다.

### Auto-Refresh Targets

홈에서 자동 갱신 우선 대상:

- 진행 중 청소
- 이상 근태 / 정정 요청
- 미처리 정비 / 분실물 / 주문
- 알림 센터
- 오늘 할 일
- 예약 / 체크인 / 체크아웃 현황

### Design Tone

홈 화면은 아래 느낌을 동시에 가져야 한다.

- 차분함
- 통제력
- 밀도감
- 즉시성
- 모바일과 같은 브랜드 무드

중요:

- 정보가 많아도 정신없어 보이면 안 된다
- KPI 카드만 예쁘게 놓는 식의 generic SaaS 대시보드가 되면 안 된다
- 실제 운영자가 “오늘 어디부터 봐야 하는지” 가 즉시 읽혀야 한다

## Mobile View Inside Dashboard

대시보드 안에는 모바일 앱 보기 기능을 제공한다.

### Purpose

- 같은 계정으로 모바일 표면을 바로 확인
- 운영자가 데스크톱에서 모바일 UX를 검토
- 모바일 전용 흐름을 빠르게 재현

### Requirements

- 핸드폰 프레임 안에서 보여야 한다
- 실제 모바일 앱처럼 동작해야 한다
- 단순 목업이나 스크린샷이 아니다
- 현재 로그인한 같은 계정으로 열린다
- 관리자 대시보드의 축소판이 아니라, 진짜 모바일 표면이어야 한다

### Presentation Modes

- 우측 패널 안의 핸드폰 프레임
- 전체 화면 오버레이 확장 모드

### First-Slice Target

구조는 전 기능 확장 가능하게 설계하되, 1차 적용은 핵심 모듈부터 시작한다.

추천 우선 모듈:

- 예약 / 캘린더
- 청소
- 근태
- 할 일
- 공지
- 컴플레인

## Module Rules

### Reservations / Calendar

예약 원본 데이터의 source of truth 는 Beds24 이다.

- Foldy 대시보드에서 Beds24 원본 예약을 직접 수정하지 않는다
- Beds24 변경은 웹훅으로 Foldy 에 반영되어야 한다

대신 Foldy 대시보드는 아래 운영 데이터를 관리한다.

- 운영 메모
- 얼리 체크아웃 시간
- 청소 상태 연결
- 정비/컴플레인/할 일 연결
- 내부 태그
- 담당자 메모
- 후속 조치 기록

1차 필수 화면/기능:

- 월간 객실 캘린더
- 주간/일간 보기
- 객실 타임라인
- 빈방 보기
- 예약 상세 패널
- 예약 검색
- 건물별 필터
- 채널별 필터

현재 구현 상태 (2026-07-09):

- `/admin/calendar` 은 하나의 통합 예약 콘솔로 구현되었다.
- 같은 페이지 안에서 아래 4개 뷰를 전환한다.
  - 월간 보드
  - 오늘 운영
  - 객실 상태
  - 건물 정보
- 우측 예약 인스펙터는 Beds24 원본 데이터는 읽기 전용으로 유지하면서, 운영 보조 작업만 연결한다.
  - `Beds24 ID 복사`
  - 예약별 내부 메모 저장 (`reservation_internal_notes`, 조직 + 예약 단위 영구 저장)
  - 「불만 접수」 — 대시보드 불만 화면의 접수 패널을 이 예약이 골라진 채로 연다(`/admin/complaints?view=manual&new=1&reservationId=<id>`, N2.5 2026-12-11).
    예전의 모바일 캘린더 바로 보기 · 수리 · 분실물 모바일 작성 링크는 뺐다 — 대시보드는 모바일 화면으로 넘어가지 않고, 수리 · 분실물은 대시보드에 접수할 곳이 없다.
- 대시보드 상단의 `모바일 보기` 버튼은 N2.5(2026-12-11)에 뺐다.
- 월간 보드는 현재 관리자 대시보드의 예약 기본 화면이다.
  - 객실 × 날짜 밀집 타임라인
  - 세로 스크롤 중에도 날짜 헤더가 계속 보이는 sticky header
  - 건물명만 보이는 중앙 정렬 chip filter
  - 채널 앵커 메뉴 filter
  - 내보내기 버튼
  - 우측 예약 상세 drawer
- 화면 내부 언어 토글은 두지 않는다.
  - 관리자 예약 캘린더는 로그인 사용자의 `preferred_language` 를 그대로 따른다
  - 언어 변경은 사용자/프로필 설정에서만 수행한다
- 예약 상세 drawer 는 **읽기 전용 원칙**을 따른다.
  - Beds24 ID 복사 가능
  - 정비 / 분실물 화면으로 이동 가능
  - 컴플레인 연결은 실제 관리자 route 부재로 아직 보류 toast 만 제공
- `Today ops` / `Room status` / `Building info` 는 운영 스냅샷 보드 역할을 한다.
- `객실 상태` 테이블의 현재 투숙 / 다음 예약 셀은 상태 텍스트보다 숙박 범위를 우선한다.
  - 게스트명 아래에 `체크인일 ~ 체크아웃일` 형식으로 바로 보이게 한다.
- `Today ops` 의 3번째 카드와 상단 요약 KPI 는 더 이상 턴오버/청소 필요를 재사용하지 않는다.
  - 대신 모바일 청소 smart list 와 같은 규칙의 `셋팅 대상` 을 보여준다.
  - 기준: `check_in_date = today` 이고 같은 객실에 `check_out_date = today` 가 없는 예약
  - 대상이 없으면 명시적인 빈 상태 문구를 표시한다.
- `Building info` 는 `src/lib/property-map-links.ts` 를 source of truth 로 읽는다.
  - 현재 화면 내 편집은 브라우저 세션 미리보기만 반영되고 서버 저장은 아직 없다.
- 우상단 새로고침 chip 은 **수동 스냅샷 갱신용 UI** 이다.
  - `router.refresh()` 만 수행
  - secret 보호된 `/api/beds24/reconcile` 를 관리자 직접 실행 버튼으로 노출하지 않는다
- **독립 `/admin/check-in-out` 모듈은 폐기됨 (2026-07-22).**
  - 이유: 오늘 체크인/체크아웃 조회, 투숙중, 셋팅 대상 등 핵심 운영 기능이 이미 `/admin` 홈 요약과
    `/admin/calendar` 통합 예약 콘솔에 구현되어 있어 독립 메뉴가 기능 중복만 만들기 때문.
  - 사이드바의 `체크인/아웃` 항목과 독립 라우트는 모두 제거되었다.
  - 따라서 대시보드에서 체크인/체크아웃은 **독립 모듈이 아니라 예약 캘린더 콘솔의 운영 보드 영역**으로
    취급한다.

### Cleaning

청소는 관리자 개입과 운영 추적 중심으로 설계한다.

1차 포함:

- 진행 중 청소 실시간 보기
- 청소 기록 조회
- 청소 기록 수정/보정
- 관리자 강제 완료
- 메모/사진 검토
- 정비/분실물 연계 확인
- 날짜/건물/직원 필터
- Excel / PDF export (CSV는 2026-07-14에 폐기 — 위 "Excel + PDF 내보내기" 절 참고)

### Lost & Found / Orders

두 모듈은 대시보드에서 전 범위를 처리한다.

- 신규 등록
- 상세 조회
- 상태 변경
- 수정
- 삭제
- 사진 보기
- 댓글/메모
- 담당자/요청자/건물 필터
- export

### Maintenance (수리·점검) — 위 규칙의 예외 (확정, 2026-07-14)

수리·점검 콘솔은 **감시 + 이력 + 예외 개입** 전용이다. 처리(상태 변경·처리 메모·완료 사진)는
현장이 모바일에서 한다. 따라서 위 목록 중 다음 세 가지가 **의도적으로 없다**:

| 항목 | 상태 | 이유 |
| --- | --- | --- |
| 본문 수정 | **없음** | 접수된 신고는 사실 기록이다. 잘못된 건은 수정이 아니라 삭제·무효 처리로 정리한다. |
| 담당자 배정·담당자 필터 | **없음** | 배정 개념 자체를 두지 않는다 (`assignee` 컬럼 없음). 현장이 먼저 잡는 쪽이 처리한다. |
| Excel / PDF 내보내기 | **없음** | 위 "Excel + PDF 내보내기 — 절대 규칙"의 명시적 예외. 내보낼 업무 사유가 없다. |

어드민이 할 수 있는 것: 열람(보드/목록·이력/완료 3뷰) · 강제 완료 · 무효 처리 · 삭제.
자세한 내용은 `docs/product/08-maintenance-workflow.md`.

### Linen Return

린넨 반품 대시보드는 현장 등록을 대체하지 않는 **사무실 기록 관리 콘솔**이다. 상세 기획은
`docs/product/19-linen-defect-workflow.md` → "Admin Dashboard — Linen Return Record Management"를
기준으로 한다.

- 모바일: 현장에서 반품 등록·본인 기록 수정/삭제를 계속 담당한다.
- 대시보드: 언제(등록 시각), 어디서(건물), 무엇을(모든 품목), 얼마나(품목별/기록 총수량), 누가 등록했는지
  확인하고, 모바일에서 등록된 기존 기록을 수정·삭제한다.
- 기본 조회는 이번 달(Tokyo)·최신 등록순이며, 건물·날짜/기간·품목·등록자 필터를 제공한다.
- 수정은 건물·품목/수량·메모·사진만 가능하며, 원래 등록 시각·등록자는 증빙값으로 보존한다. 삭제는 MVP
  hard delete이며 확인 모달과 감사 기록(`audit_logs`)이 따른다.
- 대시보드 v1에서 새 반품 등록, 상태, 품목 마스터, 월별 집계 대시보드는 범위 밖이다.
  (기간 내 **품목별 수량 대조표**와 **Excel/PDF 내보내기**는 2026-07-30 결정으로 범위에 포함됐다 —
  아래 참고.)

**구현 완료 (2026-07-30).** 라우트 `/admin/linen-return`, 사이드바 운영 그룹의 `린넨 반품`(2026-12-07 0-H 3/4 부터 「비품 · 리넨」 줄 안 「리넨 반품」 탭).

- **뷰 2개.** 「기록」(반품 한 건 = 한 행) / 「품목별 수량」(같은 조건의 품목별 대조표). 다른 콘솔의
  `.cviewbar` + `.lviews` 뷰 전환 패턴을 그대로 쓴다.
  (2026-11-19 직원 목록 unslop) 공용 `.lviews` 의 켠 탭 숫자(`.on .cnt`)는 보라가 아니라 회색(`--adm-muted`) — 사용자 관리 · 근태 교통비 탭이 숫자를 쓴다. 사용자 관리 PC 는 탭 「멤버 · 초대 · 서류」 · 누르는 크기 40px · 멤버 빼기는 패널 맨 아래 글 단추(문서 17). (2026-12-02) 로그인이 잠긴 멤버는 목록 줄에 빨간 「로그인 잠김」 칩, 패널 설정 구획에 「로그인」 줄(칩 + 「잠금 풀기」 회색 단추 + 안내) — 문서 17 「로그인 잠김 표시 · 잠금 풀기」.
- **「기록」 뷰 열:** 등록 일시(요일 보조 표기) · 건물 · 반품 품목(요약 + 전체 품목/수량 나열) ·
  \[품목 필터 시 그 품목의 수량 열\] · 총 수량 · 등록자. 행을 잘라 단일 품목처럼 보이게 하지 않는다.
- **「품목별 수량」 뷰 열:** 반품 품목 · 수량(+막대) · \[건물을 좁혔을 때 전체 건물 수량\] · 기록 수 ·
  최종 반품. 반품이 없던 품목도 0으로 남겨 "누락"과 "0건"을 구분한다. 행을 누르면 그 품목으로
  「기록」 뷰가 좁혀진다.
- **필터 바:** 공용 `AdminDateRangePicker`(기간) + `AdmDropdown`(건물 / 품목 / 등록자). 등록자
  드롭다운은 공용 `AdmDropdown` 의 `searchable` 모드(메뉴 안 검색)를 쓴다 — 이 콘솔을 위해 만든
  전용 드롭다운이 아니라 공용 프리미티브 확장이며, 다른 콘솔도 그대로 쓸 수 있다.
- **등록 액션은 없다.** 대신 상단에 "현장 모바일 등록" 배지(`.robadge`)와 안내(`.dimnote`)를 둔다.
- **상세 패널**(`.panel`)에서 읽기 ↔ 수정을 전환한다. 수정 모드에서 등록 일시·등록자는 잠금
  필드(`.rofield` + 자물쇠)로만 보이고 편집할 수 없다.
- **삭제**는 공용 파괴적 작업 모달(`.cficon--dispose` / `.stnote--expired` / `.btn--danger`)로 확인한다.
- 기간은 URL `?from=&to=` 로 관리하고 서버가 조직 스코프 쿼리로 좁힌다. 다른 조직·다른 기간의 행이
  브라우저로 내려오지 않는다.
- **Excel + PDF 내보내기** — 공용 `<AdminExportButtons>` 를 필터 바 오른쪽(`.ctoolbar__spacer` 뒤)에
  둔다. 위 "Excel + PDF 내보내기 — 절대 규칙"을 그대로 따른다: 두 형식을 항상 함께 제공하고,
  서버는 같은 입력으로 `buildAdminTableWorkbookBase64` / `buildAdminTableReportHtml` 을 호출하며,
  로케일은 `buildAdminExportMeta(session)` 가 서버에서 정한다. CSV 는 없다.
  **한 파일에 시트 2개**(「린넨 반품 기록」 + 「품목별 수량」)를 담아 콘솔의 두 탭과 1:1로 맞춘다.
  제목 앞 라벨에 기간과 적용된 필터(건물 · 품목 · 등록자)를 함께 찍어, 파일만 봐도 조건을 알 수 있다.
  기록이 0건이면 버튼이 비활성화된다.

### Tasks / Projects

대시보드에서 아래를 모두 지원한다.

- 개인 작업
- 공유 작업
- 프로젝트
- 참여자 관리
- 댓글/업데이트
- 완료/재오픈
- 프로젝트 섹션 흐름
- 필요 시 모바일 버전 바로 보기

### Board

대시보드에서 게시판도 직접 운영한다.

- 글 작성
- 상세 보기
- 수정/삭제
- 댓글/반응
- 고정/관리자 운영

### Announcements

공지 역시 대시보드의 핵심 운영 영역이다.

- 작성
- 중요 표시
- 타깃 설정
- 게시/보관 상태 관리
- 읽음 추적
- 팝업/공지 운영

대시보드 공지 화면은 모바일 공지의 단순 확장판이 아니라 **배포 관리 콘솔**이어야 한다.

- 상태는 `Published / Drafts / Archived` 3개만 사용한다
- 모바일에서 가능한 공지 기능은 대시보드에서도 모두 가능해야 한다
- 작성 권한과 게시/보관/삭제 같은 운영 권한은 분리해서 본다
- 기본 뷰는 `Published / Drafts / Archived`
- 핵심 요약은 게시중 / 초안 / 중요 / 팝업 활성 / 미읽음 남은 중요 공지
- 읽음 추적은 전체 공지에 존재하지만, 대시보드 운영상 강조는 중요 공지 미읽음 위주로 둔다
- 목록은 제목 + 상태 + 중요/고정/팝업 + 대상 + 작성자 + 날짜 + 읽음 요약을 밀도 있게 스캔 가능해야 한다

**구현 상태 (2026-07-23):** 위 명세대로 `/admin/announcements` 콘솔이 재구현되었다. 다른 운영
콘솔(주문·분실물·수리)과 동일한 패턴(`AdminShell` + 클라이언트 콘솔 + `x-console.css` + 결과 반환형
서버 액션)을 따른다. 상세는 `docs/product/11-announcement-workflow.md` → "Admin Dashboard
Management Console" → Current Implementation Note.
- 행 클릭 시 우측 상세 패널에서 본문 / 첨부 / 읽음 상태 / 게시/보관/삭제 액션을 처리한다
- 현재 구현의 좌측 고정 생성 카드는 임시 형태로 보고, 장기적으로는 `새 공지` 작성 패널/전용 편집 흐름으로 정리한다
- 공지는 공식 안내 채널이므로 댓글/토론은 게시판 또는 제안함으로 분리한다. 어드민 공지 댓글 UI는 레거시 클린업 대상으로 본다
- **공지 unslop (2026-11-20):** 예전 상세 `/admin/announcements/[id]` 는 `/admin/announcements?id=…` 로 넘기고 콘솔이 그 공지를 오른쪽 패널로 연다(패널을 닫으면 `?id` 를 지움). 어드민 공지 댓글 화면은 지웠다.
  날짜는 「2026.11.18」(도쿄) 한 모양, 쓴 사람은 읽음 집계에서 빠짐, 새 공지 조직은 지금 조직(없으면 고르기 필수), 누름 크기 40px, 칸 오류는 칸 바로 아래. 상세: `docs/product/11-announcement-workflow.md` → 「공지 unslop」.

### Suggestions

제안함은 관리자 대시보드에서 직접 확인/참여/상태 관리가 가능해야 한다.

### Bug Reports

버그 리포트는 모바일 전용 리뷰어 흐름으로 남기지 않는다.

대시보드에서 가능해야 하는 범위:

- 목록/상세
- 상태 변경
- 검토 메모
- 이미지 확인
- deep link

### Guest Feedback (게스트 피드백)

게스트 피드백은 사무실/CS 중심의 **수동 컴플레인 + Beds24 외부 리뷰** 통합 검토 모듈이다. 외부 리뷰와
내부 처리 티켓은 구분한다. 낮은 평점 리뷰를 자동 티켓으로 만들지 않고, 검토자가 필요할 때만 수동
컴플레인으로 전환·연결한다.

> **`컴플레인` → `게스트 피드백` 개명 (2026-08-11).** 이 모듈은 좋은 평을 포함한 Airbnb ·
> Booking.com 리뷰 전체와 문제 객실 집계까지 다루는데, 「컴플레인」은 세 뷰 중 하나만 가리켰다.
> 사이드바 라벨은 `게스트 피드백` / `ゲストフィードバック` / `Guest Feedback` (모바일 탭바만
> 폭 때문에 축약형 — `docs/product/16-mobile-navigation.md`). **바뀐 것은 표시명뿐이다**:
> 라우트 `/admin/complaints`, 내비 id `complaints`, 테이블 `customer_complaints`, 그리고
> 컴플레인 **엔티티**를 가리키는 문구(`수동 컴플레인`, `컴플레인 등록`, `컴플레인으로 전환`)는
> 그대로 둔다.

`/admin/complaints` (계획)은 공용 어드민 콘솔 패턴을 사용한다.

- 뷰 3개: `수동 컴플레인` / `외부 리뷰` / `문제 객실`
- 수동 컴플레인: 등록·상세·상태 변경·댓글·사진, 건물/객실/예약/작성자/날짜 필터
- **직접 등록** (구현 2026-08-06): 수동 컴플레인 뷰 헤더의 공용 `chipbtn` `+ 컴플레인 등록`이 공용
  `.panel` 우측 슬라이드오버를 연다. 저장은 모바일 등록과 같은 도메인 함수를 쓴다. 연결은
  `예약 연결` / `건물 · 객실` / `연결 안 함` 3가지 — Beds24를 거치지 않고 들어온 예약(전화·워크인·
  자사 홈페이지)도 객실을 남길 수 있어야 하기 때문이다. 건물·객실은 활성 객실 마스터에서 고르며
  자유 텍스트가 아니다. 전용 폼 스타일을 만들지 않고 `.fld` / `.btn--pri` 공용 primitive를 쓴다.
- 외부 리뷰: Airbnb·Booking.com 원점수, 위험도, 건물·객실·예약 문맥, 플랫폼/위험도/건물/객실/리뷰 날짜 필터
- 상세: 원문은 보존하고 필요 시 현재 앱 언어(한국어·일본어·영어)로 자동 번역을 표시한다. 목록·필터에서는
  번역 API를 호출하지 않으며, 같은 리뷰·언어 번역은 캐시를 재사용한다.
- 플랫폼이 제공한 세부 평점은 상세에서만 조건부로 보인다. Booking.com 긍정/부정 본문과 리뷰 제목은 분리해
  표시하며, 본문 없이 점수만 있는 유효 리뷰도 일반 행으로 표시한다.
- **Excel · PDF 내보내기 (2026-10-28):** 보기바 오른쪽 공용 `<AdminExportButtons>` — 지금 보기 하나 · 지금 고르기 그대로, `complaint.manage` 만.
  모바일에는 없음. 열 · 규칙은 `docs/product/25-complaint-workflow.md` 「Excel · PDF 내보내기」.
- Airbnb 비공개 피드백은 상세에서만, `비공개` 배지와 함께 공개 리뷰와 분리해 보여준다. Booking.com에 이미
  달린 OTA 답글은 읽기 전용으로만 표시하며 대시보드에서 답글을 작성·전송하지 않는다.
- 외부 리뷰 기본 순서: 위험도 우선 → 낮은 원점수 → 최신 리뷰
- 위험 기준(2026-08-04 확정): Airbnb **3점 이하**, Booking.com **7.0점 이하**가 문제. 경계값 포함이며
  `매우 위험` 단계는 두지 않는다. 위험도는 `미평가 / 정상 / 문제` 3값이다.
- 리뷰는 점수와 무관하게 전량 저장한다. 위험도는 분류이지 수집 필터가 아니다.
- 객실은 Beds24 예약/객실 식별자와 신뢰성 있게 매칭된 경우만 표시하며, 그렇지 않으면 객실 정보 없음을 명시.
  Airbnb는 조회한 룸타입으로 객실이 확정되고, Booking.com은 예약 ID 역조회로만 객실을 얻는다.
- `문제 객실` 뷰: 선택 기간 리뷰를 건물 → 객실 2단으로 집계해 플랫폼별 `평균 원점수 / 리뷰 수 / 문제 건수 /
  문제 비율`을 함께 보여준다. 기본 정렬은 문제 비율 내림차순이고, 문제 건수를 누르면 해당 건물·객실의 문제
  리뷰만 필터된 `외부 리뷰` 뷰로 이동한다. 평균만으로는 리뷰가 많은 객실의 저평점이 묻히기 때문이다.
- Airbnb·Booking은 척도가 달라 플랫폼별 평균 원점수와 리뷰 수를 분리 표시하며, 단일 종합 평점으로 합치지
  않는다. 객실 미연결 리뷰는 건물 합계에만 넣고 `객실 미연결 N건`으로 밝힌다.
- 오쿠보는 모두 독채(`property_type = 'standalone'`)이므로 건물 행 하나만 제공하고 객실 행을 펼치지 않는다.
  기간 선택은 공용 `AdminDateRangePicker` / `DateRangeFormField`를 쓰며, 기본 기간은 디자인 단계에서 확정한다.
- 상세 패널에서 외부 리뷰 원문을 확인하고, 권한 있는 사용자는 수동 컴플레인으로 전환하거나 연결된
  컴플레인으로 이동

외부 리뷰 목록은 Foldy 로컬 DB만 조회한다. 화면 필터/정렬/상세 진입이 Beds24 API를 호출해서는 안 된다.
대시보드는 `/mobile/complaints`와 동일한 조직 데이터·리뷰 ID·컴플레인 ID를 사용한다. 사무실에서 상태를
변경하거나 외부 리뷰를 컴플레인으로 전환하면 모바일에도 같은 연결 상태가 반영되며, 대시보드 전용 복사본을
만들지 않는다. 시각 디자인은 별도 디자인 작업에서 결정한다. 자동 티켓 생성, OTA 답글 전송, 통계 차트, export, 담당자
배정 UI는 이 1차 범위에 포함하지 않는다. 상세 도메인 계약은 `docs/product/25-complaint-workflow.md`를 따른다.

### Guest Messages (손님 메시지, 2026-11-13 — 2단계 구현 · 커밋 `fd7c9eae`)

- 라우트 `/admin/messages`, 내비 id `messages`(운영 묶음, 게스트 피드백 다음), 권한 `guest_messages.view`(답장 · 상태 바꾸기는 `+ reply`). 없으면 `AdminNoAccess`.
- **AI 상태 · 근거(묶음 D ①, 2026-12-15 커밋 전)**: 대화 머리 손님 이름 옆 「● AI 켜짐 ▾」 → 공용 팝오버(`.gm-pop`, 왼쪽 위에서 220ms ease-out) 「켜짐 / 이 대화 끄기」 + 「손님 답장 권한이 있는 사람이 켜고 끌 수 있어요」(판정 = `guest_messages.reply`). 대화 칸이 좁으면(1280 · 넘긴 일 표시 같이) 「AI 켜짐 ▾」 은 이름 아래 자기 줄로 내려가 손님 이름이 잘리지 않는다(`.gm-thead__who` 컨테이너 쿼리 360px). 답장 칸 위 상태 한 줄(꺼짐 · 직원 답장 중 · 근거 없어 넘김 → `/admin/handoffs?handoff=<id>` · 빈 KB). 말풍선 아래 회색 출처 글 + 그 아래 줄 근거 칩(이름 = 회사 이름 › 기본 주제 이름 › 「참고 자료」, 키 그대로 안 보임) → 오른쪽 예약 칸 자리에 근거 글(쓰인 문장 옅은 보라 · 「근거 닫기」로 예약 칸 복귀, 대화를 바꾸면 근거 칸을 비움 — 돌아와도 다시 안 열림). 51 §6-2a.
- 3칸: 왼쪽 목록(필터 = 공용 `AdmDropdown` 상태 · 건물 · 채널, 「목표 넘음 N」은 필터 아래 한 줄) · 가운데 대화 · 오른쪽 예약 패널(1360px 이하: 목록 340 · 패널 272). 칸 사이 세로 줄 없음 — 목록 · 패널은 옅은 회색 바탕, 대화는 흰 바탕. 고른 줄 = 옅은 보라(`--gm-select`), 줄 사이 0.5px 구분선은 글자 시작점부터. 고른 대화는 `?c=`, 필터는 `?status=&building=&channel=` — 새로고침 · 링크로 같은 화면.
- 목록 줄 · 대화 머리 · 예약 패널에 채널 이름(「● Airbnb」 등, 점 + 회색 글자). 대화 머리 「번역해서 보기」 = `AdmDropdown`(원문 · 한국어 · 일본어 · 영어로 보기). 답장 칸 아래 = 「사진 넣기」(2026-11-30, 맨 앞 · ⌘V/Ctrl+V 붙이기 · 파일 끌어 놓기도 됨 · 넣은 사진은 답장 칸 위 72px 줄 · 2026-12-02 작은 PNG 는 PNG 그대로 · HEIC 는 JPEG 로 바꿔 넣음, 47 §5-18) · 「내부 메모」 · 번역해서 보낼 언어 드롭다운 · 안내 · 「보내기」(늘 오른쪽 끝). 목록 줄은 얼굴 동그라미 없이 이름부터(구분선 12px 안쪽, 2026-11-30). 토스트 · 되돌리기는 대화 머리 바로 밑(답장 칸을 가리지 않게).
- 「나중에」 팝오버의 날짜 · 시각은 공용 `AdminDatePicker` · `AdminTimePicker`(도쿄). 「처리 끝」은 `.row-collapse` 줄 접힘 + 공용 `AdminUndoToast`(새 목록이 오면 접힘 표시를 비움 — 되돌린 줄이 접힌 채 남지 않게). 확인 창(`GmConfirm`)은 `<body>` 로 띄우고 스크롤을 잠근다.
- 내보내기 없음(메시지는 개인정보 — 문서 47 §8). 메뉴 숫자 = 답장 기다림. 상세: `docs/product/47-guest-messaging.md` §5-1 · §5-4.
- **3 · 4단계(2026-11-13, 커밋 `fd7c9eae`)**: 머리 아래 탭 줄 **대화 · 정해 둔 문구 · 설정**(`?tab=replies|settings`, 밑줄 탭 — `guest_messages.manage` 만, 없으면 탭 줄 없이 대화만). 설정 = 왼쪽 응답 목표(숫자 + 단위 `AdmDropdown`) · 오른쪽 Beds24 연결(크레딧 막대 · 연결 상태 줄 · 남겨 둘 양 · 멈춤 기준) · 아래 과거 메시지 가져오기. 정해 둔 문구 = 목록(옅은 회색) | 편집(흰), 세로 줄 없음. 대화 목록 위 「받는 통로 멈춤」 줄(관리 권한, 멈췄을 때만). 답장 칸 「정해 둔 문구」 · 「건물 정보 넣기」 팝오버(커서 자리에 넣음). 건물 손님용 정보는 공용 오른쪽 `.panel`(560px) — 메시지 답장 칸과 **예약 캘린더 건물 정보 카드 「손님용 정보」** 둘 다에서 연다. 상세 47 §5-5.
- **5단계 자동 안내(2026-11-13, 커밋 `fd7c9eae`)**: 탭 줄이 **대화 · 자동 안내 · 정해 둔 문구 · 설정**(`?tab=auto`, `guest_messages.manage` 만). 자동 안내 탭 = 왼쪽 규칙 목록(이름 · 보내는 때 · 다음 발송 · 켜기 스위치) + 「보낼 예정」 목록(규칙 고르기 `AdmDropdown` · 줄마다 멈추기 / 다시 보내기 · 막힘은 빨간 글자) · 오른쪽 편집(보내는 때 `AdmDropdown` + 날 수 + 공용 `AdminTimePicker`(도쿄) · 대상 = 예약 상태 · 건물 · 채널 여러 개 고르기 드롭다운 · 언어 탭 · 변수 넣기 · 미리 보기). 새 규칙은 꺼진 채 저장. 대화 오른쪽 예약 패널 아래 「보낼 자동 안내」(멈추기 = `manage` 또는 `view + reply`). 상세 47 §5-6.
- **6단계 메시지 → 업무(2026-11-13, 커밋 `fd7c9eae`)**: 예약 패널에 「업무 만들기」(종류 단추 2열 — 만들 수 있는 것만) + 연결된 업무 줄. 단추를 누르면 오른쪽 패널이 만들기 칸이 된다(종류 세그먼트 · 건물 · 방 · 분류 = 공용 `AdmDropdown` · 입력칸 흰 바탕 1px · 위에 걸친 라벨). 그동안 가운데 대화의 손님 말을 눌러 붙이고 뗀다(고른 말 = 옅은 보라 바탕). 대화 안에 업무 줄(「수리 · 점검 · 처리 끝 · 제목 · 시각 · 열기」 — 상태 · 시각 회색). 업무 상세 패널(수리 `?report=` · 분실물 `?item=` · 피드백 `?complaint=`)에 「손님 메시지에서」 링크(`guest_messages.view` 만). 정해 둔 문구 편집에 「업무가 끝났을 때 「해결됐어요」 초안으로 쓰기」 체크(조직마다 하나). 상세: 문서 47 §5-7.
- **예약 패널 「출입 번호」(2026-11-24, 커밋 `17029f03`)**: 예약 줄 바로 아래 묶음(`AccessCodesSection`, 모바일 예약 정보 시트와 같은 컴포넌트). `guest_messages.view` + (`guest_messages.manage` 또는 `property_info.edit`)만 보이고, 처음엔 가림 글자 — 「번호 보기」를 눌러야 서버 액션으로 받는다. 줄마다 라벨 · 번호 · 복사(공용 `copyText`) · 알림은 `AdminToast`. 대화 · 건물 · 방이 바뀌면 숨긴 상태로. 권한 없음은 안내만, 그 밖 실패는 「다시 시도」. 상세: 문서 47 §5-14.
- **과거 답장 후보(2026-11-19, 커밋 `5e67d1bd`)**: 「정해 둔 문구」 탭 목록 위 입구 줄(남은 후보가 있을 때만) → `?tab=replies&cand=phrase|info` — 왼쪽 후보 목록(거르기 남은 것 · 추가함 · 뺌) | 오른쪽 편집, 키 A · S · ↓↑, 되돌리기 토스트 5초. 「비슷한 문구」 링크는 `?tab=replies&r=<id>` 로 그 문구 편집을 연다. 상세 49 §9-7.

### Attendance / Payroll / Transportation

대시보드 최우선 모듈이다.

1차 필수 범위:

- 출근자 명단
- 정정 요청 검토
- 수동 출근/퇴근 세션 생성
- 세션 시간/사이트 수정
- 세션 무효 처리
- 시급/고용형태 관리
- 추가수당/특별수당 관리 (`/admin/attendance/wages`, 2026-07-10 구현)
- 월 마감
- 급여 총액 대시보드
- 교통비 검토/승인/반려
- 교통비 증빙 이미지 검토
- 급여/교통비 export
- 출근 사이트/QR 관리

추가 원칙:

- 출근자 명단은 웹 전용 기능이 아니다
- 모바일과 관리자 대시보드 모두에서 보여야 한다
- QR 스캔 출퇴근만 모바일 전용이다

구현 상태 (2026-07-02):

- `/admin/attendance` overview는 검토 목록, 정정 요청, 급여, 교통비 KPI를 같은 서버 헬퍼에서 집계해
  각 상세 페이지와 숫자가 어긋나지 않도록 한다.
- overview의 정정 요청 카드는 열린 요청 수만 표시하지 않고 최근 열린 요청을 직원, 대상일, 변경값,
  제출 시각으로 보여준다.
- `/admin/attendance/queue`는 검토 필요 세션, 정정 요청, 수동 수정/무효/복원, 감사 이력을 운영자가
  한 화면에서 처리하는 콘솔 표면이다. 정정 승인 시 출근 지점과 퇴근 지점은 독립 필드로 보존되며,
  서버에서 조직 소유 지점인지 다시 검증한다. 검토 목록은 미확정 작업함이므로 export 액션을 두지
  않고, 급여/교통비처럼 확정 또는 정산 목적이 분명한 화면에서만 내보내기를 제공한다.
- `/admin/attendance/roster`는 모바일 `/mobile/attendance/roster`와 같은 `getAttendanceRoster`
  조회를 사용하는 관리자용 일 단위 출근자 명단이다. 모바일 출퇴근/휴게 기록은 별도 동기화 없이
  같은 `attendance_sessions`/`attendance_breaks` 데이터에서 즉시 반영되며, 오늘 날짜는 클라이언트에서
  10초 주기로 조용히 새로고침해 운영자가 현재 출근자를 감지할 수 있다.
- `/admin/attendance/payroll`, `/transport`, `/wages`, `/staff/[userId]`는 같은 데스크톱 콘솔 패턴을
  사용한다. 특히 임금 예약 변경은 서버의 미래 예약 삭제/대체 규칙과 클라이언트 히스토리 표시가
  일치해야 한다. 시급 관리는 설정/이력 확인 화면이므로 상단 `시급 대장 내보내기` 버튼은 두지 않고,
  실제 정산 export는 급여/교통비 화면에서 제공한다.
- **확정 · 승인 버튼 규칙(2026-10-15, 시안 Motion-C-Confirm-PC):** 월말에 여러 명을 연달아 누르는 버튼은 확인 창 없이 한 번 클릭 — 급여 정산 직원 패널의 「마감」, 교통비 패널의 「승인」. 누르면 버튼이 초록(「마감됨」 자물쇠 딸깍 / 「승인됨」)으로 0.65초 바뀐 뒤 **다음에 처리할 직원으로 패널이 넘어가고**(급여 = 표 순서로 마감 가능한 다음 시급직, 교통비 = 지금 탭의 다음 검토 대기, 없으면 닫힘) 아래 가운데 공용 `AdminUndoToast`(`src/components/admin/shared/admin-undo-toast.tsx`)가 「김하나 님 마감했어요 · 실행 취소」로 5초(마우스를 올리면 멈춤), 이어서 처리하면 「2명 마감했어요」로 합쳐진다. 「실행 취소」 = 모아 둔 사람 전부 되돌림(급여 = `reopenAttendanceMonth` 사유 「마감 직후 실행 취소」, 교통비 = `reopen` 으로 다시 검토 대기, 메모 「승인 직후 실행 취소」). 예전 마감 확인 창(메모 칸이 있었지만 저장되지 않았다)과 교통비 승인 코멘트 창은 없앴다 — 코멘트가 필요하면 보완 요청 · 반려(사유 창 그대로). 한 번에 몰리지 않는 결정 — **연차 승인** — 은 공용 `AdminHoldButton`(0.6초 꾹, 버튼 안이 차오르고 중간에 떼면 빠짐, 키보드는 Enter · Space 를 누르고 있기) → 버튼 자리에 체크 도장 「승인됨」 → 0.85초 뒤 목록 반영 · 닫힘. 마감 풀기 · 반려 · 승인 취소는 지금처럼 사유 창. 스타일 `admin-confirm-motion.css`, 문구 `admin.shared.undo` · `attendanceConsole.payUndo*` · `trUndo*` · `payPanelBtnFinalizedShort` · `trPanelBtnApprovedShort` · `leaveConsole.panelBtnApproveHold` · `panelApprovedStamp`(ko/ja/en).
- **급여 준비 단계(2026-10-25, 알바 급여 P3):** `/admin/attendance/payroll` 은 10월분(11/10 지급)부터 위에 단계 줄 「근태 마감 → 급여 준비」(`?stage=close|prep`, `PrepSteps`)를 두고 같은 탭 안에서 넘어간다 — 새 탭 없음. 모두 마감되면 기본이 「급여 준비」. 급여 준비 = 사람별 표(근무 · 시급 합계 · 수당 · 조정 · 교통비 · 총지급 · 원천세 · 실수령, 확인 필요 먼저) + 오른쪽 공용 패널(시급 구간 · 수당 칸 · 지난달 조정 · 원천세 덮어쓰기 · 메모, 칸마다 바로 저장 + 되돌리기) + 툴바의 공용 `AdminExportButtons` 두 쌍 — 「급여 파일」(급여 엑셀 · 사장 확인표 · 지급 확인 · 명세서 PDF) · 「세무사용」(P4, 2026-10-26). 사람별 명세서: 패널 「명세서 · 이 사람 것만」 + 표 체크 칸 → 아래 어두운 막대 「n명 · 명세서 · Excel · PDF」(2026-10-27, 39 §6-3). 9월분까지는 지금 급여 검토 표 그대로. 계약은 `39-part-time-payroll-automation-plan.md` → 「P3 구현」.
- **결재 · 지급 단계(2026-10-26, 알바 급여 P5):** 단계 줄이 「근태 마감 → 급여 준비 → 결재 → 지급」 모두 링크(`?stage=approval|pay`, 열린 단계만, 주소가 없으면 회차 상태를 따라감). 결재 = 사장 확인표 + 도장 칸 + 기록 + 아래 줄(결재 · 돌려보내기는 공용 `AdminReasonModal`), 지급 = 진행 막대 + 현금 · 이체 체크 + 세무사 「보냄」, 확인 · 되돌리기는 공용 `AdminUndoToast`. 근태 탭 「급여」는 `payroll.view` 또는 `payroll.approve`. 계약은 39 「P5 구현」.
- `/admin/attendance/payroll`의 월 단위 내보내기는 (2026-10-15부터) 다른 화면과 같은 공용 `AdminExportButtons`(「Excel · PDF」)로 그린다 — 예전 `엑셀 내보내기` · `PDF 내보내기` 개별 버튼은 없앴다(교통비 화면도 같음, 직원별 패널의 Excel · PDF 도 공용 버튼의 `variant="panel"`). 이 엑셀은
  세무사/회계 실무 전달용 요약표이며 이름, 출근일수, 총 근무시간, 시급, 승인된 교통비, 교통비 제외
  급여, 교통비 포함 총 지급액을 포함한다. 교통비 금액은 교통비 검토 모듈의 승인 완료 금액만 연동한다.
- 직원별 패널의 내보내기는 기존 CSV가 아니라 개인별 월간 정산표 Excel/PDF로 제공한다. 개인별 양식은
  날짜, 출근시간, 퇴근시간, 날짜별 근무시간, 일 급여, 승인된 날짜별 교통비, 청소한 객실, 총합계를
  포함한다. `청소한 객실`은 청소 기능의 완료된 청소 세션(`completed_at` 존재)을 직원+청소일 기준으로
  연동한다. 개인별 Excel/PDF에서는 이 `청소한 객실` 컬럼도 우측 정렬한다. 객실 표시는 현재 요약 규칙
  `아라키초A → AA`, `아라키초B/아리키초B → AB`,
  `가부키초 → KK`, `다카다노바바 → T2`, `오쿠보* → 원문 유지`, `스카이 → 원문 유지`를 적용한다.
  아라키초처럼 동일 객실이 복수 account room key(`501`, `501_2`)로 들어오는 경우에는 청소 UI와 같은
  display-room 규칙을 따라 `_2` suffix를 접고 `AA501` / `AB501`처럼 하나의 객실 표기로 통일한다.
  패널 하단 액션 라벨은 줄바꿈과 폭 흔들림을 피하기 위해 짧은 `상세` / `PDF` / `Excel` / `해제`(`마감`)
  표기로 유지하며, 개인별 PDF/Excel 내보내기와 마감/해제 처리 중에도 버튼 문구는 바꾸지 않는다.
  월별/개인별, Excel/PDF 네 가지 출력은 같은 녹색 장부 템플릿을 공유하며, 금액 컬럼은 검은색
  굵은 글씨로 통일하고, 합계 금액은 우측 정렬을 유지한다.
- **근태 남은 화면 unslop (2026-11-29):** 출근자 명단 · 교통비(목록 · 패널 · 영수증) · 직원 상세 · 연차(팀 캘린더 · 잔여 · 문서 · 이력)를
  공용 콘솔 규칙(보라 하나 · 0.5px 구분선 · 테두리 없음 · 600 이하 · 누름 scale(.97))으로 맞췄다. 장부 · 목록 전체가 0건일 때만 Excel · PDF 짝을
  숨기고(탭 · 검색 0건으로는 숨기지 않음), 이력 탭 숫자는 지금 기간 · 검색 기준으로 센다. 개요 · 검토 · 급여 · 시급 · 연차 승인은 그대로 —
  공용 클래스 변경은 이 화면들의 바깥 요소에 붙인 `.att-rest` 범위로만 쓴다(다른 /admin 화면은 픽셀 하나 다르지 않게). 상세: `24-attendance-workflow.md` 맨 아래.
- 근태 콘솔의 대상 월은 탭별 개별 컨트롤이 아니라 최상단 공통 subnav 우측의 월 선택기 하나로
  제어한다. 개요/검토 목록/급여/교통비/시급/직원 상세는 같은 `?ym=YYYY-MM` 컨텍스트를 공유하며,
  월을 바꿔도 탭 간 이동 시 선택 월이 유지된다.
- 단, 출근자 명단은 운영일 단위 조회 화면이므로 월 단위 `?ym=` 대신 `?date=YYYY-MM-DD`를 사용한다.
  실제 날짜 선택은 근태 subnav 우측의 상단 일자 선택기 하나로 통합하고, 명단 본문 안에는 별도
  캘린더를 반복하지 않는다.
- **근태 subnav는 어느 탭에 있든 동일하게 보여야 한다 (2026-07-29 확정).** 탭을 옮길 때 바 자체가
  변형되면 안 된다는 뜻이며, 구체적으로 세 가지를 강제한다.
  1. **배지는 모든 탭에서 동일하게 표시한다.** 7개 페이지 전부 `getAdminAttendanceBadgeStats`를
     호출해 `queue` / `payroll` / `transport` 배지를 `AttendanceSubnav`에 넘긴다. 한 페이지라도
     `badges`를 빠뜨리면 숫자 칩이 사라지면서 뒤쪽 탭들이 통째로 왼쪽으로 밀려, 사용자에게는
     "탭 위치가 움직인다"로 보인다(연차 탭에서 실제로 발생했던 버그).
  2. **활성 탭 스타일은 7개 탭이 전부 같다** — 연한 primary 칩(`.subnav__t.on`). 특정 탭만 solid
     navy CTA로 강조하지 않는다. 과거 출근자 명단에만 적용되던 `.subnav__t--entry` 규칙은
     삭제됐다.
  3. **우측 컨트롤은 피커이거나 아무것도 없거나 둘 중 하나다.** 월 스코프가 있으면
     `AdminMonthPicker`, 운영일 스코프면 `AdminDatePicker`, 스코프 자체가 없으면(연차)
     아무것도 렌더링하지 않는다. 정적 텍스트를 대신 넣지 않는다 — 페이지 제목과 중복되고 그
     탭만 다른 컴포넌트처럼 보이게 만든다. `AttendanceSubnav`의 `monthLabel`은 이제 선택적
     prop이며 피커의 `aria-label` 용도로만 쓰인다.
- `/admin/attendance/*` page entry guards use the shared `requireAdminPageSession` helper. The helper
  centralizes unauthenticated → `/auth/login?next=...`, incomplete/no-organization → `/onboarding`, and
  non-admin-web role → `/mobile` redirects, so attendance admin pages cannot drift on organization
  context or role gating.
- `/admin/attendance/leave` (added 2026-07-07) is the **연차 승인 심사(approval review)** screen,
  a new "연차"/"年次"/"Leave" tab in the attendance console subnav
  (`src/components/admin/attendance/attendance-subnav.tsx`). Access is gated to leave approvers only
  (`is_leave_approver` — platform admin or a membership with `leave_approver_role` set); non-approvers
  see a permission-denied card. Backend `src/lib/annual-leave-approvals-server.ts` provides the org-wide
  request queue + summary, request detail (balance impact + same-period overlap), and the approve
  ("stamp") / reject (reason optional) actions. Frontend
  `src/components/admin/attendance/leave-queue-client.tsx` follows the same list + status-tabs + filter +
  right-side detail-panel dashboard pattern as `/admin/attendance/queue`. The other leave sub-tabs
  (팀 캘린더 / 직원 잔여·부여 / 문서 / 이력) are backend-wired (2026-07-08~09). **The former 승인자 관리
  sub-tab was removed (2026-07-13)** — approver granting is being unified onto the Users screen
  (`/admin/users`), so the leave section now has **5 sub-tabs**. See
  `docs/product/26-annual-leave-workflow.md` for full scope and follow-up items.

### Users / Permissions / Settings

#### 0-J J5 사람 화면 결정 (2026-12-11 · 결정 1~11 추천안 · 화면은 J5 다음 단계 · 커밋 전)

- 결정 1 — 역할 열 · 필터를 빼고 단계 · 고용 형태 · 팀으로 바꿈
- 결정 2 — access 묶음 이름을 「대시보드 · 사람 · 직원 서류」로
- 결정 3 — 초대할 때 단계 고르기를 J5 에 포함
- 결정 5 — 고용 형태는 어드민만
- 결정 7 — 되돌리기 토스트 없음
- 결정 10 — 공용 SegmentedControl + usw · muw 만, 나머지 11곳은 별도 커밋

(4 · 6 · 8 · 9 · 11 은 `docs/planning/01-decision-log.md` 「0-J J5」 · 제품 11 · 01.)

**J5 ① 구현 (2026-12-11 · 커밋 전)** — `/admin/users`:
- 목록 열 = 이름 · **단계 · 고용 형태 · 팀** · 전화 · 상태 · 가입일(역할 열 · 역할 거르기 없음). 거르기 = 단계 · 고용 형태 · 팀(팀이 없는 회사는 팀 거르기 숨김 · 「팀 없음」 항목).
  고용 형태는 `employment_type_history` 의 오늘(도쿄) 줄 — 읽기 실패면 「—」. 팀 이름은 `resolveTeamName`(`src/lib/team-name.ts`) — 기본 이름 그대로인 기본 팀(`default_kind` + `name_is_default`)만 언어별 「현장 · 사무실」, 이름을 바꾼 팀은 그 이름.
- 오른쪽 칸: 역할 고르기 없음. 머리 아래 = 단계 이름. 정보 줄에 **단계 · 팀 · 고용 형태**(보여 주기만 — 「{형태} · {날짜}부터」). 단계 바꾸기는 ③(아래). 고용 형태 「바꾸기」 링크(근태 › 시급 `/admin/attendance/wages`)는 **어드민 단계만**(결정 5, 서버 `canChangeEmployment`).
- **고용 형태 열 · 거르기 · 패널 줄은 급여 보기 권한(`payroll.view`)이 있을 때만**(리뷰 2026-12-11) — 서버(`loadUserDirectory`)가 권한이 없으면 이력을 아예 읽지 않고 `employment = null` · `canViewEmployment = false`(RLS `employment_type_history` = 본인 또는 `can_view_payroll` 보다 넓게 보여 주지 않음). 이때 목록은 6열(`.usw--noemp`). 본인 줄도 숨긴다(단순하게). 모바일 상세 `/mobile/users/[id]` 도 같은 판정.
- 상태 고르기 = 공용 `SegmentedControl`(`src/components/shared/segmented-control.tsx` · `.seg` in `globals.css`, 칸 꽉 채움 · 비활성 = 빨강 글자). 상태 칸은 서버에 바로 저장하므로 `activation="manual"`(← → · Home · End 는 포커스만, Enter · Space · 클릭으로 고름), 저장 중은 `pending` = `aria-disabled`(포커스 유지). 화면만 바꾸는 탭은 기본 `auto`. tabs 의 탭 id 는 `idPrefix` + `segmentTabId()`. 권한 묶음 access 이름 = 「대시보드 · 사람 · 직원 서류」.
- **J5 ③ 단계 바꾸기 (2026-12-11 · 커밋 전)** (사용자 확인 끝 2026-12-13: 모바일 시트 안 확인 · 마지막 어드민 안내 `tierLastOther` 하나 · 되돌리기 없음 · `last_owner` 는 운영자 · 동시 변경 때만) — 어드민이 보면 정보 줄의 단계 대신 「단계」 고르기 버튼(공용 `SegmentedControl`, `activation="manual"` · 아래 한 줄 설명 `tierSum`). 다른 단계를 고르면 저장하지 않고 **가운데 확인 창**(「{이름} 님을 {단계}로 바꿀까요?」 · 생기는/없어지는 기능 앞 3개 + 외 n개 · 첫 초점 「그대로 두기」 · 확인 = 보라 「{단계}로 바꾸기」 · Esc/바깥 = 닫기 · Tab 은 창 안에 갇히고 닫으면 누른 칸으로 포커스가 돌아감 — 공용 틀 `AdminConfirmDialog`(`src/components/admin/users/tier-change-confirm.tsx`, `useAdminPanelA11y` `trapFocus`), 비활성 · 삭제 확인 창도 같은 틀 · 바뀌는 기능이 없으면 `tierBodyNone`). 공용 액션 `changeMemberTier`(멤버십 id 가 UUID 가 아니면 바로 `invalid`)(`src/actions/member-tier.ts`)가 **로그인 사용자 클라이언트**로 `change_member_tier` 를 부르고(서비스 키 아님, 문 밖이면 `forbidden` — redirect 없음) 결과 코드 9개(ok · no_change · stale · forbidden · not_found · self · last_owner · invalid · unauthenticated)를 `mapTierChangeResult`(`src/lib/member-tier.ts`)로 푼다. 되돌리기 토스트 없음(결정 7) — success 햅틱은 서버 ok 뒤에만. 충돌(stale)은 패널 맨 위 노란 알림 줄(지금 단계 이름 · `role=status` 자리는 늘 두고 글만 채움) + `router.refresh()`. 마지막 어드민 안내는 단계 칸 아래 `tierLastOther` 하나(상태 칸 아래 예전 `wLastOwnerNote` 는 대시보드에서 뺌 — 모바일은 그대로). 잠금 안내 문단은 고르기 버튼 묶음의 `aria-describedby`. 상태 · 문구 훅은 공용 `src/components/shared/member-tier-ui.tsx`(모바일이 admin 폴더를 import 하지 않게). 고를 수 있는 단계는 서버가 정해 패널 데이터(`tierControl`)로 보낸다 — 어드민 = 남의 단계 세 개 중 하나 · 매니저 · 스태프 = 글자만(매니저는 스태프→스태프뿐이라 바꿀 것 없음) · 내 단계 · 마지막 어드민 = 잠금(`locked` — 칸은 `aria-disabled` + 흐림, 누르면 warning 햅틱) + 안내(마지막 어드민 「다른 사람을」 = 패널 닫기, 본인이 마지막 어드민 「멤버 초대」 = `/admin/users/invites`). 「권한 보기」 줄은 ④(아래).
- 활동 이력에 `member.tier` 줄 — 문장형 「A 님이 B 님의 단계를 매니저에서 스태프로 바꿨어요」(도착 단계 조사는 단계마다 따로 — 어드민으로 · 매니저로 · 스태프로, ja 「…の段階を…から…に変更しました」 · en 「A changed B's tier from Manager to Staff」). 서버 · DB 판정: `docs/engineering/05-rls-permissions.md` 「0-J J5」.
- **J5 ④ 권한 보기 · 읽기 전용 (2026-12-13 · 커밋 전)** — 사람별 권한 켜기 · 끄기 목록(옛 스위치 · 기한 고르기 · 「?」 도움말)은 패널에서 **뺐다**(17f §3-1 「같은 단계면 권한 같음」). 대신 패널 활동 이력 위 줄 「권한 보기 · {단계} 단계 ›」 → 패널 몸통이 **같은 칸 안에서** 단계별 권한 표로 바뀐다(맨 앞 ‹ 「사람 정보로 돌아가기」 · 돌아오면 그 줄로 포커스). 표 = 제목 「{단계} 단계 권한」 + 한 줄 안내(「같은 단계는 모두 같은 권한이에요. 사람마다 따로 주지 않아요.」) + 공용 `SegmentedControl`(세 단계 비교, 처음 = 그 사람 단계 · `kind="tabs"` — 아래 표가 `tabpanel`) + 「쓸 수 있는 것 n개」 · 「쓸 수 있는 것만 보기」(`aria-pressed`, 켜지면 옅은 보라 바탕) + 묶음(①② 의 묶음 이름 · 「n / m 쓸 수 있음」) 아래 줄마다 「쓸 수 있음 / 쓸 수 없음」(고치기 1차 2026-12-13: 「켜짐」 말을 「쓸 수 있음」 하나로). 권한 보기 중 Esc = 사람 정보로 돌아가기(패널 닫기 아님). 공용 컴포넌트 `src/components/shared/tier-permission-table.tsx`(모바일과 같은 것) · `.tpv*` in `globals.css`.
- **J5 ⑤⑥ 공지 대상 고르기 · 대상 표시 (2026-12-13 · 커밋 전)** — `/admin/announcements` 작성 창 오른쪽 「대상」: 공용 `SegmentedControl` 「전체 / 골라서」 → 단계 · 고용 형태 · 팀 세 줄(줄 이름 + 회색 드롭다운 → 공용 체크박스 메뉴 `MultiSelectMenu`, 고른 줄은 옅은 보라 바탕 + 체크 — 왼쪽 막대 없음) → 규칙 문장 → 「N명에게 보내요」(서버가 셈, 250ms · 마지막 요청만 · 흐림 160ms). 0명 · 아무것도 안 고름이면 「게시」 막힘(이유는 숫자 자리와 버튼 아래). 지운 팀은 꼬리표 + 「빼기」 + 노란 안내. 누름 반응 `scale(.97)`(줄임 모션이면 투명도만). 목록 대상 칸은 2줄 말줄임(`.anw-target`), 패널 머리는 전체. 메뉴 칸 이름은 문장 속 이름과 따로(`oTier*` · `oEmp*` — en 「Admin · Staff · Part-time」). 자세히 제품 11 「J5 ⑤⑥」.
  - **데이터는 셀렉터 하나** `buildTierPermissionView`(`src/lib/tier-permission-view.ts`) — 단계 표 `TIER_CAPABILITIES`(= DB `capability_tiers`) × 묶음 표 `CAPABILITY_GROUPS`, 시스템 전용 · 숨김 키 제외. 서버(`loadMemberPanel`)가 만들어 `tierView` 로 보낸다(같은 회사 사람일 때만). 패널을 열 수 있는 사람(사람 관리 문)은 모두 본다.
  - **회사가 끈 기능(D11)의 권한 줄은 숨긴다(구현 세션 판단 — 끔 표시 대신 줄째 빼기)**: 채용 `job_application.*` · 할 일 `task.manage_any` · 업무일지 `can_generate_report` · 제안함 `suggestion.manage_any`. 판정은 서버에서 회사별 `session.enabledFeatures`, 기능 행이 없는 빈 회사는 `DEFAULT_ENABLED_FEATURES`(전부 끔)로. 묶음이 비면 묶음도 뺀다. 숫자(「n / m」 · 묶음 숫자)는 보이는 줄 기준.

본 섹션(사용자 목록/상세/역할/상태/권한 부여/초대) 전체가 **개발자 기본 + `manage_users` 위임** 접근
게이트를 공유한다 (`actorCanOpenUserManagement`, `src/lib/user-management-access.ts`, 2026-07-13).

1차 필수 범위:

- 사용자 목록
- 사용자 상세
- 역할 변경
- 활성/비활성/정지
- 초대코드 생성/수정/비활성화 — **`설정` → `사용자`로 이전됨 (2026-07-13)**. 초대(팀코드) 관리 화면이
  `/admin/settings/invite-codes`에서 `/admin/users/invites`로 옮겨져, 멤버 라이프사이클(초대 → 관리 →
  비활성 → 삭제)이 사용자 화면 한 곳으로 통일됐다. `/admin/users`와 `/admin/users/invites`는 상단
  "멤버 · 초대 · 서류" 탭 스위처(2026-11-19)(`src/components/admin/users/users-section-tabs.tsx`)로 오간다.
  게이트는 `/admin/users`와 동일하게 **개발자 또는 `manage_users` 위임**(`actorCanOpenUserManagement`,
  `src/lib/user-management-access.ts`) — 기존 owner/office_admin/전무 역할 하드코딩 체크는 이걸로
  대체됐고, 그 과정에서 전무(`senior_managing_director`)가 초대코드를 못 만들던 버그도 함께 해소됐다.
  초대 시 부여 가능한 기본 역할의 상한(개발자/owner/전무는 전체, 그 외는 `officeAdminAssignableRoles`만)은
  그대로 유지된다(0-J J3c 에서 바뀜: `rolesAssignableBy(actorRankInOrg)` — 어드민 단계 전체 · 매니저 단계는 스태프 단계 역할, `officeAdminAssignableRoles` 지움). 옛 경로(`/admin/settings/invite-codes`)는 새 경로로 리다이렉트만 하는 스텁으로 남아
  있다. 설정 페이지의 초대코드 카드는 제거됐다.
- **초대 목록 다듬기 (2026-12-01 unslop)**: 표를 「쓰는 중」 먼저 · 아래 「끝난 코드 n」 묶음(꺼 둠 · 다 씀 · 만료, 0개면 제목 없음)으로 나눈다. 쓰는 중 코드의 기한 옆에 옅은 「N일 남음」(도쿄 날짜 기준, 0일은 「오늘까지」, 기한 없으면 없음) · 끝난 줄은 사용 막대 없이 「5 / 5」만. 조직이 하나뿐이면 폼의 조직 칸을 숨기고 안내는 모바일과 같은 문장(`mInvNewHint`). 코드 굵기 500 · 열 폭 `112px minmax(64px,1fr) 136px 72px 184px 124px`(간격 8, ja 역할 · en 「Until … 30 days left」 한 줄 유지). 판정 · 묶음 · 남은 날은 `src/lib/invite-list.ts`(테스트 `src/lib/__tests__/invite-list.test.ts`), PC · 모바일 공용.
- **직원 서류 — 세 번째 탭 (2026-10-26)**: `/admin/users/documents` 「직원 서류」 — `staff_documents.view` 가 있을 때만 탭이 보이고
  서버도 같은 문(사용자 관리 + 이 권한)으로 막는다. 할 일 순 목록 · 숫자 거르기(밑줄 글 단추) · 검색 · 인쇄 · 오른쪽 공용 `.panel`(`?u=` 확인 칸 · `&upload=1` 관리자 대신 올리기).
  표 머리 · 줄은 사용자 목록과 같은 `usw-th` · `usw-tr` 격자. 도메인 `docs/product/41-residence-card-workflow.md` 「R4 구현」.
  - 2026-12-01: 확인 패널(`IdDocumentPanel`)은 확인함이면 「확인함」 단추 대신 초록 줄 「확인함 · 누가 · 언제」 + 「다시 요청」 하나(새 카드는 아래 기존 링크), 만료된 사진은 「사진 다시 불러오기」 칸, 빈 값 흐린 회색. 문서 41 §7.

  **초대코드 생성 폼 자동화 (2026-09-09).** 폼에서 손으로 채우는 항목은 **조직과 역할 2개뿐**이다.
  나머지 네 값은 자동으로 만들어진다.

  | 항목 | 자동값 |
  | --- | --- |
  | 초대코드 | `HARU-K7M2QP` — 조직 slug(없으면 이름) 앞 6자 + 랜덤 6자. 문자 집합에서 `0 O 1 I L` 은 제외(구두 전달·손글씨 혼동 방지) |
  | 이름 | `사무직 초대 09-09` — 역할 라벨 + 도쿄 기준 생성일. `admin.settings.inviteAutoName` (`"{role} 초대 {date}"`) 을 ko/ja/en 각각으로 채운다 |
  | 만료일 | 도쿄 기준 오늘 + 30일 |
  | 최대 사용 횟수 | 10 |

  규칙은 `src/lib/invite-code-gen.ts` 한 곳에 있고 클라이언트 폼과 서버 액션이 같은 헬퍼를 쓴다.
  폼 아래 접힌 **"세부 설정"**(`InviteCreateForm`, `src/components/admin/users/invite-create-form.tsx`)
  을 펼치면 네 값 모두 덮어쓸 수 있고, 코드 옆 ↻ 로 다시 뽑을 수 있다. 이름은 사용자가 한 번이라도
  입력하기 전까지 역할 선택을 따라간다.

  구현상 두 가지 제약이 있다.

  - **첫 코드는 서버가 뽑는다.** 클라이언트가 첫 렌더에서 랜덤을 돌리면 SSR 결과와 어긋나
    하이드레이션이 깨진다. 재생성은 사용자 조작(조직 변경 / ↻)에서만 일어난다.
  - **`invite_codes.code` 는 전역 unique.** 자동 코드가 충돌하면 서버가 조용히 다시 뽑아 최대 5회
    재시도하고, 사용자가 직접 입력한 코드가 충돌하면 `duplicate_code` 로 알린다 — 말없이 다른 코드로
    바꿔치기하지 않는다.

  서버 액션(`createInviteCode`)의 필수 검증은 이제 **조직 + 역할**만이다. 나머지가 비어 오면 같은
  자동 규칙으로 채우므로, 폼이 아닌 경로로 들어온 요청도 동일하게 동작한다. 권한 상한
  (`canGrantDefaultRole`)은 그대로다.
- 조직 기본 설정
- 근태 관리자 권한 부여 (급여 담당 `attendance_payroll_admin` · 연차 결재자 `leave_approver_role`) —
  모든 역할·권한 부여를 사용자 상세로 통일 (2026-07-13 방향 확정). 디자인은 권한 예외 핸드오프 기반,
  백엔드는 디자인 컨펌 후. 참고: `docs/product/27-permission-override-workflow.md`
- 개인별 추가 권한 부여 (시간제한 per-user 권한 예외, `membership_permission_overrides`)
- 조직 전환
- 감사 로그 보기

## Priority Order

관리/운영/수정이 강한 영역을 먼저 만든다.
모바일과 단순 대칭만 필요한 기능은 후순위로 둔다.

### First Priority

1. Attendance / Payroll / Transportation
2. Reservations / Calendar / Check-In-Out
3. Users / Permissions / Organization Settings
4. Cleaning Operations
5. Maintenance / Lost & Found / Orders

### Next Priority

6. Linen Return
7. Tasks / Projects
8. Board
9. Announcements
10. Suggestions
11. Bug Reports
12. Complaints

## Document Structure Rule

대시보드 관련 문서는 과도하게 늘리지 않는다.

원칙:

- 이 문서를 관리자 대시보드 총괄 기준 문서로 사용
- 모바일 문서는 모바일 고유 UX 와 현장 흐름을 계속 관리
- 각 도메인 기능 문서는 공통 도메인 규칙을 관리
- 대시보드 전용 보조 문서는 꼭 필요한 경우에만 추가

즉, 관리자 대시보드 관련 변경은 우선 이 문서와 결정 로그, 현재 상태 문서에 먼저 반영한다.

## Design Note

관리자 대시보드는 마케팅형 대시보드가 아니라 조밀하지만 명확한 운영 콘솔이어야 한다.

- 숫자는 즉시 읽혀야 한다
- 경고는 한눈에 보여야 한다
- 수정은 빠르게 들어가야 한다
- 상세 검토는 깊게 들어갈 수 있어야 한다
- 모바일과 같은 브랜드 감성 위에서 데스크톱 운영 효율을 최우선으로 둔다
## 2026-07-10 Reservation Calendar Admin Contract

- `Building info` on the admin reservation calendar is a shared operational editor, not a local
  preview panel. Changes save to organization-scoped Supabase metadata and must be reflected on the
  mobile calendar map/access view as the same source of truth.
- Reservation export for the calendar is now an A4 landscape print surface (`/admin/calendar/print`)
  instead of a reservation CSV action. Keep this aligned with the shared admin calendar chrome.
- Beds24 sync state is exposed in the calendar chrome. During the temporary pause window, the admin
  console should show that sync is paused rather than implying a live Beds24 refresh.

## 2026-08-03 콘솔 CSS 변수 네이밍 — `--adm-*` (ABSOLUTE)

`admin-console.css` 및 `.adm` 스코프 CSS 가 정의하는 **콘솔 전용 값은 전부 `--adm-*` 접두어**를
쓴다. globals(`src/app/globals.css` `:root`)의 Tailwind 토큰과 같은 이름을 재정의하면, `.adm` 안에
렌더되는 공용 컴포넌트(`src/components/ui/**` 등)의 `bg-surface` / `bg-muted` 유틸이 조용히 다른
색이 된다 — CSS 변수는 클래스와 달리 **스코프를 넘어 상속되기 때문**이다.

- 금지: `.adm { --muted: … }` `--surface` `--primary` `--background` `--foreground` `--border` 등
  globals 토큰과 겹치는 이름
- 허용: `--adm-muted` `--adm-surface` `--adm-primary`, 그리고 겹치지 않는 콘솔 고유 이름
  (`--bg` `--ink` `--line` `--card` `--danger` …)
- 선례: `users-console.css` 의 `--ui-*`, `home-screen.css` 의 `--hm-*`

새 콘솔 CSS 를 만들 때 이 규칙을 먼저 확인할 것. 근거는
`docs/planning/01-decision-log.md` → 2026-08-03 항목.



## PC 누름 반응 — 공용 규칙 하나 (2026-12-01)

화면마다 흩어져 있던 요소별 `:active { transform: scale() }` 174개(값 13가지)를 걷고, `src/components/admin/admin-console.css` 맨 아래의
공용 규칙 하나로 모았다. 모바일 `globals.css` 「누름 반응」의 PC 판이다.

- **작은 컨트롤**(`button` · `[role="button"]` · `[role="tab"]` · `summary` · 버튼 모양 링크)은 누르는 동안 `scale: 0.97`,
  `transition: scale 140ms ease-out`(특이도 0 — 요소가 자기 `transition` 을 가졌으면 그쪽이 이긴다). `transform` 이 아니라 `scale` 속성이라
  요소 자신의 `transform`(가운데 맞춤 · 회전)과 부딪치지 않는다.
- **줄 · 카드 · 큰 상자**(`.qrow--link` `.lfw-tr` `.cxw-rv` `.dh-kpi` `.mcard` `.atw-job` `.rcw-pick` `.dhm-fd` …)는 줄어들지 않고 `:active` 때
  바탕만 `var(--adm-surface)`(#f4f4f7) 로 옅어진다. 달력 막대(`.admcal__bar` `.opsg__bar`)와 자기 `:active` 바탕이 있는 `.stw-row` 는 줄지도 않고 공용 바탕도 쓰지 않는다.
  `role="button"` 인 큰 칸(`.atw-cc` `.rcw-tr` `.demp` `.ddoc` `.cl-tile` `.cl-setrow`)과 큰 단추 줄(`.acw-row` `.rptile` `.mitem` `.psc-uprow` `.ow-cal__row` `.tphoto__drop` …)도 여기에 속한다.
- **가장 안쪽만**: 눌린 `button` · `[role="button"]` · `a` 를 품은 조상은 줄지도 않고 바탕도 옅어지지 않는다(`:not(:has(button:active, [role="button"]:active, a:active))`, 모바일과 같은 뜻). 칸 안의 작은 버튼을 눌러도 칸 전체가 줄지 않는다.
- **예외**: `.ahold`(길게 눌러 확정)는 자기 `transform: scale` 이 있어 공용 줄어듦에서 뺀다(겹치면 0.94). `.panel-scrim` 도 뺀다. 자기 `transition` 을 가진 `label.atw-ph.is-add` · `.scw-sf__input` 은 공용 목록에 넣고 각자 `transition` 에 `scale` 만 더했다.
- **끄기**: `data-press="off"`(요소 또는 조상) · `:disabled` · `aria-disabled="true"`. 시스템 「동작 줄이기」면 줄어들지 않는다.
- **새 화면 규칙**: 요소별 `:active { transform: scale() }` 를 새로 두지 않는다. 줄 · 카드가 button/a 면 위 공용 규칙의 두 클래스 목록
  (줄어듦 제외 · 바탕 옅음)에 클래스를 함께 넣는다.
- 남긴 것: 스위치 손잡이 늘어남(`.atw-switch` 등) · 새로고침 회전(`.usi-regen`) · 위치 이동(`ops__gapbtn`) · 인쇄용 `print.css`(`/admin` 셸 밖).

## 에러 바운더리 (2026-08-05)

`/admin/*` 이 던지면 `src/app/admin/error.tsx` 가 받는다. 그전에는 루트 `src/app/error.tsx` 의
흰 화면 + 영어 "Something went wrong." 으로 떨어졌다 — 모바일은 브랜드·다국어 화면이 있는데
콘솔만 맨몸이었다.

모바일 경계와 **같은 문구 소스**(`src/lib/fallback-copy.ts`)와 **같은 화면 컴포넌트**(`src/components/fallback-screen.tsx`, 2026-11-26 — 다시 시도 큰 버튼 + 홈으로 글자 링크)를 쓰고, 언어는 루트 레이아웃이
심어 둔 `<html lang>` 에서 읽는다(알 수 없으면 `ko`). 사전 모듈(`i18n.ts`)에 의존하지 않는 이유는
`docs/product/16-mobile-navigation.md` 의 폴백 화면 항목과 같다 — 앱이 고장난 상태에서 떠야 한다.

### 알려진 노출 지점

로더가 던지는데 호출부가 `.catch` 하지 않는 콘솔 라우트가 셋 있다. DB 장애 시 이 화면이 뜬다:

- `admin/settings` → `getAttendanceSiteQrOverview`
- `admin/calendar` → `getAdminCalendarDashboardData`
- `admin/linen-return` → `getAdminLinenReturns`

다른 콘솔 로더들은 내부에서 `loadError` 플래그로 접어 화면을 유지한다. 위 셋도 같은 방식으로
바꾸는 것이 낫지만, 우선 **떨어질 곳을 제대로 만들어 두는 것**을 먼저 했다.

## 운영자 콘솔 `/ops` 주소 (0-G, 2026-12-14 기준)

회사 대시보드(`/admin`)와 따로인 Foldy 운영자 화면(PC 전용). 들어가기는 활성 플랫폼 운영자만(서버 `getIdentityRows` · 액션 `forbidden`). 모든 화면이 같은 틀 `OpsShell` — 왼쪽 사이드바 묶음 「회사」(회사 목록 · 기능 · 시간대 · 통화 · 상태) · 「지원」(버그 신고 · 비상 접근 · Foldy 안내) · 「플랫폼」(서비스 점검 · 운영자 관리). 회사 단위 화면은 위쪽 회사 고르기(검색, `?org=`). 관리자 프로필 메뉴에 운영자에게만 「Foldy 운영자 콘솔」 한 줄. 설정 › 「회사」 탭은 없앴다(옛 주소는 운영자 → `/ops`, 그 밖 → `/admin/settings`).

| 주소 | 화면 | 문서 |
| --- | --- | --- |
| `/ops` | 회사 목록(이름 · 상태 · 가입일(회사 시간대) · 직원 수 · 시간대 · 통화) · 만들기 · 이름 바꾸기 · 지우기(직원 0명일 때만, 위험 확인 창) | 17e §8 ① |
| `/ops/features` | 회사별 기능 켜기/끄기 + 바뀐 기록 | 17e §8 ② |
| `/ops/health` | 연결 상태 · 작업(「실패 기록 보기」) · 사용량 | 17e §8 ③ |
| `/ops/bugs` | 버그 신고 — 회사 · 상태 거르기 · 「받은 시각」 칸 · 오른쪽 패널 상세 · 신고자 이름 숨김 | 17e §8 ③ |
| `/ops/locale` | 시간대 · 통화 — 이름 검색 → 확인 창 하나 → 저장 | 17e §8 ④ |
| `/ops/access` | 비상 접근 요청 · 내 요청(상태 5개, 기기 시간대) · 승인된 회사 「보기」 · 하루 5번 넘으면 안내 | 17e §8 ⑤ |
| `/ops/notices` | Foldy 안내 목록 · 편집(세 언어 · 심각도 · 기간, 올해 날짜는 연도 생략) | 17e §8 ⑥ |
| `/ops/service-pause` | 서비스 점검 켜고 끄기 · 문구 · 끝 시각 | 58 |
| `/ops/operators` | 운영자 관리 — 활성 운영자 목록(이름 · 이메일 · 추가한 때 · 「나」) · 이메일로 추가(가입 · 이메일 확인한 계정만) · 해제(확인 창, 자기 자신이면 다른 문구 · 한 명뿐이면 해제 단추 없이 안내 · 본인 해제 성공이면 「운영자에서 나왔어요」 안내 뒤 약 2초 지나 `/onboarding`) · 해제 실패 알림은 목록 아래 줄(추가 칸 오류와 따로) · 아래 최근 기록 50줄(추가 · 해제 · 누가 · 언제, 기기 시간대 · 행위자 없음 = 「시스템에서 …」) | 17e §8 ⑦ |

- 화면 부품은 서비스 점검 화면과 같은 것(`ConfirmDialog` tone="danger" · `ResultToast` · 넓은 화면 가운데 확인 창 / 좁으면 시트). 문구 `dictionary.opsOperators`(ko · ja · en).

## 상단 줄 — 내 메뉴 · 회사 바꾸기 (PMS 0-B UI, 2026-12-07)

- 소속 active 회사가 **2곳 이상**(서버가 실은 `session.switchableOrganizations`)일 때만 오른쪽 위 아바타가 메뉴 단추가 된다(`AdminAccountMenu`, `src/components/shell/admin-account-menu.tsx`). 1곳이면 예전처럼 `/account?mode=admin` 링크.
- 팝오버: 폭 280 · 모서리 16 · 그림자 + 0.5px 테두리. 머리(내 이름 · 지금 회사 · 역할) → 구분선 → 「내 정보」 · 「다른 회사로 이동 · N곳 더 〉」 → 구분선 → 「로그아웃」(`signOut` 폼).
- 「다른 회사로 이동」은 **같은 카드** 안에서 회사 목록으로 바뀐다: 44px 머리(뒤로 단추 · 「회사 고르기」) + 회사 줄(모바일 시트와 같은 `OrgSwitchList`). 지금 회사 = `#f1ecfd` + 체크 + `aria-current`, 왼쪽 막대 없음.
- 움직임: 열기 160ms scale .97→1(오른쪽 위 기준, `cubic-bezier(.23,1,.32,1)`) · 닫기 120ms · **키보드로 열면 움직임 없음** · 메뉴 ↔ 목록 translateX 12px + 투명도 180ms · 줄임 동작 설정이면 투명도만.
- 키보드: `role=menu` · ↑↓ · Home/End · Esc(목록 → 메뉴 → 닫고 아바타로 초점) · Tab = 닫고 아바타 다음(Shift+Tab 이면 앞) 요소로 · 바깥 클릭 닫기. 이동 중에는 닫히지 않는다. 실패 뒤 초점은 누른 줄로.
- **역할 글자(2026-12-14, J-D7):** 활성 플랫폼 운영자는 머리 · 사이드바 회사 칸 · 회사 줄의 역할이 「개발자」(`displayRoleOf` · `displaySwitchableOrganizations`). 지원 보기 중이면 「Foldy 지원」. 표시만 — 회사 권한은 멤버십 단계.
- 이동 흐름은 모바일과 같다(진행 표시 · 나머지 흐리게 · 성공 햅틱 · 흰 화면 120ms · `finishOrgSwitch`, 실패 빨간 한 줄 — 서버가 거절(`forbidden` · `invalid`)하면 목록 새로 불러오기 + 「이동할 수 없어요」 문구, bfcache 복귀는 새로 불러오기). 문서 16 「메뉴 서랍 — 다른 회사로 이동」.
- 사이드바 위 `.orgsw` 칸은 **회사 설정 링크로 남고 펼침 화살표(ChevronDown)를 뺐다**(바꾸기처럼 보이지 않게). 링크 이름은 「회사 이름 · 회사 설정」(`aria-label`, `admin.console.orgSettings` — 예전 `orgSwitch` 키 이름 바꿈).
- 문구: `dictionary.orgSwitch`(ko · ja · en) + 로그아웃은 `common.logout`.

## 상단 줄 — 세계 시각 (2026-11-29 · 회사 시간대 2026-12-14)

상단 줄 **검색칸 왼쪽**에 칩 하나 「회사 시간대 이름 23:01」 + 해/달 아이콘(`src/components/admin/world-clock-chip.tsx`, 스타일 `world-clock.css`).
**기준은 회사 시간대(`organizations.timezone`)** — 도쿄 고정 없음(2026-12-14). 이름은 `Intl.DateTimeFormat` 의 시간대 이름을 화면 언어로(`timeZoneDisplayName`). **넓은 칩(1360px 이상)** = 긴 이름(`longGeneric`), **좁은 칩(1360px 아래)** = `longGeneric` · `shortGeneric` 중 짧은 쪽 — 단 4자 이하 약어(「ET」 · 「JST」)면 긴 이름. 숫자 이름(GMT+…)만 나오는 시간대는 IANA 마지막 조각. 실제로 나오는 이름(넓은 칩 / 좁은 칩, ko · ja · en):
  - 도쿄: 「일본 표준시 / 일본 시간」 · 「日本標準時 / 日本標準時」 · 「Japan Standard Time / Japan Time」
  - 뉴욕: 「미 동부 시간 / 뉴욕 시간」 · 「米国東部時間 / 米国東部時間」 · 「Eastern Time / Eastern Time」
  - 베를린: 「중부유럽 표준시 / 독일 시간」 · 「中央ヨーロッパ標準時 / ドイツ時間」 · 「Central European Standard Time / Germany Time」
  - 두바이: 「걸프만 표준시」 · 「湾岸標準時」 · 「Gulf Standard Time」(넓은 · 좁은 같음)
  - 서울: 「한국 표준시 / 한국 표준시」 · 「韓国標準時 / 韓国時間」 · 「Korean Standard Time / South Korea Time」
  - 이름 칸은 최대 132px(좁은 칩 96px) — 넘치면 말줄임, 전체 이름은 `title` · 칩 `aria-label`. `Intl` 이 못 읽는 시간대(`Factory` · `posixrules` 등 — DB 트리거는 통과)는 칩을 숨긴다(`isUsableTimeZone`). 회사 줄이 없으면 로그 없이 숨김. 표를 두지 않아 어느 회사든 그대로 동작한다.
이름은 서버(루트 레이아웃 `readOrgClock`)가 한 번 만들어 `SessionProvider` 의 `orgClock` 으로 넘긴다(Node · 브라우저 ICU 차이로 hydration 이 어긋나지 않게). 회사 시간대를 못 읽으면 칩을 숨긴다(도쿄로 몰래 그리지 않음).
예전 비교 도시 「서울」은 뺐다 — 고객 1번(한국 팀)에 맞춰 박은 값이고 회사 데이터가 아니며, 팝오버의 「한국 · 일본」 줄에 같은 정보가 있다.
모든 관리자에게 보인다(권한 없음 — 시계일 뿐). 칩은 검색칸과 같은 36px · `#f4f4f7` 바탕 · 9px 모서리, 진짜 `<button>`(`aria-expanded` · `aria-haspopup="dialog"`, 이름 「세계 시각 — {city} {time}」).
1360px 아래(1280)에서는 짧은 이름만 — 상단 줄이 줄바꿈되지 않게. 팝오버 머리 「{city} 기준 시차」(`worldClock.basis`).

- 누르면 340px 팝오버(크레딧 · 알림 창과 같은 움직임 — 오른쪽 위에서 .96 → 1, 160ms · 동작 줄이기면 바로). 바깥 누르기 · Esc(포커스는 칩으로) · Tab 으로 벗어나면 닫힌다. 열리면 포커스가 창으로 간다.
- 기준 줄(`worldClockRows`): 12줄 가운데 **회사 시간대와 지금 시각이 같은 줄**이 「기준」으로 맨 위에 오고 나머지는 원래 순서(도쿄 · 서울 회사 = 「한국 · 일본」, 뉴욕 회사 = 「미국 동부 · 뉴욕」, 베를린 회사 = 「유럽 · 파리 · 베를린」). 같은 줄이 없으면(예: 두바이) 회사 시간대 이름 줄을 맨 위에 더해 13줄. 기준 줄은 「지금 시각이 같은 줄」로 고르므로 서머타임이 바뀌는 날 기준 줄이 바뀔 수 있다(예: 서머타임 없는 회사와 유럽 줄) — 의도(지금 같은 시각을 보여 주는 게 목적). 시차 글자는 모두 회사 시간대 기준.
- 12줄(2026-11-30 7→12, 도쿄 회사 기준 순서): 한국 · 일본(`Asia/Tokyo`) · 뉴질랜드 · 오클랜드(`Pacific/Auckland`) · 호주 · 시드니 · 대만 · 싱가포르 · 홍콩(`Asia/Taipei`) · 태국 · 인도네시아(`Asia/Bangkok`, 자카르타와 UTC+7 같음) · 인도(`Asia/Kolkata`, 「−3시간 30분」) · 이스라엘(`Asia/Jerusalem`) · 유럽 · 파리 · 베를린(`Europe/Paris`) · 영국 · 런던 · 미국 동부 · 뉴욕 · 미국 서부 · LA · 미국 · 하와이(`Pacific/Honolulu`).
  근거: 2025-12~ 체크인 실제 손님 나라 집계 — 미국·캐나다 약 1,290 · 호주 690 · 중화권/동남아 560 · 유럽 560 · 영국 250 · 태국·인도네시아 170 · 이스라엘 85 · 인도 70 · 뉴질랜드 60 · 하와이 22+.
  12줄이라 팝오버는 `max-height: calc(100vh - 96px)`, 머리는 두고 **목록만** 안에서 스크롤(얇은 스크롤바).
  줄마다 현지 시각 · 회사 시간대 대비 시차 글자(「+2시간」 「−14시간」 「+1시간 30분」, 날짜가 다르면 「· 내일/어제」) · 낮/밤 글자 + 해/달 아이콘(색만으로 가르지 않는다). 밤 = 현지 21:00~08:00.
- **분 단위만**(초 없음) · `tabular-nums` · 분이 바뀌는 순간에 다시 그린다(`useMinuteNow` — 다음 분 경계까지 `setTimeout` 하나를 화면 전체가 나눠 씀, 탭이 다시 보이면 바로 맞춤). 시계 글자는 `aria-live` 없음. 서버 그림 · 붙기 전엔 같은 폭의 빈 자리(hydration 어긋남 없음).
- 시차 · 서머타임은 `Intl.DateTimeFormat` 의 `timeZone` 으로만 계산한다(`src/lib/world-clock.ts`, 고정 오프셋 없음). 문구 `dictionary.worldClock`(ko · ja · en).

## 상단 줄 — Beds24 크레딧 게이지 (2026-11-18)

상단 줄 검색 오른쪽 · 알림 종 왼쪽에 **Beds24 크레딧 게이지**(`src/components/admin/beds24-credit-gauge.tsx`)가 있다.
`ops_admin.access` + `admin_web.access` 를 둘 다 가진 사람에게만 보인다(`canViewBeds24Credit` · 레이아웃이 첫 값을 줌 — `Beds24CreditProvider`). 넉넉 · 주의(50 미만, 주황) ·
쉬는 중(10 미만이나 쉼, 빨강 + 카운트다운) · 모름(「기록 없음」 · 갱신이 계속 실패하면 「확인 못 함」 — 응답은 나중에 보낸 요청이 이김) — 색과 글자를 같이 쓴다. 요약 창은 Tab 으로 포커스가 벗어나도 닫힌다. 누르면 328px 요약 창이 알림 종 창과
같은 움직임(오른쪽 위에서 자라남 · 바깥 누르기 / Esc)으로 열리고, 「자세히 보기」가 관제실 크레딧 칸으로 간다.
값을 같이 쓰는 다른 화면은 `useBeds24Credit()` 으로 같은 공급자 값을 읽는다(새로 부르지 않는다). 기획: 36번 「Beds24 크레딧」.

## 상단 예약 검색 (2026-09-30)

어드민 상단 검색창은 **판매 캘린더 보기 권한(`ops_calendar.view` — 2026-12-11 핫픽스, 예전 `ops_admin.access`)이 있으면** 예약 검색이다 — 고객명 ·
예약번호(Beds24 id · masterId · 채널 예약번호 `apiReference`) · 전화번호(`phone` · `mobile`)로 찾아
**판매 캘린더의 예약 상세 사이드 패널**(`ops-reservation-panel.tsx`)을 연다. 권한이 없으면 예전 자리
표시 입력 그대로다(열어 줄 패널이 없다). 「고객번호」라는 별도 개념은 데이터에 없어 전화번호·예약번호로 찾는다.

- **이름 매칭**(`src/lib/guest-search.ts`, 테스트 `guest-search.test.ts`): 대소문자 · 악센트 · 전각 ·
  **띄어쓰기 무시**, **성·이름 순서 무관**(`minsukim` = `Kim Minsu`, `민수김` = `김 민수`). DB 에서는 단어마다
  앞뒤 글자 조각(ilike)으로 넓게 받고, 최종 판정은 서버 JS 가 한다.
- **결과가 여럿이면(동명이인 등) 아래로 목록**이 펼쳐진다 — 이름 · 건물 · 객실 · 체크인→아웃 · 박수 · 연도 ·
  채널 점, 취소는 취소선. 살아 있는 예약 먼저, 그다음 오늘과 가까운 순, 최대 20건. 하나뿐이면 Enter 로 바로 연다.
- 판매 캘린더 위에서는 그 자리에서 패널을 연다(이벤트 `stayops:ops-open-reservation`). 다른 화면에서는
  `/admin/ops/calendar?resv=<id>` 로 넘어가 열고, 주소에서 `resv` 는 바로 뗀다. 창 밖 숙박도 열린다.
- 오른쪽 끝은 ⌘K 장식 대신 **검색 버튼**(Enter 모양, 입력 전에는 비활성) + 입력 중 지우기(X).
  ⌘K / Ctrl+K 로 검색창에 포커스하는 단축키는 실제로 동작한다. ↑↓ 로 고르고 Esc 로 닫는다.
- 서버 액션 `src/actions/ops-calendar-search.ts`(service-role, 조직 필터 직접), 막대·객실 행
  매핑은 격자와 같은 `resolveOpsReservationPlacements`(`ops-calendar.ts`). 문구는 `admin.console.search*`(ko/ja/en).
- 컴포넌트 `src/components/shell/admin-guest-search.tsx`, 스타일 `admin-console.css` 의 `.gsearch*`.
- 상단바(`.adm .top`)는 z-index 20 — 목록이 판매 캘린더의 붙는 날짜 머리(z 6) 아래로 깔리던 것을 고쳤다.
  펼친 사이드바(z 30)보다는 낮다.

## 모바일 미리보기 — 뺌 (2026-12-11, N2.5)

상단 「모바일 보기」 버튼과 아이폰 프레임 미리보기(`mobile-preview.tsx` · `.mprev*`)는 **뺐다**. 대시보드와 모바일은 완전히 나눈다 —
대시보드에서 모바일 화면으로 넘어가는 링크 · 알림 · 미리보기를 두지 않는다(데이터 · 서버 액션 공유는 그대로). 2026-09-11 ~ 2026-12-10 기록은 git 이력에 있다.

## 룸 링크 (2026-10-02)

**설정 › 숙소 정보 › 「방 링크」** 안쪽 탭(`/admin/settings/properties/room-links`, 2026-12-07 0-D ④). 예전 사이드바 「운영 관리자」 묶음의
「룸 링크」 줄(nav id `ops-room-links`)은 뺐고, 옛 주소 `/admin/ops/room-links` 는 새 주소로 보내기만 한다.
판매 캘린더와 **따로 주는 권한**(`room_links.access`) — 사용자 상세 → 권한에서 개인 부여, 어드민는 역할로 받는다.
권한이 없으면 「방 링크」 탭이 안 보이고, 주소로 들어와도 들어갈 수 없다(숙소 정보 「건물」 탭으로).

- 배치(2026-10-15 화이트 리디자인 · 2026-11-30 unslop): 위 요약 한 줄 · 검색 → 왼쪽 건물 목록 → 가운데 **객실 표**(건물 머리 ·
  Booking.com 건물 줄 · 객실 줄, 카드 아님) → 오른쪽 상세(유닛별 Airbnb 링크 열기 · 복사 · 편집). 줄 「복사」 대상은 모바일과 같은
  `pickRowCopyUnit`(쉬는 계정 제외), 저장은 `expectedUpdatedAt` 로 먼저 고친 사람 보호(2026-12-03).
- 스타일은 `src/components/admin/ops/room-links-white.css`(`.adm .rlw-*`, 콘솔 토큰만). 문구는 `dictionary.roomLinks`(ko/ja/en, 표 화면은 `roomLinks.white`).
- 도메인 계약: `docs/product/35-room-links.md`.
- **판매 캘린더 「OTA 바로가기」(2026-12-03)** — 판매 캘린더 + 룸 링크 권한이 둘 다 있으면(권한 A, 서버가 거른다) 편집 모드가 아닐 때
  객실 이름이 단추가 되고, 누르면 이름 칸에 붙는 320px 팝오버(Airbnb · Booking.com 묶음, 줄 40px · 터치 48px, Esc · 바깥 클릭 닫기).
  링크가 없으면 「복사한 주소 붙여 넣기」로 그 자리에서 연결. 예약 패널 「예약」 묶음에는 「Airbnb/Booking.com에서 이 예약 열기」(40px 옅은 보라, 새 탭).
  Booking.com 은 관리 화면 주소가 비어도 숙소 ID 가 있으면 「관리 화면 열기」, 손님 페이지만 있으면 묶음 안 「관리 화면 연결」(관리 화면 주소 붙여 넣기, 손님 주소 · 메모 유지).
  열 너비 · 편집 모드 선택은 그대로. 자세히는 35번 「판매 캘린더 OTA 바로가기」.

## 권한 없음 화면 (2026-10-21)

- **PC 에서 관리자 웹 권한(`admin_web.access`)이 없으면 `/admin/no-access`** 로 보낸다(`requireAdminSession` · `requireAdminPageSession` · `/admin`).
  예전엔 `/mobile` 로 보냈는데 PC 에선 폰 너비로만 떠서 어색했다(사용자). 화면: 관리자 셸 없이 가운데 카드 — 「관리자 화면을 쓸 권한이 없어요」 ·
  「필요하면 개발자에게 요청해 주세요」 · 「출퇴근 · 청소 · 요청은 휴대폰 앱에서」 · 로그아웃. 로고는 앱 아이콘 마크 + 굵은 sans 「Foldy」(사이드 메뉴와 같음, 2026-10-22). 「모바일로 열기」 버튼은 두지 않는다(PC 에서 모바일 화면은 쓰지 않음).
  권한이 생기면 같은 주소가 `/admin` 으로 보낸다. 폰 · 태블릿은 미들웨어가 `/admin` 을 먼저 `/mobile` 로 보내므로 여기 오지 않는다.
- **대시보드 안 한 메뉴의 권한이 없으면** 공용 `AdminNoAccess`(`src/components/admin/shared/admin-no-access.tsx`) — 「이 화면을 볼 권한이 없어요」 ·
  「필요하면 개발자에게 요청해 주세요」. 콘솔 빈 상태(`.card .state`)와 같은 모양, 자물쇠 아이콘. 근태 처리 · 급여 · 시급 · 교통비 · 직원 상세 · 연차에 적용
  (예전엔 「데이터 없음」 문구를 빌려 써서 권한 문제인지 헷갈렸다). 새 메뉴도 권한 없음은 이 카드를 쓴다. 문구 `dictionary.admin.shared.noAccess*` (ko/ja/en).
- **읽기 실패는 공용 `AdminLoadError`(같은 파일, 2026-11-11)** — 「이 화면을 불러오지 못했어요」 · `admin.shared.loadErrorTitle` · `loadErrorBody`(ko/ja/en). 빈 목록 · 「데이터 없음」으로 숨기지 않는다. 첫 사용: 교통비 화면.
- **줄 누르면 열기는 키보드로도 — 공용 `rowActivateProps`(`src/components/admin/shared/row-activate.ts`, 2026-11-11).** `<tr onClick>` · 목록 줄에 붙이면 Tab 으로 닿고 Enter · Space 로 연다(줄 안 단추에서 누른 키는 제외), 초점 테두리는 `[data-row-activate]:focus-visible`. 첫 사용: 근태 큐 · 급여 · 직원 상세.
- **모양 다듬기(2026-10-22, Apple 스타일 시안 승인):** 전체 화면 — 카드 없이 연회색(#F5F5F7) 바탕 가운데에 자물쇠 아이콘(회색 원) · 제목
  「관리자 화면 권한이 없어요」(28px) · 회색 설명 두 줄 · **회색 캡슐 로그아웃**(보조 동작) · 맨 아래 휴대폰 앱 한 줄(휴대폰 아이콘). 로고는 왼쪽 위에 작게.
  작은 영문 라벨 · 회색 안내 상자는 뺐다. 메뉴 권한 없음(`AdminNoAccess`) — 카드 · 그림자 없이 본문 가운데에 아이콘 · 제목(17px) · 설명만.
  시안: https://claude.ai/artifact/SvFryUcRbE7bBRY8PenJqR
- **다듬기(2026-11-30, unslop 시안 승인):** 공용 오류 화면(`AppErrorScreen`)과 한 모양으로 — 바탕 흰색, 자물쇠는 모서리 16 네모(#F2F1F6),
  제목 24px · 줄 균형(영어 마지막 단어만 떨어지던 것 해결), 로그아웃은 모서리 12 · 높이 44 · 최소 폭 160 회색 단추, 휴대폰 안내 글자 #6B6977(대비 5.4:1,
  예전 #86868B 3.3:1 은 기준 미달), 내용은 살짝 위(아래 여백 12vh 추가). 문구 · 동작 · 권한은 그대로. 시안: https://claude.ai/artifact/ArCWXzwsi3CuEBhdHJJCAY

## 실시간 갱신 (2026-10-29)

- 열어 둔 콘솔도 다른 사람이 바꾼 것이 새로고침 없이 보인다. 공용 `LiveRefresh`(`src/components/shared/live-refresh.tsx`, 모바일과 같은 부품) —
  테이블 변경 신호만 받아 `router.refresh()`, select RLS 를 통과한 신호만 온다. 규칙 · 한계(삭제 신호 없음)는 `docs/product/16-mobile-navigation.md`
  「실시간 갱신 — 공용」. 테이블 하나짜리 `AdminLiveRefresh` 는 그 래퍼로 남겼다(연차 승인).
- 붙은 화면: 대시보드 홈(오늘 할 일 · 요청 · 근태 확인 — Beds24 예약 신호는 그대로) · 할 일 · 주문 · 수리(목록 · 상세) · 분실물 · 근태 대기열(출퇴근 기록 · 정정 · 교통비 · 연차) ·
  연차 승인 · 채용(기존).
- 알림 벨은 서버 렌더가 아니라 스스로 불러오므로 `useLiveRefresh(notificationLiveSources(나), 다시 불러오기)` — 내 알림이 생기면 숫자 · 목록이 바로 바뀐다.


## 근태 콘솔 표기 규칙 (2026-11-13)

탭 줄 이름은 「개요 · 출근자 명단 · 검토 목록 · 급여 검토 · 시급 · 교통비 검토 · 연차」. 숫자 배지는 할 일(검토 · 교통비 · 출근자 명단)만 — 「급여 검토」에는 달지 않는다. 역할 · 인증 방식은 코드값이 아니라 사전 이름, 날짜는 로캘 포매터 하나(위 날짜 규칙). 자세히: `docs/product/24-attendance-workflow.md` 「PC 근태 콘솔 다듬기」.

- **날짜 범위 피커 라벨 굵기(2026-11-16)**: `AdminDateRangePicker` 의 날짜 글자(`.datepick .v`)는 500, 가운데 대시 400 — 모든 관리자 화면 공통(위계는 굵기가 아니라 크기).

### 공용 글자 규칙 보강 (2026-12-01)
- 라벨 · 머리글 · 작은 제목은 **대문자 + 자간 넓힘 금지** — 문장 표기, `letter-spacing: 0`, 굵기 600 이하. 굵기 700 이상은 한 화면의 큰 제목(약 22px 이상)과 금액 · 큰 숫자만. 예외: 초대코드 · 시간 입력의 고정폭 자간.
- 판매 캘린더(`ops-console` 의 opsg / opsp 격자)와 인쇄 · PDF 문서는 이 정리에서 제외.
- 내보내기: 매출 · 가동률 · 두 기간 비교는 클라이언트가 기간 · 달 · 건물을 날것 값(`YYYY-MM`, 모드, 범위, 정식 이름)으로만 보내고, 글자(기간 · 달 이름 · 건물 · 객실 이름)는 서버가 세션 언어로 만든다(`src/lib/ops-export-labels.ts`, CLAUDE.md 4b).

## 떠 있는 유라 (2026-12-14, AI 손님 메시지 화면 층 · 커밋 전)
- `admin-shell.tsx` 에 한 번(`YuraFloat surface="admin"`). 보이는 사람 · 회사 AI 판정은 모바일과 같은 서버 판정 `readYuraSnapshot()` · GET `/api/yura/snapshot`.
- 크기 88px(2026-12-15 68 에서 키움 — 「PC 에선 더 작아 보여」, 낮은 창도 88), 오른쪽 아래에서 시작, 놓은 자리 그대로(자리는 저장 안 함 — 문서 16 「떠 있는 유라」), 판에 「처음 자리로」 · 「왼쪽 아래로」. 다녀오기는 위아래로만, 스크롤해도 숨지 않음. PC 는 마우스를 조금 움직이면 끌기 시작, 초점이 있으면 화살표 키(16px · Shift 64px)로도 옮김. 칸 왼쪽 끝은 사이드바 레일 폭(마우스를 올려 펼친 폭이 아님).
- 누르면 공용 팝오버(카드 테두리 없음): 「답을 기다리는 손님 N」 → `/admin/messages?c=<id>`, 관리 권한(`guest_messages.manage`)이면 「AI 설정」 → `/admin/messages?tab=settings`, 유라 설정 · 오늘은 숨기기. 모바일 화면으로 가는 링크 없음.
- 끌기 안내 문구는 마우스용 따로(`dragHintMouse`).
- 「유라 다시 보이기」(2026-12-14 사용자 결정 · 2026-12-15 문구): 오늘 숨겼을 때만 · 유라를 볼 수 있는 사람에게만 사이드바 맨 아래(설정 묶음 뒤)에 공용 `.navi` 줄 하나(`navi--action` 버튼, 접힌 레일에선 눈 아이콘 + `aria-label`). 누르면 토스트 「되돌리기」와 같은 `showYuraAgain()` 으로 바로 다시 나타남, 자정에 풀리면 줄도 사라짐. 모바일로 가는 링크 없음.
- 말 거는 횟수 · 오늘 숨김만 사람마다 localStorage(`foldy.yura.float.v1.admin.<userId>`), 자리는 저장 안 함. 자세한 내용 51a §8.
