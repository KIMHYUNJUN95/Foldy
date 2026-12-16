// PLAYWRIGHT_PATH=/path/to/playwright-core node scripts/dev/mobile-cleaning-motion.mjs
// 빈 청소 목록 두 곳의 입체 그림을 스크롤·회전·재렌더링 중 확인한다. 서버 연결 없음.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { build } from "vite";

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || "playwright-core");
const entry = `
  import React, { createElement as h } from "react";
  import { createRoot } from "react-dom/client";
  import { FoldyEmpty } from "@/components/shared/foldy-empty";
  import "@/components/mobile/cleaning-screen.css";
  const root = createRoot(document.querySelector("#root"));
  const column = title => h("section", {className:"cln-col"}, h(FoldyEmpty,{title,compact:true}));
  window.redraw = () => root.render(h("div", {className:"cln-cols"},
    column("청소할 방이 없습니다"), h("div",{className:"cln-side"}, column("완료한 방이 없습니다"))));
  window.redraw();
`;
const { output } = await build({
  configFile: false, envFile: false, logLevel: "error",
  resolve: { alias: { "@": resolve("src") } },
  plugins: [{
    name: "cleaning-motion",
    resolveId: id => id === "test-entry" ? "\0test-entry" : null,
    load: id => id === "\0test-entry" ? entry : null,
  }],
  build: { write: false, rollupOptions: {
    input: "test-entry", output: { format: "iife", codeSplitting: false },
  } },
});
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ hasTouch: true, viewport: { width: 390, height: 844 } });
  await page.setContent('<style>body{margin:0;padding:80px 16px 100vh}</style><main id="root"></main>');
  for (const file of output) {
    if (file.type === "chunk") await page.addScriptTag({ content: file.code });
    else if (file.fileName.endsWith(".css")) await page.addStyleTag({ content: String(file.source) });
  }
  await page.waitForSelector(".fem__stage");
  await page.evaluate(() => { window.layers = [...document.querySelectorAll(".fem__ly")]; });
  let samples = 0;
  for (const [width, height] of [[390,844], [844,390], [600,800], [1024,768], [320,568]]) {
    await page.setViewportSize({ width, height });
    for (let step = 0; step < 8; step++) {
      const clips = await page.evaluate(async index => {
        window.scrollTo(0, index * 10);
        window.redraw();
        await new Promise(requestAnimationFrame);
        const layers = [...document.querySelectorAll(".fem__ly")];
        if (layers.length !== 6 || layers.some((layer,i) => layer !== window.layers[i] ||
          layer.getBoundingClientRect().width === 0 || getComputedStyle(layer).opacity !== "1")) {
          throw Error("그림이 사라지거나 다시 만들어짐");
        }
        if (document.documentElement.scrollWidth > innerWidth) throw Error("가로 넘침");
        return [...document.querySelectorAll(".fem__stage")].map(stage => {
          const { x, y, width, height } = stage.getBoundingClientRect();
          if (x < 0 || y < 0 || x + width > innerWidth || y + height > innerHeight) throw Error("그림 잘림");
          return { x, y, width, height };
        });
      }, step);
      assert.equal(clips.length, 2);
      for (const clip of clips) {
        // DOM이 남아 있어도 실제 화면에서 바구니의 진한 보라색 테두리가 빠지는지 확인.
        const png = await page.screenshot({ clip });
        const pixels = await page.evaluate(async data => {
          const image = new Image();
          image.src = "data:image/png;base64," + data;
          await image.decode();
          const { width, height } = image;
          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext("2d");
          ctx.drawImage(image, 0, 0);
          const rgba = ctx.getImageData(0, 0, width, height).data;
          let count = 0;
          for (let i = 0; i < rgba.length; i += 4) {
            if (rgba[i + 2] - rgba[i + 1] > 100) count++;
          }
          return count;
        }, png.toString("base64"));
        assert.ok(pixels > 80, width + "px 그림 누락");
        samples++;
      }
    }
  }
  await page.emulateMedia({ reducedMotion: "reduce" });
  assert.equal(await page.evaluate(() => document.getAnimations().length), 0);
  console.log("바구니 화면 검사 통과", samples);
} finally {
  await browser.close();
}
