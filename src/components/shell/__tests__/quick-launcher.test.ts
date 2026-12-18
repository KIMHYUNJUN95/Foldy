import { expect, it } from "vitest";
import { quickActionTabLabel } from "@/lib/sidebar-i18n";
import { getDictionary } from "@/lib/i18n";

it.each(["ko", "ja", "en"] as const)("keeps the launcher distinct from tab editing (%s)", (locale) => {
  const { mobile, common } = getDictionary(locale);
  expect(quickActionTabLabel[locale].trim().length).toBeGreaterThan(0);
  expect(mobile.homeQuickActionsTitle).toBeTruthy();
  expect(mobile.homeQuickActionsTitle).not.toBe(common.editBottomBar);
  expect(common.editBottomBar).toBeTruthy();
});
