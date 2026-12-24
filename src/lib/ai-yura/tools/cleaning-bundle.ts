import { hasAdminWebAccess } from "@/config/capabilities";
import type { AppSession } from "@/lib/session";
import { isUuid, type YuraEvidenceRef } from "../chat/chat-model";
import { clockOf, inclusiveDays, monthBounds, monthsBetween } from "./cleaning-args";
import { hrefs, isDateKey, matchProperty, MONTH_KEY, propertyInput, refuse } from "./core-bundle";
import type { YuraBundle, YuraCleaningRecord, YuraMyShiftDetail, YuraTool } from "./types";

/**
 * 청소 묶음 3개(Y5-3) — 객실 정비 · 객실 정비 배정 · 리넨 반납의 읽기(문서 51c §4-14 ~ §4-16 · §8-1).
 *
 * - 화면이 부르는 액션 · 본체를 화면과 같은 인자로 부른다. 새 계산을 만들지 않는다(여기서 하는 것은 세기 · 줄이기뿐).
 * - 문은 화면과 같다. 화면 쪽(PC · 모바일)마다 문이 다르면 `ctx.surface` 로 가른다.
 * - 현장 직원(`cleaning.work` 만)은 **본인 것만**: 본인 기록(본인 id 로 좁혀 읽고, 여기서 한 번 더 거른다 — RLS 에만 기대지 않는다) · 본인 근무 일정(사람을 입력으로 받지 않는다).
 * - 모델이 주는 사람 · 건물은 이름이다. 세션 회사의 자료에서 찾고, 못 찾거나 여럿이면 후보를 돌려준다.
 * - 이 파일은 순수하다(DB · 네트워크 없음) — 실제 읽기는 `chat/chat-tool-loaders.ts` 가 넣어 준다.
 */

export const CLEANING_ROOMS_MAX = 60;
export const CLEANING_RECORDS_MAX = 50;
export const ASSIGN_ROOMS_MAX = 60;
export const ASSIGN_PEOPLE_MAX = 40;
export const STAFF_CANDIDATES_MAX = 10;
export const LINEN_RECORDS_MAX = 30;
/** 리넨 반납 화면이 받는 가장 긴 기간(`LINEN_MAX_RANGE_DAYS`). 화면은 넘으면 조용히 자르고, 유라는 거절한다. */
export const LINEN_RANGE_DAYS_MAX = 366;
/**
 * 받는 달 · 날짜의 범위 — 오늘이 든 달에서 뒤로 36달, 앞으로 12달. 화면에는 상한이 없어 모델이 준 아무 달이나 읽게 된다.
 * 뒤: 매출 도구가 받는 직접 기간의 최장 폭(3년, `REPORT_SPAN_DAYS_MAX`)과 같은 크기.
 * 앞: 리넨 화면의 최장 기간(366일)과 같은 크기 — 배정 본체는 달마다 예약 · 배정을 통째로 읽어 계산하므로 먼 달을 받지 않는다.
 */
export const CLEANING_MONTHS_BACK = 36;
export const CLEANING_MONTHS_AHEAD = 12;

const ASSIGN_HREF = "/admin/cleaning-assign";
const RECORDS_MOBILE_HREF = "/mobile/cleaning/records";
const SHIFT_MOBILE_HREF = "/mobile/shift";
const LINEN_HREF = { admin: "/admin/linen-return", mobile: "/mobile/linen-return/ledger" } as const;

const has = (session: AppSession, capability: string) => (session.capabilities as readonly string[]).includes(capability);
/** 객실 정비 배정의 문 — 화면이 대시보드에만 있다: 대시보드 + 관리자 웹 접근 + 배정 권한. */
const canAssign = (ctx: { session: AppSession; surface: string }) => ctx.surface === "admin" && hasAdminWebAccess(ctx.session) && has(ctx.session, "cleaning.assign");

function nameInput(raw: unknown): string | null | undefined {
  if (raw === undefined) return undefined;
  return typeof raw === "string" && raw.trim() && raw.length <= 100 ? raw.trim() : null;
}

/** 달(또는 날짜)이 받는 범위 안인가 — 넘으면 읽기 전에 거절한다. */
function inRange(key: string, today: string): boolean {
  const months = monthsBetween(today, key);
  return months >= -CLEANING_MONTHS_BACK && months <= CLEANING_MONTHS_AHEAD;
}

