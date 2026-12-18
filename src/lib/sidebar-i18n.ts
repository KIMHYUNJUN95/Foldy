import type { Locale } from "@/lib/i18n";

type Group = "rooms" | "guests" | "work" | "people" | "ops" | "settings" | "profile";

export const sidebarLabels = {
  ko: {
    rooms: "객실 운영", guests: "고객 응대", work: "업무·협업", people: "인사·급여",
    ops: "운영 관리", settings: "시스템 관리", profile: "프로필",
  },
  ja: {
    rooms: "客室管理", guests: "ゲスト対応", work: "業務・情報共有", people: "人事・給与",
    ops: "運営管理", settings: "システム管理", profile: "プロフィール",
  },
  en: {
    rooms: "Room Operations", guests: "Guest Relations", work: "Team Collaboration", people: "HR & Payroll",
    ops: "Operations", settings: "System Administration", profile: "Profile",
  },
} satisfies Record<Locale, Record<Group, string>>;

// 하단 바의 짧은 이름. 화면 읽기와 시트 제목은 mobile.homeQuickActionsTitle.
export const quickActionTabLabel = {
  ko: "실행",
  ja: "実行",
  en: "Actions",
} satisfies Record<Locale, string>;

export const sidebarPin = {
  ko: { pin: "사이드바 고정", unpin: "사이드바 고정 해제" },
  ja: { pin: "サイドバーを固定", unpin: "サイドバーの固定を解除" },
  en: { pin: "Pin sidebar", unpin: "Unpin sidebar" },
} satisfies Record<Locale, { pin: string; unpin: string }>;
