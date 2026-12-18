// PLAYWRIGHT_PATH=/path/to/playwright-core node scripts/dev/admin-board-check.mjs
import { build } from "vite";
import { resolve } from "node:path";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT_PATH || "playwright-core",
);
const mocks = {
  "@/actions/board-moderation":
    "export const resolveBoardReport=()=>new Promise(r=>window.done=r)",
  "@/lib/haptics": "export const haptic=()=>{}",
  "test-entry": `
import { createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { getDictionary } from "@/lib/i18n";
import { BoardReportsConsole } from "@/components/admin/board-reports/board-reports-console";
import "@/components/admin/admin-console.css";
const d = getDictionary(document.documentElement.lang),
  reports = ["A", "B"].map((key) => ({
    key,
    body: "Report " + key,
    postId: key,
    targetType: "post",
    count: 1,
    reasonCounts: [],
    tags: [],
    noteItems: [],
    imageUrls: [],
    latestAt: "2026-12-17T03:00:00Z",
    targetCreatedAt: "2026-12-17T02:00:00Z",
  }));
createRoot(document.querySelector("#app")).render(
  h(BoardReportsConsole, { reports, copy: d.board, w: d.boardReportsWhite }),
);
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
  for (const locale of ["ko", "ja", "en"]) {
    const p = await b.newPage();
    p.setDefaultTimeout(2000);
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    await p.setContent(
      `<html lang="${locale}"><style>*{box-sizing:border-box}body{margin:0}</style><div class="adm" id="app"></div></html>`,
    );
    for (const file of output)
      if (file.type === "chunk") await p.addScriptTag({ content: file.code });
      else if (file.fileName.endsWith(".css"))
        await p.addStyleTag({ content: String(file.source) });

    await p.emulateMedia({ reducedMotion: "reduce" });
    const rows = p.locator("button.brw-tr");
    for (const reopen of [1, 0, null]) {
      await rows.first().click();
      await p.click(".brw-btn.is-gray");
      await p.waitForFunction(() => !!window.done);
      if (reopen !== null) {
        await p.click(".brw-hd__x");
        await rows.nth(reopen).click();
        await p.waitForSelector(".brw-body");
      }
      await p.evaluate(() => {
        window.done({ ok: true });
        window.done = null;
      });
      await p.waitForSelector(".adm-toast", { state: "attached" });
      if (reopen === null) {
        await p.waitForSelector(".brw-body", { state: "detached" });
      } else {
        assert.equal(
          await p.innerText(".brw-body"),
          reopen ? "Report B" : "Report A",
        );
        await p.click(".brw-hd__x");
        await p.locator(".adm-toast").evaluate((el) => el.click());
        await p.waitForSelector(".adm-toast", { state: "detached" });
      }
    }
    assert.deepEqual(errors, []);
    console.log(locale, "passed");
    await p.close();
  }
} finally {
  await b.close();
}
