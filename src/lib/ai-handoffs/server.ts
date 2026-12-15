import "server-only";

/**
 * 「넘긴 일」 대기함 — 서버 읽기 · 쓰기(서비스 클라이언트, 조직 조건 항상 명시). docs/product/51a §3-2 · §4-3 · §9.
 *
 * - 세션에 묶지 않는다: 부르는 쪽(서버 액션 · 웹훅 저장)이 서버가 정한 회사 id 를 넘긴다.
 * - 알림 잇기(§4-3): 열림 → `enqueueNotification("guest_message.ai_handoff")`, 묶임 → 새 사건 없음, 맡기 → 사건 확인(넘김 멈춤),
 *   닫기 → 사건 닫기. 알림이 실패해도 대기함 줄은 남긴다(로그만 — 오류 코드만, 내용 · 사람 id 없음).
 * - 새로 열리면 앱 안 알림 결과와 상관없이 회사 Slack 「운영 알림」 대기열에도 한 줄(`queueSlackNotification` — 연결 안 한 회사는 건너뜀,
 *   쓰기 실패는 dispatch 크론이 다시 채운다).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { closeNotificationIncident, enqueueNotification } from "@/lib/notifications/enqueue";
import { handoffSlackQueueInput, queueSlackNotification } from "@/lib/notifications/slack-sender";
import {
  canUndoClose,
  handoffDueAt,
  handoffGroupOf,
  isHandoffOverdue,
  isOpenStatus,
  nextEscalationAt,
  reopenStatusFor,
  sortHandoffs,
  suggestSaveAsKb,
  type IncidentTiming,
} from "@/lib/ai-handoffs/model";
import {
  HANDOFF_DONE_DAYS,
  type HandoffCloseReason,
  type HandoffItem,
  type HandoffQueue,
  type HandoffSeverity,
  type HandoffStatus,
} from "@/lib/ai-handoffs/types";

type Service = SupabaseClient<Database>;
type HandoffRow = Database["public"]["Tables"]["ai_handoffs"]["Row"];

export { markHandoffGuestMessage } from "@/lib/ai-handoffs/store";

export const HANDOFF_EVENT_KEY = "guest_message.ai_handoff";
const SOURCE_PRODUCT = "guest_message" as const;
const IN_CHUNK = 100;
const LIST_LIMIT = 500;

export const HANDOFF_COLUMNS =
  "id, organization_id, source_product, source_type, source_id, reason_code, severity, building_id, conversation_id, due_at, count, status, assigned_to, claimed_at, note, close_reason, has_new_guest_message, last_guest_message_at, linked_task, notification_incident_key, resolved_by, resolved_at, created_at, updated_at";

function logFailure(where: string, error: unknown) {
  const code =
    error && typeof error === "object" && "code" in error ? String((error as { code?: unknown }).code ?? "unknown") : null;
  console.error(`[ai-handoffs] ${where}`, code ?? (error instanceof Error ? error.message : "unknown"));
}

function chunks<T>(values: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < values.length; i += size) out.push(values.slice(i, i + size));
  return out;
}

type ConversationFacts = {
  id: string;
  guest_name: string | null;
  channel: string | null;
  guest_language: string | null;
  check_in_date: string | null;
  check_out_date: string | null;
  room_label: string | null;
  reservation_id: string | null;
};
type BuildingFacts = { id: string; building_key: string; canonical_name: string };

async function readIn<T>(
  load: (part: string[]) => PromiseLike<{ data: unknown; error: unknown }>,
  ids: readonly string[],
): Promise<T[]> {
  if (ids.length === 0) return [];
  const parts = await Promise.all(chunks([...new Set(ids)], IN_CHUNK).map((part) => load(part)));
  const out: T[] = [];
  for (const part of parts) {
    if (part.error) throw new Error(`ai_handoffs_read_failed:${(part.error as { code?: string }).code ?? "unknown"}`);
    out.push(...((part.data ?? []) as T[]));
  }
  return out;
}

/** 이름은 이 회사 구성원만(다른 회사 사람 이름이 새지 않게). */
async function loadMemberNames(service: Service, organizationId: string, userIds: readonly string[]): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  const ids = [...new Set(userIds)];
  if (ids.length === 0) return names;
  const [members, profiles] = await Promise.all([
    service.from("memberships").select("user_id").eq("organization_id", organizationId).in("user_id", ids),
    service.from("profiles").select("id, name").in("id", ids),
  ]);
  if (members.error || profiles.error) return names;
  const memberIds = new Set((members.data ?? []).map((row) => row.user_id));
  for (const row of profiles.data ?? []) if (memberIds.has(row.id)) names.set(row.id, row.name);
  return names;
}

