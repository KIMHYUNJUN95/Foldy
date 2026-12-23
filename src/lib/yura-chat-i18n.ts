import type { Locale } from "@/lib/i18n";

// 「유라에게 묻기」 화면 문구 (Y4, docs/product/51b-yura-chat-design.md §9).
// 대시보드 오른쪽 패널 · 모바일 바닥 시트가 같은 사전을 쓴다. `{n}` · `{name}` 자리는 화면에서 String.replace 로 채운다.
// 함수 값은 두지 않는다(클라이언트로 통째로 넘어간다).

/** 답을 못 만든 이유 — 서버 `YuraAnswerError` + 라우트의 `unauthorized` + 화면에서만 생기는 `network`. */
export const YURA_CHAT_BLOCK_REASONS = [
  "aborted",
  "ai_off",
  "cap_reached",
  "cap_zero",
  "consent_required",
  "failed",
  "forbidden",
  "invalid",
  "network",
  "not_found",
  "timeout",
  "unauthorized",
  "unavailable",
  "yura_daily_reached",
  "yura_guard_reached",
] as const;
export type YuraChatBlockReason = (typeof YURA_CHAT_BLOCK_REASONS)[number];

/** 근거 칩 종류 — 서버 도구가 내는 값(`chat-tools.ts`). 모르는 종류는 `other`. */
export const YURA_CHAT_EVIDENCE_KINDS = ["reservation", "arrivals_departures", "sales", "cleaning", "handoffs", "vacancy", "revenue", "occupancy", "countries", "cleaning_assign", "work_schedule", "linen", "cleaning_records", "guest_messages", "auto_messages", "saved_replies"] as const;
export type YuraChatEvidenceKind = (typeof YURA_CHAT_EVIDENCE_KINDS)[number];

/** 「찾아보는 중」 줄 — 서버 도구 이름(`chat-tools.ts`). 모르는 도구는 `other`. */
export const YURA_CHAT_TOOL_NAMES = [
  "today_arrivals_departures",
  "sales_summary",
  "find_reservations",
  "reservation_detail",
  "cleaning_status",
  "open_handoffs",
  "vacant_rooms",
  "vacant_gaps",
  "room_availability",
  "reservation_move_targets",
  "price_change_history",
  "recent_bookings",
  "room_ota_links",
  "revenue_report",
  "revenue_compare",
  "bookings_by_country",
  "cleaning_rooms",
  "cleaning_records",
  "my_work_schedule",
  "cleaning_assignments",
  "cleaning_open_counts",
  "cleaning_suggestion_preview",
  "staff_work_schedule",
  "linen_returns",
  "guest_conversations",
  "find_guest_conversations",
  "guest_conversation",
  "saved_replies",
  "auto_message_rules",
  "auto_message_upcoming",
  "handoff_list",
  "handoff_detail",
] as const;
export type YuraChatToolName = (typeof YURA_CHAT_TOOL_NAMES)[number];

