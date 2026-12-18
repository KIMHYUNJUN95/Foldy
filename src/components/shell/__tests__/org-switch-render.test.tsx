import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// 서버 액션 · 로그아웃은 그리기만 검사하므로 가짜로 둔다(노드 환경이라 누름 · 초점은 화면에서 확인).
vi.mock("@/actions/organization-switch", () => ({ switchOrganization: vi.fn() }));
vi.mock("@/app/auth/actions", () => ({ signOut: vi.fn() }));
vi.mock("@/lib/org-switch-client", () => ({ finishOrgSwitch: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const { OrgSwitchList } = await import("@/components/shell/org-switch-list");
const { AdminAccountMenu } = await import("@/components/shell/admin-account-menu");
const { MobileMenuPanel } = await import("@/components/shell/mobile-menu-panel");
const { MobileSideNav } = await import("@/components/shell/mobile-side-nav");
const { getDictionary } = await import("@/lib/i18n");

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const two = [
  { id: A, name: "Alpha Stay", role: "owner" as const, tier: "admin" as const },
  { id: B, name: "Beta Rooms", role: "part_time_staff" as const, tier: "staff" as const },
];

describe("OrgSwitchList", () => {
  const ko = getDictionary("ko");
  const html = renderToStaticMarkup(
    <OrgSwitchList
      copy={{ switching: ko.orgSwitch.switching, failed: ko.orgSwitch.failed, unavailable: ko.orgSwitch.unavailable }}
      currentId={A}
      onClose={() => {}}
      organizations={two}
      roleLabels={ko.roles}
    />,
  );

  it("지금 회사만 aria-current, 줄마다 이름 · 그 회사 역할", () => {
    expect(html.match(/aria-current="true"/g)).toHaveLength(1);
    expect(html).toContain("Alpha Stay");
    expect(html).toContain(ko.roles.owner);
    expect(html).toContain(ko.roles.part_time_staff);
  });

  it("처음엔 이동 중 · 실패 안내 없음", () => {
    expect(html).not.toContain('role="status"');
    expect(html).not.toContain('role="alert"');
  });
});

describe("AdminAccountMenu — 닫힌 모양", () => {
  it("아바타가 메뉴를 여는 버튼", () => {
    const ko = getDictionary("ko");
    const html = renderToStaticMarkup(
      <AdminAccountMenu
        avatarLabel={ko.admin.console.account}
        copy={{ ...ko.orgSwitch, logout: ko.common.logout, opsConsole: ko.opsConsole.menuLink }}
        currentOrganizationId={A}
        orgName="Alpha Stay"
        organizations={two}
        role="owner"
        roleLabels={ko.roles}
        userName="김"
      />,
    );
    expect(html).toContain('aria-haspopup="menu"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('role="menu"');
  });
});

describe("MobileMenuPanel — 「다른 회사로 이동」 줄은 2곳 이상일 때만", () => {
  const render = (organizations: typeof two) => {
    const en = getDictionary("en");
    return renderToStaticMarkup(
      <MobileMenuPanel
        session={null}
        badges={{}}
        frequentItems={[]}
        labels={{
          accountSettings: "a",
          clear: "c",
          close: "x",
          comms: "m",
          frequent: "f",
          search: "s",
          searchEmpty: "e",
          work: "w",
        }}
        locale="en"
        menuItems={[]}
        onClose={() => {}}
        open
        opsItems={[]}
        opsTitle="o"
        orgSwitch={{
          copy: en.orgSwitch,
          currentId: A,
          organizations,
          roleLabels: en.roles,
          onOpen: () => {},
        }}
        userName="Kim"
        userSub="Alpha Stay · Owner"
      />,
    );
  };

  it("2곳 → 줄과 「1 more」", () => {
    const html = render(two);
    expect(html).toContain("Switch company");
    expect(html).toContain("1 more");
  });

  it("1곳 → 줄 없음(예전 그대로)", () => {
    expect(render(two.slice(0, 1))).not.toContain("Switch company");
  });
});

describe("MobileSideNav(태블릿 사이드바) — 「다른 회사로 이동」 줄은 2곳 이상일 때만", () => {
  const render = (organizations: typeof two) => {
    const en = getDictionary("en");
    return renderToStaticMarkup(
      <MobileSideNav
        badges={{}}
        editIcon={null}
        labels={{
          account: "a",
          collapse: "c",
          edit: "e",
          editBottomBar: "b",
          expand: "x",
          logout: "l",
          menu: "m",
          notifications: "n",
        }}
        locale="en"
        menuItems={[]}
        onEdit={() => {}}
        onMenu={() => {}}
        opsItems={[]}
        opsTitle="o"
        orgSwitch={{ copy: en.orgSwitch, currentId: A, organizations, roleLabels: en.roles, onOpen: () => {} }}
        tabItems={[]}
        userName="Kim"
        userRole="Owner"
      />,
    );
  };

  it("2곳 → 줄은 서되 「1 more」는 뺀다(248px 한 줄, 〉는 남김)", () => {
    const html = render(two);
    expect(html).toContain("Switch company");
    expect(html).not.toContain("1 more");
    expect(html).toContain("osw-mrow__chev");
  });

  it("1곳 → 줄 없음", () => {
    expect(render(two.slice(0, 1))).not.toContain("Switch company");
  });
});

describe("i18n — 세 언어 모두 같은 키 · {count} 자리표시", () => {
  it.each(["ko", "ja", "en"] as const)("%s", (locale) => {
    const d = getDictionary(locale).orgSwitch;
    for (const value of Object.values(d)) expect(typeof value).toBe("string");
    expect(d.moreCount).toContain("{count}");
  });
});
