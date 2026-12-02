// 회사별 설정(organization_settings) 서버 읽기. 순수 판정은 org-settings-model.ts.
// 설계: docs/engineering/04-data-model.md 「organization_settings」 · 17a-0ABE.md 「0-A ③ ④ ⑤」.
//
//   * 행이 없으면 새 회사 기본값(발송 꺼짐 · 원문 기록 꺼짐 · MRZ 필수 · 한도 = 플랫폼 기본).
//   * 표가 아직 없으면(마이그레이션 202612020007 전 — 42P01 · PGRST205) 「env 를 따른다」 값 — 지금 동작 그대로, 로그 한 줄.
//   * 그 밖의 읽기 오류 · 예외는 닫힌 쪽(새 회사 기본값 — 발송 · 원문 기록 꺼짐, MRZ 필수), 로그 한 줄.
//   * 서버 전용 — **service 클라이언트로 부른다.** authenticated 에는 표 권한이 없다(검토 L6 — 설정 화면 생길 때 다시 연다).

import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { businessPhrase } from "@/lib/guest-messages/ai-business-context";
import {
  NEW_ORG_SETTINGS,
  envAllowsCapture,
  envAllowsSend,
  orgSettingsFromRow,
  orgSettingsOnReadError,
  type OrgSettings,
  type OrgSettingsRow,
} from "@/lib/org-settings-model";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- 여러 클라이언트 타입(Database 제네릭 · checkin 등)을 받는다.
type AnyClient = SupabaseClient<any, any, any>;

const SETTINGS_COLUMNS =
  "guest_ai_monthly_cap_micro_usd, translation_monthly_char_cap, recruit_ingest_enabled, guest_messages_send_enabled, beds24_webhook_capture_messages, checkin_kiosk_require_mrz, ai_business_description";

export async function getOrgSettings(db: AnyClient, organizationId: string): Promise<OrgSettings> {
  try {
    const { data, error } = await db
      .from("organization_settings")
      .select(SETTINGS_COLUMNS)
      .eq("organization_id", organizationId)
      .maybeSingle();
    if (error) {
      const settings = orgSettingsOnReadError(error.code);
      console.error("[org-settings] read failed", {
        code: error.code,
        fallback: settings === NEW_ORG_SETTINGS ? "closed" : "env",
      });
      return settings;
    }
    return orgSettingsFromRow((data as OrgSettingsRow | null) ?? null);
  } catch {
    console.error("[org-settings] read threw — closed");
    return NEW_ORG_SETTINGS;
  }
}

/** 손님 메시지 실제 발송 = env 비상 스위치(GUEST_MESSAGES_SEND_ENABLED=1) AND 회사 칸. */
export async function isGuestMessageSendEnabledForOrg(db: AnyClient, organizationId: string): Promise<boolean> {
  if (!envAllowsSend(process.env.GUEST_MESSAGES_SEND_ENABLED, true)) return false;
  const settings = await getOrgSettings(db, organizationId);
  return envAllowsSend(process.env.GUEST_MESSAGES_SEND_ENABLED, settings.guestMessagesSendEnabled);
}

/** 웹훅 메시지 원문 기록 = env(BEDS24_WEBHOOK_CAPTURE_MESSAGES=1) AND 회사 칸. */
export async function isWebhookCaptureEnabledForOrg(db: AnyClient, organizationId: string): Promise<boolean> {
  if (!envAllowsCapture(process.env.BEDS24_WEBHOOK_CAPTURE_MESSAGES, true)) return false;
  const settings = await getOrgSettings(db, organizationId);
  return envAllowsCapture(process.env.BEDS24_WEBHOOK_CAPTURE_MESSAGES, settings.beds24WebhookCaptureMessages);
}

/** AI 지시문에 넣을 「어떤 숙소인가」 구절 — 회사 설명, 없으면 회사 이름만 쓴 일반 문장. */
export async function getOrgAiBusinessPhrase(
  db: AnyClient,
  organizationId: string,
  settings?: OrgSettings,
): Promise<string> {
  const resolved = settings ?? (await getOrgSettings(db, organizationId));
  if (resolved.aiBusinessDescription?.trim()) {
    return businessPhrase({ description: resolved.aiBusinessDescription, organizationName: null });
  }
  let name: string | null = null;
  try {
    const { data } = await db.from("organizations").select("name").eq("id", organizationId).maybeSingle();
    name = (data as { name?: string | null } | null)?.name ?? null;
  } catch {
    name = null;
  }
  return businessPhrase({ description: null, organizationName: name });
}
