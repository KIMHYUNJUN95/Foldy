"use client";

import "@/components/service-pause/service-pause.css";
import "./support-access.css";

import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";

import { haptic } from "@/lib/haptics";
import type { Dictionary } from "@/lib/i18n";
import { formatRemaining } from "@/lib/support-access";
import { SUPPORT_MODE_EXIT_PATH } from "@/lib/support-mode";

type Copy = Dictionary["supportAccess"];
const noopSubscribe = () => () => {};
const TICK_MS = 30_000;

/**
 * 운영자 지원 보기 띠(0-G G5 띠 ②) — 「비상 접근 중 · 회사 · 보기만 · 15:40 시드니까지」 + 남은 시간 + 「보기 끝내기」.
 * 점검 운영자 띠(`.sp-band`)와 같은 자리 · 같은 밀어내기(`html[data-sp-band]`)를 쓴다 — 둘이 겹치면 이 띠가 이긴다(루트 레이아웃이 점검 띠를 숨김).
 * 끝내기 = 지원 보기 쿠키 지우기(POST) 뒤 `/ops` 로. 남은 시간은 붙은 뒤에만 그려(서버 · 브라우저 시계 차로 어긋나지 않게) 30초마다 갱신.
 */
export function SupportViewBand({ copy, company, expiresAt, untilText }: { copy: Copy; company: string; expiresAt: string; untilText: string }) {
  const router = useRouter();
  const bandRef = useRef<HTMLDivElement>(null);
  const hydrated = useSyncExternalStore(noopSubscribe, () => true, () => false);
  const [now, setNow] = useState(() => Date.now());
  const [leaving, setLeaving] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), TICK_MS);
    return () => window.clearInterval(id);
  }, []);

  useLayoutEffect(() => {
    const el = bandRef.current;
    if (!el) return;
    const root = document.documentElement;
    const apply = () => root.style.setProperty("--sp-band-h", `${el.offsetHeight}px`);
    apply();
    root.setAttribute("data-sp-band", "");
    const observer = new ResizeObserver(apply);
    observer.observe(el);
    return () => {
      observer.disconnect();
      root.removeAttribute("data-sp-band");
      root.style.removeProperty("--sp-band-h");
    };
  }, []);

  const remaining = hydrated ? formatRemaining(Date.parse(expiresAt), now, copy) : null;

  const exit = async () => {
    if (leaving) return;
    setLeaving(true);
    setFailed(false);
    try {
      const res = await fetch(SUPPORT_MODE_EXIT_PATH, { method: "POST", credentials: "same-origin" });
      if (!res.ok) throw new Error("exit failed");
      haptic("success");
      router.push("/ops");
      router.refresh(); // 쿠키가 바뀌었으니 서버 세션을 다시 읽는다
    } catch {
      setFailed(true);
      setLeaving(false);
    }
  };

  return (
    <div aria-label={copy.viewBandRegion} className="sp-band sa-viewband" ref={bandRef} role="region">
      <span aria-hidden="true" className="sp-band__dot" />
      <span className="sp-band__text">
        <b>{copy.viewBandText.replace("{company}", company).replace("{until}", untilText)}</b>
        {failed ? <span aria-live="polite" className="sp-band__since"> · {copy.errFailed}</span> : remaining ? <span className="sp-band__since"> · {copy.viewBandRemaining.replace("{remaining}", remaining)}</span> : null}
      </span>
      <button className="sp-band__link sa-viewband__exit" disabled={leaving} onClick={exit} type="button">
        {copy.viewBandExit}
      </button>
    </div>
  );
}