async function decorate(service: Service, organizationId: string, userId: string, rows: HandoffRow[], now: Date): Promise<HandoffItem[]> {
  const conversationIds = rows.map((r) => r.conversation_id).filter((v): v is string => !!v);
  const buildingIds = rows.map((r) => r.building_id).filter((v): v is string => !!v);
  const incidentKeys = rows
    .filter((r) => r.status === "open" && r.notification_incident_key)
    .map((r) => r.notification_incident_key as string);
  const people = rows.flatMap((r) => [r.assigned_to, r.resolved_by]).filter((v): v is string => !!v);

  const [conversations, buildings, incidents, names] = await Promise.all([
    readIn<ConversationFacts>(
      (part) =>
        service
          .from("guest_conversations")
          .select("id, guest_name, channel, guest_language, check_in_date, check_out_date, room_label, reservation_id")
          .eq("organization_id", organizationId)
          .in("id", part),
      conversationIds,
    ),
    readIn<BuildingFacts>(
      (part) => service.from("buildings").select("id, building_key, canonical_name").eq("organization_id", organizationId).in("id", part),
      buildingIds,
    ),
    readIn<IncidentTiming & { incident_key: string }>(
      (part) =>
        service
          .from("notification_acks")
          .select("incident_key, acked_at, current_step, next_step, step_started_at, escalation_minutes, escalation_minutes_final")
          .eq("organization_id", organizationId)
          .is("acked_at", null)
          .in("incident_key", part),
      incidentKeys,
    ),
    loadMemberNames(service, organizationId, people),
  ]);
  const conversationById = new Map(conversations.map((c) => [c.id, c]));
  const buildingById = new Map(buildings.map((b) => [b.id, b]));
  const incidentByKey = new Map(incidents.map((i) => [i.incident_key, i]));

  return rows.map((row) => {
    const conversation = row.conversation_id ? conversationById.get(row.conversation_id) : undefined;
    const building = row.building_id ? buildingById.get(row.building_id) : undefined;
    const group = handoffGroupOf(row, userId);
    const incident = row.notification_incident_key ? (incidentByKey.get(row.notification_incident_key) ?? null) : null;
    return {
      id: row.id,
      group,
      status: row.status,
      sourceProduct: row.source_product,
      sourceType: row.source_type,
      sourceId: row.source_id,
      reasonCode: row.reason_code,
      severity: row.severity,
      count: row.count,
      conversationId: row.conversation_id,
      guestName: conversation?.guest_name ?? null,
      channel: conversation?.channel ?? null,
      guestLanguage: conversation?.guest_language ?? null,
      checkInDate: conversation?.check_in_date ?? null,
      checkOutDate: conversation?.check_out_date ?? null,
      roomLabel: conversation?.room_label ?? null,
      reservationId: conversation?.reservation_id ?? null,
      buildingId: row.building_id,
      buildingKey: building?.building_key ?? null,
      buildingCanonicalName: building?.canonical_name ?? null,
      dueAt: row.due_at,
      overdue: isHandoffOverdue(row, now),
      nextEscalationAt: group === "unclaimed" ? nextEscalationAt(incident) : null,
      assignedTo: row.assigned_to,
      assignedToName: row.assigned_to ? (names.get(row.assigned_to) ?? null) : null,
      assignedToMe: row.assigned_to === userId,
      claimedAt: row.claimed_at,
      hasNewGuestMessage: row.has_new_guest_message,
      lastGuestMessageAt: row.last_guest_message_at,
      note: row.note,
      closeReason: row.close_reason,
      resolvedAt: row.resolved_at,
      resolvedByName: row.resolved_by ? (names.get(row.resolved_by) ?? null) : null,
      undoable: canUndoClose(row, now),
      suggestSaveAsKb: suggestSaveAsKb(row.reason_code),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    } satisfies HandoffItem;
  });
}

