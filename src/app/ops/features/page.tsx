import { OpsOrgPicker } from "@/components/ops/ops-console-parts";
import { OpsFeaturesConsole } from "@/components/ops/ops-features-console";
import { OpsShell } from "@/components/ops/ops-shell";
import { OPS_FEATURES_PATH } from "@/components/ops/paths";
import { isFeatureKey } from "@/config/features";
import { getDictionary } from "@/lib/i18n";
import { formatOrgTime } from "@/lib/ops-console";
import { loadOpsFeatureState, loadOpsOrganizations, opsNow, pickOrganization, requireOpsOperator } from "@/lib/ops-console-server";

/** G5 회사별 기능 스위치(17e §8 ②) — 회사를 고르면 기능 한 줄씩 + 바꾼 기록(그 회사 시간대). */
export default async function OpsFeaturesPage({ searchParams }: { searchParams: Promise<{ org?: string | string[] }> }) {
  const operator = await requireOpsOperator(OPS_FEATURES_PATH);
  const dictionary = getDictionary(operator.locale);
  const copy = dictionary.opsConsole;
  const organizations = (await loadOpsOrganizations()) ?? [];
  const org = pickOrganization(organizations, (await searchParams).org);
  const state = org ? await loadOpsFeatureState(org.id) : null;
  const now = opsNow();

  const log = (state?.log ?? []).map((entry) => {
    const feature = isFeatureKey(entry.feature) ? copy.featureNames[entry.feature] : entry.feature;
    const template = entry.enabled === false ? copy.historyOff : copy.historyOn;
    return {
      id: entry.id,
      time:
        formatOrgTime(entry.createdAt, { timeZone: org?.timezone ?? "", locale: operator.locale, now, cities: dictionary.supportAccess.cities, template: copy.timeWithCity }) ??
        copy.none,
      text: template.replace("{name}", entry.actorName || copy.historyFallbackName).replace("{feature}", feature),
    };
  });

  return (
    <OpsShell copy={copy} title={copy.featuresTitle} userName={operator.name}>
      <div className="opc">
        <div className="opc__bar">
          <OpsOrgPicker copy={copy} organizations={organizations} value={org?.id ?? ""} />
        </div>
        {!org ? (
          <p className="opc__empty">{copy.pickCompanyFirst}</p>
        ) : state === null ? (
          <p className="opc__err">{copy.loadFailed}</p>
        ) : (
          <OpsFeaturesConsole
            copy={copy}
            enabled={state.enabled}
            key={org.id}
            locale={operator.locale}
            log={log}
            organizationId={org.id}
            organizationName={org.name}
          />
        )}
      </div>
    </OpsShell>
  );
}
