import { describe, expect, it } from "vitest";

import {
  CAPABILITY_KEYS,
  ORG_TIERS,
  TIER_CAPABILITIES,
  assignableCapabilities,
  capabilityAllowed,
  capabilityPolicy,
  tierCan,
} from "@/config/capabilities";

/**
 * 권한 키 레지스트리 — 0-J J6c 2단계부터 키마다 「역할 기본」 칸이 없다. 누가 어떤 키를 갖는지는 단계 표 한 곳이고,
 * DB `capability_tiers` 와의 비교는 `j1-capability-tiers.test.ts` 가 맡는다. 옛 `capability_roles` 시드 비교는 3단계에서 표와 함께 끝.
 *
 * 설계: `docs/engineering/14-permission-architecture.md` · `docs/planning/17g-…`
 */
describe("capability registry", () => {
  it("permission.manage 는 앱 키 목록에 없다(J6c — 개인 부여 · 차단이 없어 쓸 곳이 없다)", () => {
    expect(CAPABILITY_KEYS as readonly string[]).not.toContain("permission.manage");
    expect(assignableCapabilities() as readonly string[]).not.toContain("permission.manage");
  });

  it("사용자 관리 위임은 그 회사 대표만 줄 수 있다(Q4 2026-12-08)", () => {
    // 위임받은 사람이 다시 위임하면 권한이 무한히 번진다(2026-07-13 결정). 권한 카드가 이 규칙을
    // 잃지 않도록 못박는다 — 예전 판정 `canDelegateOwnerOnlyKeys` 는 0-J J3c 에서 지움(J3 로 개인 부여가 끊김) — 표시는 J6 까지 남는다.
    expect(capabilityPolicy("user.manage").developerOnly).toBe(true);
  });

  it("대표 전용 위임 키(`developerOnly` 표시)는 개인 부여가 가능해야 의미가 있다", () => {
    for (const capability of CAPABILITY_KEYS) {
      // 리터럴 유니온을 그대로 좁히면 뒤 조건이 never 로 좁혀진다 — 넓은 타입으로 읽는다.
      const policy = capabilityPolicy(capability);
      if (!policy.developerOnly) continue;
      expect(policy.individualGrant || policy.individualDeny, `${capability}`).toBe(true);
      expect(policy.systemOnly, `${capability}`).toBe(false);
    }
  });
});

describe("판정식 — 단계 표", () => {
  it("0-G G1: 운영자 통과는 역할이 아니라 platformOperator 로만 — 멤버가 아니면 안 열린다", () => {
    // 0-G G2: 운영자 통과는 멤버십까지 보는 capabilityAllowed 하나에만(g2-capability-parity.test.ts).
    expect(
      capabilityAllowed({ capability: "user.manage", orgTier: "staff", platformOperator: true }),
    ).toBe(true);
    expect(
      capabilityAllowed({ capability: "user.manage", orgTier: null, platformOperator: true }),
    ).toBe(false);
  });

  it("G2: 플랫폼 운영자는 그 회사 활성 멤버일 때만 모든 권한을 갖는다(DB has_capability 와 같은 답)", () => {
    // G-D1 고침(2026-12-09): 소속 회사 안에서는 모든 키 · 차단도 무시. 멤버가 아니면 아무 키도 없다(비상 접근은 G3).
    for (const capability of CAPABILITY_KEYS) {
      expect(
        capabilityAllowed({ capability, orgTier: "staff", platformOperator: true }),
        `${capability} (member)`,
      ).toBe(true);
      expect(
        capabilityAllowed({ capability, orgTier: null, platformOperator: true }),
        `${capability} (non-member)`,
      ).toBe(false);
    }
  });
  it("J3: 운영자가 아닌 직원은 그 단계 표대로만 — 스태프 단계는 cleaning.work 하나", () => {
    for (const capability of CAPABILITY_KEYS) {
      expect(capabilityAllowed({ capability, orgTier: "staff", platformOperator: false }), capability).toBe(
        capability === "cleaning.work",
      );
    }
  });
  it("어드민 단계는 모든 키, 매니저 단계는 어드민의 부분집합", () => {
    for (const capability of CAPABILITY_KEYS) {
      expect(tierCan("admin", capability), capability).toBe(true);
      if (tierCan("manager", capability)) expect(tierCan("admin", capability), capability).toBe(true);
    }
    expect(new Set(TIER_CAPABILITIES.admin)).toEqual(new Set(CAPABILITY_KEYS));
  });

  it("세 단계 모두 같은 단계면 같은 답(사람마다 더하거나 빼는 길 없음 — J-D10)", () => {
    for (const orgTier of ORG_TIERS) {
      for (const capability of CAPABILITY_KEYS) {
        expect(capabilityAllowed({ capability, orgTier, platformOperator: false }), `${orgTier} ${capability}`).toBe(
          tierCan(orgTier, capability),
        );
      }
    }
  });

  it("관리자 웹 · 분실물 처리는 스태프 단계가 못 받는다", () => {
    expect(tierCan("staff", "admin_web.access")).toBe(false);
    expect(tierCan("staff", "lost_found.handle")).toBe(false);
    expect(tierCan("manager", "admin_web.access")).toBe(true);
  });
});
