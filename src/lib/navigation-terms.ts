import { localizedNavigationLabels as original, type LocalizedText } from "@/lib/i18n";

const term = (ko: string, ja: string, en: string): LocalizedText => ({ ko, ja, en });

const common = {
  handoffs: term("AI 응대 이관", "AI対応引き継ぎ", "AI Escalations"),
  calendar: term("예약 캘린더", "予約カレンダー", "Reservation Calendar"),
  cleaning: term("객실 정비", "客室清掃", "Housekeeping"),
  messages: term("고객 메시지", "ゲストメッセージ", "Guest Messages"),
  complaints: term("고객 피드백", "ゲストフィードバック", "Guest Feedback"),
  attendance: term("근태 관리", "勤怠管理", "Time & Attendance"),
  users: term("사용자 및 권한 관리", "ユーザー・権限管理", "Users & Permissions"),
  activityLog: term("활동 이력", "操作履歴", "Activity Log"),
  opsOccupancy: term("객실 가동률", "客室稼働率", "Occupancy"),
  opsRevenue: term("매출 분석", "売上分析", "Revenue Analytics"),
  opsCountries: term("국가별 예약 현황", "国別予約状況", "Bookings by Country"),
  opsAutomation: term("운영 자동화", "業務自動化", "Workflow Automation"),
  linenReturn: term("리넨 반납", "リネン返却", "Linen Returns"),
};
const tasks = term("업무 관리", "タスク管理", "Task Management");
const announcements = term("공지사항·게시판", "お知らせ・掲示板", "Notices & Board");
const roomLinks = term("객실 링크 관리", "客室リンク管理", "Room Links");

// 기존 이름은 검색 별칭으로 유지한다. 짧은 이름은 하단 탭에만 사용한다.
export const navTerms = {
  admin: {
    ...original.admin, ...common, announcements,
    cleaningAssign: term("객실 정비 배정", "清掃割り当て", "Housekeeping Assignments"),
    lostFound: term("유실물 관리", "遺失物管理", "Lost & Found"),
    maintenance: term("시설 유지보수", "設備保全", "Facility Maintenance"),
    orders: term("비품·리넨 관리", "備品・リネン管理", "Supplies & Linen"),
    recruit: term("채용 관리", "採用管理", "Recruitment"),
    recurringWork: tasks,
    settings: term("시스템 설정", "システム設定", "System Settings"),
    opsLedger: term("전표 관리", "伝票管理", "Voucher Management"),
    opsRoomLinks: roomLinks,
    aiRepliesTab: term("AI 응대 관리", "AI応答管理", "AI Response Management"),
  },
  mobile: {
    ...original.mobile, ...common, tasks, roomLinks,
    announcementsBoard: announcements,
    bugs: term("기술 지원", "テクニカルサポート", "Technical Support"),
    shift: term("근무 일정", "勤務予定", "Work Schedule"),
    myRooms: term("당일 배정 객실", "本日の担当客室", "Today's Assigned Rooms"),
    directory: term("직원 디렉터리", "スタッフ名簿", "Staff Directory"),
    integrations: term("외부 서비스 연동", "外部サービス連携", "Integrations"),
    requests: term("현장 업무 요청", "現場対応依頼", "Service Requests"),
    suggestions: term("업무 개선 제안", "業務改善提案", "Improvement Suggestions"),
    payroll: term("급여 산정", "給与計算", "Payroll Calculation"),
    payrollShort: term("급여 산정", "給与計算", "Payroll"),
    roomLinksShort: term("객실 링크", "客室リンク", "Links"),
    myRoomsShort: term("배정 객실", "担当客室", "My Rooms"),
    directoryShort: term("직원", "スタッフ", "Staff"),
  },
  utility: original.utility,
} satisfies typeof original;

export const compactTabTerms: Record<string, LocalizedText> = {
  handoffs: term("AI 이관", "AI引継ぎ", "AI Inbox"),
  calendar: term("예약", "予約", "Bookings"),
  cleaning: term("객실 정비", "客室清掃", "Cleaning"),
  shift: term("근무 일정", "勤務予定", "Schedule"),
  tasks: term("업무", "タスク", "Tasks"),
  requests: term("업무 요청", "対応依頼", "Requests"),
  attendance: term("근태", "勤怠", "Time"),
  suggestions: term("개선 제안", "改善提案", "Ideas"),
  users: term("사용자", "ユーザー", "Users"),
  integrations: term("연동", "連携", "Apps"),
  "notification-settings": term("알림 설정", "通知設定", "Alerts"),
  "ops-occupancy": term("가동률", "稼働率", "Occupancy"),
  "ops-revenue": term("매출", "売上", "Revenue"),
  "ops-automation": term("자동화", "自動化", "Rules"),
  "activity-log": term("활동 이력", "操作履歴", "Activity"),
};

export function handoffTerms(locale: keyof LocalizedText) {
  return {
    title: common.handoffs[locale],
    groupUnclaimed: term("미배정", "未割り当て", "Unassigned")[locale],
    groupMine: term("본인 담당", "自分の担当", "Assigned to Me")[locale],
    groupOthers: term("타 담당자 배정", "他の担当者", "Assigned to Others")[locale],
    groupDone: term("처리 완료", "対応完了", "Resolved")[locale],
    emptyTitle: term("이관된 문의가 없습니다", "引き継ぎ案件はありません", "No escalations")[locale],
  };
}
