import "server-only";

import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isCardRejection, postToAutomationChannel } from "@/lib/automation/channels";
import { collectHealthAlerts, type HealthAlert } from "@/lib/automation/health";
import {
  checkReservationGate,
  loadAssigneesForModel,
  loadCleaningListModel,
  loadDailyReportReservations,
  loadDestinations,
  computeDailyReportStats,
  loadAutomationBuildings,
  loadJobs,
  loadPropertyLabeler,
  toStoredJob,
  withLocalizedCodes,
  type StoredJob,
} from "@/lib/automation/data";
import {
  isAutomationJobKey,
  type AutomationDestination,
  type AutomationJobKey,
  type AutomationLocale,
} from "@/lib/automation/jobs";
import {
  automationBuildingLabel,
  buildCleaningListMessage,
  buildDailyReportMessage,
  cleaningStructureKey,
  dailySnapshotOf,
  sameSnapshot,
  type AutomationFailure,
  type CleaningListModel,
  type DailySnapshot,
  type DailyStats,
} from "@/lib/automation/messages";
import {
  claimConflictKind,
  countAutoResends,
  failedRunPatch,
  latestSentByTarget,
  manualDedupeSuffix,
  planFollowUpTargets,
  scheduledOutcome,
  targetKey,
  type SentRunRow,
} from "@/lib/automation/delivery-state";
import { computeNextWake, isPastRetryDeadline, isScheduledSendDueNow, missedSendWindow, staleNextWake } from "@/lib/automation/schedule";
import { acquireBeds24Lock, releaseBeds24Lock } from "@/lib/beds24/sync-locks";
import { isPlatformHomeOrganization } from "@/lib/platform-home";
import { getDictionary } from "@/lib/i18n";
import { isValidTimezone } from "@/lib/notifications/org-month";
import { enqueueNotification } from "@/lib/notifications/enqueue";
import { getCanonicalPropertyName } from "@/lib/room-label-normalization";
import { ymdShift } from "@/lib/tokyo-date";
import { zonedInstant, zonedToday } from "@/lib/zoned-date";
import type { Database, Json } from "@/types/database";

/**
 * 자동화 실행기 — 1분 틱 · 지금 보내기 · 정정본이 전부 여기를 지난다.
 *
 * 도메인 계약: docs/product/36-automation-control.md
 *
 * - **받는 곳 × 언어마다 한 통**, 한 통마다 실행 기록 한 줄(`automation_runs`).
 * - 정시 · 이벤트 발송은 `dedupe_key` 로 **먼저 줄을 잡고 나서** 보낸다 — 두 틱이 겹치거나 중간에 죽었다 다시 돌아도
 *   같은 것을 두 번 보내지 않는다(저쪽 취소 · 당일예약 알림은 중복 방지가 없었다).
 * - 실패는 실패 알림으로 모은다(`notifyAutomationFailure`).
 */

type Client = SupabaseClient<Database>;

const TICK_LOCK = "automation_tick";
const TICK_LOCK_TTL_MS = 60_000;

export type RunTrigger = "scheduled" | "retry" | "manual" | "event" | "correction" | "resend";

function hashOf(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 32);
}

// ── 한 통 보내기 + 기록 ─────────────────────────────────────────────────

type Delivery = {
  organizationId: string;
  jobKey: AutomationJobKey;
  destination: AutomationDestination;
  locale: AutomationLocale;
  text: string;
  trigger: RunTrigger;
  targetDate: string | null;
  meta?: Record<string, unknown>;
  dedupeKey?: string | null;
  actorId?: string | null;
  /** Slack 카드(취소 · 당일예약) — 있으면 `text` 대신 이것을 보낸다. `text` 는 실행 기록 원문으로 남는다. */
  slack?: SlackPayload;
};

/** Slack 로 보내는 모양 — `text` = 알림 한 줄, `blocks` = 카드. */
export type SlackPayload = { text: string; blocks: Array<Record<string, unknown>> };

type DeliveryResult = "sent" | "failed" | "duplicate" | "in_flight";

