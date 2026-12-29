"use server";

/**
 * 지식베이스 「답변 필요」 액션 — docs/product/51a §10-19. 화면은 PC 「AI 응대 관리 › 지식베이스」.
 *
 * - 권한은 `KB_ACTION_CAPABILITY`: 보기 = 보기 권한 · 답 쓰기와 제외 = 답장 권한 · 알림 설정 = 관리 권한. 지원 보기는 읽기만.
 * - 조직 id 는 언제나 세션에서. 고객 글 · 답 글은 로그에 남기지 않는다.
 * - 승인은 후보(`source = gap`)를 만들어 후보 승인과 같은 길로 — 비밀 값 가리기 · 겹침 검사 · 되돌리기 규칙이 하나다.
 */

import { randomUUID } from "node:crypto";
import { approveKnowledgeCandidates, undoApproveKnowledgeCandidates, updateKnowledgeItem } from "@/actions/knowledge-base";
import { canDoKbAction, type KbAction } from "@/config/ai-guest-policy";
import { logActivityAfterResponse } from "@/lib/activity-log";
import { KB_GAP_DETAIL_MAX, KB_GAP_PERIODS, normalizeGapAlert, type KbGapScope } from "@/lib/ai/kb-gaps-model";
import { dismissGaps, loadExcludedGaps, loadGapExchanges, loadGaps, restoreGaps, saveGapAlert, translateGaps } from "@/lib/ai/kb-gaps-server";
import { isUuid, normalizeIdList, normalizeTexts } from "@/lib/ai/kb-model";
import { loadItemRows, loadKbOrgContext } from "@/lib/ai/kb-server";
import type {
  KbFailure,
  KbGapAlertResult,
  KbGapApproveInput,
  KbGapApproveResult,
  KbGapDismissResult,
  KbGapDoneResult,
  KbGapExchangesResult,
  KbGapExcludedResult,
  KbGapsResult,
  KbGapTranslationsResult,
} from "@/lib/ai/kb-types";
import { isStaffViewLang } from "@/lib/guest-messages/inbox-model";
import { getCurrentAppSession, hasOrganizationContext } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

const TOPIC = /^[a-z0-9_.]{2,64}$/;
const STAMP = /^\d{4}-\d{2}-\d{2}T[\d:.]{8,15}(?:Z|\+00:00)$/;
const invalid: KbFailure = { ok: false, error: "invalid" };

async function gate(action: KbAction) {
  const session = await getCurrentAppSession().catch(() => null);
  if (!session || !hasOrganizationContext(session)) return null;
  const can = (each: KbAction) => canDoKbAction(each, session.capabilities, session.supportMode);
  if (!can(action)) return null;
  return {
    service: getSupabaseServiceClient(),
    organizationId: session.organization.id,
    userId: session.user.id,
    userName: session.user.name,
    locale: session.user.preferredLanguage,
    capabilities: session.capabilities,
    canManageAlert: can("gapAlert"),
  };
}
type Auth = NonNullable<Awaited<ReturnType<typeof gate>>>;

async function guarded<T>(action: KbAction, where: string, run: (auth: Auth) => Promise<T | KbFailure>): Promise<T | KbFailure> {
  const auth = await gate(action);
  if (!auth) return { ok: false, error: "forbidden" };
  try {
    return await run(auth);
  } catch (error) {
    console.error(`[kb-gaps] ${where} failed`, error instanceof Error ? error.message : "unknown");
    return { ok: false, error: "failed" };
  }
}

const isTopic = (value: unknown): value is string => typeof value === "string" && TOPIC.test(value);
const isPlace = (value: unknown): value is string | null => value === null || isUuid(value);
const isPeriod = (value: unknown): value is number => (KB_GAP_PERIODS as readonly unknown[]).includes(value);
/** 한 번에 고르는 건물 수 상한. */
const PLACES_MAX = 500;

