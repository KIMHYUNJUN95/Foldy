import "server-only";

import { requireAppSession } from "@/lib/app-api/auth";
import { parseRequestPhotoUrls, type AppRequestPhotoUrl, type AppRequestPhotoUrlsSuccess } from "@/lib/app-api/contract/requests";
import { appError, appJson, readJsonBody } from "@/lib/app-api/respond";
import { createAppUserClient } from "@/lib/app-api/supabase";
import { REQUEST_IMAGE_SIGNED_URL_TTL_SECONDS, canOpenRequestImage, checkRequestImageSegments, signRequestImage } from "@/lib/request-image-access";
import { hasOrganizationContext } from "@/lib/session-context";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

/**
 * 앱 「업무 요청」 API 의 몸통 — route 파일은 이 함수들만 부른다(docs/planning/23a §7-30).
 * 묶음 0: 사진 보기 주소. 판정은 웹 사진 라우트와 같은 함수(`request-image-access`)가 한다 — 여기는 세션 · 입력 검사 · 계약 모양만.
 *
 * 회사 · 사람은 토큰으로 만든 세션에서만 온다. 경로 · 주소 · 사용자는 기록하지 않는다.
 */

function logFailure(what: string, error: unknown) {
  // 오류 이름만 — 메시지에 경로가 섞일 수 있다.
  console.error("[app-api] requests failed", { what, name: error instanceof Error ? error.name : typeof error });
}

/**
 * `POST /api/app/v1/requests/photo-urls` — 버킷 안 경로들 → 5분 서명 주소.
 * 읽기라 `read` 수준(웹 사진 라우트와 같다). 모양이 틀린 경로가 하나라도 있으면 400, 열 수 없는 사진은 그 줄만 `url: null`.
 */
export async function handleRequestPhotoUrls(request: Request): Promise<Response> {
  const context = await requireAppSession(request, "read");
  if (!context.ok) return context.response;
  const { session, accessToken } = context.value;
  if (!hasOrganizationContext(session)) return appError("operator_only");

  const body = await readJsonBody(request);
  if (!body.ok) return appError("invalid_request");
  const parsed = parseRequestPhotoUrls(body.value);
  if (!parsed.ok) return appError("invalid_request");

  const checked: { path: string; segments: string[] }[] = [];
  for (const path of parsed.value.paths) {
    const segments = checkRequestImageSegments(path.split("/"));
    if (!segments) return appError("invalid_request");
    checked.push({ path, segments });
  }

  try {
    const service = getSupabaseServiceClient();
    // 행을 봐야 하는 폴더에서만 쓰인다 — 한 요청에 하나만 만든다.
    let userClient: ReturnType<typeof createAppUserClient> | null = null;
    const rls = () => (userClient ??= createAppUserClient(session, accessToken));
    const urls = await Promise.all(
      checked.map(async ({ path, segments }): Promise<AppRequestPhotoUrl> => {
        const allowed = await canOpenRequestImage(session, { service, rls }, segments);
        return { path, url: allowed ? await signRequestImage(service, segments.join("/")) : null };
      }),
    );
    return appJson({ ok: true, urls, expiresInSeconds: REQUEST_IMAGE_SIGNED_URL_TTL_SECONDS } satisfies AppRequestPhotoUrlsSuccess);
  } catch (error) {
    logFailure("photo-urls", error);
    return appError("failed");
  }
}
