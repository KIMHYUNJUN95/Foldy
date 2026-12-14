import { OpsNoticesConsole } from "@/components/ops/ops-notices-console";
import { OpsShell } from "@/components/ops/ops-shell";
import { OPS_NOTICES_PATH } from "@/components/ops/paths";
import { getDictionary } from "@/lib/i18n";
import { loadPlatformNotices, requireOpsOperator } from "@/lib/ops-console-server";

/** G5 Foldy 안내(17e §7 · §8 ⑦) — 쓰기는 notice-actions(사용자 클라이언트 + is_platform_admin). */
export default async function OpsNoticesPage() {
  const operator = await requireOpsOperator(OPS_NOTICES_PATH);
  const copy = getDictionary(operator.locale).opsConsole;
  const notices = await loadPlatformNotices();
  return (
    <OpsShell copy={copy} title={copy.noticesTitle} userName={operator.name}>
      {notices === null ? <p className="opc__err">{copy.loadFailed}</p> : <OpsNoticesConsole copy={copy} locale={operator.locale} notices={notices} />}
    </OpsShell>
  );
}
