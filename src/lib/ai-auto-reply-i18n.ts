import type {
  AutoReplyChannel,
  AutoReplyCompareFilter,
  AutoReplyDay,
  AutoReplyDifference,
  AutoReplyError,
  AutoReplyItemError,
  AutoReplyMode,
  AutoReplyPreset,
  AutoReplyStage,
  AutoReplyTranslationGap,
} from "@/lib/ai/auto-reply-types";
import { autoSendTerms } from "@/lib/ai-auto-send-terms-i18n";
import type { Locale } from "@/lib/i18n";

// AI 응대 관리 › 자동 응답(PC) 문구 — docs/product/51d. `{n}` · `{name}` 같은 자리는 화면에서 채운다. 함수 값은 두지 않는다.
export type AutoReplyThreadCopy = {
  waiting: string;
  confirming: string;
  /** `{time}` 자리는 굵게 그린다. */
  sendsIn: string;
  sendsSoon: string;
  minutes: string;
  minutesOne: string;
  hours: string;
  hoursOne: string;
  hoursMinutes: string;
  /** `{strong}` 자리에 confirmStrong 을 굵게. */
  confirmLine: string;
  confirmStrong: string;
  dontSend: string;
  sendNow: string;
  edit: string;
  send: string;
  editLabel: string;
  editCancel: string;
  placeholder: string;
  topicOff: string;
  /** `{topic}` = 주제 이름 — 보이는 글을 앞에 그대로 둔다. */
  topicOffAria: string;
  topicOffToast: string;
  topicOnToast: string;
  topicFailed: string;
  /** 실행 취소로 다시 켜려는데 자동 발송 동의가 없다. */
  topicConsent: string;
  undo: string;
  cancelled: string;
  sent: string;
  movedToReply: string;
  errors: Record<AutoReplyItemError, string>;
};

export type AiAutoReplyCopy = {
  tab: string;
  tabsAria: string;
  start: {
    title: string;
    body: string;
    groupAria: string;
    presets: Record<AutoReplyPreset, { title: string; desc: string }>;
    recommended: string;
    note: string;
    go: string;
    starting: string;
    aiOff: string;
    readOnly: string;
  };
  head: {
    titleAuto: string;
    titleAutoOne: string;
    titleNone: string;
    titlePaused: string;
    titleAiOff: string;
    titleNoBuilding: string;
    titleNoTarget: string;
    /** 자동 발송 주제는 있지만 발송이 아직 꺼져 있다(플랫폼 스위치 · 회사 발송). */
    titleCompareOnly: string;
    today: string;
    pausedBody: string;
    pauseAll: string;
    resume: string;
    aiOff: string;
    aiOffLink: string;
    readOnly: string;
  };
  views: { aria: string; topics: string; buildings: string; conditions: string };
  modes: Record<AutoReplyMode, { name: string; desc: string }>;
  topics: {
    readyTitle: string;
    preparingTitle: string;
    noAnswerTitle: string;
    staffTitle: string;
    matched: string;
    compared: string;
    progressAria: string;
    lowMatch: string;
    highReask: string;
    /** 자동 발송을 멈춘 이유 — `{day}` 자리에 stoppedToday(오늘) 또는 stoppedDay(날짜). NoPct = 지금 숫자로는 말할 수 없을 때. */
    stoppedLow: string;
    stoppedLowNoPct: string;
    stoppedReask: string;
    stoppedReaskNoPct: string;
    stoppedToday: string;
    stoppedDay: string;
    fixAnswer: string;
    addAnswer: string;
    editStaff: string;
    modeAria: string;
    menuAria: string;
    lockCollecting: string;
    lockCollectingOne: string;
    confirmRejected: string;
    lockLowMatch: string;
    lockHighReask: string;
    empty: string;
    staffNone: string;
  };
  /** 자동 발송 동의 창 — 처음 한 번. `{name}` = 주제 이름, `{time}` = 회사의 직원을 기다리는 시간. */
  consent: {
    title: string;
    when: string;
    whenWait: string;
    whenNow: string;
    /** 기다리는 시간을 따로 정한 건물이 있을 때 덧붙이는 줄. */
    whenOwn: string;
    minutes: string;
    minutesOne: string;
    hours: string;
    hoursOne: string;
    note: string;
    noteBody: string;
    stop: string;
    stopBody: string;
    check: string;
    once: string;
    full: string;
    fullClose: string;
    terms: readonly string[];
    cancel: string;
    agree: string;
  };
  staffPanel: { kicker: string; title: string; body: string; fixed: string; fixedNote: string };
  buildings: {
    hint: string;
    tableAria: string;
    colBuilding: string;
    colAuto: string;
    colTime: string;
    colChannel: string;
    noAnswer: string;
    companyDefault: string;
    noTopics: string;
    autoAria: string;
    topicAria: string;
    openAria: string;
    empty: string;
  };
  panel: {
    kicker: string;
    auto: string;
    topics: string;
    noTopics: string;
    excluded: string;
    own: string;
    time: string;
    channel: string;
    wait: string;
    stage: string;
    reset: string;
    companyDefault: string;
    none: string;
    noChannels: string;
    noStages: string;
    cancel: string;
    save: string;
    saving: string;
    close: string;
  };
  conditions: {
    when: string;
    time: string;
    timeDesc: string;
    timeAria: string;
    wait: string;
    waitDesc: string;
    channels: string;
    stages: string;
    words: string;
    wordsDesc: string;
    wordsFixed: string;
    wordInput: string;
    wordInputLabel: string;
    wordRemove: string;
    wordDuplicate: string;
    wordFull: string;
    disclosure: string;
    disclosureDesc: string;
    disclosureEdit: string;
    noChannels: string;
    noStages: string;
  };
  timePanel: { kicker: string; title: string; groupAria: string; alwaysDesc: string; weekly: string; weeklyDesc: string; tzNote: string; sameTime: string; copyMonday: string };
  schedule: {
    always: string;
    allDay: string;
    off: string;
    range: string;
    mixed: string;
    kindAria: string;
    from: string;
    to: string;
    nextDay: string;
    rangeText: string;
  };
  days: Record<AutoReplyDay, string>;
  channels: Record<AutoReplyChannel, string>;
  stages: Record<AutoReplyStage, string>;
  wait: { none: string; minutes: string; hours: string };
  toast: { started: string; paused: string; resumed: string; saved: string };
  errors: Record<AutoReplyError, string>;
  /** 비교 보기(§5-9). */
  compare: {
    link: string;
    back: string;
    filterAria: string;
    filters: Record<AutoReplyCompareFilter, string>;
    langAria: string;
    /** `{name}` = 주제, `{filter}` = 고른 필터. */
    tableAria: string;
    columns: { difference: string; question: string; ai: string; staff: string };
    differences: Record<AutoReplyDifference, string>;
    /** 다른 점을 기록하기 전에 비교한 줄. */
    noDifference: string;
    /** noneCounted = 점수에 넣을 비교가 없음, excluded = 점수에서 뺀 답의 수와 까닭, some · all = 결과, need… = 자동 발송까지 남은 것, join = 둘을 잇기. */
    summary: { none: string; noneCounted: string; excluded: string; excludedOne: string; some: string; all: string; needMore: string; needMoreOne: string; needMatch: string; needReask: string; join: string };
    open: string;
    askedAgain: string;
    /** 점수에서 뺀 답(51d §5-10). */
    notCounted: string;
    more: string;
    loadMore: string;
    loadingMore: string;
    asIs: string;
    aiSent: string;
    missing: string;
    translating: string;
    gaps: Record<AutoReplyTranslationGap, string>;
    empty: Record<AutoReplyCompareFilter | "none", { title: string; body?: string }> & { seeSame: string; seeDifferent: string };
    error: { title: string; body: string; retry: string };
  };
  load: { title: string; body: string; retry: string };
  /** 대화 화면(PC · 모바일) — 기다리는 답 · 확인 대기 답. */
  thread: AutoReplyThreadCopy;
  /** 이름 · 값을 잇는 글자 — 언어마다 다르다(쉼표 · 콜론 · 가운뎃점). */
  format: { list: string; labelValue: string; pair: string };
};