function scopeOf(value: unknown): KbGapScope | null {
  if (!value || typeof value !== "object") return null;
  const { topicKey, buildingIds } = value as Partial<Record<keyof KbGapScope, unknown>>;
  if (!isTopic(topicKey) || !Array.isArray(buildingIds) || buildingIds.length === 0 || buildingIds.length > PLACES_MAX || !buildingIds.every(isPlace)) return null;
  return { topicKey, buildingIds };
}
const isStamp = (value: unknown): value is string => typeof value === "string" && STAMP.test(value);

export async function listKnowledgeGaps(): Promise<KbGapsResult> {
  return guarded("read", "list", async (auth) => ({ ok: true as const, gaps: { ...(await loadGaps(auth.service, auth.organizationId)), canManageAlert: auth.canManageAlert } }));
}

/** 한 주제, 고른 건물들의 질문과 직원 답장(최근 20건). */
export async function listKnowledgeGapQuestions(input: KbGapScope & { days: number }): Promise<KbGapExchangesResult> {
  return guarded("read", "questions", async (auth) => {
    const scope = scopeOf(input);
    if (!scope || !isPeriod(input.days)) return invalid;
    return { ok: true as const, exchanges: await loadGapExchanges(auth.service, auth.organizationId, scope, input.days) };
  });
}

/** 보는 사람 언어로 번역(최대 20건) — 화면의 글이 아니라 서버가 다시 읽은 글을 옮긴다. */
export async function translateKnowledgeGapQuestions(messageIds: string[], withReplies: boolean): Promise<KbGapTranslationsResult> {
  return guarded("read", "translate", async (auth) => {
    const ids = normalizeIdList(messageIds, KB_GAP_DETAIL_MAX);
    if (!ids || !isStaffViewLang(auth.locale)) return invalid;
    const reader = { organizationId: auth.organizationId, userId: auth.userId, userName: auth.userName, locale: auth.locale, capabilities: auth.capabilities };
    return { ok: true as const, translations: await translateGaps(auth.service, reader, ids, auth.locale, withReplies === true) };
  });
}

/** 답 쓰기 · 보완 승인 — 승인한 때가 질문보다 뒤라, 그 건물의 질문은 목록에서 저절로 빠진다. */
export async function approveKnowledgeGap(input: KbGapApproveInput): Promise<KbGapApproveResult> {
  return guarded("write", "approve", async (auth) => {
    const scope = isTopic(input?.topicKey) && isPlace(input.buildingId) ? { topicKey: input.topicKey, buildingId: input.buildingId } : null;
    const texts = normalizeTexts([input?.text]);
    const replaces = input?.replaces ?? null;
    if (!scope || !texts || (replaces && (!isUuid(replaces.itemId) || !Number.isInteger(replaces.version)))) return invalid;
    const { service, organizationId } = auth;

    let audience: "booked" | "inquiry" | undefined;
    if (replaces) {
      const [ctx, rows] = await Promise.all([loadKbOrgContext(service, organizationId), loadItemRows(service, organizationId, [replaces.itemId])]);
      const current = rows[0];
      if (!current || current.version !== replaces.version) return { ok: false, error: "stale" };
      if (current.topic_key !== scope.topicKey || current.scope === "room" || current.building_id !== scope.buildingId || current.audience === "staff_only") return invalid;
      audience = current.audience;
      // 오늘 시작한 답은 「어제까지」로 끝낼 수 없다 — 그 자리에서 고친다.
      if (current.valid_from && current.valid_from >= ctx.today) {
        const updated = await updateKnowledgeItem({ id: current.id, expectedVersion: current.version, texts });
        return updated.ok ? { ok: true as const, maskedSecrets: updated.maskedSecrets, undo: null } : updated;
      }
    }

    const candidateId = randomUUID();
    const candidate = await service
      .from("knowledge_candidates")
      .insert({ id: candidateId, organization_id: organizationId, source: "gap", source_ref: `gap:${candidateId}`, topic_key: scope.topicKey, building_id: scope.buildingId, draft_body: { kind: "gap" }, status: "pending" });
    if (candidate.error) throw new Error(`candidate insert: ${candidate.error.code ?? "unknown"}`);
    const approved = await approveKnowledgeCandidates({
      candidateIds: [candidateId],
      item: { topicKey: scope.topicKey, scope: scope.buildingId ? "building" : "org", buildingId: scope.buildingId, audience, texts, replacesItemId: replaces?.itemId ?? null },
    });
    if (!approved.ok) {
      await dropCandidate(auth, candidateId);
      return approved;
    }
    return { ok: true as const, maskedSecrets: approved.maskedSecrets, undo: { itemId: approved.item.id, candidateId } };
  });
}

