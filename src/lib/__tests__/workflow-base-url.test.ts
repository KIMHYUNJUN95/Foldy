import { readdirSync, readFileSync } from "fs";
import path from "path";
import { describe, expect, it } from "vitest";

// 크론 워크플로가 부르는 앱 주소는 저장소 변수 APP_BASE_URL 하나에서만 온다(PMS 0-A ②, 2026-12-02).
// 지금 주소는 변수가 없을 때의 기본값 자리에만 남는다 — 다른 곳에 다시 박아 넣으면 여기서 막힌다.
const WORKFLOW_DIR = path.resolve(".github/workflows");
const LEGACY_HOST = "stay-ops-two.vercel.app";
const DEFAULT_SLOT = "APP_BASE_URL: ${{ vars.APP_BASE_URL || 'https://stay-ops-two.vercel.app' }}";
const STRIP_LINE = 'APP_BASE_URL="${APP_BASE_URL%/}"';

const workflows = readdirSync(WORKFLOW_DIR)
  .filter((name) => name.endsWith(".yml") || name.endsWith(".yaml"))
  .map((name) => ({ name, text: readFileSync(path.join(WORKFLOW_DIR, name), "utf8") }));

function runBlocksUsingBaseUrl(text: string): string[] {
  const blocks: string[] = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const match = /^(\s*)run: \|\s*$/.exec(lines[i]);
    if (!match) continue;
    const indent = match[1].length;
    const body: string[] = [];
    let j = i + 1;
    for (; j < lines.length; j += 1) {
      const line = lines[j];
      if (line.trim() !== "" && line.search(/\S/) <= indent) break;
      body.push(line);
    }
    i = j - 1;
    const script = body.join("\n");
    if (script.includes("APP_BASE_URL")) blocks.push(script);
  }
  return blocks;
}

describe("GitHub Actions 앱 주소", () => {
  it("워크플로 파일을 읽는다", () => {
    expect(workflows.length).toBeGreaterThan(0);
  });

  it.each(workflows)("$name — 지금 주소는 vars.APP_BASE_URL 기본값 자리에만 있다", ({ text }) => {
    const offending = text
      .split("\n")
      .filter((line) => line.includes(LEGACY_HOST) && line.trim() !== DEFAULT_SLOT);
    expect(offending).toEqual([]);
  });

  const callers = workflows.filter(({ text }) => /\bcurl\b/.test(text) && text.includes("/api/"));

  it("앱을 부르는 워크플로가 있다", () => {
    expect(callers.map(({ name }) => name).sort()).toEqual([
      "beds24-price-job-worker.yml",
      "beds24-rates-sync.yml",
      "beds24-reconcile.yml",
      "beds24-reviews-sync.yml",
      "recruit-sync.yml",
    ]);
  });

  it.each(callers)("$name — APP_BASE_URL 을 기본값과 함께 정의하고 끝 / 를 뗀 뒤 주소를 만든다", ({ text }) => {
    expect(text.split("\n").some((line) => line.trim() === DEFAULT_SLOT)).toBe(true);
    const blocks = runBlocksUsingBaseUrl(text);
    expect(blocks.length).toBeGreaterThan(0);
    for (const script of blocks) {
      const firstUse = script.indexOf("${APP_BASE_URL}/");
      const strip = script.indexOf(STRIP_LINE);
      expect(strip).toBeGreaterThanOrEqual(0);
      expect(firstUse).toBeGreaterThan(strip);
    }
    expect(text).toMatch(/"\$\{APP_BASE_URL\}\/api\//);
  });
});