const channels: Record<AutoReplyChannel, string> = { airbnb: "Airbnb", booking: "Booking.com" };

export const aiAutoReplyDictionary: Record<Locale, AiAutoReplyCopy> = {
  ko: {
    tab: "자동 응답",
    tabsAria: "AI 응대 관리 화면",
    start: {
      title: "AI가 언제 고객에게 답할까요?",
      body: "하나만 고르면 바로 시작할 수 있어요. 나중에 언제든 바꿀 수 있어요.",
      groupAria: "AI가 답하는 때",
      presets: {
        late: { title: "직원 답변이 늦을 때", desc: "15분 동안 직원이 답하지 않으면 AI가 답해요" },
        night: { title: "밤에만", desc: "저녁 8시부터 아침 8시까지 AI가 답해요" },
        always: { title: "항상", desc: "하루 종일 AI가 답해요" },
      },
      recommended: "추천",
      note: "주제는 AI 답변이 직원 답변과 충분히 같아진 뒤에 하나씩 켤 수 있어요. 그 전에는 고객에게 자동으로 나가지 않아요.",
      go: "시작하기",
      starting: "시작하는 중",
      aiOff: "회사 AI가 꺼져 있거나 동의가 없어서 시작할 수 없어요.",
      readOnly: "자동 응답은 고객 메시지 설정 권한이 있는 사람이 시작할 수 있어요.",
    },
    head: {
      titleAuto: "AI가 {n}개 주제에 자동으로 답하고 있어요",
      titleAutoOne: "AI가 {n}개 주제에 자동으로 답하고 있어요",
      titleNone: "아직 자동으로 답하는 주제가 없어요",
      titlePaused: "자동 응답을 모두 멈췄어요",
      titleAiOff: "회사 AI가 꺼져 있어서 자동 응답이 나가지 않아요",
      titleNoBuilding: "자동 응답을 켠 건물이 없어서 답이 나가지 않아요",
      titleNoTarget: "채널이나 예약 단계가 모두 꺼져 있어서 답이 나가지 않아요",
      titleCompareOnly: "자동 발송이 아직 꺼져 있어서 비교만 하고 있어요",
      today: "오늘 {answered}건 답변, {handedOff}건은 직원에게 넘겼어요",
      pausedBody: "AI가 고객에게 답을 보내지 않아요. 답장 초안은 계속 만들어요.",
      pauseAll: "모두 멈추기",
      resume: "다시 켜기",
      aiOff: "회사 AI가 꺼져 있거나 동의가 없어서 자동 응답이 나가지 않고, 설정도 바꿀 수 없어요.",
      aiOffLink: "회사 AI 설정",
      readOnly: "보기만 할 수 있어요.",
    },
    views: { aria: "자동 응답 보기", topics: "주제", buildings: "건물별", conditions: "운영 조건" },
    modes: {
      off: { name: "끄기", desc: "AI가 답변을 만들지 않아요" },
      draft: { name: "초안만", desc: "직원이 답장 칸에서 골라 써요" },
      confirm: { name: "직원 확인 후 발송", desc: "AI가 답을 올려 두고, 직원이 누르면 보내요" },
      auto: { name: "자동 발송", desc: "직원을 기다린 뒤 AI가 바로 보내요" },
    },
    topics: {
      readyTitle: "자동 발송할 수 있는 주제",
      preparingTitle: "준비 중",
      noAnswerTitle: "답변이 없는 주제",
      staffTitle: "항상 직원이 답변",
      matched: "직원 답변과 {pct}% 같았어요",
      compared: "{total}번 중 {n}번 비교",
      progressAria: "{name} 비교",
      lowMatch: "직원 답변과 다른 경우가 많아요",
      highReask: "답을 받고 다시 묻는 고객이 많아요",
      stoppedLow: "직원 답변과 다른 답이 {pct}%로 늘어 {day} 자동 발송을 멈췄어요",
      stoppedLowNoPct: "직원 답변과 다른 답이 늘어 {day} 자동 발송을 멈췄어요",
      stoppedReask: "고객이 다시 묻는 일이 {pct}%로 늘어 {day} 자동 발송을 멈췄어요",
      stoppedReaskNoPct: "고객이 다시 묻는 일이 늘어 {day} 자동 발송을 멈췄어요",
      stoppedToday: "오늘",
      stoppedDay: "{date}",
      fixAnswer: "답변 고치기",
      addAnswer: "답변 등록",
      editStaff: "주제 추가",
      modeAria: "{name} 응답 방식: {mode}",
      menuAria: "{name} 응답 방식",
      lockCollecting: "{n}번 더 비교하면 고를 수 있어요",
      lockCollectingOne: "{n}번 더 비교하면 고를 수 있어요",
      confirmRejected: "승인된 답변이 없거나 항상 직원이 답하는 주제라서 고를 수 없어요.",
      lockLowMatch: "직원 답변과 {pct}% 이상 같아야 고를 수 있어요",
      lockHighReask: "다시 묻는 고객이 {pct}% 이하여야 고를 수 있어요",
      empty: "아직 주제가 없어요. 지식베이스에 답변을 등록하면 여기에 나와요.",
      staffNone: "없음",
    },
    consent: {
      title: "{name} 답변을 AI가 자동으로 보낼까요?",
      when: "보내는 때",
      whenWait: "직원이 {time} 동안 답하지 않으면 보내요",
      whenNow: "고객 메시지가 오면 직원을 기다리지 않고 보내요",
      whenOwn: "시간을 따로 정한 건물은 그 시간을 따라요",
      minutes: "{n}분",
      minutesOne: "{n}분",
      hours: "{n}시간",
      hoursOne: "{n}시간",
      note: "확인할 점",
      noteBody: "AI 답이 틀릴 수 있어요. 보낸 답은 회사가 책임져요",
      stop: "멈추기",
      stopBody: "주제마다 끄거나 한 번에 모두 멈출 수 있어요",
      check: "직원 확인 없이 고객에게 보내는 것에 동의해요",
      once: "한 번 동의하면 다른 주제에도 적용돼요",
      full: "전문 보기",
      fullClose: "접기",
      terms: autoSendTerms.ko,
      cancel: "취소",
      agree: "동의하고 켜기",
    },
    staffPanel: {
      kicker: "주제",
      title: "항상 직원이 답변",
      body: "켜 둔 주제는 AI가 답하지 않고 항상 직원에게 넘겨요.",
      fixed: "항상 직원",
      fixedNote: "바꿀 수 없는 주제예요",
    },
    buildings: {
      hint: "건물마다 켜고 끄거나 주제를 뺄 수 있어요. 새 건물은 꺼진 상태로 추가돼요.",
      tableAria: "건물별 자동 응답",
      colBuilding: "건물",
      colAuto: "자동 응답",
      colTime: "시간",
      colChannel: "채널",
      noAnswer: "답변 없음",
      companyDefault: "회사 기본",
      noTopics: "직원 확인 후 발송이나 자동 발송으로 둔 주제가 아직 없어요. 주제에서 응답 방식을 먼저 골라 주세요.",
      autoAria: "{name} 자동 응답",
      topicAria: "{building} {topic}",
      openAria: "{name} 설정 열기",
      empty: "등록된 건물이 없어요.",
    },
    panel: {
      kicker: "건물별 자동 응답",
      auto: "자동 응답",
      topics: "주제",
      noTopics: "직원 확인 후 발송이나 자동 발송으로 둔 주제가 없어요.",
      excluded: "이 건물에서는 직원이 답해요",
      own: "이 건물만의 조건",
      time: "시간",
      channel: "채널",
      wait: "직원을 기다리는 시간",
      stage: "예약 단계",
      reset: "회사 기본으로 되돌리기",
      companyDefault: "회사 기본",
      none: "없음",
      noChannels: "채널을 모두 꺼서 이 건물은 자동 응답이 나가지 않아요.",
      noStages: "예약 단계를 모두 꺼서 이 건물은 자동 응답이 나가지 않아요.",
      cancel: "취소",
      save: "저장",
      saving: "저장하는 중",
      close: "닫기",
    },
    conditions: {
      when: "답하는 때",
      time: "시간",
      timeDesc: "요일마다 다르게 정할 수 있어요",
      timeAria: "AI가 답하는 시간: {value}",
      wait: "직원을 기다리는 시간",
      waitDesc: "그 안에 직원이 답하면 AI는 보내지 않아요",
      channels: "채널",
      stages: "예약 단계",
      words: "직원에게 바로 넘길 단어",
      wordsDesc: "고객 메시지에 들어 있으면 AI가 답하지 않고 직원에게 알려요.",
      wordsFixed: "환불, 안전, 의료 문의는 단어를 넣지 않아도 항상 직원에게 넘겨요.",
      wordInput: "단어 입력",
      wordInputLabel: "직원에게 바로 넘길 단어 추가",
      wordRemove: "{word} 삭제",
      wordDuplicate: "이미 있는 단어예요.",
      wordFull: "단어는 {n}개까지 넣을 수 있어요.",
      disclosure: "AI 안내 문구",
      disclosureDesc: "대화마다 첫 자동 답변 앞에 붙어요. 끌 수는 없어요.",
      disclosureEdit: "문구 수정",
      noChannels: "채널을 모두 꺼서 회사 기본을 쓰는 건물은 자동 응답이 나가지 않아요.",
      noStages: "예약 단계를 모두 꺼서 회사 기본을 쓰는 건물은 자동 응답이 나가지 않아요.",
    },
    timePanel: {
      kicker: "운영 조건",
      title: "AI가 답하는 시간",
      groupAria: "시간",
      alwaysDesc: "하루 종일 답해요",
      weekly: "요일마다 정하기",
      weeklyDesc: "정한 시간에만 답하고, 나머지는 직원이 답해요",
      tzNote: "{tz} 기준이에요. 건물마다 다르게 하려면 건물별에서 바꿔 주세요.",
      sameTime: "시작과 끝 시각을 다르게 정해 주세요.",
      copyMonday: "모든 요일을 월요일과 같게",
    },
    schedule: {
      always: "항상",
      allDay: "하루 종일",
      off: "끄기",
      range: "시간 정하기",
      mixed: "요일마다 다름",
      kindAria: "{day} 답하는 시간",
      from: "{day} 시작 시각",
      to: "{day} 끝 시각",
      nextDay: "다음 날 {time}까지",
      rangeText: "{from}–{to}",
    },
    days: { mon: "월요일", tue: "화요일", wed: "수요일", thu: "목요일", fri: "금요일", sat: "토요일", sun: "일요일" },
    channels,
    stages: { inquiry: "예약 전 문의", before_checkin: "체크인 전", staying: "숙박 중", after_checkout: "체크아웃 후" },
    wait: { none: "기다리지 않음", minutes: "{n}분", hours: "{n}시간" },
    toast: { started: "자동 응답을 시작했어요.", paused: "자동 응답을 모두 멈췄어요.", resumed: "자동 응답을 다시 켰어요.", saved: "저장했어요." },
    errors: {
      forbidden: "이 설정을 바꿀 권한이 없어요.",
      invalid: "저장할 수 없는 값이에요. 다시 확인해 주세요.",
      ai_off: "회사 AI가 꺼져 있거나 동의가 없어서 바꿀 수 없어요.",
      not_started: "자동 응답을 먼저 시작해 주세요.",
      not_ready: "이 주제는 아직 자동 발송 기준에 못 미쳐요.",
      consent_required: "자동 발송 동의가 없어서 켤 수 없어요.",
      not_found: "찾을 수 없어요. 화면을 새로 고쳐 주세요.",
      failed: "저장하지 못했어요. 잠시 뒤 다시 해 주세요.",
    },
    thread: {
      waiting: "AI 발송 대기",
      confirming: "확인 대기",
      sendsIn: "{time} 뒤 AI가 보내요",
      sendsSoon: "곧 AI가 보내요",
      minutes: "{n}분",
      minutesOne: "{n}분",
      hours: "{h}시간",
      hoursOne: "{h}시간",
      hoursMinutes: "{h}시간 {m}분",
      confirmLine: "{strong} 고객에게 보내요",
      confirmStrong: "확인하면",
      dontSend: "보내지 않기",
      sendNow: "지금 보내기",
      edit: "수정",
      send: "보내기",
      editLabel: "AI 답변 수정",
      editCancel: "취소",
      placeholder: "직접 답하면 AI 답변은 취소돼요",
      topicOff: "이 주제 끄기",
      topicOffAria: "이 주제 끄기: {topic}",
      topicOffToast: "「{topic}」 자동 발송을 껐어요.",
      topicOnToast: "「{topic}」 자동 발송을 다시 켰어요.",
      topicFailed: "바꾸지 못했어요. AI 응대 관리에서 확인해 주세요.",
      topicConsent: "자동 발송 동의가 없어서 다시 켜지 못했어요. AI 응대 관리에서 동의한 뒤 켜 주세요.",
      undo: "실행 취소",
      cancelled: "AI 답변을 보내지 않아요.",
      sent: "AI 답변을 보내고 있어요.",
      movedToReply: "그사이 새 메시지가 있어서 보내지 않았어요. 고친 글은 답장 칸으로 옮겼어요.",
      errors: {
        forbidden: "답장할 권한이 없어요.",
        invalid: "보낼 수 없는 글이에요. 다시 확인해 주세요.",
        not_found: "찾을 수 없어요. 화면을 새로 고쳐 주세요.",
        already_done: "이미 보냈거나 취소한 답변이에요.",
        send_off: "메시지 발송이 꺼져 있어서 보낼 수 없어요.",
        ai_off: "회사 AI가 꺼져 있어서 보낼 수 없어요.",
        not_started: "자동 응답을 아직 시작하지 않았어요.",
        consent_required: "자동 발송 동의가 없어서 보낼 수 없어요.",
        paused: "AI가 멈춰 있어서 보낼 수 없어요.",
        superseded: "그사이 새 메시지가 있어서 보내지 않았어요. 대화를 확인해 주세요.",
        secret_unfilled: "비밀번호나 와이파이 정보를 채우지 못해서 보내지 않았어요. 직접 답해 주세요.",
        too_long: "글이 너무 길어요. 줄여 주세요.",
        failed: "보내지 못했어요. 잠시 뒤 다시 해 주세요.",
      },
    },
    compare: {
      link: "비교 보기",
      back: "주제",
      filterAria: "비교 결과",
      filters: { different: "다른 답", same: "같은 답", reasked: "다시 물음" },
      langAria: "표시 언어",
      tableAria: "{name} 비교 기록, {filter}",
      columns: { difference: "다른 점", question: "고객 질문", ai: "AI 답", staff: "직원 답" },
      differences: { time: "시간", allow: "가능 여부", price: "금액", place: "장소", step: "안내한 할 일", other: "답한 내용" },
      noDifference: "기록 없음",
      summary: {
        none: "아직 직원 답과 비교한 적이 없어요.",
        noneCounted: "아직 점수에 넣을 비교가 없어요.",
        excluded: "자동으로 보내지 않았을 답 {n}개는 점수에서 뺐어요.",
        excludedOne: "자동으로 보내지 않았을 답 {n}개는 점수에서 뺐어요.",
        some: "최근 {days}일 {n}번 중 {s}번 같았어요({pct}%)",
        all: "최근 {days}일 {n}번 모두 같았어요",
        needMore: "{n}번 더 비교하면 자동 발송을 고를 수 있어요.",
        needMoreOne: "{n}번 더 비교하면 자동 발송을 고를 수 있어요.",
        needMatch: "{pct}% 이상이면 자동 발송을 고를 수 있어요.",
        needReask: "다시 묻는 고객이 {pct}% 이하면 자동 발송을 고를 수 있어요.",
        join: "{base}. {need}",
      },
      open: "대화 열기",
      askedAgain: "고객이 다시 물었어요",
      notCounted: "점수 제외",
      more: "더 보기",
      loadMore: "더 보기",
      loadingMore: "불러오는 중",
      asIs: "AI 답을 그대로 보냈어요",
      aiSent: "직원 답 전에 AI가 보냈어요",
      missing: "글이 남아 있지 않아요",
      translating: "번역하는 중",
      gaps: {
        limit: "이번 달 번역 한도를 다 써서 일부는 원문으로 보여요",
        consent: "번역 동의가 없어 원문으로 보여요",
        failed: "일부 글을 번역하지 못해 원문으로 보여요",
      },
      empty: {
        none: { title: "아직 비교한 답이 없어요", body: "직원이 고객에게 답하면 AI 답과 비교한 기록이 여기에 나와요." },
        different: { title: "다른 답이 없어요", body: "비교한 {n}번 모두 직원 답과 같았어요." },
        same: { title: "같은 답이 없어요", body: "비교한 {n}번 모두 직원 답과 달랐어요." },
        reasked: { title: "다시 물은 고객이 없어요" },
        seeSame: "같은 답 보기",
        seeDifferent: "다른 답 보기",
      },
      error: { title: "비교 기록을 불러오지 못했어요", body: "인터넷 연결을 확인하고 다시 시도해 주세요.", retry: "다시 시도" },
    },
    load: { title: "자동 응답 설정을 불러오지 못했어요", body: "잠시 뒤 다시 시도해 주세요.", retry: "다시 불러오기" },
    format: { list: "{a}, {b}", labelValue: "{label}: {value}", pair: "{a} · {b}" },
  },
  ja: {
    tab: "自動応答",
    tabsAria: "AI応答管理の画面",
    start: {
      title: "AIはいつゲストに返信しますか？",
      body: "ひとつ選ぶだけですぐに始められます。あとからいつでも変更できます。",
      groupAria: "AIが返信するタイミング",
      presets: {
        late: { title: "スタッフの返信が遅いとき", desc: "15分間スタッフが返信しなければAIが返信します" },
        night: { title: "夜間のみ", desc: "午後8時から午前8時までAIが返信します" },
        always: { title: "常時", desc: "一日中AIが返信します" },
      },
      recommended: "おすすめ",
      note: "トピックは、AIの回答がスタッフの回答と十分に一致してから、ひとつずつオンにできます。それまではゲストに自動で送信されません。",
      go: "開始する",
      starting: "開始しています",
      aiOff: "会社のAIがオフになっているか同意がないため、開始できません。",
      readOnly: "自動応答は、ゲストメッセージの設定権限を持つ人が開始できます。",
    },
    head: {
      titleAuto: "AIが{n}件のトピックに自動で返信しています",
      titleAutoOne: "AIが{n}件のトピックに自動で返信しています",
      titleNone: "自動で返信しているトピックはまだありません",
      titlePaused: "自動応答をすべて停止しました",
      titleAiOff: "会社のAIがオフのため、自動応答は送信されません",
      titleNoBuilding: "自動応答をオンにした建物がないため、返信は送信されません",
      titleNoTarget: "チャネルまたは予約段階がすべてオフのため、返信は送信されません",
      titleCompareOnly: "自動送信がまだオフのため、比較のみ行っています",
      today: "本日 {answered}件に返信、{handedOff}件はスタッフに引き継ぎました",
      pausedBody: "AIはゲストに返信を送りません。返信の下書きは引き続き作成します。",
      pauseAll: "すべて停止",
      resume: "再開する",
      aiOff: "会社のAIがオフになっているか同意がないため、自動応答は送信されず、設定も変更できません。",
      aiOffLink: "会社のAI設定",
      readOnly: "閲覧のみできます。",
    },
    views: { aria: "自動応答の表示", topics: "トピック", buildings: "建物別", conditions: "運用条件" },
    modes: {
      off: { name: "オフ", desc: "AIは回答を作成しません" },
      draft: { name: "下書きのみ", desc: "スタッフが返信欄で選んで使います" },
      confirm: { name: "スタッフ確認後に送信", desc: "AIが回答を用意し、スタッフが押すと送信します" },
      auto: { name: "自動送信", desc: "スタッフを待ったあと、AIがそのまま送信します" },
    },
    topics: {
      readyTitle: "自動送信できるトピック",
      preparingTitle: "準備中",
      noAnswerTitle: "回答がないトピック",
      staffTitle: "常にスタッフが回答",
      matched: "スタッフの回答と{pct}%一致しました",
      compared: "{total}回中{n}回比較",
      progressAria: "{name}の比較",
      lowMatch: "スタッフの回答と異なることが多いです",
      highReask: "回答後に聞き直すゲストが多いです",
      stoppedLow: "スタッフの回答と異なる割合が{pct}%に増えたため、{day}自動送信を停止しました",
      stoppedLowNoPct: "スタッフの回答と異なることが増えたため、{day}自動送信を停止しました",
      stoppedReask: "ゲストが聞き直す割合が{pct}%に増えたため、{day}自動送信を停止しました",
      stoppedReaskNoPct: "ゲストが聞き直すことが増えたため、{day}自動送信を停止しました",
      stoppedToday: "本日",
      stoppedDay: "{date}に",
      fixAnswer: "回答を修正",
      addAnswer: "回答を登録",
      editStaff: "トピックを追加",
      modeAria: "{name}の応答方法: {mode}",
      menuAria: "{name}の応答方法",
      lockCollecting: "あと{n}回比較すると選べます",
      lockCollectingOne: "あと{n}回比較すると選べます",
      confirmRejected: "承認済みの回答がないか、常にスタッフが返信するトピックのため選べません。",
      lockLowMatch: "スタッフの回答と{pct}%以上一致すると選べます",
      lockHighReask: "聞き直すゲストが{pct}%以下になると選べます",
      empty: "トピックはまだありません。ナレッジベースに回答を登録すると、ここに表示されます。",
      staffNone: "なし",
    },
    consent: {
      title: "{name}の回答をAIが自動で送信しますか？",
      when: "送信のタイミング",
      whenWait: "スタッフが{time}返信しないと送信します",
      whenNow: "ゲストのメッセージが届くと、スタッフを待たずに送信します",
      whenOwn: "時間を個別に設定した建物は、その時間に従います",
      minutes: "{n}分間",
      minutesOne: "{n}分間",
      hours: "{n}時間",
      hoursOne: "{n}時間",
      note: "注意点",
      noteBody: "AIの回答は間違うことがあります。送信した回答の責任は会社にあります",
      stop: "停止",
      stopBody: "トピックごとにオフにすることも、まとめて停止することもできます",
      check: "スタッフの確認なしでゲストに送信することに同意します",
      once: "一度同意すると、ほかのトピックにも適用されます",
      full: "全文を見る",
      fullClose: "閉じる",
      terms: autoSendTerms.ja,
      cancel: "キャンセル",
      agree: "同意してオンにする",
    },
    staffPanel: {
      kicker: "トピック",
      title: "常にスタッフが回答",
      body: "オンにしたトピックはAIが返信せず、常にスタッフに引き継ぎます。",
      fixed: "常にスタッフ",
      fixedNote: "変更できないトピックです",
    },
    buildings: {
      hint: "建物ごとにオン・オフを切り替えたり、トピックを外したりできます。新しい建物はオフの状態で追加されます。",
      tableAria: "建物別の自動応答",
      colBuilding: "建物",
      colAuto: "自動応答",
      colTime: "時間",
      colChannel: "チャネル",
      noAnswer: "回答なし",
      companyDefault: "会社の既定",
      noTopics: "スタッフ確認後に送信、または自動送信にしたトピックはまだありません。先にトピックで応答方法を選んでください。",
      autoAria: "{name}の自動応答",
      topicAria: "{building} {topic}",
      openAria: "{name}の設定を開く",
      empty: "登録された建物がありません。",
    },
    panel: {
      kicker: "建物別の自動応答",
      auto: "自動応答",
      topics: "トピック",
      noTopics: "スタッフ確認後に送信、または自動送信にしたトピックがありません。",
      excluded: "この建物ではスタッフが返信します",
      own: "この建物だけの条件",
      time: "時間",
      channel: "チャネル",
      wait: "スタッフを待つ時間",
      stage: "予約の段階",
      reset: "会社の既定に戻す",
      companyDefault: "会社の既定",
      none: "なし",
      noChannels: "チャネルがすべてオフのため、この建物では自動応答が送信されません。",
      noStages: "予約段階がすべてオフのため、この建物では自動応答が送信されません。",
      cancel: "キャンセル",
      save: "保存",
      saving: "保存しています",
      close: "閉じる",
    },
    conditions: {
      when: "返信するタイミング",
      time: "時間",
      timeDesc: "曜日ごとに変えられます",
      timeAria: "AIが返信する時間: {value}",
      wait: "スタッフを待つ時間",
      waitDesc: "その間にスタッフが返信すれば、AIは送信しません",
      channels: "チャネル",
      stages: "予約の段階",
      words: "すぐスタッフに引き継ぐ言葉",
      wordsDesc: "ゲストのメッセージに含まれていると、AIは返信せずスタッフに知らせます。",
      wordsFixed: "返金・安全・医療に関する問い合わせは、言葉を登録しなくても常にスタッフに引き継ぎます。",
      wordInput: "言葉を入力",
      wordInputLabel: "すぐスタッフに引き継ぐ言葉を追加",
      wordRemove: "{word}を削除",
      wordDuplicate: "すでに登録されている言葉です。",
      wordFull: "言葉は{n}個まで登録できます。",
      disclosure: "AIの案内文",
      disclosureDesc: "会話ごとに最初の自動返信の前に付きます。オフにはできません。",
      disclosureEdit: "案内文を編集",
      noChannels: "チャネルがすべてオフのため、会社の既定を使う建物では自動応答が送信されません。",
      noStages: "予約段階がすべてオフのため、会社の既定を使う建物では自動応答が送信されません。",
    },
    timePanel: {
      kicker: "運用条件",
      title: "AIが返信する時間",
      groupAria: "時間",
      alwaysDesc: "一日中返信します",
      weekly: "曜日ごとに決める",
      weeklyDesc: "決めた時間だけ返信し、それ以外はスタッフが返信します",
      tzNote: "{tz}が基準です。建物ごとに変える場合は、建物別で変更してください。",
      sameTime: "開始と終了の時刻は別々にしてください。",
      copyMonday: "すべての曜日を月曜日と同じにする",
    },
    schedule: {
      always: "常時",
      allDay: "終日",
      off: "オフ",
      range: "時間を決める",
      mixed: "曜日ごとに異なる",
      kindAria: "{day}の返信時間",
      from: "{day}の開始時刻",
      to: "{day}の終了時刻",
      nextDay: "翌日{time}まで",
      rangeText: "{from}–{to}",
    },
    days: { mon: "月曜日", tue: "火曜日", wed: "水曜日", thu: "木曜日", fri: "金曜日", sat: "土曜日", sun: "日曜日" },
    channels,
    stages: { inquiry: "予約前の問い合わせ", before_checkin: "チェックイン前", staying: "滞在中", after_checkout: "チェックアウト後" },
    wait: { none: "待たない", minutes: "{n}分", hours: "{n}時間" },
    toast: { started: "自動応答を開始しました。", paused: "自動応答をすべて停止しました。", resumed: "自動応答を再開しました。", saved: "保存しました。" },
    errors: {
      forbidden: "この設定を変更する権限がありません。",
      invalid: "保存できない値です。もう一度確認してください。",
      ai_off: "会社のAIがオフになっているか同意がないため、変更できません。",
      not_started: "先に自動応答を開始してください。",
      not_ready: "このトピックはまだ自動送信の基準に達していません。",
      consent_required: "自動送信への同意がないため、オンにできません。",
      not_found: "見つかりません。画面を再読み込みしてください。",
      failed: "保存できませんでした。しばらくしてからもう一度お試しください。",
    },
    thread: {
      waiting: "AI送信待ち",
      confirming: "確認待ち",
      sendsIn: "{time}後にAIが送信します",
      sendsSoon: "まもなくAIが送信します",
      minutes: "{n}分",
      minutesOne: "{n}分",
      hours: "{h}時間",
      hoursOne: "{h}時間",
      hoursMinutes: "{h}時間{m}分",
      confirmLine: "{strong}ゲストに送信します",
      confirmStrong: "確認後、",
      dontSend: "送信しない",
      sendNow: "今すぐ送信",
      edit: "編集",
      send: "送信",
      editLabel: "AIの回答を編集",
      editCancel: "キャンセル",
      placeholder: "直接返信するとAIの回答は取り消されます",
      topicOff: "このトピックをオフ",
      topicOffAria: "このトピックをオフ: {topic}",
      topicOffToast: "「{topic}」の自動送信をオフにしました。",
      topicOnToast: "「{topic}」の自動送信をオンに戻しました。",
      topicFailed: "変更できませんでした。AI応答管理でご確認ください。",
      topicConsent: "自動送信への同意がないため、オンに戻せませんでした。AI応答管理で同意してからオンにしてください。",
      undo: "元に戻す",
      cancelled: "AIの回答は送信しません。",
      sent: "AIの回答を送信しています。",
      movedToReply: "その間に新しいメッセージがあったため送信しませんでした。編集した文章は返信欄に移しました。",
      errors: {
        forbidden: "返信する権限がありません。",
        invalid: "送信できない内容です。もう一度ご確認ください。",
        not_found: "見つかりません。画面を更新してください。",
        already_done: "すでに送信または取り消された回答です。",
        send_off: "メッセージ送信がオフのため送信できません。",
        ai_off: "会社のAIがオフのため送信できません。",
        not_started: "自動応答がまだ開始されていません。",
        consent_required: "自動送信への同意がないため送信できません。",
        paused: "AIが停止中のため送信できません。",
        superseded: "新しいメッセージがあるため送信しませんでした。会話をご確認ください。",
        secret_unfilled: "暗証番号やWi-Fi情報を入力できず、送信しませんでした。直接返信してください。",
        too_long: "文章が長すぎます。短くしてください。",
        failed: "送信できませんでした。しばらくしてからもう一度お試しください。",
      },
    },
    compare: {
      link: "比較を見る",
      back: "トピック",
      filterAria: "比較結果",
      filters: { different: "違う回答", same: "同じ回答", reasked: "再質問" },
      langAria: "表示言語",
      tableAria: "{name}の比較記録、{filter}",
      columns: { difference: "違う点", question: "ゲストの質問", ai: "AIの回答", staff: "スタッフの回答" },
      differences: { time: "時間", allow: "可否", price: "金額", place: "場所", step: "案内内容", other: "回答内容" },
      noDifference: "記録なし",
      summary: {
        none: "スタッフの回答との比較はまだありません。",
        noneCounted: "スコアの対象になる比較はまだありません。",
        excluded: "自動送信の対象外だった回答{n}件はスコアに含めていません。",
        excludedOne: "自動送信の対象外だった回答{n}件はスコアに含めていません。",
        some: "直近{days}日間の{n}回中{s}回が同じ回答でした（{pct}%）",
        all: "直近{days}日間の{n}回すべてが同じ回答でした",
        needMore: "あと{n}回比較すると自動送信を選べます。",
        needMoreOne: "あと{n}回比較すると自動送信を選べます。",
        needMatch: "{pct}%以上で自動送信を選べます。",
        needReask: "再質問が{pct}%以下になると自動送信を選べます。",
        join: "{base}。{need}",
      },
      open: "会話を開く",
      askedAgain: "ゲストが再度質問しました",
      notCounted: "スコア対象外",
      more: "もっと見る",
      loadMore: "もっと見る",
      loadingMore: "読み込み中",
      asIs: "AIの回答をそのまま送信しました",
      aiSent: "スタッフの回答前にAIが送信しました",
      missing: "メッセージが残っていません",
      translating: "翻訳中",
      gaps: {
        limit: "今月の翻訳上限に達したため、一部は原文で表示しています",
        consent: "翻訳への同意がないため、原文で表示しています",
        failed: "一部を翻訳できなかったため、原文で表示しています",
      },
      empty: {
        none: { title: "比較した回答はまだありません", body: "スタッフがゲストに返信すると、AIの回答と比較した記録がここに表示されます。" },
        different: { title: "違う回答はありません", body: "比較した{n}回すべてがスタッフの回答と同じでした。" },
        same: { title: "同じ回答はありません", body: "比較した{n}回すべてがスタッフの回答と違いました。" },
        reasked: { title: "再質問したゲストはいません" },
        seeSame: "同じ回答を見る",
        seeDifferent: "違う回答を見る",
      },
      error: { title: "比較記録を読み込めませんでした", body: "インターネット接続を確認して、もう一度お試しください。", retry: "再試行" },
    },
    load: { title: "自動応答の設定を読み込めませんでした", body: "しばらくしてからもう一度お試しください。", retry: "再読み込み" },
    format: { list: "{a}、{b}", labelValue: "{label}：{value}", pair: "{a}・{b}" },
  },
  en: {
    tab: "Auto-reply",
    tabsAria: "AI reply management screens",
    start: {
      title: "When should AI reply to guests?",
      body: "Pick one to start right away. You can change it any time.",
      groupAria: "When AI replies",
      presets: {
        late: { title: "When staff are slow to reply", desc: "AI replies if no staff member answers within 15 minutes" },
        night: { title: "Nights only", desc: "AI replies from 8 PM to 8 AM" },
        always: { title: "Always", desc: "AI replies all day" },
      },
      recommended: "Recommended",
      note: "You can turn topics on one by one once AI answers match staff answers closely enough. Until then, nothing is sent to guests automatically.",
      go: "Start",
      starting: "Starting",
      aiOff: "Auto-reply can't start because company AI is off or consent is missing.",
      readOnly: "Someone with guest message settings permission can start auto-reply.",
    },
    head: {
      titleAuto: "AI is replying automatically on {n} topics",
      titleAutoOne: "AI is replying automatically on {n} topic",
      titleNone: "No topics are on automatic reply yet",
      titlePaused: "All auto-replies are paused",
      titleAiOff: "Auto-replies aren't being sent because company AI is off",
      titleNoBuilding: "No building has auto-reply on, so nothing is being sent",
      titleNoTarget: "All channels or booking stages are off, so nothing is being sent",
      titleCompareOnly: "Automatic sending is still off, so AI is only comparing answers",
      today: "Today: {answered} answered, {handedOff} handed to staff",
      pausedBody: "AI isn't sending replies to guests. Reply drafts are still created.",
      pauseAll: "Pause all",
      resume: "Resume",
      aiOff: "Company AI is off or consent is missing, so auto-replies aren't sent and settings can't be changed.",
      aiOffLink: "Company AI settings",
      readOnly: "View only.",
    },
    views: { aria: "Auto-reply views", topics: "Topics", buildings: "By building", conditions: "Conditions" },
    modes: {
      off: { name: "Off", desc: "AI doesn't write a reply" },
      draft: { name: "Draft only", desc: "Staff pick it in the reply box" },
      confirm: { name: "Send after staff review", desc: "AI prepares the reply and staff press send" },
      auto: { name: "Send automatically", desc: "AI sends it after waiting for staff" },
    },
    topics: {
      readyTitle: "Ready for automatic sending",
      preparingTitle: "Getting ready",
      noAnswerTitle: "Topics without an answer",
      staffTitle: "Always answered by staff",
      matched: "Matched staff answers {pct}% of the time",
      compared: "Compared {n} of {total}",
      progressAria: "{name} comparisons",
      lowMatch: "Often differs from staff answers",
      highReask: "Guests often ask again after the answer",
      stoppedLow: "Automatic sending stopped {day} because {pct}% of answers differed from staff",
      stoppedLowNoPct: "Automatic sending stopped {day} because more answers differed from staff",
      stoppedReask: "Automatic sending stopped {day} because {pct}% of guests asked again",
      stoppedReaskNoPct: "Automatic sending stopped {day} because more guests asked again",
      stoppedToday: "today",
      stoppedDay: "on {date}",
      fixAnswer: "Edit answer",
      addAnswer: "Add answers",
      editStaff: "Add topics",
      modeAria: "{name} reply mode: {mode}",
      menuAria: "{name} reply mode",
      lockCollecting: "Available after {n} more comparisons",
      lockCollectingOne: "Available after {n} more comparison",
      confirmRejected: "This can't be selected because the topic has no approved answer or is always answered by staff.",
      lockLowMatch: "Available once it matches staff answers {pct}% or more",
      lockHighReask: "Available once repeat questions drop to {pct}% or less",
      empty: "No topics yet. Add answers in the knowledge base and they will show up here.",
      staffNone: "None",
    },
    consent: {
      title: "Let AI send “{name}” answers automatically?",
      when: "When it sends",
      whenWait: "If staff don't reply within {time}, AI sends it",
      whenNow: "As soon as a guest writes, without waiting for staff",
      whenOwn: "Buildings with their own wait time follow that instead",
      minutes: "{n} minutes",
      minutesOne: "{n} minute",
      hours: "{n} hours",
      hoursOne: "{n} hour",
      note: "Good to know",
      noteBody: "AI can be wrong. Your company is responsible for the replies it sends",
      stop: "Stopping",
      stopBody: "Turn off one topic or pause everything at once",
      check: "I agree to AI replying to guests without staff review",
      once: "Your consent covers other topics too",
      full: "Full terms",
      fullClose: "Close",
      terms: autoSendTerms.en,
      cancel: "Cancel",
      agree: "Agree and turn on",
    },
    staffPanel: {
      kicker: "Topics",
      title: "Always answered by staff",
      body: "AI doesn't reply on topics turned on here. They always go to staff.",
      fixed: "Always staff",
      fixedNote: "This topic can't be changed",
    },
    buildings: {
      hint: "Turn auto-reply on or off per building, or leave topics out. New buildings are added turned off.",
      tableAria: "Auto-reply by building",
      colBuilding: "Building",
      colAuto: "Auto-reply",
      colTime: "Hours",
      colChannel: "Channels",
      noAnswer: "No answer",
      companyDefault: "Company default",
      noTopics: "No topics are set to send after staff review or send automatically yet. Choose a reply mode under Topics first.",
      autoAria: "{name} auto-reply",
      topicAria: "{building} {topic}",
      openAria: "Open {name} settings",
      empty: "No buildings yet.",
    },
    panel: {
      kicker: "Auto-reply by building",
      auto: "Auto-reply",
      topics: "Topics",
      noTopics: "No topics are set to send after staff review or send automatically.",
      excluded: "Staff reply for this building",
      own: "Conditions for this building",
      time: "Hours",
      channel: "Channels",
      wait: "Wait for staff",
      stage: "Booking stage",
      reset: "Reset to company default",
      companyDefault: "Company default",
      none: "None",
      noChannels: "All channels are off, so auto-replies aren't sent for this building.",
      noStages: "All booking stages are off, so auto-replies aren't sent for this building.",
      cancel: "Cancel",
      save: "Save",
      saving: "Saving",
      close: "Close",
    },
    conditions: {
      when: "When AI replies",
      time: "Hours",
      timeDesc: "Can be set differently per weekday",
      timeAria: "Hours AI replies: {value}",
      wait: "Wait for staff",
      waitDesc: "If staff reply within this time, AI doesn't send",
      channels: "Channels",
      stages: "Booking stage",
      words: "Words that go straight to staff",
      wordsDesc: "If a guest message contains one, AI doesn't reply and staff are notified.",
      wordsFixed: "Refund, safety and medical questions always go to staff, even without a word here.",
      wordInput: "Type a word",
      wordInputLabel: "Add a word that goes straight to staff",
      wordRemove: "Remove {word}",
      wordDuplicate: "That word is already listed.",
      wordFull: "You can add up to {n} words.",
      disclosure: "AI notice",
      disclosureDesc: "Added before the first automatic reply in each conversation. It can't be turned off.",
      disclosureEdit: "Edit notice",
      noChannels: "All channels are off, so buildings on the company default send no auto-replies.",
      noStages: "All booking stages are off, so buildings on the company default send no auto-replies.",
    },
    timePanel: {
      kicker: "Conditions",
      title: "Hours AI replies",
      groupAria: "Hours",
      alwaysDesc: "Replies all day",
      weekly: "Set by weekday",
      weeklyDesc: "Replies only in the set hours; staff reply the rest of the time",
      tzNote: "Times are in {tz}. To use different hours per building, change them under By building.",
      sameTime: "Start and end times must be different.",
      copyMonday: "Use Monday's hours for every day",
    },
    schedule: {
      always: "Always",
      allDay: "All day",
      off: "Off",
      range: "Set hours",
      mixed: "Varies by weekday",
      kindAria: "{day} reply hours",
      from: "{day} start time",
      to: "{day} end time",
      nextDay: "Until {time} the next day",
      rangeText: "{from}–{to}",
    },
    days: { mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday", sun: "Sunday" },
    channels,
    stages: { inquiry: "Pre-booking inquiry", before_checkin: "Before check-in", staying: "During stay", after_checkout: "After check-out" },
    wait: { none: "No wait", minutes: "{n} min", hours: "{n} hr" },
    toast: { started: "Auto-reply started.", paused: "All auto-replies paused.", resumed: "Auto-reply resumed.", saved: "Saved." },
    errors: {
      forbidden: "You don't have permission to change this setting.",
      invalid: "That value can't be saved. Please check it again.",
      ai_off: "This can't be changed because company AI is off or consent is missing.",
      not_started: "Start auto-reply first.",
      not_ready: "This topic doesn't meet the bar for automatic sending yet.",
      consent_required: "This can't be turned on because there's no consent to automatic sending.",
      not_found: "Not found. Please refresh the page.",
      failed: "Couldn't save. Please try again shortly.",
    },
    thread: {
      waiting: "AI reply pending",
      confirming: "Needs review",
      sendsIn: "AI sends this in {time}",
      sendsSoon: "AI is about to send this",
      minutes: "{n} min",
      minutesOne: "{n} min",
      hours: "{h} hr",
      hoursOne: "{h} hr",
      hoursMinutes: "{h} hr {m} min",
      confirmLine: "{strong} before it goes to the guest",
      confirmStrong: "Review",
      dontSend: "Don't send",
      sendNow: "Send now",
      edit: "Edit",
      send: "Send",
      editLabel: "Edit AI reply",
      editCancel: "Cancel",
      placeholder: "Replying yourself cancels the AI reply",
      topicOff: "Turn off this topic",
      topicOffAria: "Turn off this topic: {topic}",
      topicOffToast: "Automatic sending is off for “{topic}”.",
      topicOnToast: "Automatic sending is back on for “{topic}”.",
      topicFailed: "Couldn't change it. Check AI Response Management.",
      topicConsent: "Couldn't turn it back on because there's no consent to automatic sending. Agree in AI Response Management first.",
      undo: "Undo",
      cancelled: "The AI reply won't be sent.",
      sent: "Sending the AI reply.",
      movedToReply: "A new message came in, so this wasn’t sent. Your edited text is now in the reply box.",
      errors: {
        forbidden: "You don't have permission to reply.",
        invalid: "This can't be sent. Please check it again.",
        not_found: "Not found. Please refresh the page.",
        already_done: "This reply was already sent or canceled.",
        send_off: "Message sending is off, so this can't be sent.",
        ai_off: "Company AI is off, so this can't be sent.",
        not_started: "Auto-reply hasn't been started yet.",
        consent_required: "This can't be sent because there's no consent to automatic sending.",
        paused: "AI is paused, so this can't be sent.",
        superseded: "There's a newer message, so this wasn't sent. Please check the conversation.",
        secret_unfilled: "The door code or Wi-Fi details couldn't be filled in, so this wasn't sent. Please reply yourself.",
        too_long: "This message is too long. Please shorten it.",
        failed: "Couldn't send. Please try again shortly.",
      },
    },
    compare: {
      link: "View comparisons",
      back: "Topics",
      filterAria: "Comparison results",
      filters: { different: "Different", same: "Same", reasked: "Asked again" },
      langAria: "Display language",
      tableAria: "{name} comparisons, {filter}",
      columns: { difference: "Difference", question: "Guest question", ai: "AI answer", staff: "Staff reply" },
      differences: { time: "Time", allow: "Yes or no", price: "Price", place: "Place", step: "Instructions", other: "What was answered" },
      noDifference: "Not recorded",
      summary: {
        none: "Nothing has been compared with staff replies yet.",
        noneCounted: "No scored comparisons yet.",
        excluded: "{n} answers that wouldn't have been auto-sent aren't scored.",
        excludedOne: "{n} answer that wouldn't have been auto-sent isn't scored.",
        some: "{s} of {n} matched in the last {days} days ({pct}%)",
        all: "All {n} comparisons matched in the last {days} days",
        needMore: "Auto-send is available after {n} more comparisons.",
        needMoreOne: "Auto-send is available after {n} more comparison.",
        needMatch: "Auto-send is available at {pct}% or higher.",
        needReask: "Auto-send is available once repeat questions drop to {pct}% or less.",
        join: "{base}. {need}",
      },
      open: "Open conversation",
      askedAgain: "Guest asked again",
      notCounted: "Not scored",
      more: "Show more",
      loadMore: "Show more",
      loadingMore: "Loading",
      asIs: "Staff sent the AI answer as is",
      aiSent: "AI replied before staff did",
      missing: "This message is no longer available",
      translating: "Translating",
      gaps: {
        limit: "This month's translation limit is used up, so some text is shown in the original",
        consent: "There's no consent to translation, so originals are shown",
        failed: "Some text couldn't be translated and is shown in the original",
      },
      empty: {
        none: { title: "No comparisons yet", body: "When staff reply to guests, comparisons with the AI answers show up here." },
        different: { title: "No different answers", body: "Comparisons so far: {n}. All matched the staff reply." },
        same: { title: "No matching answers", body: "Comparisons so far: {n}. All differed from the staff reply." },
        reasked: { title: "No guests asked again" },
        seeSame: "View matching answers",
        seeDifferent: "View different answers",
      },
      error: { title: "Couldn't load comparisons", body: "Check your internet connection and try again.", retry: "Try again" },
    },
    load: { title: "Couldn't load auto-reply settings", body: "Please try again shortly.", retry: "Reload" },
    format: { list: "{a}, {b}", labelValue: "{label}: {value}", pair: "{a} · {b}" },
  },
};
