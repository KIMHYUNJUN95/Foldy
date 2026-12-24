import "server-only";

import { consentAllows, consentStates, importBlocker, textMapOf, type ConsentRule, type ConsentStates } from "@/lib/ai/setup-model";
import type { DraftProfile } from "@/lib/guest-messages/ai-business-context";
import type { getSupabaseServiceClient } from "@/lib/supabase/service";

type ServiceClient = ReturnType<typeof getSupabaseServiceClient>;

/**
 * 「이 회사의 AI 가 켜져 있나」 — 초안 · 비슷한 답장 · 밤 후보 · 유라 · 매일 가져오기가 모두 이 문 하나를 본다(51a §12-3).
 * 켜짐 = `enabled` 이고 멈춤(`paused_at`)이 아님. 줄이 없으면 꺼짐(세팅 마법사를 아직 안 마친 회사).
 * 읽기 실패는 한 번 다시 읽고, 그래도 실패하면 `unknown` — 켜짐으로 보지 않는다(멈춘 회사의 손님 글을 밖으로 보내지 않게).
 * 시험 채팅과 사람이 누른 가져오기(지난 대화 · Beds24)는 켜기 전에도 하므로 `aiImportBlock` 을 본다.
 */
export async function readOrgAiSwitch(service: ServiceClient, organizationId: string): Promise<"on" | "off" | "unknown"> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const { data, error } = await service.from("ai_org_settings").select("enabled, paused_at").eq("organization_id", organizationId).maybeSingle();
    if (!error) return data?.enabled === true && !data.paused_at ? "on" : "off";
    if (attempt === 1) console.error("[ai-org-settings] switch read failed", error.code);
  }
  return "unknown";
}

export async function isOrgAiOn(service: ServiceClient, organizationId: string): Promise<boolean> {
  return (await readOrgAiSwitch(service, organizationId)) === "on";
}

/** 동의 줄(거둔 것 포함)을 읽어 지금 판 기준 상태로. 읽기 실패는 던진다(동의를 모르면 진행하지 않는다). */
export async function loadAiConsents(service: ServiceClient, organizationId: string): Promise<ConsentStates> {
  const { data, error } = await service
    .from("ai_consents")
    .select("id, kind, text_version, signed_at, signed_by, revoked_at, revoked_by")
    .eq("organization_id", organizationId);
  if (error) throw new Error(`ai consents read failed: ${error.code}`);
  return consentStates(data ?? []);
}

/**
 * 지난 대화에서 새 자료(비슷한 답 짝 · 밤 답 후보)를 만들어도 되나 — AI 가 켜져 있고 두 동의가 살아 있는 회사.
 * 읽기 실패는 안 됨. 모델을 부르기 전에 돈 · 자료를 아끼는 문이고, 저장 직전의 마지막 문은 DB 트리거 `ai_past_material_guard_insert` 다.
 */
export async function canUsePastConversations(service: ServiceClient, organizationId: string): Promise<boolean> {
  try {
    return (await pastUseBlock(service, organizationId)) === null;
  } catch (error) {
    console.error("[ai-org-settings]", error instanceof Error ? error.message : "consents read failed");
    return false;
  }
}

/**
 * 지난 대화로 새 일을 못 하는 이유 — 화면이 이유를 보여 줄 때 쓴다. 동의 읽기 실패는 던진다.
 * 차례: 동의를 거둠 → 멈춤 · 꺼짐 → 동의 기록 없음. 거둔 회사에 「먼저 켜 주세요」라고 하지 않고, AI 를 켠 적 없는 회사에는 「꺼져 있다」고 말한다.
 * 두 동의 모두 살아 있어야(옛 판도 됨) 한다. 지난 대화 동의가 없는 회사도 AI 자체는 쓴다(`overseasBlock` 은 해외 처리 동의만 본다) — 여기서만 막힌다(51a §12-4 결정 5 · 7).
 */
