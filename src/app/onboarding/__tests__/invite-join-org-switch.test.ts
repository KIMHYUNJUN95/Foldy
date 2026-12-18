import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const NEW_ORG = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const USER = "11111111-1111-4111-8111-111111111111";

const h = vi.hoisted(() => ({
  existingActive: 0,
  profileUpdates: [] as Array<Record<string, unknown>>,
  audits: [] as Array<Record<string, unknown>>,
  joins: [] as Array<Record<string, unknown>>,
  order: [] as string[],
  attempts: 0,
  upserts: 0,
  inviteOk: true,
}));

vi.mock("@/lib/invite-attempt-limiter", () => ({
  // 사용자당 10번까지만 허용 — 11번째부터 false(실제 한도와 같은 모양).
  takeInviteAttempt: async () => ++h.attempts <= 10,
}));
// 단계 없는 옛 코드 등 쓸 수 없는 코드 — 미리보기와 같은 검증을 가입 RPC 앞에서도 한다(0-J J6c).
vi.mock("@/lib/auth-invite", () => ({
  validateInviteCode: async () => {
    h.order.push("validate");
    return h.inviteOk
      ? { ok: true, organizationId: NEW_ORG, tier: "staff", employmentType: null }
      : { ok: false, error: "inactive" };
  },
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "user-agent": "iPhone" }) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));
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
          eq: () => ({
            then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) => {
              h.order.push(`count:${table}`);
              return Promise.resolve({ count: h.existingActive, error: null }).then(resolve, reject);
            },
            // 가입 뒤 도착 화면 — 멤버십 줄의 단계 · 팀 종류(0-J J6c, 역할 아님)
            maybeSingle: async () => ({ data: { tier: "staff", teams: { kind: "field" } }, error: null }),
          }),
        }),
      }),
      upsert: async () => {
        h.upserts += 1;
        return { error: null };
      },
      update: (values: Record<string, unknown>) => ({
        eq: async () => {
          if (table === "profiles") h.profileUpdates.push(values);
          return { error: null };
        },
      }),
      insert: async (row: Record<string, unknown>) => {
        if (table === "audit_logs") {
          // 가입 기록(member.join)은 h.joins 로 따로 본다 — h.audits 는 회사 바꾸기 감사만.
          for (const r of (Array.isArray(row) ? row : [row]) as Array<Record<string, unknown>>) (r.action === "member.join" ? h.joins : h.audits).push(r);
        }
        return { error: null };
      },
    }),
  }),
}));

import { completeProfile, joinOrganizationWithInviteCode, joinWithInviteCode, submitOnboardingProfile } from "@/app/onboarding/actions";

beforeEach(() => {
  h.existingActive = 0;
  h.profileUpdates = [];
  h.audits = [];
  h.joins = [];
  h.order = [];
  h.attempts = 0;
  h.upserts = 0;
  h.inviteOk = true;
});

describe("초대 코드로 다른 회사에 들어가기 = 회사 바꾸기", () => {
  it("처음 들어가는 회사(다른 active 소속 없음) → orgChanged 없음 · 감사 기록 없음", async () => {
    const result = await joinWithInviteCode({ inviteCode: "ABCD2345", next: "" });
    expect(result).toEqual({ ok: true, redirectTo: "/mobile" });
    expect(h.profileUpdates).toEqual([{ last_used_organization_id: NEW_ORG }]);
    expect(h.audits).toEqual([]);
    // 가입은 새 회사 로그에 한 줄(회사 id 는 초대 코드의 회사).
    expect(h.joins).toEqual([expect.objectContaining({ action: "member.join", organization_id: NEW_ORG, feature: "users" })]);
  });

  it("이미 다른 회사 active 소속이 있으면 → 새 회사로 바꾸고 orgChanged · 바꾸기와 같은 감사 한 줄", async () => {
    h.existingActive = 1;
    const result = await joinWithInviteCode({ inviteCode: "ABCD2345", next: "" });
    expect(result).toEqual({ ok: true, redirectTo: "/mobile", orgChanged: true });
    // 가입 전에 센다 — 가입 뒤에 세면 방금 생긴 소속이 섞인다.
    expect(h.order).toEqual(["validate", "count:memberships", "rpc"]);
    expect(h.profileUpdates).toEqual([{ last_used_organization_id: NEW_ORG }]);
    expect(h.audits).toEqual([
      expect.objectContaining({
        feature: "users",
        organization_id: NEW_ORG,
        actor_user_id: USER,
        action: "organization.switch",
        target_type: "organization",
        target_id: NEW_ORG,
        metadata: {},
      }),
    ]);
  });
});

