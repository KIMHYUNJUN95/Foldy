"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { FALLBACK_PRIMARY, FALLBACK_SECONDARY, FallbackScreen } from "@/components/fallback-screen";
import { StaffAppTabBarReset } from "@/components/native/staff-app-bridge";
import { FALLBACK_COPY, resolveFallbackLocale } from "@/lib/fallback-copy";

function subscribeOnline(update: () => void) {
  window.addEventListener("offline", update);
  window.addEventListener("online", update);
  return () => {
    window.removeEventListener("offline", update);
    window.removeEventListener("online", update);
  };
}

/**
 * 모바일 에러 바운더리 — 밋밋한 흰색 루트 에러 페이지를 브랜드 화면으로 바꿔서, 어떤 /mobile/* 화면에서 에러가
 * 던져져도 크래시가 아니라 복구 가능한 앱 내 상태로 보이게 한다.
 *
 * **사용자 언어로 표시 (2026-08-04).** 예전에는 바운더리가 세션 로케일 맥락 없이 렌더된다는 이유로
 * 세 언어를 한꺼번에 쌓아 보여 줬다. 하지만 루트 레이아웃이 세션 언어를 `<html lang>` 에 쓰고
 * 이것은 클라이언트 컴포넌트라 그냥 읽으면 된다.
 * 세 언어를 쌓으면 폰에서 버튼 글자가 중간에 줄바꿈되는 문제도 있었다. 속성이 없으면 `ko` 로
 * 돌아간다 (`resolveFallbackLocale` 참고).
 */
export default function MobileError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  // 첫 페인트부터 맞는 언어로 그리기 위해 lazy initializer 에서 읽는다. 이 경계는 클라이언트에서만
  // 렌더되지만, 스트리밍 중 서버에서 평가될 여지를 남겨 `document` 유무를 확인한다.
  const [locale] = useState(() =>
    resolveFallbackLocale(typeof document === "undefined" ? null : document.documentElement.lang),
  );
  const copy = FALLBACK_COPY[locale];
  const router = useRouter();
  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);
  const wasOnline = useRef(online);
  const [pending, startTransition] = useTransition();
  const retry = useCallback(() => {
    if (!online || pending) return;
    startTransition(() => {
      router.refresh();
      reset();
    });
  }, [online, pending, reset, router]);

  useEffect(() => {
    if (!wasOnline.current && online) retry();
    wasOnline.current = online;
  }, [online, retry]);

  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <FallbackScreen body={online ? copy.errorBody : copy.offlineBody} locale={locale} title={online ? copy.errorTitle : copy.offlineTitle}>
      <button className={FALLBACK_PRIMARY} disabled={!online || pending} onClick={retry} type="button">
        {copy.retry}
      </button>
      <Link className={FALLBACK_SECONDARY} href="/mobile">
        {copy.home}
      </Link>
      {/* 직원 앱 안 — 앞 화면이 꺼 둔 앱 탭 바를 다시 켠다(그리는 것 없음, 앱 밖에서는 아무 일도 없다). */}
      <StaffAppTabBarReset />
    </FallbackScreen>
  );
}
