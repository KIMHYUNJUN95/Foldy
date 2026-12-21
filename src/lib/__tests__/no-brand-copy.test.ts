import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * Foldy 는 여러 회사에 파는 제품이라, 한 회사가 예전에 쓰던 도구 이름이 화면 문구에 남으면 안 된다.
 * 사전을 실행하지 않고 파일 글자를 그대로 읽는다 — 어느 언어 · 어느 키에 남았는지 줄 번호로 바로 보이게.
 */
const BANNED = "STAY ARI Manager";

const root = process.cwd();
const checkinDir = join(root, "apps/checkin/src/lib/i18n");
const files = [
  "src/lib/i18n.ts",
  ...readdirSync(checkinDir)
    .filter((name) => name.endsWith(".json"))
    .map((name) => `apps/checkin/src/lib/i18n/${name}`),
];

function findBannedLines(relativePath: string): string[] {
  return readFileSync(join(root, relativePath), "utf8")
    .split("\n")
    .flatMap((line, index) => (line.includes(BANNED) ? [`${relativePath}:${index + 1}`] : []));
}

describe("회사 중립 문구", () => {
  it("체크인 앱 사전 파일을 찾는다", () => {
    expect(files.length).toBeGreaterThan(1);
  });

  it.each(files)("%s 에 옛 도구 이름이 없다", (relativePath) => {
    expect(findBannedLines(relativePath)).toEqual([]);
  });
});
