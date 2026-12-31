import {
  CalendarRange,
  DoorOpen,
  Bell,
  BellRing,
  BookText,
  Building2,
  ListChecks,
  CalendarCheck2,
  CalendarCog,
  CalendarDays,
  ChartPie,
  Globe,
  CircleDollarSign,
  ClipboardCheck,
  Clock,
  Gauge,
  House,
  Inbox,
  Link2,
  Bug,
  Megaphone,
  MessageSquareWarning,
  MessagesSquare,
  Package,
  Recycle,
  ScrollText,
  Plug,
  Bot,
  Settings,
  Sparkles,
  SprayCan,
  TrendingUp,
  UserCog,
  UserRoundCheck,
  UserSearch,
  Users,
  Wallet,
  Wrench,
  Zap,
} from "lucide-react";
import type { ComponentType, SVGProps } from "react";
import { hasAdminWebAccess, type Capability } from "@/config/capabilities";
import { sessionHasFeature, type FeatureKey } from "@/config/features";
import type { Role } from "@/config/roles";
import {
  getLocalizedText,
  type Locale,
  type LocalizedText,
} from "@/lib/i18n";

import { compactTabTerms, navTerms as localizedNavigationLabels } from "@/lib/navigation-terms";

export type NavigationIcon = ComponentType<SVGProps<SVGSVGElement>>;

export type NavigationItem = {
  id: string;
  label: LocalizedText;
  /**
   * 하단 탭바 **전용** 축약 라벨. 없으면 `label` 을 쓴다.
   *
   * 탭은 10.5px 글자에 폭이 ~72px뿐이라 긴 이름이 줄바꿈돼 탭바 높이를 밀어낸다. 그렇다고
   * 축약형을 `label` 자체로 두면 **폭이 넉넉한 사이드 메뉴까지** 줄어든 이름을 쓰게 된다 —
   * 실제로 「게스트 피드백」이 사이드 메뉴에서도 「피드백」으로 나오고 있었다(2026-08-11).
   * 좁은 자리의 제약이 넓은 자리의 이름을 깎지 않도록 둘을 분리한다.
   */
  shortLabel?: LocalizedText;
  href: string;
  icon: NavigationIcon;
  /**
   * 이 메뉴를 보려면 필요한 권한 키.
   *
   * 없으면 어드민 웹에 들어올 수 있는 전원에게 보인다 — 대부분의 페이지가 그렇다(별도 게이트가
   * 없으므로 숨기면 오히려 틀린다).
   *
   * **역할 배열을 여기 적지 않는다.** 적는 순간 「누가 이 기능을 쓸 수 있는가」의 정의가 페이지
   * 게이트와 내비 두 곳이 되고, 반드시 갈라진다. 권한 키만 참조한다
   * (`docs/engineering/14-permission-architecture.md`).
   *
   * 필터는 UX일 뿐 보안이 아니다. `AdminShell` 은 클라이언트 컴포넌트라 메뉴 목록 자체는 번들에
   * 들어 있고, 실제 차단은 페이지·서버 액션·RLS 가 한다.
   */
  capability?: Capability;
  /** `capability` 대신 이 키 중 하나만 있어도 보인다 — 급여 결재자(`payroll.approve`)가 급여 화면을 찾게(2026-10-26). */
  orCapabilities?: readonly Capability[];
  /**
   * 회사별 기능 스위치(D11, `src/config/features.ts`) — 이 회사에서 그 기능이 꺼져 있으면 메뉴 · 하단 탭 · 탭 편집 후보에서
   * 빠진다. 판정은 서버가 실어 보낸 `session.enabledFeatures` 하나만 본다. UX 필터일 뿐(실제 차단은 페이지 · 서버 액션).
   */
  feature?: FeatureKey;
  /** 레일 · 사이드바 아이콘 키(`NAV_GLYPHS`) — 없으면 `id`. 합친 메뉴 줄이 다른 탭 화면으로 보일 때 그 화면 아이콘을 쓰게(0-H). */
  glyph?: string;
};

const mobileNavHome = {
  id: "home",
  label: localizedNavigationLabels.mobile.home,
  href: "/mobile",
  icon: House,
} as const satisfies NavigationItem;

const mobileNavCalendar = {
  id: "calendar",
  label: localizedNavigationLabels.mobile.calendar,
  href: "/mobile/calendar",
  icon: CalendarCheck2,
} as const satisfies NavigationItem;

// 판매 캘린더 — `ops_calendar.view`(어드민 · 매니저, 핫픽스 2026-12-11) 보유자에게만 보인다. 데스크톱 `/admin/ops/calendar` 의 모바일판.
// docs/product/33-calendar-write-features.md → 「모바일 판매 캘린더」 참고.
const mobileNavOpsCalendar = {
  id: "ops-calendar",
  label: localizedNavigationLabels.mobile.opsCalendar,
  shortLabel: localizedNavigationLabels.mobile.opsCalendarShort,
  href: "/mobile/ops/calendar",
  icon: CalendarCog,
  capability: "ops_calendar.view",
  orCapabilities: ["ops_admin.access"],
} as const satisfies NavigationItem;

// 룸 링크(운영 관리자 구역) — `room_links.access` 보유자에게만. 데스크톱 `/admin/settings/properties/room-links`(설정 › 숙소 정보 › 방 링크) 의 모바일판(보기 · 열기 ·
// 복사, 고치기는 대시보드). See docs/product/35-room-links.md → 「모바일」.
const mobileNavRoomLinks = {
  id: "ops-room-links",
  label: localizedNavigationLabels.mobile.roomLinks,
  shortLabel: localizedNavigationLabels.mobile.roomLinksShort,
  href: "/mobile/ops/room-links",
  icon: Link2,
  capability: "room_links.access",
} as const satisfies NavigationItem;

// 가동률(운영 관리자) — 데스크톱 `/admin/ops/occupancy` 의 모바일 요약판(2026-10-15, 시안 Occ-Phone · Fold · Tablet).
// 데스크톱 페이지가 관리자 웹 역할 + `ops_admin.access` 를 둘 다 요구하므로 모바일도 같다(`MOBILE_ADMIN_WEB_ONLY_IDS`).
// docs/product/34-metrics-and-automation.md → 「모바일 가동률」 참고.
const mobileNavOpsOccupancy = {
  id: "ops-occupancy",
  label: localizedNavigationLabels.mobile.opsOccupancy,
  href: "/mobile/ops/occupancy",
  icon: ChartPie,
  capability: "ops_admin.access",
} as const satisfies NavigationItem;

// 매출(운영 관리자) — 데스크톱 `/admin/ops/revenue` 의 모바일 요약판(2026-10-15, 시안 Rev-Phone · Fold · Tablet).
// 권한은 가동률과 같다 — 관리자 웹 역할 + `ops_admin.access`(`MOBILE_ADMIN_WEB_ONLY_IDS`). 아이콘은 데스크톱 매출과 같은 TrendingUp.
// docs/product/34-metrics-and-automation.md → 「모바일 매출」 참고.
const mobileNavOpsRevenue = {
  id: "ops-revenue",
  label: localizedNavigationLabels.mobile.opsRevenue,
  href: "/mobile/ops/revenue",
  icon: TrendingUp,
  capability: "ops_admin.access",
} as const satisfies NavigationItem;

// 손님 나라(운영 관리자) — 데스크톱 `/admin/ops/countries` 의 모바일판(2026-12-17, 문서 59). 권한은 가동률 · 매출과 같다.
const mobileNavOpsCountries = {
  id: "ops-countries",
  label: localizedNavigationLabels.mobile.opsCountries,
  shortLabel: localizedNavigationLabels.mobile.opsCountriesShort,
  href: "/mobile/ops/countries",
  icon: Globe,
  capability: "ops_admin.access",
} as const satisfies NavigationItem;

