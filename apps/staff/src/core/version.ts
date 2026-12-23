// 앱 판 비교 — `/me` 의 minimumClientVersion 보다 낮으면 업데이트 안내.
import { STAFF_APP_UA_TAG } from './contract';

const VERSION_RE = /^(\d{1,4})\.(\d{1,4})\.(\d{1,4})$/;

export function parseVersion(value: unknown): [number, number, number] | null {
  if (typeof value !== 'string') return null;
  const match = VERSION_RE.exec(value.trim());
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

/** 지금 판이 최소 판보다 낮은가. 어느 쪽이든 읽지 못하면 막지 않는다(잘못된 값으로 모두를 잠그지 않게). */
export function isBelowMinimum(current: unknown, minimum: unknown): boolean {
  const a = parseVersion(current);
  const b = parseVersion(minimum);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] < b[i];
  }
  return false;
}

/** 웹 화면 UA 표시 · 클라이언트 헤더에 쓸 판. 형식이 다르면 0.0.0. */
export function safeVersion(value: unknown): string {
  const parsed = parseVersion(value);
  return parsed ? parsed.join('.') : '0.0.0';
}

/**
 * 웹 화면 UA 에 붙이는 표시 `FoldyStaff/x.y.z`. 웹은 숫자 세 덩어리일 때만 앱 모드로 그린다 —
 * `1.0.0-rc.1` 같은 값을 그대로 붙이면 웹 탭 바가 다시 나온다. 그래서 항상 `safeVersion` 을 거친다.
 */
export function userAgentTag(version: unknown): string {
  return `${STAFF_APP_UA_TAG}/${safeVersion(version)}`;
}
