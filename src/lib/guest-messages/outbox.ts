/**
 * 발송 큐 한 바퀴 — **어댑터를 주입받는 함수**(DB 를 모른다). docs/product/47-guest-messaging.md §4-1
 *
 * 순위: 직원 답장(reply) → 자동 안내(auto). 같은 종류는 한 POST 로 묶는다(Beds24 는 배열을 한 번에 받는다).
 * - 자동 안내는 「남은 크레딧 − 예상 비용(건수 비례)」이 남겨 둘 선(`effectiveCreditReserve` — 설정값과 계정 저크레딧 선 중 큰 쪽)
 *   아래로 내려갈 것 같으면 **보내지 않고 큐에 둔다**. 직원 답장은 선과 무관(선은 직원 답장 몫이다).
 * - 429 · 동기화 멈춤 · 계정 쿨다운: 그 묶음을 `retryAfterSec` 뒤로 미루고(시도 횟수 그대로) 이번 바퀴를 멈춘다.
 * - 보내기 전 실패(설정 · 토큰 없음): 5분 뒤 다시, 시도 횟수 그대로 — 나간 것이 없다.
 * - **요청이 나간 뒤의 실패**(네트워크 끊김 · 5xx · 응답 줄 빠짐): `uncertain` — **다시 보내지 않는다**. 되돌아온 host 메시지
 *   (웹훅 · 보정 조회)가 `sent` 로 합친다(`store.ts`). 같은 글이 손님에게 두 번 가는 것을 막는다.
 * - Beds24 거절(4xx · 줄 단위 거절) · 직접 예약 · 채널 모름: 바로 `failed`.
 *
 * - **순서는 만든 시각**: 답장 줄을 만든 시각 순으로 보고, **이어진 글 줄만** 한 POST 로 묶는다. **사진 답장 줄**(`attachments`
 *   가 있는 줄)은 한 장씩 따로 POST(사진은 무겁고, 한 장의 실패가 다른 줄을 끌고 가지 않게). 그래서 「글 A · 사진 A · 글 B」가 그
 *   순서로 나간다. 자동 안내는 답장 뒤.
 * - 한 바퀴 예산: 사진은 `OUTBOX_PHOTO_LIMIT` 장까지, 시간은 `deadlineMs` 까지(발송 작업의 실행 시간 한도 60초 안에 끝나게).
 *   못 한 줄은 `deferredIds`(그대로 queued) — **그 뒤 같은 대화의 줄도 함께 미룬다**(손님에게 순서가 뒤바뀌지 않게).
 * - 사진 줄: 보내기 전에 예약이 취소됐으면(`blockedReason`) 부르지 않고 `failed · booking_not_sendable`. 사진 읽기(`loadAttachment`)가
 *   - 잠깐 실패(저장소 오류): `OUTBOX_PRE_SEND_RETRY_SEC` 뒤 다시(시도 +1), `OUTBOX_ATTACHMENT_TRIES` 번째면 `failed · attachment_unavailable`.
 *   - 다시 해도 안 될 실패(경로 거절 · 형식 바이트 다름 · 크기 넘음): 바로 `failed · attachment_invalid`.
 *   사진 읽기는 부르는 쪽이 준다 — 이 함수는 DB · 저장소를 모른다.
 * - `onGroupDone`: 묶음 하나(POST 하나)가 끝날 때마다 그 결과를 넘긴다 — 부르는 쪽이 바로 저장해 중간에 끊겨도 나간 줄이 남는다.
 *
 * 줄을 `sending` 으로 잡는 일(경합 막기)과 결과 저장은 이 함수를 부르는 쪽(2단계 발송 작업)이 한다. 이 함수는 계획만 돌려준다.
 * 발송 작업이 `sent` 를 저장할 때는 메시지 줄을 `guest_messages_outbox_key`(outbox_id) 로 upsert 한다 — 되돌아옴 합치기가 먼저
 * 만든 줄이 있으면 새로 넣지 않고 그 줄에 잇는다(04 「손님 메시지」 발송 계약).
 */

import { effectiveCreditReserve, estimateBatchCost, knownRemainingCredit } from "@/lib/guest-messages/credit";
import { isPhotoOutboxRow } from "@/lib/guest-messages/reply-photos";
import type {
  ChannelCreditSnapshot,
  GuestChannelKey,
  GuestMessageChannelAdapter,
  OutboundItem,
} from "@/lib/guest-messages/types";

export type OutboxStatus = "queued" | "sending" | "sent" | "uncertain" | "failed" | "cancelled";

export type OutboxRow = {
  id: string;
  kind: "reply" | "auto";
  status: OutboxStatus;
  attempts: number;
  next_try_at: string;
  created_at: string;
  body: string;
  provider_booking_id: string;
  channel: GuestChannelKey | null;
  /** 사진 답장 줄이면 사진 하나(`[{ path, mime, bytes, name }]`). */
  attachments?: unknown;
  /** 사진 줄을 보내기 전에 막을 이유(부르는 쪽이 예약 취소를 확인). */
  blockedReason?: "booking_not_sendable" | null;
  /** 같은 대화의 줄 순서를 지키는 데 쓴다(없으면 줄마다 따로 본다). */
  conversationId?: string;
};

