/**
 * 유라 관리자 사람 · 초대 코드 · 직원 서류 · 채용 · 공지 읽음 묶음(Y5-7b) — 문서 51c 「Y5-7b 에서 정한 세부」. 읽기만(초대 만들기 · 단계 바꾸기 · 심사 · 독촉 없음).
 *
 * - **묶음 넷은 권한으로 갈린다**: 사람 · 초대 = `user.manage`(매니저도) · 직원 서류 = 거기에 `staff_documents.view`(어드민만) ·
 *   채용 = `job_application.read` + 회사의 채용 스위치 · 공지 읽음 = `announcement.manage` 또는 `announcement.create`. 모두 관리자 웹 접근이 있어야 한다.
 *   도구가 세션으로 먼저 거르고, 로더가 자료를 읽기 전에 DB 에서 다시 본다.
 * - **화면 쪽**: 사람 · 초대 · 서류는 모바일에도 같은 문 · 같은 자료의 화면이 있어(`/mobile/users*`) 모바일에서도 연다. 채용 · 공지 읽음은 대시보드에만 있다.
 * - **초대 코드 값은 어디에도 없다.** 연락처 · 생년월일 · 국적 · 카드 정보 · 이력서 주소 · 지원자의 글 · 메모도 로더가 버린다.
 * - 이름을 못 찾은 것과 0명을 가른다(`staffNotFound` · `applicantNotFound` · `teamNotFound` …).
 */
import { hasAdminWebAccess, type Capability } from "@/config/capabilities";
import { sessionHasFeature } from "@/config/features";
import type { InviteState } from "@/lib/invite-list";
import { JOB_APPLICATION_STATUSES, type JobApplicationStatus } from "@/lib/recruit/status";
import { countRoster, inRosterFilter, ROSTER_FILTERS, type RosterFilter } from "@/lib/staff-documents/roster";
import { isUuid, type YuraEvidenceRef } from "../chat/chat-model";
import { STAFF_CANDIDATES_MAX } from "./cleaning-bundle";
import { isDateKey, refuse } from "./core-bundle";
import { YURA_MATERIAL_NOTE } from "./guest-messages-bundle";
import { matchVisible } from "./people-admin-match";
import type { YuraReadAnnouncement } from "./people-admin-types";
import type { YuraBundle, YuraTool, YuraToolContext, YuraToolResult } from "./types";

export const DIRECTORY_MAX = 60;
export const INVITES_MAX = 30;
export const STAFF_DOCUMENTS_MAX = 60;
export const APPLICATIONS_MAX = 30;
export const READ_LIST_MAX = 15;
export const READ_PEOPLE_MAX = 60;
const TEXT_INPUT_MAX = 100;

const HREF = {
  announcements: "/admin/announcements",
  documents: { admin: "/admin/users/documents", mobile: "/mobile/users/documents" },
  invites: { admin: "/admin/users/invites", mobile: "/mobile/users/invites" },
  people: { admin: "/admin/users", mobile: "/mobile/users" },
  recruit: "/admin/recruit",
} as const;

const compact = <T extends Record<string, unknown>>(row: T) => Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null && value !== undefined && value !== "" && value !== false)) as Partial<T>;
const capped = <T,>(list: readonly T[], max: number) => ({ list: list.slice(0, max), omitted: Math.max(0, list.length - max) });
const answer = (data: Record<string, unknown>, evidence: YuraEvidenceRef[]): YuraToolResult => ({ data: { ...data, materialNote: YURA_MATERIAL_NOTE }, evidence, ok: true });

type Input = Record<string, unknown>;
type Gate = { all: readonly Capability[]; any?: readonly Capability[]; mobile?: boolean };
const PEOPLE_GATE: Gate = { all: ["user.manage"], mobile: true };
const DOCUMENTS_GATE: Gate = { all: ["user.manage", "staff_documents.view"], mobile: true };
const RECRUIT_GATE: Gate = { all: ["job_application.read"] };
const READS_GATE: Gate = { all: [], any: ["announcement.manage", "announcement.create"] };
/** 문 → 모르는 열쇠. */
function gate(input: Input, { session, surface }: YuraToolContext, rule: Gate, allowed: readonly string[]): YuraToolResult | null {
  const has = (key: Capability) => session.capabilities.includes(key);
  if (session.supportMode || !hasAdminWebAccess(session) || (surface !== "admin" && !rule.mobile)) return refuse("no_permission");
  if (!rule.all.every(has) || (rule.any && !rule.any.some(has))) return refuse("no_permission");
  return Object.keys(input).some((key) => !allowed.includes(key)) ? refuse("invalid_input") : null;
}

