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
  await wait(470);
  assert.equal(await width(), 252);
  assert.deepEqual(await main.boundingBox(), before);
  await page.keyboard.press("Escape");
  await wait(320);
  assert.equal(await width(), 72);

  await moveOut();
  await enter();
  await wait(470);
  await moveOut();
  await wait(130);
  await enter();
  await wait(380);
  assert.equal(await width(), 252);
  await pin.click();
  await moveOut();
  await wait(640);
  assert.equal(await width(), 252);
  assert.equal(await pin.getAttribute("aria-pressed"), "true");
  await pin.click();
  await moveOut();
  await wait(640);
  assert.equal(await width(), 72);
  assert.deepEqual(await main.boundingBox(), before);
}
