import { OpsOrgPicker } from "@/components/ops/ops-console-parts";
import { OpsJobsTable } from "@/components/ops/ops-jobs-table";
import { OpsShell } from "@/components/ops/ops-shell";
import { OPS_HEALTH_PATH } from "@/components/ops/paths";
import { getDictionary } from "@/lib/i18n";
import { formatOrgTime, opsLocaleTag } from "@/lib/ops-console";
import { loadOpsHealth, loadOpsOrganizations, opsNow, pickOrganization, requireOpsOperator } from "@/lib/ops-console-server";

const STATUS_TONE: Record<string, string> = { connected: "done", needs_reconnect: "warn", error: "danger", disconnected: "muted" };

/** G5 연결 · 작업 · 사용량(17e §8 ③) — 시각은 그 회사 시간대 + 도시. 오류 글은 코드 한 번만(같은 글 되풀이 없음). */
export default async function OpsHealthPage({ searchParams }: { searchParams: Promise<{ org?: string | string[] }> }) {
  const operator = await requireOpsOperator(OPS_HEALTH_PATH);
  const dictionary = getDictionary(operator.locale);
  const copy = dictionary.opsConsole;
  const organizations = (await loadOpsOrganizations()) ?? [];
  const org = pickOrganization(organizations, (await searchParams).org);
  const health = org ? await loadOpsHealth(org.id) : null;
  const now = opsNow();
  const at = (iso: string | null) =>
    formatOrgTime(iso, { timeZone: org?.timezone ?? "", locale: operator.locale, now, cities: dictionary.supportAccess.cities, template: copy.timeWithCity });
  const label = <T extends Record<string, string>>(table: T, key: string | null) => (key && key in table ? table[key as keyof T] : (key ?? copy.none));

  return (
    <OpsShell copy={copy} title={copy.healthTitle} userName={operator.name}>
      <div className="opc">
        <div className="opc__bar">
          <OpsOrgPicker copy={copy} organizations={organizations} value={org?.id ?? ""} />
        </div>
        {!org ? (
          <p className="opc__empty">{copy.pickCompanyFirst}</p>
        ) : health === null ? (
          <p className="opc__err">{copy.loadFailed}</p>
        ) : (
          <>
            <section className="opc__sec">
              <h2 className="opc__h2">{copy.integrationsTitle}</h2>
              {health.integrations.length === 0 ? (
                <p className="opc__note">{copy.integrationsEmpty}</p>
              ) : (
                <table className="qtbl qtbl--static">
                  <tbody>
                    {health.integrations.map((row, index) => {
                      const success = at(row.lastSuccessAt);
                      const error = at(row.lastErrorAt);
                      const webhook = at(row.lastWebhookAt);
                      const statusKey = row.status in STATUS_TONE ? row.status : "other";
                      return (
                        <tr key={row.id ?? `${row.provider}-${index}`}>
                          <td className="opc__strong">
                            {label(copy.providers, row.provider)}
                            {row.purpose ? <span className="sub">{label(copy.purposes, row.purpose)}</span> : null}
                          </td>
                          <td>
                            <span className={`pill pill--${STATUS_TONE[row.status] ?? "muted"}`}>{label(copy.integrationStatus, statusKey)}</span>
                          </td>
                          <td className="muted wrap">
                            {success ? <span className="sub">{copy.lastSuccess.replace("{time}", success)}</span> : null}
                            {error ? <span className="sub">{copy.lastError.replace("{time}", error).replace("{code}", row.lastErrorCode ?? copy.none)}</span> : null}
                            {webhook ? <span className="sub">{copy.lastWebhook.replace("{time}", webhook)}</span> : null}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </section>

            <section className="opc__sec">
              <OpsJobsTable
                copy={copy}
                rows={health.jobs.map((job) => ({
                  kind: job.kind,
                  name: label(copy.jobNames, job.kind),
                  total: job.total24h,
                  failed: job.failed24h,
                  pending: job.pending,
                  lastRun: at(job.lastAt) ?? copy.none,
                }))}
              />
            </section>

            <section className="opc__sec">
              <h2 className="opc__h2">{copy.usageTitle}</h2>
              <div className="opc__kv">
                {health.usage.map((item) => (
                  <div className="opc__kv-cell" key={item.metric}>
                    <p className="opc__kv-k">{label(copy.usageNames, item.metric)}</p>
                    <p className="opc__kv-v">{item.value.toLocaleString(opsLocaleTag(operator.locale))}</p>
                  </div>
                ))}
              </div>
            </section>
          </>
        )}
      </div>
    </OpsShell>
  );
}
