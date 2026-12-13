"use client";

import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Check, ChevronDown } from "lucide-react";
import { ddMenuClassName, nextOptionIndex, useDdMenuEdgeFlip } from "@/components/admin/shared/adm-dropdown";
import "@/components/admin/shared/adm-dropdown.css";
import "./multi-select-menu.css";

/**
 * 공용 여러 개 고르기 메뉴(J5 ⑤, 2026-12-13) — 공용 드롭다운(`.dd`, `AdmDropdown`)과 같은 카드 · 같은 위치 계산에
 * 줄마다 체크 상자만 더했다. 두 번째 드롭다운 모양을 만들지 않는다(adm-dropdown.tsx 주석).
 *
 * - 단추는 회색 둥근 칸(`.dd__btn--fill`) + 꺾쇠. 값이 없으면 `emptyLabel`(예: 「상관없음」).
 * - 메뉴는 `role="listbox"` + `aria-multiselectable`, 줄은 40px. 고르면 메뉴가 열린 채로 남는다(여러 개 고르기).
 *   고른 줄은 옅은 보라 배경 + 보라 체크 상자 — 왼쪽 막대 없음.
 * - `removeOnly` 줄(지워진 팀 등): 다시 고를 수 없어 체크를 풀면 빠진다. 「빼기」 글자를 보이고,
 *   빠질 때 `.row-collapse` 로 접힌 뒤 `onChange` 한다 — 그 사이 다른 칸을 바꿔도 지울 때는 **최신 값**에서 뺀다.
 * - 바깥 클릭 · Esc · Tab 으로 닫힌다. ↑ ↓ Home End 로 옮기고 Enter · Space 로 켜고 끈다.
 */
export type MultiSelectOption = {
  value: string;
  label: string;
  /** 줄 오른쪽 작은 태그 — 줄 이름과 같은 말을 되풀이하지 않을 때만. */
  tag?: string;
  /** 다시 고를 수 없는 줄 — 체크를 풀면 빠진다. 단추 글자는 `removeLabel`. */
  removeOnly?: boolean;
};

type Props = {
  options: MultiSelectOption[];
  value: string[];
  onChange: (value: string[]) => void;
  /** 아무것도 안 골랐을 때 단추 글자. */
  emptyLabel: string;
  /** 고른 이름을 잇는 글자(", " · "、"). */
  joiner: string;
  /** `removeOnly` 줄의 「빼기」 글자. */
  removeLabel?: string;
  ariaLabel: string;
  disabled?: boolean;
  /** 막혔을 때 단추에 보일 글자(예: 「아직 팀이 없어요」). */
  disabledLabel?: string;
};

/** 고른 값을 옵션 순서대로 — 목록에 없는 값은 버리지 않고 뒤에 둔다. 화면 없이 시험할 수 있게 따로 둔다. */
export function toggleMultiValue(options: readonly MultiSelectOption[], value: readonly string[], target: string): string[] {
  if (value.includes(target)) return value.filter((v) => v !== target);
  const next = new Set([...value, target]);
  const ordered = options.map((o) => o.value).filter((v) => next.has(v));
  const extra = value.filter((v) => !options.some((o) => o.value === v));
  return [...ordered, ...extra];
}

/** 단추에 보일 글자 — 고른 이름을 옵션 순서대로 잇는다. */
export function multiSelectSummary(options: readonly MultiSelectOption[], value: readonly string[], joiner: string): string {
  return options
    .filter((o) => value.includes(o.value))
    .map((o) => o.label)
    .join(joiner);
}

