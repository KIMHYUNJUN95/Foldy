"use server";

/**
 * AI 세팅 마법사 · 시험 채팅 액션 — docs/product/51a §12-3.
 *
 * - 조직 id 는 언제나 세션에서. 권한은 `AI_SETUP_ACTION_CAPABILITY` 한 표(보기 · 답장 · 관리, 지원 보기는 읽기만),
 *   거부는 redirect 없이 `forbidden`.
 * - 쓰기는 service_role + 조직 조건. 멈추기 · 다시 켜기 · 동의 거두기만 세션 클라이언트로 — DB 함수가 권한을 한 번 더 본다.
 * - 손님 글 · 답 글은 로그에 남기지 않는다.
 */

import { countReviewRows } from "@/lib/ai/kb-review-model";
import { loadReviewCountRows } from "@/lib/nav-badges";
import { after } from "next/server";
import { logActivityAfterResponse } from "@/lib/activity-log";
import { loadKbOrgContext } from "@/lib/ai/kb-server";
import { loadAiConsents } from "@/lib/ai/org-settings-server";
import {
  cancelPastImport,
  defaultPastImportDeps,
  estimatePastImport,
  latestPastImport,
  PAST_IMPORT,
  runPastImport,
  startPastImport,
} from "@/lib/ai/past-import-server";
import {
  AI_DISCLOSURE_DEFAULTS,
  AI_PROFILE_DEFAULT,
  AI_CONSENT_KINDS,
  bothConsentsSigned,
  canDoAiSetupAction,
  consentAllows,
  finishBlocker,
  normalizeSetupProfile,
  resolvePastRange,
  setupConsentsOk,
  stepBlocker,
  textMapOf,
  type AiSetupAction,
} from "@/lib/ai/setup-model";
import {
  AI_CONSENT_VERSIONS,
  AI_SETUP_TOPIC_KEYS,
  type AiPastEstimateResult,
  type AiPastImportResult,
  type AiPastRange,
  type AiConsentKind,
  type AiSetupErrorKey,
  type AiSetupFailure,
  type AiSettingsPageResult,
  type AiSetupProfile,
  type AiSetupState,
  type AiSetupStateResult,
  type AiSetupStep,
  type AiTestInput,
  type AiTestQuestionsResult,
  type AiTestResult,
} from "@/lib/ai/setup-types";
import { aiCapBlocked } from "@/lib/ai/run-budget";
import { canOpenIntegrationsSettings } from "@/lib/integrations/access";
import { loadAiUsageSummary } from "@/lib/ai/ai-usage-server";
import { loadTestQuestions, runAiTest } from "@/lib/ai/test-chat-server";
import { inBeds24OrganizationScope } from "@/lib/beds24/sync-targets-server";
import { getCurrentAppSession, hasOrganizationContext } from "@/lib/session";
import { getSessionSupabaseClient } from "@/lib/supabase/server";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

type Service = ReturnType<typeof getSupabaseServiceClient>;

const fail = (error: AiSetupErrorKey): AiSetupFailure => ({ ok: false, error });

async function gate(action: AiSetupAction) {
  const session = await getCurrentAppSession().catch(() => null);
  if (!session || !hasOrganizationContext(session)) return null;
  if (!canDoAiSetupAction(action, session.capabilities, session.supportMode)) return null;
  return {
    session,
    service: getSupabaseServiceClient(),
    organizationId: session.organization.id,
    userId: session.user.id,
    userName: session.user.name,
    canManage: canDoAiSetupAction("manage", session.capabilities, session.supportMode),
    canTest: canDoAiSetupAction("test", session.capabilities, session.supportMode),
  };
}
type Auth = NonNullable<Awaited<ReturnType<typeof gate>>>;

/** 권한 → 실행 → 예외는 `failed`. 원문이 아니라 오류 이름만 남긴다. */
async function guarded<T>(action: AiSetupAction, where: string, run: (auth: Auth) => Promise<T | AiSetupFailure>): Promise<T | AiSetupFailure> {
  const auth = await gate(action);
  if (!auth) return fail("forbidden");
  try {
    return await run(auth);
  } catch (error) {
    console.error(`[ai-setup] ${where} failed`, error instanceof Error ? error.message : "unknown");
    return fail("failed");
  }
}

