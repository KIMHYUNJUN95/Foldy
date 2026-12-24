/**
 * 시험 자료 — 「자동 응답 조건이 모두 열린 회사」(51d). 다른 검사(근거 · 모델 · 한도 …)를 보는 판정 시험이
 * 자동 발송까지 가려면 이 조건이 열려 있어야 한다. 조건 자체의 시험은 `auto-reply-decide.test.ts`.
 */
import type { AutoReplyGate } from "@/lib/ai/decide";
import { AUTO_REPLY_DEFAULT_CONDITIONS } from "@/lib/ai/auto-reply-model";

type Row = Record<string, unknown>;

/** 순수 판정(`decideAiAction`)에 넣는 값 — 시작함 · 건물 켜짐 · 품질 기준 넘음. */
export const OPEN_AUTO_REPLY_GATE: AutoReplyGate = {
  started: true,
  paused: false,
  conditions: AUTO_REPLY_DEFAULT_CONDITIONS,
  building: { enabled: true, excludedTopics: [], schedule: null, waitMinutes: null, channels: null, stages: null },
  handoffWords: [],
  quality: { samples: 40, same: 38, reask: 1 },
  thresholds: { minSamples: 30, minMatchPct: 85, maxReaskPct: 10 },
};

/** `ai_org_settings` 줄에 펼쳐 넣는 자동 응답 칸 — 시작함 · 항상 · 모든 채널 · 모든 단계. */
export const OPEN_AUTO_SETTINGS: Row = {
  schedule: {},
  auto_started_at: "2026-12-01T00:00:00.000Z",
  auto_paused_at: null,
  auto_wait_minutes: 0,
  auto_channels: ["airbnb", "booking"],
  auto_stages: ["inquiry", "before_checkin", "staying", "after_checkout"],
  auto_handoff_words: [],
  auto_min_samples: 30,
  auto_min_match_pct: 85,
  auto_max_reask_pct: 10,
};

/** `ai_auto_building_settings` 의 켜진 건물 줄. */
export function openAutoBuildingRow(organizationId: string, buildingId: string): Row {
  return { organization_id: organizationId, building_id: buildingId, enabled: true, excluded_topics: [], schedule: null, wait_minutes: null, channels: null, stages: null };
}

/** `ai_auto_quality` 흉내 — 그 회사의 주제들이 기준을 넘은 것으로. */
export function openAutoQuality(organizationId: string, topicKeys: readonly string[]) {
  return (args: Row) => ({
    data: args.p_organization_id === organizationId ? topicKeys.map((topic_key) => ({ topic_key, samples: 40, same_count: 38, reask_count: 1 })) : [],
    error: null,
  });
}