// 자동화(운영 관리자) — 데스크톱 `/admin/ops/automation` 의 모바일판(2026-10-15, 시안 AutoM-Phone · Fold · Tablet).
// 모바일에서도 PC 와 같은 일을 다 한다(켜기 · 미리보기 · 지금 보내기 · 실행 기록 · 설정 · 담당자). 권한은 가동률 · 매출과 같다 —
// 관리자 웹 역할 + `ops_admin.access`(`MOBILE_ADMIN_WEB_ONLY_IDS`), 설정 · 발송은 서버 액션이 `automation.manage` 를 다시 본다.
// 아이콘은 데스크톱 자동화와 같은 Zap. See docs/product/36-automation-control.md → 「모바일 자동화」.
const mobileNavOpsAutomation = {
  id: "ops-automation",
  label: localizedNavigationLabels.mobile.opsAutomation,
  href: "/mobile/ops/automation",
  icon: Zap,
  capability: "ops_admin.access",
} as const satisfies NavigationItem;

// 청소(2026-10-28) — 배정 담당(`cleaning.assign`)의 청소 현황판. 알바는 「오늘 내 방」에서 시작 · 끝내기를 하므로 이 메뉴가 없다.
// 목록에 없는 방 · 셋팅 청소는 「오늘 내 방」 아래 링크(`/mobile/cleaning?work=1`)로 들어간다. docs/product/07-cleaning-workflow.md
const mobileNavCleaning = {
  id: "cleaning",
  label: localizedNavigationLabels.mobile.cleaning,
  href: "/mobile/cleaning",
  icon: Sparkles,
  capability: "cleaning.assign",
} as const satisfies NavigationItem;

// 내 시프트 · 오늘 내 방(2026-10-20) — 알바가 일할 날을 신청하고, 배정된 방을 본다. 청소 작업자(`cleaning.work`)만.
// docs/product/37-cleaning-shift-assignment.md 참고.
const mobileNavShift = {
  id: "shift",
  label: localizedNavigationLabels.mobile.shift,
  href: "/mobile/shift",
  icon: CalendarRange,
  capability: "cleaning.work",
} as const satisfies NavigationItem;

const mobileNavMyRooms = {
  id: "my-rooms",
  label: localizedNavigationLabels.mobile.myRooms,
  shortLabel: localizedNavigationLabels.mobile.myRoomsShort,
  href: "/mobile/shift/today",
  icon: DoorOpen,
  capability: "cleaning.work",
} as const satisfies NavigationItem;

const mobileNavRequests = {
  id: "requests",
  label: localizedNavigationLabels.mobile.requests,
  href: "/mobile/requests",
  icon: ClipboardCheck,
} as const satisfies NavigationItem;

// 메뉴 합치기(0-H, 2026-12-07) — 「공지 · 게시판」 한 줄. 화면 안 탭(공지 | 게시판)은 아래 `mobileNavSections`.
const mobileNavAnnouncements = {
  id: "announcements",
  label: localizedNavigationLabels.mobile.announcementsBoard,
  shortLabel: localizedNavigationLabels.mobile.announcementsShort,
  href: "/mobile/announcements",
  icon: BellRing,
} as const satisfies NavigationItem;

// Todo / 공유 할 일 — 사이드 메뉴 항목 + 하단 바 고정 후보.
// docs/product/18-todo-task-workflow.md 참고.
const mobileNavTasks = {
  id: "tasks",
  label: localizedNavigationLabels.mobile.tasks,
  href: "/mobile/tasks",
  icon: ListChecks,
  feature: "tasks",
} as const satisfies NavigationItem;

// 직원 제안 / 의견함 — 사이드 메뉴 항목 + 하단 바 고정 후보.
// docs/product/22-staff-suggestions-workflow.md 참고.
const mobileNavSuggestions = {
  id: "suggestions",
  label: localizedNavigationLabels.mobile.suggestions,
  href: "/mobile/suggestions",
  icon: Inbox,
  feature: "suggestions",
} as const satisfies NavigationItem;

// 버그 신고 — 내부 제품/시스템 문제 신고. 일부러 사이드 메뉴 내비
// 목록(고정 가능한 하단 바 풀도 아님)에 넣지 않았다. 로그아웃 옆
// 사이드바 푸터에 있는 유틸리티다. docs/product/25-bug-report-workflow.md + docs/product/16-mobile-navigation.md 참고.
export const mobileNavBugs = {
  id: "bugs",
  label: localizedNavigationLabels.mobile.bugs,
  href: "/mobile/bugs",
  icon: Bug,
} as const satisfies NavigationItem;

// 로그(활동 기록, 2026-12-07) — 누가 · 언제 · 무엇을 바꿨는지(직원 + 시스템). 키 `activity_log.view`(대표 · 전무 · 개발자 기본,
// 개인 부여 가능). 사이드 메뉴 목록(업무 · 소통)에는 넣지 않고 메뉴 서랍 맨 아래 「계정 설정 · 버그 신고」 바로 위에 따로 그린다
// (셸이 `pinnedItems` 로 넘김). 하단 탭 후보에는 들어간다. docs/product/57-activity-log.md §9 · 16-mobile-navigation.md.
export const mobileNavActivityLog = {
  id: "activity-log",
  capability: "activity_log.view",
  label: localizedNavigationLabels.mobile.activityLog,
  href: "/mobile/activity-log",
  icon: ScrollText,
} as const satisfies NavigationItem;

// 근태 / Attendance (출근/퇴근, 실시간 타이머, 촬영) — 구현된 사이드 메뉴 항목 + 고정 가능한
// 하단 바 후보. docs/product/24-attendance-workflow.md 참고.
const mobileNavAttendance = {
  id: "attendance",
  label: localizedNavigationLabels.mobile.attendance,
  href: "/mobile/attendance",
  icon: Clock,
} as const satisfies NavigationItem;

// 급여 준비(2026-10-25) — 알바 한 달 급여를 이름별로 보고 손 입력을 채운다. 키 `payroll.view`(입력은 서버 액션이 `payroll.manage` 를 다시 본다).
// docs/product/39 §5-A 참고.
const mobileNavPayroll = {
  id: "payroll",
  label: localizedNavigationLabels.mobile.payroll,
  shortLabel: localizedNavigationLabels.mobile.payrollShort,
  href: "/mobile/payroll",
  icon: Wallet,
  capability: "payroll.view",
  orCapabilities: ["payroll.approve"],
} as const satisfies NavigationItem;

// 게스트 피드백 — 수동 컴플레인 + 외부 리뷰. 메뉴 합치기 2/4(0-H)부터 따로 된 메뉴 줄이 아니라 「손님 메시지」 줄의 탭이다.
// 손님 메시지를 못 보는 사람에게는 그 줄이 이 모양(이름 · 아이콘 · 주소)으로 보인다(`presentMobileNavItem`). 문서 25.
export const mobileNavComplaints = {
  id: "complaints",
  label: localizedNavigationLabels.mobile.complaints,
  shortLabel: localizedNavigationLabels.mobile.complaintsShort,
  href: "/mobile/complaints",
  icon: MessageSquareWarning,
} as const satisfies NavigationItem;

// 손님 메시지(2026-11-13) — OTA 손님 대화 보기 · 답장. 메뉴 합치기 2/4(0-H)부터 「메시지 | 피드백」 두 탭을 품은 줄이라
// 탭 하나라도 보이면 보인다(`canSeeMobileNavItem` 이 `mobileNavSections.messages` 로 판정 — 아래 capability 는 메시지 탭 것).
// 사이드 메뉴 + 하단 탭 후보. docs/product/47-guest-messaging.md §5-2
const mobileNavMessages = {
  id: "messages",
  label: localizedNavigationLabels.mobile.messages,
  shortLabel: localizedNavigationLabels.mobile.messagesShort,
  href: "/mobile/messages",
  icon: MessagesSquare,
  capability: "guest_messages.view",
} as const satisfies NavigationItem;

