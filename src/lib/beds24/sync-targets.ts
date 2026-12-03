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

export type Beds24OrganizationTarget =
  | { kind: "env" }
  | { kind: "integration"; integrationId: string }
  | { kind: "none"; reason: string };

/**
 * 회사 하나가 쓸 Beds24 자격(PMS 0-C-2b-2 ⑨) — `planBeds24ReservationTargets(onlyOrganizationId)` 결과에서 고른다.
 * env 는 기본 회사가 연결 줄을 갖기 전에만, 다른 회사는 그 회사 연결로만. 없으면 건너뛴 이유.
 */
export function pickBeds24OrganizationTarget(plan: {
  targets: readonly Beds24ReservationTarget[];
  skipped: readonly Beds24TargetSkip[];
}): Beds24OrganizationTarget {
  const target = plan.targets[0];
  if (!target) return { kind: "none", reason: plan.skipped[0]?.reason ?? "no_connection" };
  return target.kind === "env" ? { kind: "env" } : { kind: "integration", integrationId: target.integrationId };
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

export type Beds24TargetSkipReason = "time_budget" | "cooldown";

export type Beds24TargetRun<T, V> =
  | { target: T; ok: true; value: V; timedOut?: true }
  | { target: T; ok: false; error: string; skipped?: Beds24TargetSkipReason };

/** 대상 하나의 시간 몫 — 대상은 `deadlineMs` 를 넘기지 않게 스스로 멈춘다(자바스크립트는 도중에 끊을 수 없다). */
export type Beds24TargetSlot = { startedAtMs: number; deadlineMs: number };

export type Beds24TargetRunOptions<T> = {
  /** 라우트 전체 마감(같은 `now` 시계). 없으면 몫 없이 차례로만. */
  deadlineMs?: number;
  now?: () => number;
  /** 몫이 이보다 작으면 그 대상은 돌리지 않는다(`time_budget`). */
  minSlotMs?: number;
  /** 돌리기 전에 건너뛸 이유(예: 그 연결의 쿨다운). null 이면 돈다. */
  skip?: (target: T) => Promise<Beds24TargetSkipReason | null>;
};

export const BEDS24_TARGET_MIN_SLOT_MS = 5_000;

/**
 * 대상마다 차례로 — 하나가 던져도 나머지는 돈다(오류는 메시지만 남김, 토큰은 오류 메시지에 들어가지 않는다).
 *
 * PMS 0-C-2b-2: 마감이 있으면 **남은 시간 ÷ 남은 대상 수**를 그 대상의 몫으로 준다(앞 대상이 빨리 끝나면 뒤 대상 몫이 커진다).
 * 몫이 `minSlotMs` 보다 작으면 돌리지 않고 `time_budget` 으로 남기고, 몫을 넘겨 끝난 대상은 `timedOut` 을 붙인다.
 * 바쁜 회사 하나가 함수 시간을 다 써서 다른 회사가 매번 굶지 않게 — 순서는 `rotateBeds24Targets` 로 실행마다 돌린다.
 */
export async function runBeds24Targets<T, V>(
  targets: readonly T[],
  run: (target: T, slot: Beds24TargetSlot) => Promise<V>,
  options: Beds24TargetRunOptions<T> = {},
): Promise<Array<Beds24TargetRun<T, V>>> {
  const now = options.now ?? (() => performance.now());
  const minSlotMs = options.minSlotMs ?? BEDS24_TARGET_MIN_SLOT_MS;
  const results: Array<Beds24TargetRun<T, V>> = [];
  for (const [index, target] of targets.entries()) {
    const startedAtMs = now();
    let deadlineMs = Number.POSITIVE_INFINITY;
    if (options.deadlineMs !== undefined) {
      // 남은 시간에 최소 몫으로 들어가는 수만큼만 나눈다 — 모자라면 뒤(이번 차례가 늦은) 대상부터 빠진다(수정 E).
      const left = options.deadlineMs - startedAtMs;
      const fits = Math.min(targets.length - index, Math.floor(left / minSlotMs));
      if (fits < 1) {
        results.push({ target, ok: false, error: "skipped:time_budget", skipped: "time_budget" });
        continue;
      }
      deadlineMs = startedAtMs + left / fits;
    }
    try {
      const reason = options.skip ? await options.skip(target) : null;
      if (reason) {
        results.push({ target, ok: false, error: `skipped:${reason}`, skipped: reason });
        continue;
      }
      const value = await run(target, { startedAtMs, deadlineMs });
      results.push(now() > deadlineMs ? { target, ok: true, value, timedOut: true } : { target, ok: true, value });
    } catch (error) {
      const message = error instanceof Error ? error.message : "unknown";
      console.error("[beds24/sync-targets] target failed", message);
      results.push({ target, ok: false, error: message });
    }
  }
  return results;
}

/** 실행마다 시작 대상을 하나씩 민다 — 늘 같은 회사가 마지막이라 시간 몫을 못 받는 일이 없게. */
export function rotateBeds24Targets<T>(targets: readonly T[], offset: number): T[] {
  if (targets.length === 0) return [];
  const start = ((Math.trunc(offset) % targets.length) + targets.length) % targets.length;
  return [...targets.slice(start), ...targets.slice(0, start)];
}

/** 대상 몫 안의 Beds24 요청 하나의 최대 시간(PMS 0-C-2b-2 수정 E). */
export const BEDS24_DEADLINE_FETCH_MAX_MS = 30_000;

/** 몫이 끝났나(`performance.now()` 시계). 마감이 없으면 false. */
export function beds24DeadlinePassed(deadlineMs: number | undefined, now: () => number = () => performance.now()): boolean {
  return deadlineMs !== undefined && Number.isFinite(deadlineMs) && now() >= deadlineMs;
}

/** 요청 하나를 `min(30초, 남은 몫)` 에 끊는 signal. 마감이 없으면 undefined(beds24Fetch 기본 시간 제한). */
export function beds24DeadlineSignal(deadlineMs: number | undefined, now: () => number = () => performance.now()): AbortSignal | undefined {
  if (deadlineMs === undefined || !Number.isFinite(deadlineMs)) return undefined;
  return AbortSignal.timeout(Math.max(1, Math.min(BEDS24_DEADLINE_FETCH_MAX_MS, Math.floor(deadlineMs - now()))));
}

/**
 * 시각 → 회전 수. `periodMs` = 그 크론 간격(실행 한 번마다 1 씩 오른다). `kind` = 트리거 종류(pg_cron · vercel_cron · 수동 등) —
 * 같은 시간대에 도는 다른 트리거가 같은 회사부터 시작하지 않게 섞는다(수정 E).
 */
export function beds24RotationOffset(nowMs: number, periodMs: number, kind?: string): number {
  let salt = 0;
  for (const ch of kind ?? "") salt = (salt * 31 + ch.charCodeAt(0)) % 1_000_003;
  return Math.floor(nowMs / periodMs) + salt;
}
