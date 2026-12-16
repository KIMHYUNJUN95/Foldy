import { describe, expect, it, vi } from "vitest";
import { KB_SUGGESTION_TIMEOUT_MS, kbSheetAnswer, kbSheetPayload, kbSheetResultKey, kbSuggestionWithin } from "../handoff-view";
import { getDictionary, locales } from "@/lib/i18n";

describe("보내고 닫기 뒤 「지식베이스에 넣을까요」(묶음 E0)", () => {
  it("결과 → 토스트 키: 새로 만듦 · 이미 대기 · 안 닫힘 · 답장 없음 · 그 밖은 실패", () => {
    expect(kbSheetResultKey({ ok: true, created: true })).toBe("created");
    expect(kbSheetResultKey({ ok: true, created: false })).toBe("already");
    expect(kbSheetResultKey({ ok: false, error: "not_closed" })).toBe("notClosed");
    expect(kbSheetResultKey({ ok: false, error: "no_reply" })).toBe("noReply");
    expect(kbSheetResultKey({ ok: false, error: "forbidden" })).toBe("failed");
    expect(kbSheetResultKey({ ok: false, error: "secret_like" })).toBe("failed");
  });

  it("글이 있는 답장만 시트를 띄운다(사진만 · 빈 글은 안 띄움)", () => {
    expect(kbSheetAnswer("  체크인은 15시예요 ")).toBe("체크인은 15시예요");
    expect(kbSheetAnswer("   ")).toBeNull();
    expect(kbSheetAnswer(null)).toBeNull();
  });

  it("시트 문구는 ko · ja · en 모두 있고, 결과 키마다 토스트 문구가 있다", () => {
    for (const locale of locales) {
      const sheet = getDictionary(locale).handoffs.kbSheet;
      for (const key of ["title", "body", "send", "skip", "footnote", "created", "already", "notClosed", "noReply", "failed", "loading", "scopeLabel", "scopeRoom", "scopeBuilding", "scopeOrg", "scopeOrgHint", "topicLabel", "topicUnknown", "topicFromEvidence", "topicFromKeyword"] as const) {
        expect(sheet[key].length, `${locale}.${key}`).toBeGreaterThan(0);
      }
    }
    expect(getDictionary("ko").handoffs.kbSheet.title).toBe("보낸 답을 지식베이스에 넣을까요");
  });

  it("보내는 답은 늘 보낸 원문 — 추천을 못 받으면 범위 · 주제 없이, 「모름」은 null", () => {
    expect(kbSheetPayload("h1", "원문 1234", null)).toEqual({ handoffId: "h1", answer: "원문 1234" });
    expect(kbSheetPayload("h1", "원문 1234", { scope: "room", topicKey: "wifi" })).toEqual({
      handoffId: "h1",
      answer: "원문 1234",
      scope: "room",
      topicKey: "wifi",
    });
    expect(kbSheetPayload("h1", "원문 1234", { scope: "building", topicKey: "" })).toMatchObject({ scope: "building", topicKey: null });
  });

  it("추천이 늦으면(약 6초) null — 예전 시트로, 늦게 온 응답 · 던짐도 null", async () => {
    vi.useFakeTimers();
    try {
      expect(KB_SUGGESTION_TIMEOUT_MS).toBe(6000);
      const hang = kbSuggestionWithin(new Promise<string>(() => {}));
      vi.advanceTimersByTime(6000);
      await expect(hang).resolves.toBeNull();
      await expect(kbSuggestionWithin(Promise.resolve("ok"))).resolves.toBe("ok");
      await expect(kbSuggestionWithin(Promise.reject(new Error("net")))).resolves.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
