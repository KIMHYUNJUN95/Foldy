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
 */
export function TurnstileWidget({ siteKey, lang }: { siteKey: string; lang: string }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let widgetId: string | null = null;
    let cancelled = false;
    loadScript()
      .then(() => {
        if (cancelled || !ref.current || !window.turnstile) return;
        widgetId = window.turnstile.render(ref.current, {
          sitekey: siteKey,
          language: lang || "auto",
          appearance: "always",
          size: "flexible",
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      if (widgetId && window.turnstile) window.turnstile.remove(widgetId);
    };
  }, [siteKey, lang]);

  return <div ref={ref} className="aw-captcha" />;
}
