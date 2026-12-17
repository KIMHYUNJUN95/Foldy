/**
 * 받는 사람 계산 — 순수 함수(단계 N1, 24a §1 · §2 · §3-5). DB · cookies() · redirect() 에 묶지 않는다(23 §6-1):
 * 서버 로더(`engine-server.ts`)가 멤버 · 설정 · 근무 중을 읽어 넘기고, 이 함수는 계산만 한다. 앱(RN) API 도 같은 함수를 쓴다.
 *
 * 규칙 요약
 * - 후보 = 회사 활성 멤버(운영자 · 정지 · 지원 보기는 로더가 이미 뺌 + `excludedUserIds`) ∩ 카탈로그 받는 사람 규칙(권한 키 = 단계).
 * - 건물별 줄이기(`scopes`) 는 줄이기만 한다 — 권한을 넓히지 않는다. 줄이 없는 사람 = 전체.
 * - 회사 끔 → 아무도 안 받음(잠금이면 무시). 개인 끔 → 안 받음(잠금이면 무시). 「요약으로」 → 앱 안 + digest.
 * - 1순위 = 푸시 + 앱 안, 2순위 = 앱 안(개인이 푸시 켬), 3순위 = 따라가기 · 개인 켜기만.
 * - 조용한 시간(개인만, N4) → 푸시 안 함. 잠금은 근무 시간 안이면 울림.
 * - 개인 「알림 받는 방식」 큰 선택(N4, `deliveryStyle`) → 사건별 푸시: 모두 바로 = 받는 알림 다 · 근무 중에만 = 근무 중일 때만
 *   (잠금 예외) · 중요한 것만 = 회사 「급해요」 · 잠금 · 내가 당사자인 알림만. 없으면 단계 기본(스태프 근무 중에만 · 그 밖 중요한 것만).
 *   회사 채널(push 포함 여부)이 상한 — 개인 방식 · 사건별 개인 푸시는 좁히기만(잠금은 끌 수 없음). 규칙 하나 = `resolveDeliveryStyle` + `pushFor`.
 * - 근무 중인 사람을 아무도 모를 때(출근 · 근무 예정 모두 0명, 2026-12-17): 근무 시간 안이면 「근무 중인 사람에게만」 두 관문
 *   (카탈로그 `onDutyPushOnly` · 단계 기본 「근무 중에만」)을 걸지 않는다 — 출퇴근을 안 쓰는 회사에서 아무도 못 받는 일을 막는다.
 *   본인이 직접 고른 「근무 중에만」은 그대로 지키고, 한 명이라도 근무 중이면 이 예외는 없다. `onDuty` 표시는 사실대로 둔다.
 * - 회사 「아침에 한 번에」(N4, `orgEvent.digest`) → 받는 사람 모두 앱 안 + 요약(잠금 · ★ 급함은 무시).
 * - ★ 급함 · 🔒 잠금 사건이 근무 외 시간(P1)이면 회사 설정 `offHoursUrgent` 기본 = 푸시 안 함 · 앱 안 + 요약, 넘기기 없음.
 * - ★ 급함 순서: ① 근무 중 ∩ 권한 → 0명이면 ② 권한 전원 → (푸시 닿는 사람 0명이면 바로) ③ 어드민 단계.
 * - 근무 외 당번(카탈로그 `offHoursOnCall`, 지금은 직원 호출만 · 2026-12-16): 근무 외면 `offHoursUrgent` 와 상관없이
 *   후보 = 회사가 고른 사람(`offHoursRecipients`) ∩ 권한 → 비면 권한 있는 어드민 단계. ② 부터 시작해 그 사람들 안에서,
 *   닿는 사람 0명이면 ③ 어드민 단계(평소 규칙). 조용한 시간 · 잠깐 끄기도 근무 시간 안처럼 뚫는다(잠금 알림).
 */
