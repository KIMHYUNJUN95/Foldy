"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { setOpsOrganizationLocale } from "@/app/ops/console-actions";
import { AdmDropdown, type AdmOption } from "@/components/admin/shared/adm-dropdown";
import { opsErrorText, useOpsToast } from "@/components/ops/ops-console-parts";
import type { OpsConsoleCopy } from "@/components/ops/ops-shell";
import { ConfirmDialog, ResultToast } from "@/components/service-pause/ops-service-pause-console";
import type { OpsLocale } from "@/lib/ops-console";

/** 시간대 · 통화 — 이름으로 찾아 고르고, 확인 창 하나 뒤 ops_set_organization_locale. 기본값을 따로 박지 않는다(지금 회사 값). */
export function OpsLocaleConsole({
  copy,
  locale,
  organizationId,
  organizationName,
  timeZone,
  currency,
  timeZoneOptions,
  currencyOptions,
}: {
  copy: OpsConsoleCopy;
  locale: OpsLocale;
  organizationId: string;
  organizationName: string;
  timeZone: string;
  currency: string;
  timeZoneOptions: AdmOption[];
  currencyOptions: AdmOption[];
}) {
  const router = useRouter();
  const [nextTimeZone, setNextTimeZone] = useState(timeZone);
  const [nextCurrency, setNextCurrency] = useState(currency);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const { toast, show, dismiss } = useOpsToast();
  const dirty = nextTimeZone !== timeZone || nextCurrency !== currency;
  const labelOf = (options: AdmOption[], value: string) => options.find((o) => o.value === value)?.label ?? value;

  const save = () => {
    setError(null);
    startTransition(async () => {
      const result = await setOpsOrganizationLocale(organizationId, nextTimeZone, nextCurrency);
      if (result.ok) {
        setConfirming(false);
        show(result.changed === false ? copy.localeUnchangedToast : copy.localeSavedToast.replace("{company}", organizationName));
        router.refresh();
      } else {
        setError(opsErrorText(copy, result.error));
      }
    });
  };

  return (
    <div className="opc" lang={locale}>
      <p className="opc__lede">{copy.localeHelp}</p>
      <div className="opc__form">
        <div className="opc__lang">
          <span className="opc__label">{copy.timeZoneLabel}</span>
          <AdmDropdown
            ariaLabel={copy.timeZoneLabel}
            noResultLabel={copy.noMatch}
            onChange={setNextTimeZone}
            options={timeZoneOptions}
            placeholder={copy.searchByName}
            searchable
            searchPlaceholder={copy.searchByName}
            value={nextTimeZone}
            wide
          />
        </div>
        <div className="opc__lang">
          <span className="opc__label">{copy.currencyLabel}</span>
          <AdmDropdown
            ariaLabel={copy.currencyLabel}
            noResultLabel={copy.noMatch}
            onChange={setNextCurrency}
            options={currencyOptions}
            placeholder={copy.searchByName}
            searchable
            searchPlaceholder={copy.searchByName}
            value={nextCurrency}
            wide
          />
        </div>
        <div className="opc__row">
          <button className="btn btn--pri" disabled={!dirty || pending || !nextTimeZone || !nextCurrency} onClick={() => setConfirming(true)} type="button">
            {copy.localeSave}
          </button>
        </div>
      </div>

      {confirming ? (
        <ConfirmDialog
          actionLabel={copy.localeSave}
          body={copy.localeConfirmBody.replace("{timeZone}", labelOf(timeZoneOptions, nextTimeZone)).replace("{currency}", labelOf(currencyOptions, nextCurrency))}
          cancelLabel={copy.cancel}
          isWide
          lang={locale}
          notice={error}
          onCancel={() => setConfirming(false)}
          onConfirm={save}
          pending={pending}
          title={copy.localeConfirmTitle.replace("{company}", organizationName)}
        />
      ) : null}
      {toast ? <ResultToast key={toast.id} onDismiss={dismiss} text={toast.text} /> : null}
    </div>
  );
}
