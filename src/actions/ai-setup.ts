"use server";

/**
 * AI 세팅 마법사 · 시험 채팅 액션 — docs/product/51a §12-3.
 *
 * - 조직 id 는 언제나 세션에서. 권한은 `AI_SETUP_ACTION_CAPABILITY` 한 표(보기 · 답장 · 관리, 지원 보기는 읽기만),
 *   거부는 redirect 없이 `forbidden`.
 * - 쓰기는 service_role + 조직 조건. 멈추기 · 다시 켜기만 세션 클라이언트로 — DB 함수가 권한을 한 번 더 본다.
 * - 손님 글 · 답 글은 로그에 남기지 않는다.
 */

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
  AI_SETUP_CONSENT_KINDS,
  bothConsentsSigned,
  canDoAiSetupAction,
  finishBlocker,
  normalizeSetupProfile,
  resolvePastRange,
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
  type AiSetupConsentKind,
  type AiSetupErrorKey,
  type AiSetupFailure,
  type AiSetupProfile,
  type AiSetupState,
  type AiSetupStateResult,
  type AiSetupStep,
  type AiTestInput,
  type AiTestQuestionsResult,
  type AiTestResult,
} from "@/lib/ai/setup-types";
import { aiCapBlocked } from "@/lib/ai/run-budget";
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

type LogAction = "consent_sign" | "profile_save" | "setup_finish" | "pause" | "resume" | "past_import_start" | "past_import_cancel";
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
      "enabled, paused_at, setup_step, setup_completed_at, profile_saved_at, guest_display_name, tone, emoji, languages, signature, disclosure_text, access_info_days_before",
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
    service.from("knowledge_candidates").select("id", { count: "exact", head: true }).eq("organization_id", organizationId).eq("status", "pending"),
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
  must(pending, "candidates count");
  must(approved, "items count");
  const has = (result: { data: unknown[] | null; error: { code?: string } | null }, what: string) => (must(result, what).data ?? []).length > 0;

  const signerIds = [...new Set(AI_SETUP_CONSENT_KINDS.flatMap((kind) => consents[kind].signedBy ?? []))];
  const signers = signerIds.length > 0 ? must(await service.from("profiles").select("id, name").in("id", signerIds), "signers read").data ?? [] : [];
  const nameOf = new Map(signers.map((signer) => [signer.id, signer.name]));
  const consentView = (kind: AiSetupConsentKind) => {
    const { signed, outdated, signedAt, signedBy } = consents[kind];
    return { signed, outdated, signedAt, signedByName: (signedBy && nameOf.get(signedBy)) || null };
  };
  const oldest = conversations.data?.[0] ?? null;
  const completedAt = row?.setup_completed_at ?? null;
  // 마친 회사는 마칠 때 대화가 있었는지로 — 첫 대화가 저장됐다고 4주가 2주로 줄지 않는다(created_at = 우리 DB 에 저장한 때).
  const startedWithConversations = oldest !== null && (completedAt === null || Date.parse(oldest.created_at) < Date.parse(completedAt));
  return {
    enabled: row?.enabled === true,
    paused: Boolean(row?.paused_at),
    setupStep: row?.setup_step ?? 0,
    setupCompletedAt: completedAt,
    consents: { overseas_processing: consentView("overseas_processing"), past_conversation_use: consentView("past_conversation_use") },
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
    hasStoredConversations: oldest !== null,
    pendingCandidates: pending.count ?? 0,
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
  return { row, facts: { current: row?.setup_step ?? 0, consentsOk: bothConsentsSigned(consents), profileSaved: Boolean(row?.profile_saved_at) } };
}

export async function getAiSetupState(): Promise<AiSetupStateResult> {
  return guarded("read", "state", stateResult);
}

/** 지금 판 글에 동의 — 판은 서버가 정한다. 이미 지금 판에 동의했으면 새 줄을 만들지 않는다. */
export async function signAiConsents(kinds: AiSetupConsentKind[]): Promise<AiSetupStateResult> {
  return guarded("manage", "consent", async (auth) => {
    if (!Array.isArray(kinds) || kinds.length === 0 || !kinds.every((kind) => AI_SETUP_CONSENT_KINDS.includes(kind))) return fail("invalid");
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

/** 세팅 끝내기 — 회사 AI 를 켠다(초안 모드). 자동 답장 정책은 건드리지 않는다. */
export async function finishAiSetup(): Promise<AiSetupStateResult> {
  return guarded("manage", "finish", async (auth) => {
    const { row, facts } = await stepFacts(auth);
    const blocked = finishBlocker(facts);
    if (blocked) return fail(blocked);
    const { service, organizationId } = auth;
    // 켜기와 끝낸 시각은 한 번에 — 하나만 저장된 상태가 생기지 않게. 다시 끝내도 처음 시각을 지킨다.
    const completedAt = row?.setup_completed_at ?? new Date().toISOString();
    must(await service.from("ai_org_settings").update({ enabled: true, setup_step: 6, setup_completed_at: completedAt }).eq("organization_id", organizationId), "finish");
    if (!row?.enabled || !row.setup_completed_at) await log(auth, "setup_finish");
    return stateResult(auth);
  });
}

/** 회사 전체 멈추기(답장 권한) · 다시 켜기(어드민). */
export async function setAiPaused(paused: boolean): Promise<AiSetupStateResult> {
  return guarded(paused === false ? "resume" : "pause", "pause", async (auth) => {
    if (typeof paused !== "boolean") return fail("invalid");
    const before = await readSettings(auth.service, auth.organizationId);
    const client = await getSessionSupabaseClient(auth.session);
    const { error } = await client.rpc("ai_org_set_paused", { p_organization_id: auth.organizationId, p_paused: paused });
    if (error) {
      if (error.code === "42501") return fail("forbidden");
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