/** 안 주면 undefined, 틀리면 null. */
function textInput(raw: unknown): string | null | undefined {
  if (raw === undefined) return undefined;
  return typeof raw === "string" && raw.trim() && raw.length <= TEXT_INPUT_MAX ? raw.trim() : null;
}
function enumInput<T extends string>(raw: unknown, values: readonly T[]): T | null | undefined {
  if (raw === undefined) return undefined;
  return (values as readonly unknown[]).includes(raw) ? (raw as T) : null;
}
/** 모르는 이름 — 「0명」 이 아니라 못 찾았다고 한다. */
function staffNotFound(names: readonly string[], readCapped: boolean): YuraToolResult {
  const { list, omitted } = capped(names, STAFF_CANDIDATES_MAX);
  return answer({ candidates: list.map((name) => ({ name })), candidatesOmitted: omitted, staffNotFound: true, ...compact({ readCapped }) }, []);
}

const TIERS = ["admin", "manager", "staff"] as const;
const INVITE_STATES: readonly InviteState[] = ["live", "off", "stopped", "used", "expired"];
const APPLICATION_STATUSES = ["all", ...JOB_APPLICATION_STATUSES] as const;
const NO_TEAM = "none";

const announcementRow = (row: Pick<YuraReadAnnouncement, "announcementId" | "publishedAt" | "status" | "title">) => ({ announcementId: row.announcementId, material: { title: row.title }, ...compact({ publishedAt: row.publishedAt }), status: row.status });

