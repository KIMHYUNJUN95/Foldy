// 사용자 관리 문 — 순수 판정(서버 전용 import 없음). 메뉴(`src/config/navigation.ts`) · 화면 문(`/admin/users` · `/mobile/users`) ·
// 서버 액션(`src/actions/users.ts`)이 **같은 함수**를 쓴다 — 메뉴 = 화면 문 = 액션(0-G G1 항목 9, 안 C, 2026-12-09).
// 세션 · cookies 에 묶이지 않고 값만 받는다(앱 Bearer API 재사용, docs/planning/23 §6-1).
// 설계: docs/engineering/14-permission-architecture.md · docs/engineering/17-appendix/17e-0G.md (G-D1 고침)

import { evaluateCapability } from "@/config/capabilities";
import type { Role } from "@/config/roles";

/**
 * 그 회사에서 사용자를 관리할 수 있나 — 그 회사 멤버십 역할(대표 · 전무 기본) + 그 회사 `user.manage` 개인 부여, 또는
 * **그 회사 활성 멤버인 플랫폼 운영자**(G-D1: 운영자는 활성 멤버 회사 안에서 모든 키). 멤버십이 없으면 운영자여도 · 부여가 있어도 false.
 */
export function canManageUsersInOrg(input: { orgRole: Role | null; granted: boolean; platformOperator: boolean }): boolean {
  if (!input.orgRole) return false;
  if (input.platformOperator) return true;
  // denied 는 G2 에서 연결 — 지금은 대표 · 전무가 차단 대상이 아니라 결과 차이 없음(17e G2, 2026-12-09 판정).
  return evaluateCapability({ capability: "user.manage", role: input.orgRole, granted: input.granted, denied: false });
}

/**
 * 대표만 주고 거두는 키(`developerOnly` 표시 — `user.manage` 위임)를 다룰 수 있나 — 그 회사 대표(owner), 또는 그 회사 활성
 * 멤버인 플랫폼 운영자. 전무 · `user.manage` 를 위임받은 사람은 못 한다(다시 위임하면 권한이 번진다, 2026-07-13).
 */
export function canDelegateOwnerOnlyKeys(input: { orgRole: Role | null; platformOperator: boolean }): boolean {
  if (!input.orgRole) return false;
  return input.orgRole === "owner" || input.platformOperator;
}
