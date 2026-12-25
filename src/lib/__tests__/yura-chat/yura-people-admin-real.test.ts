/**
 * 유라 관리자 사람 · 초대 코드 · 직원 서류 · 채용 · 공지 읽음(Y5-7b) — 화면 본체를 대역하지 않고 가짜 DB 위에서 도구를 돌려 화면 값과 비교한다.
 * 문서 51c 「Y5-7b 에서 정한 세부」. 도구 쪽 규칙(입력 · 상한 · 묶음 고르기)은 `yura-people-admin.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

import { db, fakeClient, resetDb } from "./yura-fake-db";

const now = vi.hoisted(() => ({ dbLacks: null as null | string, notManager: false, session: null as unknown }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => fakeClient(false) }));
vi.mock("@/lib/supabase/server", () => ({ getSessionSupabaseClient: async () => fakeClient(true), getSupabaseServerClient: async () => fakeClient(true) }));
vi.mock("@/lib/session", () => ({ getCurrentAppSession: async () => now.session, hasOrganizationContext: (session: { organization: { id: string } }) => session.organization.id.length > 0 }));
// 가리기 쪽 · 공지 저장 쪽이 끌어오는 무관한 모듈만 대역.
vi.mock("@/actions/ai-handoffs", () => ({}));
vi.mock("@/actions/reservation-messages", () => ({}));
vi.mock("@/app/admin/messages/auto-actions", () => ({}));
vi.mock("@/lib/guest-messages/inbox-server", () => ({}));
vi.mock("@/lib/guest-messages/saved-replies-server", () => ({}));
vi.mock("@/lib/ai/access-codes-server", () => ({ maskStoredAccessCodes: async (_db: unknown, _org: string, texts: string[]) => texts.map((text) => text.replaceAll("4471#", "[code]")) }));
vi.mock("@/lib/guest-messages/guest-info-server", () => ({ loadBuildingGuestInfos: async () => [] }));
vi.mock("@/lib/buildings/catalog", () => ({ getOrgBuildingNames: async () => new Map() }));
vi.mock("@/lib/org-locale", () => ({ readOrgLocale: async () => ({ currencyCode: "USD", timezone: "America/Los_Angeles" }) }));
vi.mock("@/lib/notifications/create", () => ({ createImportantAnnouncementNotifications: async () => void db.writes.push("notification"), deleteAnnouncementNotifications: async () => void db.writes.push("notification") }));
// 판정 함수는 진짜를 쓰되, 시험이 키 하나 · 문 하나만 닫아 볼 수 있게 감싼다.
vi.mock("@/lib/capabilities-server", async (original) => {
  const real = await original<typeof import("@/lib/capabilities-server")>();
  return { ...real, memberCapabilities: async (...args: Parameters<typeof real.memberCapabilities>) => (await real.memberCapabilities(...args)).filter((key) => key !== now.dbLacks) };
});
vi.mock("@/lib/user-management-access", async (original) => {
  const real = await original<typeof import("@/lib/user-management-access")>();
  return { ...real, actorCanManageUsersInOrg: async (...args: Parameters<typeof real.actorCanManageUsersInOrg>) => !now.notManager && real.actorCanManageUsersInOrg(...args) };
});
vi.mock("@/lib/notifications/sources/activity-feed", () => ({}));
vi.mock("@/lib/activity-log", () => ({ logActivityAfterResponse: () => void db.writes.push("activity") }));

import { getAnnouncementReadStatusConsole } from "@/app/admin/announcements/actions";
import { getAdminAnnouncements } from "@/lib/admin-announcements";
import { peopleAdminLoaders } from "@/lib/ai-yura/chat/people-admin-loaders";
import { runYuraTool, YURA_BUNDLES } from "@/lib/ai-yura/tools/registry";
import { computeCapabilities } from "@/lib/capabilities-server";
import { generateInviteCode } from "@/lib/invite-code-gen";
import { listInvitesForActor } from "@/lib/invite-codes-server";
import { countApplicationsByStatus, listJobApplications } from "@/lib/recruit/applications";
import { countRoster } from "@/lib/staff-documents/roster";
import { loadStaffDocumentRoster } from "@/lib/staff-documents/roster-server";
import { loadUsableInviteCount, loadUserDirectory } from "@/lib/user-management-data";

const TOOLS = YURA_BUNDLES.filter((bundle) => ["people", "staff_documents", "recruit", "announcement_reads"].includes(bundle.key)).flatMap((bundle) => bundle.tools);
const ORG = "00000000-0000-4000-8000-00000000000a";
const OTHER = "00000000-0000-4000-8000-00000000000b";
const ID = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [BOSS, MGR, STAFF, MINSU, ANNA, ANNA2, LEFT, STRANGER] = [1, 2, 3, 4, 5, 6, 7, 8].map(ID) as [string, string, string, string, string, string, string, string];
const FIELD = ID(50);
const NOTICE = { archived: ID(403), draft: ID(402), main: ID(401), other: ID(499) };
const APP = { a: ID(301), b: ID(302), c: ID(303), other: ID(399) };
const TODAY = "2026-12-25";
const NOW = "2026-12-25T05:00:00Z";

type Tier = "admin" | "manager" | "staff";
const sessionOf = (tier: Tier, over: Record<string, unknown> = {}) => ({ capabilities: computeCapabilities(tier), enabledFeatures: ["recruit"], organization: { id: ORG }, supportMode: null, user: { id: { admin: BOSS, manager: MGR, staff: STAFF }[tier], preferredLanguage: "ko" }, ...over });
type Out = { ok: boolean; error?: string; data: Record<string, unknown>; evidence: unknown[] };
const run = async (name: string, input: Record<string, unknown> = {}, session: unknown = sessionOf("admin"), current: unknown = session) => {
  now.session = current;
  db.authUserId = (session as { user: { id: string } }).user.id;
  return (await runYuraTool(name, input, { context: null, session, surface: "admin", today: TODAY } as never, peopleAdminLoaders as never, TOOLS)) as unknown as Out;
};
const ok = async (name: string, input: Record<string, unknown> = {}, session: unknown = sessionOf("admin")) => {
  const result = await run(name, input, session);
  expect(result.ok, `${name} ${JSON.stringify(result)}`).toBe(true);
  return result.data;
};
const names = (list: unknown) => (list as { name: string }[]).map((item) => item.name);

const PEOPLE: [string, string, Tier, string, string][] = [
  [BOSS, "대표", "admin", ORG, "active"], [MGR, "매니저", "manager", ORG, "active"], [STAFF, "스태프", "staff", ORG, "active"], [MINSU, "민수", "staff", ORG, "active"],
  [ANNA, "안나", "staff", ORG, "active"], [ANNA2, "안나", "staff", ORG, "active"], [LEFT, "떠난이", "staff", ORG, "inactive"], [STRANGER, "남의직원", "staff", OTHER, "active"],
];
const membership = (user_id: string, tier: Tier, organization_id: string, status: string, n: number) => ({ created_at: `2026-01-${String(20 - n).padStart(2, "0")}T00:00:00Z`, id: ID(100 + n), joined_at: "2026-03-31T15:30:00Z", organization_id, status, team_id: n === 1 ? null : organization_id === ORG ? FIELD : ID(59), tier, updated_at: null, user_id });
const inviteRow = (n: number, over: Record<string, unknown> = {}) => ({ code: `SECRET-CODE-${n}`, created_at: `2026-12-${String(20 - n).padStart(2, "0")}T00:00:00Z`, created_by_user_id: BOSS, employment_type: null, expires_at: "2026-12-30T14:59:59Z", id: ID(200 + n), is_active: true, issued_by_user_id: BOSS, max_uses: 3, name: `현장 초대 ${n}`, organization_id: ORG, tier: "staff", updated_at: null, used_count: 1, ...over });
const document = (user_id: string, over: Record<string, unknown> = {}) => ({ card_number: "CARD-NO-9988", expires_on: "2028-01-01", id: `d-${user_id}`, is_current: true, kind: "residence_card", organization_id: ORG, residence_status: "RESIDENCE-TYPE", status: "approved", storage_path: "id/hidden-path.jpg", uploaded_by: null, user_id, ...over });
const applicant = (id: string, name: string, applied_at: string, over: Record<string, unknown> = {}) => ({
  address: "HOME-ADDRESS", age: "AGE-27", applicant_name: name, applied_at, days_per_week: "주 3일", employment_type: "아르바이트", gender: "GENDER-X", has_industry_exp: null, id, job_title: "객실 정비", kakao_id: "KAKAO-ID", motivation: "MOTIVATION", nationality: "NATION-Z",
  organization_id: ORG, phone: "+1-415-555-0142", resume_path: "resume/hidden-path.pdf", resume_source_url: "https://files.example/resume.pdf", review_note: "REVIEW-NOTE", source: "form", start_date: null, status: "pending", visa_period: "2027-01-10", work_days: [], ...over,
});
const announcement = (id: string, title: string, over: Record<string, unknown> = {}) => ({ archived_at: null, content: "BODY-TEXT", created_at: "2026-12-19T00:00:00Z", created_by_user_id: BOSS, id, image_urls: [], is_important: false, is_pinned: false, organization_id: ORG, popup_until: null, published_at: "2026-12-20T00:00:00Z", show_popup_on_app_open: false, status: "published", target_employment_types: [], target_scope: "everyone", target_team_ids: [], target_team_snapshot: null, target_tiers: [], title, updated_at: null, ...over });
const read = (announcement_id: string, user_id: string, over: Record<string, unknown> = {}) => ({ announcement_id, id: `r-${announcement_id}-${user_id}`, organization_id: ORG, read_at: "2026-12-21T00:00:00Z", user_id, ...over });

function seed() {
  resetDb();
  db.authUsers = PEOPLE.map(([id], n) => ({ email: `person${n}@mail.example`, id }));
  db.tables = {
    announcement_popup_dismissals: [],
    announcement_reads: [read(NOTICE.main, MINSU), read(NOTICE.main, BOSS), read(NOTICE.main, LEFT), read(NOTICE.other, STRANGER, { organization_id: OTHER })],
    announcements: [
      announcement(NOTICE.main, "연말 근무 안내 4471#"),
      announcement(NOTICE.draft, "작성 중 공지", { published_at: null, status: "draft" }),
      announcement(NOTICE.archived, "지난 공지", { archived_at: "2026-12-01T00:00:00Z", published_at: "2026-11-01T00:00:00Z", status: "archived", target_scope: "roles", target_tiers: ["manager"] }),
      announcement(NOTICE.other, "남의 공지", { organization_id: OTHER }),
    ],
    auth_account_locks: [],
    employment_type_history: PEOPLE.map(([user_id, , , organization_id]) => ({ effective_from: "2026-01-01", effective_to: null, employment_type: user_id === ANNA2 ? "hourly" : "salaried", id: `e-${user_id}`, organization_id, user_id })),
    invite_codes: [
      inviteRow(1), inviteRow(2, { is_active: false }), inviteRow(3, { used_count: 3 }), inviteRow(4, { expires_at: "2026-12-01T00:00:00Z" }), inviteRow(5, { issued_by_user_id: LEFT }),
      inviteRow(6, { name: "관리 초대 SECRET-CODE-6 4471#", tier: "admin" }), inviteRow(7, { tier: null }), inviteRow(9, { name: "남의 초대", organization_id: OTHER }),
    ],
    job_applications: [
      applicant(APP.a, "지원 하나", "2026-12-24T01:00:00Z"),
      applicant(APP.b, "지원 두리", "2026-12-20T15:30:00Z", { job_title: "프런트", resume_path: null, resume_source_url: null, status: "screening" }),
      applicant(APP.c, "지원 세나", "2026-11-01T00:00:00Z", { job_title: "시설 정비", status: "interview" }),
      applicant(APP.other, "남의 지원자", "2026-12-24T01:00:00Z", { job_title: "남의 직무", organization_id: OTHER }),
    ],
    memberships: PEOPLE.map(([user_id, , tier, organization_id, status], n) => membership(user_id, tier, organization_id, status, n + 1)),
    organization_features: [{ enabled: true, feature_key: "recruit", organization_id: ORG }],
    organization_settings: [],
    organizations: [ORG, OTHER].map((id) => ({ created_at: "2026-01-01T00:00:00Z", id, name: "회사", timezone: "America/Los_Angeles" })),
    platform_admins: [],
    profiles: PEOPLE.map(([id, name]) => ({ birth_date: "1990-01-01", can_generate_report: false, id, name, name_en: null, name_ja: null, name_katakana: null, name_ko: null, nationality: id === STAFF ? null : id === BOSS ? "JP" : "US", phone_number: "+1-415-555-0142" })),
    staff_id_documents: [
      document(MGR, { expires_on: "2027-01-10" }), document(MINSU, { status: "pending" }), document(ANNA, { expires_on: "2026-12-20" }), document(ANNA2, { status: "returned" }),
      document(BOSS, { expires_on: "2026-12-01", kind: "my_number_card" }), document(STRANGER, { organization_id: OTHER }),
    ],
    teams: [{ default_kind: null, id: FIELD, kind: "field", name: "정비팀", name_is_default: false, organization_id: ORG }, { default_kind: null, id: ID(59), kind: "field", name: "남의 팀", name_is_default: false, organization_id: OTHER }],
  };
}

const ALL: [string, Record<string, unknown>][] = [
  ["staff_directory", {}],
  ["staff_directory", { staff: "민수" }],
  ["invite_codes", {}],
  ["staff_document_status", {}],
  ["job_applications", {}],
  ["job_applications", { jobTitle: "프런트" }],
  ["job_applications", { applicationId: APP.a }],
  ["announcement_read_status", {}],
  ["announcement_read_status", { title: "연말" }],
];

beforeEach(() => {
  now.dbLacks = null;
  now.notManager = false;
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-key");
  seed();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
});
afterEach(() => {
  expect([...db.unknownOps]).toEqual([]);
  expect([...db.missingColumns]).toEqual([]);
  expect(db.writes).toEqual([]);
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("화면 본체와 같은 값", () => {
  it("직원 목록 — 순서 · 단계 · 팀 · 상태 · 도쿄 날짜의 가입일 · 고용 형태", async () => {
    const data = await ok("staff_directory");
    const screen = await loadUserDirectory(sessionOf("admin") as never);
    expect(names(data.staff)).toEqual(screen.members.map((item) => item.name));
    expect(data.company).toEqual({ active: 6, inactive: 1, total: screen.members.length });
    expect((data.staff as object[])[0]).toEqual({ employment: "salaried", employmentSince: "2026-01-01", joinedOn: "2026-04-01", name: "대표", status: "active", teamUnassigned: true, tier: "admin" });
    expect((data.staff as object[]).at(-1)).toMatchObject({ name: "떠난이", status: "inactive", team: "정비팀" });
  });
  it("고용 형태는 매니저에게 읽지도 보이지도 않는다", async () => {
    const data = await ok("staff_directory", {}, sessionOf("manager"));
    expect(JSON.stringify(data)).not.toMatch(/employment|salaried|hourly/);
    expect(db.calls.some((call) => call.table === "employment_type_history")).toBe(false);
    // 서류 상태는 서류 묶음의 일 — 어드민이 물어도 여기서는 읽지 않는다.
    await ok("staff_directory");
    expect(db.calls.some((call) => call.table === "staff_id_documents")).toBe(false);
    expect((await run("staff_directory", { employment: "hourly" }, sessionOf("manager"))).error).toBe("no_permission");
  });
  it("「개발자」 · 로그인 잠김", async () => {
    db.tables.platform_admins = [{ id: "p1", is_active: true, user_id: MINSU }];
    expect((await ok("staff_directory", { staff: "민수" })).staff).toMatchObject([{ tier: "developer" }]);
  });
  it("초대 코드 — 탭 숫자와 같은 usable, 쓰는 중 먼저", async () => {
    const screen = await listInvitesForActor(BOSS, ORG, Date.now());
    const data = await ok("invite_codes");
    expect(data.usable).toBe(await loadUsableInviteCount(sessionOf("admin") as never));
    expect(data).toMatchObject({ byState: { expired: 1, live: 2, off: 1, stopped: 2, used: 1 }, matched: screen.length });
    expect((data.invites as { state: string }[]).map((item) => item.state)).toEqual(["live", "live", "off", "used", "expired", "stopped", "stopped"]);
    expect((data.invites as object[])[0]).toEqual({ daysLeft: 5, expiresOn: "2026-12-30", issuer: "대표", material: { name: "현장 초대 1" }, maxUses: 3, remainingUses: 2, state: "live", tier: "staff" });
  });
  it("초대 코드 — 매니저는 스태프 단계 코드만", async () => {
    const data = await ok("invite_codes", {}, sessionOf("manager"));
    expect(data).toMatchObject({ matched: 5, usable: 1 });
    expect(new Set((data.invites as { tier: string }[]).map((item) => item.tier))).toEqual(new Set(["staff"]));
  });
  it("직원 서류 — 화면의 수 · 순서 · 만료일", async () => {
    const screen = await loadStaffDocumentRoster(sessionOf("admin") as never);
    const data = await ok("staff_document_status");
    expect(data.counts).toEqual(countRoster(screen));
    expect(names(data.staff)).toEqual(screen.map((item) => item.name));
    expect(data.staff).toEqual([
      { name: "민수", status: "pending" },
      { daysLeft: -5, expiresOn: "2026-12-20", name: "안나", status: "expired" },
      { daysLeft: 16, expiresOn: "2027-01-10", name: "매니저", status: "within30" },
      { name: "스태프", needsProfileInfo: true, status: "missing" },
      { name: "안나", status: "returned" },
      // 카드 종류 때문에 만료로 세지 않는 줄 — 종류를 드러내지 않게 날짜도 싣지 않는다.
      { name: "대표", status: "ok" },
    ]);
  });
  it("채용 — 단계별 수 · 순서 · 현지 시각의 지원일", async () => {
    const filter = { employmentType: null, from: null, jobTitle: null, query: null, status: "all" as const, to: null, withResumeOnly: false };
    const session = sessionOf("admin") as never;
    const [rows, counts] = [await listJobApplications({ filter, session }), await countApplicationsByStatus({ filter, session })];
    const data = await ok("job_applications");
    expect(data).toMatchObject({ byStatus: counts!.byStatus, total: counts!.total });
    expect((data.applications as { applicationId: string }[]).map((item) => item.applicationId)).toEqual(rows!.map((item) => item.id));
    expect((data.applications as object[])[1]).toEqual({ applicationId: APP.b, appliedAt: "2026-12-21T00:30+09:00", hasResume: false, material: { employmentType: "아르바이트", jobTitle: "프런트", name: "지원 두리" }, status: "screening" });
  });
  it("채용 — 기간 · 단계 · 직무 · 이름 · 한 건", async () => {
    const list = async (input: Record<string, unknown>) => names(((await ok("job_applications", input)).applications as { material: object }[]).map((item) => item.material));
    // 도쿄로 12월 21일 0시 30분에 낸 것 — 20일로 묻으면 없다.
    expect(await list({ from: "2026-12-21", to: "2026-12-21" })).toEqual(["지원 두리"]);
    expect((await ok("job_applications", { from: "2026-12-20", to: "2026-12-20" })).total).toBe(0);
    expect(await list({ status: "interview" })).toEqual(["지원 세나"]);
    expect(await ok("job_applications", { status: "interview" })).toMatchObject({ byStatus: { interview: 1, pending: 1, screening: 1 }, total: 1 });
    expect(await list({ jobTitle: "프런트" })).toEqual(["지원 두리"]);
    expect(await list({ name: "세나" })).toEqual(["지원 세나"]);
    expect(await list({ applicationId: APP.a })).toEqual(["지원 하나"]);
    expect(await ok("job_applications", { jobTitle: "정비" })).toMatchObject({ jobTitleAmbiguous: true, material: { jobTitles: ["객실 정비", "시설 정비"] } });
    expect(await ok("job_applications", { jobTitle: "요리" })).toMatchObject({ jobTitleNotFound: true, material: { jobTitles: ["객실 정비", "시설 정비", "프런트"] } });
  });
  it("채용 — 전화번호 뒷자리로는 찾지 않는다(화면 검색과 다른 점)", async () => {
    expect(await ok("job_applications", { name: "0142" })).toMatchObject({ applicantNotFound: true });
  });
  it("공지 — 목록의 수 · 한 건의 이름과 읽은 시각", async () => {
    const screen = await getAdminAnnouncements(sessionOf("admin") as never);
    const list = await ok("announcement_read_status");
    const main = screen.announcements.find((item) => item.id === NOTICE.main)!;
    expect(list.announcements).toMatchObject([{ announcementId: NOTICE.main, readCount: main.readCount, recipients: main.targetTotal, unreadCount: main.unreadCount }, { announcementId: NOTICE.archived, readCount: 0, recipients: 1 }]);
    now.session = sessionOf("admin");
    db.authUserId = BOSS;
    const detail = await getAnnouncementReadStatusConsole(NOTICE.main);
    const data = await ok("announcement_read_status", { title: "연말" });
    expect(data).toMatchObject({ material: { title: "연말 근무 안내 [code]" }, readBy: [{ name: "민수", readAt: "2026-12-21T09:00+09:00" }], readCount: detail.ok && detail.readers.length, unreadCount: detail.ok && detail.unreadUsers.length });
    expect(data.unreadBy).toEqual(["매니저", "스태프", "안나", "안나"]);
  });
  it("작성 중인 공지는 읽음을 말하지 않는다", async () => {
    expect(await ok("announcement_read_status", { announcementId: NOTICE.draft })).toMatchObject({ notPublished: true });
  });
});

describe("권한 — DB 를 다시 본다", () => {
  const ACCESS = new Set(["memberships", "platform_admins", "organization_features"]);
  it("세션에는 권한이 있는데 DB 에서 스태프로 내려간 사람 — 자료를 읽지 않는다", async () => {
    db.tables.memberships!.find((item) => item.user_id === BOSS)!.tier = "staff";
    for (const [name, input] of ALL) {
      db.calls.length = 0;
      expect((await run(name, input)).error, name).toBe("no_permission");
      expect(db.calls.filter((call) => !ACCESS.has(call.table)), name).toEqual([]);
    }
  });
  it("DB 에서 매니저로 내려간 사람 — 서류는 닫히고 고용 형태는 빠진다", async () => {
    db.tables.memberships!.find((item) => item.user_id === BOSS)!.tier = "manager";
    expect((await run("staff_document_status")).error).toBe("no_permission");
    expect(JSON.stringify(await ok("staff_directory"))).not.toMatch(/employment|hourly/);
    expect(await ok("invite_codes")).toMatchObject({ matched: 5 });
  });
  it("이 회사를 떠난 사람(비활성) · 멤버가 아닌 사람", async () => {
    const boss = db.tables.memberships!.find((item) => item.user_id === BOSS)!;
    boss.status = "inactive";
    for (const [name, input] of ALL) expect((await run(name, input)).error, name).toBe("no_permission");
    db.tables.memberships = db.tables.memberships!.filter((item) => item !== boss);
    db.tables.memberships.push(membership(BOSS, "admin", OTHER, "active", 9));
    for (const [name, input] of ALL) expect((await run(name, input)).error, name).toBe("no_permission");
  });
  it("도구 × 역할", async () => {
    for (const tier of ["admin", "manager", "staff"] as const) {
      for (const [name, input] of ALL) {
        db.calls.length = 0;
        const allowed = tier === "admin" || (tier === "manager" && name !== "staff_document_status");
        const result = await run(name, input, sessionOf(tier));
        expect(result.ok, `${tier} ${name}`).toBe(allowed);
        if (!allowed) expect([result.error, db.calls.length]).toEqual(["no_permission", 0]);
      }
    }
  });
  it("로더를 바로 불러도 막힌다 — 스태프 · 서류는 매니저도", async () => {
    const staff = sessionOf("staff") as never;
    const query = { limit: 30, status: "all" as const };
    const results = [await peopleAdminLoaders.staffDirectory(staff), await peopleAdminLoaders.inviteCodes(staff), await peopleAdminLoaders.staffDocuments(staff), await peopleAdminLoaders.staffDocuments(sessionOf("manager") as never), await peopleAdminLoaders.jobApplications(staff, query), await peopleAdminLoaders.announcementReadList(staff), await peopleAdminLoaders.announcementReaders(staff, NOTICE.main)];
    for (const result of results) expect(result).toEqual({ error: "no_permission", ok: false });
    expect(db.calls.every((call) => ACCESS.has(call.table))).toBe(true);
  });
  it("채용을 끈 회사 — 세션이 옛 값이어도 DB 의 스위치를 본다, 못 읽으면 failed", async () => {
    db.tables.organization_features = [];
    db.calls.length = 0;
    expect((await run("job_applications")).error).toBe("no_permission");
    expect(db.calls.some((call) => call.table === "job_applications")).toBe(false);
    db.fail = (call) => call.table === "organization_features";
    expect((await run("job_applications")).error).toBe("failed");
  });
  it("다른 회사 것은 not_found, 어느 목록에도 없다", async () => {
    expect((await run("job_applications", { applicationId: APP.other })).error).toBe("not_found");
    expect((await run("announcement_read_status", { announcementId: NOTICE.other })).error).toBe("not_found");
    expect(await peopleAdminLoaders.announcementReaders(sessionOf("admin") as never, NOTICE.other)).toEqual({ error: "not_found", ok: false });
    expect(await ok("staff_directory", { staff: "남의직원" })).toMatchObject({ staffNotFound: true });
    for (const [name, input] of ALL) expect(JSON.stringify(await ok(name, input)), name).not.toContain("남의");
  });
});

describe("두 회사 소속 · 답 도중 회사를 바꾸면", () => {
  it("다른 회사 줄을 더해도 답이 글자까지 같다", async () => {
    for (const [name, input] of ALL) {
      seed();
      const base = JSON.stringify(await ok(name, input));
      const t = db.tables;
      t.memberships!.unshift(membership(MINSU, "admin", OTHER, "inactive", 10), membership(ANNA, "manager", OTHER, "active", 11), membership(LEFT, "admin", OTHER, "active", 12), membership(STRANGER, "admin", OTHER, "active", 13));
      t.employment_type_history!.unshift({ effective_from: "2026-06-01", effective_to: null, employment_type: "hourly", id: "0", organization_id: OTHER, user_id: MINSU });
      t.staff_id_documents!.push(document(MINSU, { expires_on: "2020-01-01", organization_id: OTHER, status: "approved" }), document(STAFF, { organization_id: OTHER }));
      t.announcement_reads!.push(read(NOTICE.main, ANNA, { organization_id: OTHER }));
      t.invite_codes!.unshift(inviteRow(8, { organization_id: OTHER }));
      t.job_applications!.push(applicant(ID(398), "지원 하나", "2026-12-25T01:00:00Z", { job_title: "프런트", organization_id: OTHER }));
      t.announcements!.unshift(announcement(ID(498), "연말 근무 안내", { is_pinned: true, organization_id: OTHER }));
      t.organization_features!.unshift({ enabled: false, feature_key: "recruit", organization_id: OTHER });
      expect(JSON.stringify(await ok(name, input)), name).toBe(base);
    }
  });
  it("공지 액션이 다시 읽은 세션이 다른 회사면 — 「없는 공지」 가 아니라 failed", async () => {
    db.tables.memberships!.push(membership(BOSS, "admin", OTHER, "active", 9));
    expect(await run("announcement_read_status", { title: "연말" }, sessionOf("admin"), { ...sessionOf("admin"), organization: { id: OTHER } })).toEqual({ error: "failed", ok: false });
  });
});

describe("넘기지 않는 것", () => {
  const SECRETS = ["SECRET-CODE", "4471#", "@mail.example", "555-0142", "0142", "1990", "CARD-NO", "RESIDENCE", "residence_card", "my_number", "hidden-path", "files.example", "HOME-ADDRESS", "AGE-27", "GENDER", "KAKAO", "MOTIVATION", "NATION", "REVIEW-NOTE", "BODY-TEXT", "visa", "미국", "일본", BOSS, MGR, MINSU, ANNA, ANNA2, LEFT, ORG];
  it("코드 값 · 연락처 · 생년월일 · 카드 번호 · 국적 · 재류 자격 · 이력서 주소 · 메모 · 사람 id 가 결과 · 근거 · 로그에 없다", async () => {
    const logs: unknown[] = [];
    for (const method of ["error", "warn", "log", "info"] as const) vi.spyOn(console, method).mockImplementation((...args) => void logs.push(...args.map(String)));
    for (const [name, input] of ALL) {
      const result = await run(name, input);
      const text = JSON.stringify([result.data, result.evidence]);
      for (const word of SECRETS) expect(text, `${name} ${word}`).not.toContain(word);
      db.fail = (call) => !["memberships", "platform_admins", "organization_features"].includes(call.table);
      await run(name, input);
      db.fail = null;
    }
    for (const word of SECRETS) expect(logs.join("\n"), word).not.toContain(word);
  });
  it("초대 이름에 코드를 적어 두었어도 가린다 — 대소문자 · 하이픈이 달라도", async () => {
    db.tables.invite_codes = [inviteRow(1, { name: "신규용 secret code 1 / SECRETCODE1" })];
    const text = JSON.stringify(await ok("invite_codes"));
    expect(text).toContain("신규용");
    expect(text.toLowerCase().replace(/[^a-z0-9]/g, "")).not.toContain("secretcode1");
  });
});

describe("확인 읽기도 이 회사 것만 본다", () => {
  it("다른 회사 팀을 가리키는 줄 — 화면처럼 미지정, 실패로 보지 않는다", async () => {
    db.tables.memberships!.find((item) => item.user_id === MINSU)!.team_id = ID(59);
    expect(await ok("staff_directory", { staff: "민수" })).toMatchObject({ staff: [{ teamUnassigned: true }] });
  });
  it("다른 회사에서는 어드민인 매니저 — 이 회사의 단계로 판정한다", async () => {
    db.tables.memberships!.unshift(membership(MGR, "admin", OTHER, "active", 9));
    expect(await ok("invite_codes", {}, sessionOf("manager"))).toMatchObject({ matched: 5 });
  });
  it("지원서가 없는 회사에서 직무로 물어도 실패가 아니다", async () => {
    db.tables.job_applications = [applicant(APP.other, "남의 지원자", NOW, { organization_id: OTHER })];
    expect(await ok("job_applications", { jobTitle: "정비" })).toMatchObject({ jobTitleNotFound: true, material: { jobTitles: [] } });
  });
  it("운영자 읽기가 실패하면 「어드민」 으로 잘못 말하지 않는다", async () => {
    db.tables.platform_admins = [{ id: "p1", is_active: true, user_id: MINSU }];
    const base = JSON.stringify(await ok("staff_directory"));
    const total = db.calls.length;
    for (let index = 0; index < total; index += 1) {
      db.calls.length = 0;
      db.fail = (call) => call.table === "platform_admins" && db.calls.indexOf(call) === index;
      const result = await run("staff_directory");
      if (result.ok) expect(JSON.stringify(result.data), `#${index}`).toBe(base);
    }
  });
  it("화면의 읽음 읽기만 실패하면 — 확인 읽기로 센 맞는 수를 준다, 다른 회사 기록은 섞이지 않는다", async () => {
    db.tables.announcement_reads!.unshift(...Array.from({ length: 1001 }, (_, i) => read(NOTICE.main, ID(60000 + i), { organization_id: OTHER })));
    db.fail = (call) => call.table === "announcement_reads" && call.ops[0]![1] === "announcement_id, user_id";
    expect(await ok("announcement_read_status")).toMatchObject({ announcements: [{ readCount: 1, unreadCount: 4 }, { readCount: 0 }] });
  });
  it("액션이 돌려준 사람이 이 회사의 받는 사람이 아니면 failed", async () => {
    now.session = sessionOf("admin");
    db.authUserId = BOSS;
    let first = true;
    db.empty = (call) => call.table === "memberships" && call.ops[0]![1] === "user_id, tier, team_id" && first && !(first = false);
    await expect(peopleAdminLoaders.announcementReaders(sessionOf("admin") as never, NOTICE.main)).rejects.toThrow("read_company");
  });
  it("작성 권한만 있는 사람 — 자기가 쓴 공지만", async () => {
    const writer = sessionOf("manager", { capabilities: ["admin_web.access", "announcement.create"] });
    db.tables.announcements!.push(announcement(ID(404), "매니저가 쓴 공지", { created_by_user_id: MGR }));
    expect(await ok("announcement_read_status", {}, writer)).toMatchObject({ announcements: [{ announcementId: ID(404) }] });
    expect((await run("announcement_read_status", { announcementId: NOTICE.main }, writer)).error).toBe("not_found");
    expect(await peopleAdminLoaders.announcementReaders(writer as never, NOTICE.main)).toEqual({ error: "not_found", ok: false });
  });
});

describe("로더의 문 — 도구를 거치지 않고 바로 불러도", () => {
  const query = { limit: 30, status: "all" as const };
  const LOADERS: [string, string[], (session: never) => Promise<{ ok: boolean; error?: string }>][] = [
    ["staffDirectory", ["user.manage"], (s) => peopleAdminLoaders.staffDirectory(s)],
    ["inviteCodes", ["user.manage"], (s) => peopleAdminLoaders.inviteCodes(s)],
    ["staffDocuments", ["user.manage", "staff_documents.view"], (s) => peopleAdminLoaders.staffDocuments(s)],
    ["jobApplications", ["job_application.read"], (s) => peopleAdminLoaders.jobApplications(s, query)],
    ["announcementReadList", [], (s) => peopleAdminLoaders.announcementReadList(s)],
    ["announcementReaders", [], (s) => peopleAdminLoaders.announcementReaders(s, NOTICE.main)],
  ];
  const denied = { error: "no_permission", ok: false };
  const lacking = (...keys: string[]) => sessionOf("admin", { capabilities: computeCapabilities("admin").filter((key) => !keys.includes(key)) }) as never;
  it.each(LOADERS)("%s", async (_name, keys, call) => {
    now.session = sessionOf("admin");
    db.authUserId = BOSS;
    expect((await call(sessionOf("admin") as never)).ok).toBe(true);
    expect(await call(sessionOf("admin", { supportMode: { organizationId: ORG } }) as never)).toEqual(denied);
    db.calls.length = 0;
    expect(await call(lacking("admin_web.access"))).toEqual(denied);
    expect(db.calls).toEqual([]);
    for (const key of ["admin_web.access", ...keys]) {
      expect(await call(lacking(key)), `세션 ${key}`).toEqual(denied);
      now.dbLacks = key;
      expect(await call(sessionOf("admin") as never), `DB ${key}`).toEqual(denied);
      now.dbLacks = null;
    }
  });
  it("공지 — 관리 · 작성 둘 다 없으면 닫히고, 사람 관리의 문이 닫히면 셋 다 닫힌다", async () => {
    const none = lacking("announcement.manage", "announcement.create");
    expect(await peopleAdminLoaders.announcementReadList(none)).toEqual(denied);
    expect(await peopleAdminLoaders.announcementReaders(none, NOTICE.main)).toEqual(denied);
    now.notManager = true;
    for (const [, keys, call] of LOADERS) if (keys.includes("user.manage")) expect(await call(sessionOf("admin") as never)).toEqual(denied);
  });
});

describe("바깥에서 온 글 · 회사 코드", () => {
  it("지원자의 이름 · 직무 · 고용 형태 — 손님 글처럼 주소 · 여권 · 재류카드 번호까지 가린다(근거 칩도)", async () => {
    db.tables.job_applications = [
      applicant(APP.a, "김하나 東京都新宿区西新宿2-8-1 M12345678", "2026-12-24T01:00:00Z", { employment_type: "알바 AB12345678CD", job_title: "정비 M12345678 https://u:pw@files.example/a?key=zz" }),
      applicant(APP.b, "두리", "2026-12-23T01:00:00Z", { job_title: "프런트 東京都新宿区西新宿2-8-1" }),
    ];
    for (const input of [{}, { applicationId: APP.a }, { jobTitle: "없는 직무" }, { jobTitle: "정비" }]) {
      const result = await run("job_applications", input);
      expect(result.ok).toBe(true);
      expect(JSON.stringify([result.data, result.evidence])).not.toMatch(/西新宿|2-8-1|12345678|u:pw|key=zz/);
    }
    expect(JSON.stringify((await run("job_applications", { applicationId: APP.a })).evidence)).toContain("김하나");
  });
  it("직무 — 글자가 같은 것이 먼저, 가려진 후보도 그대로 넣으면 풀린다", async () => {
    const titles = ["객실 정비", "객실정비", "Front Desk", "front desk", "객실 4471# 담당", "객실 4471# 담당 ", "프런트 M12345678", "프런트 M87654321"];
    db.tables.job_applications = titles.map((job_title, n) => applicant(ID(310 + n), `지원${n}`, "2026-12-24T01:00:00Z", { job_title }));
    const { jobTitles } = (await ok("job_applications", { jobTitle: "요리" })).material as { jobTitles: string[] };
    expect(new Set(jobTitles).size).toBe(titles.length);
    const found: string[] = [];
    for (const jobTitle of jobTitles) {
      const data = await ok("job_applications", { jobTitle });
      expect(data.total, jobTitle).toBe(1);
      found.push((data.applications as { applicationId: string }[])[0]!.applicationId);
    }
    expect(new Set(found).size).toBe(titles.length);
    expect(await ok("job_applications", { jobTitle: "객 실 정 비" })).toMatchObject({ jobTitleAmbiguous: true });
    db.tables.job_applications = ["프런트 M12345678", "프런트M12345678", "Kitchen", "Kitchen Lead"].map((job_title, n) => applicant(ID(310 + n), `지원${n}`, "2026-12-24T01:00:00Z", { job_title }));
    // 가린 부분으로는 — 조각이든 통째든 — 찾지 못한다. 대소문자만 다르면 포함하는 것보다 먼저.
    for (const jobTitle of ["M1234", "프런트M12345678", "프런트 M1"]) expect(await ok("job_applications", { jobTitle }), jobTitle).toMatchObject({ jobTitleNotFound: true });
    expect(await ok("job_applications", { jobTitle: "프런트" })).toMatchObject({ jobTitleAmbiguous: true });
    expect(await ok("job_applications", { jobTitle: "kitchen" })).toMatchObject({ applications: [{ applicationId: ID(312) }], total: 1 });
  });
  it("지원자 이름은 띄어쓰기 · 대소문자가 달라도 찾는다", async () => {
    db.tables.job_applications = [applicant(APP.a, "김 민지", NOW), applicant(APP.b, "Anna Lee", NOW)];
    expect(await ok("job_applications", { name: "김민지" })).toMatchObject({ total: 1 });
    expect(await ok("job_applications", { name: "annalee" })).toMatchObject({ total: 1 });
  });
  const text = async (name: string, input: Record<string, unknown> = {}, session: unknown = sessionOf("admin")) => {
    const result = await run(name, input, session);
    expect(result.ok, name).toBe(true);
    return JSON.stringify([result.data, result.evidence]);
  };
  it("초대 이름 — 매니저에게 안 보이는 어드민 코드 · 전각 · 뒤 토막만 적은 것도 가리고, 흔한 낱말은 남긴다", async () => {
    db.tables.invite_codes = [
      inviteRow(1, { name: "A HARU-K7M2QP" }), inviteRow(2, { name: "B ｈａｒｕ－ｋ７ｍ２ｑｐ" }), inviteRow(3, { name: "C 뒤 K7M2QP 만" }), inviteRow(4, { name: "D k7m-2qp" }),
      inviteRow(5, { code: "HARU-K7M2QP-LONG", name: "E HARU-K7M2QP-LONG 끝" }), inviteRow(6, { code: "HARU-K7M2QP", name: "관리자용", tier: "admin" }),
      inviteRow(7, { code: "TEAM-SUMMER", name: "F Summer 알바 · code 안내" }), inviteRow(8, { code: "A----B", name: "G ab 테스트" }), inviteRow(9, { code: "HARU-WXYZAB", name: "H WXYZAB" }),
    ];
    const shown = await text("invite_codes", {}, sessionOf("manager"));
    expect(shown.normalize("NFKC")).not.toMatch(/k7m|2qp|LONG|WXYZAB/i);
    for (const kept of ["Summer 알바", "ab 테스트", "뒤 […] 만"]) expect(shown).toContain(kept);
  });
  it("자동으로 만든 코드는 늘 뒤 토막만 적어도 가린다", async () => {
    for (let n = 0; n < 40; n += 1) {
      const code = generateInviteCode("haru");
      db.tables.invite_codes = [inviteRow(1, { code, name: `신규 ${code.split("-")[1]}` })];
      expect(await text("invite_codes"), code).not.toContain(code.split("-")[1]);
    }
  });
  it("코드가 한 장(1,000줄)을 넘어도 모두 가린다", async () => {
    db.tables.invite_codes = [inviteRow(1, { name: "신규 ZZTOP-9K9K9K" }), ...Array.from({ length: 1005 }, (_, i) => inviteRow(2, { code: i === 1004 ? "ZZTOP-9K9K9K" : `ORG-${i}`, id: ID(70000 + i), tier: "admin" }))];
    expect(await text("invite_codes", {}, sessionOf("manager"))).not.toMatch(/9K9K9K/);
  });
  it("책임자 · 직원 이름 · 공지 제목에 적힌 회사 코드도 가린다", async () => {
    db.tables.invite_codes!.push(inviteRow(8, { code: "HARU-K7M2QP", tier: "admin" }));
    for (const row of db.tables.profiles!) row.name = `${row.name as string} K7M2QP`;
    for (const row of db.tables.announcements!) row.title = `${row.title as string} HARU-K7M2QP`;
    for (const [name, input] of [["staff_directory", {}], ["staff_directory", { staff: "민수" }], ["staff_directory", { staff: "없음" }], ["invite_codes", {}], ["staff_document_status", {}], ["announcement_read_status", {}], ["announcement_read_status", { title: "연말" }], ["announcement_read_status", { announcementId: NOTICE.main }]] as const) expect(await text(name, input), name).not.toContain("K7M2QP");
  });
  it("다른 회사의 코드는 읽지 않는다", async () => {
    db.tables.invite_codes = [inviteRow(1, { name: "신규 OTHER-CODE-77" }), inviteRow(2, { code: "OTHER-CODE-77", organization_id: OTHER })];
    expect(await text("invite_codes")).toContain("OTHER-CODE-77");
  });
  it("지원자 이름 — 가린 값은 검색으로 맞혀 볼 수 없고, 보이는 부분으로는 찾는다", async () => {
    db.tables.job_applications = [applicant(APP.a, "김하나 M12345678 東京都新宿区西新宿2-8-1", NOW)];
    for (const name of ["M1234", "M12345678", "西新宿", "2-8-1", "하나 M1"]) expect(await ok("job_applications", { name }), name).toMatchObject({ applicantNotFound: true });
    expect(await ok("job_applications", { name: "김 하나" })).toMatchObject({ total: 1 });
  });
  it("코드 앞뒤가 다른 낱말이면 지우지 않는다 — 조사 · 가나 · 한자 옆은 지운다", async () => {
    const codes = ["TOKYOA", "202612", "WELCOME", "HARU-K7M2QP", "AB-1", "ＣＤ－２"].map((code, n) => inviteRow(20 + n, { code, tier: "admin" }));
    const shownOf = async (name: string) => {
      db.tables.invite_codes = [inviteRow(1, { name }), ...codes];
      return ((await ok("invite_codes", {}, sessionOf("manager"))).invites as { material: { name: string } }[])[0]!.material.name;
    };
    for (const kept of ["Tokyo Apartment 담당", "2026-12-25 근무", "2026/12/25 근무", "2026.12.25 근무", "20261225 근무", "Welcomed 직원", "XK7M2QPX", "LAB-1 담당", "AB-12 담당", "5-2026-12 근무"]) expect(await shownOf(kept)).toBe(kept);
    for (const [text, out] of [
      ["코드K7M2QP입니다", "코드[…]입니다"], ["코드HARU-K7M2QP입니다", "코드[…]입니다"], ["コードTOKYOAです", "コード[…]です"], ["招待WELCOME用", "招待[…]用"], ["tokyo-a 방", "[…] 방"], ["ＴＯＫＹＯＡ 방", "[…] 방"],
      ["코드 202612 2명", "코드 […] 2명"], ["코드 ２０２６１２", "코드 […]"], ["202-612 방", "[…] 방"], ["신규 ab-1 용", "신규 […] 용"], ["_K7M2QP_", "_[…]_"], ["전각 cd-2", "전각 […]"],
    ] as const) expect(await shownOf(text), text).toBe(out);
  });
  it("긴 코드 먼저 · 전각으로 저장된 코드도", async () => {
    // 짧은 코드가 앞에 있어도 긴 코드의 뒤가 남지 않는다.
    db.tables.invite_codes = [inviteRow(1, { name: "가 SUMMER-2027-OSAKA 끝" }), inviteRow(2, { code: "SUMMER", tier: "admin" }), inviteRow(3, { code: "SUMMER-2027", tier: "admin" }), inviteRow(4, { code: "SUMMER-2027-OSAKA", tier: "admin" }), inviteRow(5, { name: "나 WINTER77 끝" }), inviteRow(6, { code: "ＷＩＮＴＥＲ７７", tier: "admin" })];
    const shown = ((await ok("invite_codes", {}, sessionOf("manager"))).invites as { material: { name: string } }[]).map((item) => item.material.name);
    expect(shown).toEqual(["가 […] 끝", "나 […] 끝"]);
  });
  it("코드가 흔한 말이어도 공지 · 직원을 찾는다 — 코드 조각 · 가린 번호로는 못 찾는다", async () => {
    db.tables.invite_codes = [inviteRow(1, { code: "WELCOME", tier: "admin" }), inviteRow(2, { code: "HARU-K7M2QP", tier: "admin" })];
    db.tables.announcements!.find((row) => row.id === NOTICE.main)!.title = "Welcome 파티 안내 K7M2QP 4471#";
    db.tables.profiles!.find((row) => row.id === MINSU)!.name = "민수 Welcome K7M2QP";
    for (const title of ["welcome 파티", "Welcome", "파티안내", "[…] 파티"]) expect(await ok("announcement_read_status", { title }), title).toMatchObject({ announcementId: NOTICE.main });
    for (const title of ["welc", "K7M2", "7M2QP", "안내 K7", "4471", "4471#"]) expect(await ok("announcement_read_status", { title }), title).toMatchObject({ announcementNotFound: true });
    for (const name of ["staff_directory", "staff_document_status"]) {
      for (const staff of ["민수", "민수 welcome", "민수 […]"]) expect(await ok(name, { staff }), staff).toMatchObject({ matched: 1 });
      for (const staff of ["K7M2", "welc", "민수 Wel"]) expect(await ok(name, { staff }), staff).toMatchObject({ staffNotFound: true });
    }
  });
  it("이름 속 주소는 도메인만", async () => {
    db.tables.invite_codes = [inviteRow(1, { name: "신규 https://join.example/i?key=zz9" })];
    expect(await text("invite_codes")).not.toContain("zz9");
  });
});

describe("값의 뜻", () => {
  it("초대 만료일은 도쿄 날짜, 오늘까지는 daysLeft 0, 남은 수는 음수가 없다, 기한 없음은 noExpiry", async () => {
    db.tables.invite_codes = [inviteRow(1, { expires_at: "2026-12-25T15:30:00Z" }), inviteRow(2, { expires_at: "2026-12-25T14:59:59Z" }), inviteRow(3, { max_uses: 1, used_count: 4 }), inviteRow(4, { expires_at: null })];
    const rows = (await ok("invite_codes")).invites as Record<string, unknown>[];
    expect(rows).toMatchObject([{ daysLeft: 1, expiresOn: "2026-12-26" }, { daysLeft: 0, expiresOn: "2026-12-25" }, { noExpiry: true }, { remainingUses: 0, state: "used" }]);
    expect(rows[2]).not.toHaveProperty("expiresOn");
    expect(rows[0]).not.toHaveProperty("noExpiry");
  });
  it("서류 읽기가 잘려도 낸 사람을 missing 이라 하지 않는다 — 끝까지 읽어 맞는 상태와 수", async () => {
    const before = await ok("staff_document_status");
    db.tables.staff_id_documents = [...Array.from({ length: 1000 }, (_, i) => document(ID(80000 + i))), ...db.tables.staff_id_documents!];
    expect((await loadStaffDocumentRoster(sessionOf("admin") as never)).every((row) => row.bucket === "missing")).toBe(true);
    expect(await ok("staff_document_status")).toEqual(before);
  });
  it("확인함 줄에는 날짜가 없다 — 날짜 유무로 카드 종류가 드러나지 않게", async () => {
    db.tables.staff_id_documents = [document(BOSS, { expires_on: "2029-01-01" }), document(MGR, { expires_on: "2029-01-01", kind: "my_number_card" })];
    expect(((await ok("staff_document_status")).staff as { status: string }[]).filter((row) => row.status === "ok")).toEqual([{ name: "대표", status: "ok" }, { name: "매니저", status: "ok" }]);
  });
  it("이름 없는 사람 — 목록과 한 건의 수가 같고, 몇 명인지 말한다", async () => {
    db.tables.profiles!.find((row) => row.id === ANNA)!.name = "";
    db.tables.announcement_reads!.push(read(NOTICE.main, ANNA));
    db.tables.profiles!.find((row) => row.id === STAFF)!.name = "";
    const [row] = (await ok("announcement_read_status")).announcements as Record<string, number>[];
    const one = await ok("announcement_read_status", { announcementId: NOTICE.main });
    expect(one).toMatchObject({ readCount: row!.readCount, recipients: row!.recipients, unreadCount: row!.unreadCount, withoutName: 2 });
    expect([row!.readCount, row!.unreadCount]).toEqual([2, 3]);
  });
  it("이름이 공백뿐인 사람도 이름 없는 사람으로 센다", async () => {
    db.tables.profiles!.find((row) => row.id === ANNA)!.name = "  ";
    db.tables.profiles!.find((row) => row.id === MINSU)!.name = "　";
    const data = await ok("announcement_read_status", { announcementId: NOTICE.main });
    expect(data).toMatchObject({ readBy: [], readCount: 1, recipients: 5, unreadCount: 4, withoutName: 2 });
    expect(data.unreadBy).toHaveLength(3);
    expect(data.unreadBy).not.toContain("");
  });
  it("읽은 사람 · 안 읽은 사람은 이름순", async () => {
    for (const [id, name] of [[MGR, "하"], [STAFF, "가"], [MINSU, "다"], [ANNA, "나"], [ANNA2, "바"]] as const) db.tables.profiles!.find((row) => row.id === id)!.name = name;
    db.tables.announcement_reads!.push(read(NOTICE.main, ANNA));
    const data = await ok("announcement_read_status", { title: "연말" });
    expect([names(data.readBy), data.unreadBy]).toEqual([["나", "다"], ["가", "바", "하"]]);
    db.tables.announcement_reads!.push(read(NOTICE.main, ANNA2));
    expect(names((await ok("announcement_read_status", { title: "연말" })).readBy)).toEqual(["나", "다", "바"]);
  });
  it("공지를 id 로 물으면 회사의 읽음 기록을 모두 읽지 않는다", async () => {
    await ok("announcement_read_status", { announcementId: NOTICE.main });
    for (const call of db.calls.filter((item) => item.table === "announcement_reads")) expect(call.ops.some(([op, col]) => op === "eq" && col === "announcement_id")).toBe(true);
  });
  it("지원서가 꼭 500건이면 이름 찾기는 다 본 것이다", async () => {
    db.tables.job_applications = Array.from({ length: 500 }, (_, i) => applicant(ID(30000 + i), `지원 ${i}`, NOW));
    expect(await ok("job_applications", { name: "없는이" })).not.toHaveProperty("readCapped");
  });
});

/** 읽기 하나씩 실패시켜, 조용히 달라진 답이 없는지 본다. */
describe("읽기 실패는 「없음」 이 아니다", () => {
  it.each(ALL)("%s %j — 어느 읽기 하나가 실패해도 거절하거나 답이 그대로다", async (name, input) => {
    const base = JSON.stringify(await ok(name, input));
    const tables = db.calls.map((call) => call.table);
    const survived: string[] = [];
    for (let index = 0; index < tables.length; index += 1) {
      seed();
      db.fail = (call) => db.calls.indexOf(call) === index;
      const result = await run(name, input);
      if (!result.ok) expect(["failed", "no_permission"], `#${index} ${tables[index]}`).toContain(result.error);
      else {
        expect(JSON.stringify(result.data), `#${index} ${tables[index]}`).toBe(base);
        survived.push(tables[index]!);
      }
    }
    // 답에 안 쓰는 읽기만 — 로그인 잠김(참일 때만 말함) · 재지원 수 · 팝업 닫은 수 · 작성자 이름 · 한 번 더 읽는 기능 스위치 · 회사 시간대.
    // 서류 · 읽음 기록 — 본체의 읽기가 실패해도 끝까지 읽은 확인 읽기로 채워 답이 같다.
    const unused = ["staff_id_documents", "announcement_reads", "auth.users", "auth_account_locks", "job_applications", "announcement_popup_dismissals", "profiles", "teams", "organization_features", "organizations", "memberships", "platform_admins", "invite_codes"];
    expect(survived.filter((table) => !unused.includes(table))).toEqual([]);
  });
});

