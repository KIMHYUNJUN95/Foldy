"use client";

import { useId, useRef, useState, type FocusEvent, type KeyboardEvent } from "react";

/**
 * 공용 고르기 버튼(SegmentedControl, J5 2026-12-11 승인) — 회색 트랙 위 흰 알약 하나로 지금 값을 보여 준다.
 * 모양은 `globals.css` 의 `.seg` 하나(트랙 #f2f2f5 · 알약 흰색 · 높이 40/32 · 밑줄 · 그림자 없음).
 *
 * - `kind="radio"`(기본): 값 고르기 — radiogroup / radio + aria-checked.
 * - `kind="tabs"`: 보기 바꾸기 — tablist / tab + aria-selected + aria-controls(option.controls).
 * - 키보드: 묶음 안에서 Tab 은 한 칸(로빙 tabindex), ← → ↑ ↓ · Home · End 로 옮긴다. 비활성 칸은 건너뛴다.
 *   - `activation="auto"`(기본): 옮기면 바로 고른다 — 화면만 바꾸는 곳(보기 탭 등).
 *   - `activation="manual"`: 옮기면 포커스만, Enter · Space · 클릭으로 고른다 — 서버에 바로 저장하는 곳(상태 칸 등).
 * - `pending`: 저장 중. 진짜 `disabled` 대신 `aria-disabled` 만 걸고 고르기를 막는다(포커스가 그대로 남는다).
 *   `option.disabled` · `disabled` 는 진짜 막힌 칸이라 지금처럼 `disabled`.
 * - `locked`: 지금 값만 보여 주고 바꿀 수 없음(예: 마지막 어드민의 단계). 칸은 포커스 · 읽기가 되게 `aria-disabled` 로만 막고,
 *   누르면 `onLockedPress` 를 한 번 부른다(경고 햅틱 등). 고르지 않은 칸은 흐리게.
 * - tabs 의 탭 id 는 `segmentTabId(idPrefix, value)` — 호출부 tabpanel 이 `aria-labelledby` 로 가리킬 수 있다.
 * - 기본은 글자 폭, `fullWidth` 면 칸을 똑같이 나눠 꽉 채운다.
 */
export type SegmentedOption<V extends string = string> = {
  value: V;
  label: string;
  count?: number;
  disabled?: boolean;
  /** 이 칸이 골라졌을 때 붉은 글자(예: 「중지」). */
  tone?: "danger";
  /** tabs 일 때 이 탭이 여는 영역 id. */
  controls?: string;
};

type Props<V extends string> = {
  options: SegmentedOption<V>[];
  value: V | null;
  onChange: (value: V) => void;
  size?: "md" | "sm";
  fullWidth?: boolean;
  kind?: "radio" | "tabs";
  disabled?: boolean;
  /** 옮기면 바로 고를지(auto) · Enter · Space · 클릭으로만 고를지(manual). 기본 auto. */
  activation?: "auto" | "manual";
  /** 저장 중 — aria-disabled + 고르기 막음(포커스 유지). */
  pending?: boolean;
  /** 바꿀 수 없음 — aria-disabled + 누르면 `onLockedPress`(고르지 않음). */
  locked?: boolean;
  onLockedPress?: () => void;
  /** tabs 탭 id 앞부분 — 없으면 자동 id. tabpanel 의 aria-labelledby 는 `segmentTabId(idPrefix, value)`. */
  idPrefix?: string;
  className?: string;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  /** 묶음 설명(예: 잠금 안내 문단 id) — 화면 읽기가 묶음에 들어올 때 같이 읽는다. */
  "aria-describedby"?: string;
};

/** 키 하나로 옮겨 갈 칸 번호(비활성 칸은 건너뜀). 옮길 곳이 없으면 null. 화면 없이 시험할 수 있게 따로 둔다. */
export function segmentTargetIndex(key: string, current: number, disabled: boolean[]): number | null {
  const n = disabled.length;
  const enabled = disabled.map((d, i) => (d ? -1 : i)).filter((i) => i >= 0);
  if (enabled.length === 0) return null;
  if (key === "Home") return enabled[0];
  if (key === "End") return enabled[enabled.length - 1];
  const step = key === "ArrowRight" || key === "ArrowDown" ? 1 : key === "ArrowLeft" || key === "ArrowUp" ? -1 : 0;
  if (step === 0) return null;
  for (let k = 1; k <= n; k += 1) {
    const i = (((current + step * k) % n) + n) % n;
    if (!disabled[i]) return i === current ? null : i;
  }
  return null;
}

