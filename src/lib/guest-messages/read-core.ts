import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import {
  INBOX_STATUS_FILTERS,
  UUID_RE,
  parseChannelFilter,
  type InboxListData,
  type InboxStatusFilter,
  type InboxThread,
} from "@/lib/guest-messages/inbox-model";
import { parseDoneCursor, type DoneCursor } from "@/lib/guest-messages/inbox-paging";
import { normalizeSearchQuery } from "@/lib/guest-messages/inbox-search";
import {
  countAwaitingOrNull,
  loadDonePage,
  loadInboxList,
  loadInboxRowsByIds,
  loadInboxThread,
  searchInbox,
  type InboxDonePage,
  type InboxRowsResult,
  type InboxSearchResult,
} from "@/lib/guest-messages/inbox-server";
import { isGuestMessageSendEnabledForOrg } from "@/lib/org-settings";
import { hasOrganizationContext } from "@/lib/session-context";
import type { AppSession } from "@/lib/session";
import type { getSupabaseServiceClient } from "@/lib/supabase/service";
import type { Database } from "@/types/database";

/**
 * 손님 메시지 **읽기 본체** — 세션과 DB 클라이언트를 **받아서** 읽는다(R2-3, planning/23a §5 · §7-1).
 *
 * 부르는 곳은 둘: 웹 서버 액션(`src/actions/guest-messages.ts`, 쿠키 세션)과 앱 API(`src/lib/app-api/guest-messages.ts`, Bearer 세션).
 * 여기서는 쿠키 · 요청 머리말을 읽지 않는다 — 누가 불렀는지는 받은 `auth` 가 전부다.
 * **권한 판정은 `guestReadGate` 한 곳.** 앱 API 에 권한 규칙을 따로 쓰지 않는다.
 * 읽기는 service_role 클라이언트에 **조직 필터를 항상 명시**해서 한다(웹 액션이 하던 그대로). 조직 id 는 언제나 세션에서 온다.
 */

type ServiceClient = ReturnType<typeof getSupabaseServiceClient>;

export type GuestReadErrorKey = "forbidden" | "invalid" | "not_found" | "failed";
type ReadFailure<K extends GuestReadErrorKey = GuestReadErrorKey> = { ok: false; errorKey: K };

/** 읽기를 통과한 사람 — 전부 세션에서 온 값. */
export type GuestReadAuth = {
  organizationId: string;
  userId: string;
  userName: string;
  locale: "ko" | "ja" | "en";
  capabilities: readonly string[];
};

export type GuestReadGate = ({ ok: true } & GuestReadAuth) | ReadFailure<"forbidden">;

/** 읽기 권한: 회사 맥락이 있는 세션 + `guest_messages.view`. 웹 · 앱 공용(거부는 redirect 없이 `forbidden`). */
export function guestReadGate(session: AppSession | null): GuestReadGate {
  if (!session || !hasOrganizationContext(session)) return { ok: false, errorKey: "forbidden" };
  if (!session.capabilities.includes("guest_messages.view")) return { ok: false, errorKey: "forbidden" };
  return {
    ok: true,
    organizationId: session.organization.id,
    userId: session.user.id,
    userName: session.user.name,
    locale: session.user.preferredLanguage,
    capabilities: session.capabilities,
  };
}

/**
 * 자동 안내의 출입 코드 보기 · 자동 안내 큐 줄 고치기 — 임시 결정(47 §5-6 · Q). 코드는 `guest_messages.manage` 또는 `property_info.edit`
 * (답장 칸 넣기 목록과 같은 기준), 자동 안내 줄 고치기 · 취소 · 다시 보내기는 `guest_messages.manage` 만.
 */
export function guestVisibilityOf(capabilities: readonly string[]) {
  return {
    canSeeCodes: capabilities.includes("guest_messages.manage") || capabilities.includes("property_info.edit"),
    canManageAuto: capabilities.includes("guest_messages.manage"),
  };
}

export type OpenHandoff = { id: string; status: "open" | "claimed" };

