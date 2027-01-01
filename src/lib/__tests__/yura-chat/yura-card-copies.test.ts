import { describe, expect, it } from "vitest";
import { DEMO } from "@/lib/__tests__/yura-actions/yura-action-harness";
import { YURA_BUNDLES } from "@/lib/ai-yura/tools/registry";
import type { YuraBundle } from "@/lib/ai-yura/tools/types";
import { YURA_CARD_COPIES, type YuraCardCopy } from "@/lib/yura-chat-i18n";

/** 등록된 쓰기 도구마다 확인 카드의 문구가 세 언어 다 있나. 문구 묶음의 이름(`card.copy`)은 도구 이름과 같게 쓴다. */
const LOCALES = ["ko", "ja", "en"] as const;
const filled = (value: unknown): boolean =>
  typeof value === "string" ? value.trim() !== "" : !!value && typeof value === "object" && Object.values(value).length > 0 && Object.values(value).every(filled);
const holes = (value: unknown) => [...new Set(JSON.stringify(value ?? "").match(/\{\w+\}/g) ?? [])].sort();

function missing(bundles: readonly YuraBundle[], copies: Partial<Record<string, Partial<Record<(typeof LOCALES)[number], Partial<YuraCardCopy>>>>>): string[] {
  const out: string[] = [];
  for (const tool of bundles.flatMap((bundle) => bundle.tools).filter((item) => item.write)) {
    const all = copies[tool.name];
    for (const locale of LOCALES) {
      const copy = all?.[locale];
      const at = `${tool.name}.${locale}`;
      if (!copy) {
        out.push(at);
        continue;
      }
      for (const key of ["title", "button", "busy", "done", "place", "words"] as const) if (!filled(copy[key])) out.push(`${at}.${key}`);
      // 몇 분인지는 틀이 안다 — 문구에 박지 않는다.
      if (copy.undoable !== undefined && !holes(copy.undoable).includes("{minutes}")) out.push(`${at}.undoable {minutes}`);
      const base = all?.ko;
      for (const key of new Set([...Object.keys(base ?? {}), ...Object.keys(copy)]) as Set<keyof YuraCardCopy>) if ((base?.[key] === undefined) !== (copy[key] === undefined)) out.push(`${at}.${key} ≠ ko`);
      for (const key of new Set([...Object.keys(base?.words ?? {}), ...Object.keys(copy.words ?? {})])) if (!filled(copy.words?.[key]) || !filled(base?.words?.[key])) out.push(`${at}.words.${key}`);
      if (locale === "ko" && /[\u4e00-\u9fff]/.test(JSON.stringify(copy))) out.push(`${at} 한자`);
    }
  }
  return out;
}

const COPY: YuraCardCopy = { busy: "b", button: "b", done: "d", place: "p", title: "t", words: { due: "due" } };
const demo = () => Object.fromEntries(DEMO.tools.map((tool) => [tool.name, { en: { ...COPY }, ja: { ...COPY }, ko: { ...COPY } }]));

describe("쓰기 도구의 카드 문구", () => {
  it("등록된 쓰기 도구마다 세 언어 문구 · 칸 이름 · 여는 화면이 있다", () => {
    expect(missing(YURA_BUNDLES, YURA_CARD_COPIES)).toEqual([]);
  });
  it("이 검사가 빠진 것을 정말 잡는다", () => {
    expect(missing([DEMO], {})).toHaveLength(9);
    expect(missing([DEMO], demo())).toEqual([]);
    const noPlace = { ...COPY, place: "" };
    expect(missing([DEMO], { ...demo(), demo_send: { en: COPY, ja: noPlace, ko: COPY } })).toContain("demo_send.ja.place");
    expect(missing([DEMO], { ...demo(), demo_send: { en: { ...COPY, words: {} }, ja: COPY, ko: COPY } })).toEqual(expect.arrayContaining(["demo_send.en.words", "demo_send.en.words.due"]));
    expect(missing([DEMO], { ...demo(), demo_send: { en: COPY, ja: COPY, ko: { ...COPY, title: "作成" } } })).toEqual(["demo_send.ko 한자"]);
    expect(missing([DEMO], { ...demo(), demo_send: { en: { ...COPY, undoable: "10 min" }, ja: { ...COPY, undoable: "{minutes}" }, ko: { ...COPY, undoable: "{minutes}분" } } })).toEqual(["demo_send.en.undoable {minutes}"]);
  });
});