/** 달 입력 — 안 주면 오늘이 든 달. 형식이 틀리거나 범위 밖이면 null(조용히 이번 달로 바꾸지 않는다). */
function monthInput(raw: unknown, today: string): string | null {
  if (raw === undefined) return today.slice(0, 7);
  return typeof raw === "string" && MONTH_KEY.test(raw) && inRange(raw, today) ? raw : null;
}

/** 날짜 입력 — 안 주면 오늘. 틀리거나 범위 밖이면 null. */
function dateInput(raw: unknown, today: string): string | null {
  if (raw === undefined) return today;
  return isDateKey(raw) && inRange(raw, today) ? raw : null;
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const capped = <T>(list: readonly T[], max: number) => ({ list: list.slice(0, max), omitted: Math.max(0, list.length - max) });

const RUN = {
  async cleaning_rooms(input, ctx, loaders) {
    // PC 화면의 문은 관리자 웹 접근뿐이지만, 전체 보기 권한이 없으면 남이 끝낸 방이 「시작 전」으로 보인다 — 그 상태로는 답하지 않는다.
    if (!has(ctx.session, "cleaning.read_all")) return refuse("no_permission");
    if (ctx.surface === "admin" && !hasAdminWebAccess(ctx.session)) return refuse("no_permission");
    const date = dateInput(input.date, ctx.today);
    if (!date) return refuse("invalid_input");
    const wantedProperty = propertyInput(input.property);
    if (wantedProperty === null) return refuse("invalid_input");
    const status = input.status as string | undefined;
    if (status !== undefined && !["pending", "progress", "done", "cancelled"].includes(status)) return refuse("invalid_input");
    const day = await loaders.cleaningRooms(ctx.session, date);
    if (!day) return refuse("failed");
    // 모바일 청소 화면은 `date` 가 붙으면 현황판 대신 예전 목록을 연다 — 오늘은 날짜 없이 연다.
    // 「오늘」은 화면이 쓰는 운영일이다(회사 시간대의 오늘이 아니다).
    const opensToday = ctx.surface === "mobile" && day.date === day.operatingToday;
    const evidence: YuraEvidenceRef[] = [{ href: hrefs.cleaning[ctx.surface], kind: "cleaning", label: day.date, ...(opensToday ? {} : { params: { date: day.date } }) }];
    if (day.rooms.length === 0) return { data: { date: day.date, noCleaningThatDay: true, total: 0 }, evidence, ok: true };
    const names = [...new Set(day.rooms.map((room) => room.property))];
    const property = wantedProperty === undefined ? undefined : matchProperty(wantedProperty, names);
    // 그날 청소가 있는 건물 중에 없다 — 그 건물이 회사에 없다는 뜻이 아니다.
    if (property === null) return { data: { date: day.date, propertiesWithCleaning: names, propertyNotInList: true }, evidence, ok: true };
    const rows = day.rooms.filter((room) => (property === undefined || room.property === property) && (status === undefined || room.status === status));
    const { list, omitted } = capped(rows, CLEANING_ROOMS_MAX);
    // 화면 · `cleaning_status` 처럼 취소는 합계에서 빼고 따로 센다(목록에는 상태로 남는다).
    const cancelled = rows.filter((room) => room.status === "cancelled").length;
    return { data: { cancelled, date: day.date, ...(property ? { property } : {}), rooms: list, roomsOmitted: omitted, total: rows.length - cancelled }, evidence, ok: true };
  },

  async cleaning_records(input, ctx, loaders) {
    // PC = 객실 정비 화면의 기록 표(관리자 웹 접근), 모바일 = 청소 기록 화면(`cleaning.work`).
    if (ctx.surface === "admin" ? !hasAdminWebAccess(ctx.session) : !has(ctx.session, "cleaning.work")) return refuse("no_permission");
    const canSeeOthers = has(ctx.session, "cleaning.read_all");
    const askedStaff = nameInput(input.staff);
    const askedStaffId = input.staffId as string | undefined;
    // 남의 기록은 전체 보기 권한이 있는 사람만 고를 수 있다 — 이름이든 id 든 읽기 전에 막는다(그 사람이 있는지도 드러내지 않는다).
    // 본인을 가리킨 것(세션의 이름과 정확히 같은 이름 · 본인 id)은 거절하지 않고 본인 것만 답한다.
    const self = ctx.session.user;
    const asksSelf = (askedStaff === undefined || askedStaff === self.name?.trim()) && (askedStaffId === undefined || askedStaffId === self.id);
    if (!canSeeOthers && !asksSelf) return refuse("no_permission");
    // 전체 보기가 없으면 사람 고르기는 쓰지 않는다 — 이름이 같은 다른 직원이 있어도 본인 id 로만 읽고 거른다.
    const wantedStaff = canSeeOthers ? askedStaff : undefined;
    const staffId = canSeeOthers ? askedStaffId : undefined;
    if (wantedStaff === null || (staffId !== undefined && (!isUuid(staffId) || wantedStaff !== undefined))) return refuse("invalid_input");
    if (input.date !== undefined && (!isDateKey(input.date) || !inRange(input.date, ctx.today) || input.month !== undefined)) return refuse("invalid_input");
    const date = input.date as string | undefined;
    const month = monthInput(date ? date.slice(0, 7) : input.month, ctx.today);
    if (!month) return refuse("invalid_input");
    const wantedProperty = propertyInput(input.property);
    if (wantedProperty === null) return refuse("invalid_input");
    const range = monthBounds(month);
    const read = await loaders.cleaningRecords(ctx.session, { ...range, surface: ctx.surface });
    // 로더가 본인 id 로 좁혀 읽지만, 남의 줄이 섞여 와도 내보내지 않게 한 번 더 거른다.
    const all = canSeeOthers ? read : read.filter((row) => row.staffId === ctx.session.user.id);
    // 대시보드 기록은 객실 정비 화면의 「기록」 탭이다 — 주소로는 탭을 고를 수 없어 화면은 「오늘 현황」으로 열린다(근거 이름으로 알린다).
    const evidence: YuraEvidenceRef[] = [
      ctx.surface === "admin"
        ? { href: hrefs.cleaning.admin, kind: "cleaning_records", label: date ?? month, params: date ? { from: date, to: date } : { from: range.from, to: range.to } }
        : { href: RECORDS_MOBILE_HREF, kind: "cleaning_records", label: month, params: { month } },
    ];
    const scope: Record<string, unknown> = { ...(date ? { date } : {}), month, onlyMine: !canSeeOthers };
    let rows: YuraCleaningRecord[] = date ? all.filter((row) => row.date === date) : all;
    if (rows.length === 0) return { data: { ...scope, noRecords: true, total: 0 }, evidence, ok: true };
    if (wantedStaff || staffId) {
      // id 는 이 기간의 기록에 있는 사람만 인정한다(앞선 답의 후보에서 온 값).
      const exact = rows.filter((row) => (staffId ? row.staffId === staffId : sameName(row.staffName, wantedStaff!)));
      const hits = exact.length > 0 || staffId ? exact : rows.filter((row) => row.staffName.toLowerCase().includes(wantedStaff!.toLowerCase()));
      const people = new Map<string, { name: string; records: number; staffId: string }>();
      for (const row of hits) people.set(row.staffId, { name: row.staffName, records: (people.get(row.staffId)?.records ?? 0) + 1, staffId: row.staffId });
      // 같은 이름이 여럿이면 이름만으로는 고를 수 없다 — 후보에 id 를 붙여 다음 호출에서 고르게 한다.
      if (people.size > 1) {
        const { list, omitted } = capped([...people.values()], STAFF_CANDIDATES_MAX);
        return { data: { ...scope, candidates: list, candidatesOmitted: omitted, staffAmbiguous: true }, evidence, ok: true };
      }
      if (people.size === 0) return { data: { ...scope, staffNotInRecords: true, staffWithRecords: [...new Set(rows.map((row) => row.staffName))].slice(0, STAFF_CANDIDATES_MAX) }, evidence, ok: true };
      rows = hits;
      scope.staffName = hits[0].staffName;
    }
    if (wantedProperty) {
      const names = [...new Set(rows.flatMap((row) => (row.property ? [row.property] : [])))];
      const property = matchProperty(wantedProperty, names);
      if (!property) return { data: { ...scope, propertiesWithRecords: names, propertyNotInRecords: true }, evidence, ok: true };
      rows = rows.filter((row) => row.property === property);
    }
    const count = (status: string) => rows.filter((row) => row.status === status).length;
    const { list, omitted } = capped(rows, CLEANING_RECORDS_MAX);
    return {
      data: {
        ...scope,
        cancelled: count("cancelled"),
        done: count("done"),
        inProgress: count("progress"),
        records: list.map((row) => ({ closed: row.closed, date: row.date, minutes: row.minutes, property: row.property, proxy: row.proxy, room: row.room, staffName: row.staffName, start: row.start, status: row.status, type: row.type })),
        recordsOmitted: omitted,
        total: rows.length,
      },
      evidence,
      ok: true,
    };
  },

  async my_work_schedule(input, ctx, loaders) {
    if (!has(ctx.session, "cleaning.work")) return refuse("no_permission");
    const month = monthInput(input.month, ctx.today);
    if (!month) return refuse("invalid_input");
    const shift = await loaders.myShift(ctx.session, month);
    const listed = shift.days.filter((day) => day.rooms > 0 || !["free", "past"].includes(day.state));
    const shown = (details: readonly YuraMyShiftDetail[]) =>
      details.map((detail) => ({ cancelRequested: detail.cancelRequested, cancelledByManager: detail.cancelled, date: detail.date, rooms: detail.rooms, start: clockOf(detail.startMinutes), state: detail.state }));
    // 본체의 `details` 에는 오늘부터 7일이 섞여 온다 — 물은 달의 날만 남기고, 다가오는 날은 `upcoming` 에 따로 싣는다.
    const details = shift.details.filter((detail) => detail.date.startsWith(month));
    return {
      data: {
        days: listed,
        details: shown(details),
        month,
        nothingThisMonth: listed.length === 0 && details.length === 0,
        summary: shift.summary,
        today: shift.today,
        upcoming: shown(shift.upcoming),
      },
      // 「근무 일정」은 모바일 화면이다 — 대시보드에서는 여는 주소가 없어 링크하지 않는다.
      evidence: ctx.surface === "mobile" ? [{ href: SHIFT_MOBILE_HREF, kind: "work_schedule", label: month, params: { ym: month } }] : [],
      ok: true,
    };
  },

  async cleaning_assignments(input, ctx, loaders) {
    if (!canAssign(ctx)) return refuse("no_permission");
    const date = dateInput(input.date, ctx.today);
    if (!date) return refuse("invalid_input");
    const board = await loaders.assignDay(ctx.session, date);
    const rooms = capped(board.rooms, ASSIGN_ROOMS_MAX);
    const people = capped(board.people, ASSIGN_PEOPLE_MAX);
    return {
      data: {
        // `counts.rooms` · `open` 은 취소된 방(예약이 바뀐 방의 남은 배정)을 세지 않는다 — 목록에는 `cancelled` 로 남는다.
        cancelledRooms: board.rooms.filter((room) => room.cancelled).length,
        counts: board.counts,
        date: board.date,
        noRoomsThatDay: board.rooms.length === 0,
        people: people.list.map(({ startMinutes, ...person }) => ({ ...person, start: clockOf(startMinutes) })),
        peopleOmitted: people.omitted,
        rooms: rooms.list,
        roomsOmitted: rooms.omitted,
      },
      evidence: [{ href: ASSIGN_HREF, kind: "cleaning_assign", label: board.date, params: { date: board.date } }],
      ok: true,
    };
  },

  async cleaning_open_counts(input, ctx, loaders) {
    if (!canAssign(ctx)) return refuse("no_permission");
    const month = monthInput(input.month, ctx.today);
    if (!month) return refuse("invalid_input");
    const result = await loaders.assignOpenCounts(month);
    if (!result.ok) return refuse(result.error === "forbidden" ? "no_permission" : "failed");
    // 달 전체가 지났다 — 본체는 오늘부터만 세므로 「없음」이 아니라 「세지 않음」이다. 0 을 넣지 않는다(로더가 본체를 부르기 전에 가른다).
    if ("notCounted" in result) return { data: { countedFrom: result.today, month, notCounted: true }, evidence: [], ok: true };
    const days = Object.entries(result.counts)
      .map(([date, open]) => ({ date, open }))
      .sort((a, b) => a.date.localeCompare(b.date));
    return {
      data: {
        // 지난날은 세지 않는다 — 화면의 오늘부터 그달 끝까지.
        countedFrom: result.today,
        days,
        month,
        noOpenRooms: days.length === 0,
        openTotal: days.reduce((sum, day) => sum + day.open, 0),
        pastDaysNotCounted: result.today > `${month}-01`,
      },
      // 이 숫자는 하루 보기의 날짜 고르기 달력에 그려진다.
      evidence: [{ href: ASSIGN_HREF, kind: "cleaning_assign", label: month, params: { date: days[0]?.date ?? (result.today.startsWith(month) ? result.today : `${month}-01`) } }],
      ok: true,
    };
  },

  async cleaning_suggestion_preview(input, ctx, loaders) {
    if (!canAssign(ctx)) return refuse("no_permission");
    const month = monthInput(input.month, ctx.today);
    if (!month) return refuse("invalid_input");
    const result = await loaders.assignSuggestPreview(month);
    if (!result.ok) return refuse(result.error === "forbidden" ? "no_permission" : "failed");
    if ("notCounted" in result) return { data: { countedFrom: result.today, isProposalOnly: true, month, notCounted: true }, evidence: [], ok: true };
    const byStaff = new Map<string, { staffName: string | null; days: Set<string>; rooms: number }>();
    const byDate = new Map<string, number>();
    for (const proposal of result.proposals) {
      const row = byStaff.get(proposal.staffId) ?? { days: new Set<string>(), rooms: 0, staffName: proposal.staffName };
      byStaff.set(proposal.staffId, row);
      row.days.add(proposal.date);
      row.rooms += 1;
      byDate.set(proposal.date, (byDate.get(proposal.date) ?? 0) + 1);
    }
    const people = capped(
      [...byStaff.values()].map((row) => ({ days: row.days.size, rooms: row.rooms, staffName: row.staffName })),
      ASSIGN_PEOPLE_MAX,
    );
    return {
      data: {
        byDate: [...byDate].map(([date, rooms]) => ({ date, rooms })).sort((a, b) => a.date.localeCompare(b.date)),
        byStaff: people.list,
        byStaffOmitted: people.omitted,
        countedFrom: result.today,
        // 계산만 했다 — 「제안대로 넣기」를 누르기 전까지 아무도 배정되지 않는다.
        isProposalOnly: true,
        leftAfterProposal: result.leftTotal,
        month,
        nothingAssignedYet: true,
        openRooms: result.openTotal,
        pastDaysNotCounted: result.today > `${month}-01`,
        proposedPlacements: result.proposals.length,
        shortDays: result.shortDays,
      },
      evidence: [{ href: ASSIGN_HREF, kind: "cleaning_assign", label: month, params: { view: "month", ym: month } }],
      ok: true,
    };
  },

  async staff_work_schedule(input, ctx, loaders) {
    if (!canAssign(ctx)) return refuse("no_permission");
    const month = monthInput(input.month, ctx.today);
    if (!month) return refuse("invalid_input");
    const wanted = nameInput(input.staff);
    if (wanted === null || (input.staffId !== undefined && !isUuid(input.staffId))) return refuse("invalid_input");
    if (wanted === undefined && input.staffId === undefined) return refuse("invalid_input");
    const staff = await loaders.fieldStaff(ctx.session);
    if (staff.length === 0) return { data: { noFieldStaff: true }, evidence: [], ok: true };
    let hits = staff;
    // id 는 이 회사 현장 인원 목록에 있는 것만 받는다(앞선 답의 후보에서 온 값).
    if (input.staffId !== undefined) hits = hits.filter((person) => person.staffId === input.staffId);
    else {
      const exact = staff.filter((person) => sameName(person.name, wanted!));
      hits = exact.length > 0 ? exact : staff.filter((person) => person.name.toLowerCase().includes(wanted!.toLowerCase()));
    }
    if (hits.length !== 1) {
      // 같은 이름이 여럿이면 이름만으로는 고를 수 없다 — 후보에 id 를 붙여 다음 호출에서 고르게 한다.
      const { list, omitted } = capped(hits.length > 1 ? hits : staff, STAFF_CANDIDATES_MAX);
      return {
        data: { candidates: hits.length > 1 ? list : list.map((person) => ({ name: person.name })), candidatesOmitted: omitted, [hits.length > 1 ? "staffAmbiguous" : "staffNotFound"]: true },
        evidence: [],
        ok: true,
      };
    }
    const result = await loaders.personShift({ month, staffId: hits[0].staffId });
    if (!result.ok) return refuse(result.error === "forbidden" ? "no_permission" : result.error);
    return {
      data: {
        days: result.days.filter((day) => day.rooms > 0 || !["free", "past"].includes(day.state)),
        details: result.details.map(({ startMinutes, ...detail }) => ({ ...detail, start: clockOf(startMinutes) })),
        month,
        staffName: result.name,
        summary: result.summary,
        usualStart: clockOf(result.startMinutes),
      },
      evidence: [{ href: ASSIGN_HREF, kind: "cleaning_assign", label: `${result.name} · ${month}`, params: { view: "month", ym: month } }],
      ok: true,
    };
  },

  async linen_returns(input, ctx, loaders) {
    // PC 는 관리자 웹 접근, 모바일 리넨 화면은 회사 사람이면 누구나(권한 키 없음).
    if (ctx.surface === "admin" && !hasAdminWebAccess(ctx.session)) return refuse("no_permission");
    const { from, to } = input;
    if ((from === undefined) !== (to === undefined)) return refuse("invalid_input");
    if (from !== undefined && (!isDateKey(from) || !isDateKey(to) || to < from || inclusiveDays(from, to) > LINEN_RANGE_DAYS_MAX || !inRange(from, ctx.today) || !inRange(to, ctx.today))) return refuse("invalid_input");
    const wantedProperty = propertyInput(input.property);
    if (wantedProperty === null) return refuse("invalid_input");
    const snapshot = await loaders.linenReturns(ctx.session, { from: from as string | undefined, property: wantedProperty, surface: ctx.surface, to: to as string | undefined });
    if (!snapshot) return refuse("failed");
    const period = { from: snapshot.from, to: snapshot.to };
    if (snapshot.properties.length === 0 && !snapshot.records?.length) return { data: { noProperties: true, period }, evidence: [], ok: true };
    if (wantedProperty !== undefined && !snapshot.property) return { data: { period, properties: snapshot.properties, propertyNotFound: true }, evidence: [], ok: true };
    // 모바일 장부는 건물 하나씩이다 — 건물을 받아야 읽는다.
    if (!snapshot.records) return { data: { period, properties: snapshot.properties, propertyRequired: true }, evidence: [], ok: true };
    const evidence: YuraEvidenceRef[] = [
      ctx.surface === "admin"
        ? { href: LINEN_HREF.admin, kind: "linen", label: `${period.from} – ${period.to}`, params: { from: period.from, to: period.to } }
        : { href: LINEN_HREF.mobile, kind: "linen", label: `${period.from} – ${period.to}`, params: { building: snapshot.property!, endDate: period.to, startDate: period.from } },
    ];
    const items = new Map<string, number>();
    for (const record of snapshot.records) for (const line of record.lines) items.set(line.name, (items.get(line.name) ?? 0) + line.quantity);
    const { list, omitted } = capped(snapshot.records, LINEN_RECORDS_MAX);
    return {
      data: {
        byItem: [...items].map(([name, quantity]) => ({ name, quantity })),
        noRecords: snapshot.records.length === 0,
        period,
        ...(snapshot.property ? { property: snapshot.property } : {}),
        records: list,
        recordsOmitted: omitted,
        total: snapshot.records.length,
        totalQuantity: snapshot.records.reduce((sum, record) => sum + record.totalQuantity, 0),
      },
      evidence,
      ok: true,
    };
  },
} satisfies Record<string, YuraTool["run"]>;

const monthProperty = { description: "Month as YYYY-MM, from 36 months back to 12 months ahead. Defaults to this month.", type: "string" } as const;
const READ = { outside: "none", permissionSource: "session", risk: "read", secretOutput: false } as const;

const CLEANING_TOOLS: readonly YuraTool[] = [
  {
    description:
      "Room-by-room cleaning list for one day, as on the housekeeping screen: each room's status (pending / progress / done / cancelled), cleaning type, people (role recorded = has a cleaning record for the room, i.e. started or finished it; assignedOnly = assigned but has not started; peopleUnnamed = people whose name could not be read), start and end time, proxy (completed by a manager), closed (marked as needing no cleaning), partial (how many of the assigned people finished), hasArrivalToday. total excludes cancelled rooms (cancelled = their count; on a cancelled room, recorded is whoever holds the cancelled record). For counts only, use cleaning_status. propertyNotInList means no cleaning in that property that day, not that the property does not exist.",
    input_schema: {
      additionalProperties: false,
      properties: {
        date: { description: "Day as YYYY-MM-DD. Defaults to today.", type: "string" },
        property: { description: "Property name, to narrow to one.", type: "string" },
        status: { description: "Only rooms in this status.", enum: ["pending", "progress", "done", "cancelled"], type: "string" },
      },
      type: "object",
    },
    name: "cleaning_rooms",
    // 읽는 본체는 핵심 `cleaning_status` 와 같은 `getAdminCleaningToday` 다 — 등록부는 본체 하나에 도구 하나라, 방 목록 포장을 가리킨다.
    action: "src/lib/ai-yura/chat/chat-tool-loaders.ts#cleaningRooms",
    capability: ["cleaning.read_all"],
    guard: "loader",
    ...READ,
    run: RUN.cleaning_rooms,
  },
  {
    description:
      "Cleaning records (who cleaned which room, when, how many minutes) for one month or one day, as on the cleaning records screen. onlyMine true means this person can see only their own records; never present them as the whole team's. Counts cover the whole result; records lists up to 50 (recordsOmitted = the rest). minutes is set only for finished records. staffAmbiguous: several people share the name, so ask which one and call again with that candidate's staffId. staffNotInRecords / propertyNotInRecords: say so and offer the listed names instead of guessing.",
    input_schema: {
      additionalProperties: false,
      properties: {
        date: { description: "One day as YYYY-MM-DD. Do not combine with month.", type: "string" },
        month: monthProperty,
        property: { description: "Property name, to narrow to one.", type: "string" },
        staff: { description: "Staff member's name, to narrow to one person. Only for people allowed to see everyone's records.", type: "string" },
        staffId: { description: "staffId from a previous staffAmbiguous answer, instead of staff.", type: "string" },
      },
      type: "object",
    },
    name: "cleaning_records",
    action: "src/lib/admin-cleaning.ts#getAdminCleaningHistory",
    capability: ["admin_web.access", "cleaning.work"],
    guard: "loader",
    ...READ,
    run: RUN.cleaning_records,
  },
  {
    description:
      "This person's own cleaning work schedule for one month: per day the state (assigned / waiting = applied, not assigned yet / none = no assignment / worked / free / past) and room count; details = the days of that month with an application or assignment (start time, assigned rooms, co-workers); upcoming = the next 7 days from today, whatever month was asked. Only ever the asker's own schedule; it cannot look up anyone else.",
    input_schema: { additionalProperties: false, properties: { month: monthProperty }, type: "object" },
    name: "my_work_schedule",
    action: "src/lib/cleaning-assign/data.ts#loadMyShift",
    capability: ["cleaning.work"],
    guard: "loader",
    ...READ,
    permissionSource: "own",
    run: RUN.my_work_schedule,
  },
];

const CLEANING_ASSIGN_TOOLS: readonly YuraTool[] = [
  {
    description:
      "Cleaning assignment board for one day: counts (rooms, open = rooms with nobody assigned that are not started, not postponed and not closed as needing no cleaning, applied, assigned, waiting = applied people with no room yet, notApplied), each room with status and assigned people, and each person with applied / cancelled / cancelRequested, start time, room count and load. Cancelled rooms stay in rooms (cancelled true) but are not in counts; cancelledRooms is their number.",
    input_schema: { additionalProperties: false, properties: { date: { description: "Day as YYYY-MM-DD. Defaults to today.", type: "string" } }, type: "object" },
    name: "cleaning_assignments",
    action: "src/lib/cleaning-assign/data.ts#loadDayBoard",
    capability: ["cleaning.assign", "admin_web.access"],
    capabilityMode: "all",
    guard: "loader",
    ...READ,
    run: RUN.cleaning_assignments,
  },
  {
    description: "Unassigned cleaning rooms per day for one month, counted from today (countedFrom) to the month's end; days before countedFrom are not counted (pastDaysNotCounted). Only days with open rooms are listed. notCounted: the whole month is in the past and nothing was counted; say that, never zero.",
    input_schema: { additionalProperties: false, properties: { month: monthProperty }, type: "object" },
    name: "cleaning_open_counts",
    action: "src/app/admin/cleaning-assign/actions.ts#loadOpenCountsForMonth",
    capability: ["cleaning.assign", "admin_web.access"],
    capabilityMode: "all",
    guard: "in-action",
    ...READ,
    run: RUN.cleaning_open_counts,
  },
  {
    description:
      "Preview of the automatic month assignment proposal: open rooms, how many placements the proposal would make per person and per day, rooms still short after it (leftAfterProposal) and days with a room nobody can take (shortDays). This is a proposal only; nothing has been assigned. Always say so, and never describe it as done. Counted from today (countedFrom); notCounted: the whole month is in the past, nothing was calculated.",
    input_schema: { additionalProperties: false, properties: { month: monthProperty }, type: "object" },
    name: "cleaning_suggestion_preview",
    action: "src/app/admin/cleaning-assign/actions.ts#previewMonthSuggestions",
    capability: ["cleaning.assign", "admin_web.access"],
    capabilityMode: "all",
    guard: "in-action",
    ...READ,
    run: RUN.cleaning_suggestion_preview,
  },
  {
    description:
      "One field staff member's cleaning work for a month: days applied / assigned / worked, rooms per day with co-workers, and each room's cleaning record (start, end, minutes). Give the person's name. staffAmbiguous: several people share the name, so ask which one and call again with that candidate's staffId. staffNotFound: offer the listed names.",
    input_schema: {
      additionalProperties: false,
      properties: {
        month: monthProperty,
        staff: { description: "Staff member's name.", type: "string" },
        staffId: { description: "staffId from a previous staffAmbiguous answer.", type: "string" },
      },
      type: "object",
    },
    name: "staff_work_schedule",
    action: "src/app/admin/cleaning-assign/actions.ts#loadPersonShiftForPanel",
    capability: ["cleaning.assign", "admin_web.access"],
    capabilityMode: "all",
    guard: "in-action",
    ...READ,
    run: RUN.staff_work_schedule,
  },
];

const LINEN_TOOLS: readonly YuraTool[] = [
  {
    description:
      "Linen return records over a period (default this month, at most 366 days, within 36 months back and 12 months ahead): when (registeredAt, local time), which property, who registered, items and quantities, with totals per item. propertyRequired: on this screen records are read one property at a time, so ask which property and offer the listed names. propertyNotFound: offer the listed names.",
    input_schema: {
      additionalProperties: false,
      properties: {
        from: { description: "First day as YYYY-MM-DD. Give together with to.", type: "string" },
        property: { description: "Property name.", type: "string" },
        to: { description: "Last day as YYYY-MM-DD.", type: "string" },
      },
      type: "object",
    },
    name: "linen_returns",
    action: "src/lib/admin-linen-returns.ts#getAdminLinenReturns",
    capability: "member",
    guard: "loader",
    ...READ,
    run: RUN.linen_returns,
  },
];

export const YURA_CLEANING_BUNDLE: YuraBundle = {
  // 현장 직원도 쓰는 묶음이다 — 관리자 웹 접근을 요구하지 않는다(도구가 화면 쪽마다 문을 본다).
  anyCapability: ["cleaning.work", "cleaning.read_all"],
  defaultLevel: "read",
  key: "cleaning",
  keywords: {
    en: ["cleaning", "cleaned", "housekeeping", "my shift", "work schedule"],
    ja: ["清掃", "掃除", "勤務予定", "シフト"],
    ko: ["청소", "객실 정비", "근무 일정", "근무 시간표", "시프트"],
  },
  screens: ["/admin/cleaning", "/mobile/cleaning", "/mobile/shift"],
  summary: "Cleaning lookups: room-by-room cleaning list for a day, cleaning records (who, when, how long), and the asker's own cleaning work schedule.",
  surfaces: ["admin", "mobile"],
  tools: CLEANING_TOOLS,
};

export const YURA_CLEANING_ASSIGN_BUNDLE: YuraBundle = {
  // 객실 정비 배정(PC) 화면의 문과 같다 — 둘 중 하나라도 없으면 묶음 이름도 싣지 않는다.
  allCapability: ["cleaning.assign", "admin_web.access"],
  anyCapability: ["cleaning.assign"],
  defaultLevel: "read",
  key: "cleaning_assign",
  keywords: {
    en: ["assign", "unassigned", "roster"],
    ja: ["割り当て", "割り振り"],
    ko: ["배정", "근무 신청"],
  },
  screens: ["/admin/cleaning-assign"],
  summary: "Cleaning assignment lookups: who is assigned to which room on a day, unassigned rooms per day, a preview of the automatic month proposal, one staff member's month of cleaning work.",
  surfaces: ["admin"],
  tools: CLEANING_ASSIGN_TOOLS,
};

export const YURA_LINEN_BUNDLE: YuraBundle = {
  anyCapability: [],
  defaultLevel: "read",
  key: "linen",
  keywords: {
    en: ["linen", "linens"],
    ja: ["リネン", "リンネン"],
    ko: ["리넨", "린넨"],
  },
  screens: ["/admin/linen-return", "/mobile/linen-return"],
  summary: "Linen return records: what was returned, when, from which property, by whom.",
  surfaces: ["admin", "mobile"],
  tools: LINEN_TOOLS,
};
