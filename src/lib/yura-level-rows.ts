import type { YuraBundleChoice } from "@/lib/ai-yura/tools/bundle-levels";
import { YURA_LEVEL_ROW_KEYS, YURA_LEVEL_ROWS, type YuraLevelRowKey } from "@/lib/ai-yura/tools/bundle-rows";
import type { YuraBundleLevel } from "@/lib/ai-yura/tools/types";

/** 설정 「유라가 할 수 있는 일」의 줄 — 서버가 준 묶음을 줄로 모은다. 줄 ↔ 묶음 표는 `ai-yura/tools/bundle-rows.ts`. 문서 51b §11-5. */

const ORDER: readonly YuraBundleLevel[] = ["off", "read", "write", "high"];
const rank = (level: YuraBundleLevel) => ORDER.indexOf(level);

export type YuraLevelRow = {
  key: YuraLevelRowKey;
  /** 저장할 때 보내는 묶음 — 서버가 준 것만(꺼진 기능의 묶음을 보내면 서버가 거절한다). */
  keys: string[];
  /** 줄의 값 = 묶음 가운데 가장 높은 단계. 유라가 할 수 있는 일을 실제보다 적게 말하지 않는다. */
  level: YuraBundleLevel;
  /** 고를 수 있는 단계 — 묶음 가운데 하나라도 할 수 있으면 나온다. */
  levels: YuraBundleLevel[];
  /** 묶음들이 줄의 값과 어긋나 있다 — 「일부만 조회」로 보인다. */
  mixed: boolean;
};

/** 그 단계를 골랐을 때 이 묶음이 실제로 갖는 단계(서버 `clampYuraLevel` 과 같은 규칙). */
const clamp = (bundle: YuraBundleChoice, level: YuraBundleLevel) => bundle.levels.filter((item) => rank(item) <= rank(level)).at(-1) ?? "read";

export function yuraLevelRows(bundles: readonly YuraBundleChoice[]): YuraLevelRow[] {
  return YURA_LEVEL_ROW_KEYS.flatMap((key) => {
    const own: readonly string[] = YURA_LEVEL_ROWS[key];
    const mine = bundles.filter((bundle) => own.includes(bundle.key));
    if (mine.length === 0) return [];
    const level = ORDER[Math.max(...mine.map((bundle) => rank(bundle.level)))];
    return [
      {
        key,
        keys: mine.map((bundle) => bundle.key),
        level,
        // 「중요 작업 포함」은 나가는 곳을 보여 주는 확인 창(Y7)이 생기기 전에는 고르게 하지 않는다 — 확인 없이 켜지지 않게.
        levels: ORDER.filter((item) => mine.some((bundle) => bundle.levels.includes(item)) && (item !== "high" || level === "high")),
        mixed: mine.some((bundle) => bundle.level !== clamp(bundle, level)),
      },
    ];
  });
}

/** 모바일 한 줄 요약용 — 값마다 줄 수(높은 단계부터, 섞인 줄은 따로, 0 은 뺀다). */
export function yuraLevelCounts(rows: readonly YuraLevelRow[]): Array<{ level: YuraBundleLevel; mixed: boolean; count: number }> {
  return [...ORDER].reverse().flatMap((level) =>
    [false, true].flatMap((mixed) => {
      const count = rows.filter((row) => row.level === level && row.mixed === mixed).length;
      return count > 0 ? [{ count, level, mixed }] : [];
    }),
  );
}
