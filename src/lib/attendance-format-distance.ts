/** 범위 밖 실패 문구용 거리 — 1km 미만 「n m」, 그 이상 km (10km 미만 소수 한 자리, 천 단위 구분). */
export function formatAttendanceDistance(meters: number): string {
  const m = Math.max(0, Math.round(meters));
  if (m < 1000) return `${m}m`;
  const km = m / 1000;
  const text = new Intl.NumberFormat("en-US", { maximumFractionDigits: km < 10 ? 1 : 0 }).format(km);
  return `${text}km`;
}