const RUN = {
  async staff_directory(input, ctx, loaders) {
    const refused = gate(input, ctx, PEOPLE_GATE, ["employment", "staff", "status", "team", "tier"]);
    if (refused) return refused;
    const staff = textInput(input.staff);
    const team = textInput(input.team);
    const tier = enumInput(input.tier, TIERS);
    const status = enumInput(input.status, ["active", "inactive"] as const);
    const employment = enumInput(input.employment, ["hourly", "salaried"] as const);
    if (staff === null || team === null || tier === null || status === null || employment === null) return refuse("invalid_input");
    const found = await loaders.staffDirectory(ctx.session, staff);
    if (!found.ok) return refuse(found.error);
    if (employment && !found.canViewEmployment) return refuse("no_permission");
    const { readCapped } = found;

    const named = staff ? found.staff.filter((item) => found.matchedIds.includes(item.membershipId)) : found.staff;
    if (staff && named.length === 0) return staffNotFound(found.staff.map((item) => item.name), readCapped);
    const teams = [...new Set(found.staff.flatMap((item) => (item.team ? [item.team] : [])))];
    const wantedTeams = team && team !== NO_TEAM ? new Set(matchVisible(teams.map((item) => ({ masked: item, raw: item, shown: item })), team, team).map((index) => teams[index]!)) : null;
    if (wantedTeams?.size === 0) return answer({ teamNotFound: true, teams, ...compact({ readCapped }) }, []);
    const hits = named.filter(
      (item) =>
        (!tier || item.tier === tier) &&
        (!status || item.active === (status === "active")) &&
        (!employment || item.employment?.type === employment) &&
        (!team || (wantedTeams ? item.team !== null && wantedTeams.has(item.team) : item.team === null)),
    );
    const { list, omitted } = capped(hits, DIRECTORY_MAX);
    const active = found.staff.filter((item) => item.active).length;
    const only = staff && hits.length === 1 ? hits[0]! : null;
    return answer(
      {
        // 다 읽지 못했으면 수를 말하지 않는다.
        ...(readCapped ? { readCapped } : { company: { active, inactive: found.staff.length - active, total: found.staff.length }, matched: hits.length, ...(status ? {} : { matchedActive: hits.filter((item) => item.active).length }), staffOmitted: omitted }),
        ...compact({ staffAmbiguous: Boolean(staff) && hits.length > 1 }),
        staff: list.map((item) => ({
          name: item.name,
          tier: item.isDeveloper ? "developer" : (item.tier ?? "not_set"),
          status: item.active ? "active" : "inactive",
          ...compact({ employment: item.employment?.type, employmentSince: item.employment?.since, joinedOn: item.joinedOn, loginLocked: item.loginLocked, team: item.team, teamUnassigned: item.team === null }),
        })),
      },
      only
        ? ctx.surface === "mobile"
          ? [{ href: `${HREF.people.mobile}/${only.membershipId}`, kind: "staff", label: only.name || ctx.today }]
          : [{ href: HREF.people.admin, kind: "staff", label: only.name || ctx.today, params: { member: only.membershipId } }]
        : [{ href: HREF.people[ctx.surface], kind: "staff", label: ctx.today }],
    );
  },

  async invite_codes(input, ctx, loaders) {
    const refused = gate(input, ctx, PEOPLE_GATE, ["state"]);
    if (refused) return refused;
    const state = enumInput(input.state, INVITE_STATES);
    if (state === null) return refuse("invalid_input");
    const found = await loaders.inviteCodes(ctx.session);
    if (!found.ok) return refuse(found.error);
    const countOf = (wanted: InviteState) => found.invites.filter((item) => item.state === wanted).length;
    const hits = state ? found.invites.filter((item) => item.state === state) : found.invites;
    const { list, omitted } = capped(hits, INVITES_MAX);
    return answer(
      {
        ...(found.readCapped
          ? { readCapped: true }
          : { byState: Object.fromEntries(INVITE_STATES.map((key) => [key, countOf(key)])), invitesOmitted: omitted, matched: hits.length, usable: countOf("live") }),
        invites: list.map((item) => ({
          state: item.state,
          tier: item.tier ?? "not_set",
          maxUses: item.maxUses,
          remainingUses: item.remainingUses,
          // 0 = 오늘까지.
          ...(item.daysLeft === null ? {} : { daysLeft: item.daysLeft }),
          ...compact({ expiresOn: item.expiresOn, issuer: item.issuer, noExpiry: item.expiresOn === null, material: item.name ? { name: item.name } : undefined }),
        })),
      },
      [{ href: HREF.invites[ctx.surface], kind: "invite_codes", label: ctx.today }],
    );
  },

  async staff_document_status(input, ctx, loaders) {
    const refused = gate(input, ctx, DOCUMENTS_GATE, ["filter", "staff"]);
    if (refused) return refused;
    const staff = textInput(input.staff);
    const filter = enumInput<RosterFilter>(input.filter, ROSTER_FILTERS);
    if (staff === null || filter === null || (staff && filter)) return refuse("invalid_input");
    const found = await loaders.staffDocuments(ctx.session, staff);
    if (!found.ok) return refuse(found.error);
    const hits = staff ? found.rows.filter((item) => found.matchedIds.includes(item.staffId)) : found.rows.filter((item) => inRosterFilter(item.status, filter ?? "all"));
    if (staff && hits.length === 0) return staffNotFound(found.rows.map((item) => item.name), found.readCapped);
    const { list, omitted } = capped(hits, STAFF_DOCUMENTS_MAX);
    const only = staff && hits.length === 1 ? hits[0]! : null;
    return answer(
      {
        ...(found.readCapped
          ? { readCapped: true }
          : { counts: countRoster(found.rows.map((item) => ({ bucket: item.status }))), matched: hits.length, sentBack: found.rows.filter((item) => item.status === "returned").length, staffOmitted: omitted }),
        ...compact({ staffAmbiguous: Boolean(staff) && hits.length > 1 }),
        staff: list.map((item) => ({ name: item.name, status: item.status, ...(item.daysLeft === null ? {} : { daysLeft: item.daysLeft }), ...compact({ expiresOn: item.expiresOn, needsProfileInfo: item.needsProfileInfo }) })),
      },
      only
        ? ctx.surface === "mobile"
          ? [{ href: `${HREF.documents.mobile}/${only.staffId}`, kind: "staff_documents", label: only.name || ctx.today }]
          : [{ href: HREF.documents.admin, kind: "staff_documents", label: only.name || ctx.today, params: { u: only.staffId } }]
        : [{ href: HREF.documents[ctx.surface], kind: "staff_documents", label: ctx.today }],
    );
  },

  async job_applications(input, ctx, loaders) {
    if (!sessionHasFeature(ctx.session, "recruit")) return refuse("no_permission");
    const refused = gate(input, ctx, RECRUIT_GATE, ["applicationId", "from", "jobTitle", "name", "status", "to"]);
    if (refused) return refused;
    const { applicationId, from, to } = input;
    const name = textInput(input.name);
    const jobTitle = textInput(input.jobTitle);
    const status = enumInput<JobApplicationStatus | "all">(input.status, APPLICATION_STATUSES);
    if (name === null || jobTitle === null || status === null) return refuse("invalid_input");
    if (applicationId !== undefined && (!isUuid(applicationId) || Object.keys(input).length > 1)) return refuse("invalid_input");
    if ((from !== undefined && !isDateKey(from)) || (to !== undefined && !isDateKey(to)) || (from !== undefined && to !== undefined && (from as string) > (to as string))) return refuse("invalid_input");
    const range = compact({ from, to }) as { from?: string; to?: string };
    const found = await loaders.jobApplications(ctx.session, { limit: APPLICATIONS_MAX, status: status ?? "all", ...range, ...(applicationId ? { applicationId: applicationId as string } : {}), ...(jobTitle ? { jobTitle } : {}), ...(name ? { name } : {}) });
    if (!found.ok) return refuse(found.error);
    const screen: YuraEvidenceRef = { href: HREF.recruit, kind: "recruit", label: range.from || range.to ? `${range.from ?? ""} ~ ${range.to ?? ""}`.trim() : ctx.today, params: { ...range, status: status ?? "all" } };
    if ("reason" in found) {
      const { list, omitted } = capped(found.jobTitles, STAFF_CANDIDATES_MAX);
      return answer({ [found.reason === "ambiguous" ? "jobTitleAmbiguous" : "jobTitleNotFound"]: true, jobTitlesOmitted: omitted, material: { jobTitles: list } }, []);
    }
    if (name && found.total === 0) return answer({ applicantNotFound: true, ...compact({ readCapped: found.readCapped }) }, []);
    return answer(
      {
        total: found.total,
        ...(found.byStatus ? { byStatus: found.byStatus } : {}),
        applications: found.rows.map((row) => ({ applicationId: row.applicationId, material: compact({ employmentType: row.employmentType, jobTitle: row.jobTitle, name: row.name }), status: row.status, hasResume: row.hasResume, ...compact({ appliedAt: row.appliedAt }) })),
        applicationsOmitted: Math.max(0, found.total - found.rows.length),
        ...compact({ readCapped: found.readCapped }),
      },
      applicationId && found.rows[0] ? [{ href: HREF.recruit, kind: "recruit", label: found.rows[0].name || ctx.today, params: { application: applicationId as string } }] : [screen],
    );
  },

  async announcement_read_status(input, ctx, loaders) {
    const refused = gate(input, ctx, READS_GATE, ["announcementId", "title"]);
    if (refused) return refused;
    const { announcementId } = input;
    const title = textInput(input.title);
    if (title === null || (announcementId !== undefined && (!isUuid(announcementId) || title !== undefined))) return refuse("invalid_input");
    // 한 건 — 읽은 사람 · 안 읽은 사람의 이름까지.
    const one = async (id: string): Promise<YuraToolResult> => {
      const found = await loaders.announcementReaders(ctx.session, id);
      if (!found.ok) return refuse(found.error);
      const evidence: YuraEvidenceRef[] = [{ href: HREF.announcements, id, kind: "announcements", label: found.title || ctx.today, params: { id } }];
      const head = announcementRow({ ...found, announcementId: id });
      if (found.status === "draft") return answer({ ...head, notPublished: true }, evidence);
      const [readers, unread] = [capped(found.readers, READ_PEOPLE_MAX), capped(found.unread, READ_PEOPLE_MAX)];
      return answer(
        {
          ...head,
          recipients: found.recipients,
          readBy: readers.list.map((item) => ({ name: item.name, ...compact({ readAt: item.readAt }) })),
          readByOmitted: readers.omitted,
          readCount: found.readers.length + found.unnamedRead,
          unreadBy: unread.list,
          unreadByOmitted: unread.omitted,
          unreadCount: found.unread.length + found.unnamedUnread,
          ...compact({ withoutName: found.unnamedRead + found.unnamedUnread || null }),
        },
        evidence,
      );
    };
    if (announcementId !== undefined) return one(announcementId);

    const found = await loaders.announcementReadList(ctx.session, title);
    if (!found.ok) return refuse(found.error);
    const sent = found.announcements.filter((row) => row.status !== "draft");
    if (title === undefined) {
      const { list, omitted } = capped(sent, READ_LIST_MAX);
      return answer(
        {
          announcements: list.map((row) => ({ ...announcementRow(row), recipients: row.recipients, readCount: row.readCount, unreadCount: row.unreadCount, ...compact({ screenCountLower: row.screenCountLower }) })),
          announcementsOmitted: omitted,
          ...compact({ readCapped: found.readCapped }),
        },
        [{ href: HREF.announcements, kind: "announcements", label: ctx.today }],
      );
    }
    const hits = found.announcements.filter((row) => found.matchedIds.includes(row.announcementId));
    if (hits.length === 1) return one(hits[0]!.announcementId);
    const { list, omitted } = capped(hits.length > 1 ? hits : sent, STAFF_CANDIDATES_MAX);
    return answer({ [hits.length > 1 ? "announcementAmbiguous" : "announcementNotFound"]: true, candidates: list.map(announcementRow), candidatesOmitted: omitted, ...compact({ readCapped: found.readCapped }) }, []);
  },
} satisfies Record<string, YuraTool["run"]>;

