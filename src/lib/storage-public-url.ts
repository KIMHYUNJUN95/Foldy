// Storage 객체의 「저장용 표준 주소」(PMS 0-F 저장소 정리, 2026-12-08). 클라이언트 · 서버 공용 — 비밀값 없음.
//
// DB 의 `image_urls` 에는 `…/storage/v1/object/public/{버킷}/{경로}` 모양 주소를 저장한다(비공개 버킷이어도 같은 모양 —
// 화면은 `requestImageSrc()` 가 권한 확인 라우트로 바꿔 그린다). 예전엔 이 문자열을 만들려고 곳곳에서
// `storage.from(버킷).getPublicUrl(path)` 를 불렀다 — 「공개 주소」처럼 읽혀 헷갈리고, 서버 검사(`task-images.ts`)는
// 같은 규칙을 따로 다시 썼다. 이제 이 함수 하나가 만든다.
//
// **supabase-js `getPublicUrl()` 과 글자까지 같은 문자열**이어야 한다(저장된 주소 · 검사 · 참조 비교가 모두 문자열 비교).
// 그래서 그 구현을 그대로 따른다: 기준 주소 = `new URL("storage/v1", 기준 + "/")`(SupabaseClient), 경로 앞 `/` 제거
// (`_getFinalPath`), 전체를 `encodeURI`. 테스트 `storage-public-url.test.ts` 가 실제 supabase-js 와 비교해 고정한다.
// `encodeURIComponent` 를 쓰면 안 된다 — 확장자 없는 업로드 이름의 `svg+xml` 의 `+` 가 `%2B` 가 된다.

function storageBaseHref(rawBaseUrl: string | undefined): string | null {
  const trimmed = rawBaseUrl?.trim();
  if (!trimmed || !/^https?:\/\//i.test(trimmed)) return null;
  try {
    const base = new URL(trimmed.endsWith("/") ? trimmed : `${trimmed}/`);
    return new URL("storage/v1", base).href;
  } catch {
    return null;
  }
}

/**
 * 버킷 · 경로 → 저장용 표준 주소. 기준 주소(`NEXT_PUBLIC_SUPABASE_URL`)가 없거나 이상하면 null.
 * `baseUrl` 인자는 테스트용 — 앱은 넘기지 않는다.
 */
export function storagePublicObjectUrl(
  bucket: string,
  path: string,
  baseUrl: string | undefined = process.env.NEXT_PUBLIC_SUPABASE_URL,
): string | null {
  const href = storageBaseHref(baseUrl);
  if (!href) return null;
  return encodeURI(`${href}/object/public/${bucket}/${path.replace(/^\/+/, "")}`);
}

/** 업로드 직후 저장할 주소 — 기준 주소가 없으면 던진다(그때는 Supabase 클라이언트도 만들어지지 않는다). */
export function requireStoragePublicObjectUrl(bucket: string, path: string): string {
  const url = storagePublicObjectUrl(bucket, path);
  if (!url) throw new Error("upload_failed");
  return url;
}
