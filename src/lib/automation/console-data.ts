import "server-only";

import { hasOpsAlertRoute, listAutomationChannels, type AutomationChannel } from "@/lib/automation/channels";
import { checkReservationGate, loadDestinations, loadJobs, loadPropertyLabeler, loadAutomationBuildings } from "@/lib/automation/data";
import {
  AUTOMATION_JOB_KEYS,
  AUTOMATION_JOB_KIND,
  type AutomationDestination,
  type AutomationJobKey,
  type AutomationJobKind,
  type AutomationSettings,
} from "@/lib/automation/jobs";
import { getBeds24CreditDetail } from "@/lib/beds24/credit-usage-read";
import type { Beds24CreditDetail } from "@/lib/beds24/credit-usage-types";
import type { Locale } from "@/lib/i18n";
import type { AppSession } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { tokyoToday, ymdShift } from "@/lib/tokyo-date";
import { isPlatformHomeOrganization } from "@/lib/platform-home";

/**
 * 자동화 관제실 화면 데이터 — `/admin/ops/automation`.
 *
 * 도메인 계약: docs/product/36-automation-control.md
 *
 * **호출부가 `ops_admin.access` 를 먼저 확인한다.** service-role 로 읽으므로 조직을 직접 건다.
 */

export type AutomationRunView = {
  id: string;
  createdAt: string;
  targetDate: string | null;
  channelKey: string | null;
  locale: string | null;
  trigger: string;
  status: "sent" | "skipped" | "failed";
  reason: string | null;
};

export type AutomationLogView = {
  id: string;
  createdAt: string;
  actorName: string | null;
  changes: Record<string, { before: unknown; after: unknown }>;
};

export type AutomationJobView = {
  jobKey: AutomationJobKey;
  kind: AutomationJobKind;
  enabled: boolean;
  sendTime: string;
  retryUntil: string;
  weekdays: number[];
  settings: AutomationSettings;
  nextWakeAt: string | null;
  /** 오늘 정시 발송을 끝낸 도쿄 날짜 — 켜기 · 저장 전 「지금 바로 나감」 경고에 쓴다. */
  lastDoneOn: string | null;
  destinations: AutomationDestination[];
  /** 설정 줄 버전(`automation_jobs.updated_at`, 저장한 적 없으면 null) — 화면 초안이 「내 저장 전 / 뒤」 그림을 가른다. */
  version: string | null;
  runs: AutomationRunView[];
  logs: AutomationLogView[];
};

export type AutomationPageData = {
  canManage: boolean;
  today: string;
  yesterday: string;
  jobs: AutomationJobView[];
  channels: AutomationChannel[];
  gate: { ok: boolean; ageMinutes: number | null };
  opsAlertConfigured: boolean;
  /** 이 회사가 환경변수 Slack 채널을 쓸 수 있나 — 「Vercel 환경변수로 채널 추가」 안내는 이때만(다른 회사엔 의미 없는 운영자 안내). */
  envChannelsAllowed: boolean;
  buildings: Array<{ name: string; label: string }>;
  /** Beds24 크레딧 칸 첫 값(「오늘」). 읽기 실패면 null — 화면이 오류 칸을 보인다. */
  credit: Beds24CreditDetail | null;
  /** 서버가 이 화면을 그린 시각(ms) — 크레딧 카운트다운의 첫 그림을 서버 · 브라우저가 같게. */
  renderedAt: number;
};

/** 관제실에서 크레딧 칸을 뺀 부분 — 크레딧은 칸이 스스로 다시 읽는다. 실시간 갱신(`loadAutomationLive`)이 이것만 다시 읽는다. */
export type AutomationLiveData = Omit<AutomationPageData, "credit" | "renderedAt">;

export async function getAutomationPageData(session: AppSession, locale: Locale): Promise<AutomationPageData> {
  const renderedAt = Date.now();
  const [live, credit] = await Promise.all([
    getAutomationLiveData(session, locale),
    // 우리 DB 의 호출 기록만 읽는다(Beds24 를 부르지 않는다). 실패해도 관제실은 연다.
    getBeds24CreditDetail(session.organization.id, "today").catch(() => null),
  ]);
  return { ...live, credit, renderedAt };
}

