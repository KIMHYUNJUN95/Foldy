import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { Capability } from "@/config/capabilities";
import { REQUEST_IMAGE_USER_FOLDERS } from "@/lib/request-image-folders";
import { requestImagesOwnedBy } from "@/lib/request-image-owners";
import type { AppSession } from "@/lib/session";
import type { getSupabaseServiceClient } from "@/lib/supabase/service";
import type { Database } from "@/types/database";

/**
 * 비공개 `request-images` 버킷 사진을 **누가 열 수 있는가** — 판정은 여기 하나다.
 * 웹 사진 라우트(`/api/request-images/[...path]`)와 앱 API(`POST /api/app/v1/requests/photo-urls`)가 같은 함수를 부른다
 * (docs/planning/23a §7-30). 쿠키를 읽지 않는다 — 세션과 DB 클라이언트는 부르는 쪽이 넘긴다.
 *
 * 규칙(문서: docs/engineering/05-rls-permissions.md 「request-images 비공개 버킷」):
 * - 세션의 선택 회사(= 경로 첫 칸)만. 다른 소속 회사 사진은 회사를 바꾼 뒤에 연다.
 * - 근태 정정 · 연차 사진은 올린 본인이나 근태 관리 · 연차 결재 권한만.
 * - 할 일 · 메모 · 제안 사진은 그 행을 읽을 수 있는 사람이나 올린 사람만.
 * - 버그 사진은 신고한 사람 · 검토자 · 운영자만.
 * - 그 밖의 폴더(분실물 · 고장 · 주문 · 리넨 · 게시판 …)는 그 회사 활성 멤버면 열린다.
 */

export const REQUEST_IMAGE_BUCKET_ID = "request-images";
export const REQUEST_IMAGE_SIGNED_URL_TTL_SECONDS = 300;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_SEGMENT = /^[A-Za-z0-9._-]+$/;

type ServiceClient = ReturnType<typeof getSupabaseServiceClient>;
/** 사용자 권한(RLS) 클라이언트 — 고른 회사 머리말이 실린 것. 행을 봐야 하는 폴더에서만 만든다(그래서 함수로 받는다). */
export type RequestImageRlsClient = () => SupabaseClient<Database> | Promise<SupabaseClient<Database>>;

type RestrictedFolder = "attendance-corrections" | "annual-leave-requests";

/**
 * 본인 = 그 파일을 올린 사람(storage.objects.owner_id). 기록의 image_urls 로 보면 남의 주소를 내 기록에 넣어 열 수 있었다.
 */
const RESTRICTED: Record<RestrictedFolder, Capability> = {
  "attendance-corrections": "attendance.manage",
  "annual-leave-requests": "leave.approve",
};

/** 폴더 → 경로 칸 수. 서버(service role)만 쓰는 폴더와 연차 폴더도 여기 있다. 교통비(`transport-reimbursements`)는 자기 서명 경로가 따로 있어 받지 않는다. */
const FOLDER_SEGMENTS: Record<string, number> = {
  ...Object.fromEntries(REQUEST_IMAGE_USER_FOLDERS.map((folder) => [folder, 4])),
  "annual-leave-requests": 4,
  "bug-reports": 4,
  "complaint-images": 4,
  "complaint-comment-images": 5,
};

type RowFolder = "task-images" | "task-update-images" | "suggestion-images";
const ROW_FOLDERS = new Set<string>(["task-images", "task-update-images", "suggestion-images"] satisfies RowFolder[]);
const BUG_FOLDER = "bug-reports";

type Found = { data: unknown; error: unknown };

/** 읽기 오류는 닫힘(거절) 그대로 두되 운영에서 원인을 찾을 수 있게 남긴다 — 경로 · 주소 · 사용자는 적지 않는다. */
function logFailure(what: string, folder: string, error: unknown) {
  const code = (error as { code?: unknown } | null)?.code;
  console.error(`[request-images] ${what} failed`, {
    folder,
    code: typeof code === "string" ? code : null,
  });
}

function found(folder: string, result: Found): boolean {
  if (result.error) {
    logFailure("row check", folder, result.error);
    return false;
  }
  return result.data != null;
}

/**
 * 버킷 안 경로 칸(이미 풀린 글자)이 우리가 아는 모양인가 — `{회사 uuid}/{아는 폴더}/…` 이고 칸 수가 폴더와 맞아야 한다.
 * 이상하면 null. `.` · `..` · 빗금 · 퍼센트 글자가 든 칸은 받지 않는다.
 */
export function checkRequestImageSegments(segments: readonly string[]): string[] | null {
  for (const seg of segments) {
    if (seg === "." || seg === ".." || !SAFE_SEGMENT.test(seg)) return null;
  }
  const [org, folder] = segments;
  if (segments.length < 3 || !UUID.test(org) || !(folder in FOLDER_SEGMENTS)) return null;
  if (segments.length !== FOLDER_SEGMENTS[folder]) return null;
  return [...segments];
}

/** 저장된 주소 모양 두 가지(public · 그냥 object). 경로 칸은 SAFE_SEGMENT 라 인코딩이 바꾸지 않는다. */
function storedUrlsFor(path: string): string[] {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!base) return [];
  try {
    const origin = new URL(base).origin;
    return [`${origin}/storage/v1/object/public/${REQUEST_IMAGE_BUCKET_ID}/${path}`, `${origin}/storage/v1/object/${REQUEST_IMAGE_BUCKET_ID}/${path}`];
  } catch {
    return [];
  }
}