/** 목록 — 열린 일 전부(최대 500) + 최근 7일 끝난 일. 빈 회사 = 빈 묶음 넷. */
export async function loadHandoffQueue(
  service: Service,
  input: { organizationId: string; userId: string; now?: Date },
): Promise<HandoffQueue> {
  const now = input.now ?? new Date();
  const since = new Date(now.getTime() - HANDOFF_DONE_DAYS * 86_400_000).toISOString();
  const [open, done] = await Promise.all([
    service
      .from("ai_handoffs")
      .select(HANDOFF_COLUMNS)
      .eq("organization_id", input.organizationId)
      .eq("source_product", SOURCE_PRODUCT)
      .in("status", ["open", "claimed"])
      .order("due_at", { ascending: true, nullsFirst: false })
      .limit(LIST_LIMIT),
    service
      .from("ai_handoffs")
      .select(HANDOFF_COLUMNS)
      .eq("organization_id", input.organizationId)
      .eq("source_product", SOURCE_PRODUCT)
      .in("status", ["resolved", "dismissed"])
      .gte("resolved_at", since)
      .order("resolved_at", { ascending: false })
      .limit(LIST_LIMIT),
  ]);
  if (open.error) throw new Error(`ai_handoffs_list_failed:${open.error.code ?? "unknown"}`);
  if (done.error) throw new Error(`ai_handoffs_list_failed:${done.error.code ?? "unknown"}`);
  const items = await decorate(service, input.organizationId, input.userId, [...(open.data ?? []), ...(done.data ?? [])], now);
  const by = (group: HandoffItem["group"]) => sortHandoffs(items.filter((item) => item.group === group), group);
  const unclaimed = by("unclaimed");
  const mine = by("mine");
  const others = by("others");
  const doneItems = by("done");
  return {
    unclaimed,
    mine,
    others,
    done: doneItems,
    counts: {
      unclaimed: unclaimed.length,
      mine: mine.length,
      others: others.length,
      done: doneItems.length,
      overdue: items.filter((item) => item.overdue).length,
    },
    serverNow: now.toISOString(),
  };
}

export async function loadHandoffRow(service: Service, organizationId: string, id: string): Promise<HandoffRow | null> {
  const res = await service
    .from("ai_handoffs")
    .select(HANDOFF_COLUMNS)
    .eq("organization_id", organizationId)
    .eq("source_product", SOURCE_PRODUCT)
    .eq("id", id)
    .maybeSingle();
  if (res.error) throw new Error(`ai_handoffs_read_failed:${res.error.code ?? "unknown"}`);
  return res.data;
}

export async function loadHandoffItem(
  service: Service,
  input: { organizationId: string; userId: string; id: string; now?: Date },
): Promise<HandoffItem | null> {
  const row = await loadHandoffRow(service, input.organizationId, input.id);
  if (!row) return null;
  const [item] = await decorate(service, input.organizationId, input.userId, [row], input.now ?? new Date());
  return item;
}

export async function decorateHandoffRow(service: Service, organizationId: string, userId: string, row: HandoffRow, now = new Date()) {
  const [item] = await decorate(service, organizationId, userId, [row], now);
  return item;
}

export type OpenHandoffInput = {
  organizationId: string;
  sourceType: string;
  sourceId: string;
  reasonCode: string;
  severity?: HandoffSeverity;
  buildingId?: string | null;
  conversationId?: string | null;
  now?: Date;
};

const HANDOFF_SOURCE_TABLES: Record<string, "guest_conversations" | "guest_messages"> = {
  guest_conversation: "guest_conversations",
  guest_message: "guest_messages",
};

export type OpenHandoffResult = { id: string; created: boolean; count: number; incidentKey: string | null };

