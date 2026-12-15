import "server-only";

/**
 * 보내기 크론 본체(단계 N1) — `/api/notifications/dispatch` 가 1분마다(할 일 있을 때만) 부른다.
 *
 * 1) 대기열(`notification_deliveries`)을 SKIP LOCKED 로 집어 채널별 보내는 쪽에 넘기고 결과를 기록한다.
 *    보내는 쪽은 부르는 곳이 넣는다 — 웹 푸시는 N2(`web-push-sender.ts`, VAPID 환경 값이 있을 때만), Slack 은 `slack-sender.ts`
 *    (회사마다 자기 연결 · 채널), Expo(RN R3)는 아직 없어 영구 실패로 닫는다(엔진은 구독 · 토큰이 있는 사람만 대기열에 넣는다).
 * 2) ★ 급한 사건 중 넘길 때가 된 것을 다음 단계로 넘긴다 — 먼저 보내고(사건 id 기준 dedupe 라 다시 해도 안전),
 *    다 들어간 뒤 조건부 UPDATE(`notification_advance_escalation`)로 한 번만 단계를 올린다. 보내기 실패면 다음 틱이 다시.
 *
 * 회사 하나가 실패해도 다른 회사는 계속 — 줄마다 try/catch.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/types/database";
import { enqueueNotification } from "@/lib/notifications/enqueue";
import type { UrgentStep } from "@/lib/notifications/recipients";

type Service = SupabaseClient<Database>;
type DeliveryRow =
  Database["public"]["Tables"]["notification_deliveries"]["Row"];
type AckRow = Database["public"]["Tables"]["notification_acks"]["Row"];

export type SendResult =
  { ok: true } | { ok: false; error: string; permanent: boolean };
export type DeliverySender = (
  delivery: DeliveryRow,
  service: Service,
) => Promise<SendResult>;
export type DeliverySenders = Partial<
  Record<"push" | "expo" | "slack", DeliverySender>
>;

const notConfigured =
  (channel: string): DeliverySender =>
  async () => ({
    ok: false,
    error: `${channel}_sender_not_configured`,
    permanent: true,
  });

export type DispatchSummary = {
  claimed: number;
  sent: number;
  retried: number;
  failed: number;
  escalated: number;
  escalationErrors: number;
};

type IncidentContext = {
  actorUserId?: string | null;
  subjectUserIds?: string[];
  audienceUserIds?: string[];
  recipientUserIds?: string[];
  buildingId?: string | null;
  href?: string;
  sourceType?: string;
  sourceId?: string;
  dedupeKey?: string;
  payload?: { [key: string]: Json | undefined };
  adoptDedupeKey?: string;
};

function readContext(value: Json): IncidentContext | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const c = value as IncidentContext;
  if (
    typeof c.href !== "string" ||
    typeof c.sourceType !== "string" ||
    typeof c.sourceId !== "string" ||
    typeof c.dedupeKey !== "string"
  ) {
    return null;
  }
  return c;
}

/**
 * 같은 단계에서 넘기기 보내기가 이만큼 실패하면 실패한 받는 사람은 건너뛰고 넘긴다(N1 3차) — 대기열 다시 보내기 상한과 같은 수.
 * 실패할 때마다 `notification_escalation_failed` 가 횟수를 올리고 다음 시도를 1 · 2 · 3 · 4분 뒤로 미룬다.
 */
export const ESCALATION_MAX_ATTEMPTS = 5;

/** 실패 한 번 기록 → 새 실패 횟수(사건이 이미 넘어갔거나 확인됐으면 0). */
async function recordEscalationFailure(
  service: Service,
  row: AckRow,
): Promise<number> {
  const res = await service.rpc("notification_escalation_failed", {
    p_organization_id: row.organization_id,
    p_id: row.id,
    p_from: row.current_step,
  });
  if (res.error)
    throw new Error(
      `notification_escalation_failed:${res.error.code ?? "unknown"}`,
    );
  return typeof res.data === "number" ? res.data : 0;
}

