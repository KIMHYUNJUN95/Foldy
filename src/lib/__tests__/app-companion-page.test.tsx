// 직원 앱의 동반 웹 화면 — 브라우저는 홈으로, 로그인 · 회사가 없으면 셸과 같은 곳으로, 직원 앱에는 배지 신호와 유라 알림(그리지 않음)만.
import { readFileSync } from "node:fs";
import path from "node:path";

import { renderToReadableStream } from "react-dom/server.edge";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ userAgent: "", session: null as unknown, badges: { messages: 2 }, popups: [] as unknown[] }));

vi.mock("next/headers", () => ({ headers: async () => new Headers({ "user-agent": state.userAgent }) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));
vi.mock("@/lib/nav-badges", () => ({ getMobileNavBadges: async () => state.badges }));
vi.mock("@/lib/session", () => ({
  getCurrentAppSession: async () => state.session,
  hasOrganizationContext: (session: { organization?: unknown }) => Boolean(session.organization),
}));
vi.mock("@/app/mobile/app-companion/companion-badges", () => ({
  CompanionBadges: ({ badges }: { badges: unknown }) => <i>{JSON.stringify(badges)}</i>,
}));
vi.mock("@/lib/announcements", () => ({
  getHomePopupAnnouncements: async (session: { organization: { id: string } }) =>
    state.popups.map((id) => ({ id, organizationId: session.organization.id })),
}));
vi.mock("@/components/announcements/announcement-popup", () => ({
  AnnouncementPopup: (props: { announcements: { id: string }[]; detailHrefBase: string; locale: string; userId: string }) => (
    <u>{["popup", ...props.announcements.map((a) => a.id), props.detailHrefBase, props.locale, props.userId].join("|")}</u>
  ),
}));
// 네이티브 화면 위 유라(23a §7-29) — 여기서는 「누구에게 · 볼 권한이 있는가」를 건네는지만 본다. 부품 자체는 staff-app-yura 시험.
vi.mock("@/components/ai/yura-float-companion", () => ({
  YuraFloatCompanion: (props: { userId: string; organizationId: string; canView: boolean }) => (
    <s>{["yura", props.userId, props.organizationId, String(props.canView)].join("|")}</s>
  ),
}));
vi.mock("@/components/shared/live-refresh", () => ({
  LiveRefresh: ({ sources }: { sources: { table: string; filter: string }[] }) => <b>{sources.map((s) => `${s.table}:${s.filter}`).join(" ")}</b>,
}));

import AppCompanionPage from "@/app/mobile/app-companion/page";
import { STAFF_APP_COMPANION_PATH } from "@/lib/app-api/contract/web-bridge";

const APP = "Mozilla/5.0 FoldyStaff/1.0.0";

async function draw() {
  const errors: string[] = [];
  const stream = await renderToReadableStream(<AppCompanionPage />, { onError: (error) => void errors.push((error as Error).message) });
  await stream.allReady;
  return { html: await new Response(stream).text(), errors };
}

describe("동반 웹 화면", () => {
  beforeEach(() => {
    state.userAgent = APP;
    state.session = { user: { id: "u", preferredLanguage: "ja" }, organization: { id: "o" }, capabilities: [] };
    state.popups = [];
  });

  it("앱이 여는 주소와 페이지 자리가 같다", () => {
    expect(STAFF_APP_COMPANION_PATH).toBe("/mobile/app-companion");
  });

  it("직원 앱 — 바탕은 투명하고 배지 신호만 있다", async () => {
    const { html, errors } = await draw();
    expect(errors).toEqual([]);
    expect(html).toContain("background: transparent !important");
    expect(html).toContain("messages");
    // 웹 홈과 같은 신호로 배지를 다시 센다.
    for (const table of ["order_requests", "maintenance_reports", "lost_items"]) expect(html).toContain(`${table}:organization_id=eq.o`);
  });

  it("유라 — 손님 메시지를 볼 권한이 있는 사람에게만 보여도 된다고 건넨다(셸과 같은 거름), 이 화면이 유라를 그리지는 않는다", async () => {
    const without = await draw();
    expect(without.errors).toEqual([]);
    expect(without.html).toContain("yura|u|o|false");
    state.session = { user: { id: "u", preferredLanguage: "ja" }, organization: { id: "o" }, capabilities: ["orders.view", "guest_messages.view"] };
    const withView = await draw();
    expect(withView.errors).toEqual([]);
    expect(withView.html).toContain("yura|u|o|true");
    // 떠 있는 유라(웹 셸의 것)를 이 화면에 싣지 않는다 — 네이티브의 유라와 겹친다.
    const page = readFileSync(path.resolve("src/app/mobile/app-companion/page.tsx"), "utf8");
    expect(page).not.toMatch(/yura-float-layer|YuraFloat\b(?!Companion)/);
    expect(readFileSync(path.resolve("src/components/ai/yura-float-companion.tsx"), "utf8")).not.toMatch(/<YuraFloat\s|<YuraFloatLayer/);
  });

  it("팝업 공지 — 웹 홈과 같은 부품 · 같은 사람 키로 띄우고, 없으면 그리지 않는다", async () => {
    expect((await draw()).html).not.toContain("popup");
    state.popups = ["n1", "n2"];
    const { html, errors } = await draw();
    expect(errors).toEqual([]);
    expect(html).toContain("popup|n1|n2|/mobile/announcements|ja|u");
  });

  it.each([
    ["브라우저", "Mozilla/5.0 Safari", undefined, "redirect:/mobile"],
    ["로그인 없음", APP, null, "redirect:/onboarding?next=/mobile"],
    ["회사 없음", APP, { user: { id: "u" } }, "redirect:/mobile/unavailable"],
  ])("%s → %s", async (_name, userAgent, session, to) => {
    state.userAgent = userAgent;
    if (session !== undefined) state.session = session;
    expect((await draw()).errors).toEqual([to]);
  });
});
