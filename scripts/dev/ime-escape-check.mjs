// PLAYWRIGHT_PATH=/path/to/playwright-core node scripts/dev/ime-escape-check.mjs
//   SERVER=start  → next dev 대신 이미 만들어 둔 빌드(next start)로 본다. 빌드에는 주소가 박히므로 아래 가짜 값으로 만든 빌드만 받는다:
//   NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:9 NEXT_PUBLIC_SUPABASE_ANON_KEY=local-check npm run build
//
// 변환 중 Esc 가 창 · 패널 · 시트를 닫지 않는지 진짜 Chrome 으로 본다(src/lib/ime-escape-guard.ts).
// - 실제 앱(로그인이 필요 없는 가입 화면)을 빈 포트에 띄운다. Supabase 주소는 닿지 않는 가짜 값 — 어떤 DB 에도 붙지 않는다.
// - 앱 자체 화면: 언어 메뉴(document) · 약관 창(window).
// - 로그인 뒤에만 나오는 공용 부품(useAdminPanelA11y · BottomSheet · SettingsConfirm)은 진짜 소스를 묶어 같은 페이지에 얹는다.
// - 변환 상태는 CDP Input.imeSetComposition 으로 만든 진짜 composition 이다. 단 Esc 키 입력은 CDP 가 보낸다 — OS 입력기는 아니다.
// - 「늦은 Esc」 줄만 Safari 신호(compositionend 뒤 · keyCode 229)를 Chrome 에서 흉내 낸 것이다.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import { build } from "vite";

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || "playwright-core");
const mode = process.env.SERVER === "start" ? "start" : "dev";
const FAKE_SUPABASE_URL = "http://127.0.0.1:9";

// 빌드본은 실행할 때 준 주소가 아니라 빌드 때 박힌 주소를 쓴다. 가짜 주소로 만든 빌드가 아니면 돌리지 않는다(주소 값은 출력하지 않는다).
if (mode === "start") {
  const files = ["server", "static"]
    .map((dir) => join(".next", dir))
    .filter((dir) => existsSync(dir))
    .flatMap((dir) => readdirSync(dir, { recursive: true }).map((file) => join(dir, file)))
    .filter((file) => /\.(js|mjs|cjs|json|html|rsc)$/.test(file));
  let fake = false;
  let real = false;
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    fake ||= /http:\/\/127\.0\.0\.1:9(?!\d)/.test(text);
    real ||= /[a-z0-9]{20}\.supabase\.(co|in)\b/.test(text);
  }
  const reason = !files.length
    ? ".next 빌드가 없다"
    : real
      ? ".next 빌드에 실제 Supabase 주소가 들어 있다"
      : !fake
        ? ".next 빌드에 이 스크립트의 가짜 주소가 없다"
        : null;
  if (reason) {
    console.error(`멈춤: ${reason}. 파일 머리의 가짜 주소 빌드 명령으로 다시 만든 뒤 돌린다.`);
    process.exit(2);
  }
}

const probe = `
import { createElement as h, useState } from "react";
import { createRoot } from "react-dom/client";
import { useAdminPanelA11y } from "@/components/admin/shared/use-admin-panel-a11y";
import { BottomSheet } from "@/components/shell/bottom-sheet";
import { SettingsConfirm } from "@/components/admin/settings/settings-confirm";
const field = h("input", { id: "probe-field", type: "text" });
function Panel({ onClose }) {
  const ref = useAdminPanelA11y(onClose);
  return h("div", { ref, id: "probe-open", tabIndex: -1 }, field);
}
function Host({ kind }) {
  const [open, setOpen] = useState(true);
  if (kind === "confirm") return h("div", null, field, h(SettingsConfirm, {
    action: () => {}, fields: {}, trigger: "open", triggerClassName: "probe-trigger",
    title: "t", body: h("span", { id: "probe-open" }, "b"), keep: "k", ok: "o" }));
  if (!open) return null;
  const onClose = () => setOpen(false);
  return kind === "panel" ? h(Panel, { onClose }) : h(BottomSheet, { onClose, ariaLabel: "probe" }, h("div", { id: "probe-open" }, field));
}
const host = document.body.appendChild(document.createElement("div"));
const root = createRoot(host);
let n = 0;
window.mountProbe = (kind) => root.render(h(Host, { kind, key: ++n }));
window.unmountProbe = () => root.render(null);
`;
const { output } = await build({
  configFile: false,
  envFile: false,
  logLevel: "error",
  resolve: { alias: { "@": resolve("src") } },
  define: { "process.env.NODE_ENV": '"production"' },
  plugins: [{ name: "probe", enforce: "pre", resolveId: (id) => (id === "probe" ? "\0probe" : null), load: (id) => (id === "\0probe" ? probe : null) }],
  build: { write: false, rollupOptions: { input: "probe", output: { format: "iife", codeSplitting: false } } },
});
const probeCode = output.find((x) => x.type === "chunk").code;

