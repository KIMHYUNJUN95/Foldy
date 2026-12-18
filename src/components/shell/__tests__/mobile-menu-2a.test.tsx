import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  mobileSidebarNavigation,
  mobileOpsAdminNavigation,
  mobileNavActivityLog,
} from "@/config/navigation";
import { MobileSideNav, useNavCollapsed } from "../mobile-side-nav";
import { sidebarLabels } from "@/lib/sidebar-i18n";
import { mobileDrawerItems, matches, menuGroups, MobileMenuPanel } from "../mobile-menu-panel";

vi.mock("@/app/auth/actions", () => ({ signOut: vi.fn() }));
vi.mock("@/actions/organization-switch", () => ({
  switchOrganization: vi.fn(),
}));
vi.mock("@/lib/org-switch-client", () => ({ finishOrgSwitch: vi.fn() }));

describe("2A 메뉴", () => {
  it("태블릿 첫 렌더는 아이콘 레일로 시작한다", () => {
    function Probe() {
      const [collapsed] = useNavCollapsed();
      return <span>{String(collapsed)}</span>;
    }
    expect(renderToStaticMarkup(<Probe />)).toBe("<span>true</span>");
  });
  it.each(["ko", "ja", "en"] as const)(
    "%s 권한으로 거른 목록의 각 항목을 한 번씩 그린다",
    (locale) => {
      const menu = [...mobileSidebarNavigation],
        ops = [...mobileOpsAdminNavigation];
      const { top, groups } = menuGroups(menu, ops, locale, "ops");
      expect(top.map((i) => i.id)).toEqual(["home", "handoffs"]);
      expect(
        [...top, ...groups.flatMap((g) => g.items)].map((i) => i.id).sort(),
      ).toEqual([...menu, ...ops].map((i) => i.id).sort());
      expect(groups.map((g) => g.id)).toEqual(["rooms", "guests", "work", "people", "ops", "settings"]);
      expect(groups.find((g) => g.id === "ops")?.items[0].id).toBe("ops-calendar");
      expect(groups.find((g) => g.id === "work")?.items[0].id).toBe("tasks");
      expect(groups.find((g) => g.id === "settings")?.items.map((item) => item.id)).toContain("ai-settings");
      const restricted = menuGroups(
        menu.filter((i) => i.id === "cleaning"),
        [],
        locale,
        "ops",
      );
      expect(restricted.groups.map((g) => g.id)).toEqual(["rooms"]);
      expect(restricted.top).toEqual([]);
    },
  );
  it("응대 권한에 따라 피드백만 보이거나 메시지와 별도 표시한다", () => {
    for (const capabilities of [[], ["guest_messages.view"]]) {
      const session = { capabilities };
      const menu = mobileDrawerItems(session);
      expect(menu.filter((i) => i.id === "complaints")).toHaveLength(1);
      expect(menu.filter((i) => i.id === "messages")).toHaveLength(capabilities.length);
      expect(menu.filter((i) => matches(i, "피드백", session)).map((i) => i.id)).toEqual(["complaints"]);
      expect(menu.filter((i) => matches(i, "손님 메시지", session))).toHaveLength(capabilities.length);
      expect(menu.some((i) => matches(i, "오늘 내 방", session))).toBe(menu.some((i) => i.id === "my-rooms"));
    }
  });
  function renderPanel(
    showLog: boolean,
    initialGroup?: string,
    badges: Record<string, number> = {},
    hideRequests = false,
  ) {
    return renderToStaticMarkup(
      <MobileMenuPanel
        initialGroup={initialGroup}
        session={null}
        badges={badges}
        activeItem="attendance"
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
        locale="ko"
        menuItems={mobileSidebarNavigation.filter(
          (i) => !hideRequests || i.id !== "requests",
        )}
        onClose={() => {}}
        open
        opsItems={[]}
        opsTitle="ops"
        userName="Kim"
        userSub="Team"
        pinnedItems={showLog ? [mobileNavActivityLog] : []}
      />,
    );
  }
  it("접힌 묶음은 한 점과 접근성 이름, 펼친 묶음은 원래 숫자를 표시한다", () => {
    const badges = { cleaning: 1, requests: 3 };
    const collapsed = renderPanel(true, "", badges);
    expect(collapsed.match(/class="mm__dot"/g)).toHaveLength(1);
    expect(collapsed).toContain('aria-label="객실 운영, 객실 정비 1, 현장 업무 요청 3"');
    const expanded = renderPanel(true, "rooms", badges);
    expect(expanded).not.toContain("mm__dot");
    expect(expanded).toContain('class="mm__row-count">3');
  });
  it("권한 밖 항목과 0건은 점과 접근성 이름에 포함하지 않는다", () => {
    const html = renderPanel(true, "", { cleaning: 0, requests: 3 }, true);
    expect(html).not.toContain("mm__dot");
    expect(html).not.toContain("현장 업무 요청 3");
  });
  it.each([0, 3])(
    "태블릿 레일에서도 권한이 있는 항목만 표시한다 %s",
    (count) => {
      const html = renderToStaticMarkup(
        <MobileSideNav
          badges={{ requests: count, cleaning: 1 }}
          editIcon={null}
          labels={{
            menu: "menu",
            edit: "edit",
            editBottomBar: "edit",
            notifications: "n",
            account: "a",
            logout: "l",
            collapse: "c",
            expand: "e",
          }}
          locale="ko"
          menuItems={mobileSidebarNavigation.filter((i) => i.id === "requests")}
          onMenu={() => {}}
          onEdit={() => {}}
          opsItems={[]}
          opsTitle="ops"
          tabItems={mobileSidebarNavigation.filter((i) => i.id === "requests")}
          tabBadges={{ requests: 105 }}
          userName="Kim"
          userRole="staff"
        />,
      );
      expect(html).toContain('aria-label="현장 업무 요청 (105)"');
      expect(html.includes("mm__dot--rail")).toBe(count > 0);
      expect(html.includes('aria-label="객실 운영, 현장 업무 요청 3"')).toBe(count > 0);
      expect(html).not.toContain("객실 정비 1");
    },
  );
  it("모바일 서랍은 활성 화면이 있어도 첫 열기에 모든 묶음을 접는다", () => {
    const html = renderPanel(true, "");
    expect(html).toContain(sidebarLabels.ko.people);
    expect(html).not.toContain('aria-expanded="true"');
  });
  it("태블릿에서 고른 묶음은 활성 화면보다 우선한다", () => {
    const html = renderPanel(true, "rooms");
    expect(html.match(/aria-expanded="true"/g)).toHaveLength(1);
    expect(html).toContain('aria-expanded="true">객실 운영');
  });
  it.each([true, false])(
    "선택한 묶음만 펼치고 고정 로그 권한을 따른다 %s",
    (showLog) => {
      const html = renderPanel(showLog);
      expect(html.match(/aria-expanded="true"/g)).toHaveLength(1);
      expect(html).toContain(`aria-expanded="true">${sidebarLabels.ko.people}`);
      expect(html.includes("/mobile/activity-log")).toBe(showLog);
      expect(html).toContain("/mobile/bugs");
      expect(html).toContain("fill=identity");
    },
  );
});
