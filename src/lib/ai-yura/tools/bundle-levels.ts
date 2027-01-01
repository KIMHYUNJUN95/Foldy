import { YURA_LEVEL_ROW_KEYS, YURA_LEVEL_ROWS, yuraLevelRowOf } from "./bundle-rows";
import { YURA_CORE_BUNDLE_KEY } from "./registry";
import type { YuraBundle, YuraBundleLevel, YuraOutside, YuraRisk } from "./types";

/**
 * 회사 스위치의 규칙(Y5-0) — 문서 51c §6-2. 순수하다(DB 없음) — 실제 읽기는 `bundle-settings.ts`.
 *
 * - **줄이 없으면 등록부의 기본값**(`defaultLevel`). 새 회사는 표가 비어 있어도 바로 동작한다.
 * - 단, **끈 줄은 꺼진 채로 있다**: 설정의 같은 줄(`bundle-rows.ts`)에 저장된 묶음이 있고 그것이 모두 `off` 면, 저장값이 없는 묶음도 `off` 다 —
 *   꺼 둔 기능을 나중에 켜거나 새 묶음이 배포돼도 저절로 열리지 않는다.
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

/** 이 묶음에서 고를 수 있는 단계 — 그 단계에서 새로 열릴 도구가 있을 때만 보인다(핵심은 끌 수 없다). 화면 · 저장이 같이 쓴다. */
export function yuraSelectableLevels(bundle: YuraBundle): YuraBundleLevel[] {
  const opens = (level: YuraBundleLevel) => bundle.tools.some((tool) => (tool.risk === "high" ? level === "high" : tool.risk !== "read" && level === "write"));
  return YURA_BUNDLE_LEVELS.filter((level) => level === "read" || (level === "off" ? bundle.key !== YURA_CORE_BUNDLE_KEY : opens(level)));
}

/** 고른 단계를 이 묶음이 할 수 있는 데까지 낮춘다(여러 묶음을 한 줄로 고르는 화면용). */
export const clampYuraLevel = (bundle: YuraBundle, level: YuraBundleLevel): YuraBundleLevel =>
  yuraSelectableLevels(bundle).filter((item) => rank(item) <= rank(level)).at(-1) ?? "read";

/** 설정 화면의 묶음 하나. `changes` = 이 묶음이 바꿀 수 있는 일(「포함되는 일」 안내용). */
export type YuraBundleChoice = { key: string; level: YuraBundleLevel; levels: YuraBundleLevel[]; changes: Array<{ tool: string; risk: Exclude<YuraRisk, "read">; outside: YuraOutside }> };
export const yuraBundleChoice = (bundle: YuraBundle, level: YuraBundleLevel): YuraBundleChoice => ({
  changes: bundle.tools.flatMap(({ name, outside, risk }) => (risk === "read" ? [] : [{ outside, risk, tool: name }])),
  key: bundle.key,
  level: clampYuraLevel(bundle, level),
  levels: yuraSelectableLevels(bundle),
});

/** 저장된 묶음이 있고 모두 `off` 인 줄의 묶음들. */
function closedRowBundles(levels: ReadonlyMap<string, YuraBundleLevel>): Set<string> {
  const closed = new Set<string>();
  for (const row of YURA_LEVEL_ROW_KEYS) {
    const stored = YURA_LEVEL_ROWS[row].flatMap((key) => levels.get(key) ?? []);
    if (stored.length > 0 && stored.every((level) => level === "off")) for (const key of YURA_LEVEL_ROWS[row]) closed.add(key);
  }
  return closed;
}

/** 묶음마다의 최종 값 — 답변 · 제안 · 카드 실행 · 설정이 모두 이 판정을 쓴다. */
export function resolveYuraBundleLevels(bundles: readonly YuraBundle[], read: YuraBundleLevelRead): Map<string, YuraBundleLevel> {
  const out = new Map<string, YuraBundleLevel>();
  const closed = read.ok ? closedRowBundles(read.levels) : null;
  for (const bundle of bundles) {
    let level = read.ok ? (read.levels.get(bundle.key) ?? (closed?.has(bundle.key) ? "off" : bundle.defaultLevel)) : lower(bundle.defaultLevel, "read");
    if (bundle.combines && !read.ok) level = "off";
    if (bundle.key === YURA_CORE_BUNDLE_KEY && level === "off") level = "read";
    out.set(bundle.key, level);
  }
  return out;
}

/**
 * 한 줄에서 단계를 골랐을 때 저장할 것과 활동 이력에 남길 것.
 * `changes` = 실제로 달라지는 묶음만(저장된 값과 견준다 — 화면은 할 수 있는 단계까지 낮춰 보인다). `saves` 에는 둘이 더 들어간다:
 * - 저장값 없이 이미 꺼져 있던 묶음도 「사용 안 함」을 고르면 `off` 로 적어 둔다(줄을 껐다는 표시).
 * - 줄의 보이는 묶음을 모두 껐으면, 회사에서 기능이 꺼져 화면에 없는 묶음의 예전 값도 `off` 로 — 그 기능을 다시 켤 때 예전 값으로 열리지 않게.
 *   보이는 묶음이 모두 켜져 있으면 거꾸로 화면에 없는 묶음에 남은 `off` 를 푼다(기본값까지만 — 보이지 않는 것을 고른 단계만큼 높이 열지 않는다).
 */
export function planYuraLevelSave(input: {
  bundles: readonly YuraBundle[];
  /** 설정에 보이는 묶음과, 그 가운데 고른 것. */
  visible: readonly YuraBundle[];
  chosen: readonly YuraBundle[];
  level: YuraBundleLevel;
  stored: ReadonlyMap<string, YuraBundleLevel>;
}): { saves: Array<{ key: string; level: YuraBundleLevel }>; changes: Array<{ key: string; before: YuraBundleLevel; after: YuraBundleLevel }> } {
  const { bundles, chosen, level, stored, visible } = input;
  const now = resolveYuraBundleLevels(bundles, { levels: stored, ok: true });
  const next = new Map(chosen.map((bundle) => [bundle.key, clampYuraLevel(bundle, level)]));
  for (const row of new Set(chosen.map((bundle) => yuraLevelRowOf(bundle.key)))) {
    if (row === null) continue;
    const inRow = bundles.filter((bundle) => yuraLevelRowOf(bundle.key) === row);
    const shown = inRow.filter((bundle) => visible.includes(bundle)).map((bundle) => next.get(bundle.key) ?? now.get(bundle.key));
    const closing = shown.every((item) => item === "off");
    if (!closing && shown.includes("off")) continue;
    for (const bundle of inRow) {
      const old = stored.get(bundle.key);
      if (visible.includes(bundle) || old === undefined || (old === "off") === closing) continue;
      next.set(bundle.key, closing ? "off" : lower(bundle.defaultLevel, clampYuraLevel(bundle, level)));
    }
  }
  const items = [...next].map(([key, after]) => ({ after, before: now.get(key) ?? "off", key }));
  return {
    changes: items.filter((item) => item.before !== item.after),
    saves: items.filter((item) => item.before !== item.after || (item.after === "off" && !stored.has(item.key))).map(({ after, key }) => ({ key, level: after })),
  };
}
