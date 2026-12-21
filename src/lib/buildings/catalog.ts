// 건물 카탈로그 — 서버 로더(0-D ①). 순수 모델 · 찾기 규칙은 `catalog-model.ts`.
//
//   * `getBuildingCatalog(organizationId)` — 한 요청 안에서는 React `cache()` 로 한 번, 요청 사이에는 `unstable_cache`
//     (키 `["buildings", organizationId]` · 태그 `buildings:<organizationId>` · 1시간)로 한 번 읽는다(문서 17 §2-5 규칙).
//   * 조직 id 는 확인된 세션 · 연결 · 크론에서 받은 `OrganizationId` 만 — 이 모듈은 세션을 읽지 않는다(캐시 안에서는 쿠키를 못 읽는다).
//     세션 · 크론에서 이미 확인한 글자 id 만 들고 있는 옛 서버 도우미(②)는 `getOrgBuildingCatalog(id)` — 사용자 입력 id 에는 쓰지 않는다.
//   * 읽기는 서비스 클라이언트 + `.eq("organization_id", id)` — 쿠키 없이 캐시할 수 있게.
//   * 건물을 고치는 쪽(② 설정 액션 · ④ 연결)은 저장 뒤 `revalidateBuildingCatalog(organizationId)` 를 부른다.
//   * 0-D ⑤ S2(운영 제외 · 셀프 체크인 · 방 코드 · 급여 코드 · 별칭) · S3-1(손님 링크 id · 독채 · 방 이름 예외 · 추가 언어 이름)
//     에서 더한 칸도 같이 읽는다. 칸이 아직 없는 DB(42703)면 한 단계씩 옛 목록으로 다시 읽고(전체 → 202701210101 까지 → 처음 칸)
//     없는 칸은 기본값(링크 id 는 null = 모름) — 이 경우는 캐시에 남으므로 마이그레이션 뒤 1시간 안에(또는 건물 저장 때) 새로 읽힌다.
//   * 빈 회사(건물 0개) = 빈 카탈로그(오류 아님). 읽기 오류는 한 번 더 읽고, 그래도 실패하면 **캐시하지 않고** 빈 카탈로그 +
//     로그(조직 id · 오류 코드만). 표 없음(마이그레이션 전)도 빈 카탈로그. 호출부(②)는 빈 카탈로그에서 원래 이름을 그대로 그린다.
// 문서: docs/engineering/17-appendix/17c-0D.md §3.

import "server-only";

import { cache } from "react";
import { revalidateTag, unstable_cache } from "next/cache";

import {
  BUILDING_COLUMNS,
  BUILDING_COLUMNS_ALL,
  BUILDING_COLUMNS_BASE,
  EMPTY_BUILDING_CATALOG,
  EMPTY_BUILDING_NAMES,
  buildingNameSetsOf,
  buildingNamesFor,
  buildingRowToRecord,
  indexBuildingCatalog,
  toClientBuildingCatalog,
  type BuildingCatalog,
  type BuildingNames,
  type BuildingRecord,
  type BuildingRow,
  type ClientBuildingCatalog,
} from "@/lib/buildings/catalog-model";
import { resolveLocale, type Locale } from "@/lib/i18n";
import { sessionOrganizationId, type OrganizationId } from "@/lib/org-scope/organization-id";
import type { AppSession } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

export type { BuildingCatalog, BuildingNames, BuildingRecord, ClientBuildingCatalog };
export { toClientBuildingCatalog };

/** 요청 사이 캐시 시간(초). 고치면 태그로 바로 지우므로 길어도 된다. */
const CATALOG_REVALIDATE_SECONDS = 3600;

export function buildingCatalogTag(organizationId: OrganizationId): string {
  return `buildings:${organizationId}`;
}

/** 표 없음 — 마이그레이션보다 앱이 먼저 나간 경우. */
function isMissingTable(code: string | undefined) {
  return code === "42P01" || code === "PGRST205";
}

class BuildingCatalogReadError extends Error {
  constructor(readonly code: string) {
    super(`buildings read failed: ${code}`);
    this.name = "BuildingCatalogReadError";
  }
}

/** 칸 없음 — 칸을 더한 마이그레이션(202701210101 · 202701230101)보다 앱이 먼저 나간 경우. */
function isMissingColumn(code: string | undefined) {
  return code === "42703";
}

function selectBuildingRows(organizationId: string, columns: string) {
  return getSupabaseServiceClient()
    .from("buildings")
    .select(columns)
    .eq("organization_id", organizationId)
    .order("sort_order", { ascending: true })
    .order("canonical_name", { ascending: true });
}

async function readBuildingRows(organizationId: string): Promise<BuildingRow[]> {
  let { data, error } = await selectBuildingRows(organizationId, BUILDING_COLUMNS_ALL);
  // 새 칸이 아직 없으면 한 단계씩 옛 목록으로 다시 읽는다 — 건물 이름 · 순서가 모든 화면에서 사라지지 않게(없는 칸은 기본값으로 읽힌다).
  //   전체(202701230101) → 202701210101 까지 → 처음 칸(202612080001).
  for (const columns of [BUILDING_COLUMNS, BUILDING_COLUMNS_BASE]) {
    if (!error || !isMissingColumn(error.code)) break;
    ({ data, error } = await selectBuildingRows(organizationId, columns));
  }
  if (error) {
    if (isMissingTable(error.code)) return [];
    // 던져서 캐시에 남지 않게 한다(잠깐의 오류가 1시간 동안 빈 목록으로 굳지 않게).
    throw new BuildingCatalogReadError(error.code ?? "unknown");
  }
  return (data ?? []) as unknown as BuildingRow[];
}