export type GuestReadDeps = {
  /** service_role 클라이언트 — 본체가 조직 필터를 명시한다. */
  db: ServiceClient;
  /** 대화 머리 「넘긴 일」 — 부르는 쪽이 **그 사람의 RLS 클라이언트**로 읽어 준다(웹: 쿠키 세션, 앱: Bearer 토큰). */
  readOpenHandoff: (organizationId: string, conversationId: string) => Promise<OpenHandoff | null>;
};

/** 「넘긴 일」 읽기 질의 — RLS 클라이언트를 받아 `guest_messages.view` 규칙이 다시 걸리게 한다. */
export async function readOpenHandoffWith(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  conversationId: string,
): Promise<OpenHandoff | null> {
  const { data, error } = await supabase
    .from("ai_handoffs")
    .select("id, status")
    .eq("organization_id", organizationId)
    .eq("source_product", "guest_message")
    .eq("conversation_id", conversationId)
    .in("status", ["open", "claimed"])
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data ? { id: data.id, status: data.status as "open" | "claimed" } : null;
}

/** 메뉴 숫자 — 레이아웃과 같은 세기(`countAwaitingOrNull`). 못 세면 싣지 않는다(화면이 메뉴 숫자를 덮지 않게). */
export type NavAwaitingCount = { navAwaitingCount?: number };

async function withNavCount<T extends object>(db: ServiceClient, organizationId: string, work: Promise<T>): Promise<T & NavAwaitingCount> {
  const [result, navAwaitingCount] = await Promise.all([work, countAwaitingOrNull(db, organizationId)]);
  return navAwaitingCount === null ? result : { ...result, navAwaitingCount };
}

/** 기록에는 자리 이름과 오류 문장만 — 메시지 본문 · 고객 정보를 남기지 않는다. */
function logFailure(where: string, error: unknown) {
  console.error(`[guest-messages] ${where}`, error instanceof Error ? error.message : "unknown");
}

/**
 * 검색 갈래의 기록 — 오류 **이름 · 코드만**. DB · 연결 오류 문장에는 검색어(손님 이름 · 전화번호)가 섞여 올 수 있다.
 * 코드는 오류의 `code` 또는 우리 쪽이 붙인 「… failed: <코드>」 꼬리에서만 읽고, 짧은 영숫자가 아니면 버린다.
 */
const SAFE_CODE = /^[A-Za-z0-9_]{1,32}$/;
function logSearchFailure(error: unknown) {
  const name = error instanceof Error && SAFE_CODE.test(error.name) ? error.name : "unknown";
  const raw = (error as { code?: unknown } | null)?.code;
  const tail = error instanceof Error ? /failed: ([A-Za-z0-9_]{1,32})$/.exec(error.message)?.[1] : undefined;
  const code = typeof raw === "string" && SAFE_CODE.test(raw) ? raw : (tail ?? "unknown");
  console.error("[guest-messages] search", name, code);
}

function parseStatusFilter(raw: unknown): InboxStatusFilter {
  return typeof raw === "string" && (INBOX_STATUS_FILTERS as readonly string[]).includes(raw) ? (raw as InboxStatusFilter) : "all";
}

function parseBuilding(raw: unknown): string | null {
  return typeof raw === "string" && raw.trim() ? raw.trim().slice(0, 120) : null;
}

/** 화면이 보낸 처리 끝 커서 — 없으면(undefined · null) null, 모양이 틀리면 `false`(그때 `invalid`). */
function optionalCursor(raw: unknown): DoneCursor | null | false {
  if (raw === undefined || raw === null) return null;
  return parseDoneCursor(raw) ?? false;
}

export type ListGuestConversationsInput = {
  status?: string | null;
  building?: string | null;
  channel?: string | null;
  /** 따라잡기 — 이미 펼친 처리 끝의 끝(커서). 그 범위까지 다시 채운다(2026-11-26). */
  doneUntil?: string | null;
};
export type ListGuestConversationsCoreResult = ({ ok: true } & InboxListData & NavAwaitingCount) | ReadFailure<"invalid" | "failed">;

