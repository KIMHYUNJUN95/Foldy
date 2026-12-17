/**
 * 유라(AI 비서) 보이기 판정 — 순수. 서버(`readYuraSnapshot` · GET `/api/yura/snapshot`)가 이걸로 정하고 화면은 그 결과만 따른다.
 * 51a §2 권한 · 2026-12-14 확정: `guest_messages.view` 단계(매니저 · 어드민)만, 회사가 AI 를 끄면 완전히 숨김.
 */

import type { Capability } from "@/config/capabilities";

export function canSeeYura(capabilities: readonly Capability[], orgAiEnabled: boolean): boolean {
  return orgAiEnabled && capabilities.includes("guest_messages.view");
}

/** 유라 판의 「AI 설정」 줄 — 회사 설정을 만질 수 있는 사람. */
export function canManageYura(capabilities: readonly Capability[]): boolean {
  return capabilities.includes("guest_messages.manage");
}

/**
 * 회사 AI 켜짐 — **바꿀 자리는 여기 한 곳.** 「AI 도우미가 돌 수 있나」(임베딩 키) AND 회사 한 달 한도가 0 보다 큼
 * AND 회사 스위치(`readOrgAiSwitch` — 세팅을 마쳤고 멈추지 않음, 51a §12-3).
 */
export function orgGuestAiEnabled(input: { hasAssistKey: boolean; orgCapMicroUsd: number; orgSwitchOn: boolean }): boolean {
  return input.hasAssistKey && input.orgSwitchOn && input.orgCapMicroUsd > 0;
}
