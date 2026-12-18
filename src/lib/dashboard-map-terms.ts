import type { Locale } from "@/lib/i18n";

export const dashboardMapTerms = {
  ko: {
    emptyN: "공실 {n}", cleanN: "정비 {done}/{total}", inProgress: "정비 중", pending: "정비 대기", openCleaning: "객실 정비 현황",
    buildings: "건물", rooms: "객실", vacant: "공실", occupancy: "객실 가동률",
    today: "오늘 현황", cleaning: "객실 정비", activity: "실시간 활동",
    booking: "신규 예약", cleanStart: "정비 시작", cleanDone: "정비 완료",
  },
  ja: {
    emptyN: "空室 {n}", cleanN: "清掃 {done}/{total}", inProgress: "清掃中", pending: "清掃待ち", openCleaning: "清掃状況",
    buildings: "建物", rooms: "客室", vacant: "空室", occupancy: "客室稼働率",
    today: "本日の状況", cleaning: "客室清掃", activity: "最新の動き",
    booking: "新規予約", cleanStart: "清掃開始", cleanDone: "清掃完了",
  },
  en: {
    emptyN: "{n} vacant", cleanN: "Cleaned {done}/{total}", inProgress: "Cleaning", pending: "Pending cleaning", openCleaning: "Housekeeping status",
    buildings: "Buildings", rooms: "Rooms", vacant: "Vacant", occupancy: "Occupancy",
    today: "Today", cleaning: "Housekeeping", activity: "Live activity",
    booking: "New booking", cleanStart: "Cleaning started", cleanDone: "Cleaning completed",
  },
} satisfies Record<Locale, Record<string, string>>;

export function getMapTerms(locale: string) {
  const language = locale.split("-")[0];
  return dashboardMapTerms[language === "ko" || language === "ja" ? language : "en"];
}
