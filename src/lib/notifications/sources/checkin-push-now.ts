import "server-only";

/**
 * 셀프 체크인 직원 호출 · 직원 확인 즉시 푸시(연결 묶음 2 E7, 24a §3-1 `checkin.staff_call` · `checkin.staff_check`).
 *
 * 길: 체크인 서버가 `checkin.notify_staff` 로 앱 안 줄을 넣으면, 그 함수 끝에서 DB 가 pg_net 으로 `/api/notifications/push-now` 를
 * 부른다(`public.notification_push_now`, Vault 크론 토큰 — 마이그레이션 202701030101). 라우트가 이 함수를 부른다.
 *
 * - 받는 사람 = `notify_staff` 가 실제로 앱 안 줄을 넣은 사람(그 줄들의 받는 사람). 카탈로그 권한을 다시 계산하지 않는다 —
 *   체크인 쪽 기준(`member_can_receive`, 운영자 빼기 · staff_check 는 checkin.view)과 어긋나지 않게. 엔진은 개인 설정 · 받는 때로 줄이기만.
 * - 앱 안 줄은 새로 만들지 않는다 — 그 줄을 입양해(`adoptDedupeKey`) 푸시만 붙인다. ★ 사건 키 = `<사건>:<원본 id>` 라 두 번 불려도
 *   같은 사건은 한 번(`duplicate_incident`), 1분 뒤 넘기기는 dispatch 가 한다.
 * - 닫기: 호출이 받음 · 끝남 · 놓침으로 바뀌면 DB 트리거가 닫는다. 넣기 전에 이미 끝난 호출이면 넣지 않고, 넣은 뒤 끝났으면 바로 닫는다.
 * - 손님 개인정보는 싣지 않는다 — 원래 줄의 payload(호출 id · 건물 키 등)를 그대로 쓴다.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { closeNotificationIncident, enqueueNotification, type EnqueueResult } from "@/lib/notifications/enqueue";
import type { Database, Json } from "@/types/database";

type Service = SupabaseClient<Database>;

export const PUSH_NOW_EVENTS = {
  "checkin.staff_call": { type: "checkin_staff_call", dedupePrefix: "checkin_staff_call", sourceType: "checkin_staff_call" },
  "checkin.staff_check": { type: "checkin_staff_check", dedupePrefix: "checkin_staff_check", sourceType: "checkin_stay" },
} as const;

export type PushNowEventKey = keyof typeof PUSH_NOW_EVENTS;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type PushNowRequest = { organizationId: string; eventKey: PushNowEventKey; sourceId: string };

/** 순수 — 라우트 본문 검사. 모르는 사건 · uuid 아님이면 null. */
export function parsePushNowRequest(body: unknown): PushNowRequest | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const { organizationId, eventKey, sourceId } = body as Record<string, unknown>;
  if (typeof organizationId !== "string" || !UUID.test(organizationId)) return null;
  if (typeof sourceId !== "string" || !UUID.test(sourceId)) return null;
  if (typeof eventKey !== "string" || !Object.hasOwn(PUSH_NOW_EVENTS, eventKey)) return null;
  return { organizationId, eventKey: eventKey as PushNowEventKey, sourceId };
}

export type PushNowOutcome =
  | { status: "no_rows" }
  | { status: "call_closed" }
  | { status: "enqueued"; result: EnqueueResult; closedAfter: boolean };

async function callStillRinging(service: Service, request: PushNowRequest): Promise<boolean> {
  if (request.eventKey !== "checkin.staff_call") return true;
  const call = await service
    .schema("checkin")
    .from("staff_calls")
    .select("status")
    .eq("organization_id", request.organizationId)
    .eq("id", request.sourceId)
    .maybeSingle();
  if (call.error) throw new Error(`staff_call_read_failed:${call.error.code ?? "unknown"}`);
  return call.data?.status === "ringing";
}