async function deliver(supabase: Client, item: Delivery): Promise<DeliveryResult> {
  const base = {
    actor_id: item.actorId ?? null,
    channel_key: item.destination.channelKey,
    job_key: item.jobKey,
    locale: item.locale,
    message: item.text,
    message_hash: hashOf(item.text),
    // 카드는 meta 에 남겨 실패 재시도가 같은 카드를 다시 보낸다.
    meta: (item.slack ? { ...(item.meta ?? {}), slack: item.slack } : (item.meta ?? {})) as Json,
    organization_id: item.organizationId,
    target_date: item.targetDate,
    trigger: item.trigger,
  };

  // 줄을 먼저 잡는다(`sending` 실패로) → 보낸 뒤 결과로 고친다. 이미 있으면 다른 틱이 처리했거나 아직 보내는 중이다.
  const claimed = await supabase
    .from("automation_runs")
    .insert({ ...base, dedupe_key: item.dedupeKey ?? null, reason: "sending", status: "failed", organization_id: item.organizationId })
    .select("id")
    .single();
  if (claimed.error) {
    if (claimed.error.code === "23505" && item.dedupeKey) {
      // 「보내는 중」으로 남은 줄(함수가 죽었을 수도)을 「이미 보냄」으로 치면 정시 발송이 그 한 통을 빼고 오늘을 끝낸다.
      const holder = await supabase
        .from("automation_runs")
        .select("status")
        .eq("organization_id", item.organizationId)
        .eq("dedupe_key", item.dedupeKey)
        .maybeSingle();
      return claimConflictKind(holder.data?.status);
    }
    console.error("[automation] run claim failed", { code: claimed.error.code, job: item.jobKey });
    return "failed";
  }

  // 받는 곳은 회사별(0-A-2) — 봇 채널 → 회사 웹훅 → Haru 만 env. 다른 회사는 env 로 새지 않는다.
  let sent = item.slack
    ? await postToAutomationChannel(item.organizationId, item.destination.channelKey, item.slack.text, item.slack.blocks)
    : await postToAutomationChannel(item.organizationId, item.destination.channelKey, item.text);
  // 안전망 — Slack 이 카드 모양을 거절하면(웹훅 400 · 봇 invalid_blocks) 같은 알림을 **글 모양으로 바로 다시** 보낸다.
  // 카드 모양 문제로 알림 자체가 안 나가는 일이 없게(2026-10-07 사용자 요구 「문제없이 발송」).
  if (item.slack && !sent.ok && isCardRejection(sent.reason)) {
    console.warn("[automation] card rejected — sending as text", { job: item.jobKey });
    sent = await postToAutomationChannel(item.organizationId, item.destination.channelKey, item.text);
  }
  await supabase
    .from("automation_runs")
    .update(
      sent.ok
        ? { reason: null, status: "sent" }
        : // 실패하면 중복 방지 키를 **놓아 준다** — 안 그러면 재시도가 이 줄에 막혀 「이미 처리됨」이 되고 한 통도 안 나간 채
          // 오늘 일이 끝난다(2026-10-07 디버깅에서 발견). 원래 키는 meta 에 남겨 이벤트 재시도가 그 키로 다시 잡는다.
          (failedRunPatch({
            dedupeKey: item.dedupeKey ?? null,
            meta: { ...(item.meta ?? {}), ...(item.slack ? { slack: item.slack } : {}) },
            reason: sent.reason,
            runId: claimed.data.id,
          }) as Database["public"]["Tables"]["automation_runs"]["Update"]),
    )
    .eq("id", claimed.data.id)
    .eq("organization_id", item.organizationId);
  return sent.ok ? "sent" : "failed";
}

/**
 * 보내는 도중에 함수가 죽으면(시간 초과 · 배포 교체) 줄이 「보내는 중」(`reason = sending`)으로 남아 키를 쥔 채 재시도를 막는다.
 * 틱마다 오래된 것을 「중단됨」 실패로 바꾸고 키를 놓는다 — 정시 발송은 다음 재시도가, 이벤트는 실패분 재시도가 다시 보낸다.
 * 키를 쥐는 발송은 틱(`maxDuration` 60초) 안에서만 일어나므로 5분이 지난 「보내는 중」은 살아 있는 함수의 것일 수 없다.
 */
const STUCK_CLAIM_MS = 5 * 60 * 1000;

async function releaseStuckClaims(supabase: Client, now: Date): Promise<void> {
  const stuck = await supabase
    .from("automation_runs")
    .select("id, dedupe_key, meta")
    .eq("status", "failed")
    .eq("reason", "sending")
    .lt("created_at", new Date(now.getTime() - STUCK_CLAIM_MS).toISOString())
    .limit(100);
  for (const row of stuck.data ?? []) {
    const meta = (row.meta ?? {}) as Record<string, unknown>;
    await supabase
      .from("automation_runs")
      .update(failedRunPatch({ dedupeKey: row.dedupe_key, meta, reason: "interrupted", runId: row.id }) as Database["public"]["Tables"]["automation_runs"]["Update"])
      .eq("id", row.id)
      .eq("reason", "sending");
  }
}

async function recordSkip(
  supabase: Client,
  organizationId: string,
  jobKey: AutomationJobKey,
  input: { trigger: RunTrigger; reason: string; targetDate: string | null; dedupeKey?: string | null; meta?: Record<string, unknown> },
) {
  const inserted = await supabase.from("automation_runs").insert({
    dedupe_key: input.dedupeKey ?? null,
    job_key: jobKey,
    meta: (input.meta ?? {}) as Json,
    organization_id: organizationId,
    reason: input.reason,
    status: "skipped",
    target_date: input.targetDate,
    trigger: input.trigger,
  });
  if (inserted.error && inserted.error.code !== "23505") {
    console.error("[automation] skip record failed", { code: inserted.error.code, job: jobKey });
  }
}

