import { cookies, headers } from "next/headers";
import { getDictionary, resolvePreSessionLocale, type Locale } from "@/lib/i18n";
import { turnstileSiteKey } from "@/lib/turnstile";
import { AppCaptcha } from "./app-captcha";

/**
 * 직원 앱(React Native)의 보안 문자 화면 — 보안 문자 하나만 있다. 로그인 API 가 `captcha_required` 를 주면 앱이 이 화면을 띄우고,
 * 통과하면 화면이 앱에 `captcha` 신호(토큰)를 보낸다. 토큰은 신호로만 나간다 — 주소 · 쿠키 · 저장소 · 서버에 남기지 않는다.
 *
 * 공개 화면이다(로그인 전에 본다). 로그인해 있어도, 서비스 점검 중이어도 그대로 열린다(`/auth/*` 는 점검 면제) — 세션을 읽지도 바꾸지도
 * 않는다. 언어는 `?lang=` → 쿠키 → Accept-Language. 도메인 계약: docs/product/16-mobile-navigation.md 「직원 앱(React Native) 안 웹 화면」.
 */
export const dynamic = "force-dynamic";

export default async function AppCaptchaPage({ searchParams }: { searchParams: Promise<{ lang?: string | string[] }> }) {
  const [params, cookieStore, headerStore] = await Promise.all([searchParams, cookies(), headers()]);
  const locale: Locale = resolvePreSessionLocale({
    query: typeof params.lang === "string" ? params.lang : null,
    cookie: cookieStore.get("stayops_locale")?.value,
    acceptLanguage: headerStore.get("accept-language"),
  });
  const t = getDictionary(locale).auth;

  return (
    <AppCaptcha
      copy={{
        done: t.email.appCaptchaDone,
        failed: t.errors.captcha_failed,
        prompt: t.email.captchaPrompt,
        unavailable: t.email.appCaptchaUnavailable,
      }}
      lang={locale}
      siteKey={turnstileSiteKey()}
    />
  );
}
