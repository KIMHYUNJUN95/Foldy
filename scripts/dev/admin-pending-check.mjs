// PLAYWRIGHT_PATH=/path/to/playwright-core node scripts/dev/admin-pending-check.mjs
import { build } from "vite";
import { resolve } from "node:path";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT_PATH || "playwright-core",
);
import fs from "node:fs";
const src = fs.readFileSync(
  "src/components/admin/attendance/payroll-prep/payroll-prep-panel.tsx",
  "utf8",
);
const entry = `import React,{useState,useTransition} from 'react';import {createRoot} from 'react-dom/client';import {ManualSessionModal} from '@/components/admin/attendance/manual-session-modal';
${src.slice(src.indexOf("function parseYen"), src.indexOf("export function PayrollPrepPanel"))}
const root=createRoot(document.getElementById('app'));
window.pay=(v)=>root.render(<><MoneyField key='special' value={v} id="money" label="money" onCommit={n=>new Promise(r=>window.reply=ok=>{if(ok)window.pay(n);r(ok)})}/><TextField id="memo" value="old" label="memo" onCommit={n=>new Promise(r=>window.reply=r)}/></>);
window.att=()=>root.render(<ManualSessionModal staff={[{userId:"x",userName:"Test"}]} defaultDate="2026-12-17" locale="ko" localeTag="ko-KR" onClose={()=>{}} onDone={()=>root.render(null)}/>)
`;
const mocks = {
  "@/components/providers/session-provider":
    'export const useSession=()=>({session:{user:{preferredLanguage:"ko"}}})',
  "test-entry": (await import("typescript")).default.transpile(entry, {
    jsx: 4,
    module: 99,
    target: 9,
  }),
  "@/app/admin/attendance/actions":
    "export const createManualAttendanceSession=x=>new Promise(r=>{window.sent=x;window.finish=ok=>r({ok,reason:'error'})})",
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
  p.setDefaultTimeout(2000);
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

  for (const [id, ok, expected] of [
    ["money", true, "100"],
    ["money", false, "10"],
    ["memo", false, "old"],
  ]) {
    await p.evaluate(() => window.pay(10));
    const field = p.locator("#" + id);
    await field.fill("100");
    await field.press("Enter");
    await p.waitForSelector("#" + id + ":disabled");
    await p.evaluate((ok) => window.reply(ok), ok);
    await p.waitForSelector("#" + id + ":enabled");
    assert.equal(await field.inputValue(), expected);
  }
  await p.evaluate(() => {
    window.reply = null;
  });
  await p.focus("#money");
  await p.evaluate(() => window.pay(200));
  await p.waitForFunction(
    () => document.querySelector("#money").value === "200",
  );
  await p.keyboard.press("Tab");
  assert.equal(await p.evaluate(() => window.reply === null), true);
  await p.fill("#money", "234");
  await p.evaluate(() => window.pay(300));
  await p.waitForFunction(
    () => document.querySelector("#money").value === "234",
  );
  assert.equal(await p.inputValue("#money"), "234");
  await p.keyboard.press("Tab");
  await p.waitForSelector("#money:disabled");
  await p.evaluate(() => {
    window.reply(true);
    window.pay(300);
  });
  await p.waitForSelector("#money:enabled");
  assert.equal(await p.inputValue("#money"), "300");
  await p.evaluate(() => window.att());
  await p.click(".dd__btn");
  await p.getByRole("option", { name: "Test" }).click();
  await p.locator(".atp__trigger").first().click();
  await p.locator(".atp__opt").nth(9).click();
  await p.keyboard.press("Escape");
  await p.locator("input").first().fill("site");
  const reason = p.locator("input").last();
  await reason.fill("A");
  await p.click(".btn--pri");
  await p.waitForFunction(() => window.sent);
  assert.equal(await reason.evaluate((el) => !!el.closest("[inert]")), true);
  await p.evaluate(() => window.finish(false));
  await p.waitForSelector(".msmodal__body:not([inert])");
  assert.equal(await reason.inputValue(), "A");
  await reason.fill("B");
  await p.click(".btn--pri");
  await p.waitForFunction(() => window.sent.reason === "B");
  await p.evaluate(() => window.finish(true));
  await p.waitForSelector(".msmodal", { state: "detached" });
  assert.deepEqual(errors, []);
  console.log("PC6 checks passed");
} finally {
  await b.close();
}
