import "server-only";

/**
 * Cloudflare Turnstile(보안 문자) — 우리 서버가 직접 확인한다(Supabase Auth 의 captcha 설정은 켜지 않는다).
 * docs/engineering/05-rls-permissions.md 「로그인 계정 잠금 · 보안 문자 · 공개 입구 IP 제한(2026-12-02)」
 *
 * 개발(NODE_ENV ≠ production)에서 키가 없으면 Cloudflare 의 「항상 통과」 시험 키를 쓴다. 운영에서 비밀 키가 없으면 통과시키지
 * 않는다(보안 문자가 필요한 단계에서만 막히므로 그 전 로그인은 그대로). Cloudflare 에 못 닿거나 늦으면 실패로 본다.
 */

const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const TEST_SITE_KEY = "1x00000000000000000000AA";
const TEST_SECRET_KEY = "1x0000000000000000000000000000000AA";
const VERIFY_TIMEOUT_MS = 5000;

const isProduction = () => process.env.NODE_ENV === "production";

export function turnstileSiteKey(): string | null {
  return process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() || (isProduction() ? null : TEST_SITE_KEY);
}

function turnstileSecret(): string | null {
  return process.env.TURNSTILE_SECRET_KEY?.trim() || (isProduction() ? null : TEST_SECRET_KEY);
}

export async function verifyTurnstileToken(token: string | null | undefined, ip: string | null): Promise<boolean> {
  if (!token) return false;
  const secret = turnstileSecret();
  if (!secret) {
    console.error("[turnstile] TURNSTILE_SECRET_KEY missing");
    return false;
  }

  const body = new URLSearchParams({ secret, response: token });
  if (ip) body.set("remoteip", ip);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), VERIFY_TIMEOUT_MS);
  try {
    const res = await fetch(SITEVERIFY_URL, { method: "POST", body, signal: controller.signal, cache: "no-store" });
    if (!res.ok) {
      console.error("[turnstile] siteverify status", res.status);
      return false;
    }
    const json = (await res.json()) as { success?: unknown; "error-codes"?: unknown };
    if (json.success !== true) console.warn("[turnstile] rejected", json["error-codes"]);
    return json.success === true;
  } catch (error) {
    console.error("[turnstile] siteverify failed", error instanceof Error ? error.name : "error");
    return false;
  } finally {
    clearTimeout(timer);
  }
}
