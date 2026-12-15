"use client";

import type { LucideIcon } from "lucide-react";
import { RotateCcw } from "lucide-react";
import { createPortal } from "react-dom";
import { useToastMotion } from "@/components/shell/use-toast-motion";
import { cn } from "@/lib/utils";

/**
 * 투두 화면의 떠 있는 토스트 — 완료/삭제 실행 취소, 회차 건너뛰기 되돌리기, 이동 거절 안내.
 *
 * **위치가 계약이다.** 예전에는 네 곳이 각자 `bottom-[92px]` 를 하드코딩했는데, 그 값은
 * `env(safe-area-inset-bottom)` 을 무시한다. 탭바는 `padding-bottom: max(16px, safe)` 로 자라고
 * 중앙 스퀘어클 버튼은 탭바 위로 26px 더 솟아 있어서, 홈 인디케이터가 있는 기기에서는 토스트가
 * 탭바에 딱 붙거나 스퀘어클과 겹쳤다. `.toast-dock`(globals.css) 이 그 높이를 한 곳에서 계산한다.
 *
 * 마크업도 네 곳에 복붙돼 있었다 — 이 도메인의 반복된 실패 모드가 쌍둥이 어긋남이라 하나로 모은다.
 *
 * 닫기(X) 버튼은 없다. 토스트는 모두 스스로 사라지고(4~6초), 실행 취소라는 진짜 행동이 이미
 * 있으므로 X 는 좁은 알약 안에서 시선만 나눠 가졌다. 대신 옆 · 아래로 밀면 치워지고, 사라질 때는 살짝 내려가며 흐려진다
 * (`useToastMotion`, 2026-10-21).
 */
export function TaskToast({
  action,
  elevated = false,
  icon: Icon,
  iconSpin = false,
  lifeMs,
  low = false,
  message,
  onBodyClick,
  onDismiss,
  raised = false,
  role = "status",
  tone = "neutral",
  top = false,
  under = false,
}: {
  /** 실행 취소 같은 단일 행동. 없으면 안내 전용 토스트. `icon` 기본은 되돌리기 화살표, `null` 이면 글만. */
  action?: { label: string; onAction: () => void; icon?: LucideIcon | null };
  /** 시트(z 80) 위에 띄워야 할 때 — 시트가 열린 채 알림을 보이는 화면. */
  elevated?: boolean;
  icon?: LucideIcon;
  /** 아이콘을 돌린다(진행 중 알림). */
  iconSpin?: boolean;
  /** 되돌릴 수 있는 시간(ms) — 알약 아래 가는 줄이 그 시간 동안 줄어든다. */
  lifeMs?: number;
  /** 폴드 · 태블릿에서 화면 바닥 가까이(24px) — 탭바가 없는 곳의 예전 자리. 기본은 모든 폭에서 탭바 위 도크(투두 · 손님 메시지 · 청소 등). */
  low?: boolean;
  message: string;
  /** 몸통을 눌렀을 때(예: 바로 닫기). 행동 버튼 누름은 전달되지 않는다. */
  onBodyClick?: () => void;
  /** 밀어서 치웠을 때 — 부모가 이 토스트 상태를 비운다. */
  onDismiss?: () => void;
  /** 화면 바닥에 저장 줄 같은 고정 바가 탭바 위에 붙어 있을 때 — 그 위로 띄운다. */
  raised?: boolean;
  /** 실패 알림은 `alert`. */
  role?: "status" | "alert";
  /** `danger` 는 되돌릴 수 없는 쪽(건너뛰기/삭제) · 실패의 아이콘 칩만 물들인다. */
  tone?: "neutral" | "danger";
  /** 화면 위쪽(안전 영역 아래) — 바닥 시트가 열린 채 알림을 띄울 때 시트 버튼을 가리지 않게. 보통 `elevated` 와 함께. */
  top?: boolean;
  /** 시트(z 80) 아래(z 75)에 둔다 — 시트가 열리면 가려지던 예전 자리(운영 캘린더 · 시프트 · 사용자 관리). */
  under?: boolean;
}) {
  const ref = useToastMotion<HTMLDivElement>(onDismiss);
  const ActionIcon = action?.icon === null ? null : (action?.icon ?? RotateCcw);
  return createPortal(
    <div
      className={cn(
        "toast-dock pointer-events-none fixed inset-x-0 flex justify-center px-4",
        raised && "toast-dock--raised",
        low && "toast-dock--low",
        top && "toast-dock--top",
        elevated ? "z-[95]" : under ? "z-[75]" : "z-[80]",
      )}
      ref={ref}
    >
      <div
        className={cn(
          "toast-pop pointer-events-auto relative flex max-w-[440px] items-center gap-2.5 overflow-hidden rounded-[20px]",
          "border border-white/10 bg-slate-900/95 py-2 pl-2 pr-2 backdrop-blur-xl",
          "shadow-[0_22px_50px_-20px_rgba(15,23,42,0.85)]",
          !action && "px-4 py-2.5",
        )}
        onClick={onBodyClick}
        role={role}
      >
        {Icon ? (
          <span
            className={cn(
              "flex size-8 shrink-0 items-center justify-center rounded-[13px]",
              tone === "danger" ? "bg-rose-500/20 text-rose-300" : "bg-white/10 text-white",
            )}
          >
            <Icon className={cn("size-[15px]", iconSpin && "motion-safe:animate-spin")} strokeWidth={2.2} aria-hidden="true" />
          </span>
        ) : null}
        <span
          className={cn(
            "min-w-0 flex-1 text-[13px] font-semibold leading-[1.35] tracking-[-0.01em] text-white",
            action ? "pl-0.5" : "text-center",
          )}
        >
          {message}
        </span>
        {action ? (
          <button
            className={cn(
              "inline-flex h-9 flex-none items-center gap-1.5 rounded-[14px] bg-white/12 px-3",
              "text-[12.5px] font-semibold tracking-[-0.01em] text-white",
              "transition-colors duration-150 active:bg-white/20",
            )}
            onClick={(event) => {
              event.stopPropagation();
              action.onAction();
            }}
            type="button"
          >
            {ActionIcon ? <ActionIcon className="size-[13px]" strokeWidth={2.4} aria-hidden="true" /> : null}
            {action.label}
          </button>
        ) : null}
        {lifeMs ? <i aria-hidden="true" className="toast-life" style={{ animationDuration: `${lifeMs}ms` }} /> : null}
      </div>
    </div>,
    document.body,
  );
}
