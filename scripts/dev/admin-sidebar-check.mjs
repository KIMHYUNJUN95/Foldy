// 로그인된 관리자 페이지 또는 테스트용 셸에서 실행한다. 실제 저장이나 페이지 이동은 하지 않는다.
import assert from "node:assert/strict";

export async function checkAdminSidebar(page) {
  const sidebar = page.locator(".asb-layout > aside");
  const main = page.locator(".asb-layout > .main");
  const pin = sidebar.locator(".asb-tools [aria-pressed]");
  const moveOut = () => page.mouse.move(600, 150);
  const enter = () => page.mouse.move(36, 150);
  const width = async () => Math.round((await sidebar.boundingBox()).width);
  const wait = (ms) => page.waitForTimeout(ms);

  await sidebar.waitFor();
  await moveOut();
  const before = await main.boundingBox();
  assert.equal(await width(), 72);
  assert.equal(await page.locator(".asb-toggle").isVisible(), false);
  await enter();
  await wait(50);
  await moveOut();
  await wait(230);
  assert.equal(await width(), 72);

  await enter();
  await wait(670);
  assert.equal(await width(), 252);
  assert.deepEqual(await main.boundingBox(), before);
  const label = sidebar.locator(".asb-group .asb-label").first();
  assert.equal(await label.isVisible(), true);
  const motion = await page.evaluate(() => matchMedia("(prefers-reduced-motion: no-preference)").matches);
  const duration = () => sidebar.evaluate(el => parseFloat(getComputedStyle(el).transitionDuration));
  assert.equal(await duration(), motion ? 0.42 : 0);
  await page.keyboard.press("Escape");
  if (motion) {
    await page.waitForFunction(() => {
      const text = document.querySelector(".asb-group .asb-label");
      const opacity = Number(getComputedStyle(text).opacity);
      return opacity > 0.2 && opacity < 0.8 && text.getBoundingClientRect().height < 30;
    }, null, {timeout: 1000});
  }
  await wait(450);
  assert.equal(await duration(), motion ? 0.38 : 0);
  assert.equal(await label.isVisible(), false);
  assert.ok(await sidebar.locator("nav").evaluate(el => el.scrollWidth <= el.clientWidth));
  assert.equal(await width(), 72);

  await moveOut();
  await enter();
  await wait(670);
  await moveOut();
  await wait(130);
  await enter();
  await wait(380);
  assert.equal(await width(), 252);
  await pin.click();
  await moveOut();
  await wait(780);
  assert.equal(await width(), 252);
  assert.equal(await pin.getAttribute("aria-pressed"), "true");
  await pin.click();
  await moveOut();
  await wait(780);
  assert.equal(await width(), 72);
  assert.deepEqual(await main.boundingBox(), before);
}

// 전체 메뉴가 보이는 관리자 셸에서 실행. 끝날 때 원래 뷰포트와 접힌 상태를 복원한다.
export async function checkSidebarSpacing(page) {
  const original = page.viewportSize();
  const side = page.locator(".asb-layout > aside");
  const nav = side.locator("nav");
  const group = nav.locator(".asb-group").first();
  const centers = () => nav.locator(".asb-group").evaluateAll(nodes => nodes.map(node => {
    const rect = node.getBoundingClientRect();
    return rect.top + rect.height / 2;
  }));
  try {
    for (const height of [1152, 820, 600]) {
      await page.setViewportSize({width: 1440, height});
      await page.mouse.move(650, 150);
      await page.waitForTimeout(780);
      const closed = await centers();
      await page.mouse.move(36, 150);
      await page.waitForTimeout(660);
      const open = await centers();
      assert.ok(open.every((y, i) => Math.abs(y - closed[i]) < 2));
      const row = (await group.boundingBox()).height;
      assert.ok(row >= 40 && row <= 60);
      if (height === 1152) assert.ok(row >= 60);
      const footer = side.locator(".asb-pinned .asb-row").last();
      assert.ok(Math.abs((await footer.boundingBox()).height - row) < 1);
      for (const index of [0, open.length - 2, open.length - 1]) {
        const button = nav.locator(".asb-group").nth(index);
        const rect = await button.boundingBox();
        const x = rect.x + rect.width / 2;
        const y = rect.y + rect.height / 2;
        await page.mouse.click(x, y);
        await page.waitForTimeout(360);
        assert.equal(await button.getAttribute("aria-expanded"), "true");
        assert.ok(Math.abs((await centers())[index] - y) < 1);
        assert.ok(await button.evaluate((el, point) =>
          el.contains(document.elementFromPoint(point.x, point.y)), {x, y}));
        assert.ok(await nav.evaluate(el => el.scrollWidth <= el.clientWidth));
        const bottom = await side.locator(".asb-account").boundingBox();
        assert.ok(bottom.y + bottom.height <= height);
        await page.mouse.click(x, y);
        await page.waitForTimeout(360);
        assert.equal(await button.getAttribute("aria-expanded"), "false");
      }
    }
  } finally {
    await page.mouse.move(650, 150);
    await page.setViewportSize(original);
    await page.waitForTimeout(780);
  }
}