import { tierCan, type Capability, type OrgTier } from "@/config/capabilities";
import {
  catalogEntry,
  NOTIFICATION_CATALOG,
  type FollowTarget,
  type NotificationCatalogEntry,
  type NotificationChannel,
  effectiveOsLevel,
  type NotificationOsLevel,
} from "@/lib/notifications/catalog";

export type RecipientMember = { userId: string; tier: OrgTier };

/** N4 개인 「알림 받는 방식」 큰 선택 3개. */
export const DELIVERY_STYLES = ["all", "on_duty", "important"] as const;
export type DeliveryStyle = (typeof DELIVERY_STYLES)[number];

export function isDeliveryStyle(value: unknown): value is DeliveryStyle {
  return typeof value === "string" && (DELIVERY_STYLES as readonly string[]).includes(value);
}

/**
 * 큰 선택의 실제 값 — 저장한 값이 있으면 그것, 없으면 단계 기본(스태프 = 근무 중에만, 매니저 · 어드민 = 중요한 것만).
 * N4 전의 「근무 밖에도 푸시」(pushOutsideDuty = true)만 켠 줄은 「중요한 것만」으로 읽는다(그때 뜻 = 근무 밖에도 1순위 푸시).
 */
export function resolveDeliveryStyle(
  tier: OrgTier,
  pref: Pick<GlobalPreference, "deliveryStyle" | "pushOutsideDuty"> | undefined,
): DeliveryStyle {
  if (pref?.deliveryStyle && isDeliveryStyle(pref.deliveryStyle)) return pref.deliveryStyle;
  if (pref?.pushOutsideDuty === true) return "important";
  return tier === "staff" ? "on_duty" : "important";
}

/** 회사 「아침에 한 번에」를 이 사건에 쓸 수 있나 — 잠금 · ★ 급한 사건은 늘 바로 보낸다. */
export function orgDigestAllowed(entry: NotificationCatalogEntry, locked: boolean): boolean {
  return !locked && !entry.urgent;
}

/** B1 기기 「급한 것만」(level_filter) — urgent_only 기기는 급함 단계만 받는다. null · 'all' · 모르는 값 = 전부. */
export function deviceAcceptsLevel(levelFilter: string | null | undefined, level: NotificationOsLevel): boolean {
  return levelFilter !== "urgent_only" || level === "urgent";
}

export type EventPreference = { mode?: "on" | "off" | "digest" | null; push?: boolean | null };
export type GlobalPreference = {
  mode?: "on" | "off" | "digest" | null;
  quietStartMinutes?: number | null;
  quietEndMinutes?: number | null;
  pushOutsideDuty?: boolean | null;
  /** N4 큰 선택. null = 단계 기본(`resolveDeliveryStyle`). */
  deliveryStyle?: DeliveryStyle | null;
  /** B1 잠깐 끄기 끝(epoch ms). 지나면 무시. 잠금 알림은 근무 중이면 뚫는다(조용한 시간과 같은 줄). */
  mutedUntilMs?: number | null;
};
export type OrgEventSetting = {
  enabled?: boolean | null;
  locked?: boolean | null;
  channels?: readonly NotificationChannel[] | null;
  escalationMinutes?: number | null;
  /** ②→③ 분. null = 카탈로그 기본(없으면 escalationMinutes 와 같음). */
  escalationMinutesFinal?: number | null;
  /** N4 「아침에 한 번에」 — 잠금 · ★ 급함 사건은 무시. */
  digest?: boolean | null;
  /** B1 회사가 내린 울림 단계 — 카탈로그보다 낮을 때만 통한다(`effectiveOsLevel`). */
  osLevel?: string | null;
};
export type OrgWideSetting = {
  offHoursUrgent?: "digest" | "push" | null;
  workDayStartMinutes?: number | null;
  workDayEndMinutes?: number | null;
};

