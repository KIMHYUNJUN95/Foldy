import { OpsAccessConsole } from "@/components/ops/ops-access-console";
import { OpsShell } from "@/components/ops/ops-shell";
import { OPS_ACCESS_PATH } from "@/components/ops/paths";
import { getDictionary } from "@/lib/i18n";
import { loadMyAccessGrants, loadOpsOrganizations, requireOpsOperator } from "@/lib/ops-console-server";

/** G5 비상 접근(17e §8 ⑥) — 요청(request_platform_access) + 내 요청(ops_list_my_access_grants) + 「보기」로 지원 보기 시작. */
export default async function OpsAccessPage() {
  const operator = await requireOpsOperator(OPS_ACCESS_PATH);
  const copy = getDictionary(operator.locale).opsConsole;
  const [organizations, grants] = await Promise.all([loadOpsOrganizations(), loadMyAccessGrants()]);
  return (
    <OpsShell copy={copy} title={copy.accessTitle} userName={operator.name}>
      <OpsAccessConsole copy={copy} grants={grants} locale={operator.locale} organizations={(organizations ?? []).map((o) => ({ id: o.id, name: o.name }))} />
    </OpsShell>
  );
}
