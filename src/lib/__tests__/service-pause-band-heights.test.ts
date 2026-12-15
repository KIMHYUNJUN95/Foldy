import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

// 맨 위 띠(점검 · 지원 보기)가 뜨면 대시보드는 띠 높이만큼 내려간다. 화면 높이(100vh/100dvh)를 직접 쓰는 칸이
// 그만큼 줄지 않으면 바닥이 화면 밖으로 밀린다 — 판매 캘린더 아래 떠 있는 바가 잘리던 것(2026-12-16).
const ROOT = process.cwd();
const DIRS = ["src/components/admin", "src/components/notification-settings"];

/** 본문 흐름 밖(가운데 모달 · 창 기준 팝오버 · 띠가 없는 화면)이거나, service-pause.css 가 따로 줄이는 것. */
const EXEMPT = [
  ".adm .app", // service-pause.css 가 줄인다
  ".adm .admcal__panel", // service-pause.css 가 줄인다
  ".adm.rcv", // 로그인 밖 지원서 화면
  ".adm .modal",
  ".adm .msmodal",
  ".adm .dviewer__stage",
  ".adm .npm",
  ".adm .ctxp",
  ".adm .tpop-anchor > .pop",
  ".adm .atw-rpt",
  ".stw-ssroot .stw-ss",
  ".ota-pop",
];

/** 이름이 딱 맞거나 상태 · 변형(`.on` · `:hover`)이 붙은 것만 — `.adm .app-xyz` 같은 다른 이름은 면제하지 않는다. */
function isExempt(selector: string) {
  const trimmed = selector.trim();
  return EXEMPT.some((name) => trimmed.startsWith(name) && /^($|[.:[ ])/.test(trimmed.slice(name.length)));
}

function cssFiles(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { recursive: true, encoding: "utf8" })
    .filter((name) => name.endsWith(".css"))
    .map((name) => join(ROOT, dir, name));
}

function viewportHeightRules() {
  return DIRS.flatMap(cssFiles).flatMap((file) => {
    const css = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap(([, selector, body]) =>
      body
        .split(";")
        .map((line) => line.trim())
        .filter((line) => /^(min-|max-)?height\s*:/.test(line) && /\b100d?vh\b/.test(line))
        .map((line) => ({ file: relative(ROOT, file), selector: selector.trim().replace(/\s+/g, " "), line })),
    );
  });
}

describe("띠가 뜬 동안 대시보드 본문 높이", () => {
  it("본문 열(.adm .main)이 띠만큼 줄어든다", () => {
    const main = viewportHeightRules().find((rule) => rule.selector === ".adm .main");
    expect(main?.line).toContain("var(--sp-band-offset, 0px)");
  });

  it("화면 높이를 쓰는 본문 칸은 모두 띠 높이를 뺀다", () => {
    const missed = viewportHeightRules().filter(
      (rule) => !rule.line.includes("--sp-band-offset") && !rule.selector.split(",").every(isExempt),
    );
    expect(missed).toEqual([]);
  });
});
