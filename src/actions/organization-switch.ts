"use server";

import { revalidatePath } from "next/cache";
import { landingOfMembership, ORG_SWITCH_ENABLED } from "@/lib/active-organization";
import { getIdentityRows } from "@/lib/identity-rows";
import { defaultRouteForMembership, getOnboardingState } from "@/lib/onboarding";
import { commitActiveOrganization } from "@/lib/organization-switch-server";
import { getCurrentAppSession } from "@/lib/session";

/**
 * 회사(조직) 바꾸기 — PMS 0-B. 모바일 · PC 둘 다 부르므로 `src/actions`. 거절은 리다이렉트 대신 `forbidden`.
 *
 * 「지금 회사」는 계정당 하나(`profiles.last_used_organization_id`). 다음 요청부터 세션(`resolveActiveMembership`)이
 * 그 회사를 고른다. 화면은 성공 뒤 전체 새로 불러오기로 `landing` 에 간다 — 보던 주소로 돌아가지 않는다(id 가 이전 회사 것).
 * 소속 없는 회사로 들어가는 플랫폼 운영자 「대리 보기」는 0-G — 여기서는 플랫폼 운영자도 active 소속만.
 * 설계: docs/engineering/17-appendix/17a-0ABE.md 「0-B」
 */

export type SwitchOrganizationResult =
  | { ok: true; landing: "/admin" | "/mobile" }
  | { ok: false; error: "forbidden" | "invalid" | "failed" };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function switchOrganization(input: { organizationId: string }): Promise<SwitchOrganizationResult> {
  const organizationId = typeof input?.organizationId === "string" ? input.organizationId.trim() : "";
  if (!UUID_RE.test(organizationId)) return { ok: false, error: "invalid" };
  if (!ORG_SWITCH_ENABLED) return { ok: false, error: "forbidden" };

  // 온보딩 판정은 Auth 서버의 최신 사용자 정보로 계정 정지(`banned_until`)까지 본다.
  const [state, session] = await Promise.all([getOnboardingState(), getCurrentAppSession()]);
  if (!session || state.status !== "ready") return { ok: false, error: "forbidden" };

  const identity = await getIdentityRows(session.user.id);
  const target = identity.memberships.find(
    (row) =>
      row.organization_id === organizationId && row.status === "active" && row.organizations?.status === "active",
  );
  if (!target) return { ok: false, error: "forbidden" };

  if (!(await commitActiveOrganization(session.user.id, organizationId, { audit: true }))) {
    return { ok: false, error: "failed" };
  }

  revalidatePath("/", "layout");

  // 온보딩 도착과 같은 판정 — 그 회사 멤버십의 팀 종류 → 단계(0-J J6c · 0-G G1: 운영자라도 플랫폼 역할이 이기지 않는다).
  return { ok: true, landing: defaultRouteForMembership(landingOfMembership(target)) };
}
