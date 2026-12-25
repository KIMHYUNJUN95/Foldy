/**
 * 유라 관리자 사람 · 초대 코드 · 직원 서류 · 채용 · 공지 읽음 읽기(Y5-7b) — 문서 51c 「Y5-7b 에서 정한 세부」.
 *
 * 1. **읽기만 한다.** 사진 · 이력서의 서명 주소를 만드는 본체(`loadMemberPanel` · `getJobApplication`)는 부르지 않는다.
 * 2. **자료를 읽기 전에 권한을 DB 에서 다시 본다** — 화면과 같은 판정. 본체에는 DB 에서 확인한 키만 든 세션을 넘긴다.
 * 3. **값 · 순서 · 수는 화면 본체의 것.** 본체는 읽기 실패를 빈 목록 · 0 · 빈 이름으로 삼킨다 — 같은 조건의 확인 읽기로 드러내 던진다.
 * 4. **바깥 글**: 지원자가 쓴 글은 손님 글 규칙으로(주소 · 여권 · 재류카드 번호까지), 직원이 쓴 이름 · 제목은 회사의 모든 초대 코드를 지운 뒤 회사 글 규칙으로 가린다.
 * 5. **버리는 것**: 초대 코드 값 · 연락처 · 생년월일 · 국적 · 카드 종류/번호 · 재류 자격 · 이력서 주소 · 지원자의 글 · 메모.
 */
import "server-only";

import { getAnnouncementReadStatusConsole } from "@/app/admin/announcements/actions";
import { hasAdminWebAccess, type Capability } from "@/config/capabilities";
import { matchVisible, squash } from "@/lib/ai-yura/tools/people-admin-match";
import { canSeeConsoleAnnouncement, getAdminAnnouncements } from "@/lib/admin-announcements";
import { countsTowardRead } from "@/lib/announcement-display";
import { loadAnnouncementAudienceMembers } from "@/lib/announcement-audience-server";
import { announcementAudience, announcementTargetFromRow, isAnnouncementTarget } from "@/lib/announcement-target";
import { announcementTargetLabelCopy } from "@/lib/announcements";
import { asOrgTier, memberCapabilities } from "@/lib/capabilities-server";
import { tryReadOrganizationFeatures } from "@/lib/features";
import { effectiveInviteTier, listInvitesForActor } from "@/lib/invite-codes-server";
import { inviteDaysLeft, issuerCanStillIssue, splitInvitesByState } from "@/lib/invite-list";
import { APPLICATION_LIST_LIMIT, countApplicationsByStatus, listApplicationFacets, listJobApplications, listJobApplicationsByIds, type ApplicationFilter, type ApplicationListRow } from "@/lib/recruit/applications";
import type { AppSession } from "@/lib/session";
import { daysUntil, type IdDocumentKind, type IdDocumentStatus } from "@/lib/staff-documents/fields";
import { rosterBucket, sortRoster } from "@/lib/staff-documents/roster";
import { loadStaffDocumentRoster } from "@/lib/staff-documents/roster-server";
import { SUPABASE_PAGE_SIZE } from "@/lib/supabase/read-all-pages";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { resolveTeamName } from "@/lib/team-name";
import { tokyoDateOf, tokyoToday } from "@/lib/tokyo-date";
import { actorCanManageUsersInOrg } from "@/lib/user-management-access";
import { loadUserDirectory } from "@/lib/user-management-data";
import { actorRankInOrg } from "@/lib/user-management-gate";
import { cleanLabel, cutText } from "../tools/outside-text";
import type { YuraPeopleAdminLoaders } from "../tools/people-admin-types";
import { screenLocalTime } from "./screen-time";
import { HIDDEN_LABEL, hostOnlyUrls, maskShort } from "./text-mask";

const LABEL_MAX = 80;
const TITLE_MAX = 200;
const ID_CHUNK = 200;
const NO_PERMISSION = { error: "no_permission", ok: false } as const;
const NOT_FOUND = { error: "not_found", ok: false } as const;

