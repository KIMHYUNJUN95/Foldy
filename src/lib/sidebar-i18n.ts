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
