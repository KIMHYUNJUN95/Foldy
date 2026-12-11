import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** 비공개 announcement-images 라우트(PMS 0-F 2026-12-08) — 로그인 · 세션의 선택 회사 · 그 공지를 읽을 수 있는 사람만 · 경로 장난 거절. */
type AnnRow = {
  id: string;
  organization_id: string;
  status: "draft" | "published" | "archived";
  target_scope: "everyone" | "roles";
  target_roles: string[];
  target_tiers: string[];
  target_employment_types: string[];
  target_team_ids: string[];
  created_by_user_id: string;
};
const state = vi.hoisted(() => ({
  session: null as null | {
    organization: { id: string };
    user: { id: string; role: string; platformOperator?: boolean };
    capabilities: string[];
  },
  signedPaths: [] as string[],
  signFails: false,
  announcements: [] as AnnRow[],
  annQueryFails: false,
  /** 받는 사람 후보 — null 이면 세션 역할의 기본값(단계 · 고용 형태)으로 만든다. [] = 활성 멤버 아님. */
  members: null as null | { userId: string; role: string; tier: string; employmentType: string; teamId: string | null }[],
  audienceFails: false,
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ getSupabaseServerClient: async () => ({}) }));
vi.mock("@/lib/capabilities-server", () => ({ memberCapabilities: async () => [] }));
vi.mock("@/lib/session", () => ({ getCurrentAppSession: async () => state.session }));
vi.mock("@/lib/announcement-audience-server", async () => {
  const { defaultTierForRole } = await import("@/config/capabilities");
  const { defaultEmploymentTypeForRole } = await import("@/lib/employment-type");
  return {
    loadAnnouncementAudienceMembers: async (_client: unknown, _org: string, options: { userIds?: string[] }) => {
      if (state.audienceFails) throw new Error("audience read failed");
      const session = state.session!;
      const members = state.members ?? [
        {
          userId: session.user.id,
          role: session.user.role,
          tier: defaultTierForRole(session.user.role as never),
          employmentType: defaultEmploymentTypeForRole(session.user.role),
          teamId: null,
        },
      ];
      return members.filter((m) => !options.userIds || options.userIds.includes(m.userId));
    },
  };
});
vi.mock("@/lib/supabase/service", () => ({
  getSupabaseServiceClient: () => ({
    from: (table: string) => {
      const filters: Record<string, string> = {};
      const q = {
        select: () => q,
        eq: (col: string, val: string) => {
          filters[col] = val;
          return q;
        },
        maybeSingle: async () => {
          if (table !== "announcements") throw new Error(`unexpected table ${table}`);
          if (state.annQueryFails) return { data: null, error: { code: "XX000" } };
          const row = state.announcements.find((r) =>
            Object.entries(filters).every(([k, v]) => (r as Record<string, unknown>)[k] === v),
          );
          return { data: row ?? null, error: null };
        },
      };
      return q;
    },
    storage: {
      from: (bucket: string) => ({
        createSignedUrl: async (path: string, ttl: number) => {
          state.signedPaths.push(path);
          if (state.signFails) return { data: null, error: { message: "Object not found" } };
          return {
            data: { signedUrl: `https://proj.supabase.co/storage/v1/object/sign/${bucket}/${path}?token=t&ttl=${ttl}` },
            error: null,
          };
        },
      }),
    },
  }),
}));

import { GET } from "@/app/api/announcement-images/[...path]/route";

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER_ORG = "33333333-3333-4333-8333-333333333333";
const ANN = "22222222-2222-4222-8222-222222222222";
const FILE = "44444444-4444-4444-8444-444444444444.jpg";
const PATH = `${ORG}/${ANN}/${FILE}`;

function get(path: string, query = "") {
  return GET(new NextRequest(`http://localhost/api/announcement-images/${path}${query}`));
}
function login(orgId = ORG, role = "office_admin", capabilities: string[] = [], userId = "u1") {
  state.session = { organization: { id: orgId }, user: { id: userId, role }, capabilities };
}
function announcement(patch: Partial<AnnRow> = {}): AnnRow {
  return {
    id: ANN,
    organization_id: ORG,
    status: "published",
    target_scope: "everyone",
    target_roles: [],
    target_tiers: [],
    target_employment_types: [],
    target_team_ids: [],
    created_by_user_id: "author",
    ...patch,
  };
}

