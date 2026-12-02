import { describe, expect, it } from "vitest";
import { resolveAuthErrorMessage } from "@/lib/auth-errors";
import { getDictionary } from "@/lib/i18n";

// Access Token 훅(202612020005 ⑥)이 잠긴 계정에 돌려주는 `account_locked` — 세 언어 모두 일반 오류가 아닌 잠김 문구로.
describe("account_locked 오류 문구", () => {
  it.each(["ko", "ja", "en"] as const)("%s", (locale) => {
    const dictionary = getDictionary(locale);
    const message = resolveAuthErrorMessage("account_locked", dictionary);
    expect(message).toBe(dictionary.auth.errors.account_locked);
    expect(message).not.toBe(dictionary.auth.errors.generic);
  });
});