export async function listGuestConversationsCore(
  auth: GuestReadAuth,
  deps: GuestReadDeps,
  input: ListGuestConversationsInput = {},
): Promise<ListGuestConversationsCoreResult> {
  const doneUntil = optionalCursor(input.doneUntil);
  if (doneUntil === false) return { ok: false, errorKey: "invalid" };
  try {
    const data = await withNavCount(
      deps.db,
      auth.organizationId,
      loadInboxList(
        deps.db,
        auth.organizationId,
        { status: parseStatusFilter(input.status), building: parseBuilding(input.building), channel: parseChannelFilter(input.channel) },
        new Date(),
        guestVisibilityOf(auth.capabilities),
        { doneUntil },
      ),
    );
    // 읽기에는 부작용이 없다 — 밀린 줄(429 뒤 등)은 다음 보내기 · 발송 작업 경로(/api/guest-messages/outbox)가 보낸다.
    return { ok: true, ...data };
  } catch (error) {
    logFailure("list", error);
    return { ok: false, errorKey: "failed" };
  }
}

export type ListMoreGuestConversationsInput = {
  status?: string | null;
  building?: string | null;
  channel?: string | null;
  cursor: string;
};
export type ListMoreGuestConversationsCoreResult = ({ ok: true } & InboxDonePage) | ReadFailure<"invalid" | "failed">;

/**
 * 처리 끝 다음 묶음(무한 스크롤, 47 §5 · §6-1, 2026-11-26) — 권한 · 조직 · 코드 가리기는 목록 읽기와 같다.
 * 커서는 화면이 받은 마지막 처리 끝 줄의 열쇠 — 모양(시각 · uuid)을 확인하고, 읽기는 언제나 세션 조직 안에서만.
 */
export async function listMoreGuestConversationsCore(
  auth: GuestReadAuth,
  deps: GuestReadDeps,
  input: ListMoreGuestConversationsInput,
): Promise<ListMoreGuestConversationsCoreResult> {
  const cursor = parseDoneCursor(input?.cursor);
  if (!cursor) return { ok: false, errorKey: "invalid" };
  try {
    const page = await loadDonePage(
      deps.db,
      auth.organizationId,
      { status: parseStatusFilter(input.status), building: parseBuilding(input.building), channel: parseChannelFilter(input.channel) },
      cursor,
      new Date(),
      guestVisibilityOf(auth.capabilities),
    );
    return { ok: true, ...page };
  } catch (error) {
    logFailure("list more", error);
    return { ok: false, errorKey: "failed" };
  }
}

/** 실시간 줄 다시 읽기 한 번에 받는 대화 수 상한 — 넘는 신호는 화면이 목록 전체 다시 읽기로 바꾼다(`LIVE_CHANGE_MAX_KEYS`). */
export const LIVE_ROWS_LIMIT = 50;

export type GetGuestConversationRowsInput = {
  ids: readonly string[];
  status?: string | null;
  building?: string | null;
  channel?: string | null;
  doneCursor?: string | null;
  doneHasMore?: boolean;
};
export type GetGuestConversationRowsCoreResult = ({ ok: true } & InboxRowsResult & NavAwaitingCount) | ReadFailure<"invalid" | "failed">;

/**
 * 실시간 — 신호가 온 대화 몇 개만 목록 줄로 다시 읽는다(47 §5-9). 권한 · 조직은 목록 읽기와 같다.
 * id 는 신호에서 온 힌트일 뿐이라 조직 밖 id 는 `missing` 으로만 돌아온다.
 * `doneHasMore`(+ `doneCursor`)가 오면 화면이 받은 처리 끝 범위로 창을 판정한다(더 불러온 줄도 실시간으로 고쳐지게).
 */
