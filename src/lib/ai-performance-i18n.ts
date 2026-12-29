import type { AutoReplyDifference } from "@/lib/ai/auto-reply-types";
import type { PerformancePart, PerformanceSending } from "@/lib/ai/performance-model";
import type { Locale } from "@/lib/i18n";

/** AI 응대 관리 › 성과 문구(docs/product/51e). 클라이언트로 통째로 넘어가므로 함수 값 금지 — `{n}` 자리표시자를 쓴다. `…One` 은 영어 단수. */
export type AiPerformanceCopy = {
  tab: string;
  load: { title: string; body: string; retry: string };
  never: { title: string; body: string; start: string };
  /** 이 기간에 기록이 없음. */
  none: { title: string; body: string };
  title: { auto: string; autoOne: string; made: string; madeOne: string };
  sending: Record<PerformanceSending, string>;
  sendingOne: string;
  rangeTooLong: string;
  parts: {
    title: string;
    note: string;
    /** made = 자동 발송이 없는 기간의 prepared 이름. */
    names: Record<PerformancePart | "made", string>;
    descs: Partial<Record<PerformancePart, string>>;
    needAnswers: string;
    openKb: string;
  };
  count: string;
  times: string;
  timesOne: string;
  replyTime: {
    title: string;
    median: string;
    note: string;
    empty: string;
    start: string;
    minutes: string;
    underMinute: string;
    hours: string;
    hoursMinutes: string;
    /** 그래프 설명 한 주 — 화면을 읽어 주는 도구용. */
    aria: string;
    ariaWeek: string;
    ariaNone: string;
  };
  match: {
    title: string;
    period: string;
    ratio: string;
    compared: string;
    comparedOne: string;
    collecting: string;
    none: string;
    reask: string;
    differenceTitle: string;
    differences: Record<AutoReplyDifference, string>;
    link: string;
  };
  topics: {
    title: string;
    note: string;
    noteOne: string;
    scoreNote: string;
    columns: { topic: string; made: string; unanswered: string; comparisons: string; match: string; reask: string; mode: string; action: string };
    collecting: string;
    improve: string;
    more: string;
    moreOne: string;
    noTopic: string;
    removed: string;
    staffOnly: string;
  };
  export: { fileName: string; part: string; count: string; share: string; week: string; median: string; answers: string; difference: string };
};

