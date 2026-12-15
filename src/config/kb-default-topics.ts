/**
 * 지식베이스 플랫폼 기본 주제 키 — 모든 회사 공통(빈 회사도 같은 목록). 표시 이름은 i18n `guestMessages.aiState.topics`.
 * 회사가 붙인 이름(`knowledge_topics_custom.name`)이 있으면 그것이 먼저다. 액션 · DB 에는 키만 오간다.
 */
export const KB_DEFAULT_TOPIC_KEYS = [
  "checkin_time",
  "checkout_time",
  "early_checkin",
  "late_checkout",
  "check_in_method",
  "luggage",
  "address",
  "directions",
  "parking",
  "wifi",
  "amenities",
  "house_rules",
  "pet_policy",
  "smoking",
  "noise",
  "trash",
  "laundry",
  "kitchen",
  "extra_bed",
  "cancellation",
] as const;

export type KbDefaultTopicKey = (typeof KB_DEFAULT_TOPIC_KEYS)[number];
