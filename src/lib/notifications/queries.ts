import type { SupabaseClient } from "@supabase/supabase-js";
import { isNotificationsTableUnavailable } from "@/lib/notifications/schema";
import type { NotificationRow } from "@/lib/notifications/types";
import type { Database } from "@/types/database";

export type NotificationScope = {
  userId: string;
  organizationId: string;
  /**
   * 목록 · 안 읽은 수에서 뺄 출처(`source_type`) — 이 회사에서 꺼진 기능의 옛 알림(D11, `hiddenNotificationSourceTypes`).
   * 없거나 비면 거르지 않는다. 출처가 비어 있는(null) 알림은 남긴다.
   */
  excludeSourceTypes?: readonly string[];
};

/** `source_type` 이 목록에 없는(또는 null) 행만 — `not in` 만 쓰면 null 행까지 빠진다. 값은 코드의 고정 키뿐. */
export function excludeSourceTypesFilter(types: readonly string[] | undefined): string | null {
  const safe = (types ?? []).filter((t) => /^[a-z_]+$/.test(t));
  if (safe.length === 0) return null;
  return `source_type.is.null,source_type.not.in.(${safe.join(",")})`;
}

export type NotificationsListResult = {
  items: NotificationRow[];
  schemaUnavailable: boolean;
};

function logNotificationsSchemaUnavailable(context: string, message: string) {
  console.warn(
    `[notifications] ${context}: table or enum not available (apply supabase/migrations/202606030001_notifications.sql):`,
    message,
  );
}

/** 「더 보기」 커서 — 마지막으로 보여 준 줄의 (created_at, id). 시각은 DB 가 준 글자 그대로(마이크로초) — `Date` 로 바꾸면 줄을 잃는다. */
export type NotificationCursor = { createdAt: string; id: string };

const CURSOR_TIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}(:\d{2})?)$/;
const CURSOR_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 클라이언트가 돌려준 커서 검사 — 필터 글자에 그대로 들어가므로 모양이 정확히 맞을 때만. */
export function parseNotificationCursor(value: unknown): NotificationCursor | null {
  const { createdAt, id } = (value ?? {}) as { createdAt?: unknown; id?: unknown };
  if (typeof createdAt !== "string" || !CURSOR_TIME_RE.test(createdAt)) return null;
  if (typeof id !== "string" || !CURSOR_ID_RE.test(id)) return null;
  return { createdAt, id };
}

/** 모바일 알림함 한 쪽에 보이는 줄 수. */
export const INBOX_PAGE_SIZE = 50;

/** 알림함 한 쪽(최근 순) — 한 줄 더 읽어 남은 줄이 있을 때만 `nextCursor` 를 준다. `before` = 이 줄보다 오래된 것. */
export async function listNotificationsPage(
  supabase: SupabaseClient<Database>,
  scope: NotificationScope,
  options: { limit?: number; before?: NotificationCursor | null } = {},
): Promise<NotificationsListResult & { nextCursor: NotificationCursor | null }> {
  const limit = options.limit ?? INBOX_PAGE_SIZE;
  const { items: rows, schemaUnavailable } = await listNotificationsForUser(supabase, scope, {
    limit: limit + 1,
    before: options.before,
  });
  const items = rows.slice(0, limit);
  const last = items[items.length - 1];
  return {
    items,
    schemaUnavailable,
    nextCursor: rows.length > limit && last ? { createdAt: last.created_at, id: last.id } : null,
  };
}

export async function listNotificationsForUser(
  supabase: SupabaseClient<Database>,
  scope: NotificationScope,
  options?: { limit?: number; unreadOnly?: boolean; before?: NotificationCursor | null },
): Promise<NotificationsListResult> {
  const limit = options?.limit ?? 50;
  let query = supabase
    .from("notifications")
    .select("*")
    .eq("recipient_user_id", scope.userId)
    .eq("organization_id", scope.organizationId);
  // 대시보드 알림 화면 「안 읽음」 거르기(N2.5) — 안 읽은 것만 먼저 가져와야 오래된 안 읽음이 한도에 밀리지 않는다.
  if (options?.unreadOnly) query = query.is("read_at", null);
  const exclude = excludeSourceTypesFilter(scope.excludeSourceTypes);
  if (exclude) query = query.or(exclude);
  const before = options?.before;
  // 두 번째 `.or()` 는 앞의 것과 AND 로 걸린다. 같은 시각이면 id 로 이어 빠지거나 겹치지 않는다.
  if (before) {
    query = query.or(`created_at.lt."${before.createdAt}",and(created_at.eq."${before.createdAt}",id.lt.${before.id})`);
  }
  const { data, error } = await query
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(limit);

  if (error) {
    if (isNotificationsTableUnavailable(error.message)) {
      logNotificationsSchemaUnavailable("list", error.message);
      return { items: [], schemaUnavailable: true };
    }
    throw new Error(`notifications list failed: ${error.message}`);
  }

  return { items: (data ?? []) as NotificationRow[], schemaUnavailable: false };
}

