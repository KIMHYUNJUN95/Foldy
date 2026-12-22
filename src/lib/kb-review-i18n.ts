import type { KbOrganizeBlock, KbReviewExcludedReason } from "@/lib/ai/kb-types";
import type { Locale } from "@/lib/i18n";

// 지식베이스 「검토 필요」 문구(docs/product/51a §10-17). `{n}` · `{date}` · `{lang}` 자리는 화면에서 채운다. 함수 값은 두지 않는다.
export type KbReviewDictionary = {
  view: string;
  notice: string;
  noticeExcluded: string;
  excludedLink: string;
  unsortedTitle: string;
  unsortedBody: string;
  organize: string;
  organizing: string;
  showOriginals: string;
  hideOriginals: string;
  organized: string;
  blocked: Record<KbOrganizeBlock, string>;
  conflictTitle: string;
  conflictHint: string;
  newTitle: string;
  newHint: string;
  othersTitle: string;
  othersHint: string;
  replies: string;
  repliesOne: string;
  buildingNeeded: string;
  choose: string;
  edit: string;
  approve: string;
  confirm: string;
  answers: string;
  answer: string;
  custom: string;
  customPlaceholder: string;
  latest: string;
  stale: string;
  current: string;
  keepCurrent: string;
  keptCurrent: string;
  differs: string;
  undone: string;
  changed: string;
  reload: string;
  baseText: string;
  othersHintOriginals: string;
  topic: string;
  topicPick: string;
  scope: string;
  scopePick: string;
  replaces: string;
  checkNote: string;
  mixedNote: string;
  varies: string;
  lost: string;
  clash: string;
  clashTag: string;
  maskNote: string;
  evidence: string;
  translatedFrom: string;
  original: string;
  translating: string;
  showAll: string;
  exclude: string;
  approveChosen: string;
  gone: string;
  excludedIntro: string;
  excludedEmpty: string;
  excludedReason: Record<KbReviewExcludedReason, string>;
  restore: string;
  restored: string;
};

