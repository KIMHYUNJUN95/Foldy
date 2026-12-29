/**
 * 웹훅 손님 메시지 받기를 「회사 · 예약」 하나에 한 번에 하나만 돌린다(47 §4).
 *
 * Beds24 가 같은 배달을 옛 주소와 연결별 주소로 수십 ms 간격 두 번 보낸다. 둘이 같은 예약을 동시에 넣으면 대화 insert ·
 * 메시지 upsert 가 같은 고유 키에서 서로 기다리다 문장 시간 제한(57014)에 걸린다. 그래서 같은 예약은 줄을 세운다.
 *
 * - 잠금 이름에 회사 id 를 넣는다 — 다른 회사와 절대 섞이지 않는다. 연결 id 는 넣지 않는다: 옛 주소(연결 없음)와 연결별 주소가
 *   **같은 이름**을 잡아야 서로 막힌다(`acquireBeds24Lock` 의 연결 범위 이름을 쓰지 않는 이유).
 * - 진 쪽은 짧게 몇 번 다시 잡아 본다(응답은 이미 나갔다 — `after()` 안). 잡으면 이긴 쪽이 넣은 뒤라 읽기만 하고 끝난다.
 *   끝내 못 잡거나 잠금 확인이 실패하면 잠금 없이 그냥 넣는다 — upsert 가 멱등이라 데이터를 잃지 않는다(지금 동작으로 후퇴).
 * - 놓을 때는 **내 lockId 인 그 줄만** 지운다 — 예약마다 이름이 달라 만료시키기만 하면 줄이 끝없이 쌓인다.
 *   만료로 남이 가져간 줄은 lockId 가 달라 지워지지 않는다. 지우기가 실패하면 만료만 시킨다.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";

type Client = SupabaseClient<Database>;

const LOCK_PREFIX = "guest_msg_ingest";
const LOCKED_BY = "guest-messages-webhook";
/** 한 예약 받기는 문장 몇 개(각 8초 제한) — 넉넉히 잡되 웹훅 함수 수명(60초)보다는 짧게. 함수가 죽어도 이 뒤엔 풀린다. */
export const GUEST_MESSAGE_INGEST_LOCK_TTL_MS = 45_000;
/** 진 쪽이 다시 잡기 전 기다리는 간격(합 약 3초). 보통 이긴 쪽은 1초 안에 끝난다. */
export const GUEST_MESSAGE_INGEST_LOCK_WAITS_MS: readonly number[] = [150, 300, 500, 800, 1250];
/**
 * 배달 하나가 잠금을 기다리는 데 쓰는 시간의 합. 예약은 차례로 돌고(배달당 최대 10개) 응답 뒤 사진 복사 · 이모지 다시 읽기도
 * 같은 60초 안이라, 예약마다 3초씩 쌓이지 않게 배달 전체로 가둔다. 다 쓰면 뒤 예약은 한 번만 잡아 보고 바로 넣는다.
 */
export const GUEST_MESSAGE_INGEST_WAIT_BUDGET_MS = 3_000;

export type GuestMessageIngestWaitBudget = { remainingMs: number };

export function createGuestMessageIngestWaitBudget(totalMs: number = GUEST_MESSAGE_INGEST_WAIT_BUDGET_MS): GuestMessageIngestWaitBudget {
  return { remainingMs: totalMs };
}

export function guestMessageIngestLockName(args: { organizationId: string; provider: string; providerBookingId: string }): string {
  return `${LOCK_PREFIX}:${args.organizationId}:${args.provider}:${args.providerBookingId}`;
}

type Claim = { state: "acquired"; lockId: string } | { state: "busy" } | { state: "error" };

async function claim(supabase: Client, name: string): Promise<Claim> {
  const lockId = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  try {
    const claimed = await supabase.rpc("beds24_try_lock", {
      p_lock_id: lockId,
      p_locked_by: LOCKED_BY,
      p_name: name,
      p_ttl_ms: GUEST_MESSAGE_INGEST_LOCK_TTL_MS,
    });
    if (claimed.error) {
      console.error("[guest-messages/ingest-lock] claim failed", { code: claimed.error.code ?? "unknown" });
      return { state: "error" };
    }
    return claimed.data === true ? { state: "acquired", lockId } : { state: "busy" };
  } catch (error) {
    console.error("[guest-messages/ingest-lock] claim threw", error instanceof Error ? error.name : "unknown");
    return { state: "error" };
  }
}

async function release(supabase: Client, name: string, lockId: string): Promise<void> {
  try {
    const removed = await supabase
      .from("beds24_sync_locks")
      .delete()
      .eq("name", name)
      .eq("locked_by", LOCKED_BY)
      .eq("metadata->>lockId", lockId);
    if (!removed.error) return;
    console.error("[guest-messages/ingest-lock] release delete failed", { code: removed.error.code ?? "unknown" });
    const expired = await supabase.rpc("beds24_release_lock", { p_lock_id: lockId, p_name: name });
    if (expired.error) console.error("[guest-messages/ingest-lock] release expire failed", { code: expired.error.code ?? "unknown" });
  } catch (error) {
    console.error("[guest-messages/ingest-lock] release threw", error instanceof Error ? error.name : "unknown");
  }
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function withGuestMessageIngestLock<T>(
  supabase: Client,
  key: { organizationId: string; provider: string; providerBookingId: string },
  fn: () => Promise<T>,
  options: {
    waitsMs?: readonly number[];
    sleep?: (ms: number) => Promise<void>;
    /** 배달 하나가 나눠 쓰는 기다림 예산 — 주지 않으면 이 예약 혼자 `waitsMs` 를 다 쓴다. */
    budget?: GuestMessageIngestWaitBudget;
  } = {},
): Promise<T> {
  const name = guestMessageIngestLockName(key);
  const waits = options.waitsMs ?? GUEST_MESSAGE_INGEST_LOCK_WAITS_MS;
  const sleep = options.sleep ?? defaultSleep;
  for (let attempt = 0; ; attempt += 1) {
    const result = await claim(supabase, name);
    if (result.state === "acquired") {
      try {
        return await fn();
      } finally {
        await release(supabase, name, result.lockId);
      }
    }
    if (result.state === "error") return fn();
    const wait = waits[attempt];
    const budgetSpent = wait !== undefined && options.budget !== undefined && wait > options.budget.remainingMs;
    if (wait === undefined || budgetSpent) {
      // 운영에서 얼마나 자주 잠금 없이 넣는지 세려고 남긴다(비밀값 없음).
      console.warn("[guest-messages/ingest-lock] still busy — ingesting without lock", {
        organizationId: key.organizationId,
        provider: key.provider,
        providerBookingId: key.providerBookingId,
        reason: budgetSpent ? "wait_budget_spent" : "busy_after_wait",
      });
      return fn();
    }
    if (options.budget) options.budget.remainingMs -= wait;
    await sleep(wait);
  }
}
