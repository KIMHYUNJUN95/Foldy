/**
 * 유라 관리자 사람 · 초대 코드 · 직원 서류 · 채용 · 공지 읽음(Y5-7b) — 도구 쪽: 권한 표 · 입력 · 이름 · 상한 · 묶음 고르기. 문서 51c 「Y5-7b 에서 정한 세부」.
 * 화면 본체까지 돌리는 시험은 `yura-people-admin-real.test.ts`.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { computeCapabilities } from "@/lib/capabilities-server";
import { normalizeYuraEvidence } from "@/lib/ai-yura/chat/chat-model";
import { resolveYuraBundleLevels } from "@/lib/ai-yura/tools/bundle-levels";
import { initialYuraBundles, loadableYuraBundles, pickYuraBundles } from "@/lib/ai-yura/tools/bundle-select";
import { matchVisible } from "@/lib/ai-yura/tools/people-admin-match";
import { runYuraTool, YURA_BUNDLES } from "@/lib/ai-yura/tools/registry";
import { YURA_CHAT_EVIDENCE_KINDS, YURA_CHAT_TOOL_NAMES } from "@/lib/yura-chat-i18n";

const ORG = "00000000-0000-4000-8000-00000000000a";
const ID = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const NEW_KEYS = ["people", "staff_documents", "recruit", "announcement_reads"];
const BUNDLES = YURA_BUNDLES.filter((bundle) => NEW_KEYS.includes(bundle.key));
const TOOLS = BUNDLES.flatMap((bundle) => bundle.tools);
const TODAY = "2026-12-25";
const FEATURES = ["recruit", "tasks", "work_report", "suggestions"];

type Tier = "admin" | "manager" | "staff";
type Surface = "admin" | "mobile";
const session = (tier: Tier, over: Record<string, unknown> = {}) => ({ capabilities: computeCapabilities(tier), enabledFeatures: FEATURES, organization: { id: ORG }, supportMode: null, user: { id: ID(1), preferredLanguage: "ko" }, ...over }) as never;
const ctx = (tier: Tier = "admin", surface: Surface = "admin", over: Record<string, unknown> = {}) => ({ context: null, session: session(tier, over), surface, today: TODAY });

const INPUT: Record<string, Record<string, unknown>> = {
  announcement_read_status: { title: "연말 근무" },
  invite_codes: {},
  job_applications: {},
  staff_directory: {},
  staff_document_status: {},
};
const member = (n: number, name: string, over: Record<string, unknown> = {}) => ({ active: true, employment: null, isDeveloper: false, joinedOn: "2025-04-01", loginLocked: false, membershipId: ID(100 + n), name, team: "현장", tier: "staff", ...over });
const invite = (n: number, over: Record<string, unknown> = {}) => ({ daysLeft: 5, expiresOn: "2026-12-30", issuer: "대표", maxUses: 3, name: `초대 ${n}`, remainingUses: 2, state: "live", tier: "staff", ...over });
const doc = (n: number, name: string, over: Record<string, unknown> = {}) => ({ daysLeft: null, expiresOn: null, name, needsProfileInfo: false, staffId: ID(n), status: "missing", ...over });
const application = (n: number, over: Record<string, unknown> = {}) => ({ applicationId: ID(300 + n), appliedAt: "2026-12-24T10:00+09:00", employmentType: "아르바이트", hasResume: true, jobTitle: "객실 정비", name: `지원자${n}`, status: "pending", ...over });
const notice = (n: number, title: string, over: Record<string, unknown> = {}) => ({ announcementId: ID(400 + n), publishedAt: "2026-12-20T10:00+09:00", readCount: 1, recipients: 3, status: "published", title, unreadCount: 2, ...over });
/** 진짜 로더처럼 찾는 말(`search`)에 맞은 줄의 id 를 같이 준다. */
const withMatches = (value: unknown, search: unknown) => {
  const found = value as { ok?: boolean; staff?: Record<string, string>[]; rows?: Record<string, string>[]; announcements?: Record<string, string>[] };
  if (!found?.ok || typeof search !== "string") return value;
  const [rows, id, text] = found.staff ? [found.staff, "membershipId", "name"] : found.announcements ? [found.announcements, "announcementId", "title"] : [found.rows!, "staffId", "name"];
  return { ...found, matchedIds: matchVisible(rows.map((row) => ({ masked: row[text]!, raw: row[text]!, shown: row[text]! })), search, search).map((index) => rows[index]![id]) };
};
const byStatus = { interview: 0, pending: 1, screening: 0 };

