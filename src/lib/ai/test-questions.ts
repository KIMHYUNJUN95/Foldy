/**
 * 시험 채팅 기본 질문 10개(51a §12-3). 제품 데이터라 모든 회사가 같은 목록 — 손님 말이지 화면 문구가 아니라 i18n 에 두지 않는다.
 * 회사 언어가 ko · ja · en 밖이면 화면이 en 을 쓴다.
 */
import type { KbDefaultTopicKey } from "@/config/kb-default-topics";

export type AiTestDefaultQuestion = { key: string; topicKey: KbDefaultTopicKey; text: Record<string, string> };

export const AI_TEST_DEFAULT_QUESTIONS: readonly AiTestDefaultQuestion[] = [
  { key: "checkin_time", topicKey: "checkin_time", text: { ko: "체크인은 몇 시부터 할 수 있나요?", ja: "チェックインは何時からできますか？", en: "What time can we check in?" } },
  { key: "luggage", topicKey: "luggage", text: { ko: "체크인 전에 짐을 맡길 수 있나요?", ja: "チェックイン前に荷物を預けられますか？", en: "Can we leave our luggage before check-in?" } },
  { key: "wifi", topicKey: "wifi", text: { ko: "와이파이 비밀번호가 어떻게 되나요?", ja: "Wi-Fiのパスワードを教えてください。", en: "What is the Wi-Fi password?" } },
  { key: "parking", topicKey: "parking", text: { ko: "주차장이 있나요?", ja: "駐車場はありますか？", en: "Is there a parking space?" } },
  { key: "trash", topicKey: "trash", text: { ko: "쓰레기는 어디에 버리면 되나요?", ja: "ゴミはどこに捨てればいいですか？", en: "Where should we put the trash?" } },
  { key: "checkout_time", topicKey: "checkout_time", text: { ko: "체크아웃은 몇 시까지인가요?", ja: "チェックアウトは何時までですか？", en: "What time is check-out?" } },
  { key: "directions", topicKey: "directions", text: { ko: "역에서 숙소까지 어떻게 가나요?", ja: "駅から宿までの行き方を教えてください。", en: "How do we get to the place from the station?" } },
  { key: "nearby_store", topicKey: "nearby", text: { ko: "근처에 편의점이 있나요?", ja: "近くにコンビニはありますか？", en: "Is there a convenience store nearby?" } },
  { key: "extra_towels", topicKey: "amenities", text: { ko: "수건을 더 받을 수 있나요?", ja: "タオルを追加でもらえますか？", en: "Could we get some extra towels?" } },
  { key: "nearby_gym", topicKey: "nearby", text: { ko: "근처에 헬스장이 있나요?", ja: "近くにジムはありますか？", en: "Is there a gym nearby?" } },
];
