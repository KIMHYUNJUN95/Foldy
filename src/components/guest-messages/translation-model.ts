import type { GuestMessageErrorKey } from "@/actions/guest-messages";

/** 손님 말 번역의 화면 상태 — 순서 · 안내 판정만(그리기는 gm-parts). */
export type TranslationState =
  | { status: "loading" }
  | { status: "ok"; text: string }
  /** `manual` — 직원이 그 줄의 「번역」을 직접 누른 것. */
  | { status: "error"; errorKey: GuestMessageErrorKey; manual: boolean };

/**
 * 「번역해서 보기」 — 한 번에 하나씩(한도를 한꺼번에 잡지 않게). 한도 소진 · 오류는 거기서 멈춘다.
 * 동의를 거둔 회사는 계속한다: 새 번역만 막히고, 뒤쪽 말의 저장된 번역은 서버가 DeepL 없이 돌려준다.
 */
export async function runAutoTranslate(
  ids: readonly string[],
  translate: (id: string) => Promise<string | null>,
  cancelled: () => boolean,
): Promise<void> {
  for (const id of ids) {
    if (cancelled()) return;
    const errorKey = await translate(id);
    if (errorKey && errorKey !== "translation_consent") return;
  }
}

/** 동의 안내를 보일 줄 — 자동으로 막힌 것은 마지막 줄에만(대화는 맨 아래에서 열린다), 직접 누른 줄에는 늘. */
export function consentNoteIds(ids: readonly string[], stateOf: (id: string) => TranslationState | undefined): Set<string> {
  const shown = new Set<string>();
  let lastAuto: string | null = null;
  for (const id of ids) {
    const state = stateOf(id);
    if (state?.status !== "error" || state.errorKey !== "translation_consent") continue;
    if (state.manual) shown.add(id);
    else lastAuto = id;
  }
  if (lastAuto) shown.add(lastAuto);
  return shown;
}
