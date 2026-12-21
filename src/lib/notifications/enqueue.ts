import "server-only";

/**
 * 알림 보내기 입구(단계 N1) — 사건 하나 → 받는 사람 계산 → 앱 안 알림 줄 + 푸시 대기열 + 급한 사건 확인 줄.
 *
 * - 받는 사람은 `planRecipients()`(순수) 가 정한다. 여기서는 읽기 · 쓰기만.
 * - 앱 안 알림은 지금 `notifications` 표에 그대로 쓴다(`type` = 카탈로그 `legacyType`, `payload.eventKey` = 새 키).
 *   아직 enum 값이 없는 새 사건(`legacyType: null`)은 저장할 곳이 없어 건너뛴다(`skipped: "no_storage"`) — 해당 단계에서 enum 을 더한다.
 * - 푸시는 받는 사람에게 웹 구독 · 기기 토큰이 있을 때만 대기열에 넣는다(N1 은 보내는 쪽이 아직 없음 — N2 웹 푸시).
 * - ★ 급한 사건은 `notification_acks` 에 사건 줄을 하나 만들고, 다음 사람에게 넘기기는 크론(`dispatch.ts`)이 한다.
 * - 회사별 앱 안 알림 수는 `notification_usage_daily` 에 센다(N11 — 세기만).
 *
 * 세션 · cookies() 에 묶지 않는다 — 서비스 클라이언트와 서버가 정한 회사 id 만 받는다(23 §6-1).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/types/database";
import { catalogEntry, type NotificationCatalogEntry } from "@/lib/notifications/catalog";
import { loadPushChannels, loadRecipientContext, type LoadedRecipientContext } from "@/lib/notifications/engine-server";
import type { RecipientContextCache } from "@/lib/notifications/context-cache";
import { planRecipients, type RecipientPlan, type UrgentStep } from "@/lib/notifications/recipients";
import { fanOutToChannels } from "@/lib/notification-channels/fan-out";

type Service = SupabaseClient<Database>;

export type EnqueueInput = {
  organizationId: string;
  eventKey: string;
  actorUserId?: string | null;
  subjectUserIds?: readonly string[];
  audienceUserIds?: readonly string[];
  followerUserIds?: readonly string[];
  /** 부르는 쪽이 정한 받는 사람(예전 직접 알림 · 아침 요약) — 카탈로그 규칙 대신 이 목록, 엔진은 줄이기만(`RecipientEvent.recipientUserIds`). */
  recipientUserIds?: readonly string[];
  /** 카탈로그 후보 중 이 사람들만(겹치는 사람이 없으면 후보 그대로) — `RecipientEvent.restrictToUserIds`. */
  restrictToUserIds?: readonly string[];
  /** 이 사람들은 뺀다 — `RecipientEvent.excludeUserIds`(새 예약 개인 조건). */
  excludeUserIds?: readonly string[];
  buildingId?: string | null;
  /** `RecipientEvent.buildingUnknown` — 건물을 못 찾은 건물 사건. */
  buildingUnknown?: boolean;
  href: string;
  sourceType: string;
  sourceId: string;
  /** 받는 사람마다 `${dedupeKey}:${userId}` 로 붙는다(같은 사건을 두 번 넣어도 한 번만). */
  dedupeKey: string;
  /**
   * true 면 `dedupeKey` 를 받는 사람 id 없이 그대로 쓴다 — 예전 키(`bug_report_status:<신고>:<상태>` · 재류카드 단계 키 등)를
   * 그대로 지키려고. 중복 막기는 (받는 사람, 키) 고유라 받는 사람마다 따로다. ★ 급한 사건(사건 id 를 붙임)에는 쓰지 않는다.
   */
  dedupeKeyExact?: boolean;
  payload: { [key: string]: Json | undefined };
  /** true 면 알림 채널에는 넣지 않는다(직원 알림은 그대로) — 채널에만 걸리는 판정(당일 취소의 「방금 취소」)을 원본이 넘긴다. */
  skipChannels?: boolean;
  /** ★ 급한 사건의 고유 키. 없으면 `${eventKey}:${sourceId}`. */
  incidentKey?: string;
  /**
   * 저장할 `notifications.type` — 예전 종류 알림(createNotification · 팬아웃)이 부른 종류를 그대로 지키려고(예: task_completed 는
   * 카탈로그 키가 task.updated 라도 task_completed 로 저장해야 화면이 「완료」로 그린다). 없으면 카탈로그 `legacyType`.
   */
  storageType?: Database["public"]["Enums"]["notification_type"];
  /**
   * 원본이 이미 넣은 앱 안 알림 줄의 키(셀프 체크인 `checkin.notify_staff` 가 넣은 `checkin_staff_call:<호출>` 등) — 받는 사람마다
   * 이 키의 줄이 있으면 새 줄을 만들지 않고 그 줄에 푸시를 붙인다(앱 안 알림이 두 개 생기지 않게). 없는 사람만 새 줄.
   */
  adoptDedupeKey?: string;
  now?: Date;
};