beforeEach(() => {
  state.session = null;
  state.signedPaths = [];
  state.signFails = false;
  state.announcements = [announcement()];
  state.annQueryFails = false;
  state.members = null;
  state.audienceFails = false;
});

describe("GET /api/announcement-images/[...path]", () => {
  it("로그인 안 함 → 401 · no-store · 서명하지 않음", async () => {
    const res = await get(PATH);
    expect(res.status).toBe(401);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(state.signedPaths).toEqual([]);
  });

  it("선택 회사 사진 → 302 5분 서명 주소 · 저장 안 함(private, no-store) · referrer 헤더", async () => {
    login();
    const res = await get(PATH);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toContain("/object/sign/announcement-images/");
    expect(res.headers.get("location")).toContain("ttl=300");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(state.signedPaths).toEqual([PATH]);
  });

  it("다른 회사 사진 → 403 · 서명하지 않음", async () => {
    login(OTHER_ORG);
    const res = await get(PATH);
    expect(res.status).toBe(403);
    expect(state.signedPaths).toEqual([]);
  });

  it("플랫폼 전용 세션(`platform`) → 403", async () => {
    login("platform");
    expect((await get(PATH)).status).toBe(403);
  });

  describe("공지 읽기 판정(공지 목록 · 상세 · RLS 와 같은 규칙)", () => {
    // 옛 역할 칩 {office_admin} = 0-J J4 단계 admin(트리거 · 옮기기 규칙과 같음).
    const rolesOnly = () => announcement({ target_scope: "roles", target_roles: ["office_admin"], target_tiers: ["admin"] });

    it("역할 대상 공지 — 대상 밖 알바 403 · 서명하지 않음, 대상 역할 302", async () => {
      state.announcements = [rolesOnly()];
      login(ORG, "part_time_staff");
      expect((await get(PATH)).status).toBe(403);
      expect(state.signedPaths).toEqual([]);
      login(ORG, "office_admin");
      expect((await get(PATH)).status).toBe(302);
    });

    it("역할 대상 공지 — 대상 밖이어도 공지 작성 · 관리 권한이 있으면 302(관리 콘솔이 보여 줌)", async () => {
      state.announcements = [rolesOnly()];
      login(ORG, "staff", ["announcement.create"]);
      expect((await get(PATH)).status).toBe(302);
    });

    it("전체 대상 게시 공지 — 같은 회사 알바 302", async () => {
      login(ORG, "part_time_staff");
      expect((await get(PATH)).status).toBe(302);
    });

    it("0-J J4 — 대상은 역할이 아니라 단계 · 고용 형태 · 팀(이력이 시급이면 역할이 직원이어도 대상)", async () => {
      state.announcements = [announcement({ target_scope: "roles", target_tiers: ["staff"], target_employment_types: ["hourly"] })];
      login(ORG, "staff");
      expect((await get(PATH)).status).toBe(403);
      state.members = [{ userId: "u1", role: "staff", tier: "staff", employmentType: "hourly", teamId: null }];
      expect((await get(PATH)).status).toBe(302);
      state.announcements = [announcement({ target_scope: "roles", target_team_ids: ["team-a"] })];
      expect((await get(PATH)).status).toBe(403);
      state.members = [{ userId: "u1", role: "staff", tier: "staff", employmentType: "hourly", teamId: "team-a" }];
      expect((await get(PATH)).status).toBe(302);
    });

    it("0-J J4 — 활성 멤버가 아니면 전체 대상이어도 403, 받는 사람 읽기 실패도 닫힌 쪽 403", async () => {
      login(ORG, "staff");
      state.members = [];
      expect((await get(PATH)).status).toBe(403);
      state.members = null;
      state.audienceFails = true;
      expect((await get(PATH)).status).toBe(403);
      expect(state.signedPaths).toEqual([]);
    });

    it("임시 저장 — 작성자(작성 권한) 302 · 관리 권한 302 · 작성 권한만 있는 다른 사람 403 · 권한 없음 403", async () => {
      state.announcements = [announcement({ status: "draft", created_by_user_id: "writer" })];
      login(ORG, "office_admin", ["announcement.create"], "writer");
      expect((await get(PATH)).status).toBe(302);
      login(ORG, "office_admin", ["announcement.manage"]);
      expect((await get(PATH)).status).toBe(302);
      login(ORG, "office_admin", ["announcement.create"]);
      expect((await get(PATH)).status).toBe(403);
      login(ORG, "part_time_staff");
      expect((await get(PATH)).status).toBe(403);
    });

    it("보관 공지 — 대상이어도 일반 직원 403, 작성자 · 관리 권한 302", async () => {
      state.announcements = [announcement({ status: "archived", created_by_user_id: "writer" })];
      login(ORG, "part_time_staff");
      expect((await get(PATH)).status).toBe(403);
      login(ORG, "office_admin", [], "writer");
      expect((await get(PATH)).status).toBe(302);
      login(ORG, "office_admin", ["announcement.manage"]);
      expect((await get(PATH)).status).toBe(302);
    });

    it("공지 줄이 아직 없음(작성 중 미리 보기) — 작성 권한 302 · 없음 403", async () => {
      state.announcements = [];
      login(ORG, "office_admin", ["announcement.create"]);
      expect((await get(PATH)).status).toBe(302);
      login(ORG, "part_time_staff");
      expect((await get(PATH)).status).toBe(403);
    });

    it("다른 회사 공지 id 를 내 회사 경로에 넣어도 줄이 없는 것으로 본다(작성 권한 없으면 403)", async () => {
      state.announcements = [announcement({ organization_id: OTHER_ORG })];
      login(ORG, "part_time_staff");
      expect((await get(PATH)).status).toBe(403);
    });

    it("공지 조회 실패 → 403(모르면 막기) · 서명하지 않음", async () => {
      state.annQueryFails = true;
      login(ORG, "office_admin", ["announcement.manage"]);
      expect((await get(PATH)).status).toBe(403);
      expect(state.signedPaths).toEqual([]);
    });
  });

  it("0-G G2 — 운영자여도 권한 키 · 대상이 아니면 403(운영자 따로 통과 없음)", async () => {
    const operator = (caps: string[] = []) => {
      state.session = { organization: { id: ORG }, user: { id: "op", role: "part_time_staff", platformOperator: true }, capabilities: caps };
    };
    state.announcements = [announcement({ target_scope: "roles", target_roles: ["office_admin"], target_tiers: ["admin"] })];
    operator();
    expect((await get(PATH)).status).toBe(403);
    state.announcements = [announcement({ status: "draft" })];
    operator();
    expect((await get(PATH)).status).toBe(403);
    state.announcements = [];
    operator();
    expect((await get(PATH)).status).toBe(403);
    expect(state.signedPaths).toEqual([]);
    // 운영자 멤버는 세션 권한 목록에 모든 키가 들어 있어 키로 통과한다.
    state.announcements = [announcement({ status: "draft" })];
    operator(["announcement.manage"]);
    expect((await get(PATH)).status).toBe(302);
  });

  it("파일이 없거나 서명 실패 → 404", async () => {
    login();
    state.signFails = true;
    expect((await get(PATH)).status).toBe(404);
  });

  it("경로 장난 · 칸 수 · 모양 → 400, 세션 보기 전에 거절", async () => {
    login();
    const bad = [
      `${ORG}/${ANN}/..`,
      `${ORG}/${ANN}/%2E%2E`,
      `${ORG}/../${FILE}`,
      `${ORG}/%2E%2E/${FILE}`,
      `${ORG}/${ANN}/a%2Fb.jpg`,
      `${ORG}/${ANN}/sub/${FILE}`,
      `${ORG}/${FILE}`,
      `not-a-uuid/${ANN}/${FILE}`,
      `${ORG}/not-a-uuid/${FILE}`,
      `${ORG}/${ANN}/.hidden.jpg`,
      `${ORG}/${ANN}/a b.jpg`,
      `${ORG}/${ANN}/%E0%A4%A`,
    ];
    for (const path of bad) {
      expect((await get(path)).status, path).toBe(400);
    }
    expect(state.signedPaths).toEqual([]);
  });

  it("?as=json — 앱용 서명 주소 JSON · 오류도 JSON", async () => {
    login();
    const ok = await get(PATH, "?as=json");
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toBe("no-store");
    expect((await ok.json()).url).toContain("/object/sign/announcement-images/");
    state.session = null;
    const denied = await get(PATH, "?as=json");
    expect(denied.status).toBe(401);
    expect(await denied.json()).toEqual({ error: "unauthorized" });
  });
});
