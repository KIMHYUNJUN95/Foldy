"use client";

/**
 * Foldy 안내 띠 — 회사 화면(/admin 홈 · /mobile 홈) 맨 위 읽기 전용(0-G G4, 17e §7). 시안은 G5.
 * 닫기는 브라우저 저장(localStorage · 안내 id 별) — 사람별 DB 표 없음. 저장이 막힌 브라우저면 이번 화면에서만 닫힌다.
 * 서버 첫 그림에서는 아무것도 그리지 않고(닫은 안내가 깜빡이지 않게) 붙은 뒤에 보인다.
 */

import { Info, TriangleAlert, X } from "lucide-react";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { persistDismissedKey, pruneStaleDismissKeys, readDismissedKeys } from "@/lib/platform-notice-dismiss";
import {
  platformNoticeDismissKey,
  type PlatformNoticeBanner,
} from "@/lib/platform-notices";

type Copy = {
  region: string;
  dismiss: string;
  severityInfo: string;
  severityWarning: string;
  severityCritical: string;
};

const EVENT = "foldy:platform-notice-dismissed";
let memoryDismissed: ReadonlySet<string> = new Set();

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function subscribe(onChange: () => void) {
  window.addEventListener(EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

// 색은 globals.css 의 --notice-* 토큰.
const TONE: Record<PlatformNoticeBanner["severity"], string> = {
  info: "bg-[var(--notice-info-bg)] text-[var(--notice-info-fg)]",
  warning: "bg-[var(--notice-warning-bg)] text-[var(--notice-warning-fg)]",
  critical: "bg-[var(--notice-critical-bg)] text-[var(--notice-critical-fg)]",
};

export function PlatformNoticeBannerList({ copy, notices }: { copy: Copy; notices: readonly PlatformNoticeBanner[] }) {
  const keys = notices.map((n) => platformNoticeDismissKey(n.id, n.updatedAt));
  // 서버 첫 그림 = null(그리지 않음) → 붙은 뒤 localStorage 를 읽어 닫은 안내를 뺀다.
  const dismissed = useSyncExternalStore(
    subscribe,
    () => readDismissedKeys(keys, storage(), memoryDismissed),
    () => null,
  );

  const keysJoined = keys.join("\n");
  useEffect(() => {
    pruneStaleDismissKeys(new Set(keysJoined.split("\n").filter(Boolean)), storage());
  }, [keysJoined]);

  const dismiss = useCallback((key: string) => {
    memoryDismissed = new Set([...memoryDismissed, key]);
    persistDismissedKey(key, storage());
    window.dispatchEvent(new Event(EVENT));
  }, []);

  if (dismissed === null || notices.length === 0) return null;
  const hidden = new Set(dismissed.split("\n").filter(Boolean));
  const visible = notices.filter((n) => !hidden.has(platformNoticeDismissKey(n.id, n.updatedAt)));
  if (visible.length === 0) return null;

  const severityLabel = {
    info: copy.severityInfo,
    warning: copy.severityWarning,
    critical: copy.severityCritical,
  } as const;

  return (
    <section aria-label={copy.region} className="mb-3 flex flex-col gap-2" data-platform-notices="">
      {visible.map((n) => {
        const Icon = n.severity === "info" ? Info : TriangleAlert;
        return (
          <div
            className={`flex items-start gap-3 rounded-2xl px-4 py-3 ${TONE[n.severity]}`}
            data-severity={n.severity}
            key={n.id}
            {...(n.severity === "critical"
              ? { role: "alert" }
              : { role: "region", "aria-label": `${severityLabel[n.severity]}: ${n.title}` })}
          >
            <Icon aria-hidden="true" className="mt-0.5 size-[18px] shrink-0" />
            <div className="min-w-0 flex-1 text-[13px] leading-5 [&:lang(ko)]:break-keep">
              <p className="m-0 font-semibold text-pretty">
                <span className="sr-only">{severityLabel[n.severity]}: </span>
                {n.title}
              </p>
              <p className="m-0 mt-0.5 whitespace-pre-line text-pretty opacity-90">{n.body}</p>
            </div>
            <button
              aria-label={copy.dismiss}
              className="-m-2 inline-flex size-11 shrink-0 items-center justify-center rounded-full"
              onClick={() => dismiss(platformNoticeDismissKey(n.id, n.updatedAt))}
              type="button"
            >
              <X aria-hidden="true" className="size-4" />
            </button>
          </div>
        );
      })}
    </section>
  );
}