const READ = { outside: "none", risk: "read" } as const;
const DB_GATE = { capabilityMode: "all", permissionSource: "db" } as const;
const object = (properties: Record<string, unknown>): YuraTool["input_schema"] => ({ additionalProperties: false, properties, type: "object" });
const STAFF = { description: "Staff member's name as the user said it.", type: "string" };
const NAMES = "staffNotFound = no such name in this list (say you could not find them, never \"none\"); staffAmbiguous = several people match, so tell them apart or ask.";
const CAPPED = "readCapped = too many to read at once, so totals are left out and some people may be missing; say so.";

const PEOPLE_TOOLS: readonly YuraTool[] = [
  {
    description: `Staff who belong to this company in Foldy, newest member first: tier (admin / manager / staff; developer = Foldy operator account), team (teamUnassigned = no team), status (inactive = access turned off, e.g. someone who left; people deleted from the company are not listed at all), joinedOn = the day they joined this company in Foldy, not their hire date. company = everyone; matched = rows passing the filters; matchedActive = only the active ones among them; up to ${DIRECTORY_MAX} rows (staffOmitted = the rest). "How many staff" means company.active, with a tier, team or employment filter ("how many managers") matchedActive. When status is given, matchedActive is left out and the number is matched ("how many inactive staff"). employment appears only for people allowed to see it; if it is missing, say it cannot be shown. loginLocked true = locked after repeated failed logins; when it is absent, do not say the login is fine. teamNotFound = no such team (teams = the real ones). ${NAMES} ${CAPPED} Phone numbers, email, pay, birthday and address are not available here: point to the staff screen.`,
    input_schema: object({
      employment: { enum: ["hourly", "salaried"], type: "string" },
      staff: STAFF,
      status: { enum: ["active", "inactive"], type: "string" },
      team: { description: `Team name, or "${NO_TEAM}" for people without a team.`, type: "string" },
      tier: { enum: TIERS, type: "string" },
    }),
    name: "staff_directory",
    action: "src/lib/user-management-data.ts#loadUserDirectory",
    capability: ["user.manage", "admin_web.access"],
    guard: "loader",
    ...DB_GATE,
    ...READ,
    // 본체가 이메일 · 전화 · 국적까지 돌려준다 — 로더가 버린다.
    secretOutput: true,
    run: RUN.staff_directory,
  },
  {
    description: `Invite codes this person may manage (managers see only codes for the staff tier, so never say these are all the company's codes to a manager). usable = codes that work right now (the number on the screen tab). state: live = usable, off = turned off, stopped = the issuer can no longer issue it so sign-up is blocked, used = no uses left, expired. remainingUses = sign-ups left on that code (only a live code can actually be used); daysLeft 0 = last day; noExpiry = no expiry date; issuer = person responsible; tier not_set = an old code that cannot be used. The code text and invite link are secret and never available here: tell the user to open the invite screen to copy them. Up to ${INVITES_MAX} rows, usable first (invitesOmitted = the rest). ${CAPPED}`,
    input_schema: object({ state: { enum: INVITE_STATES, type: "string" } }),
    name: "invite_codes",
    action: "src/lib/invite-codes-server.ts#listInvitesForActor",
    capability: ["user.manage", "admin_web.access"],
    guard: "loader",
    ...DB_GATE,
    ...READ,
    // 본체가 코드 값을 돌려준다 — 로더가 버리고, 이름에 적힌 코드도 가린다.
    secretOutput: true,
    run: RUN.invite_codes,
  },
];

