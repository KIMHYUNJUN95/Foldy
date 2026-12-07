import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const NEW_ORG = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const OLD_ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER = "11111111-1111-4111-8111-111111111111";

const h = vi.hoisted(() => ({
  existingActive: 0,
  /** 이미 active 인 회사 id 들(길이 = existingActive) — 막이 판정이 코드의 회사와 비교한다. */
  activeOrgs: [] as string[],
  inviteOrg: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" as string | null,
  /** 코드 행의 나머지 칸 · 회사 상태 · 조회 오류 주입. */
  invite: {} as Record<string, unknown>,
  orgStatus: "active",
  membershipError: false,
  inviteError: false,
  profileUpserts: 0,
  profileUpdates: [] as Array<Record<string, unknown>>,
  audits: [] as Array<Record<string, unknown>>,
  order: [] as string[],
}));

vi.mock("next/headers", () => ({ headers: async () => new Headers({ "user-agent": "iPhone" }) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));
vi.mock("@/lib/invite-attempt-limiter", () => ({ takeInviteAttempt: async () => true }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/supabase/server", () => ({
  getSupabaseServerClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: USER } }, error: null }) },
  }),
}));
vi.mock("@/lib/supabase/service", () => ({
  getSupabaseServiceClient: () => ({
    rpc: async () => {
      h.order.push("rpc");
      return { data: [{ organization_id: NEW_ORG, role: "part_time_staff", status: "active" }], error: null };
    },
    from: (table: string) => ({
      select: () => ({
        eq: () => ({
          eq: async () => {
            h.order.push(`count:${table}`);
            if (h.membershipError) return { count: null, data: null, error: { code: "XX000" } };
            return {
              count: h.existingActive,
              data: h.activeOrgs.map((organization_id) => ({ organization_id })),
              error: null,
            };
          },
          maybeSingle: async () => {
            h.order.push(`invite:${table}`);
            if (table === "organizations") return { data: { status: h.orgStatus }, error: null };
            if (h.inviteError) return { data: null, error: { code: "XX000" } };
            return {
              data: h.inviteOrg
                ? {
                    organization_id: h.inviteOrg,
                    is_active: true,
                    expires_at: null,
                    max_uses: null,
                    used_count: 0,
                    ...h.invite,
                  }
                : null,
              error: null,
            };
          },
        }),
      }),
      upsert: async () => {
        h.profileUpserts += 1;
        return { error: null };
      },
      update: (values: Record<string, unknown>) => ({
        eq: async () => {
          if (table === "profiles") h.profileUpdates.push(values);
          return { error: null };
        },
      }),
      insert: async (row: Record<string, unknown>) => {
        if (table === "audit_logs") h.audits.push(row);
        return { error: null };
      },
    }),
  }),
}));

import { completeProfile, joinOrganizationWithInviteCode, joinWithInviteCode, submitOnboardingProfile } from "@/app/onboarding/actions";

  beforeEach(() => {
    h.existingActive = 0;
    h.activeOrgs = [];
    h.inviteOrg = NEW_ORG;
    h.invite = {};
    h.orgStatus = "active";
    h.membershipError = false;
    h.inviteError = false;
    h.profileUpserts = 0;
    h.profileUpdates = [];
    h.audits = [];
    h.order = [];
  });