export async function pastUseBlock(service: ServiceClient, organizationId: string): Promise<"consent_required" | "ai_disabled" | null> {
  const [consents, on] = await Promise.all([loadAiConsents(service, organizationId), isOrgAiOn(service, organizationId)]);
  const { past_conversation_use: past, overseas_processing: overseas } = consents;
  if (past.withdrawn || overseas.withdrawn) return "consent_required";
  if (!on) return "ai_disabled";
  return consentAllows(past, "live") && consentAllows(overseas, "live") ? null : "consent_required";
}

/** 사람이 누른 가져오기를 지금 하면 안 되는 이유(판정은 `importBlocker` — 동의 > 멈춤). 읽기 실패는 던진다(모르면 진행하지 않는다). */
export async function aiImportBlock(service: ServiceClient, organizationId: string, kind: "past" | "beds24"): Promise<"consent_required" | "ai_disabled" | null> {
  const [consents, settings] = await Promise.all([
    loadAiConsents(service, organizationId),
    service.from("ai_org_settings").select("enabled, paused_at, setup_completed_at").eq("organization_id", organizationId).maybeSingle(),
  ]);
  if (settings.error) throw new Error(`ai settings read failed: ${settings.error.code}`);
  return importBlocker(kind, consents, settings.data);
}

/**
 * 해외 AI(Claude · Voyage)로 **보내기 직전의 마지막 문** — 살아 있는(거두지 않은) 해외 처리 동의가 있는 회사만 true(51a §12-4).
 * 동의 기록이 없는 회사 · 거둔 회사는 보내지 않는다. 옛 판 동의는 통과. 읽기 실패는 보내지 않는다.
 * 멈춤 · 꺼짐은 보지 않는다(멈춰도 사람이 누른 참고 자료 읽기 · 시험 채팅은 된다).
 */
export async function canSendOverseas(service: ServiceClient, organizationId: string): Promise<boolean> {
  return (await overseasBlock(service, organizationId)) === null;
}

/** 같은 판정 + 이유 — 동의 없음 · 거둠(`consent_required`)과 읽기 실패(`failed`, 동의가 없다고 말하지 않는다)를 나눈다. */
export async function overseasBlock(service: ServiceClient, organizationId: string): Promise<"consent_required" | "failed" | null> {
  return overseasConsentBlock(service, organizationId, "live");
}

/**
 * 번역(DeepL)만 쓰는 문 — AI 동의 필수(2026-12-24)와 따로다: 해외 처리 동의를 **거둔** 회사만 막고, 기록이 없는 회사는 그대로 번역한다.
 * AI 호출에는 쓰지 않는다(`overseasBlock`).
 */
export async function translationBlock(service: ServiceClient, organizationId: string): Promise<"consent_required" | "failed" | null> {
  return overseasConsentBlock(service, organizationId, "not_withdrawn");
}

async function overseasConsentBlock(service: ServiceClient, organizationId: string, rule: ConsentRule): Promise<"consent_required" | "failed" | null> {
  try {
    const { overseas_processing } = await loadAiConsents(service, organizationId);
    return consentAllows(overseas_processing, rule) ? null : "consent_required";
  } catch (error) {
    console.error("[ai-org-settings]", error instanceof Error ? error.message : "consents read failed");
    return "failed";
  }
}

/** 초안 지시문에 넣을 회사 말투. 회사가 저장한 적 없거나 읽지 못하면 null(= 예전과 같은 지시문). */
export async function loadDraftProfile(service: ServiceClient, organizationId: string): Promise<DraftProfile | null> {
  const { data, error } = await service
    .from("ai_org_settings")
    .select("guest_display_name, tone, emoji, languages, signature, profile_saved_at")
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (error) console.error("[ai-org-settings] profile read failed", error.code);
  if (!data?.profile_saved_at) return null;
  return { guestDisplayName: data.guest_display_name ?? "", tone: data.tone, emoji: data.emoji, languages: data.languages, signature: textMapOf(data.signature) };
}
