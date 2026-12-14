import { beforeEach, describe, expect, it, vi } from "vitest";

// 설정 첫 화면(/admin/settings) — 권한에 맞는 탭으로 보낸다. 0-D ④(2026-12-07): 플랫폼 운영자(0-G G1 — 예전 개발자 역할)는 숙소 정보보다 조직 설정이 먼저,
// 위 탭 권한이 하나도 없는 관리자는 숙소 정보로(회사가 있을 때).

type FakeSession = {
  user: { role: string; preferredLanguage: "ko"; platformOperator: boolean };
  organization: { id: string | null };
  capabilities: string[];
};
let session: FakeSession;

class Redirected extends Error {
  constructor(public to: string) {
    super(to);
  }
}

vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Redirected(to);
  },
}));
vi.mock("@/lib/admin-session", () => ({ requireAdminSession: vi.fn(async () => session) }));
vi.mock("@/lib/session", () => ({ hasOrganizationContext: (s: FakeSession) => Boolean(s.organization.id) }));
vi.mock("@/lib/integrations/access", () => ({ canOpenIntegrationsSettings: () => false }));
vi.mock("@/lib/ops-admin", () => ({ canWriteOpsCalendar: () => false }));
vi.mock("@/lib/i18n", () => ({
  getDictionary: () => ({ admin: { settings: { settingsTitle: "설정", errors: { forbidden: "권한 없음" } } } }),
}));
vi.mock("@/components/shell/admin-shell", () => ({ AdminShell: () => null }));
vi.mock("@/components/admin/settings/settings-white.css", () => ({}));

const { default: AdminSettingsPage } = await import("@/app/admin/settings/page");

async function landing(): Promise<string | null> {
  try {
    await AdminSettingsPage({});
    return null;
  } catch (error) {
    if (error instanceof Redirected) return error.to;
    throw error;
  }
}

beforeEach(() => {
  session = { user: { role: "office_admin", preferredLanguage: "ko", platformOperator: false }, organization: { id: "org-a" }, capabilities: [] };
});

describe("설정 첫 화면", () => {
  it("플랫폼 운영자도 회사 설정 탭으로 — 조직 설정은 G5 에서 운영자 콘솔(/ops)로 옮겼다", async () => {
    session.user.platformOperator = true;
    expect(await landing()).toBe("/admin/settings/properties");
  });
  it("운영자 아닌 대표는 조직 설정으로 가지 않는다", async () => {
    session.user.role = "owner";
    expect(await landing()).not.toBe("/admin/settings/organization");
  });
  it("(예전 표시) 운영자 표시 없이 역할 이름만으로는 조직 설정으로 가지 않는다", async () => {
    session.user.role = "developer_super_admin";
    expect(await landing()).not.toBe("/admin/settings/organization");
  });
  it("위 탭 권한이 없는 관리자는 숙소 정보로", async () => {
    expect(await landing()).toBe("/admin/settings/properties");
  });
  it("출퇴근 설정 권한이 있으면 그 탭이 먼저", async () => {
    session.capabilities = ["attendance.settings"];
    expect(await landing()).toBe("/admin/settings/attendance");
  });
  it("회사도 권한도 없으면 보내지 않고 안내만(무한 반복 없음)", async () => {
    session.organization.id = null;
    expect(await landing()).toBeNull();
  });
});
