/**
 * 활동 로그 읽기(Y5-9b) — 문서 51c 「Y5-9b 에서 정한 세부」.
 *
 * 1. 문은 화면과 같다: `activity_log.view`(대시보드는 관리자 웹 접근도). DB 에서 확인한 권한만 든 세션을 본체에 넘긴다 — 민감 줄 거르기가 그 권한으로 된다.
 * 2. 줄 · 거르기 · 묶기 · 이름은 화면 본체의 것(`listActivityLogs` · `groupActivityRows` · `activity-log-format.ts`).
 * 3. 바뀐 값은 허용 목록만(`activity-log-values.ts`), 글은 가린 뒤 자른다. 보낸 답장 원문 · `metadata` · 오류 코드 · IP 는 읽어도 넘기지 않는다.
 * 4. 찾는 말은 가린 뒤에도 남은 줄만 맞은 것으로 친다 — 가린 값을 맞혀 볼 수 없게.
 */
import "server-only";

import { actionText, textContext, type ActivityView } from "@/components/activity-log/activity-log-format";
import { isActivityFeature, type ActivityFeature } from "@/config/activity-log-features";
import { ORG_TIERS } from "@/config/capabilities";
import { canSeeActivityAmount, canSeeActivityGuest } from "@/lib/activity-log-detail";
import { activityActorText, activitySubjectText, activityTargetText, activityValueText, groupActivityRows, isBackfilledActivity, isFoldySupportActor, type ActivityChange } from "@/lib/activity-log-model";
import { activitySearchTerm, listActivityLogs, pickReservationLinkId, planActivityFilters, type ActivityFilters, type ActivityLogRow, type ReservationLinkCandidate } from "@/lib/activity-log-query";
import { toOriginalReservationId } from "@/lib/beds24/reservation-id";
import { buildingNamesFor } from "@/lib/buildings/catalog-model";
import { getDictionary } from "@/lib/i18n";
import { readOrgLocale } from "@/lib/org-locale";
import type { AppSession } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { ymdShift } from "@/lib/tokyo-date";
import { zonedToday } from "@/lib/zoned-date";
import type { Tables } from "@/types/database";
import { ACTIVITY_RANGE_DAYS_MAX, type YuraActivityEntry, type YuraActivityLogLoaders } from "../tools/activity-log-types";
import { activityFieldShown, isPayRow } from "../tools/activity-log-values";
import { squash } from "../tools/people-admin-match";
import { maskConnectionText } from "./connection-names";
import { checkedCatalog, connectionNames, liveSession, NO_PERMISSION, timeIn } from "./connections-shared";
import { everyRow, labels } from "./people-admin-loaders";

const PAGE = 200;
const PAGES_MAX = 5;
const RESERVATION_ROWS_MAX = 200;
const ENTRIES_MAX = 20;
const CHANGES_MAX = 5;
const TARGETS_MAX = 3;
const PEOPLE_MAX = 10;
const SAME_NAME_MAX = 3;
const DEFAULT_DAYS = 7;
const ID_CHUNK = 200;
/** 찾는 말이 남았는지 볼 글 — 긴 제목의 뒤쪽도 본다. */
const SEARCH_TEXT_MAX = 2000;
const LOCALE_TAGS = { en: "en-US", ja: "ja-JP", ko: "ko-KR" } as const;

const RESERVATION_COLUMNS = "id, created_at, actor_kind, actor_user_id, actor_name, system_source, feature, action, target_type, target_id, target_label, changes, result, group_key, required_capability, metadata";
type ReservationLogRow = Pick<Tables<"audit_logs">, "action" | "actor_kind" | "actor_name" | "actor_user_id" | "changes" | "created_at" | "feature" | "group_key" | "id" | "metadata" | "required_capability" | "result" | "system_source" | "target_id" | "target_label" | "target_type">;
type Row = Omit<ActivityLogRow, "error_code" | "expires_at" | "ip" | "retention_class" | "summary" | "user_agent">;
type Rows = { moreExist: boolean; rows: Row[] };

