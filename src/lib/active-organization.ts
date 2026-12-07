import type { Role } from "@/config/roles";
import {
  sortMembershipsByJoinedAt,
  type IdentityMembershipRow,
  type IdentityRows,
} from "@/lib/identity-rows";

/**
 * 「지금 어느 회사인가」를 정하는 하나뿐인 곳(PMS 0-B, 2026-12-07). 세션(`getCurrentAppSession`)과
 * 온보딩 도착(`getOnboardingState`)이 둘 다 이것만 쓴다 — 둘이 따로 고르면 역할은 B 회사, 데이터는 A 회사가 된다.
 *
 * 순서: ① 마지막에 쓴 회사(`profiles.last_used_organization_id`) ② 가장 오래된 소속 — 둘 다 소속 active · 회사 active
 *       일 때만(정지 · 보관 회사는 건너뜀) ③ 플랫폼 운영자면 platform ④ 없음(→ 온보딩 「팀 참여」 단계).
 * 읽기 경로라 아무것도 쓰지 않는다 — ①이 무효여도 고쳐 쓰지 않고 다음 전환 때 덮어써진다.
 * 설계: docs/engineering/17-appendix/17a-0ABE.md 「0-B」
 */

/** 되돌리기 스위치 — false 면 ①을 건너뛰어 예전 동작(가장 오래된 소속)과 완전히 같다. */
export const ORG_SWITCH_ENABLED = true;

export type ActiveOrganizationResolution =
  | { kind: "membership"; membership: IdentityMembershipRow; source: "last_used" | "oldest" }
  | { kind: "platform"; role: Role }
  | null;

export function resolveActiveMembership(
  identity: Pick<IdentityRows, "profile" | "platformAdminRole" | "memberships">,
  options: { useLastUsed?: boolean } = {},
): ActiveOrganizationResolution {
  const useLastUsed = options.useLastUsed ?? ORG_SWITCH_ENABLED;
  // 소속 active · 회사 active 둘 다일 때만 쓸 수 있다 — ①과 ②가 같은 조건(2026-12-07 사용자 결정).
  const active = sortMembershipsByJoinedAt(identity.memberships, "asc").filter(
    (row) => row.status === "active" && row.organizations?.status === "active",
  );

  const lastUsedId = identity.profile?.last_used_organization_id ?? null;
  if (useLastUsed && lastUsedId) {
    const lastUsed = active.find((row) => row.organization_id === lastUsedId);
    if (lastUsed) return { kind: "membership", membership: lastUsed, source: "last_used" };
  }

  const oldest = active[0];
  if (oldest) return { kind: "membership", membership: oldest, source: "oldest" };

  if (identity.platformAdminRole) return { kind: "platform", role: identity.platformAdminRole };
  return null;
}

/** 회사 바꾸기 목록 한 줄 — 화면에 보낼 것만(id · 이름 · 그 회사에서의 내 역할). 회사 status 등 다른 칸은 싣지 않는다. */
export type SwitchableOrganization = { id: string; name: string; role: Role };

/**
 * 회사 바꾸기 화면에 보일 회사 목록(PMS 0-B UI, 2026-12-07). `resolveActiveMembership` 과 **같은 조건**(소속 active ·
 * 회사 active)이라 목록에 있는 회사는 `switchOrganization` 이 받아 준다 — 정지 · 보관 회사, 탈퇴 · 정지 소속은 빠진다.
 * 2곳 미만이면 빈 목록 — 화면은 빈 목록이면 아무것도 그리지 않는다(회사 1곳이면 예전 그대로). 순서는 가입 순.
 * 되돌리기 스위치(`ORG_SWITCH_ENABLED`)가 꺼져 있으면 늘 빈 목록.
 */
export function listSwitchableOrganizations(
  identity: Pick<IdentityRows, "memberships">,
  options: { enabled?: boolean } = {},
): SwitchableOrganization[] {
  if (!(options.enabled ?? ORG_SWITCH_ENABLED)) return [];
  const rows = sortMembershipsByJoinedAt(identity.memberships, "asc").filter(
    (row) => row.status === "active" && row.organizations?.status === "active",
  );
  if (rows.length < 2) return [];
  return rows.map((row) => ({
    id: row.organization_id,
    name: row.organizations?.name ?? "",
    role: row.role,
  }));
}
