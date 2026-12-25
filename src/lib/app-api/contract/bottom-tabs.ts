// 하단 탭 저장 — `PUT /api/app/v1/bottom-tabs`. 서버 모듈 없음(이 폴더의 규칙은 `errors.ts` 머리).
import type { AppApiError } from "./errors";
import type { AppMenuItem } from "./me";

export const APP_BOTTOM_TABS_PATH = "/api/app/v1/bottom-tabs";

/** 하단 탭 최대 개수(가운데 단추 제외) — 웹 `MAX_BOTTOM_NAV_TABS` 와 같다(시험이 비교한다). */
export const APP_BOTTOM_TABS_MAX = 4;

/** 순서대로. id 는 `/me` 의 `menu.tabCandidates` 에서 고른다. */
export type AppSaveBottomTabsRequest = { tabIds: string[] };

/**
 * `bottomTabs` 는 저장된 결과로 `/me` 와 같은 모양 — 앱은 보낸 값이 아니라 이 값을 그린다.
 * 서버가 모르는 id · 중복은 빼고 저장하며, 남는 것이 없으면 기본 탭으로 저장한다(웹 편집과 같은 정리).
 */
export type AppSaveBottomTabsSuccess = { ok: true; bottomTabs: AppMenuItem[] };
export type AppSaveBottomTabsResponse = AppSaveBottomTabsSuccess | AppApiError;

const TAB_ID_RE = /^[A-Za-z0-9_-]{1,60}$/;

/** 배열이 아니거나, 최대 개수를 넘거나, id 모양이 아닌 것이 하나라도 있으면 거절한다. */
export function parseSaveBottomTabsRequest(body: unknown): { ok: true; value: AppSaveBottomTabsRequest } | { ok: false } {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return { ok: false };
  const { tabIds } = body as Record<string, unknown>;
  if (!Array.isArray(tabIds) || tabIds.length > APP_BOTTOM_TABS_MAX) return { ok: false };
  if (!tabIds.every((id): id is string => typeof id === "string" && TAB_ID_RE.test(id))) return { ok: false };
  return { ok: true, value: { tabIds: [...tabIds] } };
}
