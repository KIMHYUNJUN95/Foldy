import "server-only";

import { bothConsentsSigned, consentStates, textMapOf, type ConsentStates } from "@/lib/ai/setup-model";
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

/** 거두지 않은 동의를 읽어 지금 판 기준 상태로. 읽기 실패는 던진다(동의를 모르면 진행하지 않는다). */
export async function loadAiConsents(service: ServiceClient, organizationId: string): Promise<ConsentStates> {
  const { data, error } = await service
    .from("ai_consents")
    .select("id, kind, text_version, signed_at, signed_by")
    .eq("organization_id", organizationId)
    .is("revoked_at", null);
  if (error) throw new Error(`ai consents read failed: ${error.code}`);
  return consentStates(data ?? []);
}

/**
 * 사람이 누른 가져오기를 지금 하면 안 되는 이유. 켜진 회사에서는 두 가져오기의 판정이 다르다:
 * 지난 대화는 켜져 있든 아니든 늘 이 판정(동의 둘 다 필요), Beds24 「지금 가져오기」는 켜지고 멈추지 않았으면 동의를 보지 않고 통과하며
 * 그렇지 않을 때만 이 판정을 쓴다(kb-import-server `importBlock`).
 * 마법사는 켜기 전(`enabled=false`)에 가져오므로 꺼져 있다는 것만으로는 막지 않는다 —
 * 멈춘 회사와 세팅을 끝낸 뒤 꺼진 회사는 `ai_disabled`, 나머지는 지금 판의 동의 둘 다 있어야 한다.
 * 읽기 실패는 던진다(모르면 진행하지 않는다).
 */
export async function aiImportBlock(service: ServiceClient, organizationId: string): Promise<"consent_required" | "ai_disabled" | null> {
  const [consents, settings] = await Promise.all([
    loadAiConsents(service, organizationId),
    service.from("ai_org_settings").select("enabled, paused_at, setup_completed_at").eq("organization_id", organizationId).maybeSingle(),
  ]);
  if (settings.error) throw new Error(`ai settings read failed: ${settings.error.code}`);
  const row = settings.data;
  if (row?.paused_at || (row?.setup_completed_at && !row.enabled)) return "ai_disabled";
  return bothConsentsSigned(consents) ? null : "consent_required";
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