// ── 실패 알림 ────────────────────────────────────────────────────────────

/**
 * 실패 알림(0-I ①) — 알림 엔진의 사건 `system.automation_failed` 로 넣는다. 앱 안 알림(자동화를 관리하는 사람 — 끌 수 없음)과
 * 그 사건을 건 알림 채널이 받는다. **업무 채널로 대신 보내지 않는다.** 같은 내용은 15분 동안 한 번(키 = 내용 지문 + 구간).
 * 채널 글은 보낼 때 구독 언어로 만든다(`notification-channels/event-hooks.ts`) — 여기서는 사실만 넘긴다.
 */
export async function notifyAutomationFailure(
  supabase: Client,
  organizationId: string,
  failure: AutomationFailure,
  now = new Date(),
  /** 하루 한 번만 알릴 때 그 날짜(회사 시간대의 오늘)를 넘긴다 — 없으면 15분 창. */
  oncePerDay: string | null = null,
): Promise<void> {
  const bucket = oncePerDay ?? String(Math.floor(now.getTime() / (15 * 60 * 1000)));
  try {
    await enqueueNotification(supabase, {
      dedupeKey: `failure_alert:${hashOf(JSON.stringify(failure))}:${bucket}`,
      eventKey: "system.automation_failed",
      href: SYSTEM_EVENT_HREF,
      now,
      organizationId,
      payload: { detail: failure as unknown as { [key: string]: Json }, kind: failure.kind },
      sourceId: organizationId,
      sourceType: "automation",
    });
  } catch (error) {
    console.error("[automation] failure alert failed", error instanceof Error ? error.message : error);
  }
}

const SYSTEM_EVENT_HREF = "/admin/ops/automation";

// ── 시스템 경보(2026-10-08) ───────────────────────────────────────────────

/**
 * 시스템 경보 한 건 — 사건 `system.health_alert`. **사건 키당 한 번만**(받는 사람 · 채널마다 `system:<key>` 고유) — 같은 문제를
 * 10분마다 다시 보내지 않는다. 채널을 나중에 걸면 아직 계속되는 문제는 다음 점검에 그 채널로 한 번 나간다.
 */
async function sendSystemAlert(supabase: Client, organizationId: string, alert: HealthAlert, now: Date): Promise<"sent" | "duplicate" | "failed"> {
  const result = await enqueueNotification(supabase, {
    dedupeKey: `system:${alert.key}`,
    eventKey: "system.health_alert",
    href: SYSTEM_EVENT_HREF,
    now,
    organizationId,
    payload: { detail: alert as unknown as { [key: string]: Json }, kind: alert.kind },
    sourceId: organizationId,
    sourceType: "automation",
  });
  // 받는 직원이 없어도 알림 채널로 나갔으면 보낸 것이다.
  if ((result.channelQueued ?? 0) > 0) return "sent";
  if (result.status === "queued") return result.created > 0 ? "sent" : "duplicate";
  return result.status === "failed" ? "failed" : "duplicate";
}

/**
 * 시스템 경보 점검 주기 — 10분 락(`automation_health`)이 비었을 때(2026-12-03 점검). 예전에는 「10분 배수 분」에만 돌아
 * 그 분의 틱이 바쁨 · 실패로 빠지면 다음 10분까지 점검이 없었다. 락은 풀지 않는다 — 만료(약 10분)가 다음 점검 시각이다.
 * pg 함수는 지금처럼 10분 배수 분에 틱을 깨운다(202610080001).
 */
const HEALTH_LOCK = "automation_health";
const HEALTH_LOCK_TTL_MS = 9.5 * 60_000;

async function runHealthChecks(supabase: Client, organizationIds: string[], now: Date): Promise<string> {
  let sent = 0;
  for (const organizationId of organizationIds) {
    try {
      const alerts = await collectHealthAlerts(supabase, organizationId, now);
      for (const alert of alerts) if ((await sendSystemAlert(supabase, organizationId, alert, now)) === "sent") sent += 1;
    } catch (error) {
      console.error("[automation] health check failed", error instanceof Error ? error.message : error);
    }
  }
  return `health:${sent}`;
}

// ── 메시지 만들기(미리보기와 발송이 같은 함수) ───────────────────────────────

export type BuiltMessages = {
  targetDate: string | null;
  byLocale: Partial<Record<AutomationLocale, string>>;
  /** 취소 · 당일예약 카드(언어마다). 없으면 글로 보낸다. */
  slackByLocale?: Partial<Record<AutomationLocale, SlackPayload>>;
  meta: Record<string, unknown>;
};