/** 화면 목록을 이어 읽는다. 본체가 실패를 알리면 던진다. */
async function readRows(session: AppSession, filters: ActivityFilters): Promise<Rows> {
  const rows: Row[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < PAGES_MAX; page += 1) {
    const result = await listActivityLogs(session, filters, cursor, PAGE);
    if (!result.ok) throw new Error("yura_activity_log_read_failed");
    rows.push(...result.rows);
    cursor = result.nextCursor;
    if (!cursor) return { moreExist: false, rows };
  }
  return { moreExist: true, rows };
}

type BookingRow = Pick<Tables<"reservations">, "original_reservation_id" | "source_reservation_id"> & Omit<ReservationLinkCandidate, "bookingId"> & { raw_book_id: string | null; raw_id: string | null };
/**
 * 예약 한 건의 기록 — 본체에는 대상으로 거르는 길이 없어 같은 규칙(`planActivityFilters`)으로 읽는다.
 * `target_id` 는 uuid 칸이라 예약 id 만 견준다. 대상 칸이 빈 옛 줄은 `metadata.target_ref` → `booking_id` 의 채널 번호로 찾고,
 * 방이 여럿인 예약에서 어느 방 줄인지는 화면의 판정(`pickReservationLinkId`)을 따른다 — 못 가리면 이 예약 것으로 치지 않는다.
 */
async function readReservationRows(session: AppSession, reservationId: string, filters: ActivityFilters, timeZone: string): Promise<(Rows & { unclear: Row[] }) | null> {
  const db = getSupabaseServiceClient();
  const organizationId = session.organization.id;
  const booking = await db.from("reservations").select("id, original_reservation_id").eq("organization_id", organizationId).eq("id", reservationId).maybeSingle();
  if (booking.error) throw new Error("yura_activity_reservation_read_failed");
  if (!booking.data) return null;
  const { id, original_reservation_id } = booking.data;
  // 같은 채널 번호의 방들.
  const siblings = original_reservation_id
    ? await everyRow<BookingRow>(
        (from, to) =>
          db.from("reservations").select("id, original_reservation_id, source_reservation_id, room_label, property_name, raw_book_id:raw_payload->>bookId, raw_id:raw_payload->>id", { count: "exact" }).eq("organization_id", organizationId).eq("original_reservation_id", original_reservation_id).order("id").range(from, to),
        "activity_reservation_rooms",
      )
    : [];
  const candidates = siblings.map(({ raw_book_id, raw_id, ...rest }): ReservationLinkCandidate => ({ ...rest, bookingId: raw_book_id?.trim() || raw_id?.trim() || null }));
  const refs = [...new Set([original_reservation_id, ...siblings.map((row) => row.source_reservation_id)].filter((ref): ref is string => Boolean(ref) && toOriginalReservationId(ref!).trim() === original_reservation_id))];

  const plan = planActivityFilters(filters, session.capabilities, null, timeZone, getDictionary(session.user.preferredLanguage).activityLog.actions);
  const read = async (match: { target: string } | { key: "booking_id" | "target_ref" }): Promise<Rows> => {
    let query = db.from("audit_logs").select(RESERVATION_COLUMNS, { count: "exact" }).eq("organization_id", organizationId).eq("feature", "reservations");
    if ("target" in match) query = query.eq("target_id", match.target);
    else {
      query = query.is("target_id", null).in(`metadata->>${match.key}`, refs);
      if (match.key === "booking_id") query = query.is("metadata->>target_ref", null);
    }
    for (const [column, value] of plan.eq) if (column !== "feature") query = query.eq(column, value);
    for (const [column, value] of plan.gte) query = query.gte(column, value);
    for (const [column, value] of plan.lt) query = query.lt(column, value);
    const { count, data, error } = await query.or(plan.logic).order("created_at", { ascending: false }).order("id", { ascending: false }).limit(RESERVATION_ROWS_MAX);
    if (error || typeof count !== "number") throw new Error("yura_activity_reservation_rows_failed");
    const rows = (data as unknown as ReservationLogRow[]).map((row): Row => ({
      ...row,
      actor_kind: row.actor_kind === "system" ? "system" : "user",
      changes: Array.isArray(row.changes) ? (row.changes as unknown as ActivityChange[]) : [],
      feature: isActivityFeature(row.feature) ? row.feature : "other",
      metadata: row.metadata && typeof row.metadata === "object" && !Array.isArray(row.metadata) ? row.metadata : {},
      result: row.result === "failed" ? "failed" : "succeeded",
    }));
    return { moreExist: count > rows.length, rows };
  };
  const [own, ...old] = await Promise.all([read({ target: id }), ...(refs.length > 0 ? [read({ key: "target_ref" }), read({ key: "booking_id" })] : [])]);
  const links = old.flatMap((part) => part.rows).map((row) => ({ link: pickReservationLinkId(row, candidates), row }));
  const rows = [...own!.rows, ...links.filter((item) => item.link === id).map((item) => item.row)];
  return { moreExist: [own!, ...old].some((part) => part.moreExist), rows: rows.sort(newestFirst), unclear: links.filter((item) => item.link === null).map((item) => item.row) };
}
const newestFirst = (a: Row, b: Row) => Date.parse(b.created_at) - Date.parse(a.created_at) || (a.id < b.id ? 1 : -1);