/** 우리 DB 만 읽는다(Beds24 · Slack 등 바깥 호출 없음) — 쿼리 7번(+ Slack 받는 곳 읽기)(+ 설정 기록을 쓴 사람이 있으면 이름 1번). */
export async function getAutomationLiveData(session: AppSession, locale: Locale): Promise<AutomationLiveData> {
  const supabase = getSupabaseServiceClient();
  const organizationId = session.organization.id;
  const now = new Date();
  const [jobs, destinations, runs, logs, gate, labeler, buildingNames, channels, opsAlertRoute] = await Promise.all([
    loadJobs(supabase, organizationId),
    loadDestinations(supabase, organizationId),
    supabase
      .from("automation_runs")
      .select("id, job_key, created_at, target_date, channel_key, locale, trigger, status, reason")
      .eq("organization_id", organizationId)
      .order("created_at", { ascending: false })
      .limit(300),
    supabase
      .from("automation_setting_logs")
      .select("id, job_key, created_at, actor_id, changes")
      .eq("organization_id", organizationId)
      .order("created_at", { ascending: false })
      .limit(100),
    checkReservationGate(supabase, now, organizationId),
    loadPropertyLabeler(supabase, organizationId),
    loadAutomationBuildings(supabase, organizationId, { includeNonOperational: true }),
    // 받는 곳 이름 목록 · 운영 경보 자리 — 회사별(봇 채널 · 회사 웹훅, Haru 만 env). 바깥 호출 없음(DB · Vault 읽기만).
    listAutomationChannels(organizationId),
    hasOpsAlertRoute(organizationId),
  ]);

  const actorIds = [...new Set((logs.data ?? []).map((row) => row.actor_id).filter((id): id is string => !!id))];
  const actors = actorIds.length
    ? await supabase.from("profiles").select("id, name").in("id", actorIds)
    : { data: [] as Array<{ id: string; name: string }> };
  const actorName = new Map((actors.data ?? []).map((row) => [row.id, row.name]));

  const runsByJob = new Map<string, AutomationRunView[]>();
  for (const row of runs.data ?? []) {
    const list = runsByJob.get(row.job_key) ?? [];
    if (list.length >= 60) continue;
    list.push({
      channelKey: row.channel_key,
      createdAt: row.created_at,
      id: row.id,
      locale: row.locale,
      reason: row.reason,
      status: row.status as AutomationRunView["status"],
      targetDate: row.target_date,
      trigger: row.trigger,
    });
    runsByJob.set(row.job_key, list);
  }
  const logsByJob = new Map<string, AutomationLogView[]>();
  for (const row of logs.data ?? []) {
    const list = logsByJob.get(row.job_key) ?? [];
    if (list.length >= 10) continue;
    list.push({
      actorName: row.actor_id ? (actorName.get(row.actor_id) ?? null) : null,
      changes: (row.changes ?? {}) as AutomationLogView["changes"],
      createdAt: row.created_at,
      id: row.id,
    });
    logsByJob.set(row.job_key, list);
  }

  const today = tokyoToday();
  return {
    buildings: buildingNames.map((name) => ({ label: labeler(name, locale), name })),
    canManage: session.capabilities.includes("automation.manage"),
    channels,
    envChannelsAllowed: isPlatformHomeOrganization(organizationId),
    gate: { ageMinutes: gate.ageMinutes, ok: gate.ok },
    jobs: AUTOMATION_JOB_KEYS.map((jobKey) => {
      const job = jobs[jobKey];
      return {
        destinations: destinations[jobKey],
        enabled: job.enabled,
        jobKey,
        kind: AUTOMATION_JOB_KIND[jobKey],
        lastDoneOn: job.lastDoneOn,
        logs: logsByJob.get(jobKey) ?? [],
        nextWakeAt: job.nextWakeAt,
        retryUntil: job.retryUntil,
        runs: runsByJob.get(jobKey) ?? [],
        sendTime: job.sendTime,
        settings: job.settings,
        version: job.updatedAt,
        weekdays: job.weekdays,
      };
    }),
    // 실패 알림이 어디로든 갈 수 있나 — 「실패 알림」 자동화가 켜져 있고 받는 곳이 있거나, 그 회사의 운영 경보 자리(ops_alert)가 있으면.
    opsAlertConfigured: (jobs.failure_alert.enabled && destinations.failure_alert.length > 0) || opsAlertRoute,
    today,
    yesterday: ymdShift(today, -1),
  };
}