export type RecipientContext = {
  members: readonly RecipientMember[];
  /** 운영자 · 지원 보기 · 정지 등 — 로더가 못 거른 것까지 여기서 한 번 더 뺀다. */
  excludedUserIds?: ReadonlySet<string>;
  orgEvent?: OrgEventSetting;
  orgWide?: OrgWideSetting;
  eventPrefs?: ReadonlyMap<string, EventPreference>;
  globalPrefs?: ReadonlyMap<string, GlobalPreference>;
  /** user → 받을 건물(줄이기). 없으면 전체. */
  scopes?: ReadonlyMap<string, ReadonlySet<string>>;
  /** 근무 중(E2): 출근 찍고 퇴근 안 찍은 사람 · 오늘 근무 예정. */
  duty: { clockedIn: ReadonlySet<string>; scheduled: ReadonlySet<string> };
  /** 회사 시간대 기준 지금 분(0~1439). */
  nowMinutes: number;
  /** 지금(epoch ms) — 잠깐 끄기 비교용. 없으면 Date.now(). */
  nowMs?: number;
  /** 푸시 받을 수 있는 사람(구독 · 기기 토큰). 모르면 undefined = 닿는다고 본다. */
  pushReachable?: ReadonlySet<string>;
  /**
   * 근무 외 당번 — 회사가 이 사건에 고른 사람(`notification_off_hours_recipients`). 카탈로그 `offHoursOnCall` 사건에만 쓴다.
   * 없거나 비었으면 어드민 단계. 권한 · 활성은 여기서 다시 거른다(목록에 남은 옛 사람은 조용히 빠진다).
   */
  offHoursRecipients?: readonly string[];
};

export type RecipientEvent = {
  entry: NotificationCatalogEntry;
  actorUserId?: string | null;
  subjectUserIds?: readonly string[];
  audienceUserIds?: readonly string[];
  followerUserIds?: readonly string[];
  buildingId?: string | null;
  /**
   * 건물이 있는 사건인데 건물을 못 찾음(이름이 회사 건물과 안 맞음 · 건물 목록 읽기 실패) — 건물 범위로 줄인 사람은 빼고
   * 범위 제한 없는 사람만 남긴다(못 찾았다고 범위가 풀리지 않게). 건물 없는 사건(공지 등)에는 쓰지 않는다.
   */
  buildingUnknown?: boolean;
  /**
   * 부르는 쪽이 이미 정한 받는 사람(예전 직접 알림 — 참여자 · 근태 관리자 등). 있으면 카탈로그 받는 사람 규칙 대신 이 목록이 후보이고,
   * 엔진은 줄이기만 한다(활성 멤버 · 회사 끔 · 개인 끔 · 요약). 넓히지 않는다.
   */
  recipientUserIds?: readonly string[];
  /**
   * 카탈로그 후보 중 이 사람들만(E5 — 맡은 사람이 있는 넘긴 대화의 새 손님 메시지는 맡은 사람에게만). 권한 규칙은 그대로 거치고,
   * 겹치는 사람이 없으면(맡은 사람이 권한을 잃음 · 나감) 카탈로그 후보 그대로 — 아무도 못 받는 일을 막는다.
   */
  restrictToUserIds?: readonly string[];
  /** 이 사람들은 뺀다(묶음 4-b 새 예약 개인 조건 — 조건에 안 맞는 사람). 넓히지 않고 줄이기만. */
  excludeUserIds?: readonly string[];
};

export type PlannedRecipient = {
  userId: string;
  channels: NotificationChannel[];
  digest: boolean;
  onDuty: boolean;
};

export type UrgentStep = 1 | 2 | 3;

export type RecipientPlan = {
  recipients: PlannedRecipient[];
  /** 회사 · 잠금 판단으로 통째로 막힘. */
  suppressed: boolean;
  inWorkHours: boolean;
  /** B1 실제 울림 단계(카탈로그 · 회사 내리기 반영). */
  osLevel: NotificationOsLevel;
  urgent: {
    step: UrgentStep;
    nextStep: UrgentStep | null;
    /** 지금 단계에서 다음 단계까지 기다릴 분(① 이면 ①→②, ② 면 ②→③). 넘기기 없음이면 null. */
    escalateAfterMinutes: number | null;
    /** 사건 줄에 담는 단계별 분 — ①→② · ②→③. 넘기기 없음이면 둘 다 null. */
    escalationMinutes: number | null;
    escalationMinutesFinal: number | null;
  } | null;
};

