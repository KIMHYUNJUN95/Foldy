// 단계별 권한 보기(0-J J5 ④) — 읽기 전용 표 하나를 만드는 **순수** 셀렉터. 대시보드 패널 · 모바일 화면이 이것 하나만 쓴다.
//
//   * 단계 → 키: `TIER_CAPABILITIES`(DB `capability_tiers` 시드와 같음 — `j1-capability-tiers.test.ts` 가 마이그레이션과 비교).
//     화면은 단계 → 기능 목록을 따로 들고 있지 않는다.
//   * 줄 · 묶음 · 순서: `CAPABILITY_GROUPS`(시스템 전용 · 쓰는 화면 없는 키는 묶음에 없다 — `capability-groups.test.ts`).
//   * 회사가 끈 기능(D11 `organization_features`)의 키는 **줄째 숨긴다** — 그 회사에서는 없는 기능이라 「쓸 수 없음」으로
//     남기면 단계 탓으로 읽힌다. 켜진 기능 목록은 서버가 세션(`session.enabledFeatures`)에서 넘긴다(클라이언트가 정하지 않음).
//   * 사람마다 더하거나 빼는 방법은 없다(17f §3-1) — 이 표는 「같은 단계 = 같은 권한」만 보여 준다.

import { CAPABILITY_GROUPS, type CapabilityGroupId } from "@/config/capability-groups";
import { ORG_TIERS, TIER_CAPABILITIES, type Capability, type OrgTier } from "@/config/capabilities";
import type { FeatureKey } from "@/config/features";

/** 회사 기능 스위치에 묶인 권한 키 — 그 기능이 꺼진 회사에서는 표에서 뺀다. 새로 묶이는 키는 여기에 더한다. */
export const CAPABILITY_FEATURE: Readonly<Partial<Record<Capability, FeatureKey>>> = {
  "job_application.read": "recruit",
  "job_application.triage": "recruit",
  "job_application.delete": "recruit",
  "task.manage_any": "tasks",
  can_generate_report: "work_report",
  "suggestion.manage_any": "suggestions",
};

export type TierPermissionRow = { key: Capability; on: boolean };
export type TierPermissionGroup = { id: CapabilityGroupId; on: number; total: number; rows: TierPermissionRow[] };
export type TierPermissionTable = { on: number; total: number; groups: TierPermissionGroup[] };
export type TierPermissionView = Record<OrgTier, TierPermissionTable>;

/** 이 회사에서 보이는 키인가 — 기능에 묶이지 않았거나, 묶인 기능이 켜져 있으면. */
export function capabilityVisibleForCompany(key: Capability, enabledFeatures: readonly FeatureKey[]): boolean {
  const feature = CAPABILITY_FEATURE[key];
  return !feature || enabledFeatures.includes(feature);
}

/** 한 단계의 표 — 묶음 순서 · 묶음 안 순서 그대로, 줄이 하나도 안 남은 묶음은 뺀다. */
export function buildTierPermissionTable(tier: OrgTier, enabledFeatures: readonly FeatureKey[]): TierPermissionTable {
  const has = new Set<Capability>(TIER_CAPABILITIES[tier]);
  const groups: TierPermissionGroup[] = [];
  for (const group of CAPABILITY_GROUPS) {
    const rows = (group.keys as readonly Capability[])
      .filter((key) => capabilityVisibleForCompany(key, enabledFeatures))
      .map((key) => ({ key, on: has.has(key) }));
    if (rows.length === 0) continue;
    groups.push({ id: group.id, on: rows.filter((row) => row.on).length, total: rows.length, rows });
  }
  return {
    on: groups.reduce((sum, group) => sum + group.on, 0),
    total: groups.reduce((sum, group) => sum + group.total, 0),
    groups,
  };
}

/** 세 단계 모두 — 고르기 버튼으로 비교하므로 한 번에 보낸다. */
export function buildTierPermissionView(enabledFeatures: readonly FeatureKey[]): TierPermissionView {
  return Object.fromEntries(ORG_TIERS.map((tier) => [tier, buildTierPermissionTable(tier, enabledFeatures)])) as TierPermissionView;
}

/** 「쓸 수 있는 것만 보기」 — 켜진 줄만 남기고 빈 묶음은 뺀다. 묶음 숫자(on / total)는 그대로 둔다(①② 와 같은 규칙). */
export function onlyOnGroups(table: TierPermissionTable): TierPermissionGroup[] {
  return table.groups
    .map((group) => ({ ...group, rows: group.rows.filter((row) => row.on) }))
    .filter((group) => group.rows.length > 0);
}
