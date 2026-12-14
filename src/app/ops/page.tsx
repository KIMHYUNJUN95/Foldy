import { OpsCompaniesConsole, type OpsCompanyRow } from "@/components/ops/ops-companies-console";
import { OpsShell } from "@/components/ops/ops-shell";
import { getDictionary } from "@/lib/i18n";
import { OPS_HOME_PATH } from "@/lib/onboarding-landing";
import { formatOpsDate, opsCurrencyShort, opsTimeZoneShort } from "@/lib/ops-console";
import { loadOpsOrganizations, opsNow, requireOpsOperator } from "@/lib/ops-console-server";

/**
 * G5 운영자 콘솔 첫 화면 — 회사 목록(17e §8 ①). 회사 만들기 · 이름 · 지우기가 설정 › 회사에서 여기로 옮겨 왔다.
 * 가입일은 그 회사 시간대 기준 날짜. 「마지막 활동」 칸은 DB 에 값이 없어 두지 않는다.
 */
export default async function OpsHomePage() {
  const operator = await requireOpsOperator(OPS_HOME_PATH);
  const dictionary = getDictionary(operator.locale);
  const copy = dictionary.opsConsole;
  const organizations = await loadOpsOrganizations();
  const now = opsNow();
  const cities = dictionary.supportAccess.cities;

  const rows: OpsCompanyRow[] = (organizations ?? []).map((org) => {
    const status = org.status === "suspended" || org.status === "archived" ? org.status : "active";
    return {
      id: org.id,
      name: org.name,
      status,
      statusLabel: copy.orgStatus[status],
      statusTone: status === "active" ? "done" : status === "suspended" ? "warn" : "muted",
      joined: formatOpsDate(org.createdAt, { locale: operator.locale, now, timeZone: org.timezone }) ?? copy.none,
      memberCount: org.memberCount,
      membershipCount: org.membershipCount,
      timeZone: org.timezone ? opsTimeZoneShort(org.timezone, cities, now) : copy.none,
      currency: org.currencyCode ? opsCurrencyShort(org.currencyCode, operator.locale) : copy.none,
    };
  });

  return (
    <OpsShell copy={copy} title={copy.companiesTitle} userName={operator.name}>
      {organizations === null ? <p className="opc__err">{copy.loadFailed}</p> : <OpsCompaniesConsole copy={copy} locale={operator.locale} rows={rows} />}
    </OpsShell>
  );
}
