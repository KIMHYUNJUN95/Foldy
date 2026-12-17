"use client";

import "@/app/ops/service-pause/service-pause-console.css";
import "@/app/ops/operators/operators-console.css";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState, useSyncExternalStore, useTransition } from "react";
import { addOpsOperator, removeOpsOperator, type OpsOperatorActionError } from "@/app/ops/operators/actions";
import { ConfirmDialog, ResultToast, useIsWide } from "@/components/service-pause/ops-service-pause-console";
import { intlLocaleOf, type ServicePauseLocale } from "@/components/service-pause/format";
import { haptic } from "@/lib/haptics";
import type { Dictionary } from "@/lib/i18n";
import type { OpsOperatorEvent, OpsOperatorRow } from "@/lib/ops-operators";

type Copy = Dictionary["opsOperators"];

type Props = {
  locale: ServicePauseLocale;
  copy: Copy;
  crumb: string;
  crumbHref: string;
  operators: OpsOperatorRow[];
  events: OpsOperatorEvent[];
};

const noop = () => () => {};

/** 나를 해제한 뒤 갈 곳 — 운영자가 아니면 /ops 화면 가드도 여기로 보낸다(page.tsx). 안내를 읽을 시간만 잠깐 둔다. */
const LEAVE_PATH = "/onboarding";
const LEAVE_DELAY_MS = 2200;

/** 시각은 보는 사람 기기 시간대(서비스 점검 화면과 같다) — 회사 데이터가 아니라 도쿄 고정이 아니다. 하이드레이션 뒤에만 그린다. */
function useClock(locale: ServicePauseLocale) {
  const hydrated = useSyncExternalStore(noop, () => true, () => false);
  return (iso: string) => {
    if (!hydrated) return "";
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "";
    return new Intl.DateTimeFormat(intlLocaleOf(locale), { dateStyle: "medium", timeStyle: "short" }).format(date);
  };
}

