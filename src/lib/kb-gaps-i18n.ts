import type { Locale } from "@/lib/i18n";

// 지식베이스 「답변 필요」 문구(docs/product/51a §10-19). `{n}` · `{date}` · `{place}` 자리는 화면에서 채운다. 함수 값은 두지 않는다.
export type KbGapsDictionary = {
  view: string;
  intro: string;
  allBuildings: string;
  buildingFilter: string;
  periodFilter: string;
  period: string;
  excludedLink: string;
  missingTitle: string;
  missingHint: string;
  partialTitle: string;
  partialHint: string;
  questions: string;
  latest: string;
  unknownBuilding: string;
  more: string;
  write: string;
  improve: string;
  scope: string;
  org: string;
  rest: string;
  guestQuestions: string;
  reply: string;
  noReply: string;
  noText: string;
  translating: string;
  original: string;
  use: string;
  used: string;
  showAll: string;
  recentOnly: string;
  answer: string;
  placeholder: string;
  tip: string;
  tipImprove: string;
  changed: string;
  otherLangs: string;
  exclude: string;
  approve: string;
  approved: string;
  updated: string;
  excluded: string;
  restored: string;
  undo: string;
  gone: string;
  emptyTitle: string;
  emptyBody: string;
  excludedIntro: string;
  excludedOn: string;
  excludedEmpty: string;
  restore: string;
  alertLink: string;
  alertTitle: string;
  alertLead: string;
  alertDaysLabel: string;
  alertCountLabel: string;
  alertDays: string;
  alertCount: string;
  alertNote: string;
  alertSaved: string;
};

