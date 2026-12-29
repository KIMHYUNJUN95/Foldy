// 직원 앱의 동반 웹 화면 — 브라우저는 홈으로, 로그인 · 회사가 없으면 셸과 같은 곳으로, 직원 앱에는 배지 신호만.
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
    state.session = { user: { id: "u", preferredLanguage: "ja" }, organization: { id: "o" } };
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
