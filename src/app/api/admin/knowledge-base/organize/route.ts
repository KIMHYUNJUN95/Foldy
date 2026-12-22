import { NextResponse } from "next/server";
import { canDoKbAction } from "@/config/ai-guest-policy";
import { organizePastReplies } from "@/lib/ai/kb-review-server";
import { getCurrentAppSession, hasOrganizationContext } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

/**
 * 「정리하기」 — 승인 대기에 쌓인 지난 직원 답장을 주제 · 건물별 답으로 정리한다(docs/product/51a §10-17).
 * 서버 액션이 아니라 라우트인 이유: 액션은 한 줄로 이어져 정리하는 동안(최대 45초) 승인 · 수정이 막힌다.
 * 회사는 세션에서만. 쓰기 권한(지원 보기는 거절). 한 번에 다 못 하면 `remaining` — 화면이 이어서 부른다.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 60;
const BUDGET_MS = 45_000;

const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

export async function POST() {
  const startedAt = Date.now();
  const session = await getCurrentAppSession().catch(() => null);
  if (!session || !hasOrganizationContext(session)) return json({ ok: false, error: "unauthorized" }, 401);
  if (!canDoKbAction("write", session.capabilities, session.supportMode)) return json({ ok: false, error: "forbidden" }, 403);
  const result = await organizePastReplies(
    { service: getSupabaseServiceClient(), now: () => new Date() },
    { organizationId: session.organization.id, deadline: startedAt + BUDGET_MS },
  );
  return json({ ok: true, ...result });
}
