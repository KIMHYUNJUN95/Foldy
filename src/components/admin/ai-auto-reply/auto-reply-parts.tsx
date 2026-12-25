"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { Check, ChevronDown } from "lucide-react";
import { ddMenuClassName, nextOptionIndex, useDdMenuEdgeFlip } from "@/components/admin/shared/adm-dropdown";
import type { AutoReplyMode } from "@/lib/ai/auto-reply-types";

/** 켜기/끄기 — 진짜 button + role="switch". 이름은 `label`(보이는 글과 같게). */
export function ArSwitch({ checked, label, disabled = false, onChange }: { checked: boolean; label: string; disabled?: boolean; onChange: (next: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} className="ar-switch" disabled={disabled} onClick={() => onChange(!checked)}>
      <span aria-hidden="true" />
    </button>
  );
}

export function ArCheck({ checked, label, disabled = false, onChange }: { checked: boolean; label: string; disabled?: boolean; onChange: (next: boolean) => void }) {
  return <input type="checkbox" className="ar-check" checked={checked} aria-label={label} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />;
}

/** 고르기 카드 — 진짜 radio + label. 같은 `name` 끼리 화살표 키로 옮긴다(브라우저 기본). */
export function ArRadioCard({
  name,
  checked,
  title,
  desc,
  badge,
  disabled = false,
  onSelect,
}: {
  name: string;
  checked: boolean;
  title: string;
  desc: string;
  badge?: string;
  disabled?: boolean;
  onSelect: () => void;
}) {
  return (
    <label className="ar-radio" data-checked={checked || undefined} data-disabled={disabled || undefined}>
      <input type="radio" name={name} checked={checked} disabled={disabled} onChange={onSelect} />
      <span className="ar-radio__text">
        <strong>
          {title}
          {badge ? <em>{badge}</em> : null}
        </strong>
        <span>{desc}</span>
      </span>
    </label>
  );
}

/** 설정 한 줄 — 왼쪽 이름 · 설명, 오른쪽 조작. */
export function ArRow({ title, desc, children }: { title: ReactNode; desc?: ReactNode; children?: ReactNode }) {
  return (
    <div className="ar-row">
      <div className="ar-row__text">
        <strong>{title}</strong>
        {desc ? <span className="ar-row__desc">{desc}</span> : null}
      </div>
      {children}
    </div>
  );
}

export type ArModeOption = { value: AutoReplyMode; name: string; desc: string; locked: boolean };

/**
 * 주제 응답 방식 고르기 — 공용 `.dd` 메뉴(같은 마크업 · 같은 키보드 규칙)에 「고를 수 없는 줄 + 이유」만 더했다.
 * 공용 <AdmDropdown> 은 잠긴 옵션을 못 그려서, 그 파일이 내보내는 조각으로 `.dd__menu` 를 직접 그린다.
 */
export function ArModeSelect({
  id,
  value,
  options,
  buttonLabel,
  menuLabel,
  disabled = false,
  onChange,
}: {
  /** 버튼의 id — 다른 창이 닫힌 뒤 초점을 돌려줄 때 찾는다. */
  id?: string;
  value: AutoReplyMode;
  options: ArModeOption[];
  buttonLabel: string;
  menuLabel: string;
  disabled?: boolean;
  onChange: (next: AutoReplyMode) => void;
}) {
  const [open, setOpen] = useState(false);
  const [instant, setInstant] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    function onPointer(event: PointerEvent) {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    }
    // 캡처 단계에서 가로채 화면의 다른 Esc(패널 닫기)가 같이 돌지 않게 한다 — 공용 드롭다운과 같은 규칙.
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      btnRef.current?.focus();
    }
    document.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  useDdMenuEdgeFlip(menuRef, open);

  const optionEls = () => Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="option"]') ?? []);

  useEffect(() => {
    if (!open) return;
    const els = optionEls();
    (els.find((el) => el.getAttribute("aria-selected") === "true") ?? els[0])?.focus({ preventScroll: !instant });
  }, [open, instant]);

  function onKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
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
      setOpen(false);
      return;
    }
    if (key !== "ArrowDown" && key !== "ArrowUp" && key !== "Home" && key !== "End") return;
    event.preventDefault();
    const els = optionEls();
    els[nextOptionIndex(key, els.indexOf(document.activeElement as HTMLButtonElement), els.length)]?.focus();
  }

  const current = options.find((option) => option.value === value);

  return (
    <div className={`dd ar-mode${open ? " open" : ""}`} ref={rootRef} onKeyDown={onKeyDown}>
      <button
        type="button"
        id={id}
        ref={btnRef}
        className="dd__btn"
        data-auto={value === "auto" || undefined}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={buttonLabel}
        disabled={disabled}
        onClick={(event) => {
          // detail 0 = Enter/Space 로 일으킨 클릭 — 키보드로 연 메뉴는 등장 움직임을 건너뛴다.
          setInstant(event.detail === 0);
          setOpen((was) => !was);
        }}
      >
        <span className="dd__val">{current?.name ?? value}</span>
        {disabled ? null : (
          <span className="ic dd__chev">
            <ChevronDown aria-hidden="true" />
          </span>
        )}
      </button>
      {open ? (
        <div id={menuId} className={ddMenuClassName({ wide: false, placement: "down", instant, end: true })} role="listbox" aria-label={menuLabel} ref={menuRef}>
          {options.map((option) => {
            const on = option.value === value;
            return (
              <button
                type="button"
                key={option.value}
                className={`dd__opt${on ? " on" : ""}`}
                role="option"
                tabIndex={-1}
                aria-selected={on}
                // 잠긴 줄도 초점은 받는다 — 이유를 키보드 · 읽기 도구로 읽을 수 있게. 누르면 아무 일도 없다.
                aria-disabled={option.locked || undefined}
                onClick={() => {
                  if (option.locked) return;
                  setOpen(false);
                  btnRef.current?.focus();
                  if (!on) onChange(option.value);
                }}
              >
                <span className="dd__opt__k">
                  <b>{option.name}</b>
                  <small>{option.desc}</small>
                </span>
                {on ? (
                  <span className="ic dd__chk">
                    <Check aria-hidden="true" />
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
