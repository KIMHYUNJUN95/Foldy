/**
 * 연결 · 자동화 · AI 설정 보기(Y5-9a) — 도구가 받는 모양. 문서 51c 「Y5-9a 에서 정한 세부」.
 * 비밀값 · 주소 · 주소 끝자리 · 계정 번호 · 사람 이름 칸은 여기에 없다 — 없는 칸은 넘어갈 수 없다.
 * 시각은 모두 회사 시간대의 현지 시각 + 시차(`2026-12-24T22:05-08:00`).
 */
import type { AiSettingsStatus, AiUsageCounts } from "@/lib/ai/ai-settings-model";
import type { AutoReplyMode, AutoReplyStopReason, AutoReplyTopicState } from "@/lib/ai/auto-reply-types";
import type { AutomationJobKey } from "@/lib/automation/jobs";
import type { ChannelConditions } from "@/lib/notification-channels/model";
import type { AppSession } from "@/lib/session";
import type { YuraSurface } from "./types";

type NoPermission = { error: "no_permission"; ok: false };

/** 마지막 문제 — 까닭은 아는 종류만(모르는 코드는 `other`). `solved` = 그 뒤에 정상으로 된 적이 있다. */
export type YuraLinkProblem = { at: string; kind: string; solved: boolean };
export type YuraLinkState = "connected" | "off" | "reconnect";

export type YuraIntegrationStatus =
  | NoPermission
  | {
      ok: true;
      booking: {
        /** 화면의 상태 낱말 그대로. */
        state: YuraLinkState;
        /** 화면에는 「연결 안 됨」이지만 플랫폼이 준비한 연결로 예약이 들어오는 회사. */
        runsOnPlatformLink: boolean;
        guestMessagesUseBookingLink: boolean;
        links: { use: "guest_messages" | "reservations"; state: YuraLinkState; connectedAt: string | null; lastProblem: YuraLinkProblem | null; lastSuccessAt: string | null }[];
        /** 예약 연결이 없으면 null. */
        liveUpdates: { lastSignalAt: string | null; setUp: boolean } | null;
      };
      /** `unreadable` = 메신저 쪽만 읽지 못했다(없는 것이 아니다). */
      messengers: "unreadable" | { service: string; name: string; state: YuraLinkState; connectedAt: string | null; lastProblem: YuraLinkProblem | null; lastSuccessAt: string | null; missingPermissions: number }[];
      timeZone: string;
    };

export const YURA_CHANNEL_STATES = ["on", "failing", "needs_channel", "reconnect", "off", "paused", "paused_auto", "unknown"] as const;
export type YuraChannelState = (typeof YURA_CHANNEL_STATES)[number];
export type YuraChannelEvent = { title: string; buildings: "all" | "none_left" | string[]; language: string; onlyWhen: ChannelConditions | null };
export type YuraNotificationChannels =
  | NoPermission
  | {
      ok: true;
      channels: { service: string; name: string; state: YuraChannelState; bookingDetails: boolean; events: YuraChannelEvent[]; lastProblem: YuraLinkProblem | null; lastSentAt: string | null }[];
      companyLanguage: string;
      currencyCode: string;
      /** 만들다 만 웹훅 — 화면에도 나오지 않는다. */
      unfinished: number;
      timeZone: string;
    };

export type YuraWebhookStatus =
  | NoPermission
  | {
      ok: true;
      from: string;
      to: string;
      /** 하루 한도를 넘어 오늘 보내지 않은 수(회사 전체). */
      rejectedToday: number;
      timeZone: string;
      webhooks: {
        name: string;
        /** 등록 도메인만(`….example.com`). */
        host: string;
        state: "on" | "paused" | "paused_auto";
        pausedReason: "address_gone" | "failing_3_days" | "by_person" | null;
        pausedAt: string | null;
        failingSince: string | null;
        lastSuccessAt: string | null;
        lastFailure: YuraLinkProblem | null;
        last7Days: { failed: number; failureKinds: Record<string, number>; failureKindsCapped: boolean; total: number; waitingRetry: number };
      }[];
    };

