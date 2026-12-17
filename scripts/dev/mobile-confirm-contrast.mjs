// 모바일 예약 취소·차단 시트의 제목과 하단 버튼을 실제 스타일로 확인한다.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || "playwright-core");
const css = readFileSync("src/components/mobile/ops/mobile-ops-sheets-white.css", "utf8");
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ deviceScaleFactor: 2 });
  for (const width of [390, 320, 600, 1024]) {
    await page.setViewportSize({ width, height: 420 });
    for (const [title, cancel, keep, back, apply] of [
      ["예약을 취소할까요?", "네, 취소합니다", "그대로 두기", "돌아가기", "123박 차단"],
      ["予約をキャンセルしますか?", "はい、キャンセルします", "そのままにする", "戻る", "123泊をブロック"],
      ["Cancel this booking?", "Yes, cancel it", "Keep it", "Back", "Block 123 nights"],
    ]) {
      await page.setContent(`<style>*{box-sizing:border-box}body{margin:auto;padding:20px;max-width:460px;font:16px system-ui}${css}</style>
        <div class="msw"><h3 class="msw-cxl-t">${title}</h3>
          <div class="msw-foot"><button class="msw-btn red">${cancel}</button><button class="msw-btn text">${keep}</button></div>
          <div class="msw-foot two"><button class="msw-btn ghost">${back}</button><button class="msw-btn red">${apply}</button></div>
        </div>`);
      if (process.argv[2] && width === 390 && title.startsWith("예약")) {
        await page.locator(".msw-foot").first().screenshot({ path: process.argv[2] });
      }
      const result = await page.locator("button").evaluateAll(buttons => buttons.map(button => {
        const style = getComputedStyle(button);
        const luminance = color => color.match(/\d+/g).slice(0, 3).reduce((sum, value, i) => {
          const channel = Number(value) / 255;
          const linear = channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
          return sum + linear * [0.2126, 0.7152, 0.0722][i];
        }, 0);
        return {
          contrast: button.matches(".red") ? (luminance(style.color) + 0.05) / (luminance(style.backgroundColor) + 0.05) : null,
          weight: style.fontWeight,
          fits: button.clientHeight >= 44 && button.scrollWidth <= button.clientWidth && button.scrollHeight <= button.clientHeight,
        };
      }));
      for (const button of result) {
        assert.ok(button.fits && button.weight === "600" && (button.contrast === null || button.contrast >= 4.5), JSON.stringify(button));
      }
    }
  }
} finally {
  await browser.close();
}
