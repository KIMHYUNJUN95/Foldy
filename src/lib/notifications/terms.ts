import type { Dictionary, Locale } from "@/lib/i18n";
import { navTerms } from "@/lib/navigation-terms";

const titles = {
  guestMessageNewTitle: { ko: "새 고객 메시지", ja: "新着ゲストメッセージ", en: "New guest message" },
  guestMessageStalledTitle: { ko: "고객 메시지 응답 지연", ja: "ゲストメッセージの返信遅延", en: "Guest reply overdue" },
  integrationDisconnectedBody: {
    ko: "외부 서비스 연동에서 연결 상태를 확인해 주세요.",
    ja: "外部サービス連携で接続状況をご確認ください。",
    en: "Check the connection in Integrations.",
  },
};

// 목록, 푸시, Slack에서 동일한 업무명을 사용한다. 사용자 입력 및 저장된 본문은 변경하지 않는다.
export function notificationCopy(dictionary: Dictionary, locale: Locale) {
  const copy = dictionary.mobile.notifications;
  const { mobile, admin } = navTerms;
  return {
    ...copy,
    taskKind: mobile.tasks[locale],
    suggestionKind: mobile.suggestions[locale],
    bugReportKind: mobile.bugs[locale],
    attendanceKind: mobile.attendance[locale],
    maintenanceKind: admin.maintenance[locale],
    events: {
      ...copy.events,
      sGuestMessage: mobile.messages[locale],
      sIntegration: mobile.integrations[locale],
      sLost: admin.lostFound[locale],
      sCleaning: mobile.cleaning[locale],
      sAttendance: mobile.attendance[locale],
      sMaintenance: admin.maintenance[locale],
      handoffTitle: mobile.handoffs[locale],
      guestMessageNewTitle: titles.guestMessageNewTitle[locale],
      guestMessageStalledTitle: titles.guestMessageStalledTitle[locale],
      integrationDisconnectedBody: titles.integrationDisconnectedBody[locale],
    },
  };
}

export function notificationSettingsCopy(dictionary: Dictionary, locale: Locale) {
  const copy = dictionary.notificationSettings;
  return {
    ...copy,
    b4: dictionary.notificationBundle4b,
    events: {
      ...copy.events,
      "guest_message.new": titles.guestMessageNewTitle[locale],
      "guest_message.stalled": titles.guestMessageStalledTitle[locale],
      "guest_message.ai_handoff": navTerms.mobile.handoffs[locale],
      "cleaning.assignment_changed": {
        ko: "객실 정비 배정 변경", ja: "客室清掃の担当変更", en: "Housekeeping assignment changed",
      }[locale],
    },
  };
}
