// PLAYWRIGHT_PATH=/path/to/playwright-core node scripts/dev/admin-feedback-check.mjs
import { build } from "vite";
import { resolve } from "node:path";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT_PATH || "playwright-core",
);
const mocks = {
  "next/link": "export default ()=>null",
  "next/navigation": "export const useRouter=()=>({refresh(){}})",
  "@/lib/haptics": "export const haptic=()=>{}",
  "@/app/admin/recruit/actions":
    "export const deleteApplication=()=>{},openApplicationResume=()=>{},setApplicationStatus=()=>{},saveApplicationNote=(id,v,e)=>new Promise(r=>{window.calls.push([v,e]);window.done=(result={ok:true})=>r(result)})",
  "@/components/announcements/announcement-image-uploader":
    "export const compressImageFile=async f=>f",
  "@/components/request-image": "export const RequestImage=()=>null",
  "@/app/admin/complaints/actions":
    "export const uploadManualComplaintImageAction=()=>new Promise(r=>window.upload=()=>r({error:'failed'})),createManualComplaintAction=data=>new Promise((resolve,reject)=>{window.sent=Object.fromEntries(data);window.finish=ok=>ok===null?reject(new Error('offline')):resolve(ok?{id:'mock'}:{error:'failed'})})",
  "test-entry": `
import { createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { ComplaintCreateLauncher } from "@/components/admin/complaints/complaint-create-launcher";
if (!crypto.randomUUID)
  Object.defineProperty(crypto, "randomUUID", {
    value: () => String(Math.random()),
  });
const root = createRoot(document.querySelector("#app"));
window.complaint = () =>
  root.render(
    h(ComplaintCreateLauncher, {
      initialOpen: true,
      label: "create",
      labels: new Proxy({}, { get: (_, k) => String(k) }),
      reservations: [],
      places: [],
    }),
  );
import { getDictionary } from "@/lib/i18n";
import { RecruitNoteField } from "@/components/admin/recruit/recruit-panel-client";
window.copy = getDictionary(document.documentElement.lang).recruit;
window.notes = (key) => {
  window.calls = [];
  window.done = null;
  window.refreshNote = (reviewNote) => root.render(
    h(RecruitNoteField, {
      key,
      application: { id: key, reviewNote },
      copy: window.copy,
    }),
  );
  window.refreshNote("A");
};
window.closeNote = () => root.render(null);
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
    await p.evaluate(() => window.complaint());
    const title = p.locator("#cxc-title"),
      body = p.locator("#cxc-body"),
      submit = p.locator(".cxw-btn.is-pri"),
      close = p.locator(".cxw-ph__x");
    await title.fill("first");
    await p.locator("input[type=file]").setInputFiles({
      name: "demo.png",
      mimeType: "image/png",
      buffer: Buffer.from("mock"),
    });
    await p.waitForFunction(() => !!window.upload);
    assert.ok(await submit.isDisabled());
    await body.fill("details");
    await p.evaluate(() => window.upload());
    await p.waitForSelector(".cxw-btn.is-pri:enabled");
    for (const ok of [false, null, true]) {
      await submit.click();
      await p.waitForFunction(() => !!window.finish);
      assert.ok(await close.isDisabled());
      await p.locator(".panel-scrim").evaluate((el) => el.click());
      assert.equal(await p.evaluate(() => window.sent.description), "details");
      await p.keyboard.press("Escape");
      await body.evaluate((el) => el.focus());
      await p.keyboard.type("lost");
      assert.equal(await body.inputValue(), "details");
      await p.evaluate((ok) => {
        window.finish(ok);
        window.finish = null;
      }, ok);
      if (!ok) {
        await p.waitForSelector(".cxw-btn.is-pri:enabled");
        assert.equal(await title.inputValue(), "first");
        assert.equal(await body.inputValue(), "details");
        assert.equal(await p.locator("[role=alert]").count(), 1);
      }
    }
    await p.waitForSelector("#cxc-title", { state: "detached" });
    await p.click(".cxw-create");
    assert.equal(await title.inputValue(), "");
    await close.click();
    const note = p.locator("#rcw-note");
    for (const mode of ["blur", "pagehide", "unmount"]) {
      await p.evaluate((k) => window.notes(k), mode);
      await p.waitForFunction(
        () => document.querySelector("#rcw-note")?.value === "A",
      );
      await note.fill("B");
      await note.press("Tab");
      await p.waitForFunction(() => window.calls.length === 1);
      await note.fill("A");
      if (mode === "blur") await note.press("Tab");
      if (mode === "pagehide")
        await p.evaluate(() => window.dispatchEvent(new Event("pagehide")));
      if (mode === "unmount") {
        await p.evaluate(() => window.closeNote());
        await p.waitForSelector("#rcw-note", { state: "detached" });
      }
      await p.evaluate(() => window.done());
      await p.waitForFunction(() => window.calls.length === 2);
      assert.deepEqual(await p.evaluate(() => window.calls), [
        ["B", "A"],
        ["A", "B"],
      ]);
      await p.evaluate(() => window.done());
      if (mode !== "unmount")
        await p.waitForFunction(
          () =>
            document.querySelector(".rcw-nf__st")?.textContent ===
            window.copy.wNoteSavedShort,
        );
    }
    // 페이지를 다시 열었을 때 실패가 보이고 같은 메모를 재시도할 수 있다.
    await p.evaluate(() => window.notes("retry"));
    await note.fill("retry");
    await p.evaluate(() => window.dispatchEvent(new Event("pagehide")));
    await p.waitForFunction(() => window.calls.length === 1);
    await p.evaluate(() => window.done({ ok: false, error: "failed" }));
    await p.waitForFunction(
      () =>
        document.querySelector(".rcw-nf__st")?.textContent ===
        window.copy.noteSaveFailed,
    );
    assert.equal(await note.inputValue(), "retry");
    await note.press("Tab");
    await p.waitForFunction(() => window.calls.length === 2);
    assert.deepEqual(await p.evaluate(() => window.calls[1]), ["retry", "A"]);
    await p.evaluate(() => window.done());
    await p.waitForFunction(
      () =>
        document.querySelector(".rcw-nf__st")?.textContent ===
        window.copy.wNoteSavedShort,
    );

    // 저장 도중 다른 담당자의 값이 먼저 도착하면 같은 값의 새로고침에도 반영된다.
    await p.evaluate(() => window.notes("conflict"));
    await note.fill("B");
    await note.press("Tab");
    await p.waitForFunction(() => window.calls.length === 1);
    await note.fill("A");
    await note.press("Tab");
    await p.evaluate(() => window.refreshNote("C"));
    await p.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    assert.equal(await note.inputValue(), "A");
    await p.evaluate(() => window.done({ ok: false, error: "stale" }));
    await p.waitForFunction(() => window.calls.length === 2);
    await p.evaluate(() => window.done({ ok: false, error: "stale" }));
    await p.evaluate(() => window.refreshNote("C"));
    await p.waitForFunction(
      () => document.querySelector("#rcw-note").value === "C",
    );
    await note.fill("D");
    await note.press("Tab");
    await p.waitForFunction(() => window.calls.length === 3);
    assert.deepEqual(await p.evaluate(() => window.calls[2]), ["D", "C"]);
    await p.evaluate(() => window.done());
    await p.waitForFunction(
      () =>
        document.querySelector(".rcw-nf__st")?.textContent ===
        window.copy.wNoteSavedShort,
    );
    assert.equal(await note.inputValue(), "D");
    assert.deepEqual(errors, []);
    console.log(locale, "passed");
    await p.close();
  }
} finally {
  await b.close();
}
