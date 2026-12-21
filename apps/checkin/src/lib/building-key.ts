// 건물 고정 링크 `/p/<키>` 와 예약 찾기(`/api/guest/claim`)가 받는 키 — 이 두 곳만 쓴다.
// 주소가 손님 링크 id(`public.buildings.guest_link_id`)로 바뀌면서 회사를 구분하게 될 때 이 표와 사전의 `buildings` 묶음을 같이 지운다(0-D ⑤ S3-3).
// 그 밖의 건물 판단(이름 맞추기 · 방 이름 · 열쇠함 · 동기화 · 화면 이름)은 회사별 건물 데이터를 읽는다 — lib/buildings.
export const BUILDING_KEYS: readonly string[] = [
  "arakicho_a",
  "arakicho_b",
  "kabukicho",
  "takadanobaba",
  "okubo_a",
  "okubo_b",
  "okubo_c",
  "sano",
  "stay_ari",
];

export function isBuildingKey(value: string): boolean {
  return BUILDING_KEYS.includes(value);
}