export function MultiSelectMenu({ options, value, onChange, emptyLabel, joiner, removeLabel, ariaLabel, disabled = false, disabledLabel }: Props) {
  const [open, setOpen] = useState(false);
  const [instant, setInstant] = useState(false);
  const [leaving, setLeaving] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  // 「빼기」는 260ms 뒤에 onChange 한다 — 그때 클릭 순간의 value 를 쓰면 사이에 바뀐 값을 덮는다. 최신 값을 여기서 읽는다.
  const valueRef = useRef(value);
  useEffect(() => {
    valueRef.current = value;
  }, [value]);

  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    if (!open) return;
    function onDocClick(event: PointerEvent) {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) close();
    }
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      close();
      btnRef.current?.focus();
    }
    document.addEventListener("pointerdown", onDocClick);
    window.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onDocClick);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [close, open]);

  useDdMenuEdgeFlip(menuRef, open);

  const optionEls = () => Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="option"]') ?? []);

  useEffect(() => {
    if (!open) return;
    menuRef.current?.querySelector<HTMLButtonElement>('[role="option"]')?.focus({ preventScroll: !instant });
  }, [open, instant]);

  function onRootKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    const { key } = event;
    if (!open) {
      if (key === "ArrowDown" || key === "ArrowUp") {
        event.preventDefault();
        setInstant(true);
        setOpen(true);
      }
      return;
    }
    if (key === "Tab") {
      btnRef.current?.focus();
      close();
      return;
    }
    if (key !== "ArrowDown" && key !== "ArrowUp" && key !== "Home" && key !== "End") return;
    event.preventDefault();
    const els = optionEls();
    els[nextOptionIndex(key, els.indexOf(document.activeElement as HTMLButtonElement), els.length)]?.focus();
  }

  function toggle(option: MultiSelectOption) {
    if (option.removeOnly) {
      if (leaving) return;
      setLeaving(option.value);
      // 접히는 움직임(.row-collapse 260ms)이 끝난 뒤 뺀다. 움직임을 줄인 기기는 바로.
      const reduced = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      window.setTimeout(() => {
        setLeaving(null);
        onChange(valueRef.current.filter((v) => v !== option.value));
        btnRef.current?.focus();
      }, reduced ? 0 : 260);
      return;
    }
    onChange(toggleMultiValue(options, value, option.value));
  }

  const summary = multiSelectSummary(options, value, joiner);
  const label = disabled && disabledLabel ? disabledLabel : summary || emptyLabel;

  return (
    <div className={`dd msm${open ? " open" : ""}`} ref={rootRef} onKeyDown={onRootKeyDown}>
      <button
        type="button"
        ref={btnRef}
        className="dd__btn dd__btn--fill"
        onClick={(event) => {
          if (open) return close();
          setInstant(event.detail === 0);
          setOpen(true);
        }}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${ariaLabel}: ${label}`}
      >
        {/* 「상관없음」은 꺼진 것처럼 보이지 않게 진한 글자 — 흐린 글자는 막혔을 때만. */}
        <span className={`dd__val${disabled ? " ph" : ""}`}>{label}</span>
        <span className="ic dd__chev">
          <ChevronDown aria-hidden="true" />
        </span>
      </button>
      {open ? (
        <div className={ddMenuClassName({ wide: false, placement: "down", instant })} role="listbox" aria-multiselectable="true" aria-label={ariaLabel} ref={menuRef}>
          {options.map((option) => {
            const on = value.includes(option.value);
            return (
              <div className="row-collapse" key={option.value} data-leaving={leaving === option.value ? "" : undefined}>
                <div>
                  <button
                    type="button"
                    className={`dd__opt msm__opt${on ? " on" : ""}`}
                    role="option"
                    tabIndex={-1}
                    aria-selected={on}
                    onClick={() => toggle(option)}
                  >
                    <span className={`msm__box${on ? " on" : ""}`} aria-hidden="true">
                      {on ? <Check /> : null}
                    </span>
                    <span className="dd__opt__k" title={option.label}>
                      {option.label}
                    </span>
                    {option.tag ? <span className="msm__tag">{option.tag}</span> : null}
                    {option.removeOnly && removeLabel ? <span className="msm__rm">{removeLabel}</span> : null}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
