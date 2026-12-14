import "server-only";

/**
 * 급한 알림의 사건 상태 읽기(단계 N4, 2026-12-14) — 알림 화면 · 대시보드 알림 · 종 팝오버가 줄 옆에 「누가 맡았나 · 남은 시간」을 그린다.
 *
 * - `notification_acks` 는 서비스 롤 전용 표다. 그래서 **이 사람이 실제로 받은 알림**(받는 사람 = 나 · 회사 = 세션 회사)에
 *   실린 사건 id 만 읽는다 — 다른 사람 사건 · 다른 회사 사건은 이 경로로 보이지 않는다.
 * - 맡은 사람 이름 · 이번 단계에서 받은 사람 수만 돌려준다(받는 사람 목록 · 연락처는 싣지 않는다).
 *
 * 문서: docs/product/14-notification-design.md 「급한 알림 — 맡기」 · docs/planning/24a-notification-catalog.md §2
 */
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { incidentRefOf, incidentStepWaitMinutes, type IncidentSnapshot } from "@/lib/notifications/urgent";

const MAX_INCIDENTS = 100;
const MAX_RECIPIENT_ROWS = 4000;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 알림 줄들에서 사건 id 만 — 중복 없이, 최대 100개. */
export function incidentIdsOf(rows: readonly { payload: unknown }[]): string[] {
  const ids = new Set<string>();
  for (const row of rows) {
    const ref = incidentRefOf(row.payload);
    if (ref && UUID_RE.test(ref.incidentId)) ids.add(ref.incidentId);
    if (ids.size >= MAX_INCIDENTS) break;
  }
  return Array.from(ids);
}

/**
 * 사건 id → 상태. `incidentIds` 는 반드시 **이 사람이 받은 알림**에서 뽑은 값이어야 한다(`incidentIdsOf(myRows)`) —
 * 여기서도 한 번 더 「이 사람이 이 사건 알림을 받았나」를 걸러 다른 사람 사건이 새지 않게 한다. 읽기 실패 = 빈 결과(줄은 그대로 그린다).
 */
export async function loadIncidentSnapshots(input: {
  organizationId: string;
  userId: string;
  incidentIds: readonly string[];
}): Promise<Record<string, IncidentSnapshot>> {
  const ids = input.incidentIds.filter((id) => UUID_RE.test(id)).slice(0, MAX_INCIDENTS);
  if (ids.length === 0) return {};
  try {
    const db = getSupabaseServiceClient();
    const [acks, sent] = await Promise.all([
      db
        .from("notification_acks")
        .select(
          "id, incident_key, current_step, next_step, step_started_at, escalation_minutes, escalation_minutes_final, acked_by, acked_at",
        )
        .eq("organization_id", input.organizationId)
        .in("id", ids),
      db
        .from("notifications")
        .select("recipient_user_id, payload")
        .eq("organization_id", input.organizationId)
        .in("payload->>incidentId", ids)
        .limit(MAX_RECIPIENT_ROWS),
    ]);
    if (acks.error || sent.error) {
      console.error("[notifications] incident read failed", { code: acks.error?.code ?? sent.error?.code ?? "unknown" });
      return {};
    }

    // 사건마다: 내가 받았나 · 단계별 받은 사람.
    const mine = new Set<string>();
    const perStep = new Map<string, Set<string>>();
    for (const row of sent.data ?? []) {
      const payload = (row.payload ?? {}) as Record<string, unknown>;
      const incidentId = typeof payload.incidentId === "string" ? payload.incidentId : null;
      if (!incidentId) continue;
      if (row.recipient_user_id === input.userId) mine.add(incidentId);
      const step = typeof payload.step === "number" ? payload.step : 1;
      const key = `${incidentId}:${step}`;
      const set = perStep.get(key) ?? new Set<string>();
      set.add(row.recipient_user_id);
      perStep.set(key, set);
    }

    const visible = (acks.data ?? []).filter((ack) => mine.has(ack.id));
    const takerIds = Array.from(new Set(visible.map((ack) => ack.acked_by).filter((id): id is string => Boolean(id))));
    const names = new Map<string, string>();
    if (takerIds.length) {
      const profiles = await db.from("profiles").select("id, name").in("id", takerIds);
      for (const profile of profiles.data ?? []) if (profile.name) names.set(profile.id, profile.name);
    }

    const result: Record<string, IncidentSnapshot> = {};
    for (const ack of visible) {
      const status: IncidentSnapshot["status"] = ack.acked_at ? (ack.acked_by ? "taken" : "closed") : "open";
      result[ack.id] = {
        incidentId: ack.id,
        incidentKey: ack.incident_key,
        status,
        takenByName: ack.acked_by ? (names.get(ack.acked_by) ?? null) : null,
        takenByMe: ack.acked_by === input.userId,
        takenAt: ack.acked_at,
        step: ack.current_step,
        nextStep: ack.next_step,
        stepStartedAt: ack.step_started_at,
        waitMinutes: incidentStepWaitMinutes(ack.current_step, ack.escalation_minutes, ack.escalation_minutes_final),
        receivedNow: perStep.get(`${ack.id}:${ack.current_step}`)?.size ?? 0,
      };
    }
    return result;
  } catch (error) {
    console.error("[notifications] incident read threw", { message: error instanceof Error ? error.message : "unknown" });
    return {};
  }
}