/**
 * 키 하나의 결과 — 어디로 포커스를 옮기고, 그 칸을 바로 고를지. auto 는 옮기며 고르고, manual 은 포커스만(Enter · Space 는 버튼 클릭으로 고름).
 * 옮길 곳이 없으면 null.
 */
export function segmentKeyAction(key: string, current: number, disabled: boolean[], activation: "auto" | "manual"): { focus: number; select: boolean } | null {
  const target = segmentTargetIndex(key, current, disabled);
  if (target === null) return null;
  return { focus: target, select: activation === "auto" };
}

/** tabs 모드의 탭 id — 호출부 tabpanel 이 `aria-labelledby={segmentTabId(prefix, value)}` 로 쓴다. */
export function segmentTabId(prefix: string, value: string): string {
  return `${prefix}-${value}`;
}

/** Tab 으로 들어올 칸 — 골라진 칸, 없거나 비활성이면 첫 활성 칸. */
export function segmentTabStop(values: string[], value: string | null, disabled: boolean[]): number {
  const selected = values.indexOf(value ?? "\u0000");
  if (selected >= 0 && !disabled[selected]) return selected;
  const first = disabled.indexOf(false);
  return first;
}

export function SegmentedControl<V extends string>({
  options,
  value,
  onChange,
  size = "md",
  fullWidth = false,
  kind = "radio",
  disabled = false,
  activation = "auto",
  pending = false,
  locked = false,
  onLockedPress,
  idPrefix,
  className,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledby,
  "aria-describedby": ariaDescribedby,
}: Props<V>) {
  const autoId = useId();
  const prefix = idPrefix ?? autoId;
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  // manual 에서 포커스만 옮긴 칸 — 로빙 tabindex 가 고른 칸이 아니라 포커스 칸을 따라간다. 묶음을 벗어나면 비운다.
  const [focused, setFocused] = useState<number | null>(null);
  const isTabs = kind === "tabs";
  const off = options.map((option) => disabled || Boolean(option.disabled));
  const tabStop =
    focused !== null && !off[focused]
      ? focused
      : segmentTabStop(
          options.map((option) => option.value),
          value,
          off,
        );

  function choose(next: V) {
    if (locked) {
      onLockedPress?.();
      return;
    }
    if (pending || next === value) return;
    onChange(next);
  }

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const action = segmentKeyAction(event.key, index, off, activation);
    if (action === null) return;
    event.preventDefault();
    refs.current[action.focus]?.focus();
    if (action.select && !locked) choose(options[action.focus].value);
  }

  function onBlur(event: FocusEvent<HTMLDivElement>) {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(null);
  }

  const cls = ["seg", size === "sm" ? "seg--sm" : "", fullWidth ? "seg--full" : "", className ?? ""].filter(Boolean).join(" ");

  return (
    <div
      className={cls}
      role={isTabs ? "tablist" : "radiogroup"}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledby}
      aria-describedby={ariaDescribedby}
      aria-disabled={disabled || pending || locked || undefined}
      data-locked={locked || undefined}
      aria-busy={pending || undefined}
      onBlur={onBlur}
    >
      {options.map((option, index) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            ref={(node) => {
              refs.current[index] = node;
            }}
            type="button"
            id={isTabs ? segmentTabId(prefix, option.value) : undefined}
            role={isTabs ? "tab" : "radio"}
            aria-checked={isTabs ? undefined : selected}
            aria-selected={isTabs ? selected : undefined}
            aria-controls={isTabs ? option.controls : undefined}
            tabIndex={index === tabStop ? 0 : -1}
            disabled={off[index]}
            aria-disabled={(pending || locked) && !off[index] ? true : undefined}
            data-tone={option.tone}
            className={selected ? "on" : undefined}
            onClick={() => choose(option.value)}
            onFocus={() => setFocused(index)}
            onKeyDown={(event) => onKeyDown(event, index)}
          >
            {option.label}
            {typeof option.count === "number" ? <span className="seg__n num">{option.count}</span> : null}
          </button>
        );
      })}
    </div>
  );
}