/**
 * 넘긴 일 열기 · 묶기(AI 판정 · 보내기 실패가 부른다 — 서버 안 함수, 화면 액션 아님).
 * 같은 대상의 열린 줄이 있으면 횟수 +1 만(새 알림 사건 없음). 새로 열렸을 때만 알림 사건을 만들고 키를 줄에 적는다.
 */
export async function openOrMergeHandoff(service: Service, input: OpenHandoffInput): Promise<OpenHandoffResult> {
  const now = input.now ?? new Date();
  const severity = input.severity ?? "normal";
  // source_id 는 여러 표를 가리켜 외래 키가 없다 — 같은 회사 것인지 여기서 확인(05 「묶음 C 필수」). 모르는 대상은 받지 않는다.
  const sourceTable = HANDOFF_SOURCE_TABLES[input.sourceType];
  if (!sourceTable) throw new Error("ai_handoffs_unsupported_source");
  const source = await service
    .from(sourceTable)
    .select("id")
    .eq("organization_id", input.organizationId)
    .eq("id", input.sourceId)
    .maybeSingle();
  if (source.error) throw new Error(`ai_handoffs_source_read_failed:${source.error.code ?? "unknown"}`);
  if (!source.data) throw new Error("ai_handoffs_source_not_found");
  const settings = await service
    .from("ai_org_settings")
    .select("handoff_due_minutes_urgent, handoff_due_minutes_normal")
    .eq("organization_id", input.organizationId)
    .maybeSingle();
  if (settings.error) throw new Error(`ai_handoffs_settings_read_failed:${settings.error.code ?? "unknown"}`);

  const res = await service.rpc("ai_handoff_open_or_merge", {
    p_organization_id: input.organizationId,
    p_source_product: SOURCE_PRODUCT,
    p_source_type: input.sourceType,
    p_source_id: input.sourceId,
    p_reason_code: input.reasonCode,
    p_severity: severity,
    p_building_id: input.buildingId ?? null,
    p_conversation_id: input.conversationId ?? null,
    p_due_at: handoffDueAt(severity, settings.data, now),
  });
  if (res.error) throw new Error(`ai_handoffs_open_failed:${res.error.code ?? "unknown"}`);
  const row = (Array.isArray(res.data) ? res.data[0] : res.data) as
    | { id: string; created: boolean; count: number; notification_incident_key: string | null }
    | undefined;
  if (!row) throw new Error("ai_handoffs_open_failed:no_row");
  if (!row.created) return { id: row.id, created: false, count: row.count, incidentKey: row.notification_incident_key };

  let incidentKey: string | null = null;
  try {
    const sent = await enqueueNotification(service, {
      organizationId: input.organizationId,
      eventKey: HANDOFF_EVENT_KEY,
      buildingId: input.buildingId ?? null,
      href: `/mobile/handoffs/${row.id}`,
      sourceType: "ai_handoff",
      sourceId: row.id,
      dedupeKey: `ai_handoff:${row.id}`,
      payload: { handoffId: row.id, reasonCode: input.reasonCode, conversationId: input.conversationId ?? null },
      now,
    });
    if (sent.status === "queued" || sent.status === "failed") incidentKey = sent.incidentKey;
  } catch (error) {
    logFailure("enqueue", error);
  }
  try {
    await queueSlackNotification(
      service,
      handoffSlackQueueInput({
        id: row.id,
        organization_id: input.organizationId,
        reason_code: input.reasonCode,
        conversation_id: input.conversationId ?? null,
      }),
    );
  } catch (error) {
    logFailure("slack queue", error);
  }
  if (incidentKey) {
    const saved = await service
      .from("ai_handoffs")
      .update({ notification_incident_key: incidentKey })
      .eq("organization_id", input.organizationId)
      .eq("id", row.id);
    if (saved.error) logFailure("incident key save", saved.error);
  }
  return { id: row.id, created: true, count: row.count, incidentKey };
}

/** 맡기 = 알림 「확인」(넘김 멈춤). 맡은 사람이 그 알림을 받았는지와 상관없이 — 맡을 권한(`guest_messages.reply`)이 기준. */
export async function acknowledgeHandoffIncident(
  service: Service,
  input: { organizationId: string; incidentKey: string | null; userId: string },
): Promise<boolean> {
  if (!input.incidentKey) return false;
  const res = await service.rpc("notification_ack", {
    p_organization_id: input.organizationId,
    p_incident_key: input.incidentKey,
    p_user_id: input.userId,
  });
  if (res.error) {
    logFailure("incident ack", res.error);
    return false;
  }
  return res.data === true;
}