describe("빈 회사 · 큰 표", () => {
  it("첫날 — 대표 한 사람뿐이어도 답한다", async () => {
    for (const table of Object.keys(db.tables)) if (!["organization_features", "organizations", "platform_admins", "profiles"].includes(table)) db.tables[table] = db.tables[table]!.filter((item) => table === "memberships" && item.user_id === BOSS);
    expect(await ok("staff_directory")).toMatchObject({ company: { active: 1, total: 1 }, matched: 1 });
    expect(await ok("invite_codes")).toMatchObject({ invites: [], usable: 0 });
    expect(await ok("staff_document_status")).toMatchObject({ counts: { all: 1, missing: 1 } });
    expect(await ok("job_applications")).toMatchObject({ applications: [], byStatus: { interview: 0, pending: 0, screening: 0 }, total: 0 });
    expect(await ok("announcement_read_status")).toMatchObject({ announcements: [] });
  });
  it("한 번에 읽는 줄을 넘으면 readCapped — 틀린 수를 말하지 않는다", async () => {
    db.maxRows = 3;
    for (const name of ["staff_directory", "invite_codes", "staff_document_status"]) {
      const data = await ok(name);
      expect(data.readCapped, name).toBe(true);
      expect(JSON.stringify(data), name).not.toMatch(/"company"|"usable"|"byState"|"counts"|"matched"/);
    }
    db.maxRows = 2;
    expect(await ok("announcement_read_status")).toMatchObject({ readCapped: true });
  });
  it("읽음 기록이 한 장을 넘으면 화면의 수가 적게 나온다 — 목록도 끝까지 읽은 맞는 수를 주고 표시한다", async () => {
    const t = db.tables;
    t.announcement_reads = [...Array.from({ length: 1000 }, (_, i) => read(NOTICE.archived, ID(50000 + i))), read(NOTICE.main, MINSU)];
    const data = await ok("announcement_read_status");
    expect((await getAdminAnnouncements(sessionOf("admin") as never)).announcements.find((item) => item.id === NOTICE.main)!.readCount).toBe(0);
    expect(data.announcements).toMatchObject([{ readCount: 1, screenCountLower: true, unreadCount: 4 }, { readCount: 0 }]);
    expect((data.announcements as object[])[1]).not.toHaveProperty("screenCountLower");
    expect(await ok("announcement_read_status", { title: "연말" })).toMatchObject({ readCount: 1 });
  });
  it("지원서가 화면의 500건을 넘으면 — 수는 전체, 이름 찾기는 readCapped", async () => {
    db.tables.job_applications = Array.from({ length: 520 }, (_, i) => applicant(ID(30000 + i), i === 519 ? "마지막 사람" : `지원 ${i}`, new Date(Date.parse("2026-12-24T00:00:00Z") - i * 60_000).toISOString()));
    expect(await ok("job_applications")).toMatchObject({ applicationsOmitted: 490, total: 520 });
    const missed = await ok("job_applications", { name: "마지막" });
    expect(missed).toMatchObject({ applicantNotFound: true, readCapped: true });
  });
});
