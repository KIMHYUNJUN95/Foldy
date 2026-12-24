import { YURA_CORE_BUNDLE_KEY } from "./registry";
import type { YuraBundle, YuraBundleLevel, YuraRisk } from "./types";

/**
 * 회사 스위치의 규칙(Y5-0) — 문서 51c §6-2. 순수하다(DB 없음) — 실제 읽기는 `bundle-settings.ts`.
 *
 * - **줄이 없으면 등록부의 기본값**(`defaultLevel`). 새 회사는 표가 비어 있어도 바로 동작한다.
 * - **읽지 못하면: 읽기는 기본값으로, 쓰기는 닫는다.** 스위치를 못 읽었다고 손님에게 글이 나가면 안 된다
 *   (D11 기능 스위치의 「못 읽으면 켬」과 반대다 — 쓰기는 보안에 가깝다).
 * - 다른 묶음의 자료를 모으는 묶음(`combines`)은 읽지 못하면 닫는다 — 어느 묶음을 껐는지 모르는 채로 모으지 않는다. 원래 묶음들은 위 규칙 그대로다.
 * - 핵심 묶음은 끌 수 없다(유라 전체를 끄는 것은 회사 AI 스위치가 한다) — 줄이 `off` 여도 읽기로 본다.
 */

export const YURA_BUNDLE_LEVELS: readonly YuraBundleLevel[] = ["off", "read", "write", "high"];

/** 표에서 읽은 값. ok: false = 읽지 못함(표 없음 포함). */
export type YuraBundleLevelRead = { ok: true; levels: ReadonlyMap<string, YuraBundleLevel> } | { ok: false };

export function isYuraBundleLevel(value: unknown): value is YuraBundleLevel {
  return typeof value === "string" && (YURA_BUNDLE_LEVELS as readonly string[]).includes(value);
}

const rank = (level: YuraBundleLevel) => YURA_BUNDLE_LEVELS.indexOf(level);
const lower = (a: YuraBundleLevel, b: YuraBundleLevel): YuraBundleLevel => (rank(a) <= rank(b) ? a : b);

/** 이 값에서 그 위험의 도구를 쓸 수 있는가: 읽기 = read 부터 · 낮음 · 중간 = write 부터 · 높음 = high 만. */
export function yuraLevelAllows(level: YuraBundleLevel, risk: YuraRisk): boolean {
  const needed: YuraBundleLevel = risk === "read" ? "read" : risk === "high" ? "high" : "write";
  return rank(level) >= rank(needed);
}

/** 묶음마다의 최종 값. */
export function resolveYuraBundleLevels(bundles: readonly YuraBundle[], read: YuraBundleLevelRead): Map<string, YuraBundleLevel> {
  const out = new Map<string, YuraBundleLevel>();
  for (const bundle of bundles) {
    let level = read.ok ? (read.levels.get(bundle.key) ?? bundle.defaultLevel) : lower(bundle.defaultLevel, "read");
    if (bundle.combines && !read.ok) level = "off";
    if (bundle.key === YURA_CORE_BUNDLE_KEY && level === "off") level = "read";
    out.set(bundle.key, level);
  }
  return out;
}