type LogAction = "consent_sign" | "consent_revoke" | "profile_save" | "setup_finish" | "pause" | "resume" | "past_import_start" | "past_import_cancel";
async function log(auth: Auth, action: LogAction, targetLabel: string | null = null, targetId: string = auth.organizationId) {
  await logActivityAfterResponse({
    organizationId: auth.organizationId,
    actorUserId: auth.userId,
    actorName: auth.userName,
    feature: "guest_messages",
    action: `guest_ai.${action}`,
    targetType: "ai_org_settings",
    targetId,
    targetLabel,
  });
}

function must<T extends { error: { code?: string } | null }>(result: T, what: string): T {
  if (result.error) throw new Error(`${what}: ${result.error.code ?? "unknown"}`);
  return result;
}

async function readSettings(service: Service, organizationId: string) {
  const result = await service
    .from("ai_org_settings")
    .select(
      "enabled, paused_at, paused_by, setup_step, setup_completed_at, profile_saved_at, guest_display_name, tone, emoji, languages, signature, disclosure_text, access_info_days_before",
    )
    .eq("organization_id", organizationId)
    .maybeSingle();
  return must(result, "settings read").data;
}

/** 설정 줄이 없으면 기본값으로 만든다(있으면 그대로). */
async function ensureSettings(service: Service, organizationId: string) {
  must(await service.from("ai_org_settings").upsert({ organization_id: organizationId, setup_step: 0 }, { onConflict: "organization_id", ignoreDuplicates: true }), "settings create");
}

