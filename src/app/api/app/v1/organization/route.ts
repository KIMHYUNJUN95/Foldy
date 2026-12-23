import { requireAppSession } from "@/lib/app-api/auth";
import { parseSwitchOrganizationRequest } from "@/lib/app-api/contract/auth";
import { switchActiveOrganization } from "@/lib/app-api/organization-switch-core";
import { appError, appJson, readJsonBody } from "@/lib/app-api/respond";

export const dynamic = "force-dynamic";

/**
 * 회사 바꾸기 — 웹 `switchOrganization` 과 같은 본체. **엄격 확인**(Auth 서버 사용자 확인 + 잠금 표)을 지난 사람만.
 * 요청의 회사 id 는 「내 활성 소속 중에서 고르기」에만 쓴다 — 소속이 아니면 403. 다음 요청부터 세션이 그 회사를 고른다.
 */
export async function POST(request: Request) {
  const context = await requireAppSession(request, "strict");
  if (!context.ok) return context.response;

  const body = await readJsonBody(request);
  const parsed = body.ok ? parseSwitchOrganizationRequest(body.value) : null;
  if (!parsed?.ok) return appError("invalid_request");

  const result = await switchActiveOrganization({ userId: context.value.userId, organizationId: parsed.value.organizationId });
  if (result.ok) return appJson({ ok: true, organizationId: parsed.value.organizationId.toLowerCase() });
  return appError(result.error === "invalid" ? "invalid_request" : result.error);
}