export async function getGuestConversationRowsCore(
  auth: GuestReadAuth,
  deps: GuestReadDeps,
  input: GetGuestConversationRowsInput,
): Promise<GetGuestConversationRowsCoreResult> {
  const ids = Array.isArray(input?.ids) ? [...new Set(input.ids)] : [];
  if (ids.length === 0 || ids.length > LIVE_ROWS_LIMIT || !ids.every((id) => typeof id === "string" && UUID_RE.test(id))) {
    return { ok: false, errorKey: "invalid" };
  }
  const doneCursor = optionalCursor(input.doneCursor);
  if (doneCursor === false) return { ok: false, errorKey: "invalid" };
  const doneWindow = typeof input.doneHasMore === "boolean" ? { cursor: doneCursor, hasMore: input.doneHasMore } : null;
  try {
    const result = await withNavCount(
      deps.db,
      auth.organizationId,
      loadInboxRowsByIds(
        deps.db,
        auth.organizationId,
        ids.map((id) => id.toLowerCase()),
        { status: parseStatusFilter(input.status), building: parseBuilding(input.building), channel: parseChannelFilter(input.channel) },
        new Date(),
        guestVisibilityOf(auth.capabilities),
        doneWindow,
      ),
    );
    return { ok: true, ...result };
  } catch (error) {
    logFailure("live rows", error);
    return { ok: false, errorKey: "failed" };
  }
}

export type SearchGuestConversationsInput = { query: string; building?: string | null; channel?: string | null };
export type SearchGuestConversationsCoreResult = ({ ok: true; query: string } & InboxSearchResult) | ReadFailure<"invalid" | "failed">;

/** 검색 — 그 조직의 대화 전체(목록 창 밖 포함). 상태 탭은 보지 않고(전체 상태) 건물 · 채널 필터는 그대로 건다. 47 §5-10. */
export async function searchGuestConversationsCore(
  auth: GuestReadAuth,
  deps: GuestReadDeps,
  input: SearchGuestConversationsInput,
): Promise<SearchGuestConversationsCoreResult> {
  const query = normalizeSearchQuery(input?.query);
  if (!query) return { ok: false, errorKey: "invalid" };
  const building = typeof input?.building === "string" && input.building.trim() ? input.building.trim().slice(0, 120) : null;
  try {
    const result = await searchInbox(
      deps.db,
      auth.organizationId,
      query,
      { building, channel: parseChannelFilter(input?.channel) },
      new Date(),
      guestVisibilityOf(auth.capabilities),
    );
    return { ok: true, query, ...result };
  } catch (error) {
    logSearchFailure(error);
    return { ok: false, errorKey: "failed" };
  }
}

export type GetGuestConversationCoreResult = ({ ok: true; thread: InboxThread } & NavAwaitingCount) | ReadFailure<"invalid" | "not_found" | "failed">;

export async function getGuestConversationCore(
  auth: GuestReadAuth,
  deps: GuestReadDeps,
  conversationId: string,
): Promise<GetGuestConversationCoreResult> {
  if (typeof conversationId !== "string" || !UUID_RE.test(conversationId)) return { ok: false, errorKey: "invalid" };
  try {
    // 메뉴 숫자도 같이 — 대화 화면에서 처리 끝 · 나중에 · 답장 뒤 다시 읽을 때 탭바 · 서랍 · 레일 숫자를 고친다(47 §5-9).
    const sendEnabled = await isGuestMessageSendEnabledForOrg(deps.db, auth.organizationId);
    const { thread, navAwaitingCount } = await withNavCount(
      deps.db,
      auth.organizationId,
      loadInboxThread(deps.db, auth.organizationId, conversationId, {
        sendEnabled,
        locale: auth.locale,
        visibility: guestVisibilityOf(auth.capabilities),
        viewerUserId: auth.userId,
      }).then((thread) => ({ thread })),
    );
    if (!thread) return { ok: false, errorKey: "not_found" };
    if (auth.capabilities.includes("guest_messages.reply")) {
      thread.openHandoff = await deps.readOpenHandoff(auth.organizationId, conversationId).catch((error) => {
        logFailure("thread handoff", error);
        return null;
      });
    }
    return navAwaitingCount === undefined ? { ok: true, thread } : { ok: true, thread, navAwaitingCount };
  } catch (error) {
    logFailure("thread", error);
    return { ok: false, errorKey: "failed" };
  }
}
