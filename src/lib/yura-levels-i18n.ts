import { YURA_LEVEL_ROWS, type YuraLevelBundleKey, type YuraLevelRowKey } from "@/lib/ai-yura/tools/bundle-rows";
import type { YuraBundleLevel } from "@/lib/ai-yura/tools/types";
import type { Locale } from "@/lib/i18n";
import { navTerms } from "@/lib/navigation-terms";

// 설정 › AI 「유라가 할 수 있는 일」(51b §11-5) — PC `/admin/settings/ai` · 모바일 `/mobile/settings/ai` · `/mobile/settings/ai/yura` 공용.
// 단계 이름과 줄 이름은 활동 이력(단계를 바꾼 기록)도 같이 쓴다. 줄 이름은 메뉴 이름(`navigation-terms.ts`) 그대로다.
export type YuraLevelsCopy = {
  title: string;
  note: string;
  rows: Record<YuraLevelRowKey, { name: string }>;
  /** 줄 설명의 조각 — 묶음마다. 회사에 있는 묶음의 조각만 이어 붙인다(`yuraRowSub`). 조각이 없는 묶음은 줄 이름이나 다른 조각이 이미 말한다. */
  subs: Partial<Record<YuraLevelBundleKey, readonly string[]>>;
  subJoin: string;
  levels: Record<YuraBundleLevel, string>;
  /** 고를 때 단계 아래의 설명. 「중요 작업 포함」은 확인 창과 함께 정한다(Y7). */
  levelNotes: Partial<Record<YuraBundleLevel, string>>;
  /** 줄 안의 묶음이 서로 다른 단계일 때 — {level} 은 가장 높은 단계. */
  partial: string;
  /** {n} · {level} */
  summaryAll: string;
  loadFailed: string;
  retry: string;
  /** {name} */
  savedToast: string;
};

type Text = Omit<YuraLevelsCopy, "rows">;

