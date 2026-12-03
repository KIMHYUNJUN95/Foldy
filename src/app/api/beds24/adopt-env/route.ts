import { NextResponse, type NextRequest } from "next/server";

import { requestMatchesSecret } from "@/lib/api-secret";
import { beds24AdoptEnvReady } from "@/lib/beds24/adopt-env-switch";
import { invalidateBeds24EnvAdoptCache } from "@/lib/beds24/env-adopt-guard";
import { adoptEnvBeds24Connection } from "@/lib/beds24/integration-adapter";
import { beds24IntegrationAdapterDeps } from "@/lib/beds24/integration-deps";
import { getOptionalBeds24ApiEnv } from "@/lib/env";
import { getPlatformHomeOrganizationId } from "@/lib/platform-home";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

// PMS 0-C-2b-1 앱 쪽 1회 단계 — env refresh 토큰을 기본 회사(PLATFORM_HOME_ORGANIZATION_ID)의 Beds24 예약 연결 줄 + 회사 비밀(Vault)로
// 옮기고, env 커서 · 쿨다운 · 계정 크레딧 줄을 그 연결 이름으로 복사한다(RPC beds24_adopt_env_state, 마이그레이션 202612030301).
// 크론이 아니다 — 운영자가 0-C-2b-2 배포 뒤 한 번 부른다(순서: 문서 17b-0C 「0-C-2b-2 구현」 — 배포 → 마이그레이션 → 기본 회사 env → adopt).
// 다시 불러도 같다. env 토큰은 지우지 · 취소하지 않는다. 토큰 · 비밀은 응답 · 로그에 넣지 않는다.
// CRON_SECRET(Authorization: Bearer)만 — 없으면 404, 틀리면 403. 코드 스위치(adopt-env-switch.ts)가 꺼져 있으면 409 not_ready(0-C-2b-2 부터 켜짐).

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET?.trim();
  if (!cronSecret) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  if (!requestMatchesSecret(request, [cronSecret])) return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });
  if (!beds24AdoptEnvReady()) return NextResponse.json({ ok: false, error: "not_ready" }, { status: 409 });

  const organizationId = getPlatformHomeOrganizationId();
  if (!organizationId) return NextResponse.json({ ok: false, error: "missing_home_organization" }, { status: 409 });
  const refreshToken = getOptionalBeds24ApiEnv()?.refreshToken;
  if (!refreshToken) return NextResponse.json({ ok: false, error: "missing_env_refresh_token" }, { status: 409 });

  const adopted = await adoptEnvBeds24Connection({ organizationId, refreshToken }, beds24IntegrationAdapterDeps());
  if (!adopted.ok) {
    return NextResponse.json({ ok: false, error: adopted.error }, { status: adopted.error === "unavailable" ? 502 : 409 });
  }
  // 연결 줄이 생겼다(상태 복사 성공 여부와 별개) — 이 인스턴스는 바로 env 토큰을 거절한다(세 번째 수정).
  invalidateBeds24EnvAdoptCache();

  const { data, error } = await getSupabaseServiceClient().rpc("beds24_adopt_env_state", {
    p_organization_id: organizationId,
    p_integration_id: adopted.integrationId,
  });
  if (error) {
    console.error("[beds24/adopt-env] state copy failed", error.code ?? "unknown");
    return NextResponse.json(
      { ok: false, error: "state_copy_failed", integrationId: adopted.integrationId, created: adopted.created },
      { status: 500 },
    );
  }
  return NextResponse.json({ ok: true, integrationId: adopted.integrationId, created: adopted.created, state: data });
}