export type YuraChatDictionary = {
  // 들어가는 곳 · 판
  entry: string;
  panelLabel: string;
  close: string;
  // 머리줄
  newChat: string;
  untitled: string;
  showList: string;
  hideList: string;
  showChat: string;
  more: string;
  menuMemory: string;
  menuAiSettings: string;
  // 대화
  greeting: string;
  greetingSub: string;
  suggestionsLabel: string;
  suggestions: [string, string, string, string];
  olderMessages: string;
  loading: string;
  loadFailed: string;
  retry: string;
  you: string;
  yura: string;
  thinking: string;
  /** 답이 끝났을 때 화면 낭독기에 한 번 알리는 말(뒤에 답 본문이 붙는다). */
  answerDone: string;
  tool: Record<YuraChatToolName | "other", string>;
  ungrounded: string;
  evidenceLabel: string;
  evidence: Record<YuraChatEvidenceKind | "other", string>;
  // 입력
  composerPlaceholder: string;
  composerLabel: string;
  send: string;
  stop: string;
  // 막힘
  block: Record<YuraChatBlockReason, string>;
  denyTitle: string;
  denyAsk: string;
  // 첫날(대화가 하나도 없는 회사)
  firstDayTitle: string;
  firstDayBody: string;
  // 목록
  listLabel: string;
  sectionFavorites: string;
  sectionRecent: string;
  archive: string;
  archiveBack: string;
  archiveEmpty: string;
  listEmpty: string;
  loadMore: string;
  searchPlaceholder: string;
  searchLabel: string;
  searchClear: string;
  searchEmpty: string;
  searchTitleHit: string;
  rowMenu: string;
  rename: string;
  renameLabel: string;
  renameSave: string;
  favoriteOn: string;
  favoriteOff: string;
  favoriteMark: string;
  archiveOn: string;
  archiveOff: string;
  remove: string;
  // 지우기 확인
  deleteTitle: string;
  deleteBody: string;
  deleteConfirm: string;
  cancel: string;
  // 알림
  toastArchived: string;
  toastUnarchived: string;
  toastDeleted: string;
  toastRenamed: string;
  toastFailed: string;
  undo: string;
  // 기억
  memoryTitle: string;
  memoryIntro: string;
  memoryOff: string;
  memoryEmpty: string;
  memoryFrom: string;
  memoryDelete: string;
  memoryDeleteTitle: string;
  memoryDeleteBody: string;
  toastMemoryDeleted: string;
};

