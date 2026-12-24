import "server-only";

import type { AppBuildingAlias, AppBuildingNames } from "@/lib/app-api/contract/building-names";
import { buildingNamesFor, type BuildingCatalog } from "@/lib/buildings/catalog-model";
import type { Locale } from "@/lib/i18n";
import { PROPERTY_MATCHER_RULES } from "@/lib/room-label-normalization";

/**
 * `/me` 의 `buildingNames` — 웹 `/mobile` 레이아웃이 `BuildingNamesProvider` 에 주는 것과 **같은 카탈로그 · 같은 표**
 * (`buildingNamesFor`)를 보는 사람 언어로 만든다. 이름만 싣는다(주소 · 코드 · 지도 없음).
 *
 * 웹 `localizeBuildingName()` 은 표를 보기 전에 이름 맞추기 규칙(`getCanonicalPropertyName`, 0-D 결정 5 로 남긴 매처)을 거친다.
 * 앱에 그 규칙을 코드로 심지 않으려고 **데이터(`aliases`)로** 내려 준다 — 매처 파일의 `PROPERTY_MATCHER_RULES`(매처와 같은 글자 ·
 * 같은 순서)를 그대로 쓰고, 어긋나면 `app-api-building-names.test.ts` 의 표 비교가 실패한다. 이 회사 표에 그 건물이 하나도
 * 없으면 규칙을 싣지 않는다(다른 회사에는 아무 영향이 없다).
 */

export function buildAppBuildingNames(catalog: Pick<BuildingCatalog, "all">, locale: Locale): AppBuildingNames {
  if (catalog.all.length === 0) return { names: {} };
  const names = buildingNamesFor(catalog.all, locale);
  const aliases = PROPERTY_MATCHER_RULES.map(
    (rule): AppBuildingAlias => ({
      name: Object.hasOwn(names, rule.canonical) ? names[rule.canonical] : null,
      ...(rule.contains ? { contains: [...rule.contains] } : {}),
      ...(rule.pattern ? { pattern: rule.pattern } : {}),
    }),
  );
  return aliases.some((alias) => alias.name !== null) ? { names: { ...names }, aliases } : { names: { ...names } };
}
