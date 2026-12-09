import { describe, expect, it } from "vitest";

import { getDictionary } from "@/lib/i18n";

/** 2026-12-09 (0-J 첫 조각): owner · senior_managing_director 는 화면에서 「어드민」 하나로만 보인다. DB 코드는 그대로. */
describe("역할 표시 이름 (roles 사전)", () => {
  const expected = {
    ko: { owner: "어드민", senior_managing_director: "어드민", office_admin: "오피스 관리자", cs_staff: "CS 관리자", field_manager: "현장 관리자", staff: "아르바이트 리더", part_time_staff: "아르바이트", developer_super_admin: "개발자" },
    ja: { owner: "アドミン", senior_managing_director: "アドミン", office_admin: "オフィス管理者", field_manager: "現場管理者", staff: "アルバイトリーダー", part_time_staff: "アルバイト", developer_super_admin: "開発者" },
    en: { owner: "Admin", senior_managing_director: "Admin", office_admin: "Office Admin", cs_staff: "CS Manager", field_manager: "Field Manager", staff: "Part-time Leader", part_time_staff: "Part-timer", developer_super_admin: "Developer" },
  } as const;

  for (const locale of ["ko", "ja", "en"] as const) {
    it(`${locale}: owner 와 전무 코드는 어드민으로, 나머지는 그대로`, () => {
      const roles = getDictionary(locale).roles as Record<string, string>;
      for (const [code, label] of Object.entries(expected[locale])) {
        expect(roles[code], `${locale}.${code}`).toBe(label);
      }
    });
  }

  // 역할 뜻의 오너 · 소유자는 화면 문구에 남지 않는다. 역할이 아닌 뜻(프로젝트 주인 · 오너 사용 숙박)만 허용.
  const ROLE_SENSE = /오너|소유자|オーナー/;
  const ALLOWED = [/\.roleOwner$/, /\.dpOwnerCanEdit$/, /\.ownerCanEditNote$/, /\.bkPurposes\.owner$/, /\.bkMemoPlaceholder$/];
  function collect(node: unknown, path: string, out: string[]) {
    if (typeof node === "string") {
      if (ROLE_SENSE.test(node) && !ALLOWED.some((re) => re.test(path))) out.push(`${path}: ${node}`);
    } else if (node && typeof node === "object") {
      for (const [k, v] of Object.entries(node)) collect(v, `${path}.${k}`, out);
    }
  }
  for (const locale of ["ko", "ja"] as const) {
    it(`${locale}: 사전에 역할 뜻의 오너 · 소유자 문구가 없다`, () => {
      const hits: string[] = [];
      collect(getDictionary(locale), locale, hits);
      expect(hits).toEqual([]);
    });
  }
});