function fakeLoaders(over: Record<string, unknown> = {}) {
  const base: Record<string, unknown> = {
    announcementReaders: async () => ({ ok: true, publishedAt: "2026-12-20T10:00+09:00", readers: [{ name: "민수", readAt: "2026-12-21T09:00+09:00" }], recipients: 3, status: "published", title: "연말 근무 안내", unnamedRead: 0, unnamedUnread: 0, unread: ["안나", "하나"] }),
    announcementReadList: async () => ({ announcements: [notice(1, "연말 근무 안내"), notice(2, "주차 안내")], ok: true, readCapped: false }),
    inviteCodes: async () => ({ invites: [invite(1), invite(2, { daysLeft: null, remainingUses: 0, state: "used" })], ok: true, readCapped: false }),
    jobApplications: async () => ({ byStatus, ok: true, readCapped: false, rows: [application(1)], total: 1 }),
    staffDirectory: async () => ({ canViewEmployment: true, ok: true, readCapped: false, staff: [member(2, "민수"), member(3, "안나", { tier: "manager" }), member(4, "안나", { active: false, team: null }), member(5, "안나마리아")] }),
    staffDocuments: async () => ({ ok: true, readCapped: false, rows: [doc(2, "민수", { status: "pending" }), doc(3, "안나"), doc(4, "안나", { status: "returned" }), doc(5, "하나", { daysLeft: 10, expiresOn: "2027-01-04", status: "within30" })] }),
    ...over,
  };
  const calls: string[] = [];
  const args: unknown[][] = [];
  const loaders = new Proxy({}, { get: (_t, name: string) => (name in base ? (...rest: unknown[]) => (calls.push(name), args.push(rest.slice(1)), Promise.resolve((base[name] as (...a: unknown[]) => unknown)(...rest)).then((value) => (name === "announcementReaders" ? value : withMatches(value, rest[1])))) : undefined) });
  return { args, calls, loaders: loaders as never };
}
const run = async (name: string, input: Record<string, unknown> = INPUT[name]!, c = ctx(), over: Record<string, unknown> = {}) => {
  const { args, calls, loaders } = fakeLoaders(over);
  const result = (await runYuraTool(name, input, c as never, loaders, TOOLS)) as { ok: boolean; error?: string; data: Record<string, never>; evidence: Record<string, never>[] };
  return { ...result, args, calls };
};

beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => undefined));

describe("도구 × 역할 — 읽기 전에 판정한다", () => {
  const PEOPLE = ["staff_directory", "invite_codes"];
  const MOBILE = [...PEOPLE, "staff_document_status"];
  const table: [string, Tier, Surface, Record<string, unknown>, (name: string) => boolean][] = [
    ["어드민 · 대시보드", "admin", "admin", {}, () => true],
    ["매니저 · 대시보드", "manager", "admin", {}, (name) => name !== "staff_document_status"],
    ["스태프 · 대시보드", "staff", "admin", {}, () => false],
    ["어드민 · 모바일", "admin", "mobile", {}, (name) => MOBILE.includes(name)],
    ["매니저 · 모바일", "manager", "mobile", {}, (name) => PEOPLE.includes(name)],
    ["스태프 · 모바일", "staff", "mobile", {}, () => false],
    ["지원 보기", "admin", "admin", { supportMode: { organizationId: ORG } }, () => false],
    ["채용이 꺼진 회사", "admin", "admin", { enabledFeatures: [] }, (name) => name !== "job_applications"],
  ];
  it("도구는 5개", () => expect(TOOLS.map((tool) => tool.name).sort()).toEqual(Object.keys(INPUT).sort()));
  for (const [label, tier, surface, over, allowed] of table) {
    it(label, async () => {
      for (const tool of TOOLS) {
        const result = await run(tool.name, undefined, ctx(tier, surface, over));
        expect(result.ok, tool.name).toBe(allowed(tool.name));
        if (!result.ok) expect([result.error, result.calls], tool.name).toEqual(["no_permission", []]);
      }
    });
  }
  it("권한 하나만 빠져도 그 도구는 닫힌다", async () => {
    const without = async (key: string) => {
      const names: string[] = [];
      for (const tool of TOOLS) if (!(await run(tool.name, undefined, ctx("admin", "admin", { capabilities: computeCapabilities("admin").filter((item) => item !== key) }))).ok) names.push(tool.name);
      return names.sort();
    };
    expect(await without("user.manage")).toEqual(["invite_codes", "staff_directory", "staff_document_status"]);
    expect(await without("staff_documents.view")).toEqual(["staff_document_status"]);
    expect(await without("job_application.read")).toEqual(["job_applications"]);
    expect(await without("announcement.manage")).toEqual([]);
    expect(await without("admin_web.access")).toEqual(Object.keys(INPUT).sort());
    expect((await run("announcement_read_status", undefined, ctx("staff", "admin", { capabilities: ["admin_web.access"] }))).error).toBe("no_permission");
  });
  const LOADERS = ["announcementReadList", "inviteCodes", "jobApplications", "staffDirectory", "staffDocuments"];
  it("DB 가 권한 없다고 하면 no_permission, 읽기가 실패하면 failed", async () => {
    const denied = Object.fromEntries(LOADERS.map((name) => [name, async () => ({ error: "no_permission", ok: false })]));
    const boom = Object.fromEntries(LOADERS.map((name) => [name, async () => Promise.reject(new Error("boom"))]));
    for (const tool of TOOLS) {
      expect((await run(tool.name, undefined, ctx(), denied)).error, tool.name).toBe("no_permission");
      expect((await run(tool.name, undefined, ctx(), boom)).error, tool.name).toBe("failed");
    }
    expect((await run("announcement_read_status", undefined, ctx(), { announcementReaders: async () => Promise.reject(new Error("boom")) })).error).toBe("failed");
  });
});