/**
 * 넘기기 하나 — 먼저 그 단계 받는 사람에게 보내고(H1), 다 들어간 뒤에만 조건부로 단계를 올린다.
 * - 보내기가 예외 · 일부 실패면 실패 횟수를 남기고 단계를 그대로 둔다 → 다음 시도 시각 뒤 틱이 같은 사건을 다시 집는다.
 *   다시 보내도 dedupe 키(사건 id 기준)가 이미 받은 사람을 건너뛰므로 중복 알림 · 중복 푸시가 없다.
 * - 같은 단계 실패가 `ESCALATION_MAX_ATTEMPTS` 번이면 실패한 사람은 건너뛰고 넘긴다 — 한 사람 때문에 어드민 단계(③)가 막히지 않게.
 * - 크론이 겹쳐도 단계 올리기는 `notification_advance_escalation`(current_step 이 기대값 · 확인 전일 때만) 한 번만 성공한다.
 * - 계산 결과(② 에서 푸시 닿는 사람 0명 → ③, 근무 외 → 넘기기 없음)를 그대로 사건 줄에 적는다.
 */
export async function escalateIncident(
  service: Service,
  row: AckRow,
  now: Date = new Date(),
): Promise<boolean> {
  const to = row.next_step as UrgentStep | null;
  if (!to) return false;
  const ctx = readContext(row.context);
  if (!ctx) {
    // 다시 계산할 재료가 없는 사건 줄 — 매분 다시 집히지 않게 넘기기를 닫는다.
    await service
      .from("notification_acks")
      .update({ next_step: null })
      .eq("organization_id", row.organization_id)
      .eq("id", row.id);
    return false;
  }

  let result: Awaited<ReturnType<typeof enqueueNotification>>;
  try {
    result = await enqueueNotification(
      service,
      {
        organizationId: row.organization_id,
        eventKey: row.event_key,
        actorUserId: ctx.actorUserId ?? null,
        subjectUserIds: ctx.subjectUserIds ?? [],
        audienceUserIds: ctx.audienceUserIds ?? [],
        ...(Array.isArray(ctx.recipientUserIds) ? { recipientUserIds: ctx.recipientUserIds } : {}),
        buildingId: ctx.buildingId ?? null,
        href: ctx.href!,
        sourceType: ctx.sourceType!,
        sourceId: ctx.sourceId!,
        dedupeKey: ctx.dedupeKey!,
        payload: ctx.payload ?? {},
        incidentKey: row.incident_key,
        ...(typeof ctx.adoptDedupeKey === "string" ? { adoptDedupeKey: ctx.adoptDedupeKey } : {}),
        now,
      },
      { step: to, incidentId: row.id },
    );
  } catch (error) {
    const attempts = await recordEscalationFailure(service, row);
    if (attempts < ESCALATION_MAX_ATTEMPTS) throw error;
    // 보내기 자체가 계속 실패 — 이 단계는 건너뛰고 단계 표대로(② 다음은 ③) 넘긴다.
    console.error(
      "[notifications] escalation step skipped after repeated errors",
      {
        organizationId: row.organization_id,
        step: to,
        attempts,
      },
    );
    // 이번 단계는 아무도 못 받았다 → 다음 단계를 기다리지 않고 다음 틱에 바로(24 「닿을 사람 0명이면 바로 ③」).
    return advanceEscalation(service, row, to, to < 3 ? 3 : null, true);
  }
  let nobodyReceived = false;
  // 전원 쓰기 실패(failed)와 일부 실패(queued · failed>0)는 같은 실패 처리 — 끔(skipped)으로 보고 넘기기를 닫지 않는다.
  // 푸시 대기열 쓰기 실패(pushFailed)도 실패 — 넘어가 버리면 그 푸시는 다시 만들어지지 않는다(다시 시도에서 enqueue 가 빠진 푸시 줄을 채운다).
  if (
    result.status === "failed" ||
    (result.status === "queued" && (result.failed > 0 || result.pushFailed > 0))
  ) {
    const attempts = await recordEscalationFailure(service, row);
    if (attempts < ESCALATION_MAX_ATTEMPTS)
      throw new Error(`notification_escalation_partial:${result.failed}`);
    console.error(
      "[notifications] escalation recipients skipped after repeated failures",
      {
        organizationId: row.organization_id,
        step: to,
        failed: result.failed,
        attempts,
      },
    );
    // 이번 단계 받는 사람 전원이 실패(이전 시도에서 받은 사람도 없음)면 다음 단계를 바로.
    // 푸시 줄을 하나도 못 썼으면 「푸시 닿은 사람 0명」과 같다.
    nobodyReceived =
      result.plan.recipients.length - result.failed <= 0 ||
      (result.status === "queued" && result.pushFailed > 0 && result.pushQueued === 0);
  }

  // 회사가 그 사건을 껐거나(suppressed) 카탈로그에서 빠진 사건이면 넘기기를 닫는다.
  const actual =
    (result.status === "queued" || result.status === "failed") && result.plan.urgent
      ? result.plan.urgent
      : { step: to, nextStep: null };
  return advanceEscalation(service, row, actual.step, actual.nextStep ?? null, nobodyReceived);
}

