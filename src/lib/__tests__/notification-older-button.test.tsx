// 모바일 알림함 「더 보기」 버튼이 언제 보이나 — 남은 줄이 있을 때만, 목록이 비어 있어도(2026-12-17).
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push() {}, refresh() {}, prefetch() {} }),
  usePathname: () => "/mobile/notifications",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/actions/notifications", () => ({}));
vi.mock("@/components/notifications/push-subscribe-row", () => ({ PushSubscribeRow: () => null }));
vi.mock("@/components/notifications/following-list", () => ({ FollowingList: () => null }));

import { NotificationList } from "@/components/notifications/notification-list";
import { getDictionary, type Locale } from "@/lib/i18n";
import type { NotificationView } from "@/lib/notifications/grouping";

const item: NotificationView = {
  id: "a", href: "/x", unread: true, category: "work", icon: "bell", title: "t", object: "o", time: "", source: "", createdAt: "2026-12-17T00:00:00+00:00", dayKey: "2026-12-17", groupKey: "k",
};
const cursor = { createdAt: "2026-12-17T00:00:00+00:00", id: "a" };
function html(locale: Locale, items: NotificationView[], nextCursor: typeof cursor | null) {
  const n = getDictionary(locale).mobile.notifications;
  return renderToStaticMarkup(
    createElement(NotificationList, { copy: { ...n.w, title: n.title }, items, nextCursor, todayKey: "2026-12-17", timeZone: "Asia/Tokyo" }),
  );
}

describe("더 보기 버튼", () => {
  it.each([["ko", "더 보기"], ["ja", "もっと見る"], ["en", "Load more"]] as const)("%s", (locale, label) => {
    expect(html(locale, [item], cursor)).toContain(`>${label}</button>`);
    expect(html(locale, [], cursor)).toContain(`>${label}</button>`);
    expect(html(locale, [item], null)).not.toContain(`>${label}</button>`);
  });
});
