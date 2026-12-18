import { expect, it } from "vitest";
import { getNavigationTabLabel, mobileNavHandoffs, navigationPageTitle } from "@/config/navigation";
import { handoffTerms, navTerms } from "@/lib/navigation-terms";

it.each(["ko", "ja", "en"] as const)("keeps guest destinations distinct in %s", locale => {
  const { admin, mobile } = navTerms;
  for (const root of ["/admin", "/mobile"]) {
    expect(navigationPageTitle(root + "/messages", locale)).toBe(mobile.messages[locale]);
    expect(navigationPageTitle(root + "/complaints", locale)).toBe(mobile.complaints[locale]);
    expect(navigationPageTitle(root + "/handoffs", locale)).toBe(handoffTerms(locale).title);
    expect(navigationPageTitle(root + "/messages/123", locale)).toBeUndefined();
  }
  expect(navigationPageTitle("/admin/ai-replies", locale)).toBe(admin.aiRepliesTab[locale]);
  expect(navigationPageTitle("/admin/calendar", locale)).toBeUndefined();
  expect(getNavigationTabLabel(mobileNavHandoffs, locale).length).toBeLessThan(mobile.handoffs[locale].length);
  for (const group of Object.values(navTerms)) {
    for (const label of Object.values(group)) expect(label[locale].trim()).toBeTruthy();
  }
});