/** 닫기 = 사건 닫기(맡기 없이 바로 닫아도). 실패는 로그만 — 일은 이미 닫혔다. */
export async function closeHandoffIncident(service: Service, input: { organizationId: string; incidentKey: string | null }) {
  if (!input.incidentKey) return false;
  try {
    return await closeNotificationIncident(service, { organizationId: input.organizationId, incidentKey: input.incidentKey });
  } catch (error) {
    logFailure("incident close", error);
    return false;
  }
}

export type ClaimOutcome =
  | { ok: true; row: HandoffRow }
  | { ok: false; error: "not_found" | "already_closed" }
  | { ok: false; error: "already_claimed"; claimedBy: string | null };

/**
 * 맡기 — `status = 'open'` 일 때만 바뀌는 조건 갱신 한 문장(동시에 둘이 눌러도 한 사람만). 진 사람은 누가 맡았는지 받는다.
 */
export async function claimHandoffRow(
  service: Service,
  input: { organizationId: string; id: string; userId: string; now?: Date },
): Promise<ClaimOutcome> {
  const now = (input.now ?? new Date()).toISOString();
  const updated = await service
    .from("ai_handoffs")
    .update({ status: "claimed", assigned_to: input.userId, claimed_at: now })
    .eq("organization_id", input.organizationId)
    .eq("source_product", SOURCE_PRODUCT)
    .eq("id", input.id)
    .eq("status", "open")
    .select(HANDOFF_COLUMNS)
    .maybeSingle();
  if (updated.error) throw new Error(`ai_handoffs_claim_failed:${updated.error.code ?? "unknown"}`);
  if (updated.data) {
    await acknowledgeHandoffIncident(service, {
      organizationId: input.organizationId,
      incidentKey: updated.data.notification_incident_key,
      userId: input.userId,
    });
    return { ok: true, row: updated.data };
  }
  const current = await loadHandoffRow(service, input.organizationId, input.id);
  if (!current) return { ok: false, error: "not_found" };
  if (!isOpenStatus(current.status)) return { ok: false, error: "already_closed" };
  return { ok: false, error: "already_claimed", claimedBy: current.assigned_to };
}

/** 「내가 가져오기」 — 다른 사람이 맡은 일을 나에게(확인 창은 화면). 이미 내 것이면 그대로. */
export async function takeOverHandoffRow(
  service: Service,
  input: { organizationId: string; id: string; userId: string; now?: Date },
): Promise<{ ok: true; row: HandoffRow } | { ok: false; error: "not_found" | "already_closed" }> {
  const now = (input.now ?? new Date()).toISOString();
  const updated = await service
    .from("ai_handoffs")
    .update({ status: "claimed", assigned_to: input.userId, claimed_at: now, has_new_guest_message: false })
    .eq("organization_id", input.organizationId)
    .eq("source_product", SOURCE_PRODUCT)
    .eq("id", input.id)
    .in("status", ["open", "claimed"])
    .select(HANDOFF_COLUMNS)
    .maybeSingle();
  if (updated.error) throw new Error(`ai_handoffs_take_over_failed:${updated.error.code ?? "unknown"}`);
  if (updated.data) {
    // 안 맡은 줄을 가져왔으면 맡기와 같다 — 넘김 멈춤.
    await acknowledgeHandoffIncident(service, {
      organizationId: input.organizationId,
      incidentKey: updated.data.notification_incident_key,
      userId: input.userId,
    });
    return { ok: true, row: updated.data };
  }
  const current = await loadHandoffRow(service, input.organizationId, input.id);
  if (!current) return { ok: false, error: "not_found" };
  return { ok: false, error: "already_closed" };
}

