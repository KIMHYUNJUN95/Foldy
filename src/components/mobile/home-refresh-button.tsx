"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";

type HomeRefreshButtonProps = {
  ariaLabel?: string;
  className?: string;
  label: string;
  /** 다시 읽는 동안 보일 글자 — 또 실패해도 눌린 것이 보이게. */
  pendingLabel?: string;
};

export function HomeRefreshButton({ ariaLabel, className, label, pendingLabel }: HomeRefreshButtonProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  return (
    <button
      aria-busy={isPending}
      aria-label={ariaLabel}
      className={className}
      disabled={isPending}
      onClick={() => startTransition(() => { router.refresh(); })}
      type="button"
    >
      {isPending ? (pendingLabel ?? label) : label}
    </button>
  );
}
