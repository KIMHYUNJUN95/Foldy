"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import type { AiSetupErrorKey, AiSetupState, AiSetupStep } from "@/lib/ai/setup-types";
import type { Locale } from "@/lib/i18n";
import { knownKey } from "@/components/admin/knowledge-base/kb-import-view";
import { AI_SETUP_STEPS, isSkippable, progressRatio, type AiSetupCopy } from "./ai-setup-view";

/** 단계 화면이 함께 쓰는 값 — 마법사가 만들어 넘긴다. */
export type AiSetupStepContext = {
  copy: AiSetupCopy;
  locale: Locale;
  localeTag: string;
  timeZone: string | null;
  state: AiSetupState;
  /** 매니저 · 지원 모드 — 저장 없이 보기만. */
  readOnly: boolean;
  /** 저장 · 서명 · 켜기를 보내는 중(또는 다음 단계로 넘어가는 중) — 왼쪽 메뉴 · 입력칸 · 버튼을 함께 잠근다. */
  saving: boolean;
  /** 보내는 동안 잠근다. 단계 저장과 넘어가기를 한 번에 감싸 사이에 풀리지 않게 한다. */
  run: <T>(work: () => Promise<T>) => Promise<T>;
  onState: (state: AiSetupState) => void;
  /** 단계 저장 · 건너뛰기를 남기고 다음 단계로. 그사이 다른 화면으로 갔으면 끌고 가지 않는다. */
  advance: (step: AiSetupStep, result: "saved" | "skipped") => Promise<boolean>;
  go: (step: AiSetupStep) => void;
  toast: (message: string, tone?: "error") => void;
};

export function setupError(error: AiSetupErrorKey | string | undefined, errors: AiSetupCopy["errors"]): string {
  return errors[knownKey(error ?? null, errors) ?? "failed"];
}

export const stepName = (copy: AiSetupCopy, step: AiSetupStep) => copy.steps[`s${step}` as keyof AiSetupCopy["steps"]];

export const languageName = (lang: string, localeTag: string): string => {
  try {
    return new Intl.DisplayNames([localeTag], { type: "language" }).of(lang) ?? lang.toUpperCase();
  } catch {
    return lang.toUpperCase();
  }
};

export function Check({ size = 16 }: { size?: number }) {
  return (
    <svg className="as-check" viewBox="0 0 20 20" width={size} height={size} aria-hidden="true">
      <path pathLength={1} d="m4.6 10.6 3.6 3.6 7.2-8" />
    </svg>
  );
}

export function Note({ title, children, error = false, level = 2 }: { title?: string; children?: ReactNode; error?: boolean; level?: 2 | 3 }) {
  const Heading = level === 2 ? "h2" : "h3";
  return (
    <div className={error ? "as-note as-note--error" : "as-note"} role={error ? "alert" : undefined}>
      {title ? <Heading>{title}</Heading> : null}
      {children}
    </div>
  );
}

export function Progress({ done, total, label, indeterminate = false }: { done: number; total: number; label: string; indeterminate?: boolean }) {
  const ratio = progressRatio(done, total);
  return (
    <div className="as-bar" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={indeterminate ? undefined : Math.round(ratio * 100)}>
      <span style={{ transform: `scaleX(${ratio})` }} />
    </div>
  );
}

export function Segmented<T extends string>({
  name,
  label,
  value,
  options,
  onChange,
  disabled,
}: {
  name: string;
  label: string;
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  return (
    <div className="as-seg" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <label key={o.value}>
          <input type="radio" name={name} value={o.value} checked={o.value === value} disabled={disabled} onChange={() => onChange(o.value)} />
          {o.label}
        </label>
      ))}
    </div>
  );
}

export function CheckRow({
  checked,
  onChange,
  title,
  body,
  disabled,
}: {
  checked: boolean;
  onChange?: (checked: boolean) => void;
  title: string;
  body?: string;
  disabled?: boolean;
}) {
  return (
    <label className="as-checkrow">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange?.(e.target.checked)} />
      <span>
        <span className="as-checkrow__t">{title}</span>
        {body ? <span className="as-checkrow__d">{body}</span> : null}
      </span>
    </label>
  );
}

/** 단계 하나의 틀 — 제목(초점 받는 h1) · 본문 · 아래 버튼 줄. */
export function StepFrame({
  ctx,
  step,
  title,
  lead,
  primary,
  skipLabel,
  hint,
  foot = true,
  children,
}: {
  ctx: AiSetupStepContext;
  step: AiSetupStep;
  title: string;
  lead: string;
  /** 없으면 버튼을 그리지 않는다. 보기만 하는 사람에게는 언제나 「다음」. */
  primary: ReactNode | { label: string; onClick: () => void; disabled?: boolean } | null;
  /** `null` = 이번에는 건너뛰기를 숨긴다(적어 둔 글을 잃지 않게). */
  skipLabel?: string | null;
  hint?: string | null;
  /** 앞뒤로 갈 일이 없는 화면(마친 회사의 동의 보기)은 바닥 줄을 뺀다. */
  foot?: boolean;
  children: ReactNode;
}) {
  const { copy, readOnly, saving } = ctx;
  const last = step === AI_SETUP_STEPS.length;
  const action = primary && typeof primary === "object" && "onClick" in primary ? primary : null;
  return (
    <>
      <p className="as-stepof">{copy.stepOf.replace("{a}", String(step)).replace("{b}", String(AI_SETUP_STEPS.length))}</p>
      <h1 tabIndex={-1}>{title}</h1>
      <p className="as-lead">{lead}</p>
      <div className="as-body">{children}</div>
      {foot ? (
        <div className="as-foot" data-yura-avoid="">
          {step > 1 ? (
            <button type="button" className="gm-btn gm-btn--lg gm-btn--ghost" disabled={saving} onClick={() => ctx.go((step - 1) as AiSetupStep)}>
              {copy.prev}
            </button>
          ) : null}
          <span className="as-foot__gap" />
          {hint ? (
            <span className="as-foot__hint" id="as-foot-hint">
              {hint}
            </span>
          ) : null}
          {readOnly ? (
            last ? null : (
              <button type="button" className="gm-btn gm-btn--lg gm-btn--primary" disabled={saving} onClick={() => ctx.go((step + 1) as AiSetupStep)}>
                {copy.nextPlain}
              </button>
            )
          ) : (
            <>
              {isSkippable(step) && skipLabel !== null ? (
                <button type="button" className="gm-btn gm-btn--lg" disabled={saving} onClick={() => void ctx.advance(step, "skipped")}>
                  {skipLabel ?? copy.skip}
                </button>
              ) : null}
              {action ? (
                <button
                  type="button"
                  className="gm-btn gm-btn--lg gm-btn--primary"
                  disabled={action.disabled || saving}
                  aria-busy={saving || undefined}
                  aria-describedby={hint ? "as-foot-hint" : undefined}
                  onClick={action.onClick}
                >
                  {action.label}
                </button>
              ) : (
                (primary as ReactNode)
              )}
            </>
          )}
        </div>
      ) : null}
    </>
  );
}

export function LinkButton({ href, children, primary = false, large = false, newTab = false }: { href: string; children: ReactNode; primary?: boolean; large?: boolean; newTab?: boolean }) {
  const className = `gm-btn${large ? " gm-btn--lg" : ""}${primary ? " gm-btn--primary" : ""}`;
  return (
    <Link href={href} className={className} {...(newTab ? { target: "_blank", rel: "noopener" } : {})}>
      {children}
    </Link>
  );
}
