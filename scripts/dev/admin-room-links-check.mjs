// PLAYWRIGHT_PATH=/path/to/playwright-core node scripts/dev/admin-room-links-check.mjs
import { build } from "vite";
import { resolve } from "node:path";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT_PATH || "playwright-core",
);
const mocks = {
  "@/components/shared/building-names":
    "export const useBuildingName=()=>v=>v,useRoomPlaceLabel=useBuildingName",
  "@/app/admin/ops/room-links/actions": `
export const addManualRoom = () =>
    new Promise((r, reject) => {
      window.finish = (ok) => {
        window.finish = null;
        if (ok === null) return reject(new Error("offline"));
        r(ok ? { ok: true, id: "demo" } : { ok: false, error: "save_failed" });
      };
    }),
  deleteManualBuilding = addManualRoom,
  deleteManualRoom = addManualRoom,
  renameManualBuilding = addManualRoom,
  renameManualRoom = addManualRoom,
  saveBuildingListingLink = addManualRoom,
  saveRoomListingLink = addManualRoom;
`,
  "test-entry": `
import { createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { getDictionary } from "@/lib/i18n";
import { RoomLinksConsole } from "@/components/admin/ops/room-links-console";
const buildings = ["Alpha", "Bravo"].map((name) => ({
  name,
  manualId: name,
  address: null,
  mapUrl: null,
  booking: null,
  rows: [
    {
      key: "manual:" + name,
      label: "101",
      manualRoomId: name,
      units: [
        {
          roomId: name,
          unitLabel: "101",
          selling: false,
          manual: true,
          airbnb: null,
        },
      ],
    },
  ],
}));
const root = createRoot(document.querySelector("#app"));
let key = 0;
window.openCase = (locale) => {
  window.finish = null;
  root.render(
    h(RoomLinksConsole, {
      key: ++key,
      data: { buildings },
      copy: getDictionary(locale).roomLinks,
    }),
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
      name: "pc",
      enforce: "pre",
      resolveId(id) {
        if (Object.hasOwn(mocks, id)) return "\0" + id;
      },
      load(id) {
        if (id.startsWith(resolve("src") + "/")) {
          const key =
            "@" + id.slice(resolve("src").length).replace(/\.tsx?$/, "");
          if (Object.hasOwn(mocks, key)) return mocks[key];
        }
        if (id.startsWith("\0")) return mocks[id.slice(1)];
      },
    },
  ],
  build: {
    write: false,
    rollupOptions: {
      input: "test-entry",
      output: { format: "iife", codeSplitting: false },
    },
  },
});
const b = await chromium.launch();
try {
  const p = await b.newPage();
  p.setDefaultTimeout(5000);
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await p.setContent(
    '<style>*{box-sizing:border-box}body{margin:0}</style><div class="adm" id="app"></div>',
  );
  for (const file of output)
    if (file.type === "chunk") await p.addScriptTag({ content: file.code });
    else if (file.fileName.endsWith(".css"))
      await p.addStyleTag({ content: String(file.source) });

  await p.emulateMedia({ reducedMotion: "reduce" });
  for (const locale of ["ko", "ja", "en"]) {
    for (const [open, form, value] of [
      [".rlw-addlink.is-row", ".rlw-radd", "102"],
      [".rlw-bh__t .rlw-tbtn:not(.is-bad)", ".rlw-nform", "New building"],
      [".rlw-pane__acts .rlw-tbtn:not(.is-bad)", ".rlw-nform", "202"],
      [".rlw-bk .is-v", ".rlw-form", "https://admin.booking.com/first"],
      [
        ".rlw-unit__ch .is-v",
        ".rlw-form",
        "https://www.airbnb.com/rooms/12345",
      ],
    ]) {
      await p.evaluate((locale) => window.openCase(locale), locale);
      await p.waitForFunction(() =>
        document.querySelector(".rlw-bld.on")?.textContent.includes("Alpha"),
      );
      const inputs = p.locator(form + " input"),
        field = inputs.first(),
        submit = p.locator(form + " .is-save");
      const send = async () => {
        await submit.click();
        await p.waitForFunction(() => window.finish !== null);
        assert.ok(
          await inputs.evaluateAll(
            (els) =>
              els.length > 0 &&
              els.every(
                (el) => el.disabled || el.readOnly || el.closest("[inert]"),
              ),
          ),
        );
        await p.keyboard.press("Escape");
        assert.equal(await field.inputValue(), value);
      };
      await p.click(open);
      await field.fill(value);
      for (const outcome of [false, null]) {
        await send();
        await p.evaluate((ok) => window.finish(ok), outcome);
        await p.waitForSelector(form + " .rlw-err");
        assert.ok(await field.isEditable());
        assert.equal(await field.inputValue(), value);
      }
      for (const back of [false, true]) {
        await send();
        // 첫 요청은 Alpha에서 Bravo로, 다음 요청은 Bravo를 떠났다 다시 연다.
        if (back) await p.locator(".rlw-bld").first().click();
        await p.locator(".rlw-bld").last().click();
        await p.click(open);
        await field.fill("new draft");
        await p.evaluate(() => window.finish(true));
        await p.evaluate(
          () =>
            new Promise((resolve) =>
              requestAnimationFrame(() =>
                requestAnimationFrame(() => resolve()),
              ),
            ),
        );
        assert.match(await p.innerText(".rlw-bld.on"), /Bravo/);
        assert.equal(await field.inputValue(), "new draft");
        await field.fill(value);
      }
      await send();
      await p.evaluate(() => window.finish(true));
      await p.waitForSelector(form, { state: "detached" });
    }
    console.log(locale, "passed");
  }
  assert.deepEqual(errors, []);
  console.log("passed");
} finally {
  await b.close();
}
