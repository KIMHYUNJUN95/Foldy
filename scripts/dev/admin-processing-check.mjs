// PLAYWRIGHT_PATH=/path/to/playwright-core node scripts/dev/admin-processing-check.mjs
import { build } from "vite";
import { resolve } from "node:path";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || "playwright-core");
const mocks = {
  "@/components/shared/building-names": "export const useRoomPlaceLabel=()=>v=>v",
  "@/components/providers/session-provider": "export const useSession=()=>({session:window.session})",
  "test-entry": `
import { createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { getDictionary } from "@/lib/i18n";
import { CleaningForceCompleteModal as C } from "@/components/admin/cleaning/cleaning-force-complete-modal";
import { buildConsoleCopy } from "@/components/admin/cleaning/cleaning-console-shared";
import { LostFoundActionModal as L } from "@/components/admin/lost-found/lost-found-action-modal";
import "@/components/admin/admin-console.css";
import "@/components/admin/cleaning/cleaning-console.css";
import "@/components/admin/lost-found/lost-found-console.css";
const root = createRoot(document.getElementById("app"));
window.show = (locale, k, pending = false) => {
  const d = getDictionary(locale);
  window.session = { user: { preferredLanguage: locale } };
  window.cancelled = 0;
  const props = {
    key: locale + k,
    pending,
    locale,
    onCancel: () => window.cancelled++,
    onConfirm: (...args) => (window.sent = args),
    shared: d.admin.shared,
    sharedLabels: d.admin.shared,
  };
  root.render(
    h(k === "clean" ? C : L, {
      ...props,
      kind: k,
      t: k === "clean" ? buildConsoleCopy(d) : d.lostFound.console,
      task: {
        room: "A",
        buildingRaw: "Alpha",
        type: "checkout",
        status: "pending",
        staffId: "u",
        assigneeIds: ["u"],
      },
      staffDirectory: new Map([["u", { id: "u", name: "Test" }]]),
      buildingLabels: {},
      nowLabel: "13:00",
      todayKey: "2026-12-17",
      item: { id: "l", itemName: "bag", status: "registered", dueDate: "2026-12-20" },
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
  await p.setContent('<style>*{box-sizing:border-box}body{margin:0}</style><div class="adm" id="app"></div>');
  for (const file of output)
    if (file.type === "chunk") await p.addScriptTag({ content: file.code });
    else if (file.fileName.endsWith(".css")) await p.addStyleTag({ content: String(file.source) });

  await p.emulateMedia({ reducedMotion: "reduce" });
  const show = async (...args) => {
    await p.evaluate((v) => window.show(...v), args);
    await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  };
  const cancelled = () => p.evaluate(() => window.cancelled);
  const note = p.locator(".modal textarea");
  for (const lang of ["ko", "ja", "en"]) {
    await show(lang, "extend");
    await note.fill("keep");
    const trigger = p.locator(".adp__trigger");
    await trigger.click();
    await p.locator(".adp__pop").waitFor();
    await p.keyboard.press("Escape");
    await p.locator(".adp__pop").waitFor({ state: "hidden" });
    assert.equal(await cancelled(), 0, "날짜만 닫기");
    assert.equal(await note.inputValue(), "keep");
    assert(await trigger.evaluate((e) => e === document.activeElement));
    await p.keyboard.press("Escape");
    assert.equal(await cancelled(), 1);
    await show(lang, "clean");
    await note.fill("memo");
    await show(lang, "clean", true);
    const close = p.locator(".modal .panel__x");
    const backdrop = p.locator(".modal-scrim");
    await close.evaluate((e) => e.click());
    await backdrop.click({ position: { x: 5, y: 5 } });
    assert.equal(await cancelled(), 0, "저장 중 닫기 방지");
    assert(await close.isDisabled());
    assert(await note.evaluate((e) => !!e.closest("[inert]")));
    await show(lang, "clean");
    assert.equal(await note.inputValue(), "memo");
    await close.click();
    assert.equal(await cancelled(), 1);
    await backdrop.click({ position: { x: 5, y: 5 } });
    assert.equal(await cancelled(), 2);
    console.log(lang, "OK");
  }
  assert.deepEqual(errors, []);
} finally {
  await b.close();
}
