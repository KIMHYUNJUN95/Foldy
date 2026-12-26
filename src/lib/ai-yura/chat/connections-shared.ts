/**
 * 연결 · 자동화 · AI 설정 보기(Y5-9a)의 로더 두 파일이 같이 쓰는 것 — 권한 다시 보기, 건물 이름, 까닭 종류.
 * 문서 51c 「Y5-9a 에서 정한 세부」.
 */
import "server-only";

import { hasAdminWebAccess, type Capability } from "@/config/capabilities";
import { getOrgBuildingCatalog } from "@/lib/buildings/catalog";
import { memberCapabilities } from "@/lib/capabilities-server";
import type { AppSession } from "@/lib/session";
import { hasOrganizationContext } from "@/lib/session-context";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import type { YuraLinkProblem } from "../tools/connections-types";
import { maskConnectionText } from "./connection-names";
import { everyRow, labels } from "./people-admin-loaders";
import { zonedLocalTime } from "./screen-time";

export const NO_PERMISSION = { error: "no_permission", ok: false } as const;

/** 화면과 같은 문을 DB 의 지금 권한으로 — 통과하면 그 권한만 든 세션. */
export async function liveSession(session: AppSession, needed: Capability, adminWeb: boolean): Promise<AppSession | null> {
  if (session.supportMode || !hasOrganizationContext(session)) return null;
  const live = await memberCapabilities(session.organization.id, session.user.id);
  const fresh = { ...session, capabilities: session.capabilities.filter((key) => live.includes(key)) };
  if (adminWeb && !hasAdminWebAccess(fresh)) return null;
  return fresh.capabilities.includes(needed) ? fresh : null;
}

/** 연결 · 채널 · 웹훅 · 메신저 이름 — 붙여 넣은 주소 · 토큰을 먼저 가리고 회사 글 규칙(`labels`)을 지난다. */
export const connectionNames = (session: AppSession, texts: readonly (string | null | undefined)[]) => labels(session, texts.map((text) => (text ? maskConnectionText(text) : text)));

/** 건물 카탈로그 — 본체는 읽기 실패를 빈 목록으로 바꾼다. 건물 표를 따로 읽어 빠진 건물이 있으면 던진다. */
export async function checkedCatalog(organizationId: string) {
  const [rows, catalog] = await Promise.all([
    everyRow<{ id: string }>((from, to) => getSupabaseServiceClient().from("buildings").select("id", { count: "exact" }).eq("organization_id", organizationId).order("id").range(from, to), "connection_buildings"),
    getOrgBuildingCatalog(organizationId),
  ]);
  if (rows.some((row) => !catalog.byId.has(row.id))) throw new Error("yura_connection_catalog_swallowed");
  return catalog;
}

/** 답의 한 부분만 쓰는 읽기 — 실패하면 `unreadable`(그 칸만 「모름」). 「없음」 과 섞이지 않게 값이 따로다. */
export async function partOf<T>(what: string, read: () => Promise<T>): Promise<T | "unreadable"> {
  try {
    return await read();
  } catch {
    console.error(`[yura-chat] ${what} unreadable`);
    return "unreadable";
  }
}

/** 까닭으로 말해도 되는 코드 — 저장된 코드에는 바깥 서버의 글이 섞일 수 있어 여기 있는 것과 `http_숫자` 만 넘긴다. */
const KNOWN_REASONS: ReadonlySet<string> = new Set([
  // 예약 연결
  "account_blocked", "invalid_response", "missing_refresh_token", "network", "refresh_rejected_unknown", "refresh_token_invalid", "refresh_token_rotate_failed", "secret_write_failed", "timeout",
  // 메신저
  "account_inactive", "channel_not_found", "fetch_failed", "invalid_auth", "is_archived", "missing_scope", "not_in_channel", "ratelimited", "token_expired", "token_revoked",
  // 웹훅
  "address_not_allowed", "connect_failed", "invalid_url",
  // 자동화
  "bad_host", "channel_missing", "correction_pending", "gate_stale", "interrupted", "no_destination", "no_route",
]);
export const reasonKind = (code: string | null | undefined): string => (code && (KNOWN_REASONS.has(code) || /^http_\d{3}$/.test(code)) ? code : "other");

/** 마지막 문제 — 그 뒤에 정상이었으면 `solved`. 시각이 없으면 문제로 보지 않는다. */
export function problemOf(view: { lastErrorAt: string | null; lastErrorCode: string | null; lastSuccessAt: string | null }, timeZone: string): YuraLinkProblem | null {
  if (!view.lastErrorAt) return null;
  return {
    at: zonedLocalTime(view.lastErrorAt, timeZone),
    kind: reasonKind(view.lastErrorCode),
    solved: view.lastSuccessAt !== null && Date.parse(view.lastSuccessAt) > Date.parse(view.lastErrorAt),
  };
}
export const timeIn = (iso: string | null | undefined, timeZone: string): string | null => (iso ? zonedLocalTime(iso, timeZone) : null);
