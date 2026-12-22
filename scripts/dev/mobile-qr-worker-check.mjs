// PLAYWRIGHT_PATH=/path/to/playwright-core node scripts/dev/mobile-qr-worker-check.mjs
// 합성 QR만 사용한다. 카메라·위치 권한과 서버 제출은 필요 없다.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import QRCode from "qrcode";
import { build } from "vite";

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || "playwright-core");
const { output } = await build({
  configFile: false, envFile: false, logLevel: "error",
  build: { write: false, rollupOptions: {
    input: resolve("src/components/attendance/qr-scanner.ts"),
    preserveEntrySignatures: "strict",
    output: { entryFileNames: "scan.js" },
  } },
});
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL });
try {
  const token = "https://example.org/mobile/attendance/capture?token=att_0123456789abcdef0123456789abcdef";
  const qr = await QRCode.toDataURL(token, { width: 640 });
  for (const fallback of [false, true]) {
    const page = await browser.newPage();
    await page.route("**/*", route => {
      const path = new URL(route.request().url()).pathname.slice(1);
      if (!path) return route.fulfill({ contentType: "text/html", body: "<body></body>" });
      const asset = output.find(item => item.fileName === path);
      return asset ? route.fulfill({ contentType: "text/javascript", body: asset.code ?? asset.source }) : route.abort();
    });
    await page.goto("https://local.test/");
    for (const size of [420, 96, 112, 128, 144, 160, 192]) {
      const result = await page.evaluate(async ({ qr, fallback, size }) => {
        const { startQrScanner } = await import("/scan.js");
        const video = document.createElement("canvas");
        video.width = 1920;
        video.height = 1080;
        Object.assign(video, { videoWidth:1920, videoHeight:1080, readyState:3 });
        let frames = 0;
        Object.defineProperty(video, "currentTime", { get: () => ++frames / 10 });
        const image = new Image();
        image.src = qr;
        await image.decode();
        const ctx = video.getContext("2d");
        ctx.fillStyle = "white";
        ctx.fillRect(0,0,1920,1080);
        ctx.drawImage(image, 960-size/2, 540-size/2, size, size);
        const canvas = document.createElement("canvas");
        let answered = false;
        const Original = window.Worker;
        window.Worker = class extends Worker {
          constructor(...args) {
            if (fallback) throw Error("worker disabled");
            super(...args);
            this.addEventListener("message", () => { answered = true; });
          }
        };
        return new Promise((resolve, reject) => {
          const timer = setTimeout(() => { stop(); reject(Error("QR timeout")); }, 5000);
          const stop = startQrScanner(video, canvas, code => {
            clearTimeout(timer);
            stop();
            window.Worker = Original;
            resolve([code, canvas.width, canvas.height, answered, frames]);
          }, () => reject(Error("QR failed")));
        });
      }, { qr, fallback, size });
      assert.deepEqual(result.slice(0,4), [token, 640, 360, !fallback]);
      assert.ok(result[4] <= 2);
      if (size === 96) assert.equal(result[4], 2);
    }
    await page.close();
  }
  console.log("QR worker and local fallback passed");
} finally {
  await browser.close();
}