const port = await new Promise((done) => {
  const s = createServer().listen(0, "127.0.0.1", () => {
    const { port: free } = s.address();
    s.close(() => done(free));
  });
});
assert.notEqual(port, 3000);
// next dev 는 켜질 때 이 두 파일을 다시 쓴다. 끝날 때 「지금 내용 = 원본 + next 가 바꾸는 것」일 때만 되돌리고, 사람이 고친 것이 섞였거나
// 판별이 안 되면 그대로 두고 알린다.
const originals = ["tsconfig.json", "next-env.d.ts"].filter((f) => existsSync(f)).map((f) => [f, readFileSync(f, "utf8")]);
function changedOnlyByNext(file, original, current) {
  if (file === "next-env.d.ts") {
    const same = (text) => text.replaceAll('"./.next/dev/types/', '"./.next/types/');
    return same(original) === same(current);
  }
  try {
    const before = JSON.parse(original);
    const after = JSON.parse(current);
    // next 는 두 칸 들여쓰기로 통째로 다시 쓴다 — 모양이 다르면 그 뒤에 누가 손댄 것이다.
    if (current !== `${JSON.stringify(after, null, 2)}\n`) return false;
    after.include = after.include.filter((x) => before.include.includes(x) || !/^\.next\/(dev\/)*types\/\*\*\/\*\.ts$/.test(x));
    return JSON.stringify(after) === JSON.stringify(before);
  } catch {
    return false;
  }
}
function restoreFiles() {
  for (const [file, original] of originals) {
    const current = existsSync(file) ? readFileSync(file, "utf8") : null;
    if (current === original) continue;
    if (current !== null && changedOnlyByNext(file, original, current)) writeFileSync(file, original);
    else console.error(`주의: ${file} 에 next 가 바꾼 것 말고 다른 변경이 있어 되돌리지 않았다 — 직접 확인할 것`);
  }
}

const server = spawn("node_modules/.bin/next", [mode, "-H", "127.0.0.1", "-p", String(port)], {
  detached: true,
  stdio: ["ignore", "pipe", "pipe"],
  env: { ...process.env, NEXT_PUBLIC_SUPABASE_URL: FAKE_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY: "local-check" },
});
let serverLog = "";
server.stdout.on("data", (d) => (serverLog += d));
server.stderr.on("data", (d) => (serverLog += d));
server.on("error", (e) => (serverLog += e));

// detached 로 띄워 server.pid 가 곧 내 프로세스 그룹이다. 신호는 그 그룹에만 보낸다.
const signalGroup = (signal) => {
  try {
    return server.pid ? process.kill(-server.pid, signal) : false;
  } catch {
    return false;
  }
};
const groupGone = async (ms) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (!signalGroup(0)) return true;
  return !signalGroup(0);
};

let browser;
let cleaning;
/** 정상 끝 · 오류 · 신호가 겹쳐도 한 번만 돈다. 서버가 완전히 꺼진 뒤에 파일을 되돌린다. */
const cleanup = () =>
  (cleaning ??= (async () => {
    signalGroup("SIGTERM");
    if (!(await groupGone(5000))) {
      signalGroup("SIGKILL");
      if (!(await groupGone(2000))) console.error(`주의: 서버 프로세스 그룹 ${server.pid} 이 남아 있다`);
    }
    restoreFiles();
    await browser?.close().catch(() => {});
  })());

