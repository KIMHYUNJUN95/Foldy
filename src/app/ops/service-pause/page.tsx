import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { OpsServicePauseConsole } from "@/components/service-pause/ops-service-pause-console";
import { SERVICE_PAUSE_OPS_PATH, type ServicePauseLocale } from "@/components/service-pause/format";
import { getDictionary } from "@/lib/i18n";
import { getIdentityRows } from "@/lib/identity-rows";
import { getOnboardingState, OPS_HOME_PATH } from "@/lib/onboarding";
import { getServicePauseOperatorMeta, getServicePauseState } from "@/lib/service-pause/state";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { robots: { index: false, follow: false } };

/**
 * 서비스 점검 켜고 끄기 — 플랫폼 운영자만(docs/product/58-service-pause.md). 화면 가드는 `/ops` 와 같고, 실제 권한은 서버 액션 ·
 * RLS 가 다시 본다.
 */
export default async function OpsServicePausePage() {
  const onboarding = await getOnboardingState();
  if (onboarding.status === "unauthenticated") {
    redirect(`/auth/login?next=${SERVICE_PAUSE_OPS_PATH}`);
  }

  const identity = await getIdentityRows(onboarding.user.id);
  if (identity.platformAdminRole === null) {
    redirect("/onboarding");
  }

  const preferred = identity.profile?.preferred_language;
  const locale: ServicePauseLocale = preferred === "ja" || preferred === "en" ? preferred : "ko";
  const dictionary = getDictionary(locale);
  const [state, meta] = await Promise.all([getServicePauseState(), getServicePauseOperatorMeta()]);

  return (
    <OpsServicePauseConsole
      copies={{
        ko: getDictionary("ko").servicePause,
        ja: getDictionary("ja").servicePause,
        en: getDictionary("en").servicePause,
      }}
      copy={dictionary.servicePause}
      crumb={dictionary.ops.emptyTitle}
      crumbHref={OPS_HOME_PATH}
      initial={state}
      locale={locale}
      startedByName={state.active ? meta.startedByName : null}
    />
  );
}