/** 닫기 — 열림 · 맡음일 때만. 닫히면 알림 사건도 닫는다. 맡은 사람은 지우지 않는다(되돌리기 때 돌아갈 상태). */
export async function closeHandoffRow(
  service: Service,
  input: {
    organizationId: string;
    id: string;
    userId: string;
    reason: HandoffCloseReason;
    status: "resolved" | "dismissed";
    note: string | null;
    now?: Date;
  },
): Promise<{ ok: true; row: HandoffRow } | { ok: false; error: "not_found" | "already_closed" | "forbidden" }> {
  const now = (input.now ?? new Date()).toISOString();
  // 다른 사람이 맡은 일은 닫지 않는다 — 「내가 가져오기」 뒤에만(51a §9 결정 2). 조건을 UPDATE 에 걸어 맡기와 겹쳐도 지켜진다.
  const updated = await service
    .from("ai_handoffs")
    .update({
      status: input.status,
      close_reason: input.reason,
      note: input.note,
      resolved_by: input.userId,
      resolved_at: now,
      has_new_guest_message: false,
    })
    .eq("organization_id", input.organizationId)
    .eq("source_product", SOURCE_PRODUCT)
    .eq("id", input.id)
    .in("status", ["open", "claimed"])
    .or(`status.eq.open,assigned_to.eq.${input.userId}`)
    .select(HANDOFF_COLUMNS)
    .maybeSingle();
  if (updated.error) throw new Error(`ai_handoffs_close_failed:${updated.error.code ?? "unknown"}`);
  if (!updated.data) {
    const current = await loadHandoffRow(service, input.organizationId, input.id);
    if (!current) return { ok: false, error: "not_found" };
    if (current.status === "claimed" && current.assigned_to !== input.userId) return { ok: false, error: "forbidden" };
    return { ok: false, error: "already_closed" };
  }
  await closeHandoffIncident(service, {
    organizationId: input.organizationId,
    incidentKey: updated.data.notification_incident_key,
  });
  return { ok: true, row: updated.data };
}

/**
 * 메시지함에서 답장이 들어가면 그 대화의 열린 넘긴 일을 닫는다(실무 규칙 — 「메시지함에서 답함」 + 되돌리기 토스트).
 * `handoffId` 가 그 대화의 열린 줄이면(대기함 「보내고 닫기」) 이유는 「이미 답함」. 닫은 줄 id 들을 돌려준다(`handoffId` 가 맨 앞).
 * 한 대화에 열린 줄이 여럿일 수 있다 — 열린 줄 하나는 (source_type, source_id) 마다라 대화 단위 · 메시지 단위 넘김이 같이 열릴 수 있다.
 * 다른 사람이 맡은 일은 닫지 않는다(`closeHandoffRow` 와 같은 규칙) — 맡은 사람이 답장을 보고 직접 닫는다.
 * `openedBefore` = 이 시각 뒤에 열린 일은 건드리지 않는다(같은 키로 다시 보낸 답장이 그 뒤 새로 넘어온 일을 닫지 않게).
 */
export async function closeOpenHandoffForConversation(
  service: Service,
  input: {
    organizationId: string;
    conversationId: string;
    userId: string;
    handoffId?: string | null;
    openedBefore?: string | null;
    now?: Date;
  },
): Promise<string[]> {
  let query = service
    .from("ai_handoffs")
    .select("id")
    .eq("organization_id", input.organizationId)
    .eq("source_product", SOURCE_PRODUCT)
    .eq("conversation_id", input.conversationId)
    .in("status", ["open", "claimed"]);
  if (input.openedBefore) query = query.lte("created_at", input.openedBefore);
  const open = await query.limit(5);
  if (open.error) throw new Error(`ai_handoffs_read_failed:${open.error.code ?? "unknown"}`);
  const closedIds: string[] = [];
  for (const row of open.data ?? []) {
    const reason: HandoffCloseReason = input.handoffId === row.id ? "already_replied" : "inbox_reply";
    const closed = await closeHandoffRow(service, {
      organizationId: input.organizationId,
      id: row.id,
      userId: input.userId,
      reason,
      status: "resolved",
      note: null,
      now: input.now,
    });
    if (!closed.ok) continue;
    if (input.handoffId === row.id) closedIds.unshift(row.id);
    else closedIds.push(row.id);
  }
  return closedIds;
}

