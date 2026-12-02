import type { Dictionary } from "@/lib/i18n";

/**
 * `?error=` 코드 → 화면 문구. 사전에 없는 값(예: Supabase 영어 원문)은 「잠시 뒤 다시」 류 일반 문구로 — 원문을 보이지 않는다.
 * `retryMinutes` 는 시도 제한 오류의 「N분 뒤」 자리(`{minutes}`)를 채운다.
 */
export function resolveAuthErrorMessage(
  rawError: string | undefined,
  dictionary: Dictionary,
  retryMinutes?: string,
) {
  if (!rawError) {
    return null;
  }

  const normalized = rawError.trim().toLowerCase();

  if (
    normalized.includes("rate limit") ||
    normalized.includes("security purposes")
  ) {
    return dictionary.auth.errors.rate_limit;
  }

  const message = dictionary.auth.errors[rawError] ?? dictionary.auth.errors.generic;
  const minutes = Number.parseInt(retryMinutes ?? "", 10);
  if (!message.includes("{minutes}")) return message;
  return message.replace("{minutes}", String(Number.isFinite(minutes) && minutes > 0 ? Math.min(minutes, 60) : 10));
}
