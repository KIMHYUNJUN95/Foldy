// 「유라에게 묻기」 — 모델을 부르기 전 문 하나(Y2 가 답을 만들기 전에 부른다). 설계: docs/product/51b-yura-chat-design.md §5
//
// 새 권한 길을 만들지 않는다 — 회사 AI 의 기존 판정을 그대로 쓴다:
//   국외 처리 동의(`overseasBlock`) → 회사 AI 켜기 문(`readOrgAiSwitch`: 켜짐 + 멈추지 않음) → 회사 · 플랫폼 한도(`guestAiCapsFor` · `assistCapReached`).
// 실제 한도 차감은 모델을 부를 때 `yura_run_reserve`(kind 'yura_chat' · 'yura_memory' — 보호선 · 사람별 하루 한도 포함, §5-4)가 한다 — 여기는 읽기만.

import "server-only";

import { overseasBlock, readOrgAiSwitch } from "@/lib/ai/org-settings-server";
import { readYuraMemoryEnabled } from "@/lib/ai-yura/chat/chat-store";
import { assistCapReached, guestAiCapsFor } from "@/lib/guest-messages/ai-assist-server";
import { hasAnthropicKey, isGuestAiFake } from "@/lib/guest-messages/ai-config";
import type { getSupabaseServiceClient } from "@/lib/supabase/service";

type Service = ReturnType<typeof getSupabaseServiceClient>;

export type YuraChatBlock =
  /** 플랫폼에 모델 키가 없다(회사가 고칠 수 없음). */
  | "unavailable"
  /** 국외 처리 동의를 거뒀다. */
  | "consent_required"
  /** 회사 AI 가 꺼져 있거나(세팅 전 포함) 멈춰 있다. */
  | "ai_off"
  /** 회사 한도가 0. */
  | "cap_zero"
  /** 이번 달 한도를 다 썼다. */
  | "cap_reached"
  /** 확인하지 못했다 — 켜짐으로 보지 않는다. */
  | "failed";

export type YuraChatGate =
  /** memory = 회사 설정 「유라 기억」(읽지 못하면 꺼짐으로). 꺼져 있으면 기억을 만들지도 쓰지도 않는다. */
  { ok: true; memory: boolean } | { ok: false; reason: YuraChatBlock };

/**
 * 한도 읽기. `aiCapBlocked`(run-budget)와 같은 규칙 · 같은 함수지만, 읽지 못하면 「막지 않음」이 아니라 failed 로 닫는다.
 */
async function readCap(service: Service, organizationId: string, now: Date): Promise<"zero" | "reached" | "failed" | null> {
  try {
    if ((await guestAiCapsFor(service, organizationId)).orgCapMicroUsd <= 0) return "zero";
    return (await assistCapReached(service, organizationId, now)) ? "reached" : null;
  } catch {
    return "failed";
  }
}

/**
 * 답을 만드는 모델을 부를 수 있나 — 플랫폼 키가 있거나 로컬 시험용 가짜 모드.
 * 질문 문(아래)과 입구(서버 한 장의 `chat` — `readYuraDoors`)가 이 함수 하나로 본다.
 */
export function hasYuraModelKey(): boolean {
  return hasAnthropicKey() || isGuestAiFake();
}

/**
 * 회사 id 는 세션에서 온 값만(`getYuraChatAccess().owner.organizationId`).
 * 판정 순서(51b §5-1): 동의 → 회사 AI 켜기 문 → 한도. 앞 단계가 막으면 뒤 단계를 읽지 못했어도 앞 단계의 이유를 준다
 * (동의를 거둔 회사는 켜기 문을 읽지 못해도 consent_required). 어느 단계든 읽지 못하면 그 자리에서 failed — 켜짐으로 보지 않는다.
 *
 * `skipCap` = 한도 단계를 빼고 본다(읽지도 않는다). 모델을 더 부르지 않는 자리에서만 쓴다 — 기억 저장 직전(§10-1 ⑤-1):
 * 그 요약의 비용은 이미 정산됐으니, 그 정산으로 한도에 닿았다고 요약을 버리면 돈만 낸 셈이 된다.
 */
export async function checkYuraChatGate(
  service: Service,
  organizationId: string,
  now = new Date(),
  options: { skipCap?: boolean } = {},
): Promise<YuraChatGate> {
  if (!hasYuraModelKey()) return { ok: false, reason: "unavailable" };
  const [consent, orgSwitch, cap, memory] = await Promise.all([
    overseasBlock(service, organizationId),
    readOrgAiSwitch(service, organizationId),
    options.skipCap ? null : readCap(service, organizationId, now),
    readYuraMemoryEnabled(service, organizationId),
  ]);
  if (consent === "consent_required") return { ok: false, reason: "consent_required" };
  if (consent === "failed") return { ok: false, reason: "failed" };
  if (orgSwitch === "off") return { ok: false, reason: "ai_off" };
  if (orgSwitch === "unknown") return { ok: false, reason: "failed" };
  if (cap === "zero") return { ok: false, reason: "cap_zero" };
  if (cap === "reached") return { ok: false, reason: "cap_reached" };
  if (cap === "failed") return { ok: false, reason: "failed" };
  return { memory: memory === true, ok: true };
}