export async function countUnreadNotifications(
  supabase: SupabaseClient<Database>,
  scope: NotificationScope,
): Promise<number> {
  let query = supabase
    .from("notifications")
    .select("id", { count: "exact", head: true })
    .eq("recipient_user_id", scope.userId)
    .eq("organization_id", scope.organizationId)
    .is("read_at", null);
  const exclude = excludeSourceTypesFilter(scope.excludeSourceTypes);
  if (exclude) query = query.or(exclude);
  const { count, error } = await query;

  if (error) {
    if (isNotificationsTableUnavailable(error.message)) {
      logNotificationsSchemaUnavailable("unread count", error.message);
      return 0;
    }
    throw new Error(`notifications unread count failed: ${error.message}`);
  }

  return count ?? 0;
}

export async function markNotificationRead(
  supabase: SupabaseClient<Database>,
  notificationId: string,
  scope: NotificationScope,
): Promise<boolean> {
  const { data, error } = await supabase
    .from("notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("id", notificationId)
    .eq("recipient_user_id", scope.userId)
    .eq("organization_id", scope.organizationId)
    .is("read_at", null)
    .select("id")
    .maybeSingle();

  if (error) {
    if (isNotificationsTableUnavailable(error.message)) {
      logNotificationsSchemaUnavailable("mark read", error.message);
      return false;
    }
    console.error("[notifications] mark read failed", error.message);
    return false;
  }

  return Boolean(data);
}

export async function deleteNotifications(
  supabase: SupabaseClient<Database>,
  notificationIds: string[],
  scope: NotificationScope,
): Promise<boolean> {
  if (notificationIds.length === 0) return true;
  const { error } = await supabase
    .from("notifications")
    .delete()
    .in("id", notificationIds)
    .eq("recipient_user_id", scope.userId)
    .eq("organization_id", scope.organizationId);

  if (error) {
    if (isNotificationsTableUnavailable(error.message)) {
      logNotificationsSchemaUnavailable("delete", error.message);
      return false;
    }
    console.error("[notifications] delete failed", error.message);
    return false;
  }

  return true;
}

export async function markAllNotificationsRead(
  supabase: SupabaseClient<Database>,
  scope: NotificationScope,
) {
  const { error } = await supabase
    .from("notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("recipient_user_id", scope.userId)
    .eq("organization_id", scope.organizationId)
    .is("read_at", null);

  if (error) {
    if (isNotificationsTableUnavailable(error.message)) {
      logNotificationsSchemaUnavailable("mark all read", error.message);
      return false;
    }
    console.error("[notifications] mark all read failed", error.message);
    return false;
  }

  return true;
}

/** 여러 알림을 읽음으로(밀어서 「읽음」 · 묶음 줄) — 내 알림 · 이 조직 · 아직 안 읽은 것만. */
export async function markNotificationsReadByIds(
  supabase: SupabaseClient<Database>,
  notificationIds: string[],
  scope: NotificationScope,
): Promise<boolean> {
  if (notificationIds.length === 0) return true;
  const { error } = await supabase
    .from("notifications")
    .update({ read_at: new Date().toISOString() })
    .in("id", notificationIds)
    .eq("recipient_user_id", scope.userId)
    .eq("organization_id", scope.organizationId)
    .is("read_at", null);

  if (error) {
    if (isNotificationsTableUnavailable(error.message)) {
      logNotificationsSchemaUnavailable("mark read (ids)", error.message);
      return false;
    }
    console.error("[notifications] mark read (ids) failed", error.message);
    return false;
  }

  return true;
}

/** 알림 한 건 — 받는 사람 · 회사로 다시 건다(대시보드 알림 화면 `?id=` 가 목록 밖 알림을 펼칠 때, N2.5). */
export async function getNotificationForUser(
  supabase: SupabaseClient<Database>,
  notificationId: string,
  scope: NotificationScope,
): Promise<NotificationRow | null> {
  let query = supabase
    .from("notifications")
    .select("*")
    .eq("id", notificationId)
    .eq("recipient_user_id", scope.userId)
    .eq("organization_id", scope.organizationId);
  const exclude = excludeSourceTypesFilter(scope.excludeSourceTypes);
  if (exclude) query = query.or(exclude);
  const { data, error } = await query.maybeSingle();
  if (error) {
    if (isNotificationsTableUnavailable(error.message)) {
      logNotificationsSchemaUnavailable("get one", error.message);
      return null;
    }
    throw new Error(`notifications get failed: ${error.message}`);
  }
  return (data as NotificationRow | null) ?? null;
}

/** 「모두 읽음 + 실행 취소」 한 번에 다루는 최대 건수 — 되돌릴 수 있는 수와 읽음이 된 수를 같게 맞춘다. */
export const MARK_ALL_UNDO_LIMIT = 1000;
const ID_CHUNK = 200;

/**
 * 대시보드 「모두 읽음」 — 안 읽은 내 알림 id 를 먼저 고르고(최대 `MARK_ALL_UNDO_LIMIT`건) 그 id 만 200건씩 읽음으로 바꾼다.
 * 돌려준 id = 실제로 읽음이 된 id = 「실행 취소」가 되돌리는 id(N2.5 고치기 1회차, 2026-12-11).
 * 한도를 넘는 나머지는 안 읽음으로 남고 개수에 그대로 보인다(한 번 더 누르면 된다).
 */
export async function markAllNotificationsReadReturningIds(
  supabase: SupabaseClient<Database>,
  scope: NotificationScope,
): Promise<string[] | null> {
  let query = supabase
    .from("notifications")
    .select("id")
    .eq("recipient_user_id", scope.userId)
    .eq("organization_id", scope.organizationId)
    .is("read_at", null)
    .order("created_at", { ascending: false })
    .limit(MARK_ALL_UNDO_LIMIT);
  const exclude = excludeSourceTypesFilter(scope.excludeSourceTypes);
  if (exclude) query = query.or(exclude);
  const { data, error } = await query;
  if (error) {
    if (isNotificationsTableUnavailable(error.message)) {
      logNotificationsSchemaUnavailable("mark all read (ids)", error.message);
      return null;
    }
    console.error("[notifications] mark all read (ids) failed", error.message);
    return null;
  }
  const ids = (data ?? []).map((row) => row.id);
  const done: string[] = [];
  for (let i = 0; i < ids.length; i += ID_CHUNK) {
    const chunk = ids.slice(i, i + ID_CHUNK);
    const ok = await markNotificationsReadByIds(supabase, chunk, scope);
    if (!ok) return done.length ? done : null;
    done.push(...chunk);
  }
  return done;
}

/** 여러 건 읽음 · 지우기 — 200건씩 나눈다(알림함 「더 보기」로 한 번에 200건이 넘을 수 있다). 하나라도 실패하면 false. */
export async function markNotificationsReadInChunks(
  supabase: SupabaseClient<Database>,
  notificationIds: string[],
  scope: NotificationScope,
): Promise<boolean> {
  for (let i = 0; i < notificationIds.length; i += ID_CHUNK) {
    if (!(await markNotificationsReadByIds(supabase, notificationIds.slice(i, i + ID_CHUNK), scope))) return false;
  }
  return true;
}

export async function deleteNotificationsInChunks(
  supabase: SupabaseClient<Database>,
  notificationIds: string[],
  scope: NotificationScope,
): Promise<boolean> {
  for (let i = 0; i < notificationIds.length; i += ID_CHUNK) {
    if (!(await deleteNotifications(supabase, notificationIds.slice(i, i + ID_CHUNK), scope))) return false;
  }
  return true;
}

/** 여러 건 되돌리기 — 200건씩 나눠 `markNotificationsUnreadByIds` 를 부른다. 하나라도 실패하면 false. */
export async function markNotificationsUnreadInChunks(
  supabase: SupabaseClient<Database>,
  notificationIds: string[],
  scope: NotificationScope,
): Promise<boolean> {
  for (let i = 0; i < notificationIds.length; i += ID_CHUNK) {
    const ok = await markNotificationsUnreadByIds(supabase, notificationIds.slice(i, i + ID_CHUNK), scope);
    if (!ok) return false;
  }
  return true;
}

/** 읽음 되돌리기(「실행 취소」) — 내 알림만, read_at 칸만 비운다(authenticated 는 read_at 칸만 고칠 수 있다). */
export async function markNotificationsUnreadByIds(
  supabase: SupabaseClient<Database>,
  notificationIds: string[],
  scope: NotificationScope,
): Promise<boolean> {
  if (notificationIds.length === 0) return true;
  const { error } = await supabase
    .from("notifications")
    .update({ read_at: null })
    .in("id", notificationIds)
    .eq("recipient_user_id", scope.userId)
    .eq("organization_id", scope.organizationId);
  if (error) {
    if (isNotificationsTableUnavailable(error.message)) {
      logNotificationsSchemaUnavailable("mark unread (ids)", error.message);
      return false;
    }
    console.error("[notifications] mark unread (ids) failed", error.message);
    return false;
  }
  return true;
}
