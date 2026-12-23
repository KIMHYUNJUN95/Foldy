"use client";

/**
 * 이미 가입한 사람에게 「이름 정보를 채워 주세요」 — 국적 · 영문 · 가타카나 이름이 없으면 하단 시트(2026-10-22).
 * 「채우기」 → 내 정보에서 이름 시트를 바로 연다(`/account?mode=mobile&fill=identity`).
 * 이름이 다 차 있고 신분 서류(재류카드 · 마이넘버 카드 앞면)가 없으면 같은 자리에서 「카드를 등록해 주세요」(R2).
 * docs/product/41-residence-card-workflow.md §3-2.
 *
 * **앱을 켤 때마다** 뜬다(2026-10-23 사용자 「등록 안 한 사람은 다시 켤 때마다」 — 예전엔 하루 한 번). 「나중에」는 켜 둔 동안만
 * 숨긴다(sessionStorage — 앱을 닫았다 켜면 비워진다). 안내 둘은 따로 기억한다.
 *
 * **새 직원 앱(React Native 웹 화면) 안(2026-12-23):** 탭마다 웹 화면이 따로라 sessionStorage 가 나뉘어 탭을 옮길 때마다 다시 떴다.
 * 거기서만 함께 쓰는 localStorage 에 사람 + 회사를 붙인 키로 적는다(`staffPromptDismissSlot`) — 다른 탭에서는 안 뜨고, 사람 · 회사가
 * 바뀌면 다시 뜬다. 앱은 로그아웃 · 회사 바꾸기 때 웹 저장소를 지운다. 브라우저 · PWA · 지금 앱은 전과 같다.
 */

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { useStaffApp } from "@/components/native/staff-app-bridge";
import { useSession } from "@/components/providers/session-provider";
import { BottomSheet } from "@/components/shell/bottom-sheet";
import { staffPromptDismissSlot } from "@/lib/staff-app";

const KEY = "foldy.identityPrompt.dismissed";
const DOC_KEY = "foldy.idCardPrompt.dismissed";

function storageOf(kind: "local" | "session"): Storage {
  return kind === "local" ? window.localStorage : window.sessionStorage;
}

export function IdentityFillPrompt({
  incomplete,
  copy,
  documentPrompt,
}: {
  incomplete: boolean;
  copy: { fillTitle: string; fillBody: string; fillLater: string; fillCta: string };
  /** 신분 서류가 없을 때의 안내(이름이 다 찼을 때만 쓴다). 없으면 띄우지 않는다. */
  documentPrompt?: { title: string; body: string; cta: string } | null;
}) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const mode: "identity" | "document" | null = incomplete ? "identity" : documentPrompt ? "document" : null;
  const staffApp = useStaffApp();
  const { session } = useSession();
  const slot = staffPromptDismissSlot(mode === "document" ? DOC_KEY : KEY, staffApp, {
    organizationId: session?.organization?.id,
    userId: session?.user.id,
  });
  const storageKey = slot.key;
  const storageKind = slot.storage;

  useEffect(() => {
    if (!mode) return;
    const dismissed = () => {
      try {
        return Boolean(storageOf(storageKind).getItem(storageKey));
      } catch {
        return false;
      }
    };
    if (dismissed()) return;
    // 스플래시 · 화면 전환이 끝난 뒤에 뜨게 조금 늦춘다.
    const id = window.setTimeout(() => {
      if (!dismissed()) setOpen(true);
    }, 1200);
    if (storageKind !== "local") return () => window.clearTimeout(id);
    // 새 직원 앱 — 다른 탭(다른 웹 화면)에서 「나중에」를 눌렀으면 이미 떠 있는 것도 내린다.
    const sync = () => {
      if (dismissed()) setOpen(false);
    };
    window.addEventListener("storage", sync);
    window.addEventListener("focus", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      window.clearTimeout(id);
      window.removeEventListener("storage", sync);
      window.removeEventListener("focus", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, [mode, storageKey, storageKind]);

  if (!mode || !open || pathname?.startsWith("/account")) return null;

  const title = mode === "document" && documentPrompt ? documentPrompt.title : copy.fillTitle;
  const body = mode === "document" && documentPrompt ? documentPrompt.body : copy.fillBody;
  const cta = mode === "document" && documentPrompt ? documentPrompt.cta : copy.fillCta;
  const href = mode === "document" ? "/account/id-card?from=prompt" : "/account?mode=mobile&fill=identity";

  function later() {
    try {
      storageOf(storageKind).setItem(storageKey, "1");
    } catch {
      // 저장소를 못 쓰면 화면을 다시 불러올 때 또 뜬다 — 그래도 괜찮다.
    }
  }

  return (
    <BottomSheet
      ariaLabel={title}
      onClose={() => {
        later();
        setOpen(false);
      }}
    >
      {({ close }) => (
        <div className="grid gap-4 pb-2 pt-1">
          <div>
            <p className="text-[18px] font-semibold tracking-[-0.02em] text-foreground">{title}</p>
            <p className="mt-1.5 text-[14.5px] leading-[1.55] text-muted-foreground">{body}</p>
          </div>
          <Link
            className="flex h-[52px] items-center justify-center rounded-[15px] bg-primary text-[15.5px] font-semibold text-primary-foreground"
            href={href}
            onClick={() => {
              later();
              setOpen(false);
            }}
          >
            {cta}
          </Link>
          <button
            className="h-[44px] text-[14px] font-semibold text-muted-foreground"
            onClick={() => close()}
            type="button"
          >
            {copy.fillLater}
          </button>
        </div>
      )}
    </BottomSheet>
  );
}