async function loadState(auth: Auth): Promise<AiSetupState> {
  const { service, organizationId } = auth;
  const [row, consents, conversations, pending, approved, beds24Done, sources, buildingAnswers, pastDone, hasBeds24, capBlocked] = await Promise.all([
    readSettings(service, organizationId),
    loadAiConsents(service, organizationId),
    service.from("guest_conversations").select("id, created_at").eq("organization_id", organizationId).order("created_at", { ascending: true }).limit(1),
    loadReviewCountRows(service, organizationId),
    service.from("knowledge_items").select("id", { count: "exact", head: true }).eq("organization_id", organizationId).eq("status", "approved"),
    service.from("ai_import_jobs").select("id").eq("organization_id", organizationId).eq("kind", "beds24_import").eq("status", "done").is("error_code", null).limit(1),
    service.from("knowledge_sources").select("id").eq("organization_id", organizationId).in("status", ["active", "warning", "stale"]).limit(1),
    service.from("knowledge_items").select("id").eq("organization_id", organizationId).eq("status", "approved").eq("scope", "building").in("topic_key", [...AI_SETUP_TOPIC_KEYS]).limit(1),
    service.from("ai_import_jobs").select("id").eq("organization_id", organizationId).eq("kind", "past_conversations").eq("status", "done").limit(1),
    // 실제 호출과 같은 자격 고르기 — 연결도 기본 회사 값도 없으면 false. 고르기 실패도 「연결 없음」으로 보인다.
    inBeds24OrganizationScope<boolean>(service, organizationId, async () => true, () => false).catch(() => false),
    aiCapBlocked(service, organizationId, new Date()),
  ]);
  must(conversations, "conversations read");
  const pendingRows = must(pending, "candidates count").data ?? [];
  must(approved, "items count");
  const has = (result: { data: unknown[] | null; error: { code?: string } | null }, what: string) => (must(result, what).data ?? []).length > 0;

  const pausedBy = row?.paused_at ? (row.paused_by ?? null) : null;
  const signerIds = [
    ...new Set([...AI_CONSENT_KINDS.flatMap((kind) => [consents[kind].signedBy, consents[kind].revokedBy]), pausedBy].filter((id): id is string => id !== null)),
  ];
  const signers = signerIds.length > 0 ? must(await service.from("profiles").select("id, name").in("id", signerIds), "signers read").data ?? [] : [];
  const nameOf = new Map(signers.map((signer) => [signer.id, signer.name]));
  const consentView = (kind: AiConsentKind) => {
    const { signed, outdated, signedAt, signedBy, withdrawn, revokedAt, revokedBy, textVersion } = consents[kind];
    return {
      signed,
      outdated,
      signedAt,
      signedByName: (signedBy && nameOf.get(signedBy)) || null,
      withdrawn,
      revokedAt,
      revokedByName: (revokedBy && nameOf.get(revokedBy)) || null,
      textVersion,
    };
  };
  const oldest = conversations.data?.[0] ?? null;
  const completedAt = row?.setup_completed_at ?? null;
  // 마친 회사는 마칠 때 대화가 있었는지로 — 첫 대화가 저장됐다고 4주가 2주로 줄지 않는다(created_at = 우리 DB 에 저장한 때).
  const startedWithConversations = oldest !== null && (completedAt === null || Date.parse(oldest.created_at) < Date.parse(completedAt));
  return {
    enabled: row?.enabled === true,
    paused: Boolean(row?.paused_at),
    pausedAt: row?.paused_at ?? null,
    pausedByName: (pausedBy && nameOf.get(pausedBy)) || null,
    setupStep: row?.setup_step ?? 0,
    setupCompletedAt: completedAt,
    consents: { overseas_processing: consentView("overseas_processing"), past_conversation_use: consentView("past_conversation_use"), auto_send_terms: consentView("auto_send_terms") },
    profile: row?.profile_saved_at
      ? {
          guestDisplayName: row.guest_display_name ?? "",
          tone: row.tone === "friendly" ? "friendly" : "polite",
          emoji: row.emoji,
          languages: row.languages,
          signature: textMapOf(row.signature),
          disclosureText: textMapOf(row.disclosure_text),
        }
      : AI_PROFILE_DEFAULT,
    profileSavedAt: row?.profile_saved_at ?? null,
    capBlocked,
    disclosureDefaults: AI_DISCLOSURE_DEFAULTS,
    hasBeds24,
    canOpenIntegrations: canOpenIntegrationsSettings(auth.session),
    hasStoredConversations: oldest !== null,
    pendingCandidates: countReviewRows(pendingRows),
    approvedItems: approved.count ?? 0,
    stepHasData: {
      3: has(beds24Done, "beds24 jobs read") || has(sources, "sources read"),
      4: has(buildingAnswers, "building answers read"),
      5: has(pastDone, "past jobs read"),
    },
    draftWeeks: startedWithConversations ? 2 : 4,
    accessInfoDaysBefore: row?.access_info_days_before ?? 1,
    canManage: auth.canManage,
    canTest: auth.canTest,
  };
}

const stateResult = async (auth: Auth): Promise<AiSetupStateResult> => ({ ok: true, state: await loadState(auth) });

async function stepFacts(auth: Auth) {
  const [row, consents] = await Promise.all([readSettings(auth.service, auth.organizationId), loadAiConsents(auth.service, auth.organizationId)]);
  return { row, facts: { current: row?.setup_step ?? 0, consentsOk: setupConsentsOk(consents, Boolean(row?.setup_completed_at)), profileSaved: Boolean(row?.profile_saved_at) } };
}

export async function getAiSetupState(): Promise<AiSetupStateResult> {
  return guarded("read", "state", stateResult);
}

/** 설정 › AI(51a §12-1) — 상태 + 이번 달 사용량. 사용량은 %와 횟수만(돈은 보내지 않는다), 못 읽으면 그 칸만 비운다. */
export async function getAiSettingsPage(): Promise<AiSettingsPageResult> {
  return guarded("read", "settings page", async (auth) => {
    const state = await loadState(auth);
    const usage = await loadAiUsageSummary(auth.service, auth.organizationId, state.capBlocked, new Date());
    return { ok: true as const, state, usage };
  });
}