export const kbReviewDictionary = {
  ko: {
    view: "검토 필요",
    notice: "직원 답장을 주제와 건물별로 정리했습니다.",
    noticeExcluded: "특정 고객에게만 해당하거나 승인된 답변과 같은 답장 {n}건은 제외했습니다.",
    excludedLink: "제외 내역",
    unsortedTitle: "정리하지 않은 답장 {n}건",
    unsortedBody: "AI가 주제와 건물별로 나누고, 같은 답변은 하나로 정리합니다.",
    organize: "정리하기",
    organizing: "정리하는 중",
    showOriginals: "원문 보기",
    hideOriginals: "원문 접기",
    organized: "답장 {n}건을 정리했습니다",
    blocked: {
      busy: "이미 정리하고 있습니다. 잠시 후 다시 확인하세요.",
      consent_required: "지난 대화 사용 동의가 필요합니다. 설정에서 동의한 뒤 정리할 수 있습니다.",
      ai_disabled: "AI 답장이 꺼져 있어 정리할 수 없습니다.",
      cap_reached: "이번 달 AI 사용 한도에 도달했습니다. 남은 답장은 다음 달에 정리됩니다.",
      cap_zero: "AI 사용 한도가 0으로 설정되어 있어 정리할 수 없습니다.",
      unavailable: "지금은 AI를 사용할 수 없습니다. 원문을 보고 직접 승인할 수 있습니다.",
      failed: "일부 답장을 정리하지 못했습니다. 다시 시도하세요.",
    },
    conflictTitle: "답변 불일치",
    conflictHint: "직원마다 다르거나 승인된 답변과 다른 주제입니다",
    newTitle: "신규 답변",
    newHint: "아직 답이 없는 주제입니다",
    othersTitle: "기타 후보",
    othersHint: "숙소 정보, 넘긴 일, 수정한 답장에서 가져왔습니다",
    replies: "직원 답장 {n}건",
    repliesOne: "직원 답장 1건",
    buildingNeeded: "건물 확인 필요",
    choose: "답변 선택",
    edit: "수정",
    approve: "승인",
    confirm: "확인",
    answers: "사용할 답변",
    answer: "답변",
    custom: "직접 입력",
    customPlaceholder: "고객에게 안내할 답변을 입력하세요",
    latest: "최근 {date}",
    stale: "이전 기준일 수 있습니다",
    current: "현재 승인된 답변",
    keepCurrent: "현재 답변 유지",
    keptCurrent: "현재 답변을 유지했습니다",
    differs: "현재 승인된 답변과 다름",
    undone: "되돌렸습니다. 「검토 필요」에서 다시 확인할 수 있습니다",
    changed: "검토하는 동안 내용이 바뀌었습니다. 새 내용을 확인한 뒤 승인하세요.",
    reload: "새 내용 보기",
    baseText: "회사 기본 언어({lang})로 함께 저장되는 답변",
    othersHintOriginals: "정리하지 않은 답장 원문을 포함합니다",
    topic: "주제",
    topicPick: "주제 선택",
    scope: "적용 범위",
    scopePick: "건물 선택",
    replaces: "승인하면 현재 답변을 대체합니다.",
    checkNote: "원문에 없는 숫자가 있습니다. 아래 근거 답장과 비교하세요.",
    mixedNote: "번역되지 않은 단어가 섞여 있습니다. 직접 입력에서 고친 뒤 승인하세요.",
    varies: "건물이나 객실마다 다른 경우",
    lost: "승인하면 현재 답변에서 빠지거나 바뀌는 내용",
    clash: "다른 주제에 숫자가 다른 답변이 있습니다",
    clashTag: "다른 주제의 답변과 숫자가 다름",
    maskNote: "가려진 값 […]이 있습니다. 직접 입력에서 실제 내용으로 바꿔야 승인할 수 있습니다.",
    evidence: "근거 답장",
    translatedFrom: "{lang}에서 번역",
    original: "원문",
    translating: "번역하는 중",
    showAll: "{n}건 모두 보기",
    exclude: "제외",
    approveChosen: "선택한 답변 승인",
    gone: "다른 사람이 먼저 처리했습니다.",
    excludedIntro: "AI가 검토에서 제외한 답장입니다. 필요한 답장은 검토로 되돌릴 수 있습니다.",
    excludedEmpty: "제외한 답장이 없습니다.",
    excludedReason: { one_off: "특정 고객에게만 해당", covered: "승인된 답변과 같음", duplicate: "같은 답변의 추가 근거" },
    restore: "검토로 되돌리기",
    restored: "검토로 되돌렸습니다. 「정리하기」를 누르면 다시 정리됩니다.",
  },
  ja: {
    view: "確認が必要",
    notice: "スタッフの返信をテーマと建物ごとに整理しました。",
    noticeExcluded: "特定のお客様だけに当てはまる返信や、承認済みの回答と同じ返信{n}件は除外しました。",
    excludedLink: "除外した返信",
    unsortedTitle: "未整理の返信 {n}件",
    unsortedBody: "AIがテーマと建物ごとに分け、同じ回答を1つにまとめます。",
    organize: "整理する",
    organizing: "整理中",
    showOriginals: "原文を見る",
    hideOriginals: "原文を閉じる",
    organized: "返信{n}件を整理しました",
    blocked: {
      busy: "すでに整理中です。しばらくしてから確認してください。",
      consent_required: "過去の会話の利用に同意が必要です。設定で同意すると整理できます。",
      ai_disabled: "AI返信がオフのため整理できません。",
      cap_reached: "今月のAI利用上限に達しました。残りの返信は来月整理されます。",
      cap_zero: "AI利用上限が0に設定されているため整理できません。",
      unavailable: "現在AIを利用できません。原文を見て直接承認できます。",
      failed: "一部の返信を整理できませんでした。もう一度お試しください。",
    },
    conflictTitle: "回答の不一致",
    conflictHint: "スタッフごとに異なる、または承認済みの回答と異なるテーマです",
    newTitle: "新しい回答",
    newHint: "まだ回答がないテーマです",
    othersTitle: "その他の候補",
    othersHint: "施設情報、引き継ぎ、修正した返信から取り込みました",
    replies: "スタッフの返信 {n}件",
    repliesOne: "スタッフの返信 1件",
    buildingNeeded: "建物の確認が必要",
    choose: "回答を選ぶ",
    edit: "編集",
    approve: "承認",
    confirm: "確認",
    answers: "使用する回答",
    answer: "回答",
    custom: "直接入力",
    customPlaceholder: "お客様に案内する回答を入力してください",
    latest: "最新 {date}",
    stale: "以前の基準の可能性があります",
    current: "承認済みの回答",
    keepCurrent: "現在の回答を維持",
    keptCurrent: "現在の回答を維持しました",
    differs: "承認済みの回答と異なる",
    undone: "元に戻しました。「確認が必要」でもう一度確認できます",
    changed: "確認中に内容が変わりました。新しい内容を確認してから承認してください。",
    reload: "新しい内容を見る",
    baseText: "会社の基本言語({lang})で一緒に保存される回答",
    othersHintOriginals: "未整理の返信の原文を含みます",
    topic: "テーマ",
    topicPick: "テーマを選択",
    scope: "適用範囲",
    scopePick: "建物を選択",
    replaces: "承認すると現在の回答と置き換わります。",
    checkNote: "原文にない数字があります。下の根拠の返信と比べてください。",
    mixedNote: "翻訳されていない単語が混ざっています。直接入力で直してから承認してください。",
    varies: "建物や客室によって異なる場合",
    lost: "承認すると現在の回答からなくなる、または変わる内容",
    clash: "ほかのテーマに数字の異なる回答があります",
    clashTag: "ほかのテーマの回答と数字が異なる",
    maskNote: "伏せられた値 […] があります。直接入力で実際の内容に直すと承認できます。",
    evidence: "根拠の返信",
    translatedFrom: "{lang}から翻訳",
    original: "原文",
    translating: "翻訳中",
    showAll: "{n}件すべて見る",
    exclude: "除外",
    approveChosen: "選んだ回答を承認",
    gone: "ほかの人が先に処理しました。",
    excludedIntro: "AIが確認対象から除外した返信です。必要な返信は確認に戻せます。",
    excludedEmpty: "除外した返信はありません。",
    excludedReason: { one_off: "特定のお客様だけに該当", covered: "承認済みの回答と同じ", duplicate: "同じ回答の追加の根拠" },
    restore: "確認に戻す",
    restored: "確認に戻しました。「整理する」を押すと再度整理されます。",
  },
  en: {
    view: "Needs review",
    notice: "Staff replies are organized by topic and building.",
    noticeExcluded: "Replies excluded because they apply to one guest or match an approved answer: {n}.",
    excludedLink: "View excluded",
    unsortedTitle: "Replies not organized yet: {n}",
    unsortedBody: "AI sorts them by topic and building and merges matching answers.",
    organize: "Organize",
    organizing: "Organizing",
    showOriginals: "Show originals",
    hideOriginals: "Hide originals",
    organized: "Replies organized: {n}",
    blocked: {
      busy: "Replies are already being organized. Check back shortly.",
      consent_required: "Consent to use past conversations is required. Give consent in Settings, then organize.",
      ai_disabled: "AI replies are off, so replies can't be organized.",
      cap_reached: "This month's AI limit is reached. The remaining replies will be organized next month.",
      cap_zero: "The AI limit is set to 0, so replies can't be organized.",
      unavailable: "AI isn't available right now. You can still review the originals and approve them yourself.",
      failed: "Some replies couldn't be organized. Try again.",
    },
    conflictTitle: "Conflicting answers",
    conflictHint: "Staff answered differently, or the reply differs from the approved answer",
    newTitle: "New answers",
    newHint: "Topics that don't have an answer yet",
    othersTitle: "Other candidates",
    othersHint: "From property details, handoffs, and edited replies",
    replies: "{n} staff replies",
    repliesOne: "1 staff reply",
    buildingNeeded: "Building needed",
    choose: "Choose answer",
    edit: "Edit",
    approve: "Approve",
    confirm: "Check",
    answers: "Answer to use",
    answer: "Answer",
    custom: "Write your own",
    customPlaceholder: "Enter the answer to give guests",
    latest: "latest {date}",
    stale: "May be out of date",
    current: "Current approved answer",
    keepCurrent: "Keep current answer",
    keptCurrent: "Current answer kept",
    differs: "Differs from the approved answer",
    undone: "Undone. You can check it again under \"Needs review\"",
    changed: "This item changed while you were reviewing it. Check the new content before approving.",
    reload: "Show new content",
    baseText: "Also saved in the company default language ({lang})",
    othersHintOriginals: "Includes originals that haven't been organized",
    topic: "Topic",
    topicPick: "Choose a topic",
    scope: "Applies to",
    scopePick: "Choose a building",
    replaces: "Approving this replaces the current answer.",
    checkNote: "This answer has a number that isn't in the originals. Compare it with the source replies below.",
    mixedNote: "Some words aren't translated. Fix them under \"Write your own\" before approving.",
    varies: "If it depends on the building or room",
    lost: "Approving removes or changes this in the current answer",
    clash: "An answer under another topic has a different number",
    clashTag: "Number differs from another topic",
    maskNote: "This answer has a hidden value […]. Replace it under \"Write your own\" to approve.",
    evidence: "Source replies",
    translatedFrom: "translated from {lang}",
    original: "Original",
    translating: "Translating",
    showAll: "Show all {n}",
    exclude: "Exclude",
    approveChosen: "Approve selected answer",
    gone: "Someone else already handled this.",
    excludedIntro: "AI left these replies out of review. You can return any reply you need.",
    excludedEmpty: "No replies are excluded.",
    excludedReason: { one_off: "Applies to one guest", covered: "Matches an approved answer", duplicate: "Extra source for the same answer" },
    restore: "Return to review",
    restored: "Returned to review. Select \"Organize\" to process it again.",
  },
} satisfies Record<Locale, KbReviewDictionary>;
