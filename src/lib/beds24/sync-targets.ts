import type { Beds24IntegrationPurpose } from "@/lib/beds24/integration-rules";
import { decideGuestMessagesConnection, type GuestMessagesConnectionRef } from "@/lib/integrations/guest-messages-fallback";
import type { IntegrationStatus } from "@/lib/org-integration-rules";

/**
 * 크론이 돌 Beds24 대상 고르기(PMS 0-C-2b-1) — **순수**. 서버 쪽 읽기 · 자격은 `sync-targets-server.ts`.
 * 문서 17b-0C 「0-C-2b-1 구현」.
 *
 * - env 대상 = 지금의 env 토큰 경로 — **항상 기본 회사(PLATFORM_HOME) 하나로 범위를 묶는다.** 회사 범위 없이 돌면
 *   「확인 못 함」 다시 읽기가 모든 회사 예약을 env 토큰으로 조회해 남의 예약을 취소할 수 있다. 기본 회사가 비어 있으면
 *   env 는 돌지 않고 `home_not_configured` 를 남긴다(env 와 연결을 섞지 않는다).
 *   기본 회사(PLATFORM_HOME)가 살아 있는(끊기지 않은) 예약 연결을 가지면 env 는 빠진다 — 같은 계정을 두 번 돌지 않게,
 *   그 연결이 고장이어도 env 로 조용히 돌아가지 않는다.
 * - 연결 대상 = 그 연결의 회사로 고정. 예약은 connected · error 줄(needs_reconnect 는 건너뜀),
 *   손님 메시지는 `decideGuestMessagesConnection`(전용 연결 → 대체 스위치가 켜졌을 때만 예약 연결).
 */

export type Beds24ConnectionRow = {
  id: string;
  organizationId: string;
  purpose: Beds24IntegrationPurpose;
  status: IntegrationStatus;
};

export type Beds24TargetSkip = { organizationId: string | null; integrationId?: string; reason: string };

export type Beds24ReservationTarget =
  | { kind: "env"; organizationId: string }
  | { kind: "integration"; organizationId: string; integrationId: string };

export type GuestMessagesTarget =
  | { kind: "env"; organizationIds: string[]; fallbackOrganizationId: string }
  | { kind: "integration"; organizationId: string; integrationId: string; use: "guest_messages" | "primary" };

const live = (r: Beds24ConnectionRow) => r.status !== "disconnected";

function homeHasLiveReservations(connections: readonly Beds24ConnectionRow[], home: string | null): boolean {
  return home !== null && connections.some((r) => r.organizationId === home && r.purpose === "reservations" && live(r));
}

export function planBeds24ReservationTargets(input: {
  connections: readonly Beds24ConnectionRow[];
  homeOrganizationId: string | null;
  envConfigured: boolean;
  /** 한 회사만 돌리기(?organizationId). env 대상은 그 회사가 기본 회사일 때만. */
  onlyOrganizationId?: string | null;
}): { targets: Beds24ReservationTarget[]; skipped: Beds24TargetSkip[] } {
  const only = input.onlyOrganizationId ?? null;
  const targets: Beds24ReservationTarget[] = [];
  const skipped: Beds24TargetSkip[] = [];
  const home = input.homeOrganizationId;
  if (home === null) {
    if (input.envConfigured) skipped.push({ organizationId: only, reason: "home_not_configured" });
  } else if ((only === null || only === home) && !homeHasLiveReservations(input.connections, home)) {
    if (input.envConfigured) targets.push({ kind: "env", organizationId: home });
    else skipped.push({ organizationId: home, reason: "missing_env" });
  }
  for (const r of input.connections) {
    if (r.purpose !== "reservations" || !live(r)) continue;
    if (only !== null && r.organizationId !== only) continue;
    if (r.status === "connected" || r.status === "error") {
      targets.push({ kind: "integration", organizationId: r.organizationId, integrationId: r.id });
    } else {
      skipped.push({ organizationId: r.organizationId, integrationId: r.id, reason: r.status });
    }
  }
  return { targets, skipped };
}

export function planGuestMessagesTargets(input: {
  organizationIds: readonly string[];
  connections: readonly Beds24ConnectionRow[];
  fallbackByOrganization: Readonly<Record<string, boolean>>;
  homeOrganizationId: string | null;
  envConfigured: boolean;
}): { targets: GuestMessagesTarget[]; skipped: Beds24TargetSkip[] } {
  const home = input.homeOrganizationId;
  const integrationTargets: GuestMessagesTarget[] = [];
  const skipped: Beds24TargetSkip[] = [];
  const envOrganizations: string[] = [];
  for (const organizationId of input.organizationIds) {
    const rows = input.connections.filter((r) => r.organizationId === organizationId && live(r));
    if (rows.length === 0) {
      if (input.envConfigured && home === null) skipped.push({ organizationId, reason: "home_not_configured" });
      else if (input.envConfigured && organizationId === home) envOrganizations.push(organizationId);
      else skipped.push({ organizationId, reason: "no_connection" });
      continue;
    }
    const ref = (purpose: Beds24IntegrationPurpose): GuestMessagesConnectionRef | null => {
      const found = rows.find((r) => r.purpose === purpose);
      return found ? { id: found.id, organizationId: found.organizationId, status: found.status } : null;
    };
    const decision = decideGuestMessagesConnection({
      organizationId,
      guestMessages: ref("guest_messages"),
      reservations: ref("reservations"),
      fallbackToPrimary: input.fallbackByOrganization[organizationId] === true,
    });
    if (decision.use === "none") skipped.push({ organizationId, reason: decision.reason });
    else integrationTargets.push({ kind: "integration", organizationId, integrationId: decision.integrationId, use: decision.use });
  }
  const targets: GuestMessagesTarget[] =
    envOrganizations.length > 0 && home !== null
      ? [{ kind: "env", organizationIds: envOrganizations, fallbackOrganizationId: home }, ...integrationTargets]
      : integrationTargets;
  return { targets, skipped };
}

export type Beds24TargetRun<T, V> = { target: T; ok: true; value: V } | { target: T; ok: false; error: string };

/** 대상마다 차례로 — 하나가 던져도 나머지는 돈다(오류는 메시지만 남김, 토큰은 오류 메시지에 들어가지 않는다). */
export async function runBeds24Targets<T, V>(targets: readonly T[], run: (target: T) => Promise<V>): Promise<Array<Beds24TargetRun<T, V>>> {
  const results: Array<Beds24TargetRun<T, V>> = [];
  for (const target of targets) {
    try {
      results.push({ target, ok: true, value: await run(target) });
    } catch (error) {
      const message = error instanceof Error ? error.message : "unknown";
      console.error("[beds24/sync-targets] target failed", message);
      results.push({ target, ok: false, error: message });
    }
  }
  return results;
}
