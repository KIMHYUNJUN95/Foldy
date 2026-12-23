"use client";

import { useEffect, useRef } from "react";

type TurnstileApi = {
  render: (el: HTMLElement, options: Record<string, unknown>) => string;
  remove: (id: string) => void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
let scriptPromise: Promise<void> | null = null;

function loadScript(): Promise<void> {
  if (window.turnstile) return Promise.resolve();
  if (!scriptPromise) {
    scriptPromise = new Promise((resolve, reject) => {
      const el = document.createElement("script");
      el.src = SCRIPT_SRC;
      el.async = true;
      el.onload = () => resolve();
      el.onerror = () => {
        scriptPromise = null;
        reject(new Error("turnstile script"));
      };
      document.head.appendChild(el);
    });
  }
  return scriptPromise;
}

/**
 * Cloudflare Turnstile 보안 문자. 같은 계정이 여러 번 틀린 뒤(`?captcha=1`)에만 스크립트를 불러온다.
 * 통과하면 위젯이 폼 안에 `cf-turnstile-response` 숨은 칸을 넣고, 서버(`verifyTurnstileToken`)가 확인한다.
 *
 * `onToken` 을 주면(직원 앱의 보안 문자 화면 `/auth/app-captcha`) 숨은 칸을 만들지 않고 토큰을 그 함수로만 넘긴다 — 토큰이 화면에
 * 남지 않는다. `onError` 는 불러오기 실패 · 확인 실패 · 시간 지남. 둘 다 안 주면 로그인 폼에서 쓰던 그대로다.
 */
export function TurnstileWidget({
  siteKey,
  lang,
  onToken,
  onError,
}: {
  siteKey: string;
  lang: string;
  onToken?: (token: string) => void;
  onError?: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // 부르는 쪽 함수가 바뀌어도 위젯을 다시 만들지 않는다 — 최신 함수만 기억한다.
  const onTokenRef = useRef(onToken);
  const onErrorRef = useRef(onError);
  useEffect(() => {
    onTokenRef.current = onToken;
    onErrorRef.current = onError;
  });
  const signals = Boolean(onToken);

  useEffect(() => {
    let widgetId: string | null = null;
    let cancelled = false;
    loadScript()
      .then(() => {
        if (cancelled || !ref.current || !window.turnstile) return;
        const fail = () => {
          if (!cancelled) onErrorRef.current?.();
        };
        widgetId = window.turnstile.render(ref.current, {
          sitekey: siteKey,
          language: lang || "auto",
          appearance: "always",
          size: "flexible",
          ...(signals
            ? {
                "response-field": false,
                callback: (token: string) => {
                  if (!cancelled) onTokenRef.current?.(token);
                },
                "error-callback": () => {
                  fail();
                  // true = 우리가 처리했다(위젯이 콘솔에 따로 던지지 않는다). 다시 시도는 위젯이 스스로 한다.
                  return true;
                },
                "expired-callback": fail,
                "timeout-callback": fail,
              }
            : null),
        });
      })
      .catch(() => {
        if (!cancelled) onErrorRef.current?.();
      });
    return () => {
      cancelled = true;
      if (widgetId && window.turnstile) window.turnstile.remove(widgetId);
    };
  }, [siteKey, lang, signals]);

  return <div ref={ref} className="aw-captcha" />;
}