export const YURA_RUN_RESULTS = ["sent", "failed", "skipped", "in_progress"] as const;
export type YuraRunResult = (typeof YURA_RUN_RESULTS)[number];
export type YuraAutomationRun = { at: string; forDate: string | null; job: AutomationJobKey; language: string | null; reason: string | null; receiver: string | null; result: YuraRunResult; trigger: string };
export type YuraAutomationArgs = { from?: string; job?: AutomationJobKey; to?: string };
export type YuraAutomationStatus =
  | NoPermission
  | {
      ok: true;
      /** `needsReconnect` = 연결에 문제가 있어 다시 연결해야 한다(동기화는 시도되므로 자료는 아직 새것일 수 있다). */
      bookingData: { lastSyncAt: string | null; needsReconnect: boolean; state: "fresh" | "not_connected" | "reconnect" | "stale" };
      from: string;
      jobs: {
        job: AutomationJobKey;
        on: boolean;
        sendTime: string;
        /** ISO 요일 1 = 월 … 7 = 일. */
        weekdays: number[];
        retryUntil: string;
        resendsOnChange: boolean;
        nextSendAt: string | null;
        /** 지금이 보내는 시간대다(아직 못 보냈고 곧 보내거나 다시 해 본다). */
        dueNow: boolean;
        /** 마지막으로 실제로 보낸 시각(기간과 상관없이). */
        lastSentAt: string | null;
        receivers: { languages: string[]; name: string }[];
        results: Record<YuraRunResult, number>;
        reasons: { count: number; reason: string; result: YuraRunResult }[];
      }[];
      runs: YuraAutomationRun[];
      runsOmitted: number;
      timeZone: string;
      to: string;
      today: string;
    };

export const YURA_USAGE_RANGES = ["now", "last_hour", "today", "last_7_days"] as const;
export type YuraUsageRange = (typeof YURA_USAGE_RANGES)[number];
export type YuraConnectionUsage =
  | NoPermission
  | { connected: false; ok: true; state: "not_connected" | "reconnect" }
  | {
      ok: true;
      connected: true;
      byFeature: { credits: number; feature: string }[];
      bySource: { automatic: number; outside: number; staff: number };
      limit: number;
      needsReconnect: boolean;
      pausedUntil: string | null;
      pausesToday: number;
      recordedAt: string | null;
      refillsAt: string | null;
      remaining: number | null;
      since: string;
      state: "ok" | "stop" | "unknown" | "warn";
      total: number;
    };

export type YuraConsentState = "agreed" | "none" | "old_version" | "withdrawn";
export type YuraPastImport = { candidates: number; finishedAt: string | null; from: string; processed: number; startedAt: string | null; status: string; stoppedBy: string | null; to: string; total: number };
export type YuraAiSettings =
  | NoPermission
  | {
      ok: true;
      consents: { autoSendTerms: YuraConsentState; overseasProcessing: YuraConsentState; pastConversationUse: YuraConsentState };
      /** 화면이 없는 쪽(모바일)이면 undefined, 한 적이 없으면 null, 이 칸만 읽지 못했으면 `unreadable`. */
      pastImport?: YuraPastImport | "unreadable" | null;
      pausedAt: string | null;
      setupCompletedAt: string | null;
      setupStep: number;
      /** 화면의 상태 고르기(`aiSettingsStatus`) 그대로. */
      status: AiSettingsStatus;
      timeZone: string;
      usage: { counts: AiUsageCounts; month: string; percentOfLimit: number | null };
    };

export const YURA_AUTO_SEND_BLOCKS = ["ai_off", "not_started", "paused", "monthly_limit_reached", "sending_switched_off", "auto_send_terms_not_agreed", "no_topic_set_to_auto", "no_building_on"] as const;
export type YuraAutoSendBlock = (typeof YURA_AUTO_SEND_BLOCKS)[number];
export type YuraAutoReplyStatus =
  | NoPermission
  | {
      ok: true;
      state: "ai_off" | "not_started" | "on" | "paused";
      startedAt: string | null;
      pausedAt: string | null;
      /** AI 가 스스로 고객에게 보내지 않는 까닭 — 비어 있으면 보낸다(시간 · 조건이 맞을 때). */
      notSendingBecause: YuraAutoSendBlock[];
      buildings: { off: string[]; on: string[] };
      channels: string[];
      hours: "always" | "weekly";
      stages: string[];
      thresholds: { maxReaskPct: number; minMatchPct: number; minSamples: number };
      timeZone: string;
      today: { answered: number; handedOff: number };
      topics: { matchPct: number | null; mode: AutoReplyMode; name: string; reaskPct: number | null; samples: number; state: AutoReplyTopicState; stopped: { at: string; reason: AutoReplyStopReason } | null }[];
      waiting: { sendsByItself: number; staffCheck: number };
      waitMinutes: number;
    };

export type YuraConnectionsLoaders = {
  automationStatus(session: AppSession, args: YuraAutomationArgs): Promise<YuraAutomationStatus>;
  connectionUsage(session: AppSession, range: YuraUsageRange): Promise<YuraConnectionUsage>;
  integrationStatus(session: AppSession): Promise<YuraIntegrationStatus>;
  notificationChannels(session: AppSession): Promise<YuraNotificationChannels>;
  webhookStatus(session: AppSession): Promise<YuraWebhookStatus>;
};
export type YuraAiStatusLoaders = {
  aiSettingsStatus(session: AppSession, surface: YuraSurface): Promise<YuraAiSettings>;
  autoReplyStatus(session: AppSession): Promise<YuraAutoReplyStatus>;
};