describe("초대 코드로 다른 회사에 들어가기 = 회사 바꾸기 (ALLOW_CROSS_ORG_JOIN=true 일 때)", () => {
  beforeEach(() => {
    vi.stubEnv("ALLOW_CROSS_ORG_JOIN", "true");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("처음 들어가는 회사(다른 active 소속 없음) → orgChanged 없음 · 감사 기록 없음", async () => {
    const result = await joinWithInviteCode({ inviteCode: "ABCD2345", next: "" });
    expect(result).toEqual({ ok: true, redirectTo: "/mobile" });
    expect(h.profileUpdates).toEqual([{ last_used_organization_id: NEW_ORG }]);
    expect(h.audits).toEqual([]);
  });

  it("이미 다른 회사 active 소속이 있으면 → 새 회사로 바꾸고 orgChanged · 바꾸기와 같은 감사 한 줄", async () => {
    h.existingActive = 1;
    h.activeOrgs = [OLD_ORG];
    const result = await joinWithInviteCode({ inviteCode: "ABCD2345", next: "" });
    expect(result).toEqual({ ok: true, redirectTo: "/mobile", orgChanged: true });
    // 가입 전에 센다 — 가입 뒤에 세면 방금 생긴 소속이 섞인다.
    expect(h.order).toEqual(["count:memberships", "rpc"]);
    expect(h.profileUpdates).toEqual([{ last_used_organization_id: NEW_ORG }]);
    expect(h.audits).toEqual([
      {
        organization_id: NEW_ORG,
        actor_user_id: USER,
        action: "organization.switch",
        target_type: "organization",
        target_id: NEW_ORG,
        metadata: {},
      },
    ]);
  });
});

// PMS 0-F 임시 막이 — 기본값(ALLOW_CROSS_ORG_JOIN 없음)에서는 다른 회사 합류를 가입 「전에」 막는다.
describe("0-F 임시 막이 — 다른 회사에 active 소속이 있으면 초대 코드 합류 거절", () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
    delete process.env.ALLOW_CROSS_ORG_JOIN;
  });

  it("A 에 active + B 코드 → other_org_membership · RPC 안 부름 · last_used 안 바뀜 · 감사 없음", async () => {
    h.existingActive = 1;
    h.activeOrgs = [OLD_ORG];
    const result = await joinWithInviteCode({ inviteCode: "ABCD2345", next: "" });
    expect(result).toEqual({ ok: false, errorKey: "other_org_membership" });
    expect(h.order).not.toContain("rpc");
    expect(h.profileUpdates).toEqual([]);
    expect(h.audits).toEqual([]);
  });

  it("A 에 active + A 코드 → 그대로 들어감(오래된 회사 다시 입장)", async () => {
    h.existingActive = 1;
    h.activeOrgs = [NEW_ORG];
    const result = await joinWithInviteCode({ inviteCode: "ABCD2345", next: "" });
    expect(result).toMatchObject({ ok: true });
    expect(h.order).toContain("rpc");
  });

  it("active 소속 없음 → 영향 없음", async () => {
    const result = await joinWithInviteCode({ inviteCode: "ABCD2345", next: "" });
    expect(result).toEqual({ ok: true, redirectTo: "/mobile" });
    expect(h.profileUpdates).toEqual([{ last_used_organization_id: NEW_ORG }]);
  });

  it("코드를 못 찾으면(이상한 코드) 막이는 통과 — 평소 오류는 RPC 가 낸다", async () => {
    h.existingActive = 1;
    h.activeOrgs = [OLD_ORG];
    h.inviteOrg = null;
    const result = await joinWithInviteCode({ inviteCode: "ABCD2345", next: "" });
    expect(h.order).toContain("rpc");
    expect(result).toMatchObject({ ok: true });
  });

  it("소속 조회 오류 → 막음(안전 쪽)", async () => {
    h.membershipError = true;
    const result = await joinWithInviteCode({ inviteCode: "ABCD2345", next: "" });
    expect(result).toEqual({ ok: false, errorKey: "other_org_membership" });
    expect(h.order).not.toContain("rpc");
  });

  it("코드 조회 오류 → 막음(안전 쪽)", async () => {
    h.existingActive = 1;
    h.activeOrgs = [OLD_ORG];
    h.inviteError = true;
    const result = await joinWithInviteCode({ inviteCode: "ABCD2345", next: "" });
    expect(result).toEqual({ ok: false, errorKey: "other_org_membership" });
    expect(h.order).not.toContain("rpc");
  });

  it.each([
    ["꺼진 코드", { is_active: false }, "active"],
    ["만료된 코드", { expires_at: "2000-01-01T00:00:00Z" }, "active"],
    ["다 쓴 코드", { max_uses: 1, used_count: 1 }, "active"],
    ["정지된 회사의 코드", {}, "suspended"],
  ])("%s → 막이는 통과(RPC 가 평소 오류로 거른다 — 코드 존재 여부를 알려 주지 않음)", async (_n, invite, orgStatus) => {
    h.existingActive = 1;
    h.activeOrgs = [OLD_ORG];
    h.invite = invite;
    h.orgStatus = orgStatus;
    await joinWithInviteCode({ inviteCode: "ABCD2345", next: "" });
    expect(h.order).toContain("rpc");
  });

  it("joinOrganizationWithInviteCode(폼) → /onboarding?error=other_org_membership · RPC 안 부름", async () => {
    h.existingActive = 1;
    h.activeOrgs = [OLD_ORG];
    const fd = new FormData();
    fd.set("inviteCode", "ABCD2345");
    await expect(joinOrganizationWithInviteCode(fd)).rejects.toThrow(
      "redirect:/onboarding?error=other_org_membership",
    );
    expect(h.order).not.toContain("rpc");
    expect(h.profileUpdates).toEqual([]);
  });

  const submitInput = {
    identity: { nationality: "KR", nameKo: "홍길동", nameJa: "ホン", nameEn: "Hong", nameKatakana: "ホン" },
    birthDate: "1990-01-01",
    gender: "male",
    phoneNumber: "010-1234-5678",
    preferredLanguage: "ko",
    inviteCode: "ABCD2345",
    next: "",
  };

  it("submitOnboardingProfile 막힘 → 프로필 저장 안 함 · RPC 안 부름", async () => {
    h.existingActive = 1;
    h.activeOrgs = [OLD_ORG];
    const result = await submitOnboardingProfile(submitInput);
    expect(result).toEqual({ ok: false, errorKey: "other_org_membership" });
    expect(h.profileUpserts).toBe(0);
    expect(h.order).not.toContain("rpc");
  });

  it("completeProfile(폼) 막힘 → 프로필 저장 안 함 · RPC 안 부름 · ?error=other_org_membership", async () => {
    h.existingActive = 1;
    h.activeOrgs = [OLD_ORG];
    const fd = new FormData();
    fd.set("name", "홍길동");
    fd.set("birthDate", "1990-01-01");
    fd.set("gender", "male");
    fd.set("phoneNumber", "010-1234-5678");
    fd.set("preferredLanguage", "ko");
    fd.set("inviteCode", "ABCD2345");
    await expect(completeProfile(fd)).rejects.toThrow("redirect:/onboarding?error=other_org_membership");
    expect(h.profileUpserts).toBe(0);
    expect(h.order).not.toContain("rpc");
  });
});
