import { NextResponse, type NextRequest } from "next/server";
import { canSeeConsoleAnnouncement } from "@/lib/admin-announcements";
import { filterAnnouncementsByTargetVisibility } from "@/lib/announcements";
import { loadAnnouncementAudienceMembers } from "@/lib/announcement-audience-server";
import { getCurrentAppSession, type AppSession } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import type { Database } from "@/types/database";

/**
 * 비공개 `announcement-images` 버킷 사진 열기(2026-12-08, PMS 0-F 저장소 정리). 화면 주소는 `requestImageSrc()` 가 만든다.
 * 경로 = `{조직 uuid}/{공지 uuid}/{파일 이름}`(올리기 정책 · `parseAnnouncementImagePath` 와 같은 모양).
 * 로그인 + **세션의 선택 회사 = 경로 첫 칸** + **그 공지(경로 둘째 칸)를 읽을 수 있는 사람**이면 5분짜리 서명 주소로 302.
 * 다른 회사 사진은 그 회사에 소속돼 있어도 403 — 회사를 바꾼 뒤에 연다(회사 바꾸기는 화면을 통째로 새로 읽는다).
 * 공지 읽기 판정은 기존 규칙을 그대로 쓴다(`canReadAnnouncementImages`): 게시 중 = 대상(`filterAnnouncementsByTargetVisibility`) 또는
 * 관리 콘솔을 쓰는 사람, 임시 저장 · 보관 = `canSeeConsoleAnnouncement`(작성자 · `announcement.manage`), 줄이 아직 없음
 * (작성 중 미리 보기) = `announcement.create`. 파일이 있는지는 권한 확인 전에 보지 않는다.
 * `?as=json` — 앱(Capacitor)은 서명 주소를 받아 앱 안 브라우저로 연다(`/api/request-images` 와 같은 규칙).
 * 문서: docs/engineering/05-rls-permissions.md 「2026-12-08 announcement-images 비공개 버킷」
 */
export const dynamic = "force-dynamic";

const BUCKET = "announcement-images";
const ROUTE_PREFIX = "/api/announcement-images/";
const SIGNED_URL_TTL_SECONDS = 300;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** 파일 이름 — 공지 저장 검사(`SAFE_FILENAME_RE`, 3~160자)와 같다. `.` · `..` 은 앞뒤 글자 규칙에 걸린다. */
const SAFE_FILENAME = /^[A-Za-z0-9][A-Za-z0-9_.-]*[A-Za-z0-9]$/;

const NO_STORE = { "Cache-Control": "no-store" };
/** 302 도 저장하지 않는다 — 회사 바꾸기 · 로그아웃 · 대상 바뀜 뒤 남은 302 로 열리지 않게(2026-12-08 독립 검사). */
const REDIRECT_CACHE = "private, no-store";
const ERROR_CODES = {
  400: "bad_request",
  401: "unauthorized",
  403: "forbidden",
  404: "not_found",
} as const;

function failure(code: keyof typeof ERROR_CODES, asJson: boolean) {
  if (asJson) return NextResponse.json({ error: ERROR_CODES[code] }, { status: code, headers: NO_STORE });
  return new NextResponse(null, { status: code, headers: NO_STORE });
}

/** 주소의 날 경로에서 버킷 안 경로 칸 셋을 꺼낸다. 이상하면 null. */
function parseSegments(pathname: string): [string, string, string] | null {
  if (!pathname.startsWith(ROUTE_PREFIX)) return null;
  const raw = pathname.slice(ROUTE_PREFIX.length).split("/");
  if (raw.length !== 3) return null;
  const segments: string[] = [];
  for (const part of raw) {
    let seg: string;
    try {
      seg = decodeURIComponent(part);
    } catch {
      return null;
    }
    segments.push(seg);
  }
  const [org, announcementId, filename] = segments as [string, string, string];
  if (!UUID.test(org) || !UUID.test(announcementId)) return null;
  if (filename.length < 3 || filename.length > 160 || !SAFE_FILENAME.test(filename)) return null;
  return [org, announcementId, filename];
}

