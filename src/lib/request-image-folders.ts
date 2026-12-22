/**
 * `request-images` 버킷 — 브라우저(로그인 사용자 키)로 올리는 4칸 경로 `{조직}/{폴더}/{기록 id}/{파일}` 의 폴더 목록.
 *
 * 이 목록이 기준이다. DB 쪽은 `public.request_image_folder_open(폴더)` 함수 하나가 같은 목록을 들고 있고
 * (0-J J4 `202612170101_j4_rls_capabilities.sql` — 역할 인자를 뺐다. 옛 `request_image_folder_allows(폴더, 역할)` 은 J6 까지 남음).
 * 올리기 · 지우기 정책은 그 함수를 부른다. 읽기 정책(202611240001)은 폴더와 상관없이 「내가 1시간 안에 올린 것」만 연다.
 * 폴더를 하나 더하면: 여기 + 새 마이그레이션에서 그 함수를 `create or replace` — 정책은 다시 만들지 않는다.
 * 두 목록이 어긋나면 `src/lib/__tests__/request-image-folders-policy.test.ts` 가 실패한다.
 *
 * 여기 없는 폴더는 서버(service role)만 쓴다 — 정책을 거치지 않는다:
 * `bug-reports` · `complaint-images` · `complaint-comment-images`. 5칸 경로(교통비 · 휴가)는 따로 정책이 있다.
 */

/**
 * 그 조직 활성 멤버 누구나(아르바이트 포함) 올릴 수 있는 폴더.
 * 할 일 두 폴더는 2026-11-24(202611240001)부터 아르바이트도 허용 — 예전 「아르바이트 제외」 목록은 없앴다.
 */
export const REQUEST_IMAGE_FOLDERS_ALL_MEMBERS = [
  "lost-items",
  "lost-found-handling",
  "maintenance-reports",
  "maintenance-resolutions",
  "order-images",
  "linen-returns",
  "suggestion-images",
  "attendance-corrections",
  "board-posts",
  "board-comments",
  "task-images",
  "task-update-images",
] as const;

export const REQUEST_IMAGE_USER_FOLDERS = REQUEST_IMAGE_FOLDERS_ALL_MEMBERS;

export type RequestImageFolder = (typeof REQUEST_IMAGE_USER_FOLDERS)[number];

// 네 칸 경로의 세 번째 칸은 RLS가 UUID로 제한한다. 업무 모바일 정리 대상만 이 전용 공간에 둔다.
export const MOBILE_TASK_UPLOAD_DIR = "017477ab-724b-482c-825e-9008c628af04";
