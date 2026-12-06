import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import allowlist from "./no-new-tokyo-literal.allowlist.json";

/**
 * PMS 0-E 규칙 D3 — 새 코드는 `Asia/Tokyo` · `+09:00` · `¥` / `￥`(전각) / `JPY`(대소문자 무관) 를 직접 쓰지 않는다.
 * 문자열을 이어 붙여 피하는 경우는 잡지 않는다(리뷰 몫).
 * 회사 값은 src/lib/org-locale.ts(getOrgLocale) + src/lib/zoned-date.ts 로, 나라별 값은 src/config/country-presets.ts 한 곳에.
 *
 * 2026-12-07 지금 있는 파일을 허용 목록(no-new-tokyo-literal.allowlist.json)으로 얼렸다 — 목록은 **줄어들기만** 한다.
 *   * 목록 밖 파일에 글자가 나타나면 실패 → 회사 시간대 · 통화를 쓰도록 고친다.
 *   * 목록 안 파일에서 글자가 사라지면 실패 → 그 줄을 목록에서 지운다(다시 늘어나지 않게).
 * 검사 범위: src/**\/*.{ts,tsx}, 테스트(__tests__ · *.test.ts(x))와 src/lib/i18n.ts 제외.
 * 문서: docs/engineering/17-appendix/17a-0ABE.md 「0-E — 읽기 도우미」.
 */

// 이 파일 위치(src/lib/__tests__)에서 저장소 루트 — 어느 폴더에서 vitest 를 돌려도 같은 파일을 본다.
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const EXCLUDED = new Set(["src/lib/i18n.ts"]);

function sourceFiles(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) {
        if (name !== "__tests__") walk(path);
      } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) {
        const rel = relative(ROOT, path).split("\\").join("/");
        if (!EXCLUDED.has(rel)) out.push(rel);
      }
    }
  };
  walk(join(ROOT, "src"));
  return out.sort();
}

const FILES = sourceFiles();
const CONTENT = new Map(FILES.map((f) => [f, readFileSync(join(ROOT, f), "utf8")]));

const YEN = /[¥￥]|jpy/i;

const GUARDS = [
  { name: "Asia/Tokyo", list: allowlist.asiaTokyo, has: (s: string) => s.includes("Asia/Tokyo") },
  { name: "+09:00", list: allowlist.plus0900, has: (s: string) => s.includes("+09:00") },
  { name: "¥ / ￥ / JPY", list: allowlist.yen, has: (s: string) => YEN.test(s) },
] as const;

describe("도쿄 · 엔 글자 가드(0-E D3)", () => {
  it("새 앱 코드 중 country-presets.ts 만 목록에 있다(zoned-date · org-locale 은 글자 없음)", () => {
    for (const guard of GUARDS) {
      expect(guard.list).not.toContain("src/lib/zoned-date.ts");
      expect(guard.list).not.toContain("src/lib/org-locale.ts");
    }
    expect(allowlist.asiaTokyo).toContain("src/config/country-presets.ts");
    expect(allowlist.yen).toContain("src/config/country-presets.ts");
  });

  for (const guard of GUARDS) {
    it(`${guard.name}: 허용 목록 밖 파일에 새로 나타나지 않는다`, () => {
      const allowed = new Set<string>(guard.list);
      const offenders = FILES.filter((f) => !allowed.has(f) && guard.has(CONTENT.get(f)!));
      expect(offenders, `회사 값(getOrgLocale · zoned-date · country-presets)을 쓰세요: ${offenders.join(", ")}`).toEqual([]);
    });

    it(`${guard.name}: 목록 안 파일에서 글자가 사라졌으면 목록도 줄인다`, () => {
      const stale = guard.list.filter((f) => !CONTENT.has(f) || !guard.has(CONTENT.get(f)!));
      expect(stale, `no-new-tokyo-literal.allowlist.json 에서 지우세요: ${stale.join(", ")}`).toEqual([]);
    });
  }
});