/**
 * 사용자 세션(RLS)으로 그 사진을 가진 행이 하나라도 보이는가 — 앱 화면이 읽는 범위와 같다.
 * 할 일 RLS 는 지운 할 일도 참여자에게 보여 주므로(실시간 삭제 신호) 여기서 `deleted_at is null` 을 건다.
 */
async function visibleRowHasImage(folder: RowFolder, rlsClient: RequestImageRlsClient, organizationId: string, path: string): Promise<boolean> {
  const urls = storedUrlsFor(path);
  if (urls.length === 0) return false;
  // 고른 회사(= 경로의 회사, 호출 전에 세션 회사와 같은지 확인)를 머리말로 실은 클라이언트 — 「선택한 회사」 정책이 걸린다.
  const supabase = await rlsClient();
  if (folder === "task-images") {
    return found(
      folder,
      await supabase.from("tasks").select("id").eq("organization_id", organizationId).is("deleted_at", null).overlaps("image_urls", urls).limit(1).maybeSingle(),
    );
  }
  if (folder === "task-update-images") {
    return found(
      folder,
      await supabase
        .from("task_updates")
        .select("id, tasks!inner(organization_id, deleted_at)")
        .eq("tasks.organization_id", organizationId)
        .is("tasks.deleted_at", null)
        .overlaps("image_urls", urls)
        .limit(1)
        .maybeSingle(),
    );
  }
  const [suggestion, comment] = await Promise.all([
    supabase.from("staff_suggestions").select("id").eq("organization_id", organizationId).overlaps("image_urls", urls).limit(1).maybeSingle(),
    supabase.from("staff_suggestion_comments").select("id").eq("organization_id", organizationId).overlaps("image_urls", urls).limit(1).maybeSingle(),
  ]);
  return found(folder, suggestion) || found(folder, comment);
}

/**
 * 이 세션이 그 사진을 열 수 있는가. `segments` 는 `checkRequestImageSegments` 를 통과한 칸이어야 한다.
 * 확인을 못 하면(읽기 오류) 닫힌 쪽 — false.
 */
export async function canOpenRequestImage(
  session: AppSession,
  clients: { service: ServiceClient; rls: RequestImageRlsClient },
  segments: readonly string[],
): Promise<boolean> {
  const [organizationId, folder] = segments;
  const path = segments.join("/");
  const userId = session.user.id;
  const { service } = clients;

  // 세션의 선택 회사만(PMS 0-F, 2026-12-08 사용자 결정). 세션 조직은 이미 활성 멤버십으로 확인됐다.
  // 예전엔 세션 회사가 아니어도 그 회사 활성 멤버면 열었는데, 그 길을 쓰는 화면은 없었다(모든 화면 · 알림은 선택 회사 것만 그린다).
  // 다른 회사 사진은 회사를 바꾼 뒤에 연다 — 회사 바꾸기는 화면을 통째로 새로 읽는다.
  // 경로 검사는 uuid 를 대소문자 없이 받으므로 비교도 소문자로(공지 라우트와 같음).
  if (session.organization.id.toLowerCase() !== organizationId.toLowerCase()) return false;

  const capability = RESTRICTED[folder as RestrictedFolder] as Capability | undefined;
  if (capability) {
    if (!session.capabilities.includes(capability) && (await requestImagesOwnedBy(service, [path], userId)) !== true) return false;
  }

  // 올린 사람 = storage owner_id — 저장하기 전 미리 보기도 열린다.
  const rowFolder = ROW_FOLDERS.has(folder) ? (folder as RowFolder) : null;
  if (rowFolder) {
    if (!(await visibleRowHasImage(rowFolder, clients.rls, organizationId, path)) && (await requestImagesOwnedBy(service, [path], userId)) !== true) return false;
  }

  // 버그 사진은 서버(service role)가 올려 owner 가 없다. 폴더 칸 3 = 신고 id 라 그 신고의 주인 · 검토자로 본다(앱의 상세 읽기와 같은 규칙).
  if (folder === BUG_FOLDER) {
    const { data, error } = await service.from("bug_reports").select("reported_by_user_id").eq("id", segments[2]).eq("organization_id", organizationId).maybeSingle();
    if (error) logFailure("bug report check", folder, error);
    if (error || !data) return false;
    const allowed =
      data.reported_by_user_id === userId ||
      session.user.platformOperator || // 버그 신고 처리는 운영자 일(0-G G-D6)
      session.capabilities.includes("bug.review");
    if (!allowed) return false;
  }
  return true;
}

/** 5분짜리 서명 주소 하나. 못 만들면 null(파일이 없는지 · 다른 까닭인지는 알려 주지 않는다). 판정을 통과한 경로에만 부른다. */
export async function signRequestImage(service: ServiceClient, path: string): Promise<string | null> {
  const { data, error } = await service.storage.from(REQUEST_IMAGE_BUCKET_ID).createSignedUrl(path, REQUEST_IMAGE_SIGNED_URL_TTL_SECONDS);
  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
}