describe("입력", () => {
  it("모르는 열쇠 · 틀린 값은 읽기 전에 거절", async () => {
    const bad: [string, Record<string, unknown>][] = [
      ...TOOLS.map((tool): [string, Record<string, unknown>] => [tool.name, { ...INPUT[tool.name], organizationId: ID(9) }]),
      ["staff_directory", { staff: " " }],
      ["staff_directory", { tier: "owner" }],
      ["staff_directory", { status: "gone" }],
      ["staff_directory", { employment: "part" }],
      ["staff_directory", { team: "" }],
      ["invite_codes", { state: "open" }],
      ["staff_document_status", { filter: "late" }],
      ["staff_document_status", { filter: "missing", staff: "민수" }],
      ["job_applications", { status: "hired" }],
      ["job_applications", { from: "2026-02-30" }],
      ["job_applications", { from: "2026-12-10", to: "2026-12-01" }],
      ["job_applications", { applicationId: "x" }],
      ["job_applications", { applicationId: ID(301), name: "민수" }],
      ["job_applications", { name: "x".repeat(101) }],
      ["announcement_read_status", { announcementId: "x" }],
      ["announcement_read_status", { announcementId: ID(401), title: "연말" }],
    ];
    for (const [name, input] of bad) {
      const result = await run(name, input);
      expect([result.error, result.calls], `${name} ${JSON.stringify(input)}`).toEqual(["invalid_input", []]);
    }
  });
});

describe("직원 목록", () => {
  it("회사 전체 수와 줄 — 단계 · 팀 · 상태 · 들어온 날", async () => {
    const { data } = await run("staff_directory");
    expect(data).toMatchObject({ company: { active: 3, inactive: 1, total: 4 }, matched: 4, matchedActive: 3, staffOmitted: 0 });
    expect((data.staff as object[])[0]).toEqual({ joinedOn: "2025-04-01", name: "민수", status: "active", team: "현장", tier: "staff" });
    expect((data.staff as object[])[2]).toMatchObject({ status: "inactive", teamUnassigned: true });
  });
  it("거르기 — 단계 · 상태 · 팀 · 고용 형태", async () => {
    const names = async (input: Record<string, unknown>, over = {}) => ((await run("staff_directory", input, ctx(), over)).data.staff as { name: string }[]).map((item) => item.name);
    expect(await names({ tier: "manager" })).toEqual(["안나"]);
    expect(await names({ status: "inactive" })).toEqual(["안나"]);
    expect((await run("staff_directory", { tier: "staff" })).data).toMatchObject({ company: { active: 3 }, matched: 3, matchedActive: 2 });
    // 상태를 정해 물으면 「몇 명」 은 matched — 퇴사자를 0명이라 하지 않게 matchedActive 를 빼고 준다.
    for (const [status, matched] of [["inactive", 1], ["active", 3]] as const) {
      const { data } = await run("staff_directory", { status });
      expect(data).toMatchObject({ matched });
      expect(data).not.toHaveProperty("matchedActive");
    }
    expect(TOOLS.find((tool) => tool.name === "staff_directory")!.description).toMatch(/when status is given[^.]*matched/i);
    expect(await names({ team: "현장" })).toHaveLength(3);
    expect(await names({ team: "none" })).toHaveLength(1);
    const staff = [member(2, "민수", { employment: { since: "2026-01-01", type: "hourly" } }), member(3, "안나", { employment: { since: null, type: "salaried" } })];
    expect(await names({ employment: "hourly" }, { staffDirectory: async () => ({ canViewEmployment: true, ok: true, readCapped: false, staff }) })).toEqual(["민수"]);
  });
  it("모르는 팀은 0명이 아니라 teamNotFound", async () => {
    expect((await run("staff_directory", { team: "주방" })).data).toMatchObject({ teamNotFound: true, teams: ["현장"] });
    expect((await run("staff_directory", { team: "주방" })).data).not.toHaveProperty("matched");
  });
  it("고용 형태 — 볼 수 없는 사람이 거르면 no_permission, 줄에도 없다", async () => {
    const over = { staffDirectory: async () => ({ canViewEmployment: false, ok: true, readCapped: false, staff: [member(2, "민수")] }) };
    expect((await run("staff_directory", { employment: "hourly" }, ctx("manager"), over)).error).toBe("no_permission");
    expect(JSON.stringify((await run("staff_directory", {}, ctx("manager"), over)).data)).not.toContain("employment");
  });
  it("이름 — 똑같은 이름이 먼저, 여럿이면 모두 + staffAmbiguous, 없으면 staffNotFound", async () => {
    const same = await run("staff_directory", { staff: "안나" });
    expect(same.data).toMatchObject({ matched: 2, staffAmbiguous: true });
    const one = await run("staff_directory", { staff: "마리아" });
    expect(one.data).toMatchObject({ matched: 1, staff: [{ name: "안나마리아" }] });
    expect(one.data).not.toHaveProperty("staffAmbiguous");
    expect(one.evidence).toEqual([{ href: "/admin/users", kind: "staff", label: "안나마리아", params: { member: ID(105) } }]);
    expect((await run("staff_directory", { staff: "마리아" }, ctx("admin", "mobile"))).evidence).toEqual([{ href: `/mobile/users/${ID(105)}`, kind: "staff", label: "안나마리아" }]);
    const none = await run("staff_directory", { staff: "철수" });
    expect(none.data).toMatchObject({ candidates: [{ name: "민수" }, { name: "안나" }, { name: "안나" }, { name: "안나마리아" }], staffNotFound: true });
    expect(none.data).not.toHaveProperty("matched");
    // 사람은 있는데 다른 거르기에 걸린 것은 「못 찾음」 이 아니다.
    expect((await run("staff_directory", { staff: "민수", status: "inactive" })).data).toMatchObject({ matched: 0 });
  });
  it("「개발자」 는 화면처럼 단계 대신, 잠김은 참일 때만", async () => {
    const { data } = await run("staff_directory", {}, ctx(), { staffDirectory: async () => ({ canViewEmployment: true, ok: true, readCapped: true, staff: [member(2, "민수", { isDeveloper: true, loginLocked: true, tier: "admin" }), member(3, "안나")] }) });
    expect(data).toMatchObject({ readCapped: true, staff: [{ loginLocked: true, tier: "developer" }, {}] });
    expect((data.staff as object[])[1]).not.toHaveProperty("loginLocked");
  });
});