/** 이 회사 직원의 이름(기본은 지금 직원만) — 본체(`loadActivityPeople`)는 읽기 실패를 빈 목록으로 삼켜 쓰지 않는다. */
async function staffNames(organizationId: string, everyone = false): Promise<{ id: string; name: string }[]> {
  const db = getSupabaseServiceClient();
  const members = await everyRow<Pick<Tables<"memberships">, "user_id">>(
    (from, to) => {
      const query = db.from("memberships").select("id, user_id", { count: "exact" }).eq("organization_id", organizationId);
      return (everyone ? query : query.eq("status", "active")).order("id").range(from, to);
    },
    "activity_members",
  );
  const ids = [...new Set(members.map((row) => row.user_id))];
  const out: { id: string; name: string }[] = [];
  for (let at = 0; at < ids.length; at += ID_CHUNK) {
    const { data, error } = await db.from("profiles").select("id, name").in("id", ids.slice(at, at + ID_CHUNK));
    if (error) throw new Error("yura_activity_people_failed");
    out.push(...(data ?? []).flatMap((row) => (row.name?.trim() ? [{ id: row.id, name: row.name.trim() }] : [])));
  }
  return out;
}
function matchPeople(people: readonly { id: string; name: string }[], wanted: string) {
  const key = squash(wanted);
  const exact = people.filter((person) => squash(person.name) === key);
  return exact.length > 0 ? { exact: true, found: exact } : { exact: false, found: people.filter((person) => squash(person.name).includes(key)) };
}

/** 찾는 말을 맞춰 볼 글자 — 본체가 찾기 글에서 빼는 기호 · 띄어쓰기를 뺀다. */
const searchKey = (text: string) => squash(text).replace(/[^\p{L}\p{N}]/gu, "");