async function buildDaily(
  supabase: Client,
  organizationId: string,
  job: StoredJob,
  reportDate: string,
  locales: AutomationLocale[],
  previous: DailySnapshot | null,
): Promise<{ built: BuiltMessages; stats: DailyStats }> {
  const [reservations, label, buildingOrder] = await Promise.all([
    loadDailyReportReservations(supabase, organizationId, reportDate, job.timeZone),
    loadPropertyLabeler(supabase, organizationId),
    loadAutomationBuildings(supabase, organizationId, { includeNonOperational: true }),
  ]);
  const stats = computeDailyReportStats(
    {
      buildingOrder,
      canonicalProperty: getCanonicalPropertyName,
      channels: job.settings.channels,
      excludedProperties: job.settings.excludedProperties,
      reportDate,
      reservations,
      timeZone: job.timeZone,
    },
    isPlatformHomeOrganization(organizationId),
  );
  const byLocale: Partial<Record<AutomationLocale, string>> = {};
  for (const locale of locales) {
    const copy = getDictionary(locale).automationMessages;
    byLocale[locale] = buildDailyReportMessage({
      copy,
      locale,
      previous,
      propertyLabel: (name) => automationBuildingLabel(copy, "daily", name, (canonical) => label(canonical, locale)),
      stats,
    });
  }
  return { built: { byLocale, meta: { snapshot: dailySnapshotOf(stats) }, targetDate: reportDate }, stats };
}

async function buildCleaning(
  supabase: Client,
  organizationId: string,
  job: StoredJob,
  targetDate: string,
  locales: AutomationLocale[],
  correction: boolean,
): Promise<{ built: BuiltMessages; model: CleaningListModel }> {
  const [model, label, buildingOrder] = await Promise.all([
    loadCleaningListModel(supabase, organizationId, targetDate, job.settings.excludedProperties),
    loadPropertyLabeler(supabase, organizationId),
    loadAutomationBuildings(supabase, organizationId),
  ]);
  // 청소 배정이 있으면 배정한 이름이 수기 담당자보다 먼저(docs/product/37).
  const names = await loadAssigneesForModel(supabase, organizationId, targetDate, model);
  const byLocale: Partial<Record<AutomationLocale, string>> = {};
  for (const locale of locales) {
    const copy = getDictionary(locale).automationMessages;
    const plainLabel = (name: string) => label(name, locale);
    byLocale[locale] = buildCleaningListMessage({
      buildingOrder,
      copy,
      correction,
      // 오쿠보 줄의 방 자리는 건물 이름 그대로(`*오쿠보A*`), 제목도 같은 이름(2026-11-09 동 표시 뺌).
      model: withLocalizedCodes(model, plainLabel),
      names,
      propertyLabel: (name) => automationBuildingLabel(copy, "cleaning", name, plainLabel),
    });
  }
  return {
    built: {
      byLocale,
      meta: { dataIssues: model.dataIssues ?? [], names: Object.fromEntries(names), structureKey: hashOf(cleaningStructureKey(model)) },
      targetDate,
    },
    model,
  };
}

/** 정시 발송이 다루는 날 — 일일 리포트 = 어제, 청소 명단 = 오늘(회사 시간대 달력). */
export function scheduledTargetDate(jobKey: AutomationJobKey, now: Date, timeZone: string): string {
  const today = zonedToday(timeZone, now);
  return jobKey === "daily_report" ? ymdShift(today, -1) : today;
}

/**
 * 화면 미리보기 — 보내지 않고 만들기만. 일일 리포트 · 청소 명단 모두 날짜로.
 */
export async function buildPreview(
  supabase: Client,
  organizationId: string,
  jobKey: AutomationJobKey,
  input: { date: string; locale: AutomationLocale },
): Promise<{ text: string; targetDate: string | null; sampleId: string | null }> {
  const jobs = await loadJobs(supabase, organizationId);
  const job = jobs[jobKey];
  if (jobKey === "daily_report") {
    const { built } = await buildDaily(supabase, organizationId, job, input.date, [input.locale], null);
    return { sampleId: null, targetDate: input.date, text: built.byLocale[input.locale] ?? "" };
  }
  const { built } = await buildCleaning(supabase, organizationId, job, input.date, [input.locale], false);
  return { sampleId: null, targetDate: input.date, text: built.byLocale[input.locale] ?? "" };
}

// ── 시각형: 정시 · 재시도 · 변동 재전송 · 정정본 · 지금 보내기 ───────────────────

function allLocales(destinations: AutomationDestination[]): AutomationLocale[] {
  return [...new Set(destinations.flatMap((item) => item.locales))];
}