// 넘긴 일(2026-12-14) — AI 가 사람에게 넘긴 손님 메시지 대기함. 답장할 수 있는 사람(`guest_messages.reply`)만.
// 사이드 메뉴 맨 위 + 하단 탭 후보. 페이지 문도 같은 판정(`canSeeMobileNavItem`). docs/product/51a §4-3
export const mobileNavHandoffs = {
  id: "handoffs",
  label: localizedNavigationLabels.mobile.handoffs,
  href: "/mobile/handoffs",
  icon: Inbox,
  capability: "guest_messages.reply",
} as const satisfies NavigationItem;

// 하단 탭 바는 가운데 액션("추가") 버튼을 쓰므로 탭이 4개뿐이다.
// "청소"는 하단 바가 아니라 사이드 메뉴(햄버거)에 일부러 둔다.
export const mobileBottomNavigation = [
  mobileNavHome,
  mobileNavCalendar,
  mobileNavRequests,
  mobileNavAnnouncements,
] as const satisfies readonly NavigationItem[];

// Operational ordering: 진입점 → 일일 코어(예약·청소·할일·요청·근태) → 커뮤니케이션(공지 · 게시판 한 줄·제안함)
// → 참조(직원 목록). 리넨 반품은 0-H 3/4 부터 「요청」 줄 안 탭. 버그 신고는 일부러 뺐다(사이드바 푸터, 로그아웃 옆).
export const mobileSidebarNavigation = [
  mobileNavHandoffs,
  mobileNavHome,
  mobileNavCalendar,
  mobileNavCleaning,
  mobileNavShift,
  mobileNavMyRooms,
  mobileNavTasks,
  mobileNavRequests,
  mobileNavAttendance,
  mobileNavPayroll,
  mobileNavAnnouncements,
  mobileNavSuggestions,
  mobileNavMessages,
  {
    id: "directory",
    label: localizedNavigationLabels.mobile.directory,
    shortLabel: localizedNavigationLabels.mobile.directoryShort,
    href: "/mobile/directory",
    icon: Users,
  },
  // 사용자 관리(2026-10-20) — 데스크톱 `/admin/users` 의 모바일판(멤버 · 권한 · 초대코드). 대시보드 메뉴와 같은 판정
  // `canManageUsersInOrg`(대표 · 전무 · 위임받은 사람 · 그 회사 활성 멤버인 운영자 — 화면 문 · 액션과 같은 함수)로만 보인다. See docs/product/17-user-profile-directory.md → 「모바일 사용자 관리」.
  {
    id: "users",
    label: localizedNavigationLabels.mobile.users,
    href: "/mobile/users",
    icon: UserCog,
    capability: "user.manage",
  },
  // 알림 설정(N4, 2026-12-14) — 회사가 있는 사람 모두(권한 키 없음). 내 알림은 누구나, 회사 알림 칸은 `automation.manage` 만
  // 화면 안에 보인다(저장은 서버 액션이 다시 막는다). 데스크톱 `/admin/settings/notifications` 와 데이터 · 액션을 같이 쓴다.
  // See docs/planning/24-notification-batch-plan.md §8 N4.
  {
    id: "notification-settings",
    label: localizedNavigationLabels.mobile.notificationSettings,
    href: "/mobile/settings/notifications",
    icon: Bell,
  },
  // 연결(PMS 0-C-3, 2026-12-03) — 회사의 Slack · Beds24 연결 상태 · 연결하기. 데스크톱 `/admin/settings/integrations` 의
  // 모바일판. 보기 키 `integrations.read`(대표 · 전무 기본 + 개인 부여) — 바꾸기는 화면 안에서 `integrations.manage`.
  // See docs/product/56-integrations-settings.md.
  {
    id: "integrations",
    label: localizedNavigationLabels.mobile.integrations,
    href: "/mobile/settings/integrations",
    icon: Plug,
    capability: "integrations.read",
  },
  // AI(2026-12-18) — 회사 AI 켜짐 · 멈춤 · 이번 달 사용량 · 동의. 데스크톱 `/admin/settings/ai` 의 모바일판(세팅 마법사는 PC 만).
  // 보기 키 `guest_messages.view`(어드민 · 매니저) — 멈추기 · 다시 켜기 · 동의 거두기는 서버 액션이 단계별로 다시 막는다.
  // See docs/product/51a-ai-guest-messaging-stage1-design.md §12-1.
  {
    id: "ai-settings",
    label: localizedNavigationLabels.mobile.aiSettings,
    href: "/mobile/settings/ai",
    icon: Bot,
    capability: "guest_messages.view",
  },
] as const satisfies readonly NavigationItem[];

/**
 * 운영 관리자 메뉴(모바일) — **일반 메뉴와 섞지 않는다**(2026-10-01 사용자 지시). 데스크톱 사이드바가 「운영 관리자」
 * 묶음을 맨 아래 따로 두는 것과 같다(`adminNavGroupOf` → `ops`). 사이드 메뉴 아래쪽에 제목을 단 별도 구역으로 그린다.
 * 하단 탭 편집 후보에는 **넣는다**(2026-10-02 사용자 지시 — 판매 캘린더를 탭에 고정) — 후보 목록 맨 뒤. 권한이 없으면
 * 사이드 구역째 · 후보에서도 사라진다(셸의 `canSeeMobileNavItem`).
 */
export const mobileOpsAdminNavigation = [
  mobileNavOpsOccupancy,
  mobileNavOpsRevenue,
  mobileNavOpsCountries,
  mobileNavOpsAutomation,
  mobileNavOpsCalendar,
  mobileNavRoomLinks,
] as const satisfies readonly NavigationItem[];

// ── 사용자별 하단 바 맞춤 ────────────────────────────────────────
// 가운데 FAB 는 각 사용자가 모바일 하단 탭 바에 둘 기능을
// 고르는 편집기를 연다. 고를 수 있는 풀은 모바일 사이드 메뉴이고
// 고른 id 는 사용자별로 저장된다(profiles.bottom_nav_tabs).

/** 사용자가 고정할 수 있는 하단 탭 최대 개수(가운데 FAB 는 항상 보인다). */
export const MAX_BOTTOM_NAV_TABS = 4;

/** 새/미설정 사용자의 기본 하단 바 탭 id. */
export const defaultBottomNavTabIds = [
  "home",
  "calendar",
  "requests",
  "announcements",
] as const satisfies readonly string[];

/** 사용자가 하단 바에 고정할 수 있는 기능(사이드 메뉴 + 운영 관리자 구역, 사용자별로 걸러짐). */
export const customizableBottomNavItems = [
  ...mobileSidebarNavigation,
  ...mobileOpsAdminNavigation,
  mobileNavActivityLog,
] as const satisfies readonly NavigationItem[];

/**
 * 가운데 단추 「빠른 실행」 — 웹 시트(`quick-actions.tsx`) · 직원 앱(`/api/app/v1/me` 의 `quickActions`)이 같은 목록 · 같은 판정을 쓴다.
 * `anyCapability` 가 없으면 모두에게, 있으면 그중 하나라도 가진 사람에게만. UX 필터일 뿐이다(실제 차단은 페이지 · 서버 액션 · RLS).
 */
