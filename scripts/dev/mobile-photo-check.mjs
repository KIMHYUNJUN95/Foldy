// PLAYWRIGHT_PATH=/path/to/playwright-core node scripts/dev/mobile-photo-check.mjs
// 실제 업로드 훅과 버튼을 사용하고 저장소 요청만 로컬 응답으로 바꾼다.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { build } from "vite";

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || "playwright-core");
const entry = `
  import { createElement as h } from "react";
  import { createRoot } from "react-dom/client";
  import { PhotoUploadStrip, usePhotoUpload } from "@/components/requests/photo-upload-progress";
  window.calls = [];
  const items = ["A","B"].map(id => ({ id, previewUrl: "data:image/svg+xml," +
    encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="60" height="60"><rect width="60" height="60" fill="slateblue"/><text x="25" y="35" fill="white">'+id+'</text></svg>') }));
  function Demo() {
    const upload = usePhotoUpload("demo", "maintenance");
    window.start = () => { void upload.run(items); };
    return h(PhotoUploadStrip, {items:upload.items, states:upload.states, onRetry:window.start,
      retryLabel:"다시", progressLabel:"{done} / {total}", failedLabel:"{n}장 실패"});
  }
  createRoot(document.querySelector("#root")).render(h(Demo));
`;
const { output } = await build({
  configFile: false, envFile: false, logLevel: "error",
  resolve: { alias: { "@": resolve("src") } },
  plugins: [{
    name: "photo-test",
    resolveId: id => id === "test-entry" ? "\0test-entry" : null,
    load(id) {
      if (id === "\0test-entry") return entry;
      if (id.endsWith("/requests/request-image-upload.ts")) return `
        export async function removeRequestImages() {}
        export async function uploadRequestImageOne({item:{id}}) {
          window.calls.push(id);
          if (window.calls.length === 1) throw Error("offline");
          if (id === "B") await new Promise(resolve => { window.finish = resolve });
          return {path:id,url:id};
        }`;
    },
  }],
  build: { write: false, rollupOptions: {
    input: "test-entry", output: { format: "iife", codeSplitting: false },
  } },
});
const browser = await chromium.launch();
try {
  for (const width of [390, 700, 1024]) {
    const page = await browser.newPage({viewport:{width,height:700},hasTouch:true});
    await page.route("https://localhost/**", route => route.fulfill({
      contentType:"text/html", body:'<meta name="viewport" content="width=device-width"><div id="root"></div>',
    }));
    await page.goto("https://localhost/");
    for (const file of output) {
      if (file.type === "chunk") await page.addScriptTag({content:file.code});
      else if (file.fileName.endsWith(".css")) await page.addStyleTag({content:String(file.source)});
    }
    await page.waitForFunction(() => !!window.start);
    await page.evaluate(() => window.start());
    const retry = page.getByRole("button",{name:"다시"});
    await retry.waitFor();
    assert.equal(await retry.isDisabled(), true);
    await page.evaluate(() => window.start());
    assert.deepEqual(await page.evaluate(() => window.calls), ["A","B"]);
    await page.evaluate(() => window.finish());
    await retry.tap();
    await page.waitForSelector(".is-done + .is-done");
    assert.deepEqual(await page.evaluate(() => window.calls), ["A","B","A"]);
    await page.close();
    console.log(width, "OK");
  }
} finally {
  await browser.close();
}