const failed = (what: string) => new Error(`yura_people_admin_${what}_failed`);
/** 본체가 실패를 삼켰다(확인 읽기에는 있는데 본체 결과에는 없다). */
const swallowed = (what: string) => new Error(`yura_people_admin_${what}_swallowed`);
type Read = { data: unknown; error: unknown };
function rowsOf<T>(result: Read, what: string): T[] {
  if (result.error) throw failed(what);
  return (result.data ?? []) as T[];
}
function counted(result: { count: number | null; error: unknown }, what: string): number {
  if (result.error || typeof result.count !== "number") throw failed(what);
  return result.count;
}
/** 한 번에 읽는 줄 수를 넘어 덜 왔으면 true, 그냥 덜 왔으면 던진다(본체가 실패를 삼켰다). `probe` 는 확인 읽기 한 장에 온 줄 수. */
function shortRead(total: number, probe: number, got: number, what: string): boolean {
  if (got >= total) return false;
  if (got < probe) throw swallowed(what);
  return true;
}
/** 끝까지 읽는다 — 한 번에 오는 줄 수가 얼마든 전체 수(count)만큼. 덜 오면 던진다. 부르는 쪽이 `id` 로 정렬한다. */
export async function everyRow<T>(page: (from: number, to: number) => PromiseLike<Read & { count: number | null }>, what: string): Promise<T[]> {
  const out: T[] = [];
  for (;;) {
    const result = await page(out.length, out.length + SUPABASE_PAGE_SIZE - 1);
    const rows = rowsOf<T>(result, what);
    out.push(...rows);
    if (out.length >= counted(result, what)) return out;
    if (rows.length === 0) throw swallowed(what);
  }
}
const chunks = <T,>(list: readonly T[]): T[][] => Array.from({ length: Math.ceil(list.length / ID_CHUNK) }, (_, i) => list.slice(i * ID_CHUNK, (i + 1) * ID_CHUNK));

/** 본체가 이름을 비운 사람들 — 정말 이름이 없는지 본다. id 는 모두 이 회사 줄에서 온 것이다. */
export async function assertNameless(userIds: readonly string[]): Promise<void> {
  for (const ids of chunks([...new Set(userIds)])) {
    const rows = rowsOf<{ name: string | null }>(await getSupabaseServiceClient().from("profiles").select("id, name").in("id", ids), "names");
    if (rows.some((row) => row.name?.trim())) throw swallowed("names");
  }
}
/** 이 사람들 중 활성 운영자 — 화면은 「개발자」 로 그린다. */
async function operatorsOf(userIds: readonly string[]): Promise<Set<string>> {
  const out = new Set<string>();
  for (const ids of chunks([...new Set(userIds)])) {
    for (const row of rowsOf<{ user_id: string }>(await getSupabaseServiceClient().from("platform_admins").select("user_id").in("user_id", ids).eq("is_active", true), "operators")) out.add(row.user_id);
  }
  return out;
}

/** 자동으로 만든 코드(`invite-code-gen.ts` — 앞자리 6자 이하 + 헷갈리는 글자를 뺀 6자)의 뒤 토막. */
const AUTO_CODE = /^[A-Z0-9]{1,6}-([A-HJKMNP-Z2-9]{6})$/;
/** 기호를 뗀 글자가 이보다 적은 코드(「A----B」)는 적힌 그대로일 때만 가린다 — 흔한 두세 글자를 지우지 않게. */
const CODE_LETTERS_MIN = 6;
const plainLetters = (text: string) => text.normalize("NFKC").toUpperCase().replace(/[^\p{L}\p{N}]/gu, "");
const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
type CodeRule = { letters: string; pattern: RegExp; size: number };
/** 띄어쓰기 · 기호 · 대소문자가 달라도 맞는 꼴. */
const spread = (letters: string) => [...letters].map(literal).join("[^\\p{L}\\p{N}]*");
/** 다른 영문 · 숫자 낱말의 일부가 아닐 때만(「TOKYOA」 가 「Tokyo Apartment」 를 지우지 않게). 한글 · 가나 · 한자 옆은 경계다(「코드K7M2QP입니다」). */
const alone = (pattern: string) => `(?<![A-Za-z0-9])${pattern}(?![A-Za-z0-9])`;
/** 코드 전체를 찾는 꼴. */
function wholeCode(code: string, letters: string): RegExp {
  // 짧은 코드는 적힌 그대로만 — 기호로 시작하거나 끝나면 그쪽은 경계를 보지 않는다.
  if (letters.length < CODE_LETTERS_MIN) return new RegExp(`${/^[A-Z0-9]/i.test(code) ? "(?<![A-Za-z0-9])" : ""}${literal(code)}${/[A-Z0-9]$/i.test(code) ? "(?![A-Za-z0-9])" : ""}`, "gi");
  // 숫자뿐인 코드(「202612」)가 날짜(「2026-12-25」)의 앞부분을 지우지 않게 — 나눠 적힌 것은 앞뒤로 숫자가 이어지지 않을 때만.
  if (/^\d+$/.test(letters)) return new RegExp(`${alone(letters)}|(?<!\\d[-/.])${alone(spread(letters))}(?![-/.]\\d)`, "g");
  return new RegExp(alone(spread(letters)), "giu");
}