export const activityLogLoaders: YuraActivityLogLoaders = {
  async activityLog(session, surface, args) {
    const live = await liveSession(session, "activity_log.view", surface === "admin");
    if (!live) return NO_PERMISSION;
    const organizationId = live.organization.id;
    const locale = live.user.preferredLanguage;
    const [org, catalog] = await Promise.all([readOrgLocale(getSupabaseServiceClient(), organizationId), checkedCatalog(organizationId)]);
    const timeZone = org.timezone;
    const today = zonedToday(timeZone);
    const bad = (reason: "future" | "reversed" | "too_long") => ({ ok: true as const, reason, state: "bad_period" as const, today });
    if (args.from && args.from > today) return bad("future");
    if (args.from && args.to && args.from > args.to) return bad("reversed");
    // 앞날에는 기록이 없다 — 「이번 달」 처럼 끝이 앞날이면 오늘까지.
    const to = args.to && args.to < today ? args.to : today;
    const from = args.from ?? (args.reservationId ? null : ymdShift(to, 1 - DEFAULT_DAYS));
    if (from && ymdShift(from, ACTIVITY_RANGE_DAYS_MAX - 1) < to) return bad("too_long");

    // 건물 이름은 기준 이름으로 저장돼 있다 — 보는 사람 언어로 물어도 찾게 바꾼다.
    const search = args.search === undefined ? undefined : (catalog.lookup(args.search)?.canonicalName ?? args.search);
    if (search !== undefined && !activitySearchTerm(search)) return emptyResult(from, to, timeZone);
    const base: ActivityFilters = { feature: args.feature, from, result: args.result, search, to, who: args.who };

    let actorIds: string[] = [];
    let oldName: string | null = null;
    let partial: string | null = null;
    if (args.person !== undefined) {
      if (args.person === "me") actorIds = [live.user.id];
      else {
        const { exact, found } = matchPeople(await staffNames(organizationId), args.person);
        const names = [...new Set(found.map((person) => person.name))];
        if (names.length > 1 || found.length > SAME_NAME_MAX) return { ok: true, people: await labels(live, names.slice(0, PEOPLE_MAX)), state: "person_unclear" };
        actorIds = found.map((person) => person.id);
        if (actorIds.length === 0) oldName = args.person;
        else if (!exact) partial = names[0]!;
      }
    }
    if (oldName !== null && !activitySearchTerm(oldName)) return emptyResult(from, to, timeZone);

    const plans: ActivityFilters[] = actorIds.length > 0 ? actorIds.map((actorUserId) => ({ ...base, actorUserId })) : [oldName === null ? base : { ...base, search: oldName }];
    const parts: (Rows & { unclear?: Row[] })[] = [];
    for (const filters of plans) {
      const part = args.reservationId ? await readReservationRows(live, args.reservationId, filters, timeZone) : await readRows(live, filters);
      if (!part) return { ok: true, state: "reservation_not_found" };
      parts.push(part);
    }
    let rows = parts.flatMap((part) => part.rows);
    if (parts.length > 1) rows.sort(newestFirst);
    let unclear = parts.flatMap((part) => part.unclear ?? []);
    const readCount = rows.length;
    // 본체의 찾기는 대상 · 행동도 본다 — 사람을 찾은 것이면 행동한 사람만 남긴다.
    const byOldName = (row: Row) => oldName === null || (row.actor_kind === "user" && squash(row.actor_name ?? "").includes(squash(oldName)));
    [rows, unclear] = [rows.filter(byOldName), unclear.filter(byOldName)];

    const dictionary = getDictionary(locale);
    const view: ActivityView = {
      buildingLabels: buildingNamesFor(catalog.all, locale),
      currencyCode: org.currencyCode,
      d: dictionary.activityLog,
      localeTag: LOCALE_TAGS[locale],
      salesCalendar: false,
      statusLabels: dictionary.admin.reservationStatusLabels,
      timeZone,
    };
    // 급여 줄의 대상은 직원 이름으로 확인될 때만 보인다 — 금액을 어떻게 적었든(「25만엔」) 나가지 않게.
    const payNames = new Set([...rows, ...unclear].some((row) => isPayRow(row) && row.target_label) ? (await staffNames(organizationId, true)).map((person) => squash(person.name)) : []);
    if (search !== undefined) [rows, unclear] = [await stillMatching(live, rows, search, view, payNames), await stillMatching(live, unclear, search, view, payNames)];
    // 가려서 뺀 줄이 있으면 「더 있다」 도 말하지 않는다 — 가린 이름이 맞았는지 짐작하게 된다(찾는 말의 안내가 늘 「덜 셌을 수 있다」 고 말한다).
    const moreExist = parts.some((part) => part.moreExist) && rows.length === readCount;
    // 화면의 찾기 칸에 넣을 말 — 가릴 값이 든 말은 링크에 싣지 않는다.
    const wanted = search ?? oldName;
    const q = wanted !== null && (await labels(live, [maskConnectionText(wanted)]))[0] === wanted ? wanted : undefined;
    return {
      ...(await present(live, rows, view, search, payNames)),
      from,
      moreExist,
      ok: true,
      personFromOldName: oldName !== null,
      personPartial: partial === null ? null : (await labels(live, [partial]))[0]!,
      reservationUnclear: unclear.length,
      screen: { ...(actorIds.length === 1 ? { person: actorIds[0] } : args.who ? { who: args.who } : {}), ...(q ? { q } : {}) },
      // 화면은 사람 하나 · 찾는 말 하나로만 거른다. 찾는 말을 가려서 링크에 못 실은 것은 말하지 않는다 — 등록된 값이라는 표시가 된다.
      screenWider: (oldName !== null && search !== undefined) || actorIds.length > 1,
      state: "found",
      timeZone,
      to,
    };
  },
};