const TEXT: Record<Locale, Text> = {
  ko: {
    title: "유라가 할 수 있는 일",
    note: "회사 전체에 적용돼요. 켜도 각자의 권한을 넘는 일은 할 수 없고, 바꾸는 일은 늘 확인 카드에서 사람이 눌러야 해요",
    levels: { off: "사용 안 함", read: "조회", write: "조회 및 변경", high: "중요 작업 포함" },
    levelNotes: { off: "유라가 이 일을 다루지 않아요", read: "묻는 것에 답만 해요", write: "확인 카드에서 누르면 바꿔요" },
    partial: "일부만 {level}",
    summaryAll: "{n}개 항목 모두 「{level}」",
    loadFailed: "설정을 불러오지 못했어요. 잠시 뒤 다시 시도해 주세요",
    retry: "다시 시도",
    savedToast: "{name} 설정을 저장했어요",
    subJoin: " · ",
    subs: {
      sales_calendar: ["예약", "빈 객실", "요금", "최소 숙박"],
      sales_reports: ["매출"],
      checkin: ["셀프 체크인"],
      cleaning: ["청소 현황"],
      cleaning_assign: ["배정"],
      linen: ["리넨"],
      guest_messages: ["대화", "답장"],
      handoffs: ["AI 응대 이관"],
      knowledge: ["지식베이스"],
      building_guide: ["건물 안내"],
      complaints: ["불만 접수", "후기"],
      maintenance: ["시설 유지보수"],
      lost_found: ["유실물"],
      orders: ["비품"],
      my_work: ["본인 출퇴근"],
      attendance_admin: ["출퇴근 정정"],
      leave_transport_admin: ["연차", "교통비"],
      payroll: ["월 마감", "급여 입력"],
      my_pay: ["본인 급여"],
      people: ["직원 정보", "초대"],
      staff_documents: ["직원 서류"],
      activity_log: ["활동 이력"],
      recruit: ["채용"],
      tasks: ["할 일", "프로젝트"],
      work_report: ["업무일지"],
      suggestions: ["개선 제안"],
      news: ["공지", "게시글"],
      integrations: ["연결 상태"],
      automation: ["운영 자동화"],
    },
  },
  ja: {
    title: "ユラができること",
    note: "会社全体に適用されます。オンにしても各自の権限を超える操作はできません。変更は、必ず人が確認カードで承認してから実行されます",
    levels: { off: "使用しない", read: "閲覧", write: "閲覧と変更", high: "重要な操作も含む" },
    levelNotes: { off: "ユラはこの業務を扱いません", read: "質問に答えるだけです", write: "確認カードで承認すると変更します" },
    partial: "一部のみ{level}",
    summaryAll: "{n}項目すべて「{level}」",
    loadFailed: "設定を読み込めませんでした。しばらくしてからもう一度お試しください",
    retry: "再試行",
    savedToast: "{name}の設定を保存しました",
    // 띄어쓰기가 없어 줄이 낱말 가운데서 바뀐다 — 가운뎃점 뒤에만 바꿀 자리를 둔다(CSS keep-all 과 짝).
    subJoin: "・\u200b",
    subs: {
      sales_calendar: ["予約", "空室", "料金", "最低宿泊数"],
      sales_reports: ["売上"],
      checkin: ["セルフチェックイン"],
      cleaning: ["清掃状況"],
      cleaning_assign: ["割り当て"],
      linen: ["リネン"],
      guest_messages: ["会話", "返信"],
      handoffs: ["AI対応引き継ぎ"],
      knowledge: ["ナレッジベース"],
      building_guide: ["建物案内"],
      complaints: ["苦情", "レビュー"],
      maintenance: ["設備保全"],
      lost_found: ["遺失物"],
      orders: ["備品"],
      my_work: ["本人の勤怠"],
      attendance_admin: ["打刻修正"],
      leave_transport_admin: ["有給休暇", "交通費"],
      payroll: ["月次締め", "給与入力"],
      my_pay: ["本人の給与"],
      people: ["スタッフ情報", "招待"],
      staff_documents: ["スタッフ書類"],
      activity_log: ["操作履歴"],
      recruit: ["採用"],
      tasks: ["タスク", "プロジェクト"],
      work_report: ["業務日報"],
      suggestions: ["改善提案"],
      news: ["お知らせ", "投稿"],
      integrations: ["接続状況"],
      automation: ["業務自動化"],
    },
  },
  en: {
    title: "What Yura can do",
    note: "Applies to the whole company. Yura never goes beyond each person’s permissions, and a person must confirm every change on a card",
    levels: { off: "Off", read: "View", write: "View and change", high: "Include critical actions" },
    levelNotes: { off: "Yura doesn’t handle this area", read: "Only answers questions", write: "Makes changes you confirm on a card" },
    partial: "{level} (partial)",
    summaryAll: "All {n}: {level}",
    loadFailed: "Couldn’t load these settings. Try again in a moment",
    retry: "Try again",
    savedToast: "{name} saved",
    subJoin: ", ",
    subs: {
      sales_calendar: ["bookings", "vacancies", "rates", "minimum stay"],
      sales_reports: ["sales"],
      checkin: ["self check-in"],
      cleaning: ["status"],
      cleaning_assign: ["assignments"],
      linen: ["linen"],
      // 「conversations」 는 뺐다 — 폰 360 에서 세 줄이 된다.
      guest_messages: ["replies"],
      handoffs: ["AI escalations"],
      knowledge: ["knowledge base"],
      building_guide: ["building info"],
      complaints: ["complaints", "reviews"],
      maintenance: ["maintenance"],
      lost_found: ["lost and found"],
      orders: ["supplies"],
      my_work: ["own attendance"],
      attendance_admin: ["time corrections"],
      leave_transport_admin: ["leave", "travel"],
      payroll: ["monthly close", "payroll entries"],
      my_pay: ["own pay"],
      people: ["staff details", "invitations"],
      staff_documents: ["staff documents"],
      activity_log: ["activity log"],
      recruit: ["hiring"],
      tasks: ["tasks", "projects"],
      work_report: ["daily reports"],
      suggestions: ["suggestions"],
      news: ["notices", "posts"],
      integrations: ["connection status"],
      automation: ["automation"],
    },
  },
};

const { mobile } = navTerms;
const NAMES = {
  calendar: mobile.calendar,
  cleaning: mobile.cleaning,
  messages: mobile.messages,
  feedback: mobile.complaints,
  requests: mobile.requests,
  attendance: mobile.attendance,
  payroll: mobile.payroll,
  users: mobile.users,
  tasks: mobile.tasks,
  news: mobile.announcementsBoard,
  integrations: mobile.integrations,
} satisfies Record<YuraLevelRowKey, Record<Locale, string>>;

export function getYuraLevelsCopy(locale: Locale): YuraLevelsCopy {
  const rows = Object.fromEntries(Object.entries(NAMES).map(([key, name]) => [key, { name: name[locale] ?? name.ko }]));
  return { ...(TEXT[locale] ?? TEXT.ko), rows: rows as YuraLevelsCopy["rows"] };
}

/** 로케일 꼬리표(「ko-KR」)만 아는 활동 이력 화면 · 내보내기용. */
export const yuraLevelsFor = (localeTag: string): YuraLevelsCopy => getYuraLevelsCopy(localeTag.slice(0, 2) as Locale);

/** 줄 설명 — 이 회사에 있는 묶음(`keys`)이 다루는 것만. 꺼진 기능은 설명에도 나오지 않는다. */
export function yuraRowSub(copy: Pick<YuraLevelsCopy, "subs" | "subJoin">, row: YuraLevelRowKey, keys: readonly string[]): string {
  const text = YURA_LEVEL_ROWS[row].flatMap((key) => (keys.includes(key) ? (copy.subs[key] ?? []) : [])).join(copy.subJoin);
  return text.charAt(0).toUpperCase() + text.slice(1);
}