/** 지금 판 글에 동의 — 판은 서버가 정한다. 이미 지금 판에 동의했으면 새 줄을 만들지 않는다. */
export async function signAiConsents(kinds: AiConsentKind[]): Promise<AiSetupStateResult> {
  return guarded("manage", "consent", async (auth) => {
    if (!Array.isArray(kinds) || kinds.length === 0 || !kinds.every((kind) => AI_CONSENT_KINDS.includes(kind))) return fail("invalid");
    const states = await loadAiConsents(auth.service, auth.organizationId);
    for (const kind of new Set(kinds)) {
      if (states[kind].signed) continue;
      const { data, error } = await auth.service
        .from("ai_consents")
        .insert({ organization_id: auth.organizationId, kind, text_version: AI_CONSENT_VERSIONS[kind], signed_by: auth.userId })
        .select("id")
        .single();
      // 동시에 두 번 눌러 이미 생긴 줄은 성공으로 본다.
      if (error?.code === "23505") continue;
      if (error || !data) throw new Error(`consent insert: ${error?.code ?? "unknown"}`);
      await log(auth, "consent_sign", AI_CONSENT_VERSIONS[kind], data.id);
    }
    return stateResult(auth);
  });
}

/**
 * 동의 거두기(어드민만) — DB 함수 하나가 한 트랜잭션으로: 거둔 때 · 사람을 남기고, 해외 처리면 회사 AI 를 멈추고,
 * 지난 대화면 거기서 만든 자료 · 승인 전 후보를 지우고 도는 가져오기를 닫는다(51a §12-4). 자동 발송이면 자동 발송 주제와 기다리던
 * 자동 답만 직원 확인으로 바꾼다(51d §5-7). 두 번 눌러도 같다.
 */
export async function revokeAiConsent(kind: AiConsentKind): Promise<AiSetupStateResult> {
  return guarded("manage", "consent revoke", async (auth) => {
    if (!AI_CONSENT_KINDS.includes(kind)) return fail("invalid");
    const client = await getSessionSupabaseClient(auth.session);
    const revoke = () => client.rpc("ai_consent_revoke", { p_organization_id: auth.organizationId, p_kind: kind });
    let { data, error } = await revoke();
    // 같은 순간의 「승인 되돌리기」와 서로 기다리다 DB 가 끊은 경우 — 통째로 취소된 뒤라 한 번 더 하면 된다.
    if (error?.code === "40P01") ({ data, error } = await revoke());
    if (error) {
      if (error.code === "42501") return fail("forbidden");
      throw new Error(`consent revoke rpc: ${error.code ?? "unknown"}`);
    }
    if (data?.[0]?.changed) await log(auth, "consent_revoke", AI_CONSENT_VERSIONS[kind]);
    return stateResult(auth);
  });
}

/**
 * 말투 · 서명 저장 — `expectedSavedAt` 은 화면이 읽은 `state.profileSavedAt` 그대로(처음이면 null).
 * 견주기와 쓰기를 UPDATE 조건 하나로 한다: 그사이 다른 사람이 저장했으면 0줄 → `stale`. 시각은 Date 로 바꾸지 않는다(마이크로초가 깎인다).
 */
export async function saveAiSetupProfile(profile: AiSetupProfile, expectedSavedAt: string | null): Promise<AiSetupStateResult> {
  return guarded("manage", "profile", async (auth) => {
    const value = normalizeSetupProfile(profile);
    if (!value) return fail("invalid");
    if (expectedSavedAt !== null && (typeof expectedSavedAt !== "string" || Number.isNaN(Date.parse(expectedSavedAt)))) return fail("invalid");
    await ensureSettings(auth.service, auth.organizationId);
    const update = auth.service
      .from("ai_org_settings")
      .update({
        guest_display_name: value.guestDisplayName || null,
        tone: value.tone,
        emoji: value.emoji,
        languages: value.languages,
        signature: value.signature,
        disclosure_text: Object.keys(value.disclosureText).length > 0 ? value.disclosureText : null,
        profile_saved_at: new Date().toISOString(),
      })
      .eq("organization_id", auth.organizationId);
    const saved = must(
      await (expectedSavedAt === null ? update.is("profile_saved_at", null) : update.eq("profile_saved_at", expectedSavedAt)).select("organization_id"),
      "profile save",
    );
    if ((saved.data ?? []).length === 0) return fail("stale");
    await log(auth, "profile_save", value.guestDisplayName || null);
    return stateResult(auth);
  });
}

