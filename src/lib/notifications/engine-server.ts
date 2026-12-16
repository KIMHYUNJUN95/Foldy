import "server-only";

/**
 * 받는 사람 계산의 서버 로더(단계 N1) — DB 에서 멤버 · 회사 설정 · 개인 설정 · 건물별 줄이기 · 근무 중 · 푸시 닿음을
 * 읽어 순수 함수 `planRecipients()` 에 넘긴다. 세션 · cookies() · redirect() 에 묶지 않는다(23 §6-1) — 서비스 클라이언트와
 * 회사 id 만 받는다. **회사 id 는 서버가 정한 값만**(세션의 회사 · 서버가 읽은 원본 줄의 organization_id).
 *
 * 모든 읽기에 `.eq("organization_id", …)` — 회사 경계(CLAUDE.md §6).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { OrgTier } from "@/config/capabilities";
import type { Database } from "@/types/database";
import { readOrgLocale } from "@/lib/org-locale";
import { attendanceOperatingDate } from "@/lib/attendance-operating-date";
import {
  effectiveOsLevel,
  type NotificationCatalogEntry,
  type NotificationChannel,
  type NotificationOsLevel,
} from "@/lib/notifications/catalog";
import { minutesOfDayIn, timeToMinutes } from "@/lib/notifications/org-time";
import { withB1ColumnFallback } from "@/lib/notifications/b1-schema-fallback";
import { deviceAcceptsLevel, isDeliveryStyle } from "@/lib/notifications/recipients";
import type {
  EventPreference,
  GlobalPreference,
  OrgEventSetting,
  OrgWideSetting,
  RecipientContext,
} from "@/lib/notifications/recipients";

type Service = SupabaseClient<Database>;

type OrgSettingRow = Pick<
  Database["public"]["Tables"]["notification_org_settings"]["Row"],
  "event_key" | "enabled" | "locked" | "channels" | "escalation_minutes" | "escalation_minutes_final" | "digest" | "reference_time" | "off_hours_urgent" | "work_day_start" | "work_day_end" | "os_level"
>;
type PreferenceRow = Pick<
  Database["public"]["Tables"]["notification_preferences"]["Row"],
  "user_id" | "event_key" | "mode" | "push" | "quiet_start" | "quiet_end" | "push_outside_duty" | "delivery_style" | "muted_until"
>;

export type RecipientRows = {
  candidates: readonly { user_id: string; tier: OrgTier }[];
  orgSettings: readonly OrgSettingRow[];
  preferences: readonly PreferenceRow[];
  scopes: readonly { user_id: string; building_id: string }[];
  clockedInUserIds: readonly string[];
  /** 웹 푸시 구독 · Expo 기기 토큰이 있는 사람(B1: 켜진 기기 · 이 사건 단계를 받는 기기만). */
  pushUserIds: readonly string[];
  nowMinutes: number;
  /** epoch ms — 잠깐 끄기 비교. */
  nowMs?: number;
  /** 근무 외 당번(`offHoursOnCall` 사건만) — 회사가 고른 사람. 없으면 어드민 단계(엔진). */
  offHoursRecipientIds?: readonly string[];
};

const CHANNELS: readonly NotificationChannel[] = ["in_app", "push", "slack"];
const MODES = new Set(["on", "off", "digest"]);

function asMode(value: string | null): "on" | "off" | "digest" | null {
  return value && MODES.has(value) ? (value as "on" | "off" | "digest") : null;
}

