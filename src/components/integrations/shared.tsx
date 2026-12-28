"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { useToastMotion } from "@/components/shell/use-toast-motion";
import type { IntegrationRowTone } from "@/lib/integrations/status-rules";
import { isPaneDocument, paneLinkReplaces } from "@/lib/split-pane";

import type { ChannelDisplayTone } from "./display-rules";
import type { Dictionary } from "@/lib/i18n";

/** 설정 「연결」(PMS 0-C-3) 화면 조각 — 상태 낱말 · 로고 · 확인 창 · 결과 한 줄. 문서 56. */

export type IntegrationsCopy = Dictionary["integrations"];

/**
 * 하위 화면 링크(Slack 알림 채널 · 리포트 · 예비 웹훅 줄, 웹훅 목록 줄) — 태블릿 칸 안에서만 history 를 바꿔 넣는다(칸 안 「‹ 뒤로」가 replace).
 * 폰 · 폴드는 push 그대로(밀어서 뒤로). 판정은 누를 때(`paneLinkReplaces`).
 */
export function PaneSubLink({ href, onClick, ...rest }: Omit<ComponentProps<typeof Link>, "href"> & { href: string }) {
  const router = useRouter();
  return (
    <Link
      {...rest}
      href={href}
      onClick={(event) => {
        onClick?.(event);
        const replaces = paneLinkReplaces({
          inPane: isPaneDocument(document.documentElement),
          button: event.button,
          metaKey: event.metaKey,
          ctrlKey: event.ctrlKey,
          shiftKey: event.shiftKey,
          altKey: event.altKey,
          defaultPrevented: event.defaultPrevented,
        });
        if (!replaces) return;
        event.preventDefault();
        router.replace(href);
      }}
    />
  );
}

export function ToneLabel({ tone, copy }: { tone: ChannelDisplayTone; copy: IntegrationsCopy }) {
  return <span className={`itg-tone is-${tone}`}>{copy.tone[tone]}</span>;
}

/**
 * 서비스 로고 칸(문서 56 §14 1안) — 흰 칸 + 서비스 공식 로고. 로고 파일은 서비스마다 고정이라 회사와 상관없다.
 * Beds24 는 공식 워드마크 벡터에서 뽑은 「b24」 정사각 마크(공식 정사각 파일을 받으면 바꾼다).
 * PriceLabs 는 아직 로고를 받지 않아 글자 칸 「P」 그대로.
 */
const LOGO_SRC = { slack: "/brand/integrations/slack.svg", beds24: "/brand/integrations/beds24.svg" } as const;

export function ServiceLogo({ kind, size = "row" }: { kind: "slack" | "beds24" | "pricelabs"; size?: "row" | "head" }) {
  if (kind === "pricelabs") {
    return (
      <span className={`itg-logo is-letter is-${size}`} aria-hidden="true">
        P
      </span>
    );
  }
  // suppressHydrationWarning — 모바일 공용 `ImageFadeIn` 이 수화 전에 `data-loaded` 를 붙인다.
  return (
    <span className={`itg-logo is-${kind} is-${size}`} aria-hidden="true">
      {/* eslint-disable-next-line @next/next/no-img-element -- 2KB 안팎 SVG, 이미지 최적화가 필요 없다 */}
      <img src={LOGO_SRC[kind]} alt="" draggable={false} suppressHydrationWarning />
    </span>
  );
}

/**
 * 상세 머리(문서 56 §14 1안) — 44px 로고(폴드 이상 52px) + 이름 + 「● 상태 · 자세히」 한 줄.
 * tone 이 없으면(상태를 못 읽음) 자세히만, 자세히도 없으면 둘째 줄을 그리지 않는다.
 * `sub` = 상태 아래 따로 한 줄(Slack 「워크스페이스 이름 · 연결 날짜」) — 줄이 접혀도 앞에 「·」가 남지 않게 상태 줄과 나눈다.
 */
export function ServiceHead({
  kind,
  name,
  tone,
  detail,
  sub = null,
  copy,
}: {
  kind: "slack" | "beds24";
  name: string;
  tone: IntegrationRowTone | null;
  detail: string | null;
  sub?: string | null;
  copy: IntegrationsCopy;
}) {
  return (
    <div className="itg-hd">
      <ServiceLogo kind={kind} size="head" />
      <div>
        <h2 data-large-title="">{name}</h2>
        {tone || detail ? (
          <p className="itg-hd__st">
            {tone ? <ToneLabel tone={tone} copy={copy} /> : null}
            {detail ? <span>{detail}</span> : null}
          </p>
        ) : null}
        {sub ? <p className="itg-hd__ws">{sub}</p> : null}
      </div>
    </div>
  );
}

