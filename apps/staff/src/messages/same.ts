// 값이 같으면 보던 객체를 그대로 둔다 — 목록 줄 · 말풍선이 다시 그려지지 않게.

export function sameValue(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

export function keepIfSame<T>(prev: T | undefined, next: T): T {
  return prev !== undefined && sameValue(prev, next) ? prev : next;
}