/** 읽어 온 줄 → `RecipientContext`(순수 — 시험 대상). 사건 키 줄과 회사 전체('*') 줄을 나눠 담는다. */
export function assembleRecipientContext(entry: NotificationCatalogEntry, rows: RecipientRows): RecipientContext & {
  referenceMinutes: number | null;
} {
  const eventRow = rows.orgSettings.find((r) => r.event_key === entry.key);
  const wideRow = rows.orgSettings.find((r) => r.event_key === "*");

  const orgEvent: OrgEventSetting | undefined = eventRow
    ? {
        enabled: eventRow.enabled,
        locked: eventRow.locked,
        channels: eventRow.channels
          ? (eventRow.channels.filter((c) => (CHANNELS as readonly string[]).includes(c)) as NotificationChannel[])
          : null,
        escalationMinutes: eventRow.escalation_minutes,
        escalationMinutesFinal: eventRow.escalation_minutes_final,
        digest: eventRow.digest,
        osLevel: eventRow.os_level,
      }
    : undefined;
  const orgWide: OrgWideSetting | undefined = wideRow
    ? {
        offHoursUrgent: wideRow.off_hours_urgent === "push" || wideRow.off_hours_urgent === "digest" ? wideRow.off_hours_urgent : null,
        workDayStartMinutes: timeToMinutes(wideRow.work_day_start),
        workDayEndMinutes: timeToMinutes(wideRow.work_day_end),
      }
    : undefined;

  const eventPrefs = new Map<string, EventPreference>();
  const globalPrefs = new Map<string, GlobalPreference>();
  for (const p of rows.preferences) {
    if (p.event_key === entry.key) eventPrefs.set(p.user_id, { mode: asMode(p.mode), push: p.push });
    else if (p.event_key === "*")
      globalPrefs.set(p.user_id, {
        mode: asMode(p.mode),
        quietStartMinutes: timeToMinutes(p.quiet_start),
        quietEndMinutes: timeToMinutes(p.quiet_end),
        pushOutsideDuty: p.push_outside_duty,
        deliveryStyle: isDeliveryStyle(p.delivery_style) ? p.delivery_style : null,
        mutedUntilMs: mutedUntilMs(p.muted_until),
      });
  }

  const scopes = new Map<string, Set<string>>();
  for (const s of rows.scopes) {
    const set = scopes.get(s.user_id) ?? new Set<string>();
    set.add(s.building_id);
    scopes.set(s.user_id, set);
  }

  return {
    members: rows.candidates.map((c) => ({ userId: c.user_id, tier: c.tier })),
    orgEvent,
    orgWide,
    eventPrefs,
    globalPrefs,
    scopes,
    // 오늘 근무 예정(scheduled)은 J3e 근무 조건 · 근무표가 들어오면 채운다 — 지금은 출근 찍은 사람만.
    duty: { clockedIn: new Set(rows.clockedInUserIds), scheduled: new Set<string>() },
    nowMinutes: rows.nowMinutes,
    nowMs: rows.nowMs,
    pushReachable: new Set(rows.pushUserIds),
    offHoursRecipients: rows.offHoursRecipientIds,
    referenceMinutes: timeToMinutes(eventRow?.reference_time ?? null),
  };
}