export const yuraChatDictionary = {
  ko: {
    entry: "유라에게 묻기",
    panelLabel: "유라에게 묻기",
    close: "닫기",
    newChat: "새 대화",
    untitled: "새 대화",
    showList: "대화 목록 보기",
    hideList: "대화 목록 접기",
    showChat: "대화로 돌아가기",
    more: "더 보기",
    menuMemory: "기억 보기 · 지우기",
    menuAiSettings: "AI 설정",
    greeting: "무엇을 찾아볼까요?",
    greetingSub: "예약 · 매출 · 청소 · 넘긴 일을 찾아서 근거와 함께 답해요.",
    suggestionsLabel: "이렇게 물어보세요",
    suggestions: ["오늘 체크인 · 체크아웃 알려줘", "이번 달 매출은 얼마야?", "오늘 청소 어디까지 됐어?", "아직 남은 넘긴 일 있어?"],
    olderMessages: "이전 대화 더 보기",
    loading: "불러오는 중…",
    loadFailed: "불러오지 못했어요.",
    retry: "다시 시도",
    you: "나",
    yura: "유라",
    thinking: "생각하는 중",
    answerDone: "유라가 답했어요.",
    tool: {
      today_arrivals_departures: "오늘 체크인 · 체크아웃을 보는 중",
      sales_summary: "매출을 보는 중",
      find_reservations: "예약을 찾는 중",
      reservation_detail: "예약 내용을 보는 중",
      cleaning_status: "청소 현황을 보는 중",
      open_handoffs: "넘긴 일을 보는 중",
      vacant_rooms: "빈방을 보는 중",
      vacant_gaps: "빈 구간을 보는 중",
      room_availability: "객실이 비었는지 보는 중",
      reservation_move_targets: "옮길 수 있는 객실을 보는 중",
      price_change_history: "변경 이력을 보는 중",
      recent_bookings: "최근 예약을 보는 중",
      room_ota_links: "객실 링크를 보는 중",
      revenue_report: "매출 분석을 보는 중",
      revenue_compare: "매출을 비교하는 중",
      bookings_by_country: "국가별 예약을 보는 중",
      cleaning_rooms: "객실별 청소 현황을 보는 중",
      cleaning_records: "청소 기록을 보는 중",
      my_work_schedule: "내 근무 일정을 보는 중",
      cleaning_assignments: "객실 정비 배정을 보는 중",
      cleaning_open_counts: "미배정 객실 수를 보는 중",
      cleaning_suggestion_preview: "배정 제안을 미리 계산하는 중",
      staff_work_schedule: "직원의 근무 일정을 보는 중",
      linen_returns: "리넨 반납 기록을 보는 중",
      guest_conversations: "고객 메시지 목록을 보는 중",
      find_guest_conversations: "고객 메시지에서 찾는 중",
      guest_conversation: "고객 메시지 대화를 읽는 중",
      saved_replies: "정해 둔 문구를 보는 중",
      auto_message_rules: "자동 안내 규칙을 보는 중",
      auto_message_upcoming: "보낼 예정인 자동 안내를 보는 중",
      handoff_list: "AI 응대 이관 목록을 보는 중",
      handoff_detail: "AI 응대 이관 건을 보는 중",
      other: "자료를 찾는 중",
    },
    ungrounded: "이 답의 숫자는 자료로 확인하지 못했어요. 화면에서 한 번 더 확인해 주세요.",
    evidenceLabel: "근거",
    evidence: {
      reservation: "예약",
      arrivals_departures: "체크인 · 체크아웃",
      sales: "판매 캘린더",
      cleaning: "청소",
      handoffs: "넘긴 일",
      vacancy: "빈방",
      revenue: "매출 분석",
      occupancy: "객실 가동률",
      countries: "국가별 예약 현황",
      cleaning_assign: "객실 정비 배정",
      work_schedule: "근무 일정",
      linen: "리넨 반납",
      cleaning_records: "청소 기록",
      guest_messages: "고객 메시지",
      auto_messages: "자동 안내",
      saved_replies: "정해 둔 문구",
      other: "자료",
    },
    composerPlaceholder: "유라에게 물어보기",
    composerLabel: "질문 입력",
    send: "보내기",
    stop: "답 멈추기",
    block: {
      aborted: "답을 멈췄어요. 질문은 저장하지 않았어요.",
      ai_off: "이 회사는 AI 기능이 꺼져 있어요. AI 설정에서 켜면 물어볼 수 있어요.",
      cap_reached: "이번 달 AI 사용 한도를 다 썼어요. 다음 달에 다시 쓸 수 있어요.",
      cap_zero: "AI 사용 한도가 0으로 되어 있어요. AI 설정에서 한도를 정해 주세요.",
      consent_required: "AI 이용 동의가 필요해요. 어드민이 AI 설정에서 동의하면 쓸 수 있어요.",
      failed: "답을 만들지 못했어요. 잠시 뒤에 다시 물어봐 주세요.",
      forbidden: "유라에게 물어볼 권한이 없어요.",
      invalid: "질문을 읽지 못했어요. 내용을 줄여서 다시 보내 주세요.",
      network: "연결이 끊겼어요. 인터넷을 확인하고 다시 보내 주세요.",
      not_found: "이 대화를 찾지 못했어요. 지워졌을 수 있어요.",
      timeout: "답이 너무 오래 걸려서 멈췄어요. 질문을 나눠서 다시 물어봐 주세요.",
      unauthorized: "로그인이 풀렸어요. 다시 로그인해 주세요.",
      unavailable: "지금은 AI 를 쓸 수 없어요. 잠시 뒤에 다시 시도해 주세요.",
      yura_daily_reached: "오늘 물어볼 수 있는 횟수를 다 썼어요. 내일 다시 물어봐 주세요.",
      yura_guard_reached: "이번 달 유라 사용 한도에 닿았어요. 손님 답장은 그대로 동작해요.",
    },
    denyTitle: "지금 단계에서는 볼 수 없어요",
    denyAsk: "매니저나 어드민에게 물어보세요.",
    firstDayTitle: "처음이시네요",
    firstDayBody: "예약 · 숙소 · 직원 자료가 들어오면 유라가 찾아서 답해요.",
    listLabel: "대화 목록",
    sectionFavorites: "즐겨찾기",
    sectionRecent: "최근",
    archive: "보관함",
    archiveBack: "대화 목록",
    archiveEmpty: "보관한 대화가 없어요.",
    listEmpty: "아직 대화가 없어요.",
    loadMore: "더 보기",
    searchPlaceholder: "대화 검색",
    searchLabel: "대화 검색",
    searchClear: "검색어 지우기",
    searchEmpty: "검색 결과가 없어요.",
    searchTitleHit: "제목",
    rowMenu: "{name} 메뉴",
    rename: "이름 바꾸기",
    renameLabel: "대화 이름",
    renameSave: "저장",
    favoriteOn: "즐겨찾기",
    favoriteOff: "즐겨찾기 해제",
    favoriteMark: "즐겨찾기한 대화",
    archiveOn: "보관",
    archiveOff: "보관 해제",
    remove: "삭제",
    deleteTitle: "이 대화를 지울까요?",
    deleteBody: "「{name}」 대화와 유라가 기억한 내용이 함께 지워져요. 되돌릴 수 없어요.",
    deleteConfirm: "삭제",
    cancel: "취소",
    toastArchived: "보관했어요",
    toastUnarchived: "보관을 해제했어요",
    toastDeleted: "지웠어요",
    toastRenamed: "이름을 바꿨어요",
    toastFailed: "처리하지 못했어요. 다시 시도해 주세요.",
    undo: "되돌리기",
    memoryTitle: "유라의 기억",
    memoryIntro: "유라가 지난 대화에서 기억해 둔 내용이에요. 나만 볼 수 있고, 지우면 다음 답에 쓰지 않아요.",
    memoryOff: "이 회사는 유라 기억이 꺼져 있어요. 새 기억은 만들지 않고, 아래 기억은 남아 있지만 답에는 쓰지 않아요.",
    memoryEmpty: "아직 기억한 내용이 없어요.",
    memoryFrom: "대화 「{name}」",
    memoryDelete: "이 기억 지우기",
    memoryDeleteTitle: "이 기억을 지울까요?",
    memoryDeleteBody: "지우면 되돌릴 수 없어요. 대화 내용은 그대로 남아요.",
    toastMemoryDeleted: "기억을 지웠어요",
  },
  ja: {
    entry: "ユラに聞く",
    panelLabel: "ユラに聞く",
    close: "閉じる",
    newChat: "新しい会話",
    untitled: "新しい会話",
    showList: "会話一覧を表示",
    hideList: "会話一覧をたたむ",
    showChat: "会話に戻る",
    more: "その他",
    menuMemory: "記憶を見る · 消す",
    menuAiSettings: "AI設定",
    greeting: "何を調べましょうか？",
    greetingSub: "予約 · 売上 · 清掃 · 引き継ぎを調べ、根拠と一緒に答えます。",
    suggestionsLabel: "こんなふうに聞けます",
    suggestions: ["今日のチェックイン · チェックアウトは？", "今月の売上はいくら？", "今日の清掃はどこまで進んだ？", "残っている引き継ぎはある？"],
    olderMessages: "前の会話をもっと見る",
    loading: "読み込み中…",
    loadFailed: "読み込めませんでした。",
    retry: "再試行",
    you: "自分",
    yura: "ユラ",
    thinking: "考え中",
    answerDone: "ユラが回答しました。",
    tool: {
      today_arrivals_departures: "今日のチェックイン · チェックアウトを確認中",
      sales_summary: "売上を確認中",
      find_reservations: "予約を検索中",
      reservation_detail: "予約内容を確認中",
      cleaning_status: "清掃状況を確認中",
      open_handoffs: "引き継ぎを確認中",
      vacant_rooms: "空室を確認中",
      vacant_gaps: "空き期間を確認中",
      room_availability: "客室の空きを確認中",
      reservation_move_targets: "移動できる客室を確認中",
      price_change_history: "変更履歴を確認中",
      recent_bookings: "最近の予約を確認中",
      room_ota_links: "客室リンクを確認中",
      revenue_report: "売上分析を確認中",
      revenue_compare: "売上を比較中",
      bookings_by_country: "国別の予約を確認中",
      cleaning_rooms: "客室ごとの清掃状況を確認中",
      cleaning_records: "清掃記録を確認中",
      my_work_schedule: "自分の勤務予定を確認中",
      cleaning_assignments: "清掃割り当てを確認中",
      cleaning_open_counts: "未割り当ての客室数を確認中",
      cleaning_suggestion_preview: "割り当て提案を試算中",
      staff_work_schedule: "スタッフの勤務予定を確認中",
      linen_returns: "リネン返却の記録を確認中",
      guest_conversations: "ゲストメッセージの一覧を確認中",
      find_guest_conversations: "ゲストメッセージを検索中",
      guest_conversation: "ゲストとの会話を確認中",
      saved_replies: "定型文を確認中",
      auto_message_rules: "自動案内のルールを確認中",
      auto_message_upcoming: "送信予定の自動案内を確認中",
      handoff_list: "AI対応引き継ぎの一覧を確認中",
      handoff_detail: "AI対応引き継ぎを確認中",
      other: "資料を確認中",
    },
    ungrounded: "この回答の数字は資料で確認できませんでした。画面でもう一度ご確認ください。",
    evidenceLabel: "根拠",
    evidence: {
      reservation: "予約",
      arrivals_departures: "チェックイン · チェックアウト",
      sales: "販売カレンダー",
      cleaning: "清掃",
      handoffs: "引き継ぎ",
      vacancy: "空室",
      revenue: "売上分析",
      occupancy: "客室稼働率",
      countries: "国別予約状況",
      cleaning_assign: "清掃割り当て",
      work_schedule: "勤務予定",
      linen: "リネン返却",
      cleaning_records: "清掃記録",
      guest_messages: "ゲストメッセージ",
      auto_messages: "自動案内",
      saved_replies: "定型文",
      other: "資料",
    },
    composerPlaceholder: "ユラに質問する",
    composerLabel: "質問を入力",
    send: "送信",
    stop: "回答を止める",
    block: {
      aborted: "回答を止めました。質問は保存していません。",
      ai_off: "この会社はAI機能がオフです。AI設定でオンにすると質問できます。",
      cap_reached: "今月のAI利用上限に達しました。来月からまた使えます。",
      cap_zero: "AI利用上限が0になっています。AI設定で上限を決めてください。",
      consent_required: "AI利用の同意が必要です。管理者がAI設定で同意すると使えます。",
      failed: "回答を作れませんでした。少し待ってからもう一度お試しください。",
      forbidden: "ユラに質問する権限がありません。",
      invalid: "質問を読み取れませんでした。短くしてもう一度送ってください。",
      network: "接続が切れました。通信環境を確認してもう一度送ってください。",
      not_found: "この会話が見つかりません。削除された可能性があります。",
      timeout: "回答に時間がかかりすぎたため止めました。質問を分けてもう一度お試しください。",
      unauthorized: "ログインが切れました。もう一度ログインしてください。",
      unavailable: "今はAIを使えません。少し待ってからもう一度お試しください。",
      yura_daily_reached: "今日質問できる回数を使い切りました。明日またお試しください。",
      yura_guard_reached: "今月のユラ利用上限に達しました。ゲストへの返信はそのまま動きます。",
    },
    denyTitle: "今の権限では見られません",
    denyAsk: "マネージャーか管理者に聞いてください。",
    firstDayTitle: "はじめまして",
    firstDayBody: "予約 · 施設 · スタッフのデータが入ると、ユラが調べて答えます。",
    listLabel: "会話一覧",
    sectionFavorites: "お気に入り",
    sectionRecent: "最近",
    archive: "アーカイブ",
    archiveBack: "会話一覧",
    archiveEmpty: "アーカイブした会話はありません。",
    listEmpty: "まだ会話がありません。",
    loadMore: "もっと見る",
    searchPlaceholder: "会話を検索",
    searchLabel: "会話を検索",
    searchClear: "検索語を消去",
    searchEmpty: "検索結果がありません。",
    searchTitleHit: "タイトル",
    rowMenu: "{name} のメニュー",
    rename: "名前を変更",
    renameLabel: "会話の名前",
    renameSave: "保存",
    favoriteOn: "お気に入り",
    favoriteOff: "お気に入り解除",
    favoriteMark: "お気に入りの会話",
    archiveOn: "アーカイブ",
    archiveOff: "アーカイブ解除",
    remove: "削除",
    deleteTitle: "この会話を削除しますか？",
    deleteBody: "「{name}」の会話と、ユラが覚えた内容も一緒に削除されます。元に戻せません。",
    deleteConfirm: "削除",
    cancel: "キャンセル",
    toastArchived: "アーカイブしました",
    toastUnarchived: "アーカイブを解除しました",
    toastDeleted: "削除しました",
    toastRenamed: "名前を変更しました",
    toastFailed: "処理できませんでした。もう一度お試しください。",
    undo: "元に戻す",
    memoryTitle: "ユラの記憶",
    memoryIntro: "ユラが過去の会話から覚えた内容です。自分だけが見られ、消すと次の回答には使いません。",
    memoryOff: "この会社はユラの記憶がオフです。新しい記憶は作られず、下の記憶は残りますが回答には使われません。",
    memoryEmpty: "まだ覚えた内容はありません。",
    memoryFrom: "会話「{name}」",
    memoryDelete: "この記憶を消す",
    memoryDeleteTitle: "この記憶を消しますか？",
    memoryDeleteBody: "消すと元に戻せません。会話の内容はそのまま残ります。",
    toastMemoryDeleted: "記憶を消しました",
  },
  en: {
    entry: "Ask Yura",
    panelLabel: "Ask Yura",
    close: "Close",
    newChat: "New chat",
    untitled: "New chat",
    showList: "Show chat list",
    hideList: "Hide chat list",
    showChat: "Back to chat",
    more: "More",
    menuMemory: "View or delete memories",
    menuAiSettings: "AI settings",
    greeting: "What should I look up?",
    greetingSub: "Yura checks reservations, sales, cleaning and handoffs, and shows the source with each answer.",
    suggestionsLabel: "Try asking",
    suggestions: ["Who checks in and out today?", "What are this month's sales?", "How far along is today's cleaning?", "Any handoffs still open?"],
    olderMessages: "Show earlier messages",
    loading: "Loading…",
    loadFailed: "Couldn't load this.",
    retry: "Try again",
    you: "You",
    yura: "Yura",
    thinking: "Thinking",
    answerDone: "Yura answered.",
    tool: {
      today_arrivals_departures: "Checking today's check-ins and check-outs",
      sales_summary: "Checking sales",
      find_reservations: "Searching reservations",
      reservation_detail: "Reading the reservation",
      cleaning_status: "Checking cleaning status",
      open_handoffs: "Checking handoffs",
      vacant_rooms: "Checking vacant rooms",
      vacant_gaps: "Checking open nights",
      room_availability: "Checking room availability",
      reservation_move_targets: "Checking rooms to move to",
      price_change_history: "Checking change history",
      recent_bookings: "Checking recent bookings",
      room_ota_links: "Checking room links",
      revenue_report: "Checking revenue analytics",
      revenue_compare: "Comparing revenue",
      bookings_by_country: "Checking bookings by country",
      cleaning_rooms: "Checking cleaning room by room",
      cleaning_records: "Checking cleaning records",
      my_work_schedule: "Checking your work schedule",
      cleaning_assignments: "Checking housekeeping assignments",
      cleaning_open_counts: "Checking unassigned rooms",
      cleaning_suggestion_preview: "Previewing the assignment proposal",
      staff_work_schedule: "Checking a staff work schedule",
      linen_returns: "Checking linen returns",
      guest_conversations: "Checking guest messages",
      find_guest_conversations: "Searching guest messages",
      guest_conversation: "Reading the conversation",
      saved_replies: "Checking saved replies",
      auto_message_rules: "Checking auto message rules",
      auto_message_upcoming: "Checking upcoming auto messages",
      handoff_list: "Checking AI escalations",
      handoff_detail: "Checking the AI escalation",
      other: "Looking it up",
    },
    ungrounded: "The numbers in this answer couldn't be verified from your data. Please check them on screen.",
    evidenceLabel: "Sources",
    evidence: {
      reservation: "Reservation",
      arrivals_departures: "Check-ins and check-outs",
      sales: "Sales calendar",
      cleaning: "Cleaning",
      handoffs: "Handoffs",
      vacancy: "Vacant rooms",
      revenue: "Revenue analytics",
      occupancy: "Occupancy",
      countries: "Bookings by country",
      cleaning_assign: "Housekeeping assignments",
      work_schedule: "Work schedule",
      linen: "Linen returns",
      cleaning_records: "Cleaning records",
      guest_messages: "Guest messages",
      auto_messages: "Auto messages",
      saved_replies: "Saved replies",
      other: "Source",
    },
    composerPlaceholder: "Ask Yura",
    composerLabel: "Your question",
    send: "Send",
    stop: "Stop answer",
    block: {
      aborted: "Answer stopped. Your question wasn't saved.",
      ai_off: "AI is turned off for this company. Turn it on in AI settings to ask Yura.",
      cap_reached: "This month's AI limit is used up. It resets next month.",
      cap_zero: "The AI limit is set to 0. Set a limit in AI settings.",
      consent_required: "AI use needs consent. An admin can agree in AI settings.",
      failed: "Yura couldn't answer. Try again in a moment.",
      forbidden: "You don't have permission to ask Yura.",
      invalid: "Yura couldn't read that question. Shorten it and send again.",
      network: "The connection dropped. Check your internet and send again.",
      not_found: "This chat can't be found. It may have been deleted.",
      timeout: "The answer took too long and was stopped. Try splitting the question.",
      unauthorized: "You've been signed out. Sign in again.",
      unavailable: "AI isn't available right now. Try again in a moment.",
      yura_daily_reached: "You've used all of today's questions. Ask again tomorrow.",
      yura_guard_reached: "Yura's monthly limit is reached. Guest replies keep working.",
    },
    denyTitle: "Not available at your level",
    denyAsk: "Ask a manager or an admin.",
    firstDayTitle: "Welcome",
    firstDayBody: "Once bookings, properties and staff are in, Yura can look things up for you.",
    listLabel: "Chats",
    sectionFavorites: "Favorites",
    sectionRecent: "Recent",
    archive: "Archive",
    archiveBack: "Chats",
    archiveEmpty: "No archived chats.",
    listEmpty: "No chats yet.",
    loadMore: "Show more",
    searchPlaceholder: "Search chats",
    searchLabel: "Search chats",
    searchClear: "Clear search",
    searchEmpty: "No results.",
    searchTitleHit: "Title",
    rowMenu: "Menu for {name}",
    rename: "Rename",
    renameLabel: "Chat name",
    renameSave: "Save",
    favoriteOn: "Add to favorites",
    favoriteOff: "Remove from favorites",
    favoriteMark: "Favorite chat",
    archiveOn: "Archive",
    archiveOff: "Unarchive",
    remove: "Delete",
    deleteTitle: "Delete this chat?",
    deleteBody: "The chat \"{name}\" and what Yura remembered from it will be deleted. This can't be undone.",
    deleteConfirm: "Delete",
    cancel: "Cancel",
    toastArchived: "Archived",
    toastUnarchived: "Unarchived",
    toastDeleted: "Deleted",
    toastRenamed: "Renamed",
    toastFailed: "That didn't work. Try again.",
    undo: "Undo",
    memoryTitle: "Yura's memory",
    memoryIntro: "What Yura remembered from your past chats. Only you can see it, and deleted memories aren't used in later answers.",
    memoryOff: "Yura's memory is off for this company. No new memories are saved, and the ones below are kept but not used in answers.",
    memoryEmpty: "Nothing remembered yet.",
    memoryFrom: "From \"{name}\"",
    memoryDelete: "Delete this memory",
    memoryDeleteTitle: "Delete this memory?",
    memoryDeleteBody: "This can't be undone. The chat itself stays.",
    toastMemoryDeleted: "Memory deleted",
  },
} satisfies Record<Locale, YuraChatDictionary>;

/** `<html lang>` 값 등 임의 문자열 → 지원 언어. 모르면 ko. */
export function yuraChatLocale(value: string | null | undefined): Locale {
  const head = (value ?? "").toLowerCase().slice(0, 2);
  return head === "ja" || head === "en" ? head : "ko";
}