export async function runCheckinPushNow(service: Service, request: PushNowRequest): Promise<PushNowOutcome> {
  const spec = PUSH_NOW_EVENTS[request.eventKey];
  const dedupeKey = `${spec.dedupePrefix}:${request.sourceId}`;
  const rows = await service
    .from("notifications")
    .select("recipient_user_id, href, payload")
    .eq("organization_id", request.organizationId)
    .eq("type", spec.type)
    .eq("dedupe_key", dedupeKey);
  if (rows.error) throw new Error(`push_now_rows_read_failed:${rows.error.code ?? "unknown"}`);
  const found = rows.data ?? [];
  if (found.length === 0) return { status: "no_rows" };
  if (!(await callStillRinging(service, request))) return { status: "call_closed" };

  const first = found[0];
  const payload =
    first.payload && typeof first.payload === "object" && !Array.isArray(first.payload)
      ? (first.payload as { [key: string]: Json | undefined })
      : {};
  const result = await enqueueNotification(service, {
    organizationId: request.organizationId,
    eventKey: request.eventKey,
    recipientUserIds: found.map((row) => row.recipient_user_id),
    href: first.href ?? "/admin/checkin",
    sourceType: spec.sourceType,
    sourceId: request.sourceId,
    dedupeKey,
    adoptDedupeKey: dedupeKey,
    payload,
  });
  // 회사가 끔 등으로 넣을 게 없음 — 원래 줄에 표시를 남겨 매분 다시 집기(`notification_push_now_pending`)에서 뺀다.
  if (result.status === "skipped" && result.reason !== "duplicate_incident") {
    for (const row of found) {
      const marked = await service.rpc("notification_adopt_row", {
        p_organization_id: request.organizationId,
        p_recipient_user_id: row.recipient_user_id,
        p_dedupe_key: dedupeKey,
        p_patch: { pushNowSkipped: true },
      });
      if (marked.error) console.error("[notifications] push-now skip mark failed", marked.error.code ?? "unknown");
    }
  }
  // 읽은 뒤 · 사건을 열기 전에 호출이 끝났으면 트리거가 닫을 사건이 없었다 → 지금 닫는다.
  let closedAfter = false;
  if (result.status === "queued" && result.incidentId && !(await callStillRinging(service, request))) {
    await closeNotificationIncident(service, {
      organizationId: request.organizationId,
      incidentKey: `${request.eventKey}:${request.sourceId}`,
    });
    closedAfter = true;
  }
  return { status: "enqueued", result, closedAfter };
}

export type PushNowRetryResult = { pending: number; enqueued: number; failed: number };

/**
 * 즉시 푸시 다시 집기 — pg_net 호출 · 라우트가 실패해 입양 안 된 5분 안의 호출 · 확인 줄(DB `notification_push_now_pending`:
 * 사건 줄 없음 · 호출은 아직 울리는 중 · 넣을 게 없다는 표시 없음)을 매분 보내기 라우트가 같은 처리로 다시 넣는다. 함수가 없으면(마이그레이션 전) 건너뛴다.
 */
export async function runCheckinPushNowRetry(
  service: Service,
  options: { limit?: number; deadlineMs?: number } = {},
): Promise<PushNowRetryResult> {
  const result: PushNowRetryResult = { pending: 0, enqueued: 0, failed: 0 };
  const { data, error } = await service.rpc("notification_push_now_pending", { p_limit: options.limit ?? 20 });
  if (error) {
    console.error("[notifications] push-now pending read failed", error.code ?? "unknown");
    return result;
  }
  const pending = (data ?? []) as { organization_id: string; event_key: string; source_id: string }[];
  result.pending = pending.length;
  for (const row of pending) {
    if (options.deadlineMs !== undefined && Date.now() > options.deadlineMs) break;
    const request = parsePushNowRequest({ organizationId: row.organization_id, eventKey: row.event_key, sourceId: row.source_id });
    if (!request) continue;
    try {
      const outcome = await runCheckinPushNow(service, request);
      if (outcome.status === "enqueued") result.enqueued += 1;
    } catch (caught) {
      result.failed += 1;
      console.error("[notifications] push-now retry failed", caught instanceof Error ? caught.message : "unknown");
    }
  }
  return result;
}
