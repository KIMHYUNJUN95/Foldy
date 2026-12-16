// PLAYWRIGHT_PATH=/path/to/playwright-core node scripts/dev/mobile-cleaning-check.mjs
// 운영 액션 대신 응답 시점을 직접 제어해 같은 방·다른 방·반대 선택의 연속 제출을 확인한다.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { build } from "vite";

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || "playwright-core");
const entry = `
  import React, { createElement as h } from "react";
  import { createRoot } from "react-dom/client";
  import { CleaningActionGroup, CleaningActionButton } from "@/components/cleaning/cleaning-action-group";
  import { CleaningCompletionPanel } from "@/components/cleaning/cleaning-completion-panel";
  window.calls = [];
  const hold = data => new Promise(resolve => {
    window.calls.push(data.get("choice"));
    window.finish = resolve;
  });
  function group(values) {
    return h(CleaningActionGroup, {}, values.map(value =>
      h("form", { key: value, action: hold },
        h("input", { type: "hidden", name: "choice", value }),
        h(CleaningActionButton, { className: "cln-start" }, value))));
  }
  createRoot(document.querySelector("#root")).render(h(React.Fragment, {},
    group(["101", "102"]), group(["yes", "no"]),
    h(CleaningCompletionPanel, {
      sessionId: "session-101", initialNowMs: Date.now(), startedAt: new Date().toISOString(),
      labels: { cancelCleaning: "cancel", confirmCancelCleaning: "confirm" },
    })));
`;
const mocks = {
  "test-entry": entry,
  "next/link": 'export default "a"',
  [resolve("src/components/shell/bottom-sheet")]: "export const BottomSheet = p => p.children(() => {})",
  [resolve("src/app/mobile/cleaning/actions")]: `
    export const cancelCleaningSession = data => new Promise(resolve => {
      window.calls.push(data.get("sessionId"));
      window.finish = resolve;
    });
    export const completeCleaningSession = () => {};
  `,
};
const { output } = await build({
  configFile: false, envFile: false, logLevel: "error",
  resolve: { alias: { "@": resolve("src") } },
  plugins: [{
    name: "cleaning-test", enforce: "pre",
    resolveId: id => Object.hasOwn(mocks, id) ? "\0" + id : null,
    load: id => id.startsWith("\0") ? mocks[id.slice(1)] : null,
  }],
  build: { write: false, rollupOptions: {
    input: "test-entry", output: { format: "iife", codeSplitting: false },
  } },
});
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ hasTouch: true, viewport: { width: 390, height: 844 } });
  await page.route("**/*", route => route.abort());
  page.setDefaultTimeout(3000);
  await page.setContent('<div id="root"></div>');
  await page.addScriptTag({ content: output.find(item => item.type === "chunk").code });
  const buttons = page.locator("button");
  await buttons.first().waitFor();
  for (const index of [0, 2]) {
    // 실제 터치는 React의 캡처와 버블 처리 사이에 렌더링이 일어날 수도 있다.
    await buttons.nth(index).tap();
    await page.waitForFunction(() => window.calls.length === 1);
    assert(await buttons.nth(index + 1).isDisabled(), "터치 후 다른 선택 잠금");
    await page.evaluate(() => { window.finish(); window.calls = []; });
    await page.waitForFunction(() => !document.querySelector("button:disabled"));
    await page.evaluate(i => {
      const forms = document.querySelectorAll("form");
      forms[i].querySelector("button").click();
      forms[i].requestSubmit();
      forms[i + 1].requestSubmit();
    }, index);
    await page.waitForFunction(() => window.calls.length > 0);
    await page.waitForTimeout(80);
    const calls = await page.evaluate(() => window.calls);
    console.log("first submit", calls);
    assert.deepEqual(calls, [index ? "yes" : "101"]);
    assert(await buttons.nth(index).isDisabled());
    assert(await buttons.nth(index + 1).isDisabled());
    assert(await buttons.nth(index ? 0 : 2).isEnabled());
    await page.evaluate(() => window.finish());
    await buttons.nth(index + 1).tap();
    await page.waitForFunction(() => window.calls.length === 2);
    assert.equal(await page.evaluate(() => window.calls[1]), index ? "no" : "102");
    await page.evaluate(() => { window.finish(); window.calls = []; });
    await page.waitForFunction(() => !document.querySelector("button:disabled"));
  }
  await page.getByText("cancel", { exact: true }).tap();
  const confirm = page.getByText("confirm", { exact: true });
  await confirm.tap();
  await page.waitForFunction(() => window.calls.length === 1);
  assert(await confirm.isDisabled(), "청소 취소 응답 대기 중 잠금");
  await confirm.evaluate(button => button.click());
  await page.evaluate(() => window.finish());
  await page.waitForFunction(() => !document.querySelector("button:disabled"));
  assert.deepEqual(await page.evaluate(() => window.calls), ["session-101"]);
  await confirm.tap();
  await page.waitForFunction(() => window.calls.length === 2);
  await page.evaluate(() => window.finish());
  console.log("청소 취소 검사 통과");
  console.log("청소 시작·지난 청소 종료 중복 제출 방지 및 재시도 통과");
} finally {
  await browser.close();
}