const emptyResult = (from: string | null, to: string, timeZone: string) => ({ actions: [], entries: [], entriesOmitted: 0, from, moreExist: false, ok: true as const, personFromOldName: false, personPartial: null, reservationUnclear: 0, screen: {}, screenWider: false, state: "found" as const, timeZone, to, total: 0 });

/** 손님 이름을 볼 수 없는 사람에게는 방만, 초대 코드 줄에는 대상 이름(코드)이 없다, 급여 줄에는 직원 이름만(`payNames`). */
function targetOf(row: Row, view: ActivityView, mayGuest: boolean, payNames: ReadonlySet<string>): string {
  const ctx = textContext(view);
  if (row.action.startsWith("invite.")) return activityTargetText({ metadata: {}, target_label: null, target_type: row.target_type }, ctx);
  if (isPayRow(row)) return activityTargetText({ metadata: {}, target_label: row.target_label && payNames.has(squash(row.target_label)) ? row.target_label : null, target_type: row.target_type }, ctx);
  const hasGuest = row.feature === "reservations" || row.feature === "guest_messages" || row.feature === "checkin" || row.metadata.guest_name != null;
  if (!hasGuest || mayGuest) return activityTargetText(row, ctx);
  return activityTargetText({ metadata: { ...row.metadata, guest_name: null }, target_label: null, target_type: row.target_type }, ctx);
}

/** 찾는 말이 가린 뒤에도 남은 줄만. 행동 이름 · 사람 이름에 맞은 것은 그대로 맞은 것이다. */
async function stillMatching(session: AppSession, rows: readonly Row[], search: string, view: ActivityView, payNames: ReadonlySet<string>): Promise<Row[]> {
  const key = searchKey(search);
  const mayGuest = canSeeActivityGuest(session);
  const own = (row: Row) => (isPayRow(row) || row.action.startsWith("invite.") || !mayGuest ? targetOf(row, view, mayGuest, payNames) : (row.target_label ?? ""));
  const texts = [...new Set(rows.map(own))];
  const masked = await labels(session, texts.map(maskConnectionText), SEARCH_TEXT_MAX);
  const visible = new Map(texts.map((text, index) => [text, searchKey(masked[index]!)]));
  return rows.filter((row) => searchKey(row.action).includes(key) || searchKey(actionText(row, view.d)).includes(key) || searchKey(row.actor_name ?? "").includes(key) || visible.get(own(row))!.includes(key));
}

type Value = ActivityChange["before"];
const isPlain = (value: unknown) => value === null || value === undefined || typeof value === "number" || typeof value === "boolean";