/**
 * 이 회사의 **모든** 초대 코드를 글에서 지우는 함수 — 묻는 사람에게 안 보이는 단계의 코드도 든다(값은 여기서만 쓰고 밖으로 나가지 않는다).
 * 긴 코드부터. 자동 코드는 뒤 토막만 적은 것도 지운다: 숫자가 섞였으면 대소문자를 가리지 않고, 글자뿐이면(낱말일 수 있다 — 「SUMMER」) 대문자 그대로일 때만.
 */
async function codeHider(organizationId: string): Promise<(text: string) => string> {
  const rows = await everyRow<{ code: string }>(
    (from, to) => getSupabaseServiceClient().from("invite_codes").select("id, code", { count: "exact" }).eq("organization_id", organizationId).order("id", { ascending: true }).range(from, to),
    "invite_code_list",
  );
  const rules = rows.flatMap((row): CodeRule[] => {
    const code = row.code.normalize("NFKC").trim();
    const letters = plainLetters(code);
    if (!letters) return [];
    const whole: CodeRule = { letters, pattern: wholeCode(code, letters), size: code.length };
    const tail = AUTO_CODE.exec(code.toUpperCase())?.[1];
    if (!tail) return [whole];
    const pattern = /\d/.test(tail) ? new RegExp(alone(spread(tail)), "giu") : new RegExp(alone(tail), "g");
    return [whole, { letters: tail, pattern, size: tail.length }];
  });
  rules.sort((a, b) => b.size - a.size);
  return (text) => {
    const letters = plainLetters(text);
    const hits = rules.filter((rule) => letters.includes(rule.letters));
    if (hits.length === 0) return text;
    const plain = text.normalize("NFKC");
    const out = hits.reduce((left, rule) => left.replace(rule.pattern, HIDDEN_LABEL), plain);
    return out === plain ? text : out;
  };
}

type Texts = readonly (string | null | undefined)[];
type Masked = { masked: string; shown: string };
/** 가린 글과, 그것을 한 줄로 정리해 자른 글(답에 보이는 것). */
async function maskedTexts(session: AppSession, texts: Texts, max: number, source: "guest" | "org"): Promise<Masked[]> {
  const masked = await maskShort(session, texts.map((text) => (text ? hostOnlyUrls(text) : "")), { source });
  return masked.map((item) => ({ masked: item.text, shown: cutText(cleanLabel(item.text), max).text }));
}
const orgTexts = (session: AppSession, texts: Texts, hide: (text: string) => string, max: number) => maskedTexts(session, texts.map((text) => (text ? hide(text) : "")), max, "org");
/** 회사 사람이 쓴 짧은 글 — 초대 코드를 지우고 가린 뒤 한 줄로 정리해 자른다. 받은 순서 그대로. */
export async function labels(session: AppSession, texts: Texts, max = LABEL_MAX): Promise<string[]> {
  if (!texts.some(Boolean)) return texts.map(() => "");
  return (await orgTexts(session, texts, await codeHider(session.organization.id), max)).map((item) => item.shown);
}
/** `labels` + 찾는 말에 맞은 줄. 원래 글로 찾되 가린 값은 맞혀 볼 수 없다(`matchVisible`). 원래 글은 밖으로 나가지 않는다. */
async function searchLabels(session: AppSession, rows: readonly { id: string; text: string }[], search: string | undefined, max = LABEL_MAX): Promise<{ matchedIds: string[]; shown: string[] }> {
  const texts = rows.map((row) => row.text);
  if (search === undefined) return { matchedIds: [], shown: await labels(session, texts, max) };
  const hide = await codeHider(session.organization.id);
  const out = await orgTexts(session, texts, hide, max);
  return { matchedIds: matchVisible(out.map((item, index) => ({ ...item, raw: texts[index]! })), search, hide(search)).map((index) => rows[index]!.id), shown: out.map((item) => item.shown) };
}
/** 지원자가 쓴 짧은 글 — 바깥에서 온 글이라 손님 글 규칙(주소 · 여권 · 재류카드 번호까지)으로 가린다. */
const applicantTexts = (session: AppSession, texts: Texts) => maskedTexts(session, texts, LABEL_MAX, "guest");

