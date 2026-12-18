import { ORG_TIERS, type OrgTier } from "@/config/capabilities";
import { EMPTY_MEMBER_DESCRIPTOR, memberTierLabel, type MemberDescriptor, type MemberLabelCopy } from "@/lib/member-descriptor";

export function asOrgTierOrNull(value: unknown): OrgTier | null {
  return (ORG_TIERS as readonly unknown[]).includes(value) ? (value as OrgTier) : null;
}

/** 단계만 아는 자리(작성자 · 멘션 · 로그 행위자)의 표시값 — 팀 · 고용 형태는 비워 둔다(0-J J6c). */
export function tierDescriptor(tier: unknown, { isDeveloper }: { isDeveloper: boolean }): MemberDescriptor {
  return { ...EMPTY_MEMBER_DESCRIPTOR, tier: asOrgTierOrNull(tier), isDeveloper };
}

/** 계정 화면의 내 단계 글자(`displayTierOf`) — 지원 보기 · 개발자 · 단계. 단계가 없으면 「—」. */
export function displayTierLabel(
  tier: OrgTier | "developer" | "support" | null,
  c: MemberLabelCopy & { wTierSupport: string },
): string {
  if (tier === "support") return c.wTierSupport;
  if (tier === null) return "—";
  return memberTierLabel(tier === "developer" ? tierDescriptor(null, { isDeveloper: true }) : tierDescriptor(tier, { isDeveloper: false }), c) || "—";
}
