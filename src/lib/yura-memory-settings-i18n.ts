import type { Locale } from "@/lib/i18n";

// 설정 › AI 의 「유라 기억」 스위치와 이번 달 사용량의 유라 줄(51b §11-2) — PC `/admin/settings/ai` · 모바일 `/mobile/settings/ai` 공용.
// 채팅 화면 문구는 `yura-chat-i18n.ts` 에 있다. 횟수 형식(「{n}번」)은 `dictionary.aiSettings.count` 를 그대로 쓴다.
export type YuraMemorySettingsCopy = {
  memoryTitle: string;
  memoryBody: string;
  stateOn: string;
  stateOff: string;
  /** 스위치를 바꿀 수 없는 사람에게 — 실제 문은 `guest_messages.manage`(권한 이름 「손님 메시지 — 관리」). */
  managerNote: string;
  onToast: string;
  offToast: string;
  rowChats: string;
  rowMemories: string;
};

const COPY: Record<Locale, YuraMemorySettingsCopy> = {
  ko: {
    memoryTitle: "유라 기억",
    memoryBody: "유라가 지난 대화를 짧게 요약해 두고 다음 답에 참고해요. 요약은 본인만 보고 지울 수 있어요. 끄면 새 요약을 만들지 않고, 이미 있는 요약은 지워지지 않지만 답에는 쓰지 않아요. 다시 켜면 이어서 써요",
    stateOn: "켜짐",
    stateOff: "꺼짐",
    managerNote: "손님 메시지 관리 권한이 있는 사람만 바꿀 수 있어요",
    onToast: "유라 기억을 켰어요",
    offToast: "유라 기억을 껐어요",
    rowChats: "유라 질문",
    rowMemories: "유라 기억 요약",
  },
  ja: {
    memoryTitle: "ユラの記憶",
    memoryBody: "ユラが過去の会話を短く要約し、次の回答の参考にします。要約は本人だけが確認・削除できます。オフにすると新しい要約は作られず、既存の要約は削除されずに残りますが、回答には使われません。オンに戻すと再び使われます",
    stateOn: "オン",
    stateOff: "オフ",
    managerNote: "変更できるのはゲストメッセージの管理権限がある人のみです",
    onToast: "ユラの記憶をオンにしました",
    offToast: "ユラの記憶をオフにしました",
    rowChats: "ユラへの質問",
    rowMemories: "ユラの記憶の要約",
  },
  en: {
    memoryTitle: "Yura memory",
    memoryBody: "Yura keeps a short summary of past chats and uses it in later answers. Only the person who chatted can see or delete their summaries. When off, no new summaries are made; existing ones are kept but not used in answers. Turn it back on to use them again",
    stateOn: "On",
    stateOff: "Off",
    managerNote: "Only people who can manage guest messages can change this",
    onToast: "Yura memory turned on",
    offToast: "Yura memory turned off",
    rowChats: "Questions to Yura",
    rowMemories: "Yura memory summaries",
  },
};

export function getYuraMemorySettingsCopy(locale: Locale): YuraMemorySettingsCopy {
  return COPY[locale] ?? COPY.ko;
}
