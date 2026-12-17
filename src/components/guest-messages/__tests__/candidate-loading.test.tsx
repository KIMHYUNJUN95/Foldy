import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { getDictionary } from "@/lib/i18n";
import { MobileReplyCandidates } from "../reply-candidates";

const user = vi.hoisted(() => ({ preferredLanguage: "ko" }));
vi.mock("@/components/providers/session-provider", () => ({ useSession: () => ({ session: { user } }) }));
vi.mock("@/actions/guest-message-candidates", () => ({}));
vi.mock("@/components/shared/building-names", () => ({ useBuildingName: () => String }));

it.each(["ko", "ja", "en"])("답장 후보 첫 화면은 공통 로딩 하나만 표시한다 (%s)", (locale) => {
  user.preferredLanguage = locale;
  const dict = getDictionary(locale);
  const html = renderToStaticMarkup(
    <MobileReplyCandidates copy={dict.guestMessages} locale={locale} similarTitles={{}} />,
  );
  expect(html.match(/class="fldr"/g)).toHaveLength(1);
  expect(html).toContain(dict.opsRevenue.loading);
  expect(html).not.toMatch(/gm-cand-(skel|spin)/);
});