export type UndoOutcome =
  | { ok: true; row: HandoffRow }
  | { ok: false; error: "not_found" | "undo_expired" | "superseded" | "forbidden" };

/**
 * 되돌리기 — 닫은 지 10분 안, 같은 대상에 새 열린 줄이 없을 때. 맡은 사람이 있으면 맡음으로, 없으면 열림으로 돌아가고
 * 열림이면 알림 사건을 새로 연다(닫을 때 사건을 닫았으니 — 넘김이 다시 돈다). 맡음은 이미 확인된 상태라 새 사건 없음.
 */
export async function undoCloseHandoffRow(
  service: Service,
  input: { organizationId: string; id: string; userId: string; now?: Date },
): Promise<UndoOutcome> {
  const now = input.now ?? new Date();
  const row = await loadHandoffRow(service, input.organizationId, input.id);
  if (!row) return { ok: false, error: "not_found" };
  // 되돌리기는 닫은 사람만(51a §9 결정 3).
  if (row.resolved_by !== input.userId) return { ok: false, error: "forbidden" };
  if (!canUndoClose(row, now)) return { ok: false, error: "undo_expired" };
  const status: HandoffStatus = reopenStatusFor(row);
  const updated = await service
    .from("ai_handoffs")
    .update({ status, close_reason: null, note: null, resolved_by: null, resolved_at: null })
    .eq("organization_id", input.organizationId)
    .eq("id", input.id)
    .eq("status", row.status)
    .eq("resolved_by", input.userId)
    .eq("resolved_at", row.resolved_at as string)
    .select(HANDOFF_COLUMNS)
    .maybeSingle();
  if (updated.error) {
    if (updated.error.code === "23505") return { ok: false, error: "superseded" };
    throw new Error(`ai_handoffs_undo_failed:${updated.error.code ?? "unknown"}`);
  }
  if (!updated.data) return { ok: false, error: "undo_expired" };
  if (status === "open") {
    try {
      const sent = await enqueueNotification(service, {
        organizationId: input.organizationId,
        eventKey: HANDOFF_EVENT_KEY,
        buildingId: updated.data.building_id,
        href: `/mobile/handoffs/${updated.data.id}`,
        sourceType: "ai_handoff",
        sourceId: updated.data.id,
        dedupeKey: `ai_handoff:${updated.data.id}`,
        payload: {
          handoffId: updated.data.id,
          reasonCode: updated.data.reason_code,
          conversationId: updated.data.conversation_id,
        },
        now,
      });
      if ((sent.status === "queued" || sent.status === "failed") && sent.incidentKey && sent.incidentKey !== updated.data.notification_incident_key) {
        await service
          .from("ai_handoffs")
          .update({ notification_incident_key: sent.incidentKey })
          .eq("organization_id", input.organizationId)
          .eq("id", updated.data.id);
      }
    } catch (error) {
      logFailure("undo enqueue", error);
    }
  }
  return { ok: true, row: updated.data };
}

/**
 * 대화를 열어 봄 — 새 메시지 점 끄기. 맡은 사람이거나 안 맡은 일일 때만(남의 점을 끄지 않음),
 * 화면이 본 마지막 손님 말(`seenAt`)보다 늦은 손님 말이 없을 때만(그 사이 온 말의 점을 지우지 않음).
 */
export async function clearHandoffNewMessage(
  service: Service,
  input: { organizationId: string; id: string; userId: string; seenAt: string },
): Promise<boolean> {
  const res = await service
    .from("ai_handoffs")
    .update({ has_new_guest_message: false })
    .eq("organization_id", input.organizationId)
    .eq("source_product", SOURCE_PRODUCT)
    .eq("id", input.id)
    .eq("has_new_guest_message", true)
    .or(`status.eq.open,assigned_to.eq.${input.userId}`)
    .or(`last_guest_message_at.is.null,last_guest_message_at.lte."${input.seenAt}"`)
    .select("id");
  if (res.error) throw new Error(`ai_handoffs_seen_failed:${res.error.code ?? "unknown"}`);
  return (res.data ?? []).length > 0;
}
