import type { Locale } from "@/lib/i18n";

type Terms = readonly [string, string, string, string, string];

/**
 * 자동 발송 동의(`auto_send_terms`) 전문 5줄 — docs/product/51d. 자동 응답의 동의 창과 설정 › AI 가 같은 글을 쓴다.
 * 글을 바꾸면 `AI_CONSENT_VERSIONS.auto_send_terms` 판도 올린다(다시 동의 버튼부터 — 51d §5-8).
 */
export const autoSendTerms: Record<Locale, Terms> = {
  ko: [
    "켠 주제에만, 승인한 답변과 숙소 정보로 답해요",
    "고객에게 자동 답장이라고 먼저 알려요",
    "환불 · 안전 · 의료 같은 주제는 직원에게 넘겨요",
    "AI 답에는 틀린 내용이 있을 수 있고, 보낸 답의 책임은 회사에 있어요",
    "동의를 거두면 자동 발송이 바로 멈춰요",
  ],
  ja: [
    "オンにしたトピックだけに、承認済みの回答と施設情報をもとに返信します",
    "自動返信であることを最初にゲストへ知らせます",
    "返金・安全・医療などのトピックはスタッフに引き継ぎます",
    "AIの回答には誤りが含まれることがあり、送信した回答の責任は会社にあります",
    "同意を取り消すと、自動送信はすぐに停止します",
  ],
  en: [
    "AI replies only on topics you turn on, using approved answers and property info",
    "Guests are told first that it's an automatic reply",
    "Topics such as refunds, safety and medical issues go to staff",
    "AI replies can contain mistakes, and your company is responsible for the replies it sends",
    "Withdrawing consent stops automatic sending right away",
  ],
};

/** 설정 › AI 는 「손님」이라고 부른다(한국어만 다르다). */
export const autoSendTermsForSettings: Record<Locale, Terms> = {
  ...autoSendTerms,
  ko: autoSendTerms.ko.map((line) => line.replace("고객", "손님")) as unknown as Terms,
};
