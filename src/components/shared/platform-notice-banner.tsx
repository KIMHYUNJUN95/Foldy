"use client";

/**
 * Foldy 안내 띠 — 회사 화면(/admin 홈 · /mobile 홈) 맨 위 읽기 전용(0-G G4, 17e §7). 시안은 G5.
 * 닫기는 브라우저 저장(localStorage · 안내 id 별) — 사람별 DB 표 없음. 저장이 막힌 브라우저면 이번 화면에서만 닫힌다.
 * 첫 그림부터 서버가 그린다 — 닫은 안내는 서버가 쿠키(`foldy-notice-dismissed`)로 이미 뺀 목록을 받는다(0-G G5 결정 1: 붙은 뒤에
 * 띠가 나타나 화면이 밀리던 구조를 고침). 옛 localStorage 닫기만 붙은 뒤 한 번 숨기고 쿠키로 옮겨 다음부터는 안 밀린다.
 */

import { Info, TriangleAlert, X } from "lucide-react";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { addDismissKeysToCookie, persistDismissedKey, pruneStaleDismissKeys, readDismissedKeys } from "@/lib/platform-notice-dismiss";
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

/** `hiddenKeys` = 서버가 쿠키로 이미 걸러 낸 안내의 닫기 키 — 청소(`pruneStaleDismissKeys`)에서 지우지 않는다(기간 안인데 숨긴 것). */
export function PlatformNoticeBannerList({ copy, notices, hiddenKeys = [] }: { copy: Copy; notices: readonly PlatformNoticeBanner[]; hiddenKeys?: readonly string[] }) {
  const keys = notices.map((n) => platformNoticeDismissKey(n.id, n.updatedAt));
  // 서버 첫 그림 = 서버가 쿠키로 거른 목록 그대로(닫은 키 없음 "") → 붙은 뒤 localStorage 에만 있는 옛 닫기를 뺀다.
  const dismissed = useSyncExternalStore(
    subscribe,
    () => readDismissedKeys(keys, storage(), memoryDismissed),
    () => "",
  );

  const keysJoined = keys.join("\n");
  const hiddenJoined = hiddenKeys.join("\n");
  useEffect(() => {
    pruneStaleDismissKeys(new Set([...keysJoined.split("\n"), ...hiddenJoined.split("\n")].filter(Boolean)), storage());
  }, [keysJoined, hiddenJoined]);
  // 옛 localStorage 닫기를 쿠키로 옮긴다 — 다음 그림부터 서버가 알아서 뺀다.
  useEffect(() => {
    addDismissKeysToCookie(document, dismissed.split("\n").filter(Boolean));
  }, [dismissed]);

  const dismiss = useCallback((key: string) => {
    memoryDismissed = new Set([...memoryDismissed, key]);
    persistDismissedKey(key, storage());
    addDismissKeysToCookie(document, [key]);
    window.dispatchEvent(new Event(EVENT));
  }, []);

  if (notices.length === 0) return null;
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