export type EnqueueResult = EnqueueStaffResult & {
  /** 이번 호출로 알림 채널 대기열에 들어간 줄 수(새 줄 + 다시 살린 줄) — 0이면 칸이 없다. 직원 알림 결과와 따로다. */
  channelQueued?: number;
};

type EnqueueStaffResult =
  | { status: "skipped"; reason: "unknown_event" | "no_storage" | "suppressed" | "duplicate_incident" }
  /**
   * 받는 사람 누구에게도 알림 줄이 들어가지 않았다 — DB 쓰기 오류(중복 아님). 「끔(suppressed)」과 다르다:
   * 부르는 곳은 다시 시도하거나 실패로 센다(넘기기는 실패 횟수 +1). 사용량은 세지 않는다.
   */
  | {
      status: "failed";
      reason: "insert_failed";
      failed: number;
      plan: RecipientPlan;
      incidentKey: string | null;
      incidentId: string | null;
    }
  | {
      status: "queued";
      created: number;
      /** 알림 줄 쓰기 실패(중복 아님) 수 — 넘기기는 이 값이 있으면 단계를 올리지 않는다(H1). */
      failed: number;
      pushQueued: number;
      /** 푸시 대기열(notification_deliveries) 쓰기 실패 수 — 앱 안 알림은 들어갔다. */
      pushFailed: number;
      plan: RecipientPlan;
      incidentKey: string | null;
      incidentId: string | null;
    };

