import { readFileSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Eye } from "lucide-react";

// 저장소 · 서버 한 장은 가짜로 — 「다시 보이기」가 토스트 「되돌리기」와 같은 함수(showYuraAgain)를 쓰는지 본다.
const store = vi.hoisted(() => ({ hidden: true, showYuraAgain: () => {} }));
vi.mock("@/components/ai/yura-float-store", () => ({
  initYuraFloatPrefs: () => {},
  showYuraAgain: store.showYuraAgain,
  useYuraFloatPrefs: () => ({ freq: "important", hiddenUntil: 1, hidden: store.hidden }),
}));
vi.mock("@/components/ai/yura-snapshot", () => ({
  useYuraSnapshotFlag: (_owner: string, enabled: boolean) => enabled,
}));
vi.mock("@/app/auth/actions", () => ({ signOut: vi.fn() }));
vi.mock("@/actions/organization-switch", () => ({ switchOrganization: vi.fn() }));
vi.mock("@/lib/org-switch-client", () => ({ finishOrgSwitch: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { useYuraRestore } from "@/components/ai/yura-restore";
import { MobileSideNav } from "@/components/shell/mobile-side-nav";

function probe(canView: boolean) {
  let out: ReturnType<typeof useYuraRestore> | null = null;
  function Probe() {
    out = useYuraRestore("mobile", "u1", "o1", canView);
    return null;
  }
  renderToStaticMarkup(<Probe />);
  return out as unknown as ReturnType<typeof useYuraRestore>;
}

describe("useYuraRestore", () => {
  it("누르면 공용 showYuraAgain — 따로 만든 함수가 아니다", () => {
    expect(probe(true).restore).toBe(store.showYuraAgain);
  });

  it("숨김 + 자격일 때만 보인다", () => {
    store.hidden = true;
    expect(probe(true).visible).toBe(true);
    expect(probe(false).visible).toBe(false);
    store.hidden = false;
    expect(probe(true).visible).toBe(false);
    store.hidden = true;
  });
});

describe("MobileSideNav 태블릿 사이드바 — 「유라 다시 보이기」 줄", () => {
  const base = {
    badges: {},
    editIcon: null,
    labels: { menu: "m", edit: "e", editBottomBar: "eb", notifications: "n", account: "a", logout: "l", collapse: "c", expand: "x" },
    locale: "ko" as const,
    menuItems: [],
    onEdit: () => {},
    onMenu: () => {},
    opsItems: [],
    opsTitle: "ops",
    tabItems: [],
    userName: "김",
    userRole: "매니저",
  };

  it("줄이 있으면 버튼으로 그린다", () => {
    const html = renderToStaticMarkup(
      <MobileSideNav {...base} actionItems={[{ id: "yura-restore", label: "유라 다시 보이기", icon: Eye, onSelect: () => {} }]} />,
    );
    expect(html).toContain("유라 다시 보이기");
    expect(html).toMatch(/<button[^>]*type="button"[^>]*>(?:(?!<\/button>).)*유라 다시 보이기/);
  });

  // Y4b 리뷰 2 — 접힌 레일(태블릿)에도 같은 줄이 아이콘 버튼으로 있어야 한다: 스태프가 사이드바를 펼치지 않고도 「유라에게 묻기」에 들어간다.
  it("접힌 레일에도 아이콘 버튼으로 그린다 — 이름은 aria-label · title", () => {
    const html = renderToStaticMarkup(
      <MobileSideNav {...base} actionItems={[{ id: "yura-chat", label: "유라에게 묻기", icon: Eye, onSelect: () => {} }]} />,
    );
    const rail = html.match(/<button[^>]*data-rail-action="yura-chat"[^>]*>/)?.[0] ?? "";
    expect(rail).toContain('type="button"');
    expect(rail).toContain('aria-label="유라에게 묻기"');
    expect(rail).toContain('title="유라에게 묻기"');
    expect(rail).toContain("size-11");
  });

  // 셸 감사 — 접힌 레일의 순서는 펼친 사이드바와 같다: 고정한 메뉴 → 유라 줄 → 버그 신고.
  it("접힌 레일 아래 묶음의 순서 — 고정한 메뉴 다음에 유라 줄, 그 다음 버그 신고", () => {
    const src = readFileSync(path.resolve("src/components/shell/mobile-side-nav.tsx"), "utf8");
    const pinned = src.indexOf("{pinnedItems.map((item) => railLink(item))}");
    const action = src.indexOf("data-rail-action={item.id}");
    const bugs = src.indexOf("{railLink(mobileNavBugs)}");
    expect(pinned).toBeGreaterThan(-1);
    expect(action).toBeGreaterThan(pinned);
    expect(bugs).toBeGreaterThan(action);
  });

  it("줄이 없으면 아무것도 없다", () => {
    expect(renderToStaticMarkup(<MobileSideNav {...base} />)).not.toContain("유라 다시 보이기");
  });
});

// 셸 전체는 노드 환경에서 그리기 무거워 — 연결 자리만 소스로 지킨다.
describe("셸 연결", () => {
  const read = (rel: string) => readFileSync(path.resolve(rel), "utf8");

  it("모바일 셸이 서랍과 태블릿 사이드바 둘 다에 같은 줄을 넘긴다", () => {
    const src = read("src/components/shell/mobile-shell.tsx");
    const panel = src.slice(src.indexOf("<MobileMenuPanel"), src.indexOf("/>", src.indexOf("<MobileMenuPanel")));
    const side = src.slice(src.indexOf("<MobileSideNav"), src.indexOf("/>", src.indexOf("<MobileSideNav")));
    expect(panel).toContain("actionItems={yuraActionItems}");
    expect(side).toContain("actionItems={yuraActionItems}");
  });

  it("대시보드 줄 — 접힌 레일에서도 이름이 있게 aria-label, 다른 .navi 처럼 title 은 없음 · 공용 restore", () => {
    const src = read("src/components/shell/admin-shell.tsx");
    const fn = src.slice(src.indexOf("function AdminYuraRestore"));
    const button = fn.slice(fn.indexOf("<button"), fn.indexOf(">", fn.indexOf("<button")));
    expect(button).toContain("aria-label={label}");
    expect(button).toContain("onClick={restore}");
    expect(button).not.toContain("title=");
    expect(fn).toContain('useYuraRestore("admin"');
  });

  it("서랍 줄은 서랍을 먼저 닫고 onSelect — 유라가 메뉴 숨김에서 풀려 바로 보이게", () => {
    const src = read("src/components/shell/mobile-menu-panel.tsx");
    expect(src).toMatch(/onClose\(\);\s*item\.onSelect\(\);/);
  });
});