describe("초대 코드 · 직원 서류", () => {
  it("상태별 수 — usable 은 쓸 수 있는 것만", async () => {
    const { data, evidence } = await run("invite_codes");
    expect(data).toMatchObject({ byState: { expired: 0, live: 1, off: 0, stopped: 0, used: 1 }, invitesOmitted: 0, matched: 2, usable: 1 });
    expect((data.invites as object[])[0]).toEqual({ daysLeft: 5, expiresOn: "2026-12-30", issuer: "대표", material: { name: "초대 1" }, maxUses: 3, remainingUses: 2, state: "live", tier: "staff" });
    expect(evidence).toEqual([{ href: "/admin/users/invites", kind: "invite_codes", label: TODAY }]);
    expect((await run("invite_codes", { state: "live" })).data).toMatchObject({ byState: { used: 1 }, matched: 1 });
    expect((await run("invite_codes", {}, ctx("manager", "mobile"))).evidence[0]).toMatchObject({ href: "/mobile/users/invites" });
  });
  it("단계 없는 옛 코드는 tier not_set", async () => {
    expect((await run("invite_codes", {}, ctx(), { inviteCodes: async () => ({ invites: [invite(1, { state: "stopped", tier: null })], ok: true, readCapped: false }) })).data).toMatchObject({ invites: [{ tier: "not_set" }], usable: 0 });
  });
  it("서류 — 화면의 거르기 수, 돌려보낸 사람은 따로", async () => {
    const { data, evidence } = await run("staff_document_status");
    expect(data).toMatchObject({ counts: { all: 4, expired: 0, missing: 2, pending: 1, within90: 1 }, matched: 4, sentBack: 1 });
    expect(evidence).toEqual([{ href: "/admin/users/documents", kind: "staff_documents", label: TODAY }]);
    const missing = await run("staff_document_status", { filter: "missing" });
    expect(missing.data).toMatchObject({ matched: 2, staff: [{ name: "안나", status: "missing" }, { name: "안나", status: "returned" }] });
  });
  it("서류 — 한 사람 · 겹치는 이름 · 모르는 이름", async () => {
    const one = await run("staff_document_status", { staff: "하나" });
    expect(one.data).toMatchObject({ matched: 1, staff: [{ daysLeft: 10, expiresOn: "2027-01-04", name: "하나", status: "within30" }] });
    expect(one.evidence).toEqual([{ href: "/admin/users/documents", kind: "staff_documents", label: "하나", params: { u: ID(5) } }]);
    expect((await run("staff_document_status", { staff: "하나" }, ctx("admin", "mobile"))).evidence[0]).toMatchObject({ href: `/mobile/users/documents/${ID(5)}` });
    expect((await run("staff_document_status", { staff: "안나" })).data).toMatchObject({ matched: 2, staffAmbiguous: true });
    const none = await run("staff_document_status", { staff: "철수" });
    expect(none.data).toMatchObject({ staffNotFound: true });
    expect(JSON.stringify(none.data)).not.toMatch(/counts|status/);
  });
});