/** 회사가 근무 시간 창을 안 정했을 때의 제품 기본(회사 시간대 기준). */
export const DEFAULT_WORK_DAY_START_MINUTES = 9 * 60;
export const DEFAULT_WORK_DAY_END_MINUTES = 18 * 60;

export function inMinuteWindow(now: number, start: number, end: number): boolean {
  if (start === end) return false;
  return start < end ? now >= start && now < end : now >= start || now < end;
}

function holdsAll(tier: OrgTier, caps: readonly Capability[]): boolean {
  return caps.every((c) => tierCan(tier, c));
}
function holdsAny(tier: OrgTier, caps: readonly Capability[]): boolean {
  return caps.some((c) => tierCan(tier, c));
}

function capabilityMatch(member: RecipientMember, anyOf: readonly Capability[], allOf?: readonly Capability[]): boolean {
  return holdsAny(member.tier, anyOf) && (!allOf || holdsAll(member.tier, allOf));
}

function followAllowed(entry: NotificationCatalogEntry, member: RecipientMember): boolean {
  if (!entry.follow) return false;
  return entry.follow.view === "member" || holdsAll(member.tier, entry.follow.view);
}

/**
 * 따라가기 등록 판정(24a §3-3 「등록할 때와 보낼 때 두 번」) — 보낼 때는 `planRecipients` 가 사건마다 다시 본다.
 * eventKey 가 있으면 그 사건의 따라가기 대상 · 볼 권한, null(그 대상의 모든 사건)이면 볼 수 있는 사건이 하나라도 있어야 한다.
 */
export function canFollow(tier: OrgTier, target: FollowTarget, eventKey: string | null): boolean {
  const entries = eventKey === null ? NOTIFICATION_CATALOG : [catalogEntry(eventKey)];
  return entries.some((entry) => entry?.follow?.target === target && followAllowed(entry, { userId: "", tier }));
}

/** 카탈로그 규칙만으로 본 기본 후보(개인 「켬」 · 따라가기 전). */
function baseCandidates(event: RecipientEvent, members: readonly RecipientMember[]): RecipientMember[] {
  const base = catalogCandidates(event, members);
  if (!event.restrictToUserIds) return base;
  const only = new Set(event.restrictToUserIds);
  const narrowed = base.filter((m) => only.has(m.userId));
  return narrowed.length > 0 ? narrowed : base;
}

function catalogCandidates(event: RecipientEvent, members: readonly RecipientMember[]): RecipientMember[] {
  if (event.recipientUserIds) {
    const explicit = new Set(event.recipientUserIds);
    return members.filter((m) => explicit.has(m.userId));
  }
  const r = event.entry.recipients;
  const subjects = new Set(event.subjectUserIds ?? []);
  switch (r.kind) {
    case "capability":
      return members.filter((m) => capabilityMatch(m, r.anyOf, r.allOf));
    case "subject":
      return members.filter((m) => subjects.has(m.userId));
    case "subject_and_capability":
      return members.filter((m) => subjects.has(m.userId) || capabilityMatch(m, r.anyOf, r.allOf));
    case "admin_tier":
      return members.filter((m) => m.tier === "admin");
    case "audience": {
      const audience = new Set(event.audienceUserIds ?? []);
      return members.filter((m) => audience.has(m.userId));
    }
    case "members":
      return [...members];
  }
}

/** 이 사건을 볼 수 있는 사람(3순위 개인 「켬」의 상한) — 따라가기 view 와 같은 기준. */
function mayOptIn(entry: NotificationCatalogEntry, member: RecipientMember, event: RecipientEvent): boolean {
  if (entry.recipients.kind === "subject") return (event.subjectUserIds ?? []).includes(member.userId);
  if (entry.recipients.kind === "audience") return (event.audienceUserIds ?? []).includes(member.userId);
  return baseCandidates(event, [member]).length > 0 || followAllowed(entry, member);
}

