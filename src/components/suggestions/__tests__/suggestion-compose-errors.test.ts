import { describe, expect, it } from "vitest";

import { getDictionary, locales } from "@/lib/i18n";
import { exceedsSuggestionLimit, STAFF_SUGGESTION_TITLE_MAX } from "@/lib/suggestions";
import {
  firstInvalidField,
  splitServerError,
  validateCompose,
} from "../suggestion-compose-errors";

describe("validateCompose", () => {
  it("빈 칸마다 그 칸의 오류를 건다", () => {
    expect(validateCompose({ hasRecipient: false, title: " ", body: "" })).toEqual({
      recipient: "missing_recipient",
      title: "missing_title",
      body: "missing_body",
    });
  });

  it("다 채우면 오류가 없다", () => {
    expect(validateCompose({ hasRecipient: true, title: "제목", body: "본문" })).toEqual({});
  });
});

describe("firstInvalidField", () => {
  it("화면 위에서부터 첫 오류 칸", () => {
    expect(firstInvalidField({ body: "missing_body", title: "missing_title" })).toBe("title");
    expect(firstInvalidField({ photos: "too_many_photos", recipient: "missing_recipient" })).toBe(
      "recipient",
    );
    expect(firstInvalidField({})).toBeNull();
  });
});

describe("splitServerError", () => {
  it("칸에 묶인 서버 오류는 그 칸으로", () => {
    expect(splitServerError("invalid_recipient")).toEqual({
      fields: { recipient: "invalid_recipient" },
      form: null,
    });
    expect(splitServerError("missing_body")).toEqual({ fields: { body: "missing_body" }, form: null });
  });

  it("칸에 묶이지 않는 오류 · 모르는 값은 보내기 근처 한 줄", () => {
    expect(splitServerError("upload_failed")).toEqual({ fields: {}, form: "upload_failed" });
    expect(splitServerError("whatever")).toEqual({ fields: {}, form: "save_failed" });
    expect(splitServerError("__proto__")).toEqual({ fields: {}, form: "save_failed" });
  });

  it("사진 종류 · 크기 오류는 사진 칸, 잠김 · 글자 수 초과는 보내기 근처 한 줄(2026-12-02)", () => {
    expect(splitServerError("unsupported_photo")).toEqual({ fields: { photos: "unsupported_photo" }, form: null });
    expect(splitServerError("photo_too_large")).toEqual({ fields: { photos: "photo_too_large" }, form: null });
    expect(splitServerError("locked")).toEqual({ fields: {}, form: "locked" });
    expect(splitServerError("too_long")).toEqual({ fields: {}, form: "too_long" });
  });

  it("없으면 오류도 없다", () => {
    expect(splitServerError(null)).toEqual({ fields: {}, form: null });
    expect(splitServerError("")).toEqual({ fields: {}, form: null });
  });
});

describe("제안함 쓰기 문구", () => {
  it.each(locales)("%s — 보내는 중 · 저장 중 · 참조 빼기 문구가 있다", (locale) => {
    const copy = getDictionary(locale).mobile.suggestions;
    expect(copy.sending).toMatch(/…$/);
    expect(copy.saving).toMatch(/…$/);
    expect(copy.removeReference).toContain("{name}");
  });

  it.each(locales)("%s — 짧은 오류 · 빈 상태 문구는 마침표로 끝나지 않는다", (locale) => {
    const copy = getDictionary(locale).mobile.suggestions;
    const short = [...Object.values(copy.errors), copy.empty, copy.noComments, copy.statusSheetSub];
    for (const text of short) expect(text).not.toMatch(/[.。]$/);
  });

  it("ko · ja 는 영어로 떨어지지 않는다", () => {
    const en = getDictionary("en").mobile.suggestions;
    for (const locale of ["ko", "ja"] as const) {
      const copy = getDictionary(locale).mobile.suggestions;
      expect(copy.sending).not.toBe(en.sending);
      expect(copy.saving).not.toBe(en.saving);
      expect(copy.removeReference).not.toBe(en.removeReference);
    }
  });

  it.each(locales)("%s — 새 오류 · 사진 문구가 모두 있다(2026-12-02)", (locale) => {
    const copy = getDictionary(locale).mobile.suggestions;
    for (const key of ["locked", "too_long", "unsupported_photo", "photo_too_large"] as const) {
      expect(copy.errors[key]).toBeTruthy();
    }
    expect(copy.attachPhoto).toBeTruthy();
    expect(copy.compressing).toMatch(/…$/);
    expect(copy.photoClose).toBeTruthy();
    expect(getDictionary(locale).bugs.photoClose).toBeTruthy();
  });
});

describe("exceedsSuggestionLimit", () => {
  it("입력 칸 maxLength 와 같은 UTF-16 길이로 센다 — 한도까지는 통과, 넘으면 막는다", () => {
    expect(exceedsSuggestionLimit("가".repeat(STAFF_SUGGESTION_TITLE_MAX), STAFF_SUGGESTION_TITLE_MAX)).toBe(false);
    expect(exceedsSuggestionLimit("가".repeat(STAFF_SUGGESTION_TITLE_MAX + 1), STAFF_SUGGESTION_TITLE_MAX)).toBe(true);
    // 그림 문자 한 개는 UTF-16 두 칸 — 입력 칸(maxLength)과 같게 센다.
    expect(exceedsSuggestionLimit("😀".repeat(STAFF_SUGGESTION_TITLE_MAX / 2), STAFF_SUGGESTION_TITLE_MAX)).toBe(false);
    expect(exceedsSuggestionLimit("😀".repeat(STAFF_SUGGESTION_TITLE_MAX / 2 + 1), STAFF_SUGGESTION_TITLE_MAX)).toBe(true);
  });
});