let stopCode = 0;
for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143], ["SIGHUP", 129]]) {
  process.on(signal, () => {
    stopCode ||= code;
    void cleanup().finally(() => process.exit(stopCode));
  });
}
const failures = [];
const report = (name, ok, detail = "") => {
  console.log(`${ok ? "OK  " : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures.push(name);
};

try {
  const url = `http://127.0.0.1:${port}/auth/login?view=email&mode=signup&lang=ko&next=%2Fadmin`;
  for (let i = 0; ; i += 1) {
    const ok = await fetch(url).then((r) => r.ok, () => false);
    if (ok) break;
    assert.ok(i < 90 && server.exitCode === null, `server did not start\n${serverLog.slice(-2000)}`);
    await new Promise((r) => setTimeout(r, 500));
  }

  browser = await chromium.launch({
    channel: process.env.CHROME_CHANNEL || "chrome",
    // Playwright 가 신호를 먼저 받아 프로세스를 끝내면 서버 정리를 못 한다.
    handleSIGINT: false,
    handleSIGTERM: false,
    handleSIGHUP: false,
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  // 어떤 앱 코드보다 먼저: keydown 등록 순서와 실제로 온 Esc 이벤트를 적기만 한다(막지 않는다).
  await page.addInitScript(() => {
    window.keyOrder = [];
    window.escapes = [];
    window.addEventListener("keydown", (e) => e.key === "Escape" && window.escapes.push(e), true);
    const original = EventTarget.prototype.addEventListener;
    EventTarget.prototype.addEventListener = function (type, listener, options) {
      if (type === "keydown" && (this === window || this === document)) {
        const capture = options === true || Boolean(options?.capture);
        window.keyOrder.push({ on: this === window ? "window" : "document", capture, source: String(listener) });
      }
      return original.call(this, type, listener, options);
    };
  });
  await page.goto(url, { waitUntil: "networkidle" });
  const cdp = await page.context().newCDPSession(page);
  const settle = () => page.waitForTimeout(450);

  const order = await page.evaluate(() => window.keyOrder);
  const first = order[0];
  report(
    "앱이 붙인 첫 keydown 리스너가 공용 막기(window capture)",
    Boolean(first && first.on === "window" && first.capture && first.source.includes("stopImmediatePropagation")),
    `등록 ${order.length}개: ${order.map((o) => `${o.on}${o.capture ? "(capture)" : ""}`).join(" → ")}`,
  );

  const esc = async (keyCode) => {
    const key = { key: "Escape", code: "Escape", windowsVirtualKeyCode: keyCode };
    await cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...key });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...key });
    await settle();
    return page.evaluate(() => {
      const e = window.escapes.at(-1);
      return { isComposing: e.isComposing, keyCode: e.keyCode, prevented: e.defaultPrevented };
    });
  };
  const compose = async (selector) => {
    await page.locator(selector).first().evaluate((el) => el.focus());
    await cdp.send("Input.imeSetComposition", { text: "にほん", selectionStart: 3, selectionEnd: 3 });
  };
  const cancel = () => cdp.send("Input.imeSetComposition", { text: "", selectionStart: 0, selectionEnd: 0 });

  /** open: 창 열기, shown: 창 안의 요소, field: 변환할 입력 칸 */
  async function scenario(name, { open, shown, field }) {
    const isOpen = async () => (await page.locator(shown).count()) > 0;
    const ensureOpen = async () => {
      if (!(await isOpen())) await open();
      await page.locator(shown).first().waitFor();
      await settle();
    };
    // 진짜 변환 상태. 229 = Chrome 이 입력기 키에 주는 값, 27 = isComposing 만으로 걸러야 하는 경우.
    for (const keyCode of [229, 27]) {
      await ensureOpen();
      await compose(field);
      const seen = await esc(keyCode);
      assert.equal(seen.isComposing, true, "변환 상태가 만들어지지 않았다");
      report(`${name}: 변환 중 Esc(${keyCode}) → 남는다`, await isOpen());
      report(`${name}: 변환 중 Esc(${keyCode}) → preventDefault 없음`, !seen.prevented);
      await cancel();
    }
    await ensureOpen();
    await compose(field);
    await cancel();
    const late = await esc(229);
    assert.equal(late.isComposing, false);
    report(`${name}: 늦은 Esc(흉내 · isComposing false · 229) → 남는다`, await isOpen());

    await ensureOpen();
    await page.locator(field).first().evaluate((el) => el.focus());
    const plain = await esc(27);
    assert.deepEqual([plain.isComposing, plain.keyCode], [false, 27]);
    report(`${name}: 평소 Esc → 닫힌다`, !(await isOpen()));
  }

  const email = 'input[name="email"]';
  await scenario("앱 · 언어 메뉴", { open: () => page.locator(".langpill").click(), shown: ".langdd__menu", field: email });
  await scenario("앱 · 약관 창", {
    open: () => page.locator('a[href*="/legal/"]:visible, button[aria-haspopup="dialog"]:visible:not(.langpill)').first().click(),
    shown: '[role="dialog"][aria-modal="true"]',
    field: email,
  });

  await page.addScriptTag({ content: probeCode });
  const mount = (kind) => async () => {
    await page.evaluate((k) => window.mountProbe(k), kind);
    if (kind === "confirm") await page.locator(".probe-trigger").evaluate((el) => el.click());
  };
  for (const [name, kind] of [
    ["공용 부품 · useAdminPanelA11y(document)", "panel"],
    ["공용 부품 · BottomSheet(window)", "sheet"],
    ["공용 부품 · SettingsConfirm(window capture)", "confirm"],
  ]) {
    await scenario(name, { open: mount(kind), shown: "#probe-open", field: "#probe-field" });
    await page.evaluate(() => window.unmountProbe());
    await settle();
  }
} catch (error) {
  // 신호로 멈추는 중이면 끊긴 서버 · 브라우저 때문에 난 오류다.
  if (!stopCode) {
    console.error(error);
    failures.push("실행 오류");
  }
} finally {
  await cleanup();
}
if (!stopCode) console.log(failures.length ? `실패 ${failures.length}개` : "모두 통과");
process.exit(stopCode || (failures.length ? 1 : 0));