/**
 * 가운데 확인 창(되돌릴 수 없는 끊기 등). 설정 `SettingsConfirm` 과 같은 모양 · 움직임, 액션은 직접 부른다.
 * okLabel · onConfirm 을 안 주면 알림만(단추 하나 = cancelLabel) — 지금은 할 수 없는 일을 까닭과 함께 알린다.
 */
type ConfirmModalProps = {
  open: boolean;
  title: string;
  body: ReactNode;
  cancelLabel: string;
  okLabel?: string;
  danger?: boolean;
  pending?: boolean;
  onCancel: () => void;
  onConfirm?: () => void;
};

export function ConfirmModal(props: ConfirmModalProps) {
  // 열 때마다 새로 붙인다 — 등장 움직임 상태(shown)가 매번 처음부터 시작한다.
  return props.open ? <ConfirmModalBody {...props} /> : null;
}

function ConfirmModalBody({ title, body, cancelLabel, okLabel, danger = false, pending = false, onCancel, onConfirm }: ConfirmModalProps) {
  const [shown, setShown] = useState(false);
  const okRef = useRef<HTMLButtonElement | null>(null);
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const modalRef = useRef<HTMLDivElement | null>(null);
  const canConfirm = Boolean(okLabel && onConfirm);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const frame = requestAnimationFrame(() => {
      setShown(true);
      // 되돌릴 수 없는 단추(danger)에는 처음 포커스를 주지 않는다.
      (danger ? cancelRef.current : okRef.current ?? cancelRef.current)?.focus();
    });
    return () => {
      cancelAnimationFrame(frame);
      opener?.focus?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 열 때 한 번만
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !pending) onCancel();
      if (event.key !== "Tab") return;
      const items = Array.from(modalRef.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? []);
      if (items.length === 0) {
        event.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (!modalRef.current?.contains(active)) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pending, onCancel]);

  // 상세 칸의 등장 움직임(transform)이 position: fixed 를 칸 안에 가두므로 body 로 꺼낸다 — 어두운 막이 화면 전체(탭 바 · 상단 바 위)를 덮는다.
  if (typeof document === "undefined") return null;
  return createPortal(
    <>
      <div className={`itg-scrim${shown ? " on" : ""}`} onClick={pending ? undefined : onCancel} aria-hidden="true" />
      <div ref={modalRef} className={`itg-modal${shown ? " on" : ""}`} role="alertdialog" aria-modal="true" aria-labelledby="itg-modal-title" data-native-back-overlay>
        <h2 id="itg-modal-title">{title}</h2>
        <div className="itg-modal__body">{body}</div>
        <div className="itg-actions">
          <button type="button" ref={cancelRef} className={`itg-btn${canConfirm ? "" : " is-pri"}`} onClick={onCancel} disabled={pending}>
            {cancelLabel}
          </button>
          {canConfirm ? (
            <button type="button" ref={okRef} className={`itg-btn ${danger ? "is-danger" : "is-pri"}`} onClick={onConfirm} disabled={pending}>
              {okLabel}
            </button>
          ) : null}
        </div>
      </div>
    </>,
    document.body,
  );
}

/** 결과 한 줄(토스트) — 공용 움직임(useToastMotion). 3.2초 뒤 저절로 닫힌다. */
export function useResultToast() {
  const [toast, setToast] = useState<{ id: number; text: string; bad: boolean } | null>(null);
  const dismiss = useCallback(() => setToast(null), []);
  const ref = useToastMotion<HTMLDivElement>(dismiss);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(dismiss, 3200);
    return () => window.clearTimeout(timer);
  }, [toast, dismiss]);

  const show = useCallback((text: string, bad = false) => setToast({ id: Date.now(), text, bad }), []);
  const node = toast && typeof document !== "undefined" ? createPortal(
    <div key={toast.id} ref={ref} className={`itg-toast${toast.bad ? " is-bad" : ""}`} role="status" aria-live="polite">
      {toast.text}
    </div>,
    document.body,
  ) : null;
  return { show, node };
}