/**
 * 근무 외 당번 후보 — 회사가 고른 사람 ∩ 지금 후보(활성 · 건물 · 카탈로그 권한) ∩ 카탈로그 권한(명시 받는 사람 목록이어도 다시 본다).
 * 비면(안 골랐거나 모두 권한을 잃음 · 나감) 후보 중 권한 있는 어드민 단계 → 그래도 없으면 멤버 중 권한 있는 어드민 단계
 * → 그래도 없으면 후보 그대로(아무도 못 받는 일을 막는다 — ③ 이 어드민을 다시 더한다).
 */
function offHoursOnCallPool(
  entry: NotificationCatalogEntry,
  candidates: readonly RecipientMember[],
  members: readonly RecipientMember[],
  chosen: readonly string[] | undefined,
): RecipientMember[] {
  const r = entry.recipients;
  const allowed = (m: RecipientMember) => (r.kind === "capability" ? capabilityMatch(m, r.anyOf, r.allOf) : true);
  if (chosen && chosen.length > 0) {
    const set = new Set(chosen);
    const picked = candidates.filter((m) => set.has(m.userId) && allowed(m));
    if (picked.length > 0) return picked;
  }
  const admins = candidates.filter((m) => m.tier === "admin" && allowed(m));
  if (admins.length > 0) return admins;
  const anyAdmins = members.filter((m) => m.tier === "admin" && allowed(m));
  if (anyAdmins.length > 0) return anyAdmins;
  return [...candidates];
}

