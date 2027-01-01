// 앱 「업무 요청」 — `/api/app/v1/requests/**` 의 요청 · 응답 약속(docs/planning/23a §7-30).
// 서버 모듈 없음(이 폴더의 규칙은 `errors.ts` 머리). 묶음 0 은 사진 보기 주소 하나만 — 목록 · 상세 · 신고 · 처리는 묶음 1부터 더한다.
//
// 앱이 지킬 것
//  - 사진은 비공개 버킷에 있다. 저장된 주소를 그대로 열지 않고, 버킷 안 경로(`{회사}/{폴더}/{기록}/{파일}`)를 이 주소로 보내
//    **5분짜리** 보기 주소를 받는다. 받은 주소를 기기에 저장하지 않고 기록 · 오류 보고에 싣지 않는다. 만료되면 다시 받는다.
//  - 한 번에 `REQUEST_PHOTO_URLS_MAX` 개까지. 넘거나 경로 모양이 하나라도 틀리면 400 `invalid_request`(전체 거절).
//  - `url: null` = 열 수 없는 사진이다(권한 없음 · 다른 회사 · 파일 없음 — 어느 쪽인지는 알려 주지 않는다). 자리 표시 그림으로 그린다.
//  - 회사는 서버가 토큰으로 정한다. 경로의 회사가 그 회사가 아니면 `null` 이다.
import type { AppApiError } from "./errors";

export const REQUEST_PHOTO_URLS_PATH = "/api/app/v1/requests/photo-urls";

/** 한 번에 물을 수 있는 사진 수 — 한 기록의 사진 한도(요청 5 · 할 일 20)를 덮는다. */
export const REQUEST_PHOTO_URLS_MAX = 20;
/** 경로 하나의 글자 수 한도. */
export const REQUEST_PHOTO_PATH_MAX_LENGTH = 300;

type Parsed<T> = { ok: true; value: T } | { ok: false };
const BAD = { ok: false } as const;

export type AppRequestPhotoUrlsRequest = { paths: string[] };

export type AppRequestPhotoUrl = {
  /** 보낸 경로 그대로. */
  path: string;
  /** 5분짜리 보기 주소. 열 수 없으면 null. */
  url: string | null;
};

export type AppRequestPhotoUrlsSuccess = {
  ok: true;
  /** 보낸 순서대로(같은 경로는 한 번만). */
  urls: AppRequestPhotoUrl[];
  /** 주소가 살아 있는 시간(초). */
  expiresInSeconds: number;
};
export type AppRequestPhotoUrlsResponse = AppRequestPhotoUrlsSuccess | AppApiError;

/**
 * `{ paths: string[] }` — 1개 이상 · 한도 이하, 글자만. 경로 칸의 모양(회사 · 폴더 · 칸 수)은 서버가 본다.
 * 같은 경로는 한 번만 남긴다.
 */
export function parseRequestPhotoUrls(body: unknown): Parsed<AppRequestPhotoUrlsRequest> {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return BAD;
  const raw = (body as { paths?: unknown }).paths;
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > REQUEST_PHOTO_URLS_MAX) return BAD;
  const paths: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string" || item.length === 0 || item.length > REQUEST_PHOTO_PATH_MAX_LENGTH) return BAD;
    if (!paths.includes(item)) paths.push(item);
  }
  return { ok: true, value: { paths } };
}
