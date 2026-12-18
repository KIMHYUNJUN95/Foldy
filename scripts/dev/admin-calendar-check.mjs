// PLAYWRIGHT_PATH=/path/to/playwright-core node scripts/dev/admin-calendar-check.mjs
// 실제 PC 캘린더에 가상 건물 두 곳을 붙여 저장 실패·권한 변경·키보드 이동을 확인한다.
import { build } from "vite";
import { resolve } from "node:path";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || "playwright-core");
const mocks = {
  "next/link": 'import {createElement as h} from "react"; export default props=>h("a",props)',
  "@/components/admin/admin-nav-badges": "export const useAdminNavBadges=()=>({messages:123})",
  "@/components/providers/session-provider": "export const useSession=()=>({session:window.session})",
  "@/components/ai/yura-restore": "export const useYuraRestore=()=>({visible:false})",
  "@/app/auth/actions": "export const signOut=()=>{}",
  "@/components/shell/org-switch-list": "export const OrgSwitchList=()=>null",
  "@/components/shell/admin-guest-search": "export const AdminGuestSearch=()=>null",
  "@/components/admin/notification-bell": "export const NotificationBell=()=>null",
  "@/components/admin/world-clock-chip": "export const WorldClockChip=()=>null",
  "@/components/admin/beds24-credit-gauge": "export const Beds24CreditGauge=()=>null",
  "@/components/admin/admin-tab-badge": "export const AdminTabBadge=()=>null",
  "@/components/ai/yura-float": "export const YuraFloat=()=>null",
  "next/navigation":
    "export const useRouter=()=>({push:v=>window.url=v,refresh:()=>{}}),useSearchParams=()=>new URLSearchParams()",
  "@/components/admin/messages/building-guest-info-panel": "export const BuildingGuestInfoPanel=()=>null",
  "@/app/admin/calendar/actions":
    'export const saveReservationInternalNoteAction=async()=>({ok:false}),savePropertyOperationInfoAction=async()=>{window.attempts++;if(window.attempts>1)return {ok:false,error:"forbidden"};throw Error("offline-test")}',
  "@/components/shared/use-tokyo-today": "export const useTokyoToday=v=>v",
  "@/components/shared/building-names": "export const useBuildingLabels=()=>({}),useRoomPlaceLabel=()=>v=>v",
  "test-entry": `
import { createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { AdminShell } from "@/components/shell/admin-shell";
import { AdminReservationConsole } from "@/components/admin/calendar/admin-reservation-console";
const root = createRoot(document.getElementById("app")),
  properties = ["Alpha", "Beta"];
window.attempts = 0;
window.show = (lang, edit, filter = null, kb = false, failed = false) => {
  window.session = {
    user: { id: "u", name: "Test", preferredLanguage: lang, role: "admin" },
    organization: { name: "Demo", id: "o" },
    capabilities: edit ? ["property_info.edit"] : [],
    enabledFeatures: [],
  };
  root.render(
    h(
      AdminShell,
      { activeItem: "calendar", title: "Demo" },
      h(AdminReservationConsole, {
        key: lang + filter,
        initialLocale: lang,
        beds24SyncPaused: false,
        blockedProperties: [],
        buildingInfoLoadFailed: failed,
        buildingInfos: failed
          ? []
          : properties.map((canonicalName) => ({
              canonicalName,
              kind: "hotel",
              address: { ko: "Seoul", ja: "Tokyo", en: "Street" },
              googleMapsUrl: "#",
              sharedAccess: [],
              note: "original",
            })),
        canViewKnowledgeBase: kb,
        canEditBuildingInfo: edit,
        currentMonth: "2026-12",
        dates: Array.from({ length: 31 }, (_, i) => "2026-12-" + String(i + 1).padStart(2, "0")),
        isOutOfWindow: false,
        nextMonth: "2027-01",
        propertyOptions: properties,
        reservationNotes: {},
        reservations: [
          {
            reservationNo: "Demo",
            channel: "manual",
            checkInDate: "2026-12-17",
            checkOutDate: "2026-12-19",
            guestCount: 2,
            adults: 2,
            children: 0,
            guestName: "Test Guest",
            id: "abc",
            propertyName: "Alpha",
            roomKey: "Alpha",
            roomLabel: "101",
            status: "confirmed",
          },
        ],
        roomBlocks: [],
        roomRows: properties.map((key) => ({ key, propertyName: key, displayRoomLabel: "101" })),
        selectedMonth: "2026-12",
        selectedProperty: filter,
        today: "2026-12-17",
      }),
    ),
  );
};
`,
};
const { output } = await build({
  configFile: false,
  envFile: false,
  logLevel: "error",
  resolve: { alias: { "@": resolve("src") } },
  plugins: [
    {
      name: "calendar-check",
      enforce: "pre",
      resolveId(id) {
        if (Object.hasOwn(mocks, id)) return "\0" + id;
      },
      load(id) {
        if (id.startsWith(resolve("src") + "/")) {
          const key = "@" + id.slice(resolve("src").length).replace(/\.tsx?$/, "");
          if (Object.hasOwn(mocks, key)) return mocks[key];
        }
        if (id.startsWith("\0")) return mocks[id.slice(1)];
      },
    },
  ],
  build: {
    write: false,
    rollupOptions: { input: "test-entry", output: { format: "iife", codeSplitting: false } },
  },
});
const b = await chromium.launch();
try {
  const p = await b.newPage();
  p.setDefaultTimeout(2000);
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await p.setContent('<style>*{box-sizing:border-box}body{margin:0}</style><div id="app"></div>');
  for (const file of output)
    if (file.type === "chunk") await p.addScriptTag({ content: file.code });
    else if (file.fileName.endsWith(".css")) await p.addStyleTag({ content: String(file.source) });

  await p.emulateMedia({ reducedMotion: "reduce" });
  for (const lang of ["ko", "ja", "en"]) {
    await p.evaluate((l) => window.show(l, true), lang);
    const tabs = p.locator(".acw-bar [role=tab]"),
      cards = p.locator(".acw-info");
    await tabs.first().focus();
    for (const [key, index] of [
      ["ArrowRight", 1],
      ["Home", 0],
      ["ArrowLeft", 3],
      ["ArrowRight", 0],
      ["End", 3],
    ]) {
      await p.keyboard.press(key);
      assert.equal(await tabs.nth(index).getAttribute("aria-selected"), "true");
      assert.equal(await p.locator('[role=tab][tabindex="0"]').count(), 1);
      assert.equal(
        await p.locator("[role=tabpanel]").getAttribute("aria-labelledby"),
        await tabs.nth(index).getAttribute("id"),
      );
    }
    const first = cards.first(),
      second = cards.last(),
      edit = (card) => card.locator("button.is-soft").first().click();
    assert.equal(await cards.locator('a[href="/admin/ai-replies"]').count(), 0);
    await edit(first);
    await first.locator("textarea").fill("draft A");
    await edit(second);
    await second.locator("textarea").fill("draft B");
    await p.evaluate((l) => window.show(l, true, null, true, true), lang);
    await cards.first().waitFor({ state: "detached" });
    await p.evaluate((l) => window.show(l, true, null, true), lang);
    await cards.locator('a[href="/admin/ai-replies"]').first().waitFor();
    assert.equal(await second.locator("textarea").inputValue(), "draft B");
    await second.locator("button.is-soft").first().click();
    assert.equal(await first.locator("textarea").inputValue(), "draft A");
    const save = first.locator(".is-pri");
    await p.evaluate(() => (window.attempts = 0));
    await save.click();
    assert.equal(await save.isEnabled(), true);
    assert.equal(await first.locator("textarea").inputValue(), "draft A");
    await save.click();
    await save.waitFor({ state: "detached" });
    assert.equal(await p.evaluate(() => window.attempts), 2);
    await p.evaluate((l) => window.show(l, false), lang);
    await p.waitForTimeout(80);
    await p.evaluate((l) => window.show(l, true), lang);
    await edit(first);
    await first.locator("textarea").fill("discard");
    await p.evaluate((l) => window.show(l, false), lang);
    await save.waitFor({ state: "detached" });
    assert.equal(await cards.locator("textarea").count(), 0);
    assert(!(await first.innerText()).includes("discard"));
    console.log(lang, "OK");
  }
  assert.deepEqual(errors, []);
} finally {
  await b.close();
}
