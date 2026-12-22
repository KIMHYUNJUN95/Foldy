/**
 * 유라(AI 비서) 보이기 판정 — 순수. 서버(`readYuraSnapshot` · GET `/api/yura/snapshot`)가 이걸로 정하고 화면은 그 결과만 따른다.
 * 51a §2 권한 · 2026-12-14 확정: `guest_messages.view` 단계(매니저 · 어드민)만, 회사가 AI 를 끄면 완전히 숨김.
 */

import type { Capability } from "@/config/capabilities";

export function canSeeYura(capabilities: readonly Capability[], orgAiEnabled: boolean): boolean {
  return orgAiEnabled && capabilities.includes("guest_messages.view");
}

/**
 * 「유라에게 묻기」(채팅) 입구를 보일까 — 떠 있는 유라와 따로 본다(2026-12-22 Y4b, 51b §12-1): 손님 메시지 권한이 없는 스태프도 물을 수 있다.
 * 조건은 질문 문(`checkYuraChatGate`)이 **회사 설정으로** 막는 것과 같다 — 답을 만드는 모델 키 · 회사 AI 켜기 문(켜짐 + 멈추지 않음) ·
 * 국외 처리 동의(거두지 않음) · 회사 한도 0 아님. 그래서 「줄은 보이는데 누르면 늘 막히는」 회사가 없다.
 * 이번 달 한도를 다 쓴 것 · 사람별 하루 한도는 보지 않는다 — 달마다 · 날마다 풀리는 상태라 입구는 두고, 질문할 때 이유를 말해 준다.
 * `member` = 그 회사 사람으로 로그인해 대화 주인이 될 수 있음(`yuraOwnerFromSession` — 운영자 지원 보기는 아님).
 * 실제 질문은 서버(`checkYuraChatGate` · `withAccess`)가 다시 막는다 — 이 값은 입구를 보일지뿐.
 */
export function canAskYura(input: { consentOk: boolean; hasModelKey: boolean; member: boolean; orgCapMicroUsd: number; orgSwitchOn: boolean }): boolean {
  return input.member && input.hasModelKey && input.orgSwitchOn && input.consentOk && input.orgCapMicroUsd > 0;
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