/** 단계 저장 · 건너뛰기 — 줄어들지 않는다(늦게 도착한 앞 단계 저장이 되돌리지 못하게 DB 조건으로). */
export async function setAiSetupStep(step: AiSetupStep, outcome: "saved" | "skipped"): Promise<AiSetupStateResult> {
  return guarded("manage", "step", async (auth) => {
    const { facts } = await stepFacts(auth);
    const blocked = stepBlocker(step, outcome, facts);
    if (blocked) return fail(blocked);
    await ensureSettings(auth.service, auth.organizationId);
    must(await auth.service.from("ai_org_settings").update({ setup_step: step }).eq("organization_id", auth.organizationId).lt("setup_step", step), "step save");
    return stateResult(auth);
  });
}

/** 동의가 없어 켜지 못함 — 다른 어드민이 방금 거둔 경우라 화면의 옛 상태를 새 상태로 같이 바꿔 준다. */
async function consentFailure(auth: Auth): Promise<AiSetupFailure> {
  const current = await stateResult(auth);
  return current.ok ? { ...fail("consent_required"), state: current.state } : fail("consent_required");
}

/** 세팅 끝내기 — 회사 AI 를 켠다(초안 모드). 자동 답장 정책은 건드리지 않는다. */
export async function finishAiSetup(): Promise<AiSetupStateResult> {
  return guarded("manage", "finish", async (auth) => {
    const { facts } = await stepFacts(auth);
    const blocked = finishBlocker(facts);
    if (blocked === "consent_required") return consentFailure(auth);
    if (blocked) return fail(blocked);
    // 동의 확인과 켜기를 DB 함수 하나가 한 트랜잭션 · 동의 거두기와 같은 잠금으로 한다 — 검사와 켜기 사이에 거둔 동의로 켜지지 않게.
    const client = await getSessionSupabaseClient(auth.session);
    const { data: changed, error } = await client.rpc("ai_setup_finish", { p_organization_id: auth.organizationId });
    if (error) {
      if (error.code === "42501") return fail("forbidden");
      if (error.code === "22023") return fail("invalid");
      if (error.code === "55000") return consentFailure(auth);
      throw new Error(`finish rpc: ${error.code ?? "unknown"}`);
    }
    if (changed) await log(auth, "setup_finish");
    return stateResult(auth);
  });
}

/**
 * 회사 전체 멈추기(답장 권한) · 다시 켜기(어드민). 다시 켜기는 살아 있는 해외 처리 동의가 있어야 한다 — 기록이 없는 회사는 여기서,
 * 거둔 회사는 DB 도 거부한다(동의 먼저). 동의를 읽지 못하면 켜지 않는다(`failed`).
 */
export async function setAiPaused(paused: boolean): Promise<AiSetupStateResult> {
  return guarded(paused === false ? "resume" : "pause", "pause", async (auth) => {
    if (typeof paused !== "boolean") return fail("invalid");
    if (!paused && !consentAllows((await loadAiConsents(auth.service, auth.organizationId)).overseas_processing, "live")) return consentFailure(auth);
    const before = await readSettings(auth.service, auth.organizationId);
    const client = await getSessionSupabaseClient(auth.session);
    const { error } = await client.rpc("ai_org_set_paused", { p_organization_id: auth.organizationId, p_paused: paused });
    if (error) {
      if (error.code === "42501") return fail("forbidden");
      if (error.code === "55000") return consentFailure(auth);
      throw new Error(`pause rpc: ${error.code ?? "unknown"}`);
    }
    if (Boolean(before?.paused_at) !== paused) await log(auth, paused ? "pause" : "resume");
    return stateResult(auth);
  });
}