const DOCUMENT_TOOLS: readonly YuraTool[] = [
  {
    description: `ID card registration (residence card and similar) of active staff only; other paperwork such as contracts is not covered, and people who left are not listed. status: pending = handed in, waiting for an admin to check; expired; within30 / within90 = expires within that many days; missing = nothing handed in; returned = handed in, but an admin asked for it again; ok = checked. counts are the screen's filters: missing includes returned (sentBack = how many of those), within90 includes within30. So "has not handed in" is status missing, and returned people did hand something in once. expiresOn and daysLeft (negative after expiry) are given only on expired, within30 and within90 rows; on any other row the date is simply not shown here, so do not say there is no expiry date: point to the screen. needsProfileInfo = an admin cannot upload for them until their profile is filled in. Order: most urgent first; up to ${STAFF_DOCUMENTS_MAX} rows (staffOmitted = the rest). ${NAMES} ${CAPPED} Card numbers, nationality, residence status and photos are never available here.`,
    input_schema: object({ filter: { description: "Not together with staff.", enum: ROSTER_FILTERS, type: "string" }, staff: STAFF }),
    name: "staff_document_status",
    action: "src/lib/staff-documents/roster-server.ts#loadStaffDocumentRoster",
    capability: ["user.manage", "staff_documents.view", "admin_web.access"],
    guard: "loader",
    ...DB_GATE,
    ...READ,
    // 본체가 카드 번호 · 국적 · 재류 자격을 돌려준다 — 로더가 버린다.
    secretOutput: true,
    run: RUN.staff_document_status,
  },
];

