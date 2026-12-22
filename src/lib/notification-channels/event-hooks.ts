import "server-only";

/**
 * 사건별 채널 덧붙임(0-I ①) — 제목 아래 줄 · 보낼 때 아직 보낼 이유가 있는지.
 * 없는 사건은 제목(고정 문구) + 장소 줄(건물 · 방 코드 · 날짜)만 나간다. 손님 글 · 이름은 어디에도 넣지 않는다.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { buildFailureAlertText, buildHealthAlertText, type AutomationFailure } from "@/lib/automation/messages";
import type { HealthAlert } from "@/lib/automation/health";
import type { Dictionary } from "@/lib/i18n";

type Service = SupabaseClient<Database>;
type Payload = Record<string, unknown>;

export type ChannelEventHook = {
  /** 제목 아래 줄 — 고정 문구 · 코드 라벨만. `today` = 회사 시간대의 오늘(YYYY-MM-DD) · `timeZone` = 회사 시간대(글 안의 시각을 이 벽시계로 적는다). */
  detail?: (payload: Payload, dictionary: Dictionary, context: { today: string; timeZone: string }) => string | null;
  /** 보낼 때 출처가 아직 열려 있는지. false → 건너뜀. 읽기 오류는 던진다(다시 시도). */
  stillRelevant?: (service: Service, organizationId: string, payload: Payload, sourceId: string | null) => Promise<boolean>;
};

const record = (value: unknown): Payload | null =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Payload) : null;

/**
 * 자동화가 만든 글의 맨 윗줄만 — 종류별 고정 제목(자동화 이름 · 숫자 같은 코드 라벨까지).
 * 아랫줄에는 오류 원문 · 「지금 보내기」를 누른 직원 이름이 들어갈 수 있어 채널로 내보내지 않는다(자세한 것은 대시보드 링크).
 */
function systemDetail(build: () => string): string | null {
  try {
    return build().split("\n")[0]?.trim() || null;
  } catch {
    return null;
  }
}

const str = (value: unknown): value is string => typeof value === "string";
const num = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const strOrNull = (value: unknown): value is string | null => value === null || str(value);
const numOrNull = (value: unknown): value is number | null => value === null || num(value);
const jobKey = (value: unknown): boolean => value === "daily_report" || value === "cleaning_list";

/** 대기열 payload 는 jsonb 라 모양을 믿지 않는다 — 글을 만들기 전에 종류별 칸을 확인한다. */
function isAutomationFailure(value: Payload): value is AutomationFailure {
  switch (value.kind) {
    case "send_failed":
      return jobKey(value.jobKey) && strOrNull(value.date) && num(value.sent) && num(value.failed);
    case "result_unknown":
      return jobKey(value.jobKey) && str(value.date) && num(value.sent) && num(value.unknown);
    case "not_sent":
      return jobKey(value.jobKey) && str(value.date);
    case "gate_stale":
      return jobKey(value.jobKey) && str(value.date) && strOrNull(value.lastSyncAt);
    case "error":
      return jobKey(value.jobKey) && str(value.error);
    case "data_issue":
      return str(value.date) && Array.isArray(value.issues) && value.issues.every((item) => record(item) !== null);
    default:
      return false;
  }
}

function isHealthAlert(value: Payload): value is HealthAlert {
  if (!str(value.key)) return false;
  switch (value.kind) {
    case "webhook_silent":
      return str(value.lastAt) && num(value.hours);
    case "reconcile_stale":
      return strOrNull(value.lastAt) && numOrNull(value.hours);
    case "reconcile_failed":
      return str(value.at) && str(value.error);
    case "price_failed":
      return str(value.at) && str(value.requestedBy) && num(value.failedRooms) && str(value.error);
    case "price_stuck":
      return str(value.at) && num(value.minutes) && str(value.status);
    case "reviews_stale":
      return str(value.lastAt) && num(value.days);
    default:
      return false;
  }
}

export const CHANNEL_EVENT_HOOKS: Readonly<Record<string, ChannelEventHook>> = {
  "guest_message.ai_handoff": {
    detail: (payload, dictionary) => {
      const reasons = dictionary.handoffs.reasons as Record<string, string>;
      const code = typeof payload.reasonCode === "string" ? payload.reasonCode : "";
      return dictionary.notificationSlack.reason.replace("{reason}", reasons[code] ?? dictionary.handoffs.reasons.other);
    },
    // 누가 맡았거나 닫혔으면 채널에 「넘긴 일」을 올리지 않는다.
    stillRelevant: async (service, organizationId, payload, sourceId) => {
      const handoffId = typeof payload.handoffId === "string" ? payload.handoffId : sourceId;
      if (!handoffId) return false;
      const res = await service
        .from("ai_handoffs")
        .select("status")
        .eq("organization_id", organizationId)
        .eq("id", handoffId)
        .maybeSingle();
      if (res.error) throw new Error(`slack_source_read_failed:${res.error.code ?? "unknown"}`);
      return res.data?.status === "open";
    },
  },
  "system.automation_failed": {
    detail: (payload, dictionary, { today, timeZone }) => {
      const failure = record(payload.detail);
      if (!failure || !isAutomationFailure(failure)) return null;
      return systemDetail(() => buildFailureAlertText(dictionary.automationMessages, failure, today, timeZone));
    },
  },
  "system.health_alert": {
    detail: (payload, dictionary, { today, timeZone }) => {
      const alert = record(payload.detail);
      if (!alert || !isHealthAlert(alert)) return null;
      return systemDetail(() => buildHealthAlertText(dictionary.automationMessages, alert, today, timeZone));
    },
  },
};

export function channelEventHook(eventKey: unknown): ChannelEventHook | null {
  return typeof eventKey === "string" ? (CHANNEL_EVENT_HOOKS[eventKey] ?? null) : null;
}