export function planRecipients(
  event: RecipientEvent,
  ctx: RecipientContext,
  options: { step?: UrgentStep } = {},
): RecipientPlan {
  const { entry } = event;
  const locked = ctx.orgEvent?.locked ?? entry.locked ?? false;
  const workStart = ctx.orgWide?.workDayStartMinutes ?? DEFAULT_WORK_DAY_START_MINUTES;
  const workEnd = ctx.orgWide?.workDayEndMinutes ?? DEFAULT_WORK_DAY_END_MINUTES;
  const inWorkHours = ctx.duty.clockedIn.size > 0 || inMinuteWindow(ctx.nowMinutes, workStart, workEnd);
  const osLevel = effectiveOsLevel(entry, ctx.orgEvent?.osLevel);
  const nowMs = ctx.nowMs ?? Date.now();
  const empty: RecipientPlan = { recipients: [], suppressed: true, inWorkHours, osLevel, urgent: null };

  if (ctx.orgEvent?.enabled === false && !locked) return empty;

  const excluded = ctx.excludedUserIds ?? new Set<string>();
  const filteredOut = new Set(event.excludeUserIds ?? []);
  const members = ctx.members.filter((m) => !excluded.has(m.userId) && !filteredOut.has(m.userId) && m.userId !== event.actorUserId);

  // 건물별 줄이기 — 줄이 있는 사람만, 그 건물이 아니면 뺀다. 건물이 없는 사건은 줄이지 않는다.
  const inScope = (m: RecipientMember) => {
    if (!entry.buildingScoped) return true;
    const allowed = ctx.scopes?.get(m.userId);
    if (!event.buildingId) return !event.buildingUnknown || !allowed || allowed.size === 0;
    return !allowed || allowed.size === 0 || allowed.has(event.buildingId);
  };

  const prefMode = (userId: string) => ctx.eventPrefs?.get(userId)?.mode ?? ctx.globalPrefs?.get(userId)?.mode ?? null;
  // 3순위는 기본 꺼짐 — 켜기는 그 사건을 직접 켠 것만(전체 줄 「on」으로 한꺼번에 켜지지 않는다). 끔 · 요약은 전체 줄도 그대로 따른다.
  const optedIn = (userId: string) => ctx.eventPrefs?.get(userId)?.mode === "on";

  // 1) 기본 후보
  let candidates: RecipientMember[];
  if (entry.priority === 3) {
    const followers = new Set(event.followerUserIds ?? []);
    // 계약: 3순위 subject · subject_and_capability 줄은 당사자에게 따라가기 · 볼 권한 판정 없이 간다 — 걸리는 건 활성 멤버 ·
    // 처리한 사람 빠짐 · 건물 범위(inScope) · 개인 「받지 않기」뿐. 새 3순위 당사자 줄을 넣으면 이 규칙을 그대로 물려받는다.
    const subjectKind = entry.recipients.kind === "subject" || entry.recipients.kind === "subject_and_capability";
    const subjects = new Set(subjectKind ? (event.subjectUserIds ?? []) : []);
    candidates = members.filter(
      (m) =>
        subjects.has(m.userId) ||
        (followers.has(m.userId) && followAllowed(entry, m)) ||
        (optedIn(m.userId) && mayOptIn(entry, m, event)),
    );
  } else {
    candidates = baseCandidates(event, members);
  }
  candidates = candidates.filter(inScope);
  if (!locked) candidates = candidates.filter((m) => prefMode(m.userId) !== "off");

  // 1-1) 근무 외 당번 — 근무 시간 안에는 아무것도 바꾸지 않는다.
  const onCall = Boolean(entry.offHoursOnCall) && !inWorkHours;
  if (onCall) candidates = offHoursOnCallPool(entry, candidates, members, ctx.offHoursRecipients);

  // 2) 급함 순서
  const offHoursQuiet =
    !onCall && Boolean(entry.urgent || locked) && !inWorkHours && (ctx.orgWide?.offHoursUrgent ?? "digest") !== "push";
  // 잠금 알림이 조용한 시간 · 잠깐 끄기를 뚫는 때 — 근무 시간 안, 또는 근무 외 당번(회사가 그 시간에 받으라고 고른 사람).
  const lockedBreaksQuiet = locked && (inWorkHours || onCall);
  const onDutySet = ctx.duty.clockedIn.size > 0 ? ctx.duty.clockedIn : ctx.duty.scheduled;
  // 근무 중인 사람을 아무도 모름 + 근무 시간 안 → 근무 중 조건을 걸지 않는다(머리말 규칙).
  const nobodyOnDuty = inWorkHours && onDutySet.size === 0;
  const orgChannels = ctx.orgEvent?.channels ?? null;
  const isOnDuty = (m: RecipientMember) => onDutySet.has(m.userId) || ctx.duty.clockedIn.has(m.userId);
  const orgDigest = ctx.orgEvent?.digest === true && orgDigestAllowed(entry, locked);
  const isDigest = (m: RecipientMember) => !locked && (orgDigest || prefMode(m.userId) === "digest");
  // 회사가 이 사건을 「급해요」(푸시 채널)로 두었나 — 회사 줄이 없으면 카탈로그 기본.
  const orgPush = orgChannels ? orgChannels.includes("push") : entry.defaultChannels.includes("push");

  // 푸시 판정 하나 — 채널 계산과 ② 「푸시가 실제로 닿는 사람」 판정(24a §2)이 같은 함수를 쓴다.
  const pushFor = (m: RecipientMember): boolean => {
    const eventPref = ctx.eventPrefs?.get(m.userId);
    const globalPref = ctx.globalPrefs?.get(m.userId);
    const onDuty = isOnDuty(m);
    const style = resolveDeliveryStyle(m.tier, globalPref);
    // 직접 고른 「근무 중에만」(단계 기본이 아님)은 아무도 근무 중이 아니어도 지킨다.
    const dutyOk = onDuty || (nobodyOnDuty && globalPref?.deliveryStyle !== "on_duty");
    // 회사 설정은 기본값이자 상한, 개인이 직접 켠 것만 넘는다(2026-12-14 리드 판정 — 24 §6 2순위 「푸시는 사람이 켬」과 같은 원리).
    // all = 회사 「급함」 · 「보통」 모두 언제든(개인 상향) · on_duty = 「급함」만, 근무 중에만(아래) · important = 「급함」만, 언제든.
    // 회사 「아침 요약」은 어떤 방식이어도 요약에만(아래 isDigest).
    let push = style === "all" ? true : orgPush;
    // 사건별 개인 푸시 「켬」도 개인 상향 — 그 사건 하나를 직접 고른 것, 방식과 별개. 끔은 늘 통한다. 잠금은 끌 수 없다.
    if (eventPref?.push === true) push = true;
    if (eventPref?.push === false && !locked) push = false;
    if (entry.inAppOnly) push = false;
    if (entry.onDutyPushOnly && !dutyOk) push = false;
    if (isDigest(m)) push = false;
    if (offHoursQuiet) push = false;

    const quietStart = globalPref?.quietStartMinutes;
    const quietEnd = globalPref?.quietEndMinutes;
    const inQuiet = quietStart != null && quietEnd != null && inMinuteWindow(ctx.nowMinutes, quietStart, quietEnd);
    if (inQuiet && !lockedBreaksQuiet) push = false;
    const muted = globalPref?.mutedUntilMs != null && globalPref.mutedUntilMs > nowMs;
    if (muted && !lockedBreaksQuiet) push = false;

    if (style === "on_duty" && !dutyOk && !locked) push = false;
    return push;
  };

  let urgent: RecipientPlan["urgent"] = null;

  if (entry.urgent) {
    const first = ctx.orgEvent?.escalationMinutes ?? entry.urgent.escalationMinutes;
    const final = ctx.orgEvent?.escalationMinutesFinal ?? entry.urgent.escalationMinutesFinal ?? first;
    const requested = options.step ?? 1;
    let step: UrgentStep = requested;
    let pool = candidates;
    // 근무 외 당번은 ② 부터 — 고른 사람이 곧 「지금 받을 사람」이다(①의 오늘 근무 예정은 근무 외에 뜻이 없다).
    if (step === 1 && onCall) step = 2;
    if (step === 1) {
      const onDuty = candidates.filter((m) => onDutySet.has(m.userId));
      if (onDuty.length > 0 && !offHoursQuiet) pool = onDuty;
      else step = 2;
    }
    if (step === 3) {
      pool = members.filter((m) => m.tier === "admin");
    } else if (step === 2 && !offHoursQuiet) {
      // 「푸시가 닿는 사람」 = 구독 · 기기 토큰이 있고 + 채널 계산(조용한 시간 · P2 · 개인 끔 · 근무 중만)으로도 푸시가 켜진 사람.
      const reachable = pool.filter((m) => pushFor(m) && (!ctx.pushReachable || ctx.pushReachable.has(m.userId)));
      if (reachable.length === 0) {
        const admins = members.filter((m) => m.tier === "admin" && !pool.some((p) => p.userId === m.userId));
        pool = [...pool, ...admins];
        step = 3;
      }
    }
    candidates = pool;
    const nextStep: UrgentStep | null = offHoursQuiet || step === 3 ? null : ((step + 1) as UrgentStep);
    urgent = nextStep
      ? { step, nextStep, escalateAfterMinutes: step >= 2 ? final : first, escalationMinutes: first, escalationMinutesFinal: final }
      : { step, nextStep, escalateAfterMinutes: null, escalationMinutes: null, escalationMinutesFinal: null };
  }

  // 3) 채널
  const recipients: PlannedRecipient[] = candidates.map((m) => {
    const push = pushFor(m);
    return {
      userId: m.userId,
      channels: push ? ["in_app", "push"] : ["in_app"],
      digest: isDigest(m) || (offHoursQuiet && entry.priority === 1),
      onDuty: isOnDuty(m),
    };
  });

  return { recipients, suppressed: false, inWorkHours, osLevel, urgent };
}