export const aiPerformanceDictionary: Record<Locale, AiPerformanceCopy> = {
  ko: {
    tab: "성과",
    load: { title: "성과를 불러오지 못했어요", body: "잠시 후 다시 시도해 주세요.", retry: "다시 시도" },
    never: {
      title: "아직 보여 드릴 성과가 없어요",
      body: "자동 응답을 시작하면 AI가 답할 수 있는 고객 메시지의 비율과 직원 답변과의 차이를 여기에서 볼 수 있어요.",
      start: "자동 응답 시작하기",
    },
    none: { title: "이 기간에는 AI가 확인한 고객 메시지가 없어요", body: "다른 기간을 골라 주세요." },
    title: {
      auto: "고객 메시지 {t}건 중 {a}건에 AI가 자동으로 답했어요",
      autoOne: "고객 메시지 {t}건 중 {a}건에 AI가 자동으로 답했어요",
      made: "고객 메시지 {t}건 중 {a}건에 AI가 답변을 만들었어요",
      madeOne: "고객 메시지 {t}건 중 {a}건에 AI가 답변을 만들었어요",
    },
    sending: {
      sending: "주제 {n}개에 자동으로 답하고 있어요.",
      stopped: "지금은 자동 응답이 멈춰 있어요.",
      reviewing: "지금은 자동 발송이 꺼져 있어요. 직원이 확인한 답변만 고객에게 보내요.",
      comparing: "지금은 자동 발송이 꺼져 있어요. 직원 답변과 비교만 하고 있어요.",
      comparing_never_sent: "자동 발송이 꺼져 있어 이 기간에 고객에게 보낸 AI 답변은 없어요. 직원 답변과 비교만 하고 있어요.",
    },
    sendingOne: "주제 {n}개에 자동으로 답하고 있어요.",
    rangeTooLong: "최대 {n}일까지 볼 수 있어요",
    parts: {
      title: "고객 메시지가 어떻게 처리됐나요?",
      note: "1분 안에 이어서 보낸 메시지는 1건으로 세요.",
      names: {
        auto: "AI가 자동으로 답변",
        made: "AI가 답변을 만듦",
        prepared: "AI가 만든 답변",
        staff: "직원이 답할 내용",
        nokb: "등록된 답변으로 답하지 못함",
        unknown: "주제를 찾지 못함",
        other: "그 밖",
      },
      descs: {
        prepared: "직원이 확인하거나 비교에만 쓴 답변",
        staff: "변경 · 불만 · 안전처럼 항상 직원이 답하는 글",
        nokb: "질문에 맞는 답변이 없거나 부족한 글",
        unknown: "인사와 감사, 아직 등록하지 않은 주제의 질문",
        other: "직원이 먼저 답했거나, AI가 읽을 수 없거나, 처리하지 못한 글",
      },
      needAnswers: "답변 필요 보기",
      openKb: "지식베이스 보기",
    },
    count: "{n}건",
    times: "{n}회",
    timesOne: "{n}회",
    replyTime: {
      title: "주별 첫 답변 시간",
      median: "{date} 주 중간값",
      note: "날짜 아래는 계산에 쓴 답변 수예요. Foldy 밖에서 보낸 답변은 빠져 있어서, 건수가 적은 주는 참고만 해 주세요.",
      empty: "이 5주에는 계산할 첫 답변이 없어요.",
      start: "자동 발송 시작",
      minutes: "{n}분",
      underMinute: "1분 미만",
      hours: "{h}시간",
      hoursMinutes: "{h}시간 {m}분",
      aria: "주별 첫 답변 시간 중간값. {weeks}",
      ariaWeek: "{date} 주 {time}, 답변 {n}건",
      ariaNone: "{date} 주 답변 없음",
    },
    match: {
      title: "직원 답변과 일치",
      period: "최근 90일",
      ratio: "{c}회 중 {s}회",
      compared: "{c}회 비교",
      comparedOne: "{c}회 비교",
      collecting: "AI가 자동으로 보낼 수 있었던 답변만 비교해요. 주제마다 {n}회가 모이면 일치율을 보여 드려요.",
      none: "아직 비교한 답변이 없어요",
      reask: "답변을 받은 뒤 고객이 다시 물은 비율은 {n}%예요.",
      differenceTitle: "직원 답변과 다른 점",
      differences: { step: "안내 절차", time: "시간", price: "요금", place: "위치", allow: "가능 여부", other: "기타" },
      link: "비교 보기",
    },
    topics: {
      title: "주제별 결과",
      note: "AI가 답변을 만들었거나 답하지 못한 질문 {n}건이에요. 직원이 답할 내용은 빠져 있어요.",
      noteOne: "AI가 답변을 만들었거나 답하지 못한 질문 {n}건이에요. 직원이 답할 내용은 빠져 있어요.",
      scoreNote: "비교 결과는 최근 90일 기준이에요.",
      columns: { topic: "주제", made: "AI가 만든 답변", unanswered: "답하지 못함", comparisons: "비교 횟수", match: "일치율", reask: "다시 물은 비율", mode: "응답 방식", action: "할 일" },
      collecting: "집계 중",
      improve: "답변 보완",
      more: "주제 {n}개 더 보기",
      moreOne: "주제 {n}개 더 보기",
      noTopic: "주제 없음",
      removed: "삭제된 주제",
      staffOnly: "항상 직원이 답변",
    },
    export: { fileName: "AI성과", part: "구분", count: "건수", share: "비율", week: "주 시작일", median: "첫 답변 시간(중간값)", answers: "답변 수", difference: "다른 점" },
  },
  ja: {
    tab: "実績",
    load: { title: "実績を読み込めませんでした", body: "しばらくしてからもう一度お試しください。", retry: "再試行" },
    never: {
      title: "表示できる実績はまだありません",
      body: "自動応答を開始すると、AIが返信できるゲストメッセージの割合と、スタッフの返信との違いをここで確認できます。",
      start: "自動応答を開始",
    },
    none: { title: "この期間にAIが確認したゲストメッセージはありません", body: "別の期間を選択してください。" },
    title: {
      auto: "ゲストメッセージ{t}件のうち{a}件にAIが自動で返信しました",
      autoOne: "ゲストメッセージ{t}件のうち{a}件にAIが自動で返信しました",
      made: "ゲストメッセージ{t}件のうち{a}件にAIが返信を作成しました",
      madeOne: "ゲストメッセージ{t}件のうち{a}件にAIが返信を作成しました",
    },
    sending: {
      sending: "{n}件のトピックに自動で返信しています。",
      stopped: "現在、自動応答は停止しています。",
      reviewing: "現在、自動送信はオフです。スタッフが確認した返信だけをゲストに送信します。",
      comparing: "現在、自動送信はオフです。スタッフの返信と比較しています。",
      comparing_never_sent: "自動送信はオフのため、この期間にゲストへ送信したAIの返信はありません。スタッフの返信と比較しています。",
    },
    sendingOne: "{n}件のトピックに自動で返信しています。",
    rangeTooLong: "表示できる期間は最大{n}日です",
    parts: {
      title: "ゲストメッセージの対応内訳",
      note: "1分以内に続けて送られたメッセージは1件と数えます。",
      names: {
        auto: "AIが自動で返信",
        made: "AIが返信を作成",
        prepared: "AIが作成した返信",
        staff: "スタッフが対応する内容",
        nokb: "登録済みの回答では返信できない",
        unknown: "トピックが見つからない",
        other: "その他",
      },
      descs: {
        prepared: "スタッフが確認した返信、または比較だけに使った返信",
        staff: "変更・苦情・安全など、必ずスタッフが返信するもの",
        nokb: "合う回答がない、または不足しているもの",
        unknown: "あいさつやお礼、まだ登録していないトピックの質問",
        other: "スタッフが先に返信したもの、AIが読めないもの、処理できなかったもの",
      },
      needAnswers: "要回答を見る",
      openKb: "ナレッジベースを見る",
    },
    count: "{n}件",
    times: "{n}回",
    timesOne: "{n}回",
    replyTime: {
      title: "週別の初回返信時間",
      median: "{date}の週の中央値",
      note: "日付の下は計算に使った返信の件数です。Foldy以外から送った返信は含まれないため、件数が少ない週は参考としてご覧ください。",
      empty: "この5週間に計算できる初回返信はありません。",
      start: "自動送信を開始",
      minutes: "{n}分",
      underMinute: "1分未満",
      hours: "{h}時間",
      hoursMinutes: "{h}時間{m}分",
      aria: "週ごとの初回返信時間の中央値。{weeks}",
      ariaWeek: "{date}の週 {time}、返信{n}件",
      ariaNone: "{date}の週 返信なし",
    },
    match: {
      title: "スタッフの返信との一致",
      period: "直近90日",
      ratio: "{c}回中{s}回",
      compared: "{c}回比較",
      comparedOne: "{c}回比較",
      collecting: "AIが自動送信できた返信だけを比較します。トピックごとに{n}回集まると一致率を表示します。",
      none: "比較した返信はまだありません",
      reask: "返信を受け取ったゲストが再度質問した割合は{n}%です。",
      differenceTitle: "スタッフの返信と違った点",
      differences: { step: "案内の手順", time: "時間", price: "料金", place: "場所", allow: "可否", other: "その他" },
      link: "比較を見る",
    },
    topics: {
      title: "トピック別の結果",
      note: "AIが返信を作成した質問と、返信できなかった質問の{n}件です。スタッフが対応する内容は除いています。",
      noteOne: "AIが返信を作成した質問と、返信できなかった質問の{n}件です。スタッフが対応する内容は除いています。",
      scoreNote: "比較結果は直近90日の集計です。",
      columns: { topic: "トピック", made: "AIが返信を作成", unanswered: "返信できない", comparisons: "比較回数", match: "一致率", reask: "再質問率", mode: "応答方法", action: "対応" },
      collecting: "集計中",
      improve: "回答を補う",
      more: "ほか{n}件のトピックを表示",
      moreOne: "ほか{n}件のトピックを表示",
      noTopic: "トピックなし",
      removed: "削除されたトピック",
      staffOnly: "常にスタッフが返信",
    },
    export: { fileName: "AI実績", part: "区分", count: "件数", share: "割合", week: "週の開始日", median: "初回返信時間(中央値)", answers: "返信数", difference: "違った点" },
  },
  en: {
    tab: "Performance",
    load: { title: "Couldn't load performance", body: "Please try again in a moment.", retry: "Try again" },
    never: {
      title: "No performance to show yet",
      body: "Once you start auto-reply, you can see here how many guest messages AI can answer and how its replies differ from staff replies.",
      start: "Start auto-reply",
    },
    none: { title: "AI didn't check any guest messages in this period", body: "Pick another period." },
    title: {
      auto: "AI replied automatically to {a} of {t} guest messages",
      autoOne: "AI replied automatically to {a} of {t} guest message",
      made: "AI prepared replies to {a} of {t} guest messages",
      madeOne: "AI prepared replies to {a} of {t} guest message",
    },
    sending: {
      sending: "AI is replying automatically on {n} topics.",
      stopped: "Auto-reply is stopped right now.",
      reviewing: "Auto-send is off right now. Only replies checked by staff are sent to guests.",
      comparing: "Auto-send is off right now. AI replies are only compared with staff replies.",
      comparing_never_sent: "Auto-send is off, so no AI replies were sent to guests in this period. They are only compared with staff replies.",
    },
    sendingOne: "AI is replying automatically on {n} topic.",
    rangeTooLong: "You can view up to {n} days",
    parts: {
      title: "How guest messages were handled",
      note: "Messages sent within 1 minute of each other count as one.",
      names: {
        auto: "AI replied automatically",
        made: "AI prepared a reply",
        prepared: "Prepared by AI",
        staff: "Handled by staff",
        nokb: "Not covered by saved answers",
        unknown: "No topic found",
        other: "Other",
      },
      descs: {
        prepared: "Replies checked by staff or used only for comparison",
        staff: "Changes, complaints, safety and other staff-only messages",
        nokb: "No matching answer, or not enough detail",
        unknown: "Greetings, thanks and topics you have not added yet",
        other: "Staff replied first, AI could not read it, or it failed",
      },
      needAnswers: "View needed answers",
      openKb: "View knowledge base",
    },
    count: "{n}",
    times: "{n}",
    timesOne: "{n}",
    replyTime: {
      title: "First reply time by week",
      median: "Median, week of {date}",
      note: "The number under each date is how many replies were counted. Replies sent outside Foldy are not included, so read weeks with few replies with care.",
      empty: "There are no first replies to measure in these 5 weeks.",
      start: "Auto-send started",
      minutes: "{n} min",
      underMinute: "Under 1 min",
      hours: "{h} hr",
      hoursMinutes: "{h} hr {m} min",
      aria: "Median first reply time by week. {weeks}",
      ariaWeek: "Week of {date}: {time}, replies: {n}",
      ariaNone: "Week of {date}: no replies",
    },
    match: {
      title: "Match with staff replies",
      period: "Last 90 days",
      ratio: "{s} of {c}",
      compared: "{c} comparisons",
      comparedOne: "{c} comparison",
      collecting: "Only replies AI could have sent automatically are compared. A match rate appears once a topic has {n} comparisons.",
      none: "No comparisons yet",
      reask: "Guests asked again after {n}% of replies.",
      differenceTitle: "Where replies differed",
      differences: { step: "Steps", time: "Time", price: "Price", place: "Location", allow: "Availability", other: "Other" },
      link: "View comparisons",
    },
    topics: {
      title: "Results by topic",
      note: "{n} questions AI prepared a reply to or could not answer. Staff-only messages are not included.",
      noteOne: "{n} question AI prepared a reply to or could not answer. Staff-only messages are not included.",
      scoreNote: "Comparison results cover the last 90 days.",
      columns: { topic: "Topic", made: "AI prepared", unanswered: "Not answered", comparisons: "Comparisons", match: "Match rate", reask: "Asked again", mode: "Reply mode", action: "Action" },
      collecting: "Collecting",
      improve: "Improve answer",
      more: "Show {n} more topics",
      moreOne: "Show {n} more topic",
      noTopic: "No topic",
      removed: "Deleted topic",
      staffOnly: "Always staff",
    },
    export: { fileName: "AI_performance", part: "Category", count: "Messages", share: "Share", week: "Week starting", median: "First reply time (median)", answers: "Replies", difference: "Difference" },
  },
};
