import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { OpsOperatorsConsole } from "@/components/ops/ops-operators-console";
import { OPS_OPERATORS_PATH } from "@/components/ops/paths";
import type { ServicePauseLocale } from "@/components/service-pause/format";
import { getDictionary } from "@/lib/i18n";
import { getIdentityRows } from "@/lib/identity-rows";
import { getOnboardingState, OPS_HOME_PATH } from "@/lib/onboarding";
import { loadOpsOperators } from "@/lib/ops-operators";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { robots: { index: false, follow: false } };

/**
 * 운영자 관리 — 플랫폼 운영자만(17e G-D5 범위 변경 · docs/engineering/05-rls-permissions.md 「운영자 관리 RPC」).
 * 화면 가드는 `/ops/service-pause` 와 같고, 실제 권한 · 마지막 운영자 보호는 RPC(DB)가 다시 본다.
 */
export default async function OpsOperatorsPage() {
  const onboarding = await getOnboardingState();
  if (onboarding.status === "unauthenticated") {
    redirect(`/auth/login?next=${OPS_OPERATORS_PATH}`);
  }

  const identity = await getIdentityRows(onboarding.user.id);
  if (identity.platformAdminRole === null) {
    redirect("/onboarding");
  }

  const data = await loadOpsOperators();
  if (!data) {
    redirect(OPS_HOME_PATH);
  }

  const preferred = identity.profile?.preferred_language;
  const locale: ServicePauseLocale = preferred === "ja" || preferred === "en" ? preferred : "ko";
  const dictionary = getDictionary(locale);

  return (
    <OpsOperatorsConsole
      copy={dictionary.opsOperators}
      crumb={dictionary.ops.emptyTitle}
      crumbHref={OPS_HOME_PATH}
      events={data.events}
      locale={locale}
      operators={data.operators}
    />
  );
}
