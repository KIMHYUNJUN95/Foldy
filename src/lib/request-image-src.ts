// `request-images` 버킷 사진을 화면에 그릴 주소(2026-11-27). 버킷이 비공개라 저장된 공개 주소는 바로 열리지 않는다 —
// 우리 Storage 의 이 버킷 주소(공개 · 서명) 또는 버킷 안 경로를 `/api/request-images/...` 로 바꾸고, 그 라우트가
// 권한을 보고 서명 주소로 보낸다. 다른 버킷 · 다른 프로젝트 · 외부 주소 · blob: 은 그대로 둔다.
// 클라이언트 · 서버 어디서나 쓴다(비밀값 없음). 문서: docs/engineering/05-rls-permissions.md 「request-images 비공개 버킷」
// 2026-12-08(PMS 0-F): 공지 사진 버킷 `announcement-images` 도 비공개 — 그 버킷 주소는 `/api/announcement-images/...` 로 바꾼다.
// 버킷 안 경로(맨 앞 uuid)만 받은 경우는 지금처럼 request-images 로 본다.

const BUCKET = "request-images";
const ROUTE_PREFIX = "/api/request-images/";
const ANNOUNCEMENT_BUCKET = "announcement-images";
const ANNOUNCEMENT_ROUTE_PREFIX = "/api/announcement-images/";

/** 권한 확인 라우트 접두어 — 이 주소들은 302 로 서명 주소에 넘어가므로 `next/image` 최적화를 끈다. */
export const PRIVATE_IMAGE_ROUTE_PREFIXES = [ROUTE_PREFIX, ANNOUNCEMENT_ROUTE_PREFIX] as const;

export function isPrivateImageRoute(src: string): boolean {
  return PRIVATE_IMAGE_ROUTE_PREFIXES.some((prefix) => src.startsWith(prefix));
}

function markersFor(bucket: string): string[] {
  return [
    `/storage/v1/object/public/${bucket}/`,
    `/storage/v1/object/sign/${bucket}/`,
    `/storage/v1/object/authenticated/${bucket}/`,
    `/storage/v1/object/${bucket}/`,
  ];
}

const ROUTES: Array<{ prefix: string; markers: string[] }> = [
  { prefix: ROUTE_PREFIX, markers: markersFor(BUCKET) },
  { prefix: ANNOUNCEMENT_ROUTE_PREFIX, markers: markersFor(ANNOUNCEMENT_BUCKET) },
];
const BARE_PATH = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\//i;

function ourStorageHost(): string | null {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!base) return null;
  try {
    return new URL(base).host;
  } catch {
    return null;
  }
}

function routeFor(path: string, prefix: string = ROUTE_PREFIX): string | null {
  const segments = path.split("/");
  if (segments.some((seg) => seg === "" || seg === "." || seg === "..")) return null;
  return prefix + segments.map(encodeURIComponent).join("/");
}

// URL 파서는 `..` · `%2E%2E` 를 풀어 버린다 — 파싱 전에 날 문자열에서 거른다.
const DOT_SEGMENT = /(^|\/)(\.|%2e){1,2}(\/|$|\?|#)/i;

function pathFromStorageUrl(url: string): { path: string; prefix: string } | null {
  if (DOT_SEGMENT.test(url)) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  const host = ourStorageHost();
  if (!host || parsed.host !== host) return null;
  for (const route of ROUTES) {
    const marker = route.markers.find((m) => parsed.pathname.startsWith(m));
    if (!marker) continue;
    try {
      return { path: decodeURIComponent(parsed.pathname.slice(marker.length)), prefix: route.prefix };
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * 화면 `<img src>` 에 넣을 주소. 우리 request-images 사진이면 `/api/request-images/...`,
 * 우리 announcement-images 사진이면 `/api/announcement-images/...`, 아니면 받은 그대로.
 */
export function requestImageSrc(url: string | null | undefined): string {
  if (!url) return "";
  if (isPrivateImageRoute(url)) return url;
  if (BARE_PATH.test(url)) return routeFor(url) ?? url;
  const found = pathFromStorageUrl(url);
  if (!found) return url;
  return routeFor(found.path, found.prefix) ?? url;
}

/** 여러 장을 한 번에. */
export function requestImageSrcs(urls: readonly (string | null | undefined)[] | null | undefined): string[] {
  return (urls ?? []).map(requestImageSrc);
}
