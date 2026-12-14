import { OpsOrgPicker } from "@/components/ops/ops-console-parts";
import { OpsLocaleConsole } from "@/components/ops/ops-locale-console";
import { OpsShell } from "@/components/ops/ops-shell";
import { OPS_LOCALE_PATH } from "@/components/ops/paths";
import { getDictionary } from "@/lib/i18n";
import { opsCurrencyOption, opsTimeZoneOption } from "@/lib/ops-console";
import { loadOpsOrganizations, opsNow, pickOrganization, requireOpsOperator } from "@/lib/ops-console-server";

function supported(kind: "timeZone" | "currency"): string[] {
  try {
    return Intl.supportedValuesOf(kind);
  } catch {
    return [];
  }
}

/** G5 시간대 · 통화(17e §8 ⑤) — 목록은 런타임 Intl 전체(특정 도시 · 통화를 기본으로 두지 않음), 지금 회사 값이 목록에 없으면 맨 위에 붙인다. */
export default async function OpsLocalePage({ searchParams }: { searchParams: Promise<{ org?: string | string[] }> }) {
  const operator = await requireOpsOperator(OPS_LOCALE_PATH);
  const dictionary = getDictionary(operator.locale);
  const copy = dictionary.opsConsole;
  const organizations = (await loadOpsOrganizations()) ?? [];
  const org = pickOrganization(organizations, (await searchParams).org);
  const now = opsNow();
  const cities = dictionary.supportAccess.cities;

  const withCurrent = (values: string[], current: string | undefined) => (current && !values.includes(current) ? [current, ...values] : values);
  const timeZoneOptions = withCurrent(supported("timeZone"), org?.timezone).map((tz) => ({ value: tz, label: opsTimeZoneOption(tz, cities, now) }));
  const currencyOptions = withCurrent(supported("currency"), org?.currencyCode).map((code) => ({ value: code, label: opsCurrencyOption(code, operator.locale) }));

  return (
    <OpsShell copy={copy} title={copy.localeTitle} userName={operator.name}>
      <div className="opc">
        <div className="opc__bar">
          <OpsOrgPicker copy={copy} organizations={organizations} value={org?.id ?? ""} />
        </div>
        {org ? (
          <OpsLocaleConsole
            copy={copy}
            currency={org.currencyCode}
            currencyOptions={currencyOptions}
            key={org.id}
            locale={operator.locale}
            organizationId={org.id}
            organizationName={org.name}
            timeZone={org.timezone}
            timeZoneOptions={timeZoneOptions}
          />
        ) : (
          <p className="opc__empty">{copy.pickCompanyFirst}</p>
        )}
      </div>
    </OpsShell>
  );
}
