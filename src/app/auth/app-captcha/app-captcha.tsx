"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { TurnstileWidget } from "@/app/auth/login/turnstile-widget";
import { postStaffWebMessage } from "@/lib/staff-app";

type Copy = { done: string; failed: string; prompt: string; unavailable: string };

/**
 * 보안 문자만 있는 화면(직원 앱 전용). 통과 → `captcha` 신호, 실패 · 시간 지남 · 불러오기 실패 → `captcha-error` 신호.
 * 토큰은 신호에만 싣고 상태 · DOM · 저장소에 두지 않는다. 받을 앱이 없으면(브라우저로 연 경우) 신호는 조용히 건너뛴다.
 */
export function AppCaptcha({ copy, lang, siteKey }: { copy: Copy; lang: string; siteKey: string | null }) {
  const [status, setStatus] = useState<"idle" | "done" | "failed">("idle");

  // 한 화면에서 결과는 한 번만 — 토큰을 넘긴 뒤에는(만료 · 다시 통과) 아무것도 보내지 않는다. 통과 전 실패는 한 번만 알리고,
  // 그 뒤 다시 시도해 통과하면 토큰을 보낸다.
  const sent = useRef<"none" | "error" | "token">("none");

  const handleToken = useCallback((token: string) => {
    if (sent.current === "token") return;
    sent.current = "token";
    postStaffWebMessage({ v: 1, type: "captcha", token });
    setStatus("done");
  }, []);
  const handleError = useCallback(() => {
    if (sent.current === "token") return;
    if (sent.current === "none") {
      sent.current = "error";
      postStaffWebMessage({ v: 1, type: "captcha-error" });
    }
    setStatus("failed");
  }, []);

  // 사이트 키가 없으면(운영 설정 누락) 위젯을 띄울 수 없다 — 멈춰 있지 않고 안내하고 앱에도 알린다.
  useEffect(() => {
    if (siteKey || sent.current !== "none") return;
    sent.current = "error";
    postStaffWebMessage({ v: 1, type: "captcha-error" });
  }, [siteKey]);

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-background px-6 pb-[max(24px,env(safe-area-inset-bottom))] pt-[max(24px,env(safe-area-inset-top))] text-foreground" lang={lang}>
      <div className="w-full max-w-[360px]">
        {siteKey ? (
          <>
            <h1 className="text-[17px] font-semibold leading-snug">{copy.prompt}</h1>
            <div className="mt-4 min-h-[65px]">
              <TurnstileWidget lang={lang} onError={handleError} onToken={handleToken} siteKey={siteKey} />
            </div>
            <p aria-live="polite" className="mt-3 min-h-[20px] text-[14px] leading-5 text-muted-foreground" role="status">
              {status === "done" ? copy.done : status === "failed" ? <span className="text-[#c4364b]">{copy.failed}</span> : ""}
            </p>
          </>
        ) : (
          <p className="text-[15px] font-medium leading-6" role="alert">
            {copy.unavailable}
          </p>
        )}
      </div>
    </main>
  );
}