function mutedUntilMs(value: string | null | undefined): number | null {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/** 이 사건 단계를 받을 켜진 기기가 있는 사람 — 끈 기기 · 「급한 것만」 기기는 여기서 빠진다. */
function reachableUserIds(rows: readonly { user_id: string; level_filter: string | null }[], level: NotificationOsLevel): string[] {
  return rows.filter((r) => deviceAcceptsLevel(r.level_filter, level)).map((r) => r.user_id);
}

type Rows<T> = { data: T[] | null; error: { code?: string; message: string } | null };

type DeviceRow = { user_id: string; level_filter: string | null };

/** 켜진 기기(웹 구독 · 앱 토큰)와 기기별 단계 거르기 값. B1 칸이 아직 없으면(마이그레이션 전) 예전 읽기 = 모든 기기 켜짐 · 전부 받기. */
function deviceRowsWithFallback(
  what: string,
  primary: () => PromiseLike<Rows<DeviceRow>>,
  legacy: () => PromiseLike<Rows<{ user_id: string }>>,
): Promise<Rows<DeviceRow>> {
  return withB1ColumnFallback<Rows<DeviceRow>>(what, primary, async () => {
    const res = await legacy();
    return { data: res.data?.map((r) => ({ user_id: r.user_id, level_filter: null })) ?? null, error: res.error };
  });
}

/**
 * 근무 외 당번 목록(`offHoursOnCall` 사건만 읽는다). 읽기 실패(표가 아직 없는 DB 포함)는 던지지 않고 빈 목록 —
 * 엔진이 어드민 단계로 넘긴다. 직원 호출 푸시가 설정 읽기 하나 때문에 통째로 막히면 안 된다.
 */
async function loadOffHoursRecipientIds(service: Service, organizationId: string, entry: NotificationCatalogEntry): Promise<string[]> {
  if (!entry.offHoursOnCall) return [];
  const res = await service
    .from("notification_off_hours_recipients")
    .select("user_id")
    .eq("organization_id", organizationId)
    .eq("event_key", entry.key);
  if (res.error) {
    console.error("[notifications] off-hours recipients read failed — falling back to admins", res.error.code ?? "unknown");
    return [];
  }
  return (res.data ?? []).map((r) => r.user_id);
}

function rowsOrThrow<T>(res: { data: T[] | null; error: { code?: string; message: string } | null }, what: string): T[] {
  if (res.error) throw new Error(`notification_load_failed:${what}:${res.error.code ?? "unknown"}`);
  return res.data ?? [];
}

/** 한 회사 · 한 사건의 받는 사람 계산 재료를 읽는다. 회사 시간대가 없으면 던진다(기본값 없음 — org-locale). */
export async function loadRecipientContext(
  service: Service,
  organizationId: string,
  entry: NotificationCatalogEntry,
  options: { now?: Date } = {},
): Promise<ReturnType<typeof assembleRecipientContext> & { timezone: string }> {
  const now = options.now ?? new Date();
  const { timezone } = await readOrgLocale(service, organizationId);
  // 「근무 중」은 근태 기록이 operating_date 를 쓸 때와 같은 날짜로 찾는다(근태 운영일 — 지금 도쿄).
  // 지금 시각(조용한 시간 · 근무 시간 판정)만 회사 시간대다.
  const today = await attendanceOperatingDate(organizationId, now);

  const [candidates, orgSettings, preferences, scopes, sessions, webPush, devices, offHoursRecipientIds] = await Promise.all([
    service.rpc("notification_member_candidates", { p_organization_id: organizationId }),
    withB1ColumnFallback<Rows<OrgSettingRow>>(
      "org_settings",
      () =>
        service
          .from("notification_org_settings")
          .select(
            "event_key, enabled, locked, channels, escalation_minutes, escalation_minutes_final, digest, reference_time, off_hours_urgent, work_day_start, work_day_end, os_level",
          )
          .eq("organization_id", organizationId)
          .in("event_key", [entry.key, "*"]),
      async () => {
        const res = await service
          .from("notification_org_settings")
          .select(
            "event_key, enabled, locked, channels, escalation_minutes, escalation_minutes_final, digest, reference_time, off_hours_urgent, work_day_start, work_day_end",
          )
          .eq("organization_id", organizationId)
          .in("event_key", [entry.key, "*"]);
        return { data: res.data?.map((r) => ({ ...r, os_level: null })) ?? null, error: res.error };
      },
    ),
    withB1ColumnFallback<Rows<PreferenceRow>>(
      "preferences",
      () =>
        service
          .from("notification_preferences")
          .select("user_id, event_key, mode, push, quiet_start, quiet_end, push_outside_duty, delivery_style, muted_until")
          .eq("organization_id", organizationId)
          .in("event_key", [entry.key, "*"]),
      async () => {
        const res = await service
          .from("notification_preferences")
          .select("user_id, event_key, mode, push, quiet_start, quiet_end, push_outside_duty, delivery_style")
          .eq("organization_id", organizationId)
          .in("event_key", [entry.key, "*"]);
        return { data: res.data?.map((r) => ({ ...r, muted_until: null })) ?? null, error: res.error };
      },
    ),
    entry.buildingScoped
      ? service
          .from("notification_scopes")
          .select("user_id, building_id")
          .eq("organization_id", organizationId)
          .eq("event_key", entry.key)
      : Promise.resolve({ data: [] as { user_id: string; building_id: string }[], error: null }),
    service
      .from("attendance_sessions")
      .select("user_id")
      .eq("organization_id", organizationId)
      .eq("status", "open")
      .eq("operating_date", today),
    deviceRowsWithFallback(
      "push_subscriptions",
      () => service.from("push_subscriptions").select("user_id, level_filter").eq("organization_id", organizationId).eq("enabled", true),
      () => service.from("push_subscriptions").select("user_id").eq("organization_id", organizationId),
    ),
    deviceRowsWithFallback(
      "device_push_tokens",
      () => service.from("device_push_tokens").select("user_id, level_filter").eq("organization_id", organizationId).eq("enabled", true),
      () => service.from("device_push_tokens").select("user_id").eq("organization_id", organizationId),
    ),
    loadOffHoursRecipientIds(service, organizationId, entry),
  ]);
  const orgSettingRows = rowsOrThrow(orgSettings, "org_settings");
  const level = effectiveOsLevel(entry, orgSettingRows.find((r) => r.event_key === entry.key)?.os_level);

  const rows: RecipientRows = {
    candidates: rowsOrThrow(candidates, "candidates"),
    orgSettings: orgSettingRows,
    preferences: rowsOrThrow(preferences, "preferences"),
    scopes: rowsOrThrow(scopes, "scopes"),
    clockedInUserIds: rowsOrThrow(sessions, "duty").map((r) => r.user_id),
    pushUserIds: [
      ...reachableUserIds(rowsOrThrow(webPush, "push_subscriptions"), level),
      ...reachableUserIds(rowsOrThrow(devices, "device_push_tokens"), level),
    ],
    nowMinutes: minutesOfDayIn(timezone, now),
    nowMs: now.getTime(),
    offHoursRecipientIds,
  };
  return { ...assembleRecipientContext(entry, rows), timezone };
}

export type LoadedRecipientContext = Awaited<ReturnType<typeof loadRecipientContext>>;

/** 회사 전체 · 사건 하나의 「기준 시각」(예: 퇴근 미등록 18:30) — 회사 설정이 없으면 null(호출하는 쪽이 제품 기본값을 쓴다). */
export async function loadEventReferenceMinutes(
  service: Service,
  organizationId: string,
  eventKey: string,
): Promise<number | null> {
  const res = await service
    .from("notification_org_settings")
    .select("reference_time")
    .eq("organization_id", organizationId)
    .eq("event_key", eventKey)
    .maybeSingle();
  if (res.error) throw new Error(`notification_load_failed:reference_time:${res.error.code ?? "unknown"}`);
  return timeToMinutes(res.data?.reference_time ?? null);
}

/**
 * 푸시 대기열에 넣을 채널 — 켜진 웹 구독이 있으면 push, 켜진 기기 토큰이 있으면 expo. 없으면 넣지 않는다(앱 안만).
 * B1: 이 사건 단계(`level`)를 받지 않는 기기(「급한 것만」)는 셈하지 않는다. 보내기(web-push-sender)도 기기마다 다시 거른다.
 */
export async function loadPushChannels(
  service: Service,
  organizationId: string,
  userIds: readonly string[],
  level: NotificationOsLevel = "normal",
): Promise<Map<string, ("push" | "expo")[]>> {
  const out = new Map<string, ("push" | "expo")[]>();
  if (userIds.length === 0) return out;
  const [web, devices] = await Promise.all([
    deviceRowsWithFallback(
      "push_subscriptions",
      () =>
        service
          .from("push_subscriptions")
          .select("user_id, level_filter")
          .eq("organization_id", organizationId)
          .eq("enabled", true)
          .in("user_id", [...userIds]),
      () => service.from("push_subscriptions").select("user_id").eq("organization_id", organizationId).in("user_id", [...userIds]),
    ),
    deviceRowsWithFallback(
      "device_push_tokens",
      () =>
        service
          .from("device_push_tokens")
          .select("user_id, level_filter")
          .eq("organization_id", organizationId)
          .eq("enabled", true)
          .in("user_id", [...userIds]),
      () => service.from("device_push_tokens").select("user_id").eq("organization_id", organizationId).in("user_id", [...userIds]),
    ),
  ]);
  for (const id of reachableUserIds(rowsOrThrow(web, "push_subscriptions"), level))
    out.set(id, [...new Set([...(out.get(id) ?? []), "push" as const])]);
  for (const id of reachableUserIds(rowsOrThrow(devices, "device_push_tokens"), level))
    out.set(id, [...new Set([...(out.get(id) ?? []), "expo" as const])]);
  return out;
}
