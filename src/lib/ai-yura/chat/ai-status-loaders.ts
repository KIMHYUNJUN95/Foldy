/**
 * 유라 AI 설정 · 자동 응답 상태 보기(Y5-9a) — 문서 51c 「Y5-9a 에서 정한 세부」.
 *
 * 1. **읽기만 한다.** AI 를 부르지 않고, 상태 · 점수는 화면 본체의 값이다.
 * 2. **돈 · 글을 넘기지 않는다** — 사용량은 비율과 횟수, 자동 응답은 수와 점수만. 답 본문 · 인계 낱말 · 서명 · 동의한 사람 이름은 없다.
 * 3. **본체가 삼키는 읽기 실패는 던진다**(`watched-client.ts`).
 */
import "server-only";

import { aiSettingsStatus } from "@/lib/ai/ai-settings-model";
import { loadAiUsageSummary } from "@/lib/ai/ai-usage-server";
import { AUTO_REPLY_RUN } from "@/lib/ai/auto-reply-run";
import { loadAutoReplyView } from "@/lib/ai/auto-reply-server";
import { loadAiConsents } from "@/lib/ai/org-settings-server";
import { latestPastImport } from "@/lib/ai/past-import-server";
import { aiCapBlocked } from "@/lib/ai/run-budget";
import { guestAiCapAllows } from "@/lib/org-settings-model";
import { guestAiCapsFor, monthlyCostMicroUsd, orgMonthlyCostMicroUsd } from "@/lib/guest-messages/ai-assist-server";
import { readOrgLocale } from "@/lib/org-locale";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { tokyoToday } from "@/lib/tokyo-date";
import type { YuraAiStatusLoaders, YuraAutoSendBlock, YuraConsentState } from "../tools/connections-types";
import { checkedCatalog, liveSession, NO_PERMISSION, partOf, reasonKind, timeIn } from "./connections-shared";
import { labels } from "./people-admin-loaders";
import { watchedClient } from "./watched-client";

/**
 * 이번 달 한도 안에서 자동 응답 한 건을 예약할 수 있나 — 보내는 쪽(`reserveAiRun`)과 같은 식 · 같은 예약 금액.
 * `aiCapBlocked` 는 초안 한 건(더 작은 금액)으로 봐서, 초안은 되고 자동 응답은 안 되는 구간을 놓친다. 읽기 실패는 던진다.
 */
async function autoReplyCapReached(db: ReturnType<typeof getSupabaseServiceClient>, organizationId: string, now: Date): Promise<boolean> {
  const [caps, orgSpent, platformSpent] = await Promise.all([guestAiCapsFor(db, organizationId), orgMonthlyCostMicroUsd(db, organizationId, now), monthlyCostMicroUsd(db, now)]);
  return !guestAiCapAllows({ caps, orgSpent, platformSpent, reserve: AUTO_REPLY_RUN.reserveMicroUsd });
}

const failed = (what: string) => new Error(`yura_ai_status_${what}_failed`);
const consentOf = (flags: { outdated: boolean; signed: boolean; withdrawn: boolean }): YuraConsentState => (flags.withdrawn ? "withdrawn" : flags.outdated ? "old_version" : flags.signed ? "agreed" : "none");
/** 가져오기가 멈춘 까닭 — 한도 까닭은 그대로, 나머지는 아는 종류만. */
const importStop = (code: string | null) => (code === null ? null : code === "cap_reached" || code === "cap_zero" ? code : reasonKind(code));