export type AttachmentLoad =
  | { ok: true; attachment: NonNullable<OutboundItem["attachment"]> }
  /** permanent: 다시 해도 안 됨(경로 거절 · 형식 바이트 · 크기). 아니면 저장소 잠깐 실패. */
  | { ok: false; permanent: boolean };

export type OutboxAttachmentLoader = (row: OutboxRow) => Promise<AttachmentLoad>;

export type OutboxUpdate = {
  id: string;
  status: "queued" | "sent" | "uncertain" | "failed";
  attempts: number;
  next_try_at: string;
  error_code: string | null;
  external_id: string | null;
  sent_at: string | null;
};

export type ProcessOutboxResult = {
  updates: OutboxUpdate[];
  /** 크레딧 선 · 앞 묶음의 멈춤 때문에 이번에 안 보낸 줄(그대로 queued). */
  deferredIds: string[];
  credit: ChannelCreditSnapshot;
  stoppedReason: "rate_limited" | "credit_reserve" | "pre_send" | "time_budget" | null;
};

export const OUTBOX_BATCH_LIMIT = 50;
/** 한 바퀴에 보내는 사진 줄 수 — 한 장이 수 초(업로드 · Beds24 처리)라 60초 한도 안에 넉넉히. */
export const OUTBOX_PHOTO_LIMIT = 5;
/** 사진 읽기 잠깐 실패를 몇 번째 시도까지 다시 하나(그다음은 failed). */
export const OUTBOX_ATTACHMENT_TRIES = 3;
/** 보내기 전 실패(설정 · 토큰)의 다시 시도 간격. */
export const OUTBOX_PRE_SEND_RETRY_SEC = 5 * 60;

function mergeCredit(prev: ChannelCreditSnapshot, next: ChannelCreditSnapshot | null): ChannelCreditSnapshot {
  if (!next) return prev;
  return {
    remaining: next.remaining ?? prev.remaining,
    resetsAt: next.resetsAt ?? prev.resetsAt,
    requestCost: next.requestCost ?? prev.requestCost,
  };
}