const RECRUIT_TOOLS: readonly YuraTool[] = [
  {
    description: `Job applications, newest first. status: pending = received, not reviewed yet ("new applicants"); screening = under review; interview = interview stage. Hiring or rejection is not recorded here, so never say someone was hired or rejected. total = matching applications (one person may apply more than once); byStatus = the same filters without status; up to ${APPLICATIONS_MAX} rows (applicationsOmitted = the rest). from / to = day applied, both included. jobTitleNotFound / jobTitleAmbiguous = pick from material.jobTitles and send that text back exactly as listed. applicantNotFound = no such name among the applications passing the other filters, not that nobody applied; readCapped = only the newest 500 were searched by name. Contact details, address, age, visa, the resume file, what the applicant wrote and review notes are not available here: point to the recruiting screen.`,
    input_schema: object({
      applicationId: { description: "One application, from an earlier answer. Alone.", type: "string" },
      from: { description: "YYYY-MM-DD", type: "string" },
      jobTitle: { description: "Job applied for.", type: "string" },
      name: { description: "Applicant's name.", type: "string" },
      status: { enum: APPLICATION_STATUSES, type: "string" },
      to: { description: "YYYY-MM-DD", type: "string" },
    }),
    name: "job_applications",
    action: "src/lib/recruit/applications.ts#listJobApplications",
    capability: ["job_application.read", "admin_web.access"],
    guard: "in-lib",
    ...DB_GATE,
    ...READ,
    secretOutput: false,
    run: RUN.job_applications,
  },
];

const READS_TOOLS: readonly YuraTool[] = [
  {
    description: `Who has and has not read a company announcement. With no input: sent announcements, pinned first then newest, with recipients, readCount and unreadCount (up to ${READ_LIST_MAX}; announcementsOmitted = the rest). screenCountLower = this count is exact, but the list on the screen can show a smaller number when there are very many read records; mention it if the user compares. Give title (words from it) or announcementId for the names: readBy with readAt, and unreadBy, up to ${READ_PEOPLE_MAX} each (…Omitted = the rest); withoutName = people counted but with no name in Foldy, so not listed. Recipients are the active staff it targets now, without its author. "Unread" means not opened in Foldy, not that the person refused or ignored it. announcementAmbiguous / announcementNotFound = choose from candidates or ask. notPublished = still a draft, sent to nobody. readCapped = older announcements were not read. If the user does not say which announcement, use the list first. Looking here never marks anything as read.`,
    input_schema: object({ announcementId: { description: "From an earlier answer. Not together with title.", type: "string" }, title: { description: "Title or part of it.", type: "string" } }),
    name: "announcement_read_status",
    action: "src/app/admin/announcements/actions.ts#getAnnouncementReadStatusConsole",
    capability: ["announcement.manage", "announcement.create"],
    guard: "in-action",
    permissionSource: "db",
    ...READ,
    secretOutput: false,
    run: RUN.announcement_read_status,
  },
];

