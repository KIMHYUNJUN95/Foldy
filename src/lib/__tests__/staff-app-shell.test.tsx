// R2-2 — 셸이 직원 앱 안에서는 탭 바 · 메뉴 서랍 · 레일을 그리지 않고, 보통 모드(브라우저 · PWA · Capacitor 앱)에서는 그대로 그리는지.
// 보안 문자 화면은 한 화면에서 결과를 한 번만 보낸다.
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AppCaptcha } from "@/app/auth/app-captcha/app-captcha";
import { StaffAppProvider, StaffAppTabBarReset } from "@/components/native/staff-app-bridge";
import { MobileShell } from "@/components/shell/mobile-shell";
import { NAV_GLYPHS } from "@/components/shell/nav-glyphs";
import { customizableBottomNavItems } from "@/config/navigation";
import { parseStaffWebMessage } from "@/lib/app-api/contract/web-bridge";

const state = vi.hoisted(() => ({
  session: null as unknown,
  widget: null as { onError?: () => void; onToken?: (token: string) => void } | null,
}));

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/mobile/board",
  useRouter: () => ({ back() {}, prefetch() {}, push() {}, refresh() {}, replace() {} }),
}));
vi.mock("@/components/providers/session-provider", () => ({ useSession: () => ({ session: state.session }) }));
vi.mock("@/app/account/actions", () => ({ updateBottomNavTabs: vi.fn() }));
vi.mock("@/components/ai/yura-chat-entry", () => ({ useYuraChatEntry: () => ({ visible: false, open() {}, node: null }) }));
vi.mock("@/components/ai/yura-float", () => ({ YuraFloat: () => null }));
vi.mock("@/components/ai/yura-restore", () => ({ useYuraRestore: () => ({ visible: false, restore() {}, node: null }) }));
vi.mock("@/components/notifications/app-badge-sync", () => ({ AppBadgeSync: () => null }));
vi.mock("@/app/auth/login/turnstile-widget", () => ({
  TurnstileWidget: (props: { onError?: () => void; onToken?: (token: string) => void }) => {
    state.widget = props;
    return null;
  },
}));

afterEach(() => vi.unstubAllGlobals());

async function renderShell(staffApp: boolean, hideBottomNav = false) {
  const { mockSession } = await import("@/lib/session");
  state.session = mockSession;
  return renderToString(
    <StaffAppProvider value={staffApp}>
      <MobileShell activeItem="home" badges={{}} hideBottomNav={hideBottomNav} title="TITLE">
        <p>BODY</p>
      </MobileShell>
    </StaffAppProvider>,
  );
}

describe("셸 — 앱 모드와 보통 모드", () => {
  it("보통 모드는 하단 탭 바 · 메뉴 서랍 · 레일을 그대로 그린다", async () => {
    const html = await renderShell(false);
    expect(html).toContain("BODY");
    expect(html).toContain("tabbar");
    expect(html).toContain("reveal-shade");
    expect(html).toContain("data-reveal-handle");
    expect(html).not.toContain("data-staff-app-menu");
  });

  it("앱 모드는 탭 바 · 서랍 · 레일 없이 머리줄과 본문만 그린다", async () => {
    const html = await renderShell(true);
    expect(html).toContain("BODY");
    expect(html).toContain("data-shell-top");
    expect(html).not.toMatch(/class="[^"]*\btabbar\b/);
    expect(html).not.toContain("reveal-shade");
    expect(html).not.toContain("data-reveal-handle");
    expect(html).not.toContain("data-shell-sidenav");
    // 햄버거 + 알림 · 내 정보 묶음 — 앱이 레일을 그리는 동안 CSS 가 숨기는 표식.
    expect(html.match(/data-staff-app-menu/g)).toHaveLength(2);
    expect(html).toContain('data-tabbar="hidden"');
  });

  it("앱 모드의 탭 화면만 겹친 탭 바 자리 표식을 갖는다 — 보통 모드 · 탭 숨김 화면은 없음", async () => {
    const app = await renderShell(true);
    expect(app).toContain("data-staff-app-tabs");
    expect(app).toContain("data-staff-tabbar-slot");
    for (const html of [await renderShell(true, true), await renderShell(false), await renderShell(false, true)]) {
      expect(html).not.toContain("data-staff-app-tabs");
      expect(html).not.toContain("data-staff-tabbar-slot");
    }
  });
});

