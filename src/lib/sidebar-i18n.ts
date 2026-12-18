import type { Locale } from "@/lib/i18n";

type Group = "rooms" | "comms" | "people" | "settings" | "work" | "shifts";

export const sidebarLabels = {
  ko: {
    rooms: "객실 · 현장", comms: "소통", people: "인력",
    settings: "관리 · 설정", work: "소통 · 업무", shifts: "근무 · 급여",
  },
  ja: {
    rooms: "客室・現場", comms: "連絡", people: "人事",
    settings: "管理・設定", work: "連絡・業務", shifts: "勤務・給与",
  },
  en: {
    rooms: "Rooms & operations", comms: "Communication", people: "People",
    settings: "Management & settings", work: "Communication & tasks", shifts: "Work & pay",
  },
} satisfies Record<Locale, Record<Group, string>>;

// 하단 바의 짧은 이름. 화면 읽기와 시트 제목은 mobile.homeQuickActionsTitle.
export const quickActionTabLabel = {
  ko: "실행",
  ja: "実行",
  en: "Actions",
} satisfies Record<Locale, string>;
