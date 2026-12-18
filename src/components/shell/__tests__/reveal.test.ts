import { expect, it } from "vitest";
import { sidebarLabels } from "@/lib/sidebar-i18n";

it.each(["ko", "en", "ja"] as const)("두 메뉴의 업무 묶음이 구별된다 — %s", locale => {
  const labels = Object.values(sidebarLabels[locale]);
  expect(new Set(labels).size).toBe(7);
  expect(labels.every(label => label.trim())).toBe(true);
});
