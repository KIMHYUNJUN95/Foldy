import Link from "next/link";
import { redirect } from "next/navigation";
import { signOut } from "@/app/auth/actions";
import { FALLBACK_PRIMARY, FALLBACK_SECONDARY, FallbackScreen } from "@/components/fallback-screen";
import { OPS_OPERATORS_PATH } from "@/components/ops/paths";
import { SERVICE_PAUSE_OPS_PATH } from "@/components/service-pause/format";
import { getDictionary } from "@/lib/i18n";
import { getIdentityRows } from "@/lib/identity-rows";
import { getOnboardingState, OPS_HOME_PATH } from "@/lib/onboarding";

/**
 * 플랫폼 운영자 자리 — 0-G G1 빈 자리(설계 `docs/engineering/17-appendix/17e-0G.md` §5 「가짜 조직 없앰」).
 *
 * 활성 회사 멤버십이 없는 운영자는 예전엔 가짜 회사 `"platform"` 으로 `/admin` 에 들어갔다. 이제 회사 화면에는 회사 멤버만
 * 들어가고, 멤버십 없는 운영자는 여기로 온다. 운영 콘솔(회사 목록 · 만들기 · 비상 접근)은 G3 · G5 에서 채운다.
 * 운영자가 아니면 온보딩으로(그쪽이 회사 화면 · 가입 안내로 보낸다).
 */
export default async function OpsHomePage() {
  const state = await getOnboardingState();

  if (state.status === "unauthenticated") {
    redirect(`/auth/login?next=${OPS_HOME_PATH}`);
  }

  const identity = await getIdentityRows(state.user.id);
  if (identity.platformAdminRole === null) {
    redirect("/onboarding");
  }

  const locale = identity.profile?.preferred_language ?? "ko";
  const dictionary = getDictionary(locale);
  const copy = dictionary.ops;

  return (
    <FallbackScreen body={copy.emptyBody} locale={locale} title={copy.emptyTitle}>
      <p className="-mt-2 mb-6 text-[13px] leading-5 text-muted-foreground text-pretty [&:lang(ko)]:break-keep">{copy.emptyHelp}</p>
      <form action={signOut}>
        <input name="next" type="hidden" value={`/auth/login?next=${OPS_HOME_PATH}`} />
        <button className={FALLBACK_PRIMARY} type="submit">
          {dictionary.common.logout}
        </button>
      </form>
      <Link className={FALLBACK_SECONDARY} href={SERVICE_PAUSE_OPS_PATH}>
        {dictionary.servicePause.opsLink}
      </Link>
      <Link className={FALLBACK_SECONDARY} href={OPS_OPERATORS_PATH}>
        {dictionary.opsOperators.link}
      </Link>
    </FallbackScreen>
  );
}