export const kbGapsDictionary: Record<Locale, KbGapsDictionary> = {
  ko: {
    view: "답변 필요",
    intro: "고객이 물었지만 지식베이스에서 답을 찾지 못한 주제입니다. 답변을 승인하면 다음 질문부터 AI가 예약 고객에게 사용합니다.",
    allBuildings: "모든 건물",
    buildingFilter: "건물",
    periodFilter: "기간",
    period: "최근 {n}일",
    excludedLink: "제외 내역",
    missingTitle: "답변 미등록",
    missingHint: "승인된 답변이 없는 주제입니다",
    partialTitle: "답변 보완 필요",
    partialHint: "승인된 답변은 있지만 질문한 내용이 빠져 있습니다",
    questions: "질문 {n}건",
    latest: "최근 {date}",
    unknownBuilding: "건물 확인 필요",
    more: "외 {n}곳",
    write: "답변 작성",
    improve: "답변 보완",
    scope: "적용 범위",
    org: "회사 공통",
    rest: "다른 건물의 질문 {n}건은 목록에 남습니다.",
    guestQuestions: "고객 질문 {n}건",
    reply: "직원 답장",
    noReply: "직원 답장 없음",
    noText: "글 없이 보낸 메시지",
    translating: "번역 중",
    original: "원문",
    use: "이 답장 사용",
    used: "답변에 추가함",
    showAll: "{n}건 모두 보기",
    recentOnly: "최근 {n}건만 표시합니다.",
    answer: "답변",
    placeholder: "고객에게 안내할 답변을 입력하세요",
    tip: "인사말과 이 고객에게만 해당하는 내용은 지우고 승인하세요.",
    tipImprove: "현재 승인된 답변에서 시작합니다. 승인하면 현재 답변을 대체합니다.",
    changed: "다른 사용자가 답변을 수정했습니다. 현재 답변: {text}",
    otherLangs: "다른 언어로 등록한 답변도 이 답변으로 대체됩니다. AI는 고객의 언어로 안내합니다.",
    exclude: "질문 제외",
    approve: "승인",
    approved: "{place} 답변을 승인했습니다",
    updated: "{place} 답변을 수정했습니다",
    excluded: "질문 {n}건을 제외했습니다",
    restored: "질문을 목록으로 되돌렸습니다",
    undo: "되돌리기",
    gone: "답변을 승인했거나 제외해 남은 질문이 없습니다.",
    emptyTitle: "답변이 필요한 주제가 없습니다",
    emptyBody: "최근 {n}일 동안 답을 찾지 못한 질문이 없습니다.",
    excludedIntro: "목록과 알림에서 제외한 질문입니다. 최근 90일까지 표시합니다.",
    excludedOn: "{date} 제외",
    excludedEmpty: "제외한 질문이 없습니다.",
    restore: "목록으로 되돌리기",
    alertLink: "알림 설정",
    alertTitle: "답변 필요 알림",
    alertLead: "같은 건물에서 같은 주제의 질문이",
    alertDaysLabel: "알림 기간",
    alertCountLabel: "알림 건수",
    alertDays: "{n}일 안에",
    alertCount: "{n}건 이상",
    alertNote: "매니저 이상에게 알립니다. 같은 주제는 답변을 승인하거나 제외할 때까지 한 번만 알립니다.",
    alertSaved: "알림 설정을 저장했습니다",
  },
  ja: {
    view: "回答が必要",
    intro: "ゲストから質問があったものの、ナレッジベースで回答が見つからなかったトピックです。回答を承認すると、次の質問からAIが予約済みのゲストに使用します。",
    allBuildings: "すべての建物",
    buildingFilter: "建物",
    periodFilter: "期間",
    period: "過去{n}日",
    excludedLink: "除外履歴",
    missingTitle: "回答未登録",
    missingHint: "承認済みの回答がないトピックです",
    partialTitle: "回答の補足が必要",
    partialHint: "承認済みの回答に、質問された内容が含まれていません",
    questions: "質問 {n}件",
    latest: "最新 {date}",
    unknownBuilding: "建物の確認が必要",
    more: "ほか{n}棟",
    write: "回答を作成",
    improve: "回答を補足",
    scope: "適用範囲",
    org: "会社共通",
    rest: "他の建物の質問{n}件は一覧に残ります。",
    guestQuestions: "ゲストの質問 {n}件",
    reply: "スタッフの返信",
    noReply: "スタッフの返信なし",
    noText: "本文のないメッセージ",
    translating: "翻訳中",
    original: "原文",
    use: "この返信を使用",
    used: "回答に追加済み",
    showAll: "{n}件すべて表示",
    recentOnly: "最新の{n}件のみ表示しています。",
    answer: "回答",
    placeholder: "ゲストに案内する回答を入力してください",
    tip: "挨拶や特定のゲストだけに該当する内容は削除してから承認してください。",
    tipImprove: "現在の承認済みの回答から始めます。承認すると現在の回答を置き換えます。",
    changed: "ほかのユーザーが回答を変更しました。現在の回答: {text}",
    otherLangs: "ほかの言語で登録した回答も、この回答に置き換わります。AIはゲストの言語で案内します。",
    exclude: "質問を除外",
    approve: "承認",
    approved: "{place}の回答を承認しました",
    updated: "{place}の回答を修正しました",
    excluded: "質問{n}件を除外しました",
    restored: "質問を一覧に戻しました",
    undo: "元に戻す",
    gone: "回答の承認または除外により、残っている質問はありません。",
    emptyTitle: "回答が必要なトピックはありません",
    emptyBody: "過去{n}日間、回答が見つからなかった質問はありません。",
    excludedIntro: "一覧と通知から除外した質問です。過去90日分まで表示します。",
    excludedOn: "{date} 除外",
    excludedEmpty: "除外した質問はありません。",
    restore: "一覧に戻す",
    alertLink: "通知設定",
    alertTitle: "回答が必要な質問の通知",
    alertLead: "同じ建物で同じトピックの質問が",
    alertDaysLabel: "通知の期間",
    alertCountLabel: "通知の件数",
    alertDays: "{n}日以内に",
    alertCount: "{n}件以上",
    alertNote: "マネージャー以上に通知します。同じトピックは、回答を承認するか除外するまで一度だけ通知します。",
    alertSaved: "通知設定を保存しました",
  },
  en: {
    view: "Needs answer",
    intro: "Guests asked about these topics, but the knowledge base had no answer. Once you approve an answer, AI uses it for guests with a booking from the next question on.",
    allBuildings: "All buildings",
    buildingFilter: "Building",
    periodFilter: "Period",
    period: "Last {n} days",
    excludedLink: "Excluded items",
    missingTitle: "No answer yet",
    missingHint: "Topics without an approved answer",
    partialTitle: "Answer needs more detail",
    partialHint: "There is an approved answer, but it doesn’t cover what guests asked",
    questions: "Questions {n}",
    latest: "Latest {date}",
    unknownBuilding: "Building needed",
    more: "+{n} more",
    write: "Write answer",
    improve: "Add detail",
    scope: "Applies to",
    org: "Company-wide",
    rest: "Questions from other buildings stay on the list: {n}",
    guestQuestions: "Guest questions {n}",
    reply: "Staff reply",
    noReply: "No staff reply",
    noText: "Message without text",
    translating: "Translating",
    original: "Original",
    use: "Use this reply",
    used: "Added to answer",
    showAll: "Show all {n}",
    recentOnly: "Showing the latest {n} only.",
    answer: "Answer",
    placeholder: "Write the answer guests will get",
    tip: "Remove greetings and anything that applies to one guest before you approve.",
    tipImprove: "This starts from the approved answer. Approving replaces that answer.",
    changed: "Someone else changed this answer. Current answer: {text}",
    otherLangs: "This also replaces the answer in other languages. AI replies in the guest's language.",
    exclude: "Exclude questions",
    approve: "Approve",
    approved: "Answer approved: {place}",
    updated: "Answer updated: {place}",
    excluded: "Questions excluded: {n}",
    restored: "Questions are back on the list",
    undo: "Undo",
    gone: "No questions are left. They were answered or excluded.",
    emptyTitle: "No topics need an answer",
    emptyBody: "Every question in the last {n} days had an answer.",
    excludedIntro: "Questions left out of the list and alerts, from the last 90 days.",
    excludedOn: "Excluded {date}",
    excludedEmpty: "No questions are excluded.",
    restore: "Return to list",
    alertLink: "Alert settings",
    alertTitle: "Needs answer alerts",
    alertLead: "Alert when one topic at one building gets",
    alertDaysLabel: "Alert period",
    alertCountLabel: "Number of questions",
    alertDays: "in {n} days",
    alertCount: "{n} or more questions",
    alertNote: "Managers and above are notified, once per topic until you approve an answer or exclude the questions.",
    alertSaved: "Alert settings saved",
  },
};