describe("채용", () => {
  it("단계별 수 · 줄 · 로더에 넘기는 거르기", async () => {
    const { args, data, evidence } = await run("job_applications", { from: "2026-12-01", jobTitle: "정비", name: "지원", status: "pending", to: "2026-12-25" });
    expect(args).toEqual([[{ from: "2026-12-01", jobTitle: "정비", limit: 30, name: "지원", status: "pending", to: "2026-12-25" }]]);
    expect(data).toMatchObject({ applications: [{ applicationId: ID(301), appliedAt: "2026-12-24T10:00+09:00", hasResume: true, material: { employmentType: "아르바이트", jobTitle: "객실 정비", name: "지원자1" }, status: "pending" }], applicationsOmitted: 0, byStatus, total: 1 });
    expect(evidence).toEqual([{ href: "/admin/recruit", kind: "recruit", label: "2026-12-01 ~ 2026-12-25", params: { from: "2026-12-01", status: "pending", to: "2026-12-25" } }]);
  });
  it("안 주면 모든 단계 — 화면은 접수 탭이 기본이라 주소에 all 을 싣는다", async () => {
    expect((await run("job_applications")).evidence[0]).toMatchObject({ params: { status: "all" } });
  });
  it("한 건 · 이력서 없음은 false 로 말한다", async () => {
    const { data, evidence } = await run("job_applications", { applicationId: ID(301) }, ctx(), { jobApplications: async () => ({ byStatus: null, ok: true, readCapped: false, rows: [application(1, { hasResume: false })], total: 1 }) });
    expect(data).toMatchObject({ applications: [{ hasResume: false }] });
    expect(data).not.toHaveProperty("byStatus");
    expect(evidence).toEqual([{ href: "/admin/recruit", kind: "recruit", label: "지원자1", params: { application: ID(301) } }]);
  });
  it("모르는 직무 · 이름은 「0명」 이 아니다", async () => {
    const title = await run("job_applications", { jobTitle: "요리" }, ctx(), { jobApplications: async () => ({ jobTitles: ["객실 정비", "프런트"], ok: true, reason: "not_found" }) });
    expect(title.data).toMatchObject({ jobTitleNotFound: true, material: { jobTitles: ["객실 정비", "프런트"] } });
    const many = await run("job_applications", { jobTitle: "정비" }, ctx(), { jobApplications: async () => ({ jobTitles: ["객실 정비", "시설 정비"], ok: true, reason: "ambiguous" }) });
    expect(many.data).toMatchObject({ jobTitleAmbiguous: true });
    const name = await run("job_applications", { name: "철수" }, ctx(), { jobApplications: async () => ({ byStatus, ok: true, readCapped: false, rows: [], total: 0 }) });
    expect(name.data).toMatchObject({ applicantNotFound: true });
    expect(name.data).not.toHaveProperty("total");
  });
});

describe("공지 읽음", () => {
  it("제목으로 찾은 한 건 — 읽은 사람 · 안 읽은 사람", async () => {
    const { args, data, evidence } = await run("announcement_read_status");
    expect(args[1]).toEqual([ID(401)]);
    expect(data).toMatchObject({ announcementId: ID(401), material: { title: "연말 근무 안내" }, readBy: [{ name: "민수", readAt: "2026-12-21T09:00+09:00" }], readCount: 1, status: "published", unreadBy: ["안나", "하나"], unreadCount: 2 });
    expect(evidence).toEqual([{ href: "/admin/announcements", id: ID(401), kind: "announcements", label: "연말 근무 안내", params: { id: ID(401) } }]);
  });
  it("제목을 안 주면 나간 공지의 목록과 수만 — 작성 중은 빼고", async () => {
    const list = async () => ({ announcements: [notice(1, "가"), notice(2, "나", { status: "draft" }), notice(3, "다", { status: "archived" })], ok: true, readCapped: false });
    const { calls, data } = await run("announcement_read_status", {}, ctx(), { announcementReadList: list });
    expect(calls).toEqual(["announcementReadList"]);
    expect(data).toMatchObject({ announcements: [{ announcementId: ID(401), material: { title: "가" }, readCount: 1, recipients: 3, unreadCount: 2 }, { announcementId: ID(403), status: "archived" }], announcementsOmitted: 0 });
  });
  it("비슷한 것 여럿 → 후보, 없음 → announcementNotFound", async () => {
    expect((await run("announcement_read_status", { title: "안내" })).data).toMatchObject({ announcementAmbiguous: true, candidates: [{ announcementId: ID(401) }, { announcementId: ID(402) }] });
    const none = await run("announcement_read_status", { title: "소방 훈련" });
    expect(none.data).toMatchObject({ announcementNotFound: true });
    expect(none.calls).toEqual(["announcementReadList"]);
  });
  it("띄어쓰기 · 대소문자가 달라도 찾고, 똑같은 제목이 먼저다", async () => {
    expect((await run("announcement_read_status", { title: "연말근무" })).data).toMatchObject({ announcementId: ID(401) });
    const list = async () => ({ announcements: [notice(1, "휴무 안내"), notice(2, "휴무")], ok: true, readCapped: false });
    expect((await run("announcement_read_status", { title: "휴무" }, ctx(), { announcementReadList: list })).data).toMatchObject({ announcementId: ID(402) });
  });
  it("작성 중인 공지 — 아직 아무에게도 안 나갔다", async () => {
    const { data } = await run("announcement_read_status", undefined, ctx(), { announcementReaders: async () => ({ ok: true, publishedAt: null, readers: [], recipients: 0, status: "draft", title: "작성 중", unnamedRead: 0, unnamedUnread: 0, unread: [] }) });
    expect(data).toMatchObject({ notPublished: true, status: "draft" });
    expect(JSON.stringify(data)).not.toMatch(/readCount|unread/);
  });
  it("목록에 없는 id 는 not_found", async () => {
    const result = await run("announcement_read_status", { announcementId: ID(999) }, ctx(), { announcementReaders: async () => ({ error: "not_found", ok: false }) });
    expect([result.error, result.calls]).toEqual(["not_found", ["announcementReaders"]]);
  });
});

