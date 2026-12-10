// 0-G G2 → 0-J J3(단계) — 서버 리졸버 경로도 사례표(`G2_CAPABILITY_PARITY_CASES`)와 같은 답을 내는가. DB `has_capability` 와 같은 규칙:
// 대상 사람 권한 패널(`resolveCapabilities`) · 다른 사람 판정(`memberCapabilities`) · 알림 받는 사람(`memberIdsWithCapability`).
// 실제 DB 를 부르지 않는다(가짜 표).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createComplaintsFakeDb } from "./complaints-fake-db";
import { G2_CAPABILITY_PARITY_CASES, G2_PARITY_KEYS, G2_PARITY_ROLE_TIER, type G2ParityCase } from "./g2-capability-parity-cases";

vi.mock("server-only", () => ({}));

let db: ReturnType<typeof createComplaintsFakeDb>;
vi.mock("@/lib/supabase/service", () => ({
  getSupabaseServiceClient: () => ({ from: (table: string) => db.client.from(table) }),
}));

import { memberCapabilities, memberIdsWithCapability, resolveCapabilities } from "@/lib/capabilities-server";

const ORG = "org-g2";
const uid = (i: number) => `u-${i}`;

/** 사례 하나 = 사람 하나. 멤버십(단계 포함) · 운영자 행 · 그 키의 부여/차단 행을 깐다 — 부여/차단은 J3 부터 무시돼야 한다. */
function seed(cases: readonly G2ParityCase[]) {
  const memberships: Record<string, unknown>[] = [];
  const platform_admins: Record<string, unknown>[] = [];
  const overrides: Record<string, unknown>[] = [];
  cases.forEach((c, i) => {
    const user = uid(i);
    if (c.membership === "active") {
      memberships.push({ id: `m-${i}`, organization_id: ORG, user_id: user, role: c.role, tier: G2_PARITY_ROLE_TIER[c.role], status: "active" });
    }
    // 운영자가 아닌 사람도 꺼진 운영자 행을 둔다 — is_active 를 보지 않으면 걸린다.
    platform_admins.push({ id: `pa-${i}`, user_id: user, role: "developer_super_admin", is_active: c.operator });
    const add = (effect: "grant" | "deny") =>
      overrides.push({
        id: `ov-${i}-${effect}`,
        organization_id: ORG,
        user_id: user,
        permission_key: c.key,
        effect,
        revoked_at: null,
        expires_at: null,
      });
    if (c.override === "granted" || c.override === "granted_and_denied") add("grant");
    if (c.override === "denied" || c.override === "granted_and_denied") add("deny");
  });
  db = createComplaintsFakeDb({ tables: { memberships, platform_admins, membership_permission_overrides: overrides } });
}

beforeEach(() => seed(G2_CAPABILITY_PARITY_CASES));

describe("G2 서버 리졸버 ↔ 사례표", () => {
  it("resolveCapabilities(대상 사람 패널) — 활성 멤버 사례 전부 같은 답(대상의 운영자 여부를 서버가 읽음)", async () => {
    const results = await Promise.all(
      G2_CAPABILITY_PARITY_CASES.map(async (c, i) => {
        if (c.membership !== "active") return null;
        const caps = await resolveCapabilities({ organizationId: ORG, userId: uid(i) });
        return [c.id, caps.includes(c.key), c.expected] as const;
      }),
    );
    const mismatches = results.filter((r): r is NonNullable<typeof r> => r !== null && r[1] !== r[2]);
    expect(mismatches).toEqual([]);
  });

  it("memberCapabilities — 모든 사례 같은 답(멤버 아닌 운영자는 아무것도)", async () => {
    const results = await Promise.all(
      G2_CAPABILITY_PARITY_CASES.map(async (c, i) => {
        const caps = await memberCapabilities(ORG, uid(i));
        return [c.id, caps.includes(c.key), c.expected] as const;
      }),
    );
    expect(results.filter((r) => r[1] !== r[2])).toEqual([]);
  });

  it("memberIdsWithCapability(알림 받는 사람) — 그 회사 활성 멤버인 운영자도 들어간다, 모든 사례 같은 답", async () => {
    const mismatches: string[] = [];
    for (const key of G2_PARITY_KEYS) {
      const ids = new Set(await memberIdsWithCapability(ORG, key));
      G2_CAPABILITY_PARITY_CASES.forEach((c, i) => {
        if (c.key === key && ids.has(uid(i)) !== c.expected) mismatches.push(c.id);
      });
    }
    expect(mismatches).toEqual([]);
  });

  it("memberIdsWithCapability — 운영자 행을 못 읽으면 아무에게도 보내지 않는다(닫기)", async () => {
    db = createComplaintsFakeDb({
      tables: {
        memberships: [{ id: "m", organization_id: ORG, user_id: "u", role: "owner", tier: "admin", status: "active" }],
        platform_admins: [],
        membership_permission_overrides: [],
      },
      failSelect: (table) => (table === "platform_admins" ? { code: "XX000", message: "down" } : null),
    });
    expect(await memberIdsWithCapability(ORG, "user.manage")).toEqual([]);
  });
});