export function OpsOperatorsConsole({ locale, copy, crumb, crumbHref, operators, events }: Props) {
  const router = useRouter();
  const isWide = useIsWide();
  const clock = useClock(locale);
  const ids = useId();
  const [pending, startTransition] = useTransition();
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  // 해제 실패는 추가 폼 오류와 따로 — 목록 아래 알림 줄에만(이메일 칸 aria-invalid 와 섞지 않는다).
  const [listError, setListError] = useState<string | null>(null);
  // 나를 해제하고 나면 이 화면 권한이 없다 — 안내를 보인 뒤 /onboarding 으로 보낸다(새로 고침하면 바로 튕겨 안내를 못 본다).
  const [leaving, setLeaving] = useState(false);
  const [toast, setToast] = useState<{ id: number; text: string } | null>(null);
  const [confirm, setConfirm] = useState<OpsOperatorRow | null>(null);

  const nameOf = (name: string | null, fallbackEmail: string | null) => name?.trim() || fallbackEmail || copy.unknownName;
  const onlyOne = operators.length <= 1;

  const errorText = (code: OpsOperatorActionError) => {
    switch (code) {
      case "forbidden":
        return copy.errorForbidden;
      case "email_invalid":
        return copy.errorEmailInvalid;
      case "not_found":
        return copy.errorNotFound;
      case "already":
        return copy.errorAlready;
      case "not_operator":
        return copy.errorNotOperator;
      case "last_operator":
        return copy.errorLastOperator;
      case "last_owner":
        return copy.errorLastOwner;
      default:
        return copy.errorFailed;
    }
  };

  const add = () => {
    const value = email.trim();
    if (!value) {
      setError(copy.errorEmailInvalid);
      return;
    }
    setError(null);
    startTransition(async () => {
      const result = await addOpsOperator(value);
      if (!result.ok) {
        haptic("error");
        setError(errorText(result.error));
        return;
      }
      haptic("success");
      setEmail("");
      setToast({ id: Date.now(), text: copy.added.replace("{email}", value) });
      router.refresh();
    });
  };

  const remove = (target: OpsOperatorRow) => {
    setListError(null);
    startTransition(async () => {
      const result = await removeOpsOperator(target.userId);
      setConfirm(null);
      if (!result.ok) {
        haptic("error");
        setListError(errorText(result.error));
        router.refresh();
        return;
      }
      haptic("success");
      if (target.isSelf) {
        setLeaving(true);
        window.setTimeout(() => router.replace(LEAVE_PATH), LEAVE_DELAY_MS);
        return;
      }
      setToast({ id: Date.now(), text: copy.removed });
      router.refresh();
    });
  };

  const confirmName = confirm ? nameOf(confirm.name, confirm.email) : "";

  return (
    <main className="spo" lang={locale}>
      <div className="spo__wrap spo__wrap--single">
        <Link className="spo__crumb" href={crumbHref}>
          {crumb}
        </Link>
        <h1 className="spo__h1" id={`${ids}-h1`}>
          {copy.title}
        </h1>
        <p className="spo__lede">{copy.description}</p>

        <section aria-labelledby={`${ids}-list`}>
          <h2 className="spo__h2 opo__h2" id={`${ids}-list`}>
            {copy.listTitle}
            <span className="opo__count">{operators.length}</span>
          </h2>
          <ul className="opo__list">
            {operators.map((op) => {
              const name = nameOf(op.name, op.email);
              const added = clock(op.addedAt);
              return (
                <li className="opo__row" key={op.userId}>
                  <div className="opo__who">
                    <p className="opo__name">
                      <span>{name}</span>
                      {op.isSelf ? <span className="opo__tag">{copy.you}</span> : null}
                    </p>
                    <p className="opo__meta">
                      {op.email ? <span className="opo__email">{op.email}</span> : null}
                      {added ? <span>{copy.addedAt.replace("{time}", added)}</span> : null}
                    </p>
                  </div>
                  {onlyOne ? null : (
                    <button
                      aria-label={copy.removeAria.replace("{name}", name)}
                      className="opo__remove"
                      disabled={pending || leaving}
                      onClick={() => setConfirm(op)}
                      type="button"
                    >
                      {copy.remove}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          {listError ? (
            <p className="spo__error opo__list-error" role="alert">
              {listError}
            </p>
          ) : null}
          <p className="opo__leaving" role="status">
            {leaving ? copy.removedSelf : null}
          </p>
          <p className="spo__help opo__note">{onlyOne ? copy.lastHint : copy.delayNote}</p>
        </section>

        <div className="spo__rule" />

        <section aria-labelledby={`${ids}-add`}>
          <h2 className="spo__h2" id={`${ids}-add`}>
            {copy.addTitle}
          </h2>
          <p className="spo__help">{copy.addHelp}</p>
          <form
            className="opo__form"
            onSubmit={(event) => {
              event.preventDefault();
              add();
            }}
          >
            <div className="spo__field opo__field">
              <label htmlFor={`${ids}-email`}>{copy.emailLabel}</label>
              <input
                aria-describedby={error ? `${ids}-err` : undefined}
                aria-invalid={error ? true : undefined}
                autoCapitalize="none"
                autoComplete="off"
                id={`${ids}-email`}
                inputMode="email"
                maxLength={320}
                onChange={(event) => {
                  setEmail(event.target.value);
                  if (error) setError(null);
                }}
                spellCheck={false}
                type="email"
                value={email}
              />
            </div>
            <button className="spo-btn spo-btn--pri opo__add" disabled={pending || leaving} type="submit">
              {copy.add}
            </button>
          </form>
          {error ? (
            <p className="spo__error" id={`${ids}-err`} role="alert">
              {error}
            </p>
          ) : null}
        </section>

        <div className="spo__rule" />

        <section aria-labelledby={`${ids}-log`}>
          <h2 className="spo__h2" id={`${ids}-log`}>
            {copy.historyTitle}
          </h2>
          {events.length === 0 ? (
            <p className="spo__help">{copy.historyEmpty}</p>
          ) : (
            <ul className="opo__log">
              {events.map((event) => {
                // 행위자 없음(탈퇴 · SQL 편집기 · service role) = 「시스템에서 … 해제」 전용 문구 — 「시스템 님이」처럼 읽히지 않게.
                const actor = event.actorName?.trim();
                const [byActor, bySystem] = {
                  add: [copy.historyAdd, copy.historySystemAdd],
                  remove: [copy.historyRemove, copy.historySystemRemove],
                  organization_delete: [copy.historyOrganizationDelete, copy.historySystemOrganizationDelete],
                }[event.action];
                // 이름은 남이 정한 글자라 함수로 바꿔 넣는다(`$&` 같은 글자가 특별한 뜻을 갖지 않게).
                const text = (actor ? byActor : bySystem)
                  .replace("{actor}", () => actor ?? "")
                  .replace("{target}", () => nameOf(event.targetName, event.targetEmail))
                  .replace("{name}", () => event.organizationName?.trim() || copy.unknownName);
                return (
                  <li className="opo__log-row" key={event.id}>
                    <span className="opo__log-text">{text}</span>
                    <span className="opo__log-time">{clock(event.createdAt)}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      {confirm ? (
        <ConfirmDialog
          actionLabel={copy.removeAction}
          body={confirm.isSelf ? copy.removeSelfBody : copy.removeBody}
          cancelLabel={copy.cancel}
          isWide={isWide}
          lang={locale}
          notice={null}
          onCancel={() => setConfirm(null)}
          onConfirm={() => remove(confirm)}
          pending={pending}
          title={confirm.isSelf ? copy.removeSelfTitle : copy.removeTitle.replace("{name}", confirmName)}
          tone="danger"
        />
      ) : null}

      {toast ? <ResultToast key={toast.id} onDismiss={() => setToast(null)} text={toast.text} /> : null}
    </main>
  );
}