/** 이 사람이 지금 이 회사에서 가진 권한만 남긴 세션 — 세션이 만들어진 뒤 단계가 내려갔어도 본체가 옛 권한으로 읽지 않게. */
async function freshSession(session: AppSession, needed: readonly Capability[]): Promise<AppSession | null> {
  if (session.supportMode || !hasAdminWebAccess(session)) return null;
  const live = await memberCapabilities(session.organization.id, session.user.id);
  const capabilities = session.capabilities.filter((key) => live.includes(key));
  const fresh = { ...session, capabilities };
  return hasAdminWebAccess(fresh) && needed.every((key) => capabilities.includes(key)) ? fresh : null;
}
/** 사용자 관리 화면의 문 — 화면이 부르는 판정까지 같이 지난다. */
async function peopleSession(session: AppSession, needed: readonly Capability[] = []): Promise<AppSession | null> {
  const fresh = await freshSession(session, ["user.manage", ...needed]);
  return fresh && (await actorCanManageUsersInOrg(session.user.id, session.organization.id)) ? fresh : null;
}
async function announcementSession(session: AppSession): Promise<AppSession | null> {
  const fresh = await freshSession(session, []);
  return fresh && (fresh.capabilities.includes("announcement.manage") || fresh.capabilities.includes("announcement.create")) ? fresh : null;
}

async function applicationsOut(session: AppSession, rows: readonly ApplicationListRow[]) {
  const safe = await applicantTexts(session, rows.flatMap((row) => [row.name, row.jobTitle, row.employmentType]));
  return rows.map((row, index) => ({
    applicationId: row.id,
    appliedAt: row.appliedAt ? screenLocalTime(row.appliedAt) : null,
    employmentType: safe[index * 3 + 2]!.shown,
    hasResume: row.hasResume,
    jobTitle: safe[index * 3 + 1]!.shown,
    name: safe[index * 3]!.shown,
    status: row.status,
  }));
}

/**
 * 직무 이름 후보 — 가린 뒤 같아 보이는 것에는 「 (2)」 를 붙여, 어느 후보를 그대로 다시 넣어도 하나로 풀리게 한다.
 * 다른 직무의 원래 이름과 같아지는 것도 피한다.
 */
async function jobTitleTexts(session: AppSession, titles: readonly string[]): Promise<Masked[]> {
  const base = await applicantTexts(session, titles);
  const used = new Set<string>();
  return base.map((item, index) => {
    const name = item.shown || HIDDEN_LABEL;
    let shown = name;
    for (let n = 2; used.has(shown) || (shown !== titles[index] && titles.includes(shown)); n += 1) shown = `${name} (${n})`;
    used.add(shown);
    return { masked: item.masked, shown };
  });
}
/**
 * 원래 글자 그대로 → 보여 준 후보 그대로 → 띄어쓰기 · 대소문자만 다른 것 → 포함. 먼저 걸린 단계의 것만(자리 번호).
 * 원래 글자로 맞은 것은 가린 글에도 찾는 말이 남아 있어야 한다 — 가린 값을 맞혀 볼 수 없게.
 */
function matchTitles(titles: readonly string[], safe: readonly Masked[], wanted: string): number[] {
  const key = squash(wanted);
  const visible = (index: number) => squash(safe[index]!.masked).includes(key);
  const steps: ((index: number) => boolean)[] = [
    (index) => titles[index] === wanted && visible(index),
    (index) => safe[index]!.shown === wanted,
    (index) => squash(titles[index]!) === key && visible(index),
    (index) => squash(titles[index]!).includes(key) && visible(index),
  ];
  for (const step of steps) {
    const hits = titles.map((_, index) => index).filter(step);
    if (hits.length > 0) return hits;
  }
  return [];
}