describe("초대 코드 시도 제한 — 11번째 시도부터 막힘", () => {
  const submitInput = {
    identity: { nationality: "KR", nameKo: "홍길동", nameJa: "ホン", nameEn: "Hong", nameKatakana: "ホン" },
    birthDate: "1990-01-01",
    gender: "male",
    phoneNumber: "010-1234-5678",
    preferredLanguage: "ko",
    inviteCode: "ABCD2345",
    next: "",
  };

  it("joinWithInviteCode: 10번은 RPC 까지 가고 11번째는 invite_rate_limited · RPC 안 부름", async () => {
    for (let i = 0; i < 10; i++) await joinWithInviteCode({ inviteCode: "ABCD2345", next: "" });
    expect(h.order.filter((x) => x === "rpc")).toHaveLength(10);
    const result = await joinWithInviteCode({ inviteCode: "ABCD2345", next: "" });
    expect(result).toEqual({ ok: false, errorKey: "invite_rate_limited" });
    expect(h.order.filter((x) => x === "rpc")).toHaveLength(10);
  });

  it("submitOnboardingProfile: 11번째는 invite_rate_limited · RPC 안 부름", async () => {
    for (let i = 0; i < 10; i++) await submitOnboardingProfile(submitInput);
    const before = h.order.filter((x) => x === "rpc").length;
    const result = await submitOnboardingProfile(submitInput);
    expect(result).toEqual({ ok: false, errorKey: "invite_rate_limited" });
    expect(h.order.filter((x) => x === "rpc")).toHaveLength(before);
  });

  it("submitOnboardingProfile: 한도를 넘으면 프로필도 저장하지 않는다", async () => {
    h.attempts = 10;
    const result = await submitOnboardingProfile(submitInput);
    expect(result).toEqual({ ok: false, errorKey: "invite_rate_limited" });
    expect(h.upserts).toBe(0);
    expect(h.order).not.toContain("rpc");
  });

  it("joinOrganizationWithInviteCode(폼): 한도를 넘으면 ?error=invite_rate_limited · RPC 안 부름", async () => {
    h.attempts = 10;
    const fd = new FormData();
    fd.set("inviteCode", "ABCD2345");
    await expect(joinOrganizationWithInviteCode(fd)).rejects.toThrow("redirect:/onboarding?error=invite_rate_limited");
    expect(h.order).not.toContain("rpc");
  });

  it("joinOrganizationWithInviteCode(폼): 한 번 시도 = 한 번만 센다", async () => {
    const fd = new FormData();
    fd.set("inviteCode", "ABCD2345");
    await joinOrganizationWithInviteCode(fd).catch(() => {});
    expect(h.attempts).toBe(1);
  });

  const profileForm = () => {
    const fd = new FormData();
    fd.set("name", "홍길동");
    fd.set("birthDate", "1990-01-01");
    fd.set("gender", "male");
    fd.set("phoneNumber", "010-1234-5678");
    fd.set("preferredLanguage", "ko");
    fd.set("inviteCode", "ABCD2345");
    return fd;
  };

  it("completeProfile(폼): 한도를 넘으면 프로필 저장 안 함 · RPC 안 부름", async () => {
    h.attempts = 10;
    await expect(completeProfile(profileForm())).rejects.toThrow("redirect:/onboarding?error=invite_rate_limited");
    expect(h.upserts).toBe(0);
    expect(h.order).not.toContain("rpc");
  });

  it("completeProfile(폼): 한 번 시도 = 한 번만 센다", async () => {
    await completeProfile(profileForm()).catch(() => {});
    expect(h.attempts).toBe(1);
    expect(h.upserts).toBe(1);
  });
});

describe("쓸 수 없는 초대 코드(단계 빈 옛 코드 등) — 가입 RPC 를 부르지 않는다(0-J J6c)", () => {
  const submitInput = {
    identity: { nationality: "KR", nameKo: "홍길동", nameJa: "ホン", nameEn: "Hong", nameKatakana: "ホン" },
    birthDate: "1990-01-01",
    gender: "male",
    phoneNumber: "010-1234-5678",
    preferredLanguage: "ko",
    inviteCode: "ABCD2345",
    next: "",
  };
  const profileForm = () => {
    const fd = new FormData();
    fd.set("name", "홍길동");
    fd.set("birthDate", "1990-01-01");
    fd.set("gender", "male");
    fd.set("phoneNumber", "010-1234-5678");
    fd.set("preferredLanguage", "ko");
    fd.set("inviteCode", "ABCD2345");
    return fd;
  };

  it("joinWithInviteCode: invalid_invite · RPC 0회 · 시도는 센다", async () => {
    h.inviteOk = false;
    expect(await joinWithInviteCode({ inviteCode: "ABCD2345", next: "" })).toEqual({ ok: false, errorKey: "invalid_invite" });
    expect(h.order).not.toContain("rpc");
    expect(h.attempts).toBe(1);
  });

  it("submitOnboardingProfile: invalid_invite · 프로필 저장 안 함 · RPC 0회", async () => {
    h.inviteOk = false;
    expect(await submitOnboardingProfile(submitInput)).toEqual({ ok: false, errorKey: "invalid_invite" });
    expect(h.upserts).toBe(0);
    expect(h.order).not.toContain("rpc");
    expect(h.attempts).toBe(1);
  });

  it("joinOrganizationWithInviteCode(폼): ?error=invalid_invite · RPC 0회", async () => {
    h.inviteOk = false;
    const fd = new FormData();
    fd.set("inviteCode", "ABCD2345");
    await expect(joinOrganizationWithInviteCode(fd)).rejects.toThrow("redirect:/onboarding?error=invalid_invite");
    expect(h.order).not.toContain("rpc");
  });

  it("completeProfile(폼): ?error=invalid_invite · 프로필 저장 안 함 · RPC 0회", async () => {
    h.inviteOk = false;
    await expect(completeProfile(profileForm())).rejects.toThrow("redirect:/onboarding?error=invalid_invite");
    expect(h.upserts).toBe(0);
    expect(h.order).not.toContain("rpc");
  });

  it("쓸 수 있는 코드는 그대로 — 검증 뒤 RPC", async () => {
    await joinWithInviteCode({ inviteCode: "ABCD2345", next: "" });
    await submitOnboardingProfile(submitInput);
    expect(h.order.filter((x) => x === "validate")).toHaveLength(2);
    expect(h.order.filter((x) => x === "rpc")).toHaveLength(2);
  });
});