export const mobileQuickActions = [
  // 배정 담당(`cleaning.assign`)은 현황판(`/mobile/cleaning`), 청소 작업만 하는 사람(`cleaning.work` 는 있고 배정 권한은 없음)은
  // 「오늘 내 방」으로 간다(2026-12-31 결정 2, planning/23a §7-25). 예전 작업 목록은 「오늘 내 방」 안의 링크(`/mobile/cleaning?work=1`)로 계속 열린다.
  {
    id: "cleaning",
    href: "/mobile/cleaning",
    anyCapability: ["cleaning.assign", "cleaning.work"],
    alternate: { has: "cleaning.work", lacks: "cleaning.assign", href: mobileNavMyRooms.href },
  },
  { id: "maintenance", href: "/mobile/maintenance/new" },
  { id: "lostItem", href: "/mobile/lost-found/new" },
  { id: "order", href: "/mobile/orders/new" },
] as const satisfies readonly {
  id: string;
  href: string;
  anyCapability?: readonly Capability[];
  /** `has` 는 있고 `lacks` 는 없는 사람에게는 `href` 대신 이 주소를 준다. */
  alternate?: { has: Capability; lacks: Capability; href: string };
}[];

export type MobileQuickAction = { id: (typeof mobileQuickActions)[number]["id"]; href: string };

/** 이 사람이 그 빠른 실행을 눌렀을 때 열 주소 — **주소 판정은 여기 한 곳**(웹 홈 · 웹 시트 · 앱 `/me`). */
export function mobileQuickActionHref(action: (typeof mobileQuickActions)[number], capabilities: readonly string[]): string {
  if (!("alternate" in action)) return action.href;
  const { has, lacks, href } = action.alternate;
  return capabilities.includes(has) && !capabilities.includes(lacks) ? href : action.href;
}

/** 이 사람에게 보이는 빠른 실행과 그 사람이 열 주소 — 웹 시트와 앱 `/me` 가 이 함수 하나만 쓴다. */
export function visibleMobileQuickActions(capabilities: readonly string[]): MobileQuickAction[] {
  return mobileQuickActions
    .filter((action) => !("anyCapability" in action) || action.anyCapability.some((key) => capabilities.includes(key)))
    .map((action) => ({ id: action.id, href: mobileQuickActionHref(action, capabilities) }));
}

/**
 * 권한 키에 더해 **관리자 웹 역할**도 요구하는 운영 관리자 항목인가(셸이 함께 거른다).
 *
 * 판매 캘린더는 쓰기 액션이 관리자 세션을 거쳐 역할도 본다. 가동률 · 매출 · 자동화는 데스크톱 페이지가 관리자 웹 역할을 요구해서 같다.
 * **룸 링크는 아니다** — 보기 · 열기 · 복사뿐이라 권한 키만
 * 받으면 현장 역할도 쓴다(2026-10-05, 사용자 상세에서 개인 부여).
 * 설정 › 연결(`integrations`, 0-C-3)도 여기 — 화면의 서버 액션이 `getAdminSessionForApi()` 를 거쳐 관리자 웹을 요구한다.
 * 페이지 문(`src/app/mobile/settings/integrations/gate.ts`)도 같은 `canSeeMobileNavItem` 을 쓴다.
 */
const MOBILE_ADMIN_WEB_ONLY_IDS: ReadonlySet<string> = new Set([
  "ops-calendar",
  "ops-occupancy",
  "ops-revenue",
  "ops-countries",
  "ops-automation",
  "integrations",
]);
export function isMobileOpsAdminNavItem(id: string): boolean {
  return MOBILE_ADMIN_WEB_ONLY_IDS.has(id);
}

/**
 * 이 사람에게 보이는 내비 항목인가 — `capability` 가 없으면 전원, 있으면 그 권한 키를 가진 사람만.
 * UX 필터일 뿐이다(실제 차단은 페이지 · 서버 액션 · RLS).
 */
export function canSeeNavItem(item: object, capabilities: readonly string[] | null | undefined): boolean {
  const { capability, orCapabilities } = item as { capability?: Capability; orCapabilities?: readonly Capability[] };
  if (!capability) return true;
  return [capability, ...(orCapabilities ?? [])].some((key) => capabilities?.includes(key));
}

/** 메뉴 판정에 쓰는 세션 조각 — 셸은 `AppSession` 을 그대로 넘긴다. `user` 가 없으면(옛 · 테스트) 권한 키만 본다. */
type NavGateSession = {
  capabilities: readonly string[];
  enabledFeatures?: readonly FeatureKey[];
  user?: { role: Role; platformOperator: boolean };
} | null | undefined;

/**
 * 권한 키 판정 — 사용자 관리 줄(`user.manage`)도 같다(0-J J3): 세션 capabilities 는 서버가 화면 문 · 액션과 **같은 판정**
 * `capabilityAllowed`(멤버십 단계 + 그 회사 활성 멤버인 운영자)로 계산한 최종값이라, 키가 있으면 문 `canManageUsersInOrg` 도 참이다.
 */
function canSeeGatedNavItem(item: object, session: NavGateSession): boolean {
  return canSeeNavItem(item, session?.capabilities);
}

/**
 * 모바일 셸 메뉴(사이드 · 하단 탭 · 탭 편집 후보) 공용 필터 — 권한 키 + (해당 항목이면) 관리자 웹.
 * 페이지 문이 같은 함수를 쓰면 메뉴와 문이 갈라지지 않는다. UX 필터일 뿐(실제 차단은 페이지 · 서버 액션 · RLS).
 */
export function canSeeMobileNavItem(item: { id: string }, session: MobileNavSession): boolean {
  // 합친 메뉴 줄은 품은 탭 하나라도 보이면 보인다(0-H) — 줄 자체의 권한 키가 아니라 탭들로 판정한다.
  if (isMobileSectionId(item.id)) return visibleSectionTabs(item.id, session).length > 0;
  return canSeeMobileNavEntry(item, session);
}

type MobileNavSession = NavGateSession;

/** 항목 하나(합친 메뉴를 모르는) 판정 — 권한 키 + 기능 스위치 + 관리자 웹 전용 항목. */
function canSeeMobileNavEntry(item: { id: string }, session: MobileNavSession): boolean {
  return (
    canSeeGatedNavItem(item, session) &&
    canSeeFeatureNavItem(item, session) &&
    (!isMobileOpsAdminNavItem(item.id) || hasAdminWebAccess(session))
  );
}

/**
 * 회사별 기능 스위치(D11) 필터 — 항목에 `feature` 가 있으면 이 회사에서 그 기능이 켜져 있을 때만 보인다.
 * 모바일 셸 · 관리자 사이드바가 같은 함수를 쓴다. UX 필터일 뿐(실제 차단은 페이지 · 서버 액션).
 */
export function canSeeFeatureNavItem(
  item: object,
  session: { enabledFeatures?: readonly FeatureKey[] } | null | undefined,
): boolean {
  const { feature } = item as { feature?: FeatureKey };
  return !feature || sessionHasFeature(session, feature);
}

/**
 * 메뉴 합치기(0-H)로 없어진 메뉴 id → 그 화면을 품은 메뉴 id. `profiles.bottom_nav_tabs` 에 예전 id 가 남아 있어도
 * DB 를 고치지 않고 읽을 때 · 저장할 때 바꿔 읽는다(다음 저장 때 자연히 새 id 로 바뀐다).
 */
export const LEGACY_BOTTOM_TAB_IDS: Readonly<Record<string, string>> = {
  board: "announcements",
  complaints: "messages",
  "linen-return": "requests",
};

/** 예전 id 를 새 id 로 바꾸고 중복을 뺀다(순서 유지 · 먼저 나온 쪽). 모르는 id 는 그대로 둔다 — 거르기는 부르는 쪽. */
export function normalizeBottomNavTabIds(ids: readonly string[]): string[] {
  const out: string[] = [];
  for (const raw of ids) {
    const id = LEGACY_BOTTOM_TAB_IDS[raw] ?? raw;
    if (!out.includes(id)) out.push(id);
  }
  return out;
}