describe("상한 · 근거", () => {
  it("넘치면 자르고 나머지 수를 말한다", async () => {
    const many = <T,>(count: number, make: (n: number) => T) => Array.from({ length: count }, (_, i) => make(i));
    const staff = await run("staff_directory", {}, ctx(), { staffDirectory: async () => ({ canViewEmployment: false, ok: true, readCapped: false, staff: many(75, (n) => member(n, `직원${n}`)) }) });
    expect([(staff.data.staff as unknown[]).length, staff.data.staffOmitted, staff.data.matched]).toEqual([60, 15, 75]);
    const invites = await run("invite_codes", {}, ctx(), { inviteCodes: async () => ({ invites: many(35, (n) => invite(n)), ok: true, readCapped: false }) });
    expect([(invites.data.invites as unknown[]).length, invites.data.invitesOmitted, invites.data.usable]).toEqual([30, 5, 35]);
    const docs = await run("staff_document_status", {}, ctx(), { staffDocuments: async () => ({ ok: true, readCapped: false, rows: many(70, (n) => doc(n, `직원${n}`)) }) });
    expect([(docs.data.staff as unknown[]).length, docs.data.staffOmitted]).toEqual([60, 10]);
    const jobs = await run("job_applications", {}, ctx(), { jobApplications: async () => ({ byStatus, ok: true, readCapped: true, rows: many(30, (n) => application(n)), total: 42 }) });
    expect([jobs.data.applicationsOmitted, jobs.data.readCapped]).toEqual([12, true]);
    const reads = await run("announcement_read_status", undefined, ctx(), { announcementReaders: async () => ({ ok: true, publishedAt: null, readers: many(63, (n) => ({ name: `a${n}`, readAt: null })), recipients: 124, status: "published", title: "가", unnamedRead: 0, unnamedUnread: 0, unread: many(61, (n) => `b${n}`) }) });
    expect([reads.data.readCount, reads.data.readByOmitted, reads.data.unreadCount, reads.data.unreadByOmitted]).toEqual([63, 3, 61, 1]);
    const list = await run("announcement_read_status", {}, ctx(), { announcementReadList: async () => ({ announcements: many(25, (n) => notice(n, `공지${n}`)), ok: true, readCapped: false }) });
    expect([(list.data.announcements as unknown[]).length, list.data.announcementsOmitted]).toEqual([15, 10]);
  });
  it("근거는 저장 검사를 통과하고, 그 화면 쪽 주소만 연다", async () => {
    for (const surface of ["admin", "mobile"] as const) {
      for (const tool of TOOLS) {
        const result = await run(tool.name, undefined, ctx("admin", surface));
        if (!result.ok) continue;
        expect(normalizeYuraEvidence(result.evidence), tool.name).toEqual(result.evidence);
        expect(result.evidence.length, tool.name).toBeGreaterThan(0);
        for (const item of result.evidence) {
          expect(item.href, tool.name).toMatch(new RegExp(`^/${surface}/`));
          expect(YURA_CHAT_EVIDENCE_KINDS).toContain(item.kind);
        }
      }
    }
  });
  it("도구마다 「찾아보는 중」 문구가 있고, 설명은 묶음당 4,000자 안", () => {
    for (const tool of TOOLS) expect(YURA_CHAT_TOOL_NAMES).toContain(tool.name);
    for (const bundle of BUNDLES) expect(bundle.tools.reduce((sum, tool) => sum + tool.description.length, 0), bundle.key).toBeLessThanOrEqual(4000);
  });
});