async function pastRange(auth: Auth, range: AiPastRange) {
  const ctx = await loadKbOrgContext(auth.service, auth.organizationId, new Date());
  return resolvePastRange(range, ctx.today);
}

/** 가져오기 전 확인 — DB 만 센다(모델 호출 · 쓰기 없음). */
export async function estimatePastConversations(range: AiPastRange): Promise<AiPastEstimateResult> {
  return guarded("manage", "estimate", async (auth): Promise<AiPastEstimateResult> => {
    if (!bothConsentsSigned(await loadAiConsents(auth.service, auth.organizationId))) return fail("consent_required");
    const resolved = await pastRange(auth, range);
    if (!resolved) return fail("invalid");
    const estimate = await estimatePastImport(defaultPastImportDeps(auth.service), auth.organizationId, resolved);
    return estimate.monthlyCapMicroUsd <= 0 ? fail("cap_zero") : { ok: true, estimate };
  });
}

/** 실행 줄만 바로 만들고 본 일은 응답 뒤에 — 시간이 모자라면 크론이 이어서 한다. */
export async function startPastConversationImport(range: AiPastRange): Promise<AiPastImportResult> {
  return guarded("manage", "past start", async (auth): Promise<AiPastImportResult> => {
    const resolved = await pastRange(auth, range);
    if (!resolved) return fail("invalid");
    const { service, organizationId } = auth;
    const deps = defaultPastImportDeps(service);
    const started = await startPastImport(deps, { organizationId, range: resolved, actorUserId: auth.userId });
    if (!started.ok) return fail(started.error);
    const { jobId } = started;
    const deadline = Date.now() + PAST_IMPORT.runBudgetMs;
    after(async () => {
      try {
        await runPastImport(deps, { organizationId, jobId, deadline });
      } catch (error) {
        console.error("[ai-setup] past run failed", error instanceof Error ? error.name : "unknown");
      }
    });
    await log(auth, "past_import_start", `${resolved.from} ~ ${resolved.to}`, jobId);
    return { ok: true, job: await latestPastImport(service, organizationId) };
  });
}

export async function getPastConversationImport(): Promise<AiPastImportResult> {
  return guarded("read", "past status", async (auth): Promise<AiPastImportResult> => ({ ok: true, job: await latestPastImport(auth.service, auth.organizationId) }));
}

/** 멈추기 — 그때까지 만든 후보는 남는다. */
export async function cancelPastConversationImport(): Promise<AiPastImportResult> {
  return guarded("manage", "past cancel", async (auth): Promise<AiPastImportResult> => {
    if (!(await cancelPastImport(auth.service, auth.organizationId, new Date()))) return fail("not_found");
    const job = await latestPastImport(auth.service, auth.organizationId);
    await log(auth, "past_import_cancel", job ? `${job.from} ~ ${job.to}` : null, job?.jobId);
    return { ok: true, job };
  });
}

export async function getAiTestQuestions(): Promise<AiTestQuestionsResult> {
  return guarded("test", "test questions", async (auth): Promise<AiTestQuestionsResult> => ({ ok: true, questions: await loadTestQuestions(auth.service, auth.organizationId) }));
}

/** 시험 질문 하나 — 보내지 않는다. 켜기 전에도 되지만 국외 처리 동의는 있어야 한다. */
export async function askAiTest(input: AiTestInput): Promise<AiTestResult> {
  return guarded("test", "test", async (auth): Promise<AiTestResult> => {
    if (!input || typeof input !== "object") return fail("invalid");
    const consents = await loadAiConsents(auth.service, auth.organizationId);
    if (!consents.overseas_processing.signed) return fail("consent_required");
    const result = await runAiTest({ service: auth.service, now: () => new Date() }, auth.organizationId, input);
    return result.ok ? result : fail(result.error);
  });
}