/** 이 화면이 만든 후보는 승인되지 않으면 남기지 않는다 — 「검토 필요」에 빈 줄로 보이지 않게. */
async function dropCandidate(auth: Auth, candidateId: string) {
  const { error } = await auth.service.from("knowledge_candidates").delete().eq("organization_id", auth.organizationId).eq("id", candidateId).eq("source", "gap").eq("status", "pending");
  if (error) console.error("[kb-gaps] candidate cleanup failed", error.code ?? "unknown");
}

export async function undoApproveKnowledgeGap(input: { itemId: string; candidateId: string }): Promise<KbGapDoneResult> {
  return guarded("write", "undo approve", async (auth) => {
    if (!isUuid(input?.itemId) || !isUuid(input.candidateId)) return invalid;
    const undone = await undoApproveKnowledgeCandidates({ itemId: input.itemId, candidateIds: [input.candidateId] });
    if (!undone.ok) return undone;
    await dropCandidate(auth, input.candidateId);
    return { ok: true as const };
  });
}

/** 질문 제외 — 답을 적지 않을 질문을 목록과 알림에서 뺀다. `until` = 화면이 본 가장 최근 질문. */
export async function dismissKnowledgeGap(input: KbGapScope & { days: number; until: string }): Promise<KbGapDismissResult> {
  return guarded("write", "dismiss", async (auth) => {
    const scope = scopeOf(input);
    if (!scope || !isPeriod(input.days) || !isStamp(input.until)) return invalid;
    const done = await dismissGaps(auth.service, auth, scope, input.days, input.until);
    return done.count > 0 ? { ok: true as const, ...done } : { ok: false, error: "already_decided" };
  });
}

export async function restoreKnowledgeGap(input: { topicKey: string; dismissedAt: string }): Promise<KbGapDoneResult> {
  return guarded("write", "restore", async (auth) => {
    if (!isTopic(input?.topicKey) || !isStamp(input.dismissedAt)) return invalid;
    return (await restoreGaps(auth.service, auth.organizationId, input.topicKey, input.dismissedAt)) > 0 ? { ok: true as const } : { ok: false, error: "already_decided" };
  });
}

export async function listExcludedKnowledgeGaps(): Promise<KbGapExcludedResult> {
  return guarded("read", "excluded", async (auth) => ({ ok: true as const, excluded: await loadExcludedGaps(auth.service, auth.organizationId) }));
}

export async function saveKnowledgeGapAlert(input: { enabled: boolean; days: number; count: number }): Promise<KbGapAlertResult> {
  return guarded("gapAlert", "alert save", async (auth) => {
    const alert = normalizeGapAlert(input);
    if (!alert) return invalid;
    await saveGapAlert(auth.service, auth.organizationId, alert);
    await logActivityAfterResponse({
      organizationId: auth.organizationId,
      actorUserId: auth.userId,
      actorName: auth.userName,
      feature: "guest_messages",
      action: "guest_ai.kb_gap_alert_save",
      targetType: "ai_org_settings",
      targetId: auth.organizationId,
      targetLabel: alert.enabled ? `${alert.count} / ${alert.days}d` : "off",
    });
    return { ok: true as const, alert };
  });
}