async function sendBuilt(
  supabase: Client,
  organizationId: string,
  jobKey: AutomationJobKey,
  destinations: AutomationDestination[],
  built: BuiltMessages,
  /** `plan` = 받는 곳 × 언어 → 중복 방지 꼬리(`planFollowUpTargets`). 있으면 거기 있는 곳에만 보낸다. */
  input: { trigger: RunTrigger; dedupeSuffix: string | null; plan?: Map<string, string>; actorId?: string | null },
): Promise<{ sent: number; failed: number; inFlight: number }> {
  let sent = 0;
  let failed = 0;
  let inFlight = 0;
  for (const destination of destinations) {
    for (const locale of destination.locales) {
      const text = built.byLocale[locale];
      if (!text) continue;
      const suffix = input.plan ? input.plan.get(targetKey(destination.channelKey, locale)) : input.dedupeSuffix;
      if (input.plan && !suffix) continue;
      const result = await deliver(supabase, {
        actorId: input.actorId,
        dedupeKey: suffix ? `${jobKey}:${built.targetDate}:${suffix}:${destination.channelKey}:${locale}` : null,
        destination,
        jobKey,
        locale,
        meta: built.meta,
        organizationId,
        slack: built.slackByLocale?.[locale],
        targetDate: built.targetDate,
        text,
        trigger: input.trigger,
      });
      if (result === "sent") sent += 1;
      if (result === "failed") failed += 1;
      if (result === "in_flight") inFlight += 1;
    }
  }
  return { failed, inFlight, sent };
}

/** 그날 **보낸** 줄 — 가장 최근 meta(재전송 메시지의 「변동」 기준) · 받는 곳 × 언어마다 마지막 줄(재전송 · 정정본 판정 기준). */
async function lastSentMeta(
  supabase: Client,
  organizationId: string,
  jobKey: AutomationJobKey,
  targetDate: string,
): Promise<{ meta: Record<string, unknown>; byTarget: Map<string, SentRunRow>; resendsToday: number } | null> {
  const result = await supabase
    .from("automation_runs")
    .select("id, actor_id, channel_key, locale, meta, trigger, created_at")
    .eq("organization_id", organizationId)
    .eq("job_key", jobKey)
    .eq("target_date", targetDate)
    .eq("status", "sent")
    .order("created_at", { ascending: false })
    .limit(300);
  const rows = result.data ?? [];
  if (rows.length === 0) return null;
  const resendsToday = countAutoResends(rows);
  const byTarget = latestSentByTarget(
    rows.map((row) => ({ channel_key: row.channel_key, id: row.id, locale: row.locale, meta: (row.meta ?? {}) as Record<string, unknown> })),
  );
  return { byTarget, meta: (rows[0].meta ?? {}) as Record<string, unknown>, resendsToday };
}

function snapshotFrom(meta: Record<string, unknown>): DailySnapshot | null {
  const value = meta.snapshot as Partial<DailySnapshot> | undefined;
  if (!value || typeof value !== "object") return null;
  const n = (x: unknown) => (typeof x === "number" ? x : Number(x) || 0);
  return { mtdNew: n(value.mtdNew), revenue: n(value.revenue), totalCancel: n(value.totalCancel), totalNew: n(value.totalNew) };
}

async function updateJobState(
  supabase: Client,
  organizationId: string,
  jobKey: AutomationJobKey,
  patch: Database["public"]["Tables"]["automation_jobs"]["Update"],
) {
  const result = await supabase.from("automation_jobs").update(patch).eq("organization_id", organizationId).eq("job_key", jobKey);
  if (result.error) console.error("[automation] job state update failed", { code: result.error.code, job: jobKey });
}