const GUEST = { en: ["guest", "customer", "tenant"], ja: ["ゲスト", "お客", "宿泊者", "宿泊客"], ko: ["손님", "게스트", "고객", "투숙"] } as const;
/** 「직원 몇 명」 은 출근 · 청소 · 연차 이야기에도 나온다 — 날짜가 붙은 물음과 함께 그쪽 묶음의 일이다. */
const NOT_PEOPLE = {
  unless: {
    en: ["invite", "invitation", "staff list", "joined", "all employees"],
    ja: ["招待", "一覧", "入社"],
    ko: ["초대", "직원 목록", "직원 명단", "입사", "가입", "새로 들어온"],
  },
  words: {
    en: ["clock", "attendance", "working today", "working now", "worked", "shift", "cleaning", "cleaned", "assigned", "leave", "off today", "off tomorrow", "are off", "transport", "task", "applicant", "announcement", "document", "residence card", "today", "tomorrow", "yesterday", "booking", "reservation", "room", "maintenance", "repair"],
    ja: ["出勤", "退勤", "勤怠", "勤務", "シフト", "清掃", "割り当て", "有給", "休暇", "休み", "休ん", "働いた", "来てる", "来ている", "今日", "昨日", "明日", "交通費", "応募", "お知らせ", "書類", "在留カード", "予約", "号室", "修理"],
    ko: ["출근", "퇴근", "근태", "근무", "일하는", "일했", "야근", "나왔", "나와", "쉬어", "쉬는", "쉬나", "쉰", "오늘", "어제", "내일", "청소", "배정", "연차", "휴가", "교통비", "할 일", "지원자", "공지", "서류", "재류", "예약", "호실", "수리", "교육", "물어봐"],
  },
} as const;
/** 「서류 · 신분증」 은 체크인 · 분실물 · 영수증 이야기에도 나온다. 직원을 말하면 이 묶음의 일이다. */
const NOT_STAFF_PAPERS = {
  unless: { en: ["staff", "employee"], ja: ["スタッフ", "従業員", "社員", "アルバイト"], ko: ["직원", "스태프", "알바"] },
  words: {
    en: ["check-in", "check in", "checkin", "booking", "reservation", "passport", "lost", "found", "find", "left behind", "receipt", "order", "repair", "maintenance", "task", "suggestion", "complaint", "payment", "room"],
    ja: ["チェックイン", "予約", "パスポート", "忘れ物", "落とし物", "遺失物", "領収書", "レシート", "注文", "発注", "修理", "クレーム", "苦情", "提案", "タスク", "決済"],
    ko: ["체크인", "예약", "여권", "분실물", "유실물", "습득물", "영수증", "주문", "발주", "수리", "컴플레인", "불만", "제안", "할 일", "결제", "계약서"],
  },
} as const;
/** 「채용된 제안」 「휴가 신청(application)」 은 채용이 아니다. */
const NOT_RECRUIT = {
  unless: { en: ["applicant", "job application"], ja: ["応募者"], ko: ["지원자", "구직자"] },
  words: { en: ["suggestion", "leave", "vacation", "time off", "vendor", "discount"], ja: ["提案", "休暇", "有給", "キャンペーン"], ko: ["제안", "휴가", "연차", "수리 면접"] },
} as const;
/** 게시판 글 · 업무일지를 누가 읽었는지는 이 묶음이 모른다. */
const NOT_ANNOUNCEMENT = {
  unless: { en: ["announcement", "notice about", "notice regarding", "notice for"], ja: ["お知らせ"], ko: ["공지"] },
  words: { en: ["board", "bulletin", "post", "report"], ja: ["掲示板", "投稿", "日報"], ko: ["게시판", "게시글", "새 글", "업무일지", "업무 일지", "일지"] },
} as const;

/** Y6 · Y7 의 사람 쓰기 도구가 들어올 묶음 — 예정 목록의 열쇠(`people`)와 같다. 낱말끼리 서로를 품지 않게 둔다(두 번 세어 다른 묶음을 밀어낸다). */
export const YURA_PEOPLE_BUNDLE: YuraBundle = {
  allCapability: ["user.manage", "admin_web.access"],
  anyCapability: ["user.manage"],
  defaultLevel: "read",
  excludeKeywords: GUEST,
  key: "people",
  keywords: {
    en: [
      "staff list", "staff directory", "list of staff", "all employees", "list all staff", "list employees", "show employees", "how many staff", "how many employees", "how many managers", "how many part-timers", "people work here", "people are on the team",
      "invite code", "invitation code", "invite link", "invite expire", "many invit", "invites left", "invites are left",
      "who are the managers", "who are the admins", "who is a manager", "our admins", "our managers", "inactive staff", "locked out", "new employee", "new staff member", "left the company",
    ],
    ja: [
      "スタッフ一覧", "スタッフの一覧", "従業員一覧", "従業員の一覧", "マネージャー一覧", "スタッフは何人", "スタッフ何人", "スタッフは何名", "スタッフ何名", "従業員は何人", "正社員は何人", "アルバイトは何人", "招待コード", "招待リンク", "招待は何", "招待はあと",
      "マネージャーは誰", "管理者は誰", "新しいスタッフ", "退職したスタッフ", "最近入った人", "ロックされた人",
    ],
    ko: [
      "직원 목록", "직원 명단", "매니저 명단", "매니저 목록", "직원 몇 명", "직원이 몇 명", "직원은 몇 명", "직원이 총", "직원 수 ", "직원 수는", "직원 수가", "직원 수?", "전체 직원", "직원 전부", "모든 직원", "매니저 몇 명", "어드민 몇 명", "알바 몇 명",
      "초대 코드", "초대코드", "초대 링크", "초대 몇", "초대 언제", "가입 코드", "매니저가 누구", "매니저 누구", "어드민이 누구", "어드민 누구", "관리자가 누구", "관리자 누구",
      "비활성 직원", "비활성 계정", "잠긴 직원", "그만둔 직원", "퇴사한 직원", "퇴사자", "그만둔 사람", "퇴사한 사람", "새로 들어온 직원", "새 직원", "최근에 가입한",
    ],
  },
  keywordsWhenNotSelf: {
    en: ["which team", "when did they join", "joined the company", "joined recently"],
    ja: ["どのチーム", "入社", "所属チーム", "チームに誰", "チームのメンバー"],
    ko: ["어느 팀", "무슨 팀", "입사", "가입일", "팀원", "팀에 누구", "팀에 누가", "팀 몇 명"],
  },
  screens: ["/admin/users", "/mobile/users"],
  softExclude: NOT_PEOPLE,
  summary: "Staff list of this company (tier, team, active or not, join date) and invite codes (how many are usable, uses left, expiry; never the code itself)",
  surfaces: ["admin", "mobile"],
  tools: PEOPLE_TOOLS,
};