/** 요청 사이 캐시 — 줄 배열만 캐시한다(Map · 함수는 JSON 으로 못 남는다). */
function readBuildingRowsCached(organizationId: string): Promise<BuildingRow[]> {
  return unstable_cache(() => readBuildingRows(organizationId), ["buildings", organizationId], {
    tags: [`buildings:${organizationId}`],
    revalidate: CATALOG_REVALIDATE_SECONDS,
  })();
}

/** 회사 id 모양(uuid). 모양이 아닌 값은 회사가 아니다. */
const ORGANIZATION_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function loadBuildingCatalog(organizationId: string): Promise<BuildingCatalog> {
  // uuid 가 아니면 읽지 않고 빈 카탈로그 — DB 22P02 오류 · 오류 로그를 남기지 않는다.
  if (!ORGANIZATION_UUID_RE.test(organizationId)) return EMPTY_BUILDING_CATALOG;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const rows = await readBuildingRowsCached(organizationId);
      return rows.length === 0 ? EMPTY_BUILDING_CATALOG : indexBuildingCatalog(rows.map(buildingRowToRecord));
    } catch (error) {
      if (attempt === 1) {
        const code = error instanceof BuildingCatalogReadError ? error.code : "exception";
        console.error("[buildings] catalog read failed — empty catalog", { organizationId, code });
      }
    }
  }
  return EMPTY_BUILDING_CATALOG;
}

const loadBuildingCatalogCached = cache(loadBuildingCatalog);

/** 이 회사의 건물 카탈로그. 한 요청 안에서 몇 번을 불러도 한 번만 읽는다. */
export function getBuildingCatalog(organizationId: OrganizationId): Promise<BuildingCatalog> {
  return loadBuildingCatalogCached(organizationId);
}

/**
 * 글자 조직 id 판 — 세션 · 크론에서 **이미 확인한** id 만 들고 있는 서버 도우미용(② 이전 시그니처 유지).
 * 빈 id · uuid 가 아닌 id 는 DB 를 읽지 않고 빈 카탈로그(다른 회사 값으로 새지 않는다).
 */
export function getOrgBuildingCatalog(organizationId: string | null | undefined): Promise<BuildingCatalog> {
  const id = typeof organizationId === "string" ? organizationId.trim() : "";
  return id ? loadBuildingCatalogCached(id) : Promise.resolve(EMPTY_BUILDING_CATALOG);
}

/** 글자 조직 id 판 이름 표. */
export async function getOrgBuildingNames(organizationId: string | null | undefined, locale: Locale | string): Promise<BuildingNames> {
  const catalog = await getOrgBuildingCatalog(organizationId);
  return catalog.all.length === 0 ? EMPTY_BUILDING_NAMES : buildingNamesFor(catalog.all, resolveLocale(locale));
}

/** 세 언어 이름 표 한 번에(손님 메시지 · 자동 안내처럼 여러 언어로 그리는 곳). */
export async function getOrgBuildingNameSets(organizationId: string | null | undefined): Promise<Record<Locale, BuildingNames>> {
  const catalog = await getOrgBuildingCatalog(organizationId);
  return buildingNameSetsOf(catalog);
}

/** 화면(클라이언트)으로 넘길 모양 — 레이아웃에서 한 번(②). */
export async function getClientBuildingCatalog(organizationId: OrganizationId): Promise<ClientBuildingCatalog> {
  return toClientBuildingCatalog(await getBuildingCatalog(organizationId));
}

/**
 * 건물 · 숙소 연결을 바꾼 뒤 부른다(서버 액션 · 라우트 핸들러). 다음 요청이 바로 새로 읽는다(`expire: 0` — 묵은 값 안 보냄).
 */
export function revalidateBuildingCatalog(organizationId: OrganizationId): void {
  revalidateTag(buildingCatalogTag(organizationId), { expire: 0 });
}

/** 세션 회사의 카탈로그. 회사가 없는(플랫폼 전용) 세션 · 세션 없음은 빈 카탈로그. */
export async function getSessionBuildingCatalog(
  session: Pick<AppSession, "organization"> | null | undefined,
): Promise<BuildingCatalog> {
  const organizationId = session ? sessionOrganizationId(session) : null;
  return organizationId ? getBuildingCatalog(organizationId) : EMPTY_BUILDING_CATALOG;
}

/** 이 회사 건물 이름 표(보는 사람 언어) — 서버에서 `localizeBuildingName(raw, names)` 에 넘긴다. */
export async function getBuildingNames(organizationId: OrganizationId, locale: Locale): Promise<BuildingNames> {
  return buildingNamesFor((await getBuildingCatalog(organizationId)).all, locale);
}

/** 세션 회사의 건물 이름 표. 회사가 없으면 빈 표(이름을 그대로 그림). */
export async function getSessionBuildingNames(
  session: Pick<AppSession, "organization"> | null | undefined,
  locale: Locale,
): Promise<BuildingNames> {
  const catalog = await getSessionBuildingCatalog(session);
  return catalog.all.length === 0 ? EMPTY_BUILDING_NAMES : buildingNamesFor(catalog.all, locale);
}

/** 알림 글자용(키 → 이름 + 이름 표) — `buildNotificationViews({ buildings })`. */
export async function notificationBuildingsFor(
  organizationId: string | null | undefined,
  locale: Locale,
): Promise<{ catalog: BuildingCatalog; names: BuildingNames }> {
  const catalog = await getOrgBuildingCatalog(organizationId);
  return { catalog, names: catalog.all.length === 0 ? EMPTY_BUILDING_NAMES : buildingNamesFor(catalog.all, locale) };
}
