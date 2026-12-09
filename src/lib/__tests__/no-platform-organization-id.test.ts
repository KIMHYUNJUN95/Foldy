import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 0-G G1(17e §5) — 가짜 회사 `"platform"` 은 없앴다. 회사 id 를 문자열 "platform" 과 비교하는 코드가 다시 생기지 않게 막는다.
 * 운영자 여부는 `session.user.platformOperator` 로만 본다.
 */
const ROOT = join(process.cwd(), "src");
const PATTERNS = [
  /organization(?:\.id|Id|_id)\s*[!=]==?\s*["']platform["']/,
  /["']platform["']\s*[!=]==?\s*\w*organization/i,
  /PLATFORM_PSEUDO_ORGANIZATION_ID/,
];

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name === "__tests__" || name === "node_modules") continue;
      walk(full, out);
    } else if (/\.(ts|tsx)$/.test(name)) {
      out.push(full);
    }
  }
  return out;
}

describe("no fake platform organization id", () => {
  it("no source file compares an organization id to \"platform\"", () => {
    const hits: string[] = [];
    for (const file of walk(ROOT)) {
      const lines = readFileSync(file, "utf8").split("\n");
      lines.forEach((line, i) => {
        if (PATTERNS.some((re) => re.test(line))) hits.push(`${relative(process.cwd(), file)}:${i + 1}`);
      });
    }
    expect(hits).toEqual([]);
  });
});