describe("하단 탭 그림", () => {
  /** 탭 바의 그 탭 칸 HTML. */
  async function tabHtml(id: string) {
    const { mockSession } = await import("@/lib/session");
    const { CAPABILITY_KEYS } = await import("@/config/capabilities");
    state.session = { ...mockSession, capabilities: [...CAPABILITY_KEYS], user: { ...mockSession.user, bottomNavTabs: [id] } };
    const html = renderToString(<MobileShell badges={{}} title="TITLE"><p>BODY</p></MobileShell>);
    return html.match(/<a[^>]*class="tabbar__item[\s\S]*?<\/a>/)?.[0] ?? "";
  }

  it.each(customizableBottomNavItems.map((item) => [item.id, item] as const))("%s — 자기 그림으로 나온다", async (id, item) => {
    const html = await tabHtml(id);
    expect(html).toContain(`href="${item.href}"`);
    if (Object.hasOwn(NAV_GLYPHS, id)) return expect(html).toContain(renderToString(NAV_GLYPHS[id]));
    // 그림 표에 없으면 왼쪽 레일처럼 메뉴 아이콘 — 같은 도형이 그대로 들어 있다.
    const Icon = item.icon;
    const shapes = renderToString(<Icon />).replace(/^<svg[^>]*>|<\/svg>$/g, "");
    expect(shapes).not.toBe("");
    expect(html).toContain(shapes);
  });

  it("직원 앱도 그림 표의 키가 웹과 같고, 나머지 탭 후보는 모두 아이콘 표에 있다", async () => {
    const { readFileSync } = await import("node:fs");
    const keysOf = (source: string) => [...source.matchAll(/^ {2}'?([a-z-]+)'?: /gm)].map(([, key]) => key);
    const glyphs = readFileSync("apps/staff/src/shell/NavGlyph.tsx", "utf8");
    const glyphKeys = keysOf(glyphs.slice(glyphs.indexOf("const GLYPHS"), glyphs.indexOf("export const hasGlyph")));
    expect(glyphKeys.sort()).toEqual(Object.keys(NAV_GLYPHS).sort());
    const icons = readFileSync("apps/staff/src/shell/icons.ts", "utf8");
    const iconKeys = keysOf(icons.slice(icons.indexOf("const ICONS"), icons.indexOf("export function iconFor")));
    // `complaints` — 합친 「메시지」 줄이 피드백만 보이는 사람에게 갖는 그림 키.
    const missing = [...customizableBottomNavItems.map((item) => item.id), "complaints"].filter((id) => !glyphKeys.includes(id) && !iconKeys.includes(id));
    expect(missing).toEqual([]);
    expect(glyphs).not.toMatch(/FALLBACK|TAB_BAR_IDS/);
  });
});

function fakeApp() {
  const postMessage = vi.fn();
  const win: Record<string, unknown> = { ReactNativeWebView: { postMessage }, document: { documentElement: { hasAttribute: () => false } } };
  win.self = win;
  win.top = win;
  vi.stubGlobal("window", win);
  return () => postMessage.mock.calls.map(([raw]) => parseStaffWebMessage(raw));
}

describe("보안 문자 — 한 화면에서 결과는 한 번", () => {
  const copy = { done: "DONE", failed: "FAILED", prompt: "PROMPT", unavailable: "UNAVAILABLE" };

  it("토큰을 넘긴 뒤 만료 · 다시 통과가 와도 더 보내지 않는다", () => {
    const sent = fakeApp();
    renderToString(<AppCaptcha copy={copy} lang="ko" siteKey="k" />);
    state.widget?.onToken?.("tok-1");
    state.widget?.onError?.();
    state.widget?.onToken?.("tok-2");
    expect(sent()).toEqual([{ v: 1, type: "captcha", token: "tok-1" }]);
  });

  it("통과 전 실패는 한 번만 알리고, 다시 시도해 통과하면 토큰을 보낸다", () => {
    const sent = fakeApp();
    renderToString(<AppCaptcha copy={copy} lang="ko" siteKey="k" />);
    state.widget?.onError?.();
    state.widget?.onError?.();
    state.widget?.onToken?.("tok-1");
    state.widget?.onError?.();
    expect(sent()).toEqual([{ v: 1, type: "captcha-error" }, { v: 1, type: "captcha", token: "tok-1" }]);
  });
});

describe("셸 없는 오류 · 없음 화면", () => {
  it("그리는 것이 없다(신호만) — 두 화면에 붙어 있다", async () => {
    expect(renderToString(<StaffAppProvider value><StaffAppTabBarReset /></StaffAppProvider>)).toBe("");
    const { readFileSync } = await import("node:fs");
    for (const file of ["src/app/mobile/error.tsx", "src/app/mobile/not-found.tsx", "src/app/not-found.tsx"]) {
      expect(readFileSync(file, "utf8")).toContain("<StaffAppTabBarReset />");
    }
  });
});
