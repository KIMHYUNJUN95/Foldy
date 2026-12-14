import { OpsBugsConsole } from "@/components/ops/ops-bugs-console";
import { OpsShell } from "@/components/ops/ops-shell";
import { OPS_BUGS_PATH } from "@/components/ops/paths";
import { getDictionary } from "@/lib/i18n";
import { formatOrgTime } from "@/lib/ops-console";
import { isBugStatus, loadOpsBugReports, loadOpsOrganizations, opsNow, pickOrganization, requireOpsOperator } from "@/lib/ops-console-server";

/** G5 버그 신고(17e §8 ④) — 모든 회사 또는 한 회사, 상태로 거르기. 받은 시각은 그 회사 시간대 + 도시. 「화면」 거르기는 DB 칸이 없어 두지 않는다. */
export default async function OpsBugsPage({ searchParams }: { searchParams: Promise<{ org?: string | string[]; status?: string | string[] }> }) {
  const operator = await requireOpsOperator(OPS_BUGS_PATH);
  const dictionary = getDictionary(operator.locale);
  const copy = dictionary.opsConsole;
  const organizations = (await loadOpsOrganizations()) ?? [];
  const params = await searchParams;
  const org = pickOrganization(organizations, params.org);
  const rawStatus = Array.isArray(params.status) ? params.status[0] : params.status;
  const status = isBugStatus(rawStatus) ? rawStatus : null;
  const reports = await loadOpsBugReports(org ? [org.id] : organizations.map((o) => o.id), status);
  const byId = new Map(organizations.map((o) => [o.id, o]));
  const now = opsNow();
  const at = (iso: string, timeZone: string) =>
    formatOrgTime(iso, { timeZone, locale: operator.locale, now, cities: dictionary.supportAccess.cities, template: copy.timeWithCity }) ?? copy.none;

  return (
    <OpsShell copy={copy} title={copy.bugsTitle} userName={operator.name}>
      {reports === null ? (
        <p className="opc__err">{copy.loadFailed}</p>
      ) : (
        <OpsBugsConsole
          copy={copy}
          locale={operator.locale}
          orgId={org?.id ?? ""}
          organizations={organizations.map((o) => ({ id: o.id, name: o.name }))}
          rows={reports.map((report) => {
            const owner = byId.get(report.organizationId);
            const timeZone = owner?.timezone ?? "";
            return {
              id: report.id,
              title: report.title,
              description: report.description,
              company: owner?.name ?? copy.none,
              status: report.status,
              received: at(report.createdAt, timeZone),
              updated: at(report.updatedAt, timeZone),
              imageUrls: report.imageUrls,
            };
          })}
          status={status ?? ""}
        />
      )}
    </OpsShell>
  );
}