export const YURA_STAFF_DOCUMENTS_BUNDLE: YuraBundle = {
  allCapability: ["user.manage", "staff_documents.view", "admin_web.access"],
  anyCapability: ["staff_documents.view"],
  defaultLevel: "read",
  excludeKeywords: { en: [...GUEST.en, "applicant"], ja: [...GUEST.ja, "応募"], ko: [...GUEST.ko, "지원자", "지원 서류"] },
  key: "staff_documents",
  keywords: { en: ["staff document", "staff id", "employee document"], ja: ["未提出のスタッフ"], ko: ["미제출 직원", "미제출한 직원"] },
  keywordsWhenNotSelf: {
    en: ["residence card", "id card", "id document", "submitted their document", "submitted document", "hand in their document", "handed in their document", "documents are waiting", "residence status", "visa"],
    ja: ["在留カード", "在留期限", "在留資格", "ビザ", "マイナンバー", "身分証", "書類"],
    ko: ["서류", "재류카드", "재류 카드", "재류자격", "재류 자격", "비자", "마이넘버", "신분증"],
  },
  // 「내가 볼 직원 서류」 — 본인을 가리키는 말이 있어도 직원 것이다.
  keywordsWhenSelf: { en: [], ja: ["スタッフの書類", "スタッフ書類", "従業員の書類"], ko: ["직원 서류", "직원들 서류"] },
  screens: ["/admin/users/documents", "/mobile/users/documents"],
  softExclude: NOT_STAFF_PAPERS,
  summary: "Staff ID card registration: who has not handed it in, whose is waiting for a check, whose expires soon",
  surfaces: ["admin", "mobile"],
  tools: DOCUMENT_TOOLS,
};

export const YURA_RECRUIT_BUNDLE: YuraBundle = {
  allCapability: ["job_application.read", "admin_web.access"],
  anyCapability: ["job_application.read"],
  defaultLevel: "read",
  excludeKeywords: GUEST,
  featureKey: "recruit",
  key: "recruit",
  keywords: {
    en: ["applicant", "job application", "new application", "recruit", "resumes", "a resume", "job candidate", "interview", "who applied", "people applied"],
    ja: ["応募", "採用", "履歴書", "面接"],
    ko: ["지원자", "지원서", "채용", "이력서", "면접", "구직자", "지원한 사람", "알바 지원"],
  },
  screens: ["/admin/recruit"],
  softExclude: NOT_RECRUIT,
  summary: "Job applications: new applicants, counts per stage, job applied for, date applied, whether a resume is attached",
  surfaces: ["admin"],
  tools: RECRUIT_TOOLS,
};

export const YURA_ANNOUNCEMENT_READS_BUNDLE: YuraBundle = {
  allCapability: ["admin_web.access"],
  anyCapability: ["announcement.manage", "announcement.create"],
  defaultLevel: "read",
  excludeKeywords: { en: [...GUEST.en, "message", "repl", "review"], ja: [...GUEST.ja, "メッセージ", "返信", "レビュー", "口コミ"], ko: [...GUEST.ko, "메시지", "답장", "리뷰", "후기"] },
  key: "announcement_reads",
  keywords: {
    en: ["who read", "who has read", "hasn't read", "has not read", "haven't read", "who still needs to read", "people read the", "everyone read", "everybody read", "read status", "read count"],
    ja: ["読んでいない人", "読んでない人", "読んだ人", "誰が読ん", "何人が読ん", "未読の人", "未読のスタッフ", "既読状況", "見ていない人", "見てない人", "誰が見て"],
    ko: ["안 본 사람", "안 본 직원", "읽은 사람", "읽은 직원", "누가 읽", "누가 안 읽", "명이 읽", "명 읽", "다 읽었", "읽음 현황", "누가 안 봤", "공지 확인 안"],
  },
  // 「나 공지 읽었어?」 는 내 소식 묶음의 일이다.
  keywordsWhenNotSelf: {
    en: ["read the announcement", "read the notice", "see the announcement", "seen the announcement"],
    ja: ["お知らせを読んだ?", "お知らせ読んだ", "お知らせを読みました", "お知らせの既読", "お知らせを見た"],
    ko: ["공지 읽었", "공지 봤", "공지 확인했", "공지 몇 명", "공지 읽음"],
  },
  softExclude: NOT_ANNOUNCEMENT,
  summary: "Who has read a company announcement and who has not (for people who manage announcements)",
  surfaces: ["admin"],
  tools: READS_TOOLS,
};
