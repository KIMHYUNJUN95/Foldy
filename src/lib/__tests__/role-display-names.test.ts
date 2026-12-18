import { describe, expect, it } from "vitest";

import { getDictionary } from "@/lib/i18n";

/**
 * 2026-12-09 (0-J 첫 조각): owner · senior_managing_director 는 화면에서 「어드민」 하나로만 보인다.
 * 0-J J6c 2단계(17g §7-1): 셸이 아직 읽는 옛 역할 키도 **단계 이름**으로만 보인다 — 옛 역할 이름은 legacy-role-names.ts(과거 기록)에만.
 */
describe("역할 표시 이름 (roles 사전)", () => {
  const expected = {
    ko: { owner: "어드민", senior_managing_director: "어드민", office_admin: "어드민", cs_staff: "스태프", field_manager: "매니저", staff: "스태프", part_time_staff: "스태프", developer_super_admin: "개발자" },
    ja: { owner: "アドミン", senior_managing_director: "アドミン", office_admin: "アドミン", cs_staff: "スタッフ", field_manager: "マネージャー", staff: "スタッフ", part_time_staff: "スタッフ", developer_super_admin: "開発者" },
    en: { owner: "Admin", senior_managing_director: "Admin", office_admin: "Admin", cs_staff: "Staff", field_manager: "Manager", staff: "Staff", part_time_staff: "Staff", developer_super_admin: "Developer" },
  } as const;

  for (const locale of ["ko", "ja", "en"] as const) {
    it(`${locale}: 옛 역할 키는 단계 이름(단계 이름표와 같은 글자)으로`, () => {
      const roles = getDictionary(locale).roles as Record<string, string>;
      for (const [code, label] of Object.entries(expected[locale])) {
        expect(roles[code], `${locale}.${code}`).toBe(label);
      }
      const c = getDictionary(locale).admin.users.console;
      expect(roles.office_admin).toBe(c.wTierAdmin);
      expect(roles.field_manager).toBe(c.wTierManager);
      expect(roles.staff).toBe(c.wTierStaff);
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
