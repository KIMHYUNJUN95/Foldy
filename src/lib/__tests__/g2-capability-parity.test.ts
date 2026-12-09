// 0-G G2 — TS 권한 판정 하나(`capabilityAllowed`)가 대조표와 같은 답을 내는지. 같은 표를 DB `has_capability` 결과와 비교한다
// (표 · 규칙: ./g2-capability-parity-cases.ts, 문서 17e §5 · §9 G2).
import { describe, expect, it } from "vitest";

import { CAPABILITY_KEYS, capabilityAllowed } from "@/config/capabilities";
import { G2_CAPABILITY_PARITY_CASES } from "./g2-capability-parity-cases";

describe("G2 대조표 — capabilityAllowed", () => {
  it("표는 256 칸", () => {
    expect(G2_CAPABILITY_PARITY_CASES).toHaveLength(256);
  });

  it.each(G2_CAPABILITY_PARITY_CASES.map((c) => [c.id, c] as const))("%s", (_id, c) => {
    const granted = c.override === "granted" || c.override === "granted_and_denied";
    const denied = c.override === "denied" || c.override === "granted_and_denied";
    expect(
      capabilityAllowed({
        capability: c.key,
        orgRole: c.membership === "active" ? c.role : null,
        granted,
        denied,
        platformOperator: c.operator,
      }),
    ).toBe(c.expected);
  });
});

describe("G2 — 운영자 규칙(모든 키)", () => {
  it("운영자 + 활성 멤버(아르바이트라도)는 모든 키를 갖는다 — 차단도 무시", () => {
    for (const capability of CAPABILITY_KEYS) {
      expect(
        capabilityAllowed({ capability, orgRole: "part_time_staff", granted: false, denied: true, platformOperator: true }),
        capability,
      ).toBe(true);
    }
  });

  it("운영자라도 멤버가 아닌 회사에서는 어떤 키도 없다(비상 접근은 G3)", () => {
    for (const capability of CAPABILITY_KEYS) {
      expect(
        capabilityAllowed({ capability, orgRole: null, granted: true, denied: false, platformOperator: true }),
        capability,
      ).toBe(false);
    }
  });
});
