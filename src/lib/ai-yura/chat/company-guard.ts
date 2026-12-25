/**
 * 유라의 도구가 답하는 사이에 이 사람이 회사를 바꿨는가 — 모든 읽기 도구가 함께 쓰는 확인 하나(문서 51c 「Y5-7a 에서 정한 세부」).
 *
 * 도구는 질문을 시작할 때의 세션(회사 A)으로 돈다. 그런데 도구가 부르는 서버 액션 여럿은 세션을 **스스로 다시 읽고**,
 * 쿠키 클라이언트의 RLS 도 그 순간의 「지금 회사」를 본다. 라우트에서는 세션이 요청 안에 저장되지 않아(React `cache` 는 화면 렌더 안에서만)
 * 답 도중 회사를 B 로 바꾸면 A 로 읽은 값과 B 로 읽은 값이 섞이거나, A 에 있는 것이 「없음」 이 된다.
 *
 * 그래서 도구가 **끝난 뒤** 지금 회사를 한 번 읽어 다르면 답을 버린다(`runYuraTool` → `failed`). 판정 규칙은 세션과 같은 함수다.
 * 도구 한 번에 작은 읽기 한 묶음(세 줄, 한 번의 왕복)이다. A → B → A 로 되돌린 짧은 틈은 여기서 못 잡는다.
 */
import "server-only";

import { resolveActiveMembership } from "@/lib/active-organization";
import { getIdentityRows } from "@/lib/identity-rows";
import type { AppSession } from "@/lib/session";

export async function sameCompany(session: AppSession): Promise<boolean> {
  const identity = await getIdentityRows(session.user.id);
  // 프로필을 못 읽으면 「마지막에 쓴 회사」 를 모른다 — 세션도 이때는 만들지 않는다.
  if (!identity.profile) throw new Error("company_guard: no profile");
  const active = resolveActiveMembership(identity);
  return active?.membership.organization_id === session.organization.id;
}