export const peopleAdminLoaders: YuraPeopleAdminLoaders = {
  async staffDirectory(session, search) {
    const allowed = await peopleSession(session);
    if (!allowed) return NO_PERMISSION;
    const db = getSupabaseServiceClient();
    const organizationId = session.organization.id;
    const probe = await db.from("memberships").select("user_id", { count: "exact" }).eq("organization_id", organizationId);
    const [total, probed] = [counted(probe, "members"), rowsOf(probe, "members").length];
    // 서류 상태는 서류 묶음의 일이라 여기서는 읽지 않게 그 키를 뺀다.
    const directory = await loadUserDirectory({ ...allowed, capabilities: allowed.capabilities.filter((key) => key !== "staff_documents.view") });
    const { canViewEmployment, members } = directory;
    const readCapped = shortRead(total, probed, members.length, "members");
    await assertNameless(members.filter((item) => !item.name.trim()).map((item) => item.userId));
    if (canViewEmployment && members.some((item) => !item.employment)) throw swallowed("employment");
    const operators = await operatorsOf(members.map((item) => item.userId));
    if (members.some((item) => item.isDeveloper !== operators.has(item.userId))) throw swallowed("operators");
    const teams = new Map(directory.teams.map((team) => [team.id, resolveTeamName(team, announcementTargetLabelCopy(session.user.preferredLanguage))]));
    const lostTeams = [...new Set(members.flatMap((item) => (item.teamId && !teams.has(item.teamId) ? [item.teamId] : [])))];
    for (const ids of chunks(lostTeams)) {
      if (rowsOf(await db.from("teams").select("id").eq("organization_id", organizationId).in("id", ids), "teams").length > 0) throw swallowed("teams");
    }

    const { matchedIds, shown } = await searchLabels(session, members.map((item) => ({ id: item.membershipId, text: item.name })), search);
    const teamNames = await labels(session, members.map((item) => (item.teamId ? teams.get(item.teamId) : "")));
    return {
      canViewEmployment,
      matchedIds,
      ok: true,
      readCapped,
      staff: members.map((item, index) => ({
        active: item.status === "active",
        employment: item.employment,
        isDeveloper: item.isDeveloper,
        joinedOn: tokyoDateOf(item.joinedAt),
        loginLocked: item.loginLocked,
        membershipId: item.membershipId,
        name: shown[index]!,
        team: teamNames[index] || null,
        tier: item.tier,
      })),
    };
  },

  async inviteCodes(session) {
    if (!(await peopleSession(session))) return NO_PERMISSION;
    const db = getSupabaseServiceClient();
    const organizationId = session.organization.id;
    const rank = async () => {
      const { data, error } = await db.from("memberships").select("tier").eq("organization_id", organizationId).eq("user_id", session.user.id).eq("status", "active").maybeSingle();
      if (error) throw failed("invite_rank");
      return actorRankInOrg({ orgTier: asOrgTier((data as { tier: string | null } | null)?.tier), platformOperator: (await operatorsOf([session.user.id])).size > 0 });
    };
    const seesAll = (await rank()) === "admin";
    // 어드민은 이 회사의 모든 코드(단계 없는 옛 코드도), 매니저는 스태프 단계 코드만 본다. 본체는 단계를 읽은 뒤에 거른다.
    const probe = await db.from("invite_codes").select("id, tier", { count: "exact" }).eq("organization_id", organizationId).order("created_at", { ascending: false });
    const probed = rowsOf<{ tier: string | null }>(probe, "invites");
    const rows = await listInvitesForActor(session.user.id, organizationId, Date.now());
    if (rows.length < (seesAll ? probed : probed.filter((row) => row.tier === "staff")).length) throw swallowed("invites");
    const readCapped = counted(probe, "invites") > probed.length;

    // 책임자를 못 읽으면 본체는 모든 코드를 「멈춤」 으로 보인다.
    const stopped = rows.filter((row) => row.state === "stopped" && row.tier !== null && row.invite.issued_by_user_id);
    const issuers = [...new Set(stopped.map((row) => row.invite.issued_by_user_id!))];
    const issuerOperators = await operatorsOf(issuers);
    const issuerTiers = new Map<string, string | null>();
    for (const ids of chunks(issuers)) {
      for (const row of rowsOf<{ user_id: string; tier: string | null }>(await db.from("memberships").select("user_id, tier").eq("organization_id", organizationId).eq("status", "active").in("user_id", ids), "issuers")) issuerTiers.set(row.user_id, row.tier);
    }
    for (const row of stopped) {
      const issuer = row.invite.issued_by_user_id!;
      if (!issuerTiers.has(issuer)) continue;
      const issuerRank = actorRankInOrg({ orgTier: asOrgTier(issuerTiers.get(issuer)), platformOperator: issuerOperators.has(issuer) });
      if (issuerCanStillIssue(issuerRank, effectiveInviteTier(row.invite)!, row.invite.employment_type)) throw swallowed("issuers");
    }
    await assertNameless(rows.flatMap((row) => (row.invite.issued_by_user_id && !row.issuerName ? [row.invite.issued_by_user_id] : [])));

    const { ended, live } = splitInvitesByState(rows);
    const ordered = [...live, ...ended];
    const safe = await labels(session, ordered.flatMap((row) => [row.invite.name, row.issuerName]));
    const today = tokyoToday();
    return {
      invites: ordered.map((row, index) => ({
        daysLeft: row.state === "live" ? inviteDaysLeft(row.invite.expires_at, today) : null,
        expiresOn: tokyoDateOf(row.invite.expires_at),
        issuer: safe[index * 2 + 1]!,
        maxUses: row.invite.max_uses,
        name: safe[index * 2]!,
        remainingUses: Math.max(0, row.invite.max_uses - row.invite.used_count),
        state: row.state,
        tier: row.tier,
      })),
      ok: true,
      readCapped,
    };
  },

  async staffDocuments(session, search) {
    const allowed = await peopleSession(session, ["staff_documents.view"]);
    if (!allowed) return NO_PERMISSION;
    const db = getSupabaseServiceClient();
    const organizationId = session.organization.id;
    const memberProbe = await db.from("memberships").select("user_id", { count: "exact" }).eq("organization_id", organizationId).eq("status", "active");
    const rows = await loadStaffDocumentRoster(allowed);
    const readCapped = shortRead(counted(memberProbe, "document_members"), rowsOf(memberProbe, "document_members").length, rows.length, "document_members");
    // 본체는 서류를 한 번에 읽어, 큰 회사(또는 읽기 실패)에서는 낸 사람이 「미등록」 으로 온다 — 끝까지 읽은 줄로 채우고 같은 함수로 상태 · 순서를 정한다.
    type Doc = { user_id: string; kind: string; status: string; expires_on: string | null };
    const documents = await everyRow<Doc>(
      (from, to) => db.from("staff_id_documents").select("id, user_id, kind, status, expires_on", { count: "exact" }).eq("organization_id", organizationId).eq("is_current", true).order("id", { ascending: true }).range(from, to),
      "documents",
    );
    const byUser = new Map(documents.map((item) => [item.user_id, item]));
    const today = tokyoToday();
    const full = sortRoster(
      rows.map((row) => {
        const found = row.doc ? undefined : byUser.get(row.userId);
        if (!found) return row;
        const doc = { cardNumber: "", days: found.expires_on ? daysUntil(found.expires_on, today) : null, expiresOn: found.expires_on ?? "", kind: found.kind as IdDocumentKind, residenceStatus: "", status: found.status as IdDocumentStatus, uploadedByAdmin: false };
        return { ...row, bucket: rosterBucket(doc), doc };
      }),
    );
    // 이름과 국적은 같은 줄에서 온다 — 이름이 있으면 그 줄은 읽힌 것이다.
    await assertNameless(full.filter((row) => !row.name.trim()).map((row) => row.userId));

    const { matchedIds, shown } = await searchLabels(session, full.map((row) => ({ id: row.userId, text: row.name })), search);
    return {
      matchedIds,
      ok: true,
      readCapped,
      rows: full.map((row, index) => {
        // 날짜는 곧 만료 · 만료인 줄에만 — 「확인함」 줄의 날짜 유무로 만료를 세지 않는 카드(종류)가 드러난다.
        const dated = row.bucket === "expired" || row.bucket === "within30" || row.bucket === "within90";
        return {
          daysLeft: dated ? row.doc!.days : null,
          expiresOn: dated ? row.doc!.expiresOn : null,
          name: shown[index]!,
          needsProfileInfo: row.bucket === "missing" && row.kind === null,
          staffId: row.userId,
          status: row.bucket,
        };
      }),
    };
  },

  async jobApplications(session, query) {
    const allowed = await freshSession(session, ["job_application.read"]);
    if (!allowed) return NO_PERMISSION;
    const db = getSupabaseServiceClient();
    const organizationId = session.organization.id;
    const features = await tryReadOrganizationFeatures(db, organizationId);
    if (!features.ok) throw failed("features");
    if (!features.features.includes("recruit")) return NO_PERMISSION;

    if (query.applicationId) {
      // 한 건 화면의 본체는 연락처 · 글 · 메모까지 모두 읽는다 — 목록 칸만 읽는 본체를 쓴다.
      const exists = counted(await db.from("job_applications").select("id", { count: "exact", head: true }).eq("organization_id", organizationId).eq("id", query.applicationId), "application");
      if (exists === 0) return NOT_FOUND;
      const rows = await listJobApplicationsByIds({ ids: [query.applicationId], session: allowed });
      if (rows.length === 0) throw swallowed("application");
      return { byStatus: null, ok: true, readCapped: false, rows: await applicationsOut(session, rows), total: rows.length };
    }

    let jobTitle: string | null = null;
    if (query.jobTitle) {
      const { jobTitles } = await listApplicationFacets(allowed);
      if (jobTitles.length === 0) {
        const titled = counted(await db.from("job_applications").select("id", { count: "exact", head: true }).eq("organization_id", organizationId).not("job_title", "is", null).neq("job_title", ""), "job_titles");
        if (titled > 0) throw swallowed("job_titles");
      }
      const safe = await jobTitleTexts(session, jobTitles);
      const hits = matchTitles(jobTitles, safe, query.jobTitle);
      if (hits.length !== 1) return { jobTitles: (hits.length > 1 ? hits.map((index) => safe[index]!) : safe).map((item) => item.shown), ok: true, reason: hits.length > 1 ? "ambiguous" : "not_found" };
      jobTitle = jobTitles[hits[0]!]!;
    }
    const filter: ApplicationFilter = { employmentType: null, from: query.from ?? null, jobTitle, query: null, status: query.status, to: query.to ?? null, withResumeOnly: false };
    const [rows, counts] = await Promise.all([listJobApplications({ filter, session: allowed }), countApplicationsByStatus({ filter, session: allowed })]);
    if (!rows || !counts) throw failed("applications");
    const total = query.status === "all" ? counts.total : counts.byStatus[query.status];
    if (query.name === undefined) return { byStatus: counts.byStatus, ok: true, readCapped: false, rows: await applicationsOut(session, rows.slice(0, query.limit)), total };
    // 화면의 검색은 전화 뒷자리로도 찾는다 — 유라는 이름만 본다.
    const name = squash(query.name);
    const found = rows.filter((row) => squash(row.name).includes(name));
    // 가린 뒤에도 찾는 말이 남은 줄만 — 가린 번호 · 주소를 검색으로 맞혀 볼 수 없게(손님 메시지 검색과 같은 방식).
    const safe = await applicantTexts(session, found.map((row) => row.name));
    const hits = found.filter((_, index) => squash(safe[index]!.masked).includes(name));
    return { byStatus: null, ok: true, readCapped: rows.length >= APPLICATION_LIST_LIMIT && total > rows.length, rows: await applicationsOut(session, hits.slice(0, query.limit)), total: hits.length };
  },

  async announcementReadList(session, search) {
    const allowed = await announcementSession(session);
    if (!allowed) return NO_PERMISSION;
    const db = getSupabaseServiceClient();
    const organizationId = session.organization.id;
    const viewer = { caps: allowed.capabilities, userId: session.user.id };
    const probe = await db.from("announcements").select("id, status, created_by_user_id", { count: "exact" }).eq("organization_id", organizationId);
    const visible = rowsOf<{ id: string; status: "draft" | "published" | "archived"; created_by_user_id: string }>(probe, "announcements").filter((row) => canSeeConsoleAnnouncement(row, viewer));
    const reads = await everyRow<{ announcement_id: string; user_id: string }>(
      (from, to) => db.from("announcement_reads").select("id, announcement_id, user_id", { count: "exact" }).eq("organization_id", organizationId).order("id", { ascending: true }).range(from, to),
      "reads",
    );
    const screen = await getAdminAnnouncements(allowed);
    if (screen.loadError) throw failed("announcements");
    if (screen.announcements.length < visible.length) throw swallowed("announcements");

    // 화면은 회사의 읽음 기록을 한 번에 읽어, 한 장을 넘으면 수가 적게 나온다. 끝까지 읽어 같은 규칙으로 센 수가 더 크면 그 수를 준다.
    const members = new Map((await loadAnnouncementAudienceMembers(db, organizationId)).map((item) => [item.userId, item]));
    const byId = new Map(screen.announcements.map((item) => [item.id, item]));
    const known = new Map<string, number>();
    for (const row of reads) {
      const item = byId.get(row.announcement_id);
      if (!item || !countsTowardRead(row.user_id, item.authorId)) continue;
      const target = announcementTargetFromRow({ target_employment_types: item.targetEmploymentTypes, target_scope: item.targetScope, target_team_ids: item.targetTeamIds, target_tiers: item.targetTiers });
      if (isAnnouncementTarget(target, members.get(row.user_id) ?? null)) known.set(item.id, (known.get(item.id) ?? 0) + 1);
    }
    // 한 장을 넘지 않는데 적으면 화면의 상한 때문이 아니라 이번 읽기가 실패한 것이다 — 수는 맞으니 표시만 하지 않는다.
    const overPage = reads.filter((row) => byId.has(row.announcement_id)).length > SUPABASE_PAGE_SIZE;
    const mine = screen.announcements.filter((item) => item.canOperate && (allowed.capabilities.includes("announcement.manage") || item.authorId === session.user.id));
    const { matchedIds, shown } = await searchLabels(session, mine.map((item) => ({ id: item.id, text: item.title })), search, TITLE_MAX);
    return {
      announcements: mine.map((item, index) => {
        const readCount = Math.min(Math.max(item.readCount, known.get(item.id) ?? 0), item.targetTotal);
        return {
          announcementId: item.id,
          publishedAt: item.publishedAt ? screenLocalTime(item.publishedAt) : null,
          readCount,
          recipients: item.targetTotal,
          screenCountLower: overPage && readCount > item.readCount,
          status: item.status,
          title: shown[index]!,
          unreadCount: item.targetTotal - readCount,
        };
      }),
      matchedIds,
      ok: true,
      readCapped: counted(probe, "announcements") > rowsOf(probe, "announcements").length,
    };
  },

  async announcementReaders(session, announcementId) {
    const allowed = await announcementSession(session);
    if (!allowed) return NO_PERMISSION;
    const db = getSupabaseServiceClient();
    const organizationId = session.organization.id;
    const { data, error } = await db.from("announcements").select("id, title, published_at, status, created_by_user_id, target_scope, target_tiers, target_employment_types, target_team_ids").eq("organization_id", organizationId).eq("id", announcementId).maybeSingle();
    if (error) throw failed("announcement");
    // 남이 쓴 공지는 작성 권한만으로는 다루지 못한다 — 있다는 것도 말하지 않는다.
    if (!data || (!allowed.capabilities.includes("announcement.manage") && data.created_by_user_id !== session.user.id)) return NOT_FOUND;
    const [title] = await labels(session, [data.title], TITLE_MAX);
    const head = { publishedAt: data.published_at ? screenLocalTime(data.published_at) : null, status: data.status, title: title! };
    if (data.status === "draft") return { ...head, ok: true, readers: [], recipients: 0, unnamedRead: 0, unnamedUnread: 0, unread: [] };

    // 확인 읽기를 먼저 — 그 사이에 읽은 사람은 괜찮고, 이미 읽은 사람이 「안 읽음」 으로 오면 본체가 실패를 삼킨 것이다.
    const reads = await everyRow<{ user_id: string }>(
      (from, to) => db.from("announcement_reads").select("id, user_id", { count: "exact" }).eq("organization_id", organizationId).eq("announcement_id", announcementId).order("id", { ascending: true }).range(from, to),
      "reads",
    );
    const alreadyRead = new Set(reads.map((row) => row.user_id));
    const audience = new Set(announcementAudience(announcementTargetFromRow(data), await loadAnnouncementAudienceMembers(db, organizationId), data.created_by_user_id).map((item) => item.userId));

    // 액션은 세션을 스스로 다시 읽는다 — 이 회사에 있는 공지를 「없음」 이라고 하면 다른 회사로 바뀐 것이다.
    const status = await getAnnouncementReadStatusConsole(announcementId);
    if (!status.ok) {
      if (status.error === "forbidden") return NO_PERMISSION;
      throw failed("read_status");
    }
    const listed = new Set([...status.readers, ...status.unreadUsers].map((item) => item.id));
    if ([...listed].some((id) => !audience.has(id))) throw failed("read_company");
    if (status.unreadUsers.some((item) => alreadyRead.has(item.id))) throw swallowed("reads");
    // 액션은 이름 없는 사람을 빼고 준다 — 목록의 수와 맞게 따로 센다.
    const missing = [...audience].filter((id) => !listed.has(id));
    await assertNameless(missing);
    const missingRead = missing.filter((id) => alreadyRead.has(id)).length;

    const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
    const [readers, unread] = [[...status.readers].sort(byName), [...status.unreadUsers].sort(byName)];
    const safe = await labels(session, [...readers, ...unread].map((item) => item.name));
    // 이름이 공백뿐인 사람은 액션이 빼지 않는다 — 빈 이름으로 싣지 않고 이름 없는 사람으로 센다.
    const named = readers.map((item, index) => ({ name: safe[index]!, readAt: item.readAt ? screenLocalTime(item.readAt) : null })).filter((item) => item.name);
    const unreadNames = safe.slice(readers.length).filter(Boolean);
    return {
      ...head,
      ok: true,
      readers: named,
      recipients: audience.size,
      unnamedRead: missingRead + readers.length - named.length,
      unnamedUnread: missing.length - missingRead + unread.length - unreadNames.length,
      unread: unreadNames,
    };
  },
};