export const aiStatusLoaders: YuraAiStatusLoaders = {
  async aiSettingsStatus(asked, surface) {
    const session = await liveSession(asked, "guest_messages.view", surface === "admin");
    if (!session) return NO_PERMISSION;
    const db = getSupabaseServiceClient();
    const organizationId = session.organization.id;
    const now = new Date();
    const watched = watchedClient();
    const [org, settings, consents, capBlocked, past] = await Promise.all([
      readOrgLocale(db, organizationId),
      db.from("ai_org_settings").select("enabled, paused_at, setup_step, setup_completed_at").eq("organization_id", organizationId).maybeSingle(),
      loadAiConsents(db, organizationId),
      aiCapBlocked(watched.db, organizationId, now),
      surface === "admin" ? partOf("past_import", () => latestPastImport(db, organizationId)) : undefined,
    ]);
    if (settings.error) throw failed("settings");
    const usage = await loadAiUsageSummary(watched.db, organizationId, capBlocked, now);
    watched.check();
    // 비율이 비는 것은 한도가 0 인 회사뿐이다.
    if (!usage.counts || (usage.percent === null && capBlocked !== "zero")) throw failed("usage");
    const row = settings.data;
    const tz = org.timezone;
    return {
      consents: { autoSendTerms: consentOf(consents.auto_send_terms), overseasProcessing: consentOf(consents.overseas_processing), pastConversationUse: consentOf(consents.past_conversation_use) },
      ok: true,
      ...(past === undefined
        ? {}
        : {
            pastImport: past === "unreadable" || past === null ? past : {
              candidates: past.candidates,
              finishedAt: timeIn(past.finishedAt, tz),
              from: past.from,
              processed: past.processed,
              startedAt: timeIn(past.startedAt, tz),
              status: past.status,
              stoppedBy: importStop(past.errorCode),
              to: past.to,
              total: past.total,
            },
          }),
      pausedAt: timeIn(row?.paused_at, tz),
      setupCompletedAt: timeIn(row?.setup_completed_at, tz),
      setupStep: row?.setup_step ?? 0,
      status: aiSettingsStatus({ capBlocked, consents, enabled: row?.enabled === true, paused: Boolean(row?.paused_at), setupStep: row?.setup_step ?? 0 }),
      timeZone: tz,
      usage: { counts: usage.counts, month: tokyoToday().slice(0, 7), percentOfLimit: usage.percent },
    };
  },

  async autoReplyStatus(asked) {
    const session = await liveSession(asked, "guest_messages.view", true);
    if (!session) return NO_PERMISSION;
    const db = getSupabaseServiceClient();
    const organizationId = session.organization.id;
    const watched = watchedClient();
    const waitingOf = (mode: "auto" | "confirm") =>
      db.from("ai_auto_replies").select("id", { count: "exact", head: true }).eq("organization_id", organizationId).eq("mode", mode).in("status", ["waiting", "confirm"]);
    const [view, settings, auto, confirm, , capReached] = await Promise.all([
      loadAutoReplyView(watched.db, { canManage: false, canPause: false, locale: session.user.preferredLanguage, organizationId }),
      db.from("ai_org_settings").select("enabled, paused_at, auto_paused_at").eq("organization_id", organizationId).maybeSingle(),
      waitingOf("auto"),
      waitingOf("confirm"),
      checkedCatalog(organizationId),
      autoReplyCapReached(watched.db, organizationId, new Date()),
    ]);
    watched.check();
    if (settings.error || auto.error || confirm.error || typeof auto.count !== "number" || typeof confirm.count !== "number") throw failed("waiting");
    const row = settings.data;
    // 화면(`listWaitingAutoReplies`)과 같은 조건 — 멈췄거나 동의가 없으면 스스로 나갈 답은 없다.
    const running = row !== null && row.enabled !== false && !row.paused_at && !row.auto_paused_at && view.autoSendAgreed;
    const state = !view.aiOn ? "ai_off" : !view.startedAt ? "not_started" : view.pausedAt ? "paused" : "on";
    const notSendingBecause: YuraAutoSendBlock[] = [];
    if (state !== "on") notSendingBecause.push(state);
    if (capReached) notSendingBecause.push("monthly_limit_reached");
    if (!view.sendingOn) notSendingBecause.push("sending_switched_off");
    if (!view.autoSendAgreed) notSendingBecause.push("auto_send_terms_not_agreed");
    if (!view.topics.some((topic) => topic.mode === "auto")) notSendingBecause.push("no_topic_set_to_auto");
    if (!view.buildings.some((building) => building.enabled)) notSendingBecause.push("no_building_on");
    const names = await labels(session, [...view.topics.map((topic) => topic.name), ...view.buildings.map((building) => building.name)]);
    const buildingNames = view.buildings.map((building, index) => ({ enabled: building.enabled, name: names[view.topics.length + index]! }));
    const tz = view.timezone;
    return {
      buildings: { off: buildingNames.filter((item) => !item.enabled).map((item) => item.name), on: buildingNames.filter((item) => item.enabled).map((item) => item.name) },
      channels: [...view.conditions.channels],
      hours: view.conditions.schedule.mode,
      notSendingBecause,
      ok: true,
      pausedAt: timeIn(view.pausedAt, tz),
      stages: [...view.conditions.stages],
      startedAt: timeIn(view.startedAt, tz),
      state,
      thresholds: { maxReaskPct: view.thresholds.maxReaskPct, minMatchPct: view.thresholds.minMatchPct, minSamples: view.thresholds.minSamples },
      timeZone: tz,
      today: { answered: view.today.answered, handedOff: view.today.handedOff },
      topics: view.topics.map((topic, index) => ({
        matchPct: topic.matchPct,
        mode: topic.mode,
        name: names[index]!,
        reaskPct: topic.reaskPct,
        samples: topic.samples,
        state: topic.state,
        stopped: topic.stopped && { at: timeIn(topic.stopped.at, tz)!, reason: topic.stopped.reason },
      })),
      waiting: { sendsByItself: running ? auto.count : 0, staffCheck: confirm.count },
      waitMinutes: view.conditions.waitMinutes,
    };
  },
};