async function runScheduledJob(supabase: Client, organizationId: string, job: StoredJob, now: Date): Promise<string> {
  const jobKey = job.jobKey;
  const today = zonedToday(job.timeZone, now);
  const targetDate = scheduledTargetDate(jobKey, now, job.timeZone);
  const destinations = (await loadDestinations(supabase, organizationId))[jobKey];
  // 발송 시각 직후(틱 지연 1분까지)는 정시, 그 뒤는 재시도. 발송 시각은 회사 시간대의 그 순간(일광절약으로 없는 시각이면 그 뒤 처음 오는 시각).
  const trigger: RunTrigger = now.getTime() < zonedInstant(today, job.sendTime, job.timeZone).getTime() + 2 * 60_000 ? "scheduled" : "retry";
  const recheckUntil = job.settings.resend.enabled ? job.settings.resend.until : null;

  if (destinations.length === 0) {
    await recordSkip(supabase, organizationId, jobKey, { dedupeKey: `${jobKey}:${targetDate}:no_destination`, reason: "no_destination", targetDate, trigger });
    await updateJobState(supabase, organizationId, jobKey, {
      last_done_on: today,
      next_wake_at: computeNextWake({ ...job, lastDoneOn: today, recheckUntil: null }, now)?.toISOString() ?? null,
    });
    return "no_destination";
  }

  const gate = await checkReservationGate(supabase, now, organizationId);
  if (!gate.ok) {
    const giveUp = isPastRetryDeadline(job, now);
    await recordSkip(supabase, organizationId, jobKey, {
      dedupeKey: `${jobKey}:${targetDate}:gate:${giveUp ? "final" : "first"}`,
      meta: { ageMinutes: gate.ageMinutes, lastSyncAt: gate.lastSyncAt },
      reason: "gate_stale",
      targetDate,
      trigger,
    });
    if (giveUp) {
      await notifyAutomationFailure(supabase, organizationId, { date: targetDate, jobKey, kind: "gate_stale", lastSyncAt: gate.lastSyncAt }, now);
      await updateJobState(supabase, organizationId, jobKey, {
        last_done_on: today,
        next_wake_at: computeNextWake({ ...job, lastDoneOn: today, recheckUntil: null }, now)?.toISOString() ?? null,
      });
      return "gate_final";
    }
    await updateJobState(supabase, organizationId, jobKey, {
      next_wake_at: computeNextWake({ ...job, recheckUntil: null }, now, { retryAfterFailure: true })?.toISOString() ?? null,
    });
    return "gate_wait";
  }

  const locales = allLocales(destinations);
  const built =
    jobKey === "daily_report"
      ? (await buildDaily(supabase, organizationId, job, targetDate, locales, null)).built
      : (await buildCleaning(supabase, organizationId, job, targetDate, locales, false)).built;
  const result = await sendBuilt(supabase, organizationId, jobKey, destinations, built, { dedupeSuffix: "scheduled", trigger });
  // 청소 명단 — 필수 정보가 빠진 예약이 있으면 명단 끝 경고와 별도로 관리자에게도 알린다(정시 발송 한 번만).
  const issues = (built.meta.dataIssues as Array<{ code: string; bookingId: string }> | undefined) ?? [];
  if (jobKey === "cleaning_list" && issues.length > 0 && result.sent > 0) {
    await notifyAutomationFailure(supabase, organizationId, { date: targetDate, issues, kind: "data_issue" }, now);
  }

  const { alert, done } = scheduledOutcome({ failed: result.failed, inFlight: result.inFlight, pastDeadline: isPastRetryDeadline(job, now) });
  if (alert === "send_failed") {
    await notifyAutomationFailure(supabase, organizationId, { date: targetDate, failed: result.failed, jobKey, kind: "send_failed", sent: result.sent }, now);
  } else if (alert === "result_unknown") {
    await notifyAutomationFailure(supabase, organizationId, { date: targetDate, jobKey, kind: "result_unknown", sent: result.sent, unknown: result.inFlight }, now);
  }
  await updateJobState(supabase, organizationId, jobKey, {
    ...(done ? { last_done_on: today } : {}),
    next_wake_at:
      computeNextWake({ ...job, lastDoneOn: done ? today : job.lastDoneOn, recheckEveryMinutes: job.settings.resend.debounceMinutes, recheckUntil }, now, { retryAfterFailure: !done })?.toISOString() ?? null,
  });
  return done ? "sent" : "retry";
}

