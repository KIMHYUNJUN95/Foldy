// PLAYWRIGHT_PATH=/path/to/playwright-core node scripts/dev/admin-announcement-check.mjs
import { build } from "vite";
import { resolve } from "node:path";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT_PATH || "playwright-core",
);
const mocks = {
  "@/lib/haptics": "export const haptic=()=>{}",
  "@/components/announcements/announcement-image-uploader":
    "export const compressImageFile=file=>new Promise((resolve,reject)=>window.queue.push(ok=>ok?resolve(file):reject(new Error('compression'))))",
  "@/lib/supabase/browser":
    "export const getSupabaseBrowserClient=()=>({storage:{from:()=>({upload:async()=>({error:null})})}})",
  "@/components/request-image": "export const RequestImage=()=>null",
  "@/app/admin/announcements/actions":
    "export const countAnnouncementRecipients=async()=>({ok:true,count:2}),cleanupAnnouncementImagePaths=()=>{},saveAnnouncementConsole=async x=>{window.sent=x;return {ok:true}}",
  "@/lib/storage-public-url":
    "export const requireStoragePublicObjectUrl=(b,p)=>b+'/'+p",
  "test-entry": `
import { createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { getAnnouncementDictionary } from "@/lib/announcement-i18n";
import { AnnouncementComposer } from "@/components/admin/announcements/announcement-composer";
const d = getAnnouncementDictionary(document.documentElement.lang);
window.queue = [];
if (!crypto.randomUUID)
  Object.defineProperty(crypto, "randomUUID", {
    value: () => String(Math.random()),
  });
createRoot(document.querySelector("#app")).render(
  h(AnnouncementComposer, {
    item: null,
    w: d.white,
    t: d.console,
    labelCopy: d.white,
    localeTag: document.documentElement.lang,
    teams: [],
    teamsOrganizationId: "org",
    organizations: [{ id: "org", name: "Test" }],
    currentOrgId: "org",
    onSaved: () => {},
    onClose: () => {},
  }),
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
    await p.locator("input:not([type=file])").first().fill("Test");
    await p.fill("textarea", "body");
    const pick = (n) =>
      p.locator("input[type=file]").setInputFiles(
        Array.from({ length: n }, (_, i) => ({
          name: i + ".png",
          mimeType: "image/png",
          buffer: Buffer.from(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
            "base64",
          ),
        })),
      );
    const publish = p.locator(".anw-two .is-pri"),
      draft = p.locator(".anw-two .is-gray");
    await p.waitForSelector(".anw-two .is-pri:enabled");
    await pick(3);
    assert.equal(
      await p.innerText(".anw-cmp__foot .anw-soft"),
      { ko: "사진 준비 중…", ja: "写真を準備中…", en: "Preparing photos…" }[
        locale
      ],
    );
    for (const btn of [publish, draft, p.locator(".anw-pic.is-add")])
      assert.ok(await btn.isDisabled());
    const finish = async (ok) => {
      await p.evaluate(
        (ok) => window.queue.splice(0).forEach((f) => f(ok)),
        ok,
      );
      await p.waitForSelector(".anw-two .is-pri:enabled");
    };
    await finish(true);
    const count = () => p.locator(".anw-pic__x").count();
    assert.equal(await count(), 3);
    await pick(3);
    assert.equal(await p.evaluate(() => window.queue.length), 0);
    await pick(2);
    await finish(false);
    assert.equal(await count(), 3);
    assert.ok(await draft.isEnabled());
    await pick(2);
    await finish(true);
    assert.equal(await count(), 5);
    await publish.click();
    await p.waitForFunction(() => window.sent);
    assert.equal(await p.evaluate(() => window.sent.imageUrls.length), 5);
    assert.deepEqual(errors, []);
    console.log(locale, "passed");
    await p.close();
  }
} finally {
  await b.close();
}