export async function processOutboxBatch(input: {
  rows: readonly OutboxRow[];
  adapter: Pick<GuestMessageChannelAdapter, "send">;
  creditReserve: number;
  credit: ChannelCreditSnapshot;
  now: Date;
  batchLimit?: number;
  photoLimit?: number;
  /** 이 시각(`clock()` 기준 ms)이 지나면 남은 묶음은 보내지 않고 미룬다. */
  deadlineMs?: number;
  clock?: () => number;
  /** 사진 줄의 사진 바이트(base64). 없으면 사진 줄은 `attachment_invalid`. */
  loadAttachment?: OutboxAttachmentLoader;
  onGroupDone?: (updates: OutboxUpdate[]) => Promise<void>;
}): Promise<ProcessOutboxResult> {
  const nowMs = input.now.getTime();
  const batchLimit = input.batchLimit ?? OUTBOX_BATCH_LIMIT;
  const photoLimit = input.photoLimit ?? OUTBOX_PHOTO_LIMIT;
  const clock = input.clock ?? Date.now;
  const reserve = effectiveCreditReserve(input.creditReserve);
  let credit = { ...input.credit };
  const updates: OutboxUpdate[] = [];
  const deferredIds: string[] = [];
  let stoppedReason: ProcessOutboxResult["stoppedReason"] = null;
  const iso = (ms: number) => new Date(ms).toISOString();

  const due = input.rows
    .filter((row) => row.status === "queued" && Date.parse(row.next_try_at) <= nowMs)
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));

  // 미룬 줄의 대화 — 그 뒤 같은 대화 줄도 미뤄 손님에게 순서가 뒤바뀌지 않게. 짤 때(예산) · 보낼 때(멈춤 · 잠깐 실패) 따로 둔다:
  // 짤 때 미룬 줄은 이미 짠 줄보다 늘 뒤라, 앞에 짠 줄까지 막으면 안 된다.
  const planHeld = new Set<string>();
  const held = new Set<string>();
  const holdKey = (row: OutboxRow) => row.conversationId ?? `row:${row.id}`;
  const defer = (row: OutboxRow, into: Set<string> = held) => {
    deferredIds.push(row.id);
    into.add(holdKey(row));
  };

  const groups: OutboxRow[][] = [];
  let texts = 0;
  let photos = 0;
  let textGroup: OutboxRow[] | null = null;
  for (const row of due.filter((r) => r.kind === "reply")) {
    const photo = isPhotoOutboxRow(row);
    if (planHeld.has(holdKey(row)) || (photo ? photos >= photoLimit : texts >= batchLimit)) {
      defer(row, planHeld);
      continue;
    }
    if (photo) {
      photos += 1;
      groups.push([row]);
      textGroup = null;
    } else {
      texts += 1;
      if (!textGroup) groups.push((textGroup = []));
      textGroup.push(row);
    }
  }
  groups.push(due.filter((row) => row.kind === "auto").slice(0, batchLimit));

  for (const planned of groups) {
    const group = planned.filter((row) => {
      if (!stoppedReason && !held.has(holdKey(row))) return true;
      defer(row);
      return false;
    });
    if (group.length === 0) continue;
    if (input.deadlineMs !== undefined && clock() >= input.deadlineMs) {
      stoppedReason = "time_budget";
      group.forEach((row) => defer(row));
      continue;
    }
    const groupUpdates: OutboxUpdate[] = [];
    await sendGroup(group, groupUpdates);
    updates.push(...groupUpdates);
    if (groupUpdates.length > 0) await input.onGroupDone?.(groupUpdates);
  }

  return { updates, deferredIds, credit, stoppedReason };

  async function sendGroup(group: OutboxRow[], out: OutboxUpdate[]): Promise<void> {
    const photoRow = isPhotoOutboxRow(group[0]) ? group[0] : null;
    let attachment: OutboundItem["attachment"];
    if (photoRow) {
      const fail = (error_code: string, extra: Partial<OutboxUpdate> = {}) =>
        out.push({ id: photoRow.id, status: "failed", attempts: photoRow.attempts + 1, next_try_at: photoRow.next_try_at, error_code, external_id: null, sent_at: null, ...extra });
      if (photoRow.blockedReason) return void fail(photoRow.blockedReason);
      const loaded: AttachmentLoad = input.loadAttachment ? await input.loadAttachment(photoRow) : { ok: false, permanent: true };
      if (!loaded.ok) {
        if (loaded.permanent) return void fail("attachment_invalid");
        if (photoRow.attempts + 1 >= OUTBOX_ATTACHMENT_TRIES) return void fail("attachment_unavailable");
        held.add(holdKey(photoRow));
        return void fail("attachment_unavailable", { status: "queued", next_try_at: iso(nowMs + OUTBOX_PRE_SEND_RETRY_SEC * 1000) });
      }
      attachment = loaded.attachment;
    }
    if (group[0].kind === "auto") {
      const remaining = knownRemainingCredit(credit, nowMs);
      if (remaining !== null && remaining - estimateBatchCost(group.length, credit.requestCost) < reserve) {
        stoppedReason = "credit_reserve";
        group.forEach((row) => defer(row));
        return;
      }
    }

    const items: OutboundItem[] = group.map((row) => ({
      outboxId: row.id,
      providerBookingId: row.provider_booking_id,
      body: row.body,
      channel: row.channel,
      ...(attachment ? { attachment } : {}),
    }));
    const outcome = await input.adapter.send(items);
    credit = mergeCredit(credit, outcome.credit);
    const byId = new Map(group.map((row) => [row.id, row]));
    const handled = new Set<string>();

    for (const item of outcome.items) {
      const row = byId.get(item.outboxId);
      if (!row) continue;
      handled.add(row.id);
      const attempts = row.attempts + 1;
      if (item.ok) {
        out.push({ id: row.id, status: "sent", attempts, next_try_at: row.next_try_at, error_code: null, external_id: item.externalId, sent_at: iso(nowMs) });
      } else if (item.reason === "uncertain") {
        out.push({ id: row.id, status: "uncertain", attempts, next_try_at: row.next_try_at, error_code: "uncertain", external_id: null, sent_at: null });
      } else {
        out.push({ id: row.id, status: "failed", attempts, next_try_at: row.next_try_at, error_code: item.reason, external_id: null, sent_at: null });
      }
    }

    const rest = group.filter((row) => !handled.has(row.id));
    if (outcome.kind === "rate_limited") {
      stoppedReason = "rate_limited";
      for (const row of rest) {
        // 한도 · 멈춤은 메시지 탓이 아니다 — 시도 횟수를 늘리지 않는다.
        out.push({ id: row.id, status: "queued", attempts: row.attempts, next_try_at: iso(nowMs + outcome.retryAfterSec * 1000), error_code: "rate_limited", external_id: null, sent_at: null });
      }
    } else if (outcome.kind === "failed") {
      for (const row of rest) {
        if (outcome.phase === "pre_send") {
          out.push({ id: row.id, status: "queued", attempts: row.attempts, next_try_at: iso(nowMs + OUTBOX_PRE_SEND_RETRY_SEC * 1000), error_code: outcome.errorCode, external_id: null, sent_at: null });
        } else if (outcome.phase === "uncertain") {
          out.push({ id: row.id, status: "uncertain", attempts: row.attempts + 1, next_try_at: row.next_try_at, error_code: outcome.errorCode, external_id: null, sent_at: null });
        } else {
          out.push({ id: row.id, status: "failed", attempts: row.attempts + 1, next_try_at: row.next_try_at, error_code: outcome.errorCode, external_id: null, sent_at: null });
        }
      }
      // 설정 · 토큰이 없으면 다음 묶음도 같다 — 멈춘다.
      if (outcome.phase === "pre_send") stoppedReason = "pre_send";
    }
  }
}