async function present(session: AppSession, rows: readonly Row[], view: ActivityView, search: string | undefined, payNames: ReadonlySet<string>) {
  const ctx = textContext(view);
  const { d } = view;
  const may = { guest: canSeeActivityGuest(session), money: canSeeActivityAmount(session) };
  const tiers = dictionaryTiers(session);
  const fields = d.fields as Record<string, string>;
  const key = search === undefined ? "" : searchKey(search);

  const counts = new Map<string, number>();
  for (const row of rows) counts.set(actionText(row, d), (counts.get(actionText(row, d)) ?? 0) + 1);
  // 묶기는 화면처럼 — 본체가 안 쓰는 칸(IP · 기기)은 비워 준다.
  const groups = groupActivityRows(rows.map((row) => ({ ...row, ip: null, user_agent: null })));

  // 가릴 글을 모아 한 번에 가린다.
  const texts: string[] = [];
  /** 숫자 · 참거짓 · 가격은 가리지 않고 그대로 쓴다 — 가리기가 큰 금액을 번호로 볼 수 있다. */
  const asIs = new Set<number>();
  const later = (text: string, plain = false) => {
    const index = texts.push(text) - 1;
    if (plain) asIs.add(index);
    return index;
  };
  const drafts = groups.slice(0, ENTRIES_MAX).map((group) => {
    const head = group.rows[0]!;
    const changes = group.rows.flatMap((row) => {
      if (row.action === "member.tier") {
        const [before, after] = [tiers(row.metadata.tier_from), tiers(row.metadata.tier_to)];
        return before && after ? [{ about: null, after: later(after), before: later(before), field: d.actions["member.tier"], hidden: false }] : [];
      }
      return row.changes.map((change) => {
        const pay = isPayRow(row);
        const shown = activityFieldShown(change.field, row, may) && [change.before, change.after].every((value: unknown) => isPlain(value) || typeof value === "string");
        const value = (raw: Value) => (raw === null || raw === undefined || raw === "" ? null : later(activityValueText(change.field, raw, ctx, row.feature), typeof raw !== "string" || (change.field === "price" && Number.isFinite(Number(raw)))));
        const about = pay ? null : activitySubjectText(change.subject, ctx);
        return { about: about ? later(about) : null, after: shown ? value(change.after) : null, before: shown ? value(change.before) : null, field: fields[change.field] ?? "", hidden: !shown };
      });
    });
    // 사전이 모르는 칸은 이름 없이 수만.
    const named = changes.filter((change) => change.field !== "");
    // 찾는 방의 바뀐 값이 앞에 오게.
    const sorted = key ? [...named].sort((a, b) => Number(hit(b.about)) - Number(hit(a.about))) : named;
    function hit(about: number | null) {
      return about !== null && searchKey(texts[about]!).includes(searchKey(ctx.buildingLabels[search!] ?? search!));
    }
    const targets = [...new Set(group.rows.map((row) => targetOf(row, view, may.guest, payNames)).filter(Boolean))];
    const support = isFoldySupportActor(head.metadata);
    return {
      changes: sorted.slice(0, CHANGES_MAX),
      changesOmitted: Math.max(0, sorted.length - CHANGES_MAX),
      group,
      head,
      otherFields: changes.length - named.length,
      support,
      targets: targets.slice(0, TARGETS_MAX).map((target) => later(target)),
      who: later(activityActorText(head, { ...d, sources: d.sources as Record<string, string> })),
    };
  });
  const safe = await connectionNames(session, texts);
  const text = (index: number) => (asIs.has(index) ? texts[index]! : safe[index]!);

  const entries = drafts.map(({ changes, changesOmitted, group, head, otherFields, support, targets, who }): YuraActivityEntry => ({
    action: actionText(head, d),
    at: timeIn(head.created_at, view.timeZone)!,
    changes: changes.map((change) => ({
      field: change.field,
      ...(change.about !== null ? { about: text(change.about) } : {}),
      ...(change.before !== null ? { before: text(change.before) } : {}),
      ...(change.after !== null ? { after: text(change.after) } : {}),
      ...(change.hidden ? { valueHidden: true as const } : {}),
    })),
    changesOmitted,
    count: group.rows.length,
    feature: head.feature as ActivityFeature,
    importedOldRecord: isBackfilledActivity(head.metadata),
    otherFields,
    result: group.rows.some((row) => row.result === "failed") ? "failed" : "succeeded",
    targets: targets.map(text),
    who: text(who),
    whoKind: support ? "platform_support" : head.actor_kind === "system" ? "system" : "staff",
  }));
  return {
    actions: [...counts].map(([action, count]) => ({ action, count })).sort((a, b) => b.count - a.count).slice(0, ENTRIES_MAX),
    entries,
    entriesOmitted: Math.max(0, groups.length - ENTRIES_MAX),
    total: rows.length,
  };
}

/** 단계 이름 — 아는 단계 값만. */
function dictionaryTiers(session: AppSession) {
  const copy = getDictionary(session.user.preferredLanguage).admin.users.console;
  const names = { admin: copy.wTierAdmin, manager: copy.wTierManager, staff: copy.wTierStaff };
  return (value: unknown) => {
    const tier = ORG_TIERS.find((item) => item === value);
    return tier ? names[tier] : null;
  };
}