type AnnouncementAccessRow = Pick<
  Database["public"]["Tables"]["announcements"]["Row"],
  | "id"
  | "organization_id"
  | "status"
  | "target_scope"
  | "target_tiers"
  | "target_employment_types"
  | "target_team_ids"
  | "created_by_user_id"
>;

/**
 * 이 사람이 그 공지의 사진을 볼 수 있나 — 공지 화면들이 쓰는 판정을 그대로 모은다(새 규칙 없음).
 * - 게시 중: 대상 판정 `filterAnnouncementsByTargetVisibility`(src/lib/announcements.ts — 모바일 목록 · 상세 · RLS 읽기 정책과 같은 규칙)
 *   또는 관리 콘솔 사용자(`announcement.create` · `announcement.manage` — 콘솔은 게시 중 공지를 모두 보여 준다, admin-announcements.ts).
 * - 임시 저장 · 보관: `canSeeConsoleAnnouncement`(src/lib/admin-announcements.ts — 작성자 · `announcement.manage`, RLS 와 같음).
 * - 줄이 아직 없음(작성 중 · 저장 전 미리 보기): `announcement.create`(올리기 권한과 같음). 운영자 따로 통과 없음(0-G G2).
 */
async function canReadAnnouncementImages(
  service: ReturnType<typeof getSupabaseServiceClient>,
  session: AppSession,
  organizationId: string,
  announcementId: string,
): Promise<boolean | "error"> {
  const { data, error } = await service
    .from("announcements")
    .select("id, organization_id, status, target_scope, target_tiers, target_employment_types, target_team_ids, created_by_user_id")
    .eq("organization_id", organizationId)
    .eq("id", announcementId)
    .maybeSingle();
  if (error) {
    console.error("[announcement-images] announcement check failed", { code: error.code ?? null });
    return "error";
  }
  // 0-G G2: 운영자 따로 통과 없음 — 세션 권한 목록(운영자 멤버는 이미 모든 키)과 그 회사 멤버십으로만.
  const caps = session.capabilities as readonly string[];
  const row = data as AnnouncementAccessRow | null;
  if (!row) return caps.includes("announcement.create");
  if (row.status === "published") {
    if (caps.includes("announcement.create") || caps.includes("announcement.manage")) return true;
    // 대상 판정 — 0-J J4: 단계 · 고용 형태 · 팀(공지 읽기 RLS `is_announcement_target` 과 같은 규칙).
    let members;
    try {
      members = await loadAnnouncementAudienceMembers(service, organizationId, { userIds: [session.user.id] });
    } catch {
      console.error("[announcement-images] audience check failed");
      return "error";
    }
    const memberByOrg = new Map(members.map((member) => [organizationId, member] as const));
    return filterAnnouncementsByTargetVisibility([row], memberByOrg).length > 0;
  }
  return canSeeConsoleAnnouncement(row, { userId: session.user.id, caps });
}

export async function GET(request: NextRequest) {
  const asJson = request.nextUrl.searchParams.get("as") === "json";
  const status = (code: keyof typeof ERROR_CODES) => failure(code, asJson);
  const segments = parseSegments(request.nextUrl.pathname);
  if (!segments) return status(400);

  const session = await getCurrentAppSession();
  if (!session) return status(401);
  // 세션 조직은 이미 활성 멤버십으로 확인됐다. 플랫폼 전용 세션(`platform`)은 uuid 가 아니라 여기서 걸린다.
  if (session.organization.id.toLowerCase() !== segments[0].toLowerCase()) return status(403);

  const service = getSupabaseServiceClient();
  const allowed = await canReadAnnouncementImages(service, session, segments[0], segments[1]);
  if (allowed !== true) return status(403);

  const path = segments.join("/");
  const { data, error } = await service
    .storage.from(BUCKET)
    .createSignedUrl(path, SIGNED_URL_TTL_SECONDS);
  if (error || !data?.signedUrl) return status(404);

  if (asJson) return NextResponse.json({ url: data.signedUrl }, { headers: NO_STORE });
  return NextResponse.redirect(data.signedUrl, {
    status: 302,
    headers: {
      "Cache-Control": REDIRECT_CACHE,
      "Referrer-Policy": "no-referrer",
    },
  });
}