/** 보낸 뒤 확인 — 일일 리포트는 숫자가 바뀌면 변동 재전송, 청소 명단은 예약이 바뀌면 정정본. */
async function recheckJob(supabase: Client, organizationId: string, job: StoredJob, now: Date): Promise<string> {
  const jobKey = job.jobKey;
  const targetDate = scheduledTargetDate(jobKey, now, job.timeZone);
  const resend = job.settings.resend;
  const next = () =>
    updateJobState(supabase, organizationId, jobKey, {
      next_wake_at: computeNextWake({ ...job, recheckEveryMinutes: resend.debounceMinutes, recheckUntil: resend.enabled ? resend.until : null }, now)?.toISOString() ?? null,
    });
  if (!resend.enabled) {
    await next();
    return "recheck_off";
  }
  const last = await lastSentMeta(supabase, organizationId, jobKey, targetDate);
  if (!last || last.resendsToday >= resend.maxPerDay) {
    await next();
    return last ? "resend_limit" : "nothing_sent";
  }
  const destinations = (await loadDestinations(supabase, organizationId))[jobKey];
  if (destinations.length === 0) {
    await next();
    return "no_destination";
  }
  const locales = allLocales(destinations);
  const targets = destinations.flatMap((destination) => destination.locales.map((locale) => ({ channelKey: destination.channelKey, locale })));

  if (jobKey === "daily_report") {
    const previous = snapshotFrom(last.meta);
    const { built, stats } = await buildDaily(supabase, organizationId, job, targetDate, locales, previous);
    const current = dailySnapshotOf(stats);
    const plan = planFollowUpTargets({
      differs: (meta) => {
        const sent = snapshotFrom(meta);
        return sent !== null && !sameSnapshot(sent, current);
      },
      fingerprint: hashOf(JSON.stringify(current)).slice(0, 12),
      latest: last.byTarget,
      prefix: "resend",
      targets,
    });
    if (plan.size === 0) {
      await next();
      return "unchanged";
    }
    await sendBuilt(supabase, organizationId, jobKey, destinations, built, { dedupeSuffix: null, plan, trigger: "resend" });
    await next();
    return "resent";
  }

  const { built } = await buildCleaning(supabase, organizationId, job, targetDate, locales, true);
  const structureKey = String(built.meta.structureKey);
  // 「마지막으로 보낸 내용과 다른가」 — 받는 곳 × 언어마다(한 곳만 못 받았으면 그곳만 다시).
  const plan = planFollowUpTargets({
    differs: (meta) => meta.structureKey !== structureKey,
    fingerprint: structureKey.slice(0, 12),
    latest: last.byTarget,
    prefix: "correction",
    targets,
  });
  if (plan.size === 0) {
    await next();
    return "unchanged";
  }
  // 묶어 보내기 — 바뀐 명단이 **한 번 더 확인할 때까지(확인 간격) 그대로면** 보낸다. 예약이 연달아 바뀌는 동안
  // 정정본을 여러 통 보내지 않고 한 통으로 모은다(2026-10-07 결정 — 하루 횟수 상한 대신).
  const pending = await supabase
    .from("automation_runs")
    .select("meta")
    .eq("organization_id", organizationId)
    .eq("job_key", jobKey)
    .eq("target_date", targetDate)
    .eq("status", "skipped")
    .eq("reason", "correction_pending")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const pendingKey = (pending.data?.meta as { structureKey?: string } | null)?.structureKey ?? null;
  if (pendingKey !== structureKey) {
    await recordSkip(supabase, organizationId, jobKey, {
      // 중복 방지 키 없음 — A → B → A 로 되돌아가도 A 를 다시 「대기」로 적어야 한다.
      dedupeKey: null,
      meta: { structureKey },
      reason: "correction_pending",
      targetDate,
      trigger: "correction",
    });
    await next();
    return "correction_pending";
  }
  await sendBuilt(supabase, organizationId, jobKey, destinations, built, { dedupeSuffix: null, plan, trigger: "correction" });
  await next();
  return "corrected";
}

/** 「지금 보내기」 · 「정정본 보내기」 — 발송 토글과 상관없이, 사람이 누른 그 자리에서. */
export async function sendJobNow(
  supabase: Client,
  organizationId: string,
  jobKey: AutomationJobKey,
  input: { actorId: string; date: string; correction?: boolean },
  now = new Date(),
): Promise<{ sent: number; failed: number; reason?: "no_destination" }> {
  const [jobs, destinationsByJob] = await Promise.all([loadJobs(supabase, organizationId), loadDestinations(supabase, organizationId)]);
  const job = jobs[jobKey];
  const destinations = destinationsByJob[jobKey];
  if (destinations.length === 0) return { failed: 0, reason: "no_destination", sent: 0 };
  const locales = allLocales(destinations);

  const built =
    jobKey === "daily_report"
      ? (await buildDaily(supabase, organizationId, job, input.date, locales, null)).built
      : (await buildCleaning(supabase, organizationId, job, input.date, locales, !!input.correction)).built;
  const trigger = input.correction ? "correction" : "manual";
  // 30초 구간 + 내용 지문 키 — 같은 내용 두 번 누름은 한 통, 고친 내용은 나간다(2026-12-03 점검 4e). 실패한 통은 키를 놓는다.
  const contentKey = hashOf(JSON.stringify(built.byLocale)).slice(0, 12);
  return sendBuilt(supabase, organizationId, jobKey, destinations, built, {
    actorId: input.actorId,
    dedupeSuffix: manualDedupeSuffix(trigger, now, contentKey),
    trigger,
  });
}

// ── 1분 틱 ────────────────────────────────────────────────────────────────

export type TickSummary = { status: "busy" | "done"; results: Array<{ organizationId: string; jobKey: string; result: string }> };

