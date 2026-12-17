import { describe, expect, it, vi } from "vitest";
import { consentNoteIds, runAutoTranslate, type TranslationState } from "../translation-model";

const consent = (manual = false): TranslationState => ({ status: "error", errorKey: "translation_consent", manual });

describe("자동 번역 순서", () => {
  it("동의를 거둔 줄을 만나도 뒤에 저장된 번역을 계속 찾는다", async () => {
    const translate = vi.fn(async (id: string) => (id === "a" ? "translation_consent" : null));
    await runAutoTranslate(["a", "b", "c"], translate, () => false);
    expect(translate.mock.calls.map(([id]) => id)).toEqual(["a", "b", "c"]);
  });
  it.each(["translation_budget", "failed"])("%s 는 거기서 멈춘다", async (errorKey) => {
    const translate = vi.fn(async () => errorKey);
    await runAutoTranslate(["a", "b"], translate, () => false);
    expect(translate).toHaveBeenCalledTimes(1);
  });
  it("화면을 떠나거나 자동을 끄면 멈춘다", async () => {
    let cancelled = false;
    const translate = vi.fn(async () => {
      cancelled = true;
      return null;
    });
    await runAutoTranslate(["a", "b"], translate, () => cancelled);
    expect(translate).toHaveBeenCalledTimes(1);
  });
});

describe("동의 안내는 줄마다 되풀이하지 않는다", () => {
  it("자동으로 막힌 줄은 마지막 줄에만(대화는 맨 아래에서 열린다), 직접 누른 줄에는 늘 보인다", () => {
    const shown = consentNoteIds(["a", "b", "c"], (id) => consent(id === "a"));
    expect([...shown]).toEqual(["a", "c"]);
  });
  it("다른 까닭으로 실패한 줄 · 번역된 줄은 세지 않는다", () => {
    const states: Record<string, TranslationState> = {
      a: { status: "ok", text: "t" },
      b: { status: "error", errorKey: "failed", manual: false },
      c: consent(),
    };
    expect([...consentNoteIds(["a", "b", "c", "d"], (id) => states[id])]).toEqual(["c"]);
  });
});
