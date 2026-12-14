"use client";

import "./service-pause.css";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { haptic } from "@/lib/haptics";
import type { ServicePauseState } from "@/lib/service-pause/types";
import {
  formatServicePauseClock,
  isServicePauseOverlaySuppressedPath,
  nextWatcherPhase,
  SERVICE_PAUSE_OPS_PATH,
  type ServicePauseLocale,
  type ServicePauseWatcherPhase,
} from "./format";
import type { ServicePauseWatcherCopy } from "./copy";
import { ServicePauseScreen } from "./service-pause-screen";
import { useReopenSwap } from "./use-reopen-swap";
import { useServicePauseLive, useServicePausePageMounted } from "./use-service-pause-live";

const REOPENED_HOLD_MS = 1000;
const EXIT_MS = 180;
const noopSubscribe = () => () => {};

type Props = {
  copy: ServicePauseWatcherCopy;
  locale: ServicePauseLocale;
  signedIn: boolean;
  platformOperator: boolean;
  /** 운영자만 서버가 채운다(띠 첫 그림). 나머지는 미들웨어가 이미 막았으니 꺼짐에서 시작. */
  initial: ServicePauseState | null;
  /** 지원 보기 띠(G5)가 같은 자리에 떠 있으면 점검 띠는 그리지 않고 자리 속성도 건드리지 않는다. */
  hideBand?: boolean;
};

/**
 * 점검 감시기(루트 레이아웃) — 쓰는 중에 점검이 켜지면 그 자리에 덮개(주소 그대로), 끝나면 「다시 열렸어요」 → 새로 고침.
 * 운영자는 덮개 대신 위쪽 띠. 로그인 화면 · 점검 화면 자체에서는 띄우지 않는다.
 */
export function ServicePauseWatcher({ copy, locale, signedIn, platformOperator, initial, hideBand = false }: Props) {
  const [state, setState] = useState<ServicePauseState | null>(initial);
  const [phase, setPhase] = useState<ServicePauseWatcherPhase>("hidden");
  const pathname = usePathname();
  const pageMounted = useServicePausePageMounted();
  const suppressed = platformOperator || pageMounted || isServicePauseOverlaySuppressedPath(pathname);
  const suppressedRef = useRef(suppressed);
  useEffect(() => {
    suppressedRef.current = suppressed;
  });

  useServicePauseLive(signedIn, (next) => {
    setState(next);
    setPhase((prev) => {
      const following = nextWatcherPhase(prev, { active: next.active, suppressed: suppressedRef.current });
      if (prev === "covering" && following === "reopened") haptic("success");
      return following;
    });
  });

  // 덮개가 떠 있는 동안 로그인 화면 등으로 옮겨 가면 닫는다.
  const effectivePhase: ServicePauseWatcherPhase = suppressed ? "hidden" : phase;

  const showBand = platformOperator && state?.active === true && !pageMounted && !hideBand;
  // 서버가 `<html data-sp-band>` 로 첫 자리를 잡아 둔다 — 띠를 그리지 않게 되면(점검 끝 등) 그 자리를 거둔다.
  useEffect(() => {
    if (!showBand && !hideBand) document.documentElement.removeAttribute("data-sp-band");
  }, [showBand, hideBand]);

  return (
    <>
      {showBand && state ? (
        <OperatorBand copy={copy} onOpsPage={pathname === SERVICE_PAUSE_OPS_PATH} startedAt={state.startedAt} />
      ) : null}
      {effectivePhase !== "hidden" && state ? (
        <PauseCover
          copy={copy}
          locale={locale}
          onClosed={() => setPhase("hidden")}
          reopened={effectivePhase === "reopened"}
          state={state}
        />
      ) : null}
    </>
  );
}