async function advanceEscalation(
  service: Service,
  row: AckRow,
  step: number,
  nextStep: number | null,
  dueNow = false,
): Promise<boolean> {
  const advanced = await service.rpc("notification_advance_escalation", {
    p_organization_id: row.organization_id,
    p_id: row.id,
    p_from: row.current_step,
    p_to: step,
    p_next: nextStep ?? undefined,
    p_due_now: dueNow,
  });
  if (advanced.error)
    throw new Error(
      `notification_advance_failed:${advanced.error.code ?? "unknown"}`,
    );
  return advanced.data === true;
}

/** 한 틱에 보내기에 쓸 시간 — 라우트 maxDuration(60초)보다 넉넉히 짧게. */
export const DISPATCH_BUDGET_MS = 40_000;

export async function runNotificationDispatch(
  service: Service,
  options: { senders?: DeliverySenders; limit?: number; now?: Date; budgetMs?: number; clock?: () => number } = {},
): Promise<DispatchSummary> {
  const clock = options.clock ?? Date.now;
  const deadline = clock() + (options.budgetMs ?? DISPATCH_BUDGET_MS);
  const summary: DispatchSummary = {
    claimed: 0,
    sent: 0,
    retried: 0,
    failed: 0,
    escalated: 0,
    escalationErrors: 0,
  };
  const senders: Required<DeliverySenders> = {
    push: options.senders?.push ?? notConfigured("push"),
    expo: options.senders?.expo ?? notConfigured("expo"),
    slack: options.senders?.slack ?? notConfigured("slack"),
  };

  // ★ 넘기기를 먼저 — 느린 푸시가 넘기기를 밀지 않고, 넘기며 넣은 푸시 줄도 이번 틱에 집힌다(N2 검사).
  const due = await service.rpc("notification_due_escalations", {
    p_limit: 50,
  });
  if (due.error)
    throw new Error(`notification_due_failed:${due.error.code ?? "unknown"}`);
  for (const row of due.data ?? []) {
    try {
      if (await escalateIncident(service, row, options.now))
        summary.escalated += 1;
    } catch (error) {
      summary.escalationErrors += 1;
      console.error("[notifications] escalation failed", {
        organizationId: row.organization_id,
        error: error instanceof Error ? error.message : "unknown",
      });
    }
  }

  const claimed = await service.rpc("notification_claim_deliveries", {
    p_limit: options.limit ?? 100,
  });
  if (claimed.error)
    throw new Error(
      `notification_claim_failed:${claimed.error.code ?? "unknown"}`,
    );
  const deliveries = claimed.data ?? [];
  summary.claimed = deliveries.length;

  for (const d of deliveries) {
    let result: SendResult;
    // 시간 예산(라우트 maxDuration 60초)을 넘으면 남은 줄은 보내지 않고 다시 시도로 돌려놓는다(시도 1회로 셈 · 다음 틱 뒤 재시도).
    if (clock() >= deadline) {
      result = { ok: false, error: "dispatch_time_budget", permanent: false };
    } else {
      try {
        const sender =
          senders[d.channel as "push" | "expo" | "slack"] ??
          notConfigured(d.channel);
        result = await sender(d, service);
      } catch (error) {
        result = {
          ok: false,
          error:
            error instanceof Error ? error.message.slice(0, 200) : "send_failed",
          permanent: false,
        };
      }
    }
    const finished = await service.rpc("notification_finish_delivery", {
      p_id: d.id,
      p_ok: result.ok,
      p_error: result.ok ? undefined : result.error,
      p_permanent: result.ok ? false : result.permanent,
    });
    if (finished.error) {
      console.error("[notifications] finish failed", {
        code: finished.error.code ?? "unknown",
      });
      continue;
    }
    if (finished.data === "sent") summary.sent += 1;
    else if (finished.data === "retry") summary.retried += 1;
    else if (finished.data === "failed") summary.failed += 1;
  }

  return summary;
}
