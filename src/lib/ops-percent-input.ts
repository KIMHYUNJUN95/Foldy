/**
 * 모바일 가격 시트의 「직접 %」 입력칸 — **순수 모듈**.
 *
 * 도메인 계약: docs/product/33-calendar-write-features.md 「모바일 % 직접 입력」
 *
 * 칸에 보이는 글자는 **사람이 친 그대로**여야 한다. 예전에는 값이 프리셋(±5 · 10 · 20 · 30)과 같으면 칸을 비워서,
 * 「50」을 치면 「5」에서 비워지고 「0」만 남았다(2026-12-22).
 */

export type PercentField = {
  /** 칸에 보일 글자 — `-` 하나만 남은 상태도 그대로 둔다. */
  text: string;
  /** 숫자가 아직 없으면 `null`. */
  percent: number | null;
};

/** 친 글자 → 칸 글자 · 값. 맨 앞 `-` 하나와 숫자만 남기고 앞의 0 은 뗀다. */
export function parsePercentField(raw: string): PercentField {
  const sign = /^\s*[-−]/.test(raw) ? "-" : "";
  const digits = raw.replace(/\D/g, "").replace(/^0+(?=\d)/, "");
  if (!digits) return { percent: null, text: sign };
  const amount = Number(digits);
  return { percent: sign && amount !== 0 ? -amount : amount, text: `${sign}${digits}` };
}

/** 「±」 단추 — 부호만 뒤집는다. 빈 칸이면 `-` 를 넣어 두고 숫자를 기다린다(아이폰 숫자 키패드에는 `-` 가 없다). */
export function togglePercentSign(text: string): PercentField {
  return parsePercentField(/^\s*[-−]/.test(text) ? text.replace(/[-−]/, "") : `-${text}`);
}

/**
 * 칸 · 프리셋 단추에 무엇을 보일지. **값이 프리셋과 같은지가 아니라 어떻게 넣었는지**(`typed`)로 가른다 — 「50」을 치는 중의
 * 「5」가 프리셋으로 취급되면 칸이 비워진다.
 */
export function percentView(args: {
  /** % 로 조정 중이면 그 값, 금액 입력이거나 입력 전이면 `null`. */
  percent: number | null;
  text: string;
  typed: boolean;
}): { activePreset: number | null; fieldOn: boolean; fieldText: string } {
  const fromPreset = args.percent !== null && !args.typed;
  return {
    activePreset: fromPreset ? args.percent : null,
    fieldOn: args.percent !== null && args.typed,
    fieldText: fromPreset ? "" : args.text,
  };
}