function PauseCover({
  copy,
  locale,
  state,
  reopened,
  onClosed,
}: {
  copy: ServicePauseWatcherCopy;
  locale: ServicePauseLocale;
  state: ServicePauseState;
  reopened: boolean;
  onClosed: () => void;
}) {
  const router = useRouter();
  const titleId = useId();
  const bodyId = useId();
  const coverRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const [visual, setVisual] = useState<"enter" | "open" | "closing">("enter");
  const swap = useReopenSwap(reopened);
  const onClosedRef = useRef(onClosed);
  useEffect(() => {
    onClosedRef.current = onClosed;
  });

  // 두 단계 등장 — 첫 프레임은 투명, 다음 프레임에 open(흰 바탕 160ms → 내용 60ms 뒤 200ms).
  useEffect(() => {
    const frame = requestAnimationFrame(() => setVisual("open"));
    return () => cancelAnimationFrame(frame);
  }, []);

  // 뒤 화면에 inert 를 걸지 않는다 — 덮개가 뒤 페이지 조각의 하이드레이션보다 먼저 뜨면 속성 불일치가 난다. 대신 포커스가 밖으로
  // 나가면 제목으로 돌려놓고(aria-modal 과 함께), 누르기는 화면 전체를 덮는 덮개가 막는다.
  useLayoutEffect(() => {
    const host = coverRef.current;
    if (!host) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    titleRef.current?.focus({ preventScroll: true });
    const onFocusIn = (event: FocusEvent) => {
      if (event.target instanceof Node && !host.contains(event.target)) titleRef.current?.focus({ preventScroll: true });
    };
    // 키 입력은 덮개 밖으로 새지 않게 — 밖을 향한 키는 맨 앞(window capture)에서 끊고, 덮개 안 키는 덮개에서 더 올라가지 않게 한다.
    // 버튼의 Enter · Space 누르기는 기본 동작이라 그대로 된다. Esc 로는 닫히지 않는다.
    const onWindowKey = (event: KeyboardEvent) => {
      if (event.target instanceof Node && host.contains(event.target)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    const onHostKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") event.preventDefault();
      event.stopPropagation();
    };
    document.addEventListener("focusin", onFocusIn);
    window.addEventListener("keydown", onWindowKey, true);
    host.addEventListener("keydown", onHostKey);
    return () => {
      document.removeEventListener("focusin", onFocusIn);
      window.removeEventListener("keydown", onWindowKey, true);
      host.removeEventListener("keydown", onHostKey);
      previous?.focus?.({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    if (swap.entering) titleRef.current?.focus({ preventScroll: true });
  }, [swap.entering]);

  // 다시 열림 — 1초 보여 주고 서버 화면을 새로 받은 뒤 닫는다.
  useEffect(() => {
    if (!reopened) return;
    const hold = window.setTimeout(() => {
      router.refresh();
      setVisual("closing");
    }, REOPENED_HOLD_MS);
    return () => window.clearTimeout(hold);
  }, [reopened, router]);

  useEffect(() => {
    if (visual !== "closing") return;
    const timer = window.setTimeout(() => onClosedRef.current(), EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [visual]);

  return createPortal(
    <div
      aria-describedby={bodyId}
      aria-labelledby={titleId}
      aria-modal="true"
      className="sp-cover"
      data-native-back-overlay=""
      data-state={visual === "enter" ? undefined : visual}
      data-swipe-back="off"
      ref={coverRef}
      role="alertdialog"
    >
      <div className="sp-cover__content">
        <div className="sp-swap" data-entering={swap.entering ? "true" : undefined} data-leaving={swap.leaving ? "true" : undefined}>
          <ServicePauseScreen
            copy={copy}
            endsAt={state.endsAt}
            locale={locale}
            messages={state.messages}
            reopened={swap.shown}
            bodyId={bodyId}
            signOut="form"
            titleId={titleId}
            titleRef={titleRef}
          />
        </div>
      </div>
    </div>,
    document.body,
  );
}

function OperatorBand({ copy, startedAt, onOpsPage }: { copy: ServicePauseWatcherCopy; startedAt: string | null; onOpsPage: boolean }) {
  const bandRef = useRef<HTMLDivElement>(null);
  // 시작 시각은 기기 시간대 — 붙은 뒤에만(서버 그림과 어긋나지 않게).
  const hydrated = useSyncExternalStore(noopSubscribe, () => true, () => false);
  const since = hydrated ? formatServicePauseClock(startedAt, copy) : null;

  // 띠 높이를 재서 앱 판을 내린다(이 기능 CSS 의 `html[data-sp-band]` 규칙). 첫 그림은 서버가 단 속성 + CSS 기본값으로 이미 자리를 잡는다.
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

  return (
    <div aria-label={copy.bandRegion} className="sp-band" ref={bandRef} role="region">
      <span aria-hidden="true" className="sp-band__dot" />
      <span className="sp-band__text">
        <b>{copy.bandText}</b>
        {since ? <span className="sp-band__since"> {copy.bandSince.replace("{time}", since)}</span> : null}
      </span>
      {onOpsPage ? null : (
        <Link className="sp-band__link" href={SERVICE_PAUSE_OPS_PATH}>
          {copy.bandManage}
        </Link>
      )}
    </div>
  );
}