describe("묶음 고르기", () => {
  const levels = resolveYuraBundleLevels(YURA_BUNDLES, { levels: new Map(), ok: true });
  const loadable = (tier: Tier, surface: Surface, over: Record<string, unknown> = {}, rows = levels) => loadableYuraBundles({ levels: rows, session: session(tier, over), surface });
  const pick = (question: string, tier: Tier = "admin", surface: Surface = "admin", old = false, path?: string) =>
    pickYuraBundles({ context: path ? { kind: "page", path } : null, question }, old ? loadable(tier, surface).filter((bundle) => !NEW_KEYS.includes(bundle.key)) : loadable(tier, surface));
  const HITS: [string, string][] = [
    ["직원 목록 보여줘", "people"],
    ["직원 몇 명이야?", "people"],
    ["매니저가 누구야?", "people"],
    ["민지 언제 입사했어?", "people"],
    ["민지 어느 팀이야?", "people"],
    ["초대 코드 몇 개 남았어?", "people"],
    ["スタッフ一覧を見せて", "people"],
    ["招待コードはあと何個？", "people"],
    ["スタッフは何人いる？", "people"],
    ["Show me the staff list", "people"],
    ["How many invite codes are left?", "people"],
    ["Who are the managers?", "people"],
    ["알바 몇 명이야?", "people"],
    ["직원 수 알려줘", "people"],
    ["정비팀에 누구 있어?", "people"],
    ["List all employees", "people"],
    ["従業員の一覧", "people"],
    ["チームに誰がいる？", "people"],
    ["오늘 입사한 직원 있어?", "people"],
    ["직원 비자 언제 만료돼?", "staff_documents"],
    ["ビザが切れる人は？", "staff_documents"],
    ["Whose visa expires soon?", "staff_documents"],
    ["직원 체크인 전에 서류 다 냈어?", "staff_documents"],
    ["공지 안 본 직원 누구야?", "announcement_reads"],
    ["민지 공지 읽었어?", "announcement_reads"],
    ["Has Minji read the announcement?", "announcement_reads"],
    ["全員お知らせを読んだ？", "announcement_reads"],
    ["퇴사한 사람 누구야?", "people"],
    ["招待は何件残ってる？", "people"],
    ["How many people work here?", "people"],
    ["비자 만료되는 직원 있어?", "staff_documents"],
    ["在留期限が近い人は？", "staff_documents"],
    ["Who hasn't submitted documents?", "staff_documents"],
    ["프런트에 지원한 사람 있어?", "recruit"],
    ["공지 확인 안 한 사람?", "announcement_reads"],
    ["Has everyone read the notice?", "announcement_reads"],
    ["민지 서류 냈어?", "staff_documents"],
    ["서류 안 낸 사람 누구야?", "staff_documents"],
    ["재류카드 곧 만료되는 직원 있어?", "staff_documents"],
    ["在留カードの期限が近い人は？", "staff_documents"],
    ["書類を出していないスタッフは？", "staff_documents"],
    ["Whose residence card expires soon?", "staff_documents"],
    ["Which staff documents are waiting for review?", "staff_documents"],
    ["새 지원자 있어?", "recruit"],
    ["이번 주 지원서 몇 건 들어왔어?", "recruit"],
    ["면접 단계인 사람 누구야?", "recruit"],
    ["新しい応募者はいる？", "recruit"],
    ["Any new applicants?", "recruit"],
    ["Who is at the interview stage?", "recruit"],
    ["공지 안 읽은 사람 누구야?", "announcement_reads"],
    ["연말 공지 몇 명이 읽었어?", "announcement_reads"],
    ["お知らせを読んでいない人は？", "announcement_reads"],
    ["Who hasn't read the announcement?", "announcement_reads"],
    ["Who hasn't read the notice about the report?", "announcement_reads"],
    ["수리 담당 지원서 들어왔어?", "recruit"],
    ["예약 담당 채용 지원서 몇 건?", "recruit"],
    ["면접 예약된 사람", "recruit"],
    ["予約担当の応募は何件", "recruit"],
    ["修理担当の応募者はいる？", "recruit"],
    ["Any applications for the reservations job? New applicants?", "recruit"],
    ["내 초대 코드", "people"],
  ];
  it.each(HITS)("%s", (question, key) => expect(pick(question)).toContain(key));
  it("본인 것 · 다른 묶음의 질문은 예전과 같다", () => {
    for (const question of [
      "내 서류 냈어?", "내 재류카드 언제 만료돼?", "나 언제 입사했어?", "내 팀 어디야?", "私の在留カードの期限は？", "Did I submit my documents?", "When does my residence card expire?",
      "내 연차 며칠 남았어?", "나 오늘 몇 시에 출근했어?", "오늘 나 뭐 해야 해?", "안 읽은 공지 있어?", "未読のお知らせ", "Any unread announcements?", "내 할 일", "민수한테 준 할 일",
      "지금 누가 출근했어?", "오늘 출근한 직원 몇 명이야?", "민수 이번 달 근태", "안나 연차 며칠 남았어?", "교통비 확인할 거 있어?", "승인할 거 있어?", "오늘 청소 배정 누가 했어?", "이번 달 근무 신청 현황",
      "손님이 여권 서류를 보냈어", "게스트 신분증 확인했어?", "손님이 메시지 읽었어?", "답장 안 읽은 손님 누구야?", "이번 주 예약 몇 건이야?", "제안 승인할 거 있어?", "이번 달 매출", "오늘 체크인 몇 건이야?",
      "ゲストのパスポートは？", "Has the guest read my message?", "Any reply candidates?", "Resume the auto replies", "Which rooms are free tomorrow?", "오늘 일하는 직원 몇 명이야?", "내 비자 만료일 언제야?", "손님 비자 만료됐어?",
    ]) expect(pick(question), question).toEqual(pick(question, "admin", "admin", true));
  });
  it("낱말이 겹쳐도 딴 이야기면 싣지 않는다", () => {
    const wrong: [string, string[]][] = [
      ["staff_documents", ["체크인 서류 다 받았어?", "여권 서류 안 낸 예약 있어?", "투숙객 신분증", "분실물 신분증 있어?", "チェックイン書類は？", "パスポートの書類がない予約", "宿泊客の身分証", "宿泊者の在留カード", "忘れ物の身分証", "予約の書類は？", "Any check-in ID documents missing?", "lost ID card", "Tenant visa expired", "민지한테 서류 정리 할 일 줬어?"]],
      ["recruit", ["채용된 제안 있어?", "提案は採用された？", "Was my suggestion about interviews accepted?", "Any new applications for leave?", "休暇の応募", "휴가 지원서", "제안 지원서", "에어컨 수리 면접", "キャンペーンに応募した予約"]],
      ["people", ["어제 직원 몇 명 나왔어?", "직원 몇 명 쉬어?", "How many staff worked yesterday?", "昨日スタッフ何名働いた？", "今日スタッフ何人来てる？", "スタッフは何人休み？", "How many staff are off tomorrow?", "Which team cleaned room 201?", "어느 팀이 201호 청소했어?", "どのチームが201号室を清掃した？", "이 예약 어느 팀이 받아?"]],
      ["announcement_reads", ["게시판 글 읽은 사람 몇 명?", "掲示板を読んだ人", "Who read the board post?", "Who read the notice board post?", "업무일지 누가 읽었어?", "日報を読んだ人は？", "Who read my daily report?", "후기 몇 명이 읽었어?", "口コミを読んだ人", "Who read the review?", "나 공지 읽었어?", "Have I read the announcement?"]],
    ];
    for (const [key, questions] of wrong) for (const question of questions) expect(pick(question), question).not.toContain(key);
  });
  it("몇 명이 나왔나 · 쉬나 는 근태 묶음 쪽", () => {
    for (const question of ["어제 직원 몇 명 나왔어?", "How many staff worked yesterday?", "昨日スタッフ何名働いた？"]) expect(pick(question), question).toContain("attendance_roster");
    for (const question of ["직원 몇 명 쉬어?", "スタッフは何人休み？", "How many staff are off tomorrow?"]) expect(pick(question), question).toContain("leave_transport_admin");
  });
  it("체크아웃 · 예약이 몇 명 나왔나 는 근태가 아니다", () => {
    for (const question of ["체크아웃 몇 명 나왔어?", "예약 몇 명 나왔어?", "체크인 몇 명 나왔어?", "숙박객 몇 명 나왔어?", "予約は何名来ている？", "チェックアウトは何人来てる？", "How many bookings had people worked out?"]) expect(pick(question), question).not.toContain("attendance_roster");
    for (const question of ["오늘 몇 명 나왔어?", "오늘 몇 명이 나왔어?", "今日は何人来てる？", "How many people worked yesterday?", "청소 몇 명이 일했어?", "체크아웃 청소에 누가 출근했어?", "예약 담당 직원 몇 명 나왔어?"]) expect(pick(question), question).toContain("attendance_roster");
  });
  it("한 낱말을 두 번 세지 않는다 — 다른 묶음의 자리를 뺏지 않게", () => {
    for (const bundle of BUNDLES) {
      for (const lang of ["ko", "ja", "en"] as const) {
        for (const extra of [bundle.keywordsWhenNotSelf, bundle.keywordsWhenSelf]) {
          const words = [...bundle.keywords[lang], ...(extra?.[lang] ?? [])];
          for (const word of words) expect(words.filter((other) => other.includes(word)), `${bundle.key} ${word}`).toEqual([word]);
        }
      }
    }
    expect(pick("직원 서류 확인 할 일 공지에 올렸어?")).toContain("tasks");
    expect(pick("내 비자 언제 만료돼?")).toEqual(["my_work"]);
  });
  it("권한 없는 사람에게는 이름도 없고 고르기도 예전과 같다", () => {
    const names = (tier: Tier, surface: Surface, over = {}) => loadable(tier, surface, over).map((bundle) => bundle.key).filter((key) => NEW_KEYS.includes(key));
    expect(names("admin", "admin")).toEqual(NEW_KEYS);
    expect(names("admin", "mobile")).toEqual(["people", "staff_documents"]);
    expect(names("manager", "admin")).toEqual(["people", "recruit", "announcement_reads"]);
    expect(names("manager", "mobile")).toEqual(["people"]);
    expect([...names("staff", "admin"), ...names("staff", "mobile"), ...names("admin", "admin", { supportMode: { organizationId: ORG } })]).toEqual([]);
    expect(names("admin", "admin", { capabilities: computeCapabilities("admin").filter((key) => key !== "admin_web.access") })).toEqual([]);
    expect(names("admin", "admin", { enabledFeatures: [] })).toEqual(["people", "staff_documents", "announcement_reads"]);
    for (const [question] of HITS) expect(pick(question, "staff", "mobile"), question).toEqual(pick(question, "staff", "mobile", true));
  });
  it("회사가 끈 묶음은 없다 — 이전 대화에서 실렸어도", () => {
    const off = resolveYuraBundleLevels(YURA_BUNDLES, { levels: new Map(NEW_KEYS.map((key) => [key, "off" as const])), ok: true });
    expect(loadable("admin", "admin", {}, off).filter((bundle) => NEW_KEYS.includes(bundle.key))).toEqual([]);
    const history = [{ content: "직원 목록 보여줘", context: null, role: "user" as const }, { content: "네", context: null, role: "assistant" as const }];
    expect([...initialYuraBundles({ context: null, history, question: "새 지원자 있어?" }, loadable("admin", "admin"))]).toEqual(["people", "recruit"]);
    expect([...initialYuraBundles({ context: null, history, question: "새 지원자 있어?" }, loadable("admin", "admin", {}, off))]).toEqual([]);
    expect([...initialYuraBundles({ context: null, history, question: "새 지원자 있어?" }, loadable("staff", "admin"))]).toEqual([]);
  });
  it("그 화면에서 물으면 싣는다", () => {
    expect(pick("이거 뭐야?", "admin", "admin", false, "/admin/users/documents")).toContain("staff_documents");
    expect(pick("이거 뭐야?", "admin", "admin", false, "/admin/users")).toEqual(["people"]);
    expect(pick("이거 뭐야?", "admin", "admin", false, "/admin/recruit")).toEqual(["recruit"]);
    expect(pick("이거 뭐야?", "manager", "mobile", false, "/mobile/users/invites")).toEqual(["people"]);
  });
});