export async function runAutomationTick(supabase: Client, now = new Date()): Promise<TickSummary> {
  const lock = await acquireBeds24Lock(supabase, TICK_LOCK, "automation-tick", TICK_LOCK_TTL_MS);
  if (!lock.acquired) return { results: [], status: "busy" };
  const results: TickSummary["results"] = [];
  try {
    await releaseStuckClaims(supabase, now);
    const rows = await supabase.from("automation_jobs").select("*").eq("enabled", true);
    if (rows.error) throw new Error(rows.error.message);
    // 활성 회사만 — 멈춘(suspended) · 보관(archived) 회사의 켜 둔 자동화는 돌리지 않는다(2026-12-03 점검).
    const candidateOrgs = [...new Set((rows.data ?? []).map((row) => row.organization_id))];
    const active = candidateOrgs.length
      ? await supabase.from("organizations").select("id, timezone").in("id", candidateOrgs).eq("status", "active")
      : { data: [], error: null };
    if (active.error) throw new Error(active.error.message);
    const activeOrgs = new Set((active.data ?? []).map((row) => row.id));
    // 회사 시간대는 회사마다 한 번만 읽는다 — 발송 시각 · 「오늘」 · 재시도 창이 전부 이 달력이다. 기본 시간대는 없다.
    const orgTimeZone = new Map((active.data ?? []).map((row) => [row.id, row.timezone]));
    const jobRows = (rows.data ?? []).filter((row) => activeOrgs.has(row.organization_id));
    const organizationIds = candidateOrgs.filter((id) => activeOrgs.has(id));
    if (organizationIds.length > 0 && (await acquireBeds24Lock(supabase, HEALTH_LOCK, "automation-tick", HEALTH_LOCK_TTL_MS)).acquired) {
      results.push({ jobKey: "system_health", organizationId: organizationIds.join(","), result: await runHealthChecks(supabase, organizationIds, now) });
    }
    for (const row of jobRows) {
      const organizationId = row.organization_id;
      // 취소 · 당일 예약 · 실패 알림은 알림 채널이 맡는다(0-I ①) — 예전 사건형 줄은 켜져 있어도 건너뛴다.
      if (!isAutomationJobKey(row.job_key)) {
        results.push({ jobKey: row.job_key, organizationId, result: "channel_event" });
        continue;
      }
      const timeZone = orgTimeZone.get(organizationId);
      if (!isValidTimezone(timeZone)) {
        // 시간대를 읽지 못한 회사는 보내지 않는다(추측한 시각에 내보내지 않는다) — 다른 회사 설정 읽기와 같은 규칙.
        console.error("[automation] organization timezone missing", { job: row.job_key });
        results.push({ jobKey: row.job_key, organizationId, result: "no_timezone" });
        continue;
      }
      let job = toStoredJob(row, timeZone);
      try {
        let result = "skip";
        // 저장된 「다음에 깰 시각」을 지금 회사 시간대로 맞춘다 — 회사 시간대를 바꾼 뒤 첫 틱에서 고쳐진다(바꾸는 쪽에는 훅이 없다).
        const stale = staleNextWake(
          { ...job, recheckEveryMinutes: job.settings.resend.debounceMinutes, recheckUntil: job.settings.resend.enabled ? job.settings.resend.until : null },
          now,
        );
        if (stale) {
          const nextWakeAt = stale.nextWakeAt?.toISOString() ?? null;
          await updateJobState(supabase, organizationId, job.jobKey, { next_wake_at: nextWakeAt });
          job = { ...job, nextWakeAt };
        }
        if (isScheduledSendDueNow(job, now)) {
          result = await runScheduledJob(supabase, organizationId, job, now);
        } else if (job.nextWakeAt && Date.parse(job.nextWakeAt) <= now.getTime()) {
          result =
            job.lastDoneOn === zonedToday(job.timeZone, now)
              ? await recheckJob(supabase, organizationId, job, now)
              : "rescheduled";
          if (result === "rescheduled") {
            // 마지막 재시도 분들을 틱이 바빠 놓쳤으면 조용히 내일로 넘기지 않고 하루 한 번 알린다(2026-12-03 점검 5).
            if (missedSendWindow(job, now)) {
              await notifyAutomationFailure(supabase, organizationId, { date: zonedToday(job.timeZone, now), jobKey: job.jobKey, kind: "not_sent" }, now, zonedToday(job.timeZone, now));
            }
            await updateJobState(supabase, organizationId, job.jobKey, {
              next_wake_at:
                computeNextWake({ ...job, recheckEveryMinutes: job.settings.resend.debounceMinutes, recheckUntil: job.settings.resend.enabled ? job.settings.resend.until : null }, now)?.toISOString() ?? null,
            });
          }
        }
        results.push({ jobKey: job.jobKey, organizationId, result });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error("[automation] job failed", { job: job.jobKey, message });
        results.push({ jobKey: job.jobKey, organizationId, result: "error" });
        // Slack 에는 DB · 내부 오류 원문을 싣지 않는다(표 이름 · 제약 이름이 샌다) — 원문은 서버 로그에만.
        await notifyAutomationFailure(supabase, organizationId, { error: "", jobKey: job.jobKey, kind: "error" }, now);
        await updateJobState(supabase, organizationId, job.jobKey, {
          next_wake_at: computeNextWake({ ...job, recheckUntil: null }, now, { retryAfterFailure: true })?.toISOString() ?? null,
        });
      }
    }
  } finally {
    await releaseBeds24Lock(supabase, TICK_LOCK, lock.lockId);
  }
  return { results, status: "done" };
}