/** 저장된 하단 내비 id 를 순서 있는 내비 항목으로 바꾼다(최대 개수 적용). */
export function resolveBottomNavItems(
  ids: readonly string[] | null | undefined,
): NavigationItem[] {
  const byId = new Map<string, NavigationItem>(
    customizableBottomNavItems.map((item) => [item.id, item]),
  );
  const source = ids && ids.length > 0 ? normalizeBottomNavTabIds(ids) : defaultBottomNavTabIds;
  const seen = new Set<string>();
  const resolved: NavigationItem[] = [];

  for (const id of source) {
    if (seen.has(id)) continue;
    const item = byId.get(id);
    if (!item) continue;
    seen.add(id);
    resolved.push(item);
    if (resolved.length >= MAX_BOTTOM_NAV_TABS) break;
  }

  // 하단 바를 비워 두지 않는다 — 아무것도 확정되지 않으면 기본값으로 돌아간다.
  if (resolved.length === 0) {
    for (const id of defaultBottomNavTabIds) {
      const item = byId.get(id);
      if (item) resolved.push(item);
    }
  }

  return resolved;
}

/** 저장 전에 임의의 id 목록을 정리한다(유효, 중복 없음, 개수 제한). */
export function sanitizeBottomNavTabIds(ids: readonly string[]): string[] {
  const valid = new Set<string>(customizableBottomNavItems.map((item) => item.id));
  const seen = new Set<string>();
  const out: string[] = [];

  for (const id of normalizeBottomNavTabIds(ids)) {
    if (!valid.has(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= MAX_BOTTOM_NAV_TABS) break;
  }

  return out.length > 0 ? out : [...defaultBottomNavTabIds];
}

// ── 메뉴 합치기(0-H) — 메뉴 한 줄 안의 화면 탭 ─────────────────────────
// 메뉴 한 줄이 화면 둘 이상을 품을 때, 각 화면 머리 아래에 같은 탭 줄(`SectionTabs`)을 그린다. 주소는 화면마다 그대로다
// (알림 링크 · 북마크가 안 깨진다). 키 = 메뉴 항목 id, 첫 탭 = 그 메뉴 항목의 주소. 권한 · 회사별 기능 스위치는 메뉴와
// 같은 `canSeeMobileNavItem` 으로 거른다 — 보이는 탭이 하나뿐이면 탭 줄을 숨긴다. docs/product/16-mobile-navigation.md

export type MobileSectionTab = {
  id: string;
  label: LocalizedText;
  href: string;
  capability?: Capability;
  feature?: FeatureKey;
  /** 메뉴 숫자에 더하지 않는 탭 — 「처리할 것」이 아니라 알림용 숫자(오늘 리넨 기록 수). */
  excludeFromBadge?: true;
  /** 서랍 검색에서 이 탭 화면을 찾는 다른 말(예전 이름 등) — 화면에 그리지 않는다. */
  searchAliases?: readonly LocalizedText[];
};

export const mobileNavSections = {
  announcements: [
    { id: "announcements", label: localizedNavigationLabels.mobile.announcementsShort, href: "/mobile/announcements" },
    { id: "board", label: localizedNavigationLabels.mobile.board, href: "/mobile/board" },
  ],
  // 손님 메시지 | 피드백(2/4) — 메시지 탭만 권한 키가 있다. 못 보는 사람에겐 피드백 하나만 남아 탭 줄이 숨고, 메뉴 줄은 피드백으로 간다.
  messages: [
    {
      id: "messages",
      label: localizedNavigationLabels.mobile.messagesShort,
      href: "/mobile/messages",
      capability: "guest_messages.view",
    },
    { id: "complaints", label: localizedNavigationLabels.mobile.complaintsShort, href: "/mobile/complaints" },
  ],
  // 요청 + 리넨(3/4) — 탭 줄은 새로 만들지 않고 요청 화면의 기존 글자 탭 줄 끝에 「리넨」을 붙인다(`RequestsFilterView` ·
  // `RequestsLinenTabs`). 여기는 보이기 · 숫자 합 · 서랍 검색 · 경로 → 메뉴 판정에만 쓴다. 두 탭 모두 권한 키가 없다(전원).
  requests: [
    { id: "requests", label: localizedNavigationLabels.mobile.requests, href: "/mobile/requests" },
    {
      id: "linen-return",
      label: localizedNavigationLabels.mobile.linen,
      href: "/mobile/linen-return",
      excludeFromBadge: true,
      // 예전 메뉴 이름(「린넨 반품」)으로 찾아도 나오게.
      searchAliases: [
        { ko: "린넨", ja: "リンネン", en: "linens" },
        { ko: "반품", ja: "返却", en: "return" },
      ],
    },
  ],
} as const satisfies Record<string, readonly MobileSectionTab[]>;

export type MobileSectionId = keyof typeof mobileNavSections;

function isMobileSectionId(id: string): id is MobileSectionId {
  return Object.hasOwn(mobileNavSections, id);
}

/** 이 사람 · 이 회사에서 보이는 탭(순서 유지). */
function visibleSectionTabs(menuId: MobileSectionId, session: MobileNavSession): readonly MobileSectionTab[] {
  return (mobileNavSections[menuId] as readonly MobileSectionTab[]).filter((tab) => canSeeMobileNavEntry(tab, session));
}

/** 첫 탭이 숨은 합친 메뉴 줄이 대신 보일 모양 — 그 탭 화면의 원래 메뉴 항목(이름 · 아이콘 · 주소). */
const SECTION_SOLO_ITEMS: Readonly<Record<string, NavigationItem>> = {
  complaints: mobileNavComplaints,
};

/**
 * 메뉴 줄 하나를 이 사람에게 보일 모양으로 — 합친 메뉴인데 첫 탭(자기 화면)을 못 보면 처음 보이는 탭 화면의 이름 · 아이콘 ·
 * 주소를 쓴다(id 는 그대로 — 활성 표시 · 하단 탭 저장 · 숫자 키가 한 id 로 맞는다). 예: 손님 메시지를 못 보는 알바에게
 * 「손님 메시지」 줄은 「게스트 피드백」 → `/mobile/complaints`. 못 들어가는 화면으로 보내지 않는다.
 */
export function presentMobileNavItem(item: NavigationItem, session: MobileNavSession): NavigationItem {
  if (!isMobileSectionId(item.id)) return item;
  const first = visibleSectionTabs(item.id, session)[0];
  if (!first || first.id === item.id) return item;
  const solo = SECTION_SOLO_ITEMS[first.id];
  return solo ? { ...solo, id: item.id, glyph: first.id } : { ...item, href: first.href };
}

/** 메뉴 목록 공용 — 보이는 것만 남기고 합친 메뉴 줄은 보일 모양으로. 서랍 · 레일 · 사이드바 · 하단 탭 · 탭 편집 · 로딩 자리 · 계정. */
export function presentMobileNavItems(items: readonly NavigationItem[], session: MobileNavSession): NavigationItem[] {
  return items.filter((item) => canSeeMobileNavItem(item, session)).map((item) => presentMobileNavItem(item, session));
}

/**
 * 합친 메뉴 탭 이름(ko · ja · en) — 서랍 검색이 「게시판」 · 「피드백」으로도 그 줄을 찾게. **이 사람에게 보이는 탭만** —
 * 메시지를 못 보는 알바가 「메시지」로 찾으면 피드백 줄이 나오지 않게.
 */
export function mobileSectionTabLabels(menuId: string, session: MobileNavSession): readonly LocalizedText[] {
  if (!isMobileSectionId(menuId)) return [];
  return visibleSectionTabs(menuId, session).flatMap((tab) => [tab.label, ...(tab.searchAliases ?? [])]);
}

function pathMatches(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** 이 경로가 합친 메뉴의 어느 탭 화면이면 그 메뉴 id(로딩 자리 셸이 활성 메뉴를 찾을 때). 아니면 null. */
export function mobileSectionMenuIdForPath(pathname: string): MobileSectionId | null {
  for (const [menuId, tabs] of Object.entries(mobileNavSections) as [MobileSectionId, readonly MobileSectionTab[]][]) {
    if (tabs.some((tab) => pathMatches(pathname, tab.href))) return menuId;
  }
  return null;
}

export type ResolvedMobileSection = {
  /** 화면 제목 — 탭 줄이 보이면 메뉴 이름(「공지 · 게시판」), 숨기면 null(화면이 자기 이름을 쓴다). */
  title: string | null;
  /** 보이는 탭 — 둘 미만이면 빈 배열(탭 줄 숨김). */
  tabs: { id: string; href: string; label: string }[];
};

/** 이 사람 · 이 회사에서 합친 메뉴의 탭 줄 — 서버가 계산해 화면에 넘긴다. */
export function resolveMobileSection(
  menuId: MobileSectionId,
  session: MobileNavSession,
  locale: Locale,
): ResolvedMobileSection {
  const visible = visibleSectionTabs(menuId, session);
  if (visible.length < 2) return { title: null, tabs: [] };
  const menuItem = customizableBottomNavItems.find((item) => item.id === menuId);
  return {
    title: menuItem ? getNavigationLabel(menuItem, locale) : null,
    tabs: visible.map((tab) => ({ id: tab.id, href: tab.href, label: getLocalizedText(tab.label, locale) })),
  };
}

/**
 * 메뉴 숫자 — 합친 메뉴 한 줄은 품은 탭 화면 중 **이 사람에게 보이는 것**의 숫자만 더한다(공지 안 읽음 + 게시판 안 읽음).
 * `excludeFromBadge` 탭(오늘 리넨 기록 수 — 알림용)도 빼고, 못 보는 탭 숫자는 빼고, 더할 게 없으면 그 줄 숫자를 지운다(메뉴 id 와 탭 id 가 같은 `messages` 도). 다른 키는 그대로.
 */
export function mergeSectionBadges(
  badges: Partial<Record<string, number>>,
  session: MobileNavSession,
): Partial<Record<string, number>> {
  let out = badges;
  for (const menuId of Object.keys(mobileNavSections) as MobileSectionId[]) {
    const counts = visibleSectionTabs(menuId, session)
      .filter((tab) => !tab.excludeFromBadge)
      .map((tab) => badges[tab.id])
      .filter((n): n is number => typeof n === "number");
    if (counts.length === 0 && badges[menuId] === undefined) continue;
    if (out === badges) out = { ...badges };
    if (counts.length === 0) delete out[menuId];
    else out[menuId] = counts.reduce((sum, n) => sum + n, 0);
  }
  return out;
}

export const adminNavigation = [
  // 넘긴 일(2026-12-14) — 사이드바 맨 위 독립 메뉴(제목 없는 `top` 묶음). 답장할 수 있는 사람만. docs/product/51a §4-3
  {
    id: "handoffs",
    label: localizedNavigationLabels.admin.handoffs,
    href: "/admin/handoffs",
    icon: Inbox,
    capability: "guest_messages.reply",
  },
  {
    id: "dashboard",
    label: localizedNavigationLabels.admin.dashboard,
    href: "/admin",
    icon: Gauge,
  },
  {
    id: "calendar",
    label: localizedNavigationLabels.admin.calendar,
    href: "/admin/calendar",
    icon: CalendarDays,
  },
  {
    id: "cleaning",
    label: localizedNavigationLabels.admin.cleaning,
    href: "/admin/cleaning",
    icon: SprayCan,
  },
  {
    // 청소 배정(2026-10-20) — 시프트 신청자를 그날 방에 넣기 · 월 배정 · 배정 설정 · 월 비교표. 배정 담당만.
    id: "cleaning-assign",
    capability: "cleaning.assign",
    label: localizedNavigationLabels.admin.cleaningAssign,
    href: "/admin/cleaning-assign",
    icon: CalendarRange,
  },
  {
    id: "maintenance",
    label: localizedNavigationLabels.admin.maintenance,
    href: "/admin/maintenance",
    icon: Wrench,
  },
  {
    id: "lost-found",
    label: localizedNavigationLabels.admin.lostFound,
    href: "/admin/lost-found",
    icon: Recycle,
  },
  {
    id: "orders",
    label: localizedNavigationLabels.admin.orders,
    href: "/admin/orders",
    icon: Package,
  },
  // 손님 메시지(2026-11-13) — OTA 손님 대화 · 답장. docs/product/47 §5-1
  // 메뉴 합치기(0-H 4/4) — 메시지 | 피드백 두 화면을 품는 줄. 권한 키는 탭(`adminNavSections.messages`)에 있다 —
  // 메시지를 못 보는 사람에겐 이 줄이 「게스트 피드백」 → `/admin/complaints` 로 보인다(`presentAdminNavItem`).
  {
    id: "messages",
    label: localizedNavigationLabels.admin.messages,
    href: "/admin/messages",
    icon: MessagesSquare,
  },
  // 셀프 체크인(2026-11-04) — 도착 목록 · 기기 · 건물 설정. 보기 권한 `checkin.view` 가 있는 사람에게만 보인다. docs/product/44 §4-4
  {
    id: "checkin",
    capability: "checkin.view",
    label: localizedNavigationLabels.admin.checkin,
    href: "/admin/checkin",
    icon: UserRoundCheck,
  },
  {
    id: "recruit",
    // 지원서는 민감 개인정보다 — 대표·전무 + 지정된 개인만 본다(2026-09-10 결정).
    capability: "job_application.read",
    label: localizedNavigationLabels.admin.recruit,
    href: "/admin/recruit",
    icon: UserSearch,
    feature: "recruit",
  },
  {
    id: "announcements",
    label: localizedNavigationLabels.admin.announcements,
    href: "/admin/announcements",
    icon: Megaphone,
  },
  {
    id: "recurring-work",
    label: localizedNavigationLabels.admin.recurringWork,
    href: "/admin/tasks",
    icon: Building2,
    feature: "tasks",
  },
  {
    id: "attendance",
    label: localizedNavigationLabels.admin.attendance,
    href: "/admin/attendance",
    icon: Clock,
  },
  {
    id: "users",
    // 어드민 · 매니저 단계 + 그 회사 활성 멤버인 운영자 — 세션 키(`capabilityAllowed`, 화면 문 · 액션 `canManageUsersInOrg` 와 같은 판정, 0-J J3).
    // 2026-09-10 이전에는 전원에게 메뉴가 보이고 누르면 튕겼다.
    capability: "user.manage",
    label: localizedNavigationLabels.admin.users,
    href: "/admin/users",
    icon: Users,
  },
  {
    // 로그(활동 기록, 2026-12-07) — 「정보」 묶음, 설정 바로 위. docs/product/57-activity-log.md §9.
    id: "activity-log",
    capability: "activity_log.view",
    label: localizedNavigationLabels.admin.activityLog,
    href: "/admin/activity-log",
    icon: ScrollText,
  },
  {
    id: "settings",
    label: localizedNavigationLabels.admin.settings,
    href: "/admin/settings",
    icon: Settings,
  },

  // ── 운영 관리자 ──────────────────────────────────────────────────────────
  //
  // STAY ARI Manager 에서 가져오는 5개 화면. **다섯 개가 나란히 놓인 독립 메뉴**이고,
  // 캘린더 안의 탭이 아니다 — 캘린더는 파는 곳이고 지표는 본 결과라 하는 일도 위험도 다르다
  // (docs/product/32-ops-admin-area.md → 「지표를 캘린더 안에 넣지 않는다」).
  //
  // 판매 캘린더만 `ops_calendar.view`(어드민 · 매니저, 핫픽스 2026-12-11), 나머지 넷은 `ops_admin.access`(어드민만).
  // 매니저는 판매 캘린더 하나만 본다.
  {
    id: "ops-calendar",
    capability: "ops_calendar.view",
    orCapabilities: ["ops_admin.access"],
    label: localizedNavigationLabels.admin.opsCalendar,
    href: "/admin/ops/calendar",
    icon: CalendarCog,
  },
  {
    id: "ops-occupancy",
    capability: "ops_admin.access",
    label: localizedNavigationLabels.admin.opsOccupancy,
    href: "/admin/ops/occupancy",
    icon: TrendingUp,
  },
  {
    id: "ops-revenue",
    capability: "ops_admin.access",
    label: localizedNavigationLabels.admin.opsRevenue,
    href: "/admin/ops/revenue",
    icon: CircleDollarSign,
  },
  {
    id: "ops-countries",
    capability: "ops_admin.access",
    label: localizedNavigationLabels.admin.opsCountries,
    href: "/admin/ops/countries",
    icon: Globe,
  },
  {
    id: "ops-ledger",
    capability: "ops_admin.access",
    label: localizedNavigationLabels.admin.opsLedger,
    href: "/admin/ops/ledger",
    icon: BookText,
  },
  {
    id: "ops-automation",
    capability: "ops_admin.access",
    label: localizedNavigationLabels.admin.opsAutomation,
    href: "/admin/ops/automation",
    icon: Zap,
  },
  // 룸 링크(PC)는 0-D ④(2026-12-07)에 설정 › 숙소 정보 › 방 링크(`/admin/settings/properties/room-links`)로 옮겼다 —
  // 사이드바 줄은 없앴고 옛 주소는 그쪽으로 보낸다. 권한은 그대로 `room_links.access`. 모바일 메뉴 줄은 위에 그대로.
] as const satisfies readonly NavigationItem[];

// 데스크톱 콘솔 사이드바 묶음 — 디자인 핸드오프와 같다: 운영 / 인력 / 정보.
// 관리자 내비 id 를 묶음 그룹에 매핑한다. 목록에 없는 id 는 "operations" 에 들어간다.
// docs/product/05-admin-web-ia.md → "Primary Navigation" 참고.
export type AdminNavGroupKey = "top" | "operations" | "people" | "info" | "ops";

export const adminNavGroupOf: Record<string, AdminNavGroupKey> = {
  // 운영 관리자 — 가격·매출을 다루는 소수만 본다. 권한이 없으면 묶음째 사라진다.
  "ops-calendar": "ops",
  "ops-occupancy": "ops",
  "ops-revenue": "ops",
  "ops-countries": "ops",
  "ops-ledger": "ops",
  "ops-automation": "ops",
  // 맨 위 — 제목 없이 혼자 서는 줄(넘긴 일)
  handoffs: "top",
  // 운영
  dashboard: "operations",
  cleaning: "operations",
  "cleaning-assign": "operations",
  maintenance: "operations",
  "lost-found": "operations",
  orders: "operations",
  messages: "operations",
  checkin: "operations",
  // 채용은 사람을 다루므로 「인력」 묶음이다 — 근태·사용자와 같은 자리.
  recruit: "people",
  // 인력
  attendance: "people",
  users: "people",
  // 정보
  calendar: "info",
  announcements: "info",
  "recurring-work": "info",
  "activity-log": "info",
  settings: "info",
};

// 운영 관리자는 **맨 아래**다. 매일 쓰는 화면이 위에 있어야 하고, 이쪽은 들어오는 사람이
// 몇 명뿐이라 위에 두면 대부분의 사용자에게 빈 자리만 남는다.
export const adminNavGroupOrder: readonly AdminNavGroupKey[] = [
  "top",
  "operations",
  "people",
  "info",
  "ops",
];

export const utilityNavigation = [
  {
    id: "notifications",
    label: localizedNavigationLabels.utility.notifications,
    href: "/mobile/notifications",
    icon: Bell,
  },
] as const satisfies readonly NavigationItem[];

/**
 * 메뉴에 걸린 권한 키.
 *
 * `as const satisfies` 로 굳힌 배열은 항목마다 리터럴 타입이라 `item.capability` 를 직접 읽으면
 * 그 속성이 없는 항목에서 타입 에러가 난다. 넓은 타입으로 한 번 받아 읽는다.
 */
export function navigationCapability(item: NavigationItem): Capability | undefined {
  return item.capability;
}

export function getNavigationLabel(item: NavigationItem, locale: Locale) {
  const label = getLocalizedText(item.label, locale);
  if (label) {
    return label;
  }
  console.warn(`[navigation] missing localized label for "${item.id}"`);
  return item.id;
}

/**
 * 하단 탭바용 라벨 — 축약형이 있으면 그것, 없으면 정식 이름.
 *
 * **탭바에서만 쓴다.** 사이드 메뉴·탭 편집 시트·화면 제목은 `getNavigationLabel` 이다. 탭 폭이
 * 좁다는 이유로 다른 자리의 이름까지 줄이면 안 된다.
 */
export function getNavigationTabLabel(item: NavigationItem, locale: Locale) {
  const short = (item.shortLabel ?? compactTabTerms[item.id])?.[locale];
  return short || getNavigationLabel(item, locale);
}

// ── 메뉴 합치기(0-H 3/4 · 4/4) — 관리자 화면 탭 ─────────────────────────
// 관리자 사이드바 한 줄이 화면 둘을 품는다 — 「비품 · 리넨」(주문 | 리넨 반품) · 「공지 · 게시판」(공지 | 게시판 신고) ·
// 「손님 메시지」(메시지 | 피드백). 주소는 화면마다 그대로, 그 화면들 맨 위에 같은 탭 줄(`AdminSectionTabs`).
// 탭마다 그 화면의 권한 키 · 기능 스위치를 그대로 따른다(실제 차단은 화면 · 서버 액션 · RLS).
// docs/product/05-admin-web-ia.md 「메뉴 합치기」

export type AdminSectionTab = {
  id: string;
  label: LocalizedText;
  href: string;
  capability?: Capability;
  feature?: FeatureKey;
  /** 메뉴 숫자에 더하지 않는 탭 — 탭 옆에만 보이는 숫자(AI 답장 「승인 대기」: 답장 기다림과 섞지 않는다). */
  excludeFromBadge?: true;
};

export const adminNavSections = {
  orders: [
    { id: "orders", label: localizedNavigationLabels.admin.ordersTab, href: "/admin/orders" },
    { id: "linen-return", label: localizedNavigationLabels.admin.linenReturn, href: "/admin/linen-return" },
  ],
  // 게시판 신고 탭은 처리 권한자만 — 없으면 공지 하나만 남아 탭 줄이 숨는다(메뉴 이름은 그대로 「공지 · 게시판」).
  announcements: [
    { id: "announcements", label: localizedNavigationLabels.admin.announcementsTab, href: "/admin/announcements" },
    {
      id: "board-reports",
      label: localizedNavigationLabels.admin.boardReports,
      href: "/admin/board-reports",
      capability: "board.moderate",
    },
  ],
  // 메시지 탭만 권한 키가 있다 — 못 보는 사람에겐 피드백 하나만 남아 탭 줄이 숨고, 메뉴 줄은 「게스트 피드백」으로 간다(모바일 2/4 와 같은 규칙).
  messages: [
    {
      id: "messages",
      label: localizedNavigationLabels.admin.messagesTab,
      href: "/admin/messages",
      capability: "guest_messages.view",
    },
    // AI 답장 › 지식베이스(묶음 E0, 2026-12-15) — 숫자 = 승인 대기 후보, 사이드바 「손님 메시지」 숫자에는 더하지 않는다. 51a §10
    {
      id: "ai-replies",
      label: localizedNavigationLabels.admin.aiRepliesTab,
      href: "/admin/ai-replies",
      capability: "guest_messages.view",
      excludeFromBadge: true,
    },
    { id: "complaints", label: localizedNavigationLabels.admin.complaintsTab, href: "/admin/complaints" },
  ],
} as const satisfies Record<string, readonly AdminSectionTab[]>;

export type AdminSectionId = keyof typeof adminNavSections;

type AdminNavSession = NavGateSession;

function isAdminSectionId(id: string): id is AdminSectionId {
  return Object.hasOwn(adminNavSections, id);
}

/** 이 사람 · 이 회사에서 보이는 탭(순서 유지). */
function visibleAdminSectionTabs(menuId: AdminSectionId, session: AdminNavSession): readonly AdminSectionTab[] {
  return (adminNavSections[menuId] as readonly AdminSectionTab[]).filter(
    (tab) => canSeeNavItem(tab, session?.capabilities) && canSeeFeatureNavItem(tab, session),
  );
}

/** 첫 탭이 숨은 합친 메뉴 줄이 대신 보일 모양 — 그 탭 화면의 원래 메뉴 이름 · 아이콘. */
const ADMIN_SECTION_SOLO_ITEMS: Readonly<Record<string, Pick<NavigationItem, "label" | "icon">>> = {
  complaints: { label: localizedNavigationLabels.admin.complaints, icon: MessageSquareWarning },
};

/**
 * 관리자 사이드바 한 줄을 이 사람이 볼 수 있나 — 메뉴 자체 권한 키 · 기능 스위치, 합친 메뉴면 **탭 하나라도** 보이면.
 * 이건 UX 다. 실제 차단은 화면 · 서버 액션 · RLS.
 */
export function canSeeAdminNavItem(item: NavigationItem, session: AdminNavSession): boolean {
  if (!canSeeGatedNavItem(item, session) || !canSeeFeatureNavItem(item, session)) return false;
  return !isAdminSectionId(item.id) || visibleAdminSectionTabs(item.id, session).length > 0;
}

/**
 * 메뉴 줄 하나를 이 사람에게 보일 모양으로 — 합친 메뉴인데 첫 탭(자기 화면)을 못 보면 처음 보이는 탭 화면의 이름 · 아이콘 ·
 * 주소를 쓴다(id 는 그대로 — 활성 표시 · 숫자 키가 한 id 로 맞는다). 예: 손님 메시지를 못 보는 사람에게 「손님 메시지」 줄은
 * 「게스트 피드백」 → `/admin/complaints`. 못 들어가는 화면으로 보내지 않는다.
 */
export function presentAdminNavItem<T extends NavigationItem>(item: T, session: AdminNavSession): T {
  if (!isAdminSectionId(item.id)) return item;
  const first = visibleAdminSectionTabs(item.id, session)[0];
  if (!first || first.id === item.id) return item;
  const solo = ADMIN_SECTION_SOLO_ITEMS[first.id];
  return { ...item, ...(solo ?? {}), href: first.href } as T;
}

/** 합친 메뉴 화면의 제목 — 사이드바 줄이 이 사람에게 보이는 이름과 같다(탭이 숨은 사람에겐 「게스트 피드백」). */
export function adminSectionTitle(menuId: AdminSectionId, session: AdminNavSession, locale: Locale): string {
  const item = adminNavigation.find((entry) => entry.id === menuId);
  return item ? getNavigationLabel(presentAdminNavItem(item, session), locale) : menuId;
}

/**
 * 관리자 메뉴 숫자 — 합친 메뉴 한 줄은 품은 탭 화면 중 **이 사람에게 보이는 것**의 숫자만 더한다. 못 보는 탭 숫자는 빼고,
 * 더할 게 없으면 그 줄 숫자를 지운다(메뉴 id 와 탭 id 가 같은 `messages` 도). 다른 키는 그대로.
 * 주의: 화면의 실시간 덮어쓰기(`reportNavBadge("messages", …)` — use-inbox-live · use-thread)는 이 합치기를 거치지 않는다.
 * 지금은 피드백 탭에 숫자가 없어 결과가 같다 — 피드백 숫자를 붙이면 실시간 값도 이 합치기를 거치게 바꿀 것.
 */
export function mergeAdminSectionBadges(
  badges: Partial<Record<string, number>>,
  session: AdminNavSession,
): Partial<Record<string, number>> {
  let out = badges;
  for (const menuId of Object.keys(adminNavSections) as AdminSectionId[]) {
    const counts = visibleAdminSectionTabs(menuId, session)
      .filter((tab) => !tab.excludeFromBadge)
      .map((tab) => badges[tab.id])
      .filter((n): n is number => typeof n === "number");
    if (counts.length === 0 && badges[menuId] === undefined) continue;
    if (out === badges) out = { ...badges };
    if (counts.length === 0) delete out[menuId];
    else out[menuId] = counts.reduce((sum, n) => sum + n, 0);
  }
  return out;
}

/** 이 사람 · 이 회사에서 보이는 관리자 화면 탭 — 둘 미만이면 빈 배열(탭 줄 숨김). 서버가 계산해 화면에 넘긴다. */
export function resolveAdminSectionTabs(
  menuId: AdminSectionId,
  session: AdminNavSession,
  locale: Locale,
): { id: string; href: string; label: string }[] {
  const visible = visibleAdminSectionTabs(menuId, session);
  if (visible.length < 2) return [];
  return visible.map((tab) => ({ id: tab.id, href: tab.href, label: getLocalizedText(tab.label, locale) }));
}

/** 이 경로가 관리자 합친 메뉴의 어느 탭 화면이면 그 메뉴 id(사이드바 줄을 켤 때 · 로딩 자리). 아니면 null. */
export function adminSectionMenuIdForPath(pathname: string): AdminSectionId | null {
  for (const [menuId, tabs] of Object.entries(adminNavSections) as [AdminSectionId, readonly AdminSectionTab[]][]) {
    if (tabs.some((tab) => pathMatches(pathname, tab.href))) return menuId;
  }
  return null;
}

// 목록 첫 화면의 제목만 통일한다. 상세 경로와 월별 캘린더의 날짜 제목은 화면이 결정한다.
const pageTitles = new Map<string, LocalizedText>();
for (const item of [...adminNavigation, ...mobileSidebarNavigation, ...mobileOpsAdminNavigation,
  mobileNavComplaints, mobileNavBugs, mobileNavActivityLog]) {
  if (item.href !== "/admin/calendar" && item.href !== "/admin" && item.href !== "/mobile") {
    pageTitles.set(item.href, item.label);
  }
}
pageTitles.set("/admin/complaints", localizedNavigationLabels.admin.complaints);
pageTitles.set("/admin/ai-replies", localizedNavigationLabels.admin.aiRepliesTab);

pageTitles.set("/admin/settings/integrations", localizedNavigationLabels.mobile.integrations);
pageTitles.set("/admin/settings/notifications", localizedNavigationLabels.mobile.notificationSettings);
pageTitles.set("/admin/settings/properties/room-links", localizedNavigationLabels.admin.opsRoomLinks);

export function navigationPageTitle(pathname: string, locale: Locale) {
  return pageTitles.get(pathname)?.[locale];
}