/** `cache` 가 있으면 같은 회사 · 사건은 한 번만 읽는다(실패한 읽기는 캐시에서 빼 다음 호출이 다시 읽는다). */
function loadRecipientContextCached(
  service: Service,
  organizationId: string,
  entry: NotificationCatalogEntry,
  options: { now?: Date; cache?: RecipientContextCache },
): Promise<LoadedRecipientContext> {
  const { cache, now } = options;
  if (!cache) return loadRecipientContext(service, organizationId, entry, { now });
  const key = `${organizationId}:${entry.key}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const pending = loadRecipientContext(service, organizationId, entry, { now });
  cache.set(key, pending);
  pending.catch(() => cache.delete(key));
  return pending;
}

export function incidentKeyFor(input: Pick<EnqueueInput, "eventKey" | "sourceId" | "incidentKey">): string {
  return (input.incidentKey ?? `${input.eventKey}:${input.sourceId}`).slice(0, 200);
}

/**
 * 사건 닫기(시스템 닫기) — 원인이 해결됐을 때(수리 완료 · 체크인 확인 끝 등) 원본 코드가 부른다(24a §2).
 * 그 회사의 열린 사건만 닫는다(`notification_ack`, 확인한 사람 없음 = null). 닫으면 넘기기가 멈추고, 같은 키로 새 사건을 열 수 있다.
 * 열린 사건이 없으면 false. 서비스 롤 전용 — 사용자 확인은 `acknowledgeNotificationIncident`(서버 액션)가 따로 한다.
 */
export async function closeNotificationIncident(
  service: Service,
  input: { organizationId: string } & (
    | { incidentKey: string; eventKey?: never; sourceId?: never }
    | { incidentKey?: undefined; eventKey: string; sourceId: string }
  ),
): Promise<boolean> {
  const incidentKey = input.incidentKey ?? incidentKeyFor({ eventKey: input.eventKey!, sourceId: input.sourceId! });
  const res = await service.rpc("notification_ack", {
    p_organization_id: input.organizationId,
    p_incident_key: incidentKey,
    p_user_id: null,
  });
  if (res.error) throw new Error(`notification_incident_close_failed:${res.error.code ?? "unknown"}`);
  return res.data === true;
}

/**
 * 받는 사람 하나의 dedupe 키.
 * ★ 급한 사건은 사건 줄 id 를 붙이고 단계는 붙이지 않는다 — ② · ③ 으로 넘겨도 이미 받은 사람에게 줄을 또 만들지 않고(다시 울리지 않음, L2),
 * 확인 뒤 같은 키로 새 사건이 열리면(새 id) 다시 받는다.
 */
export function recipientDedupeKey(base: string, userId: string, incidentId: string | null): string {
  return incidentId ? `${base}:i${incidentId}:${userId}` : `${base}:${userId}`;
}

/** 넘기기 때 다시 계산하려고 사건 줄에 담는 값. */
export function incidentContext(input: EnqueueInput): Json {
  return {
    actorUserId: input.actorUserId ?? null,
    subjectUserIds: [...(input.subjectUserIds ?? [])],
    audienceUserIds: [...(input.audienceUserIds ?? [])],
    // 부르는 쪽이 정한 받는 사람 — ② 넘기기는 이 사람들 안에서(카탈로그로 다시 계산하면 원래 줄과 어긋남), ③ 은 엔진 규칙대로 회원 중 어드민 단계 전원이 더해진다.
    ...(input.recipientUserIds ? { recipientUserIds: [...input.recipientUserIds] } : {}),
    buildingId: input.buildingId ?? null,
    href: input.href,
    sourceType: input.sourceType,
    sourceId: input.sourceId,
    dedupeKey: input.dedupeKey,
    payload: input.payload as Json,
    ...(input.adoptDedupeKey ? { adoptDedupeKey: input.adoptDedupeKey } : {}),
  };
}

/**
 * 원본이 넣은 줄 입양 — 있으면 엔진 표시(eventKey · 사건 키 등)를 한 번만 덧붙이고 그 줄 id 를 돌려준다(DB 함수
 * `notification_adopt_row`, service_role 전용 — 앱 코드는 알림 줄을 read_at 말고는 직접 고치지 않는다). 이미 표시가 있는 줄은 그대로.
 */
async function adoptExistingRow(
  service: Service,
  organizationId: string,
  userId: string,
  dedupeKey: string,
  payloadBase: { [key: string]: Json | undefined },
): Promise<string | null> {
  const { data, error } = await service.rpc("notification_adopt_row", {
    p_organization_id: organizationId,
    p_recipient_user_id: userId,
    p_dedupe_key: dedupeKey,
    p_patch: payloadBase as Json,
  });
  if (error) return null;
  return data ?? null;
}

type EnqueueOptions = {
  step?: UrgentStep;
  incidentId?: string;
  /** 한 번의 실행(크론 · 일괄) 안에서 회사 · 사건별 받는 사람 재료를 한 번만 읽는다. */
  contextCache?: RecipientContextCache;
};

export async function enqueueNotification(service: Service, input: EnqueueInput, options: EnqueueOptions = {}): Promise<EnqueueResult> {
  const entry: NotificationCatalogEntry | undefined = catalogEntry(input.eventKey);
  if (!entry) return { status: "skipped", reason: "unknown_event" };
  // 알림 채널(0-I ①) — 받는 직원 · 회사의 앱 안 알림 설정과 상관없이 넣는다. 넘기기(②·③ 단계)는 같은 사건이라 다시 넣지 않는다.
  // 같은 사건의 본인용 사본(payload.audience = "self")은 채널에 다시 올리지 않는다 — 관리자용 한 번만.
  // 직원 알림과 같이 달린다(채널 쪽 읽기 · 쓰기가 직원 알림을 늦추지 않게). 직원 쪽이 어디서 끝나든 · 던지든 채널 넣기는 끝까지 기다린다.
  const channels =
    entry.channelEligible && options.step === undefined && options.incidentId === undefined && input.payload.audience !== "self" && !input.skipChannels
      ? fanOutToChannels(service, {
          organizationId: input.organizationId,
          eventKey: input.eventKey,
          sourceType: input.sourceType,
          sourceId: input.sourceId,
          dedupeKey: input.dedupeKey,
          dedupeKeyExact: input.dedupeKeyExact,
          recipientUserIds: input.recipientUserIds,
          buildingId: input.buildingId ?? null,
          href: input.href,
          payload: input.payload,
        })
      : null;
  try {
    const result = await enqueueForStaff(service, input, options, entry);
    const fanOut = channels ? await channels : null;
    return fanOut && fanOut.queued > 0 ? { ...result, channelQueued: fanOut.queued } : result;
  } catch (error) {
    if (channels) await channels;
    throw error;
  }
}

async function enqueueForStaff(
  service: Service,
  input: EnqueueInput,
  options: EnqueueOptions,
  entry: NotificationCatalogEntry,
): Promise<EnqueueStaffResult> {
  const storageType = input.storageType ?? entry.legacyType;
  if (!storageType) return { status: "skipped", reason: "no_storage" };

  const ctx = await loadRecipientContextCached(service, input.organizationId, entry, {
    now: input.now,
    cache: options.contextCache,
  });
  const plan = planRecipients(
    {
      entry,
      actorUserId: input.actorUserId ?? null,
      subjectUserIds: input.subjectUserIds,
      audienceUserIds: input.audienceUserIds,
      followerUserIds: input.followerUserIds,
      recipientUserIds: input.recipientUserIds,
      restrictToUserIds: input.restrictToUserIds,
      excludeUserIds: input.excludeUserIds,
      buildingId: input.buildingId ?? null,
      buildingUnknown: input.buildingUnknown,
    },
    ctx,
    { step: options.step },
  );
  if (plan.suppressed) return { status: "skipped", reason: "suppressed" };

  const step = plan.urgent?.step ?? null;
  const incidentKey = plan.urgent ? incidentKeyFor(input) : null;

  // ★ 처음 보내기면 사건 줄부터. 같은 키의 열린 사건(확인 전)이 이미 있으면:
  //   - 같은 단계 = 앞선 호출이 알림 줄을 덜 넣고 멈춘 것일 수 있다 → 그 사건 id 로 이어서 넣는다(dedupe 로 이미 받은 사람은 건너뜀, H2).
  //   - 다른 단계 · 아직 넘기는 중(next_step 있음) = 진행 중인 사건 → 다시 보내지 않는다.
  //   - 넘기기 끝(next_step 없음 — ③ 까지 갔거나 ① 에서 끝난 근무 외 등) = 아무도 확인 안 한 채 끝난 사건 → 단계와 상관없이
  //     그 사건을 닫고(시스템 닫기) 새 사건으로 다시 울린다(2026-12-11 결정 — 닫지 않으면 같은 원본의 새 급한 알림이 조용히 버려진다).
  let incidentId: string | null = options.incidentId ?? null;
  let resumed = false;
  for (let attempt = 0; plan.urgent && incidentKey && !options.step && attempt < 2; attempt += 1) {
    const ack = await service
      .from("notification_acks")
      .insert({
        organization_id: input.organizationId,
        incident_key: incidentKey,
        event_key: entry.key,
        current_step: plan.urgent.step,
        next_step: plan.urgent.nextStep,
        escalation_minutes: plan.urgent.escalationMinutes,
        escalation_minutes_final: plan.urgent.escalationMinutesFinal,
        context: incidentContext(input),
      })
      .select("id")
      .single();
    if (ack.error) {
      if (ack.error.code !== "23505") throw new Error(`notification_ack_insert_failed:${ack.error.code ?? "unknown"}`);
      const open = await service
        .from("notification_acks")
        .select("id, current_step, next_step")
        .eq("organization_id", input.organizationId)
        .eq("incident_key", incidentKey)
        .is("acked_at", null)
        .maybeSingle();
      if (open.error) throw new Error(`notification_ack_read_failed:${open.error.code ?? "unknown"}`);
      if (open.data && open.data.next_step === null && attempt === 0) {
        await closeNotificationIncident(service, { organizationId: input.organizationId, incidentKey });
        continue; // 닫았으니 새 사건 줄을 한 번 더 넣는다(동시에 다른 호출이 먼저 열었으면 그 사건으로 이어 넣기).
      }
      if (!open.data || open.data.current_step !== plan.urgent.step) return { status: "skipped", reason: "duplicate_incident" };
      incidentId = open.data.id;
      resumed = true;
    } else {
      incidentId = ack.data.id;
    }
    break;
  }

  const payloadBase = {
    ...input.payload,
    eventKey: entry.key,
    osLevel: plan.osLevel,
    ...(incidentKey ? { incidentKey, incidentId, step } : {}),
  };

  let created = 0;
  let failed = 0;
  let alreadyReceived = 0;
  // 로그에는 사건 키(없으면 카탈로그 키)와 오류 코드만 — 받는 사람 id · dedupe 키 · 내용은 남기지 않는다.
  const logKey = incidentKey ?? entry.key;
  const pushWanted: { notificationId: string; userId: string }[] = [];
  const dedupeFor = (userId: string) =>
    input.dedupeKeyExact && !incidentId ? input.dedupeKey : recipientDedupeKey(input.dedupeKey, userId, incidentId);
  for (const r of plan.recipients) {
    if (input.adoptDedupeKey) {
      const adopted = await adoptExistingRow(service, input.organizationId, r.userId, input.adoptDedupeKey, payloadBase);
      if (adopted) {
        alreadyReceived += 1;
        if (r.channels.includes("push")) pushWanted.push({ notificationId: adopted, userId: r.userId });
        continue;
      }
    }
    const { data, error } = await service
      .from("notifications")
      .insert({
        organization_id: input.organizationId,
        recipient_user_id: r.userId,
        type: storageType,
        href: input.href,
        source_type: input.sourceType,
        source_id: input.sourceId,
        dedupe_key: dedupeFor(r.userId),
        payload: (r.digest ? { ...payloadBase, digest: true } : payloadBase) as Json,
      })
      .select("id")
      .single();
    if (error) {
      if (error.code === "23505") {
        alreadyReceived += 1;
        // 급한 사건을 다시 시도하는 중이면, 알림 줄은 앞선 시도에서 들어갔어도 푸시 줄이 빠졌을 수 있다 →
        // 그 알림 줄 id 로 푸시 줄을 다시 넣는다(아래 upsert 가 이미 있는 줄은 건너뜀). 사건 밖의 중복은 건드리지 않는다.
        if (incidentId && r.channels.includes("push")) {
          const existing = await service
            .from("notifications")
            .select("id")
            .eq("organization_id", input.organizationId)
            .eq("recipient_user_id", r.userId)
            .eq("dedupe_key", dedupeFor(r.userId))
            .maybeSingle();
          if (existing.data?.id) pushWanted.push({ notificationId: existing.data.id, userId: r.userId });
        }
        continue;
      }
      console.error("[notifications] enqueue insert failed", { key: logKey, code: error.code ?? "unknown" });
      failed += 1;
      continue;
    }
    created += 1;
    if (r.channels.includes("push") && data?.id) pushWanted.push({ notificationId: data.id, userId: r.userId });
  }

  let pushQueued = 0;
  let pushFailed = 0;
  if (pushWanted.length > 0) {
    const channels = await loadPushChannels(service, input.organizationId, pushWanted.map((p) => p.userId), plan.osLevel);
    const targets = pushWanted.flatMap((p) => (channels.get(p.userId) ?? []).map((channel) => ({ ...p, channel })));
    const rows = targets.map((t) => ({
      organization_id: input.organizationId,
      notification_id: t.notificationId,
      recipient_user_id: t.userId,
      channel: t.channel,
    }));
    if (rows.length > 0) {
      // (notification_id, channel) 고유 — 다시 시도에서 이미 있는 줄은 건너뛴다.
      const res = await service
        .from("notification_deliveries")
        .upsert(rows, { onConflict: "notification_id,channel", ignoreDuplicates: true });
      if (res.error) {
        console.error("[notifications] delivery queue failed", { key: logKey, code: res.error.code ?? "unknown" });
        pushFailed = rows.length;
      } else pushQueued = rows.length;
    }
  }

  if (created > 0) {
    const usage = await service.rpc("notification_record_usage", {
      p_organization_id: input.organizationId,
      p_channel: "in_app",
      p_count: created,
    });
    if (usage.error) console.error("[notifications] usage count failed", { code: usage.error.code ?? "unknown" });
  }

  // 이어서 넣기였는데 새로 들어간 줄이 없으면 = 같은 사건이 또 들어온 것.
  if (resumed && created === 0 && failed === 0) return { status: "skipped", reason: "duplicate_incident" };
  // 아무에게도 안 들어갔고(이미 받은 사람도 없음) 쓰기 오류만 있었다 → 끔이 아니라 실패.
  if (created === 0 && alreadyReceived === 0 && failed > 0)
    return { status: "failed", reason: "insert_failed", failed, plan, incidentKey, incidentId };
  return { status: "queued", created, failed, pushQueued, pushFailed, plan, incidentKey, incidentId };
}
