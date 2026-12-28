import type { ChannelConditions } from "@/lib/notification-channels/model";
import type { ReservationChannel } from "@/lib/notifications/settings-model";

/**
 * 설정 › 연결 「알림 채널」 화면 규칙(0-I ①) — PC 패널 · 모바일 화면이 같이 쓰는 순수 계산.
 * 화면은 여기 결과를 그리기만 한다(이름 · 요약 · 조건 줄 ↔ 저장 값). 서버 검사는 액션이 다시 한다.
 */

type SubscriptionLike = { eventKey: string; buildingIds: readonly string[]; locale: string | null; conditions: ChannelConditions };
type EventOptionLike = { key: string; buildingScoped: boolean };
type EventGroupLike = { events: readonly EventOptionLike[] };

/** 채널 이름에 쓰는 낱말 — 미리 있는 자리(운영 알림 · 업무일지 · 자동화 알림)의 이름과 「이름 없는 채널」. */
export type ChannelNameCopy = {
  ops: string;
  daily: string;
  automation: string;
  automationNames: Readonly<Record<string, string>>;
  unnamed: string;
};

/** 연결 화면 사전에서 채널 이름 낱말만 뽑는다(서버 · 클라이언트 공용). */
export function channelNameCopy(copy: {
  slackOps: string;
  slackDaily: string;
  slackAutomation: string;
  slackAutomationNames: Readonly<Record<string, string>>;
  channels: { unnamed: string };
}): ChannelNameCopy {
  return { automation: copy.slackAutomation, automationNames: copy.slackAutomationNames, daily: copy.slackDaily, ops: copy.slackOps, unnamed: copy.channels.unnamed };
}

const SLOT_KEY = /^(ops_alert|daily_report|automation\..+)$/;

/** 미리 있는 자리 이름(보는 사람 언어) — 모르는 자리는 null. 안쪽 키(`ops_alert` · `automation.ch_…`)는 화면에 내지 않는다. */
export function slotName(providerRef: string, names: ChannelNameCopy): string | null {
  if (providerRef === "ops_alert") return names.ops;
  if (providerRef === "daily_report") return names.daily;
  if (!providerRef.startsWith("automation.")) return null;
  const key = providerRef.slice("automation.".length).toLowerCase();
  return Object.hasOwn(names.automationNames, key) ? `${names.automation} · ${names.automationNames[key]}` : null;
}

/**
 * 채널 이름 — 제공자 채널 이름을 알면 `#이름`, 회사가 붙인 이름이 있으면 그 이름, 미리 있는 자리면 그 자리 이름, 아니면 「이름 없는 채널」.
 * 서버는 붙인 이름이 없을 때 자리 키를 대신 넣어 보내므로, 자리 키처럼 생긴 이름은 이름으로 치지 않는다.
 */
export function channelLabel(channel: { displayName?: string | null; channelName: string | null; providerRef: string }, names: ChannelNameCopy): string {
  if (channel.channelName) return `#${channel.channelName}`;
  const given = channel.displayName?.trim() ?? "";
  if (given && given !== channel.providerRef && !SLOT_KEY.test(given)) return given;
  return slotName(channel.providerRef, names) ?? names.unnamed;
}

/** 오류 코드 → 문구. 모르는 코드는 「저장하지 못함」. 같은 채널을 또 추가하면(`already_added` · 옛 `exists`) 「이미 추가된 채널」. */
export function channelErrorText(errors: Readonly<Record<string, string>>, code: string): string {
  const key = code === "exists" ? "already_added" : code;
  return (Object.hasOwn(errors, key) ? errors[key] : undefined) ?? errors.save_failed;
}

/** 「채널 추가」 추천 묶음 — 알림이 하나도 없는 묶음은 숨긴다(꺼진 기능만 든 묶음). 처음 고른 값 = 알림이 있는 첫 묶음, 없으면 고르지 않음. */
export function usableBundles<T extends { eventKeys: readonly string[] }>(bundles: readonly T[]): T[] {
  return bundles.filter((bundle) => bundle.eventKeys.length > 0);
}

/** 켜진 알림 수 — 지금 이 회사가 채널에 걸 수 있는 사건만 센다(꺼진 기능의 옛 구독은 세지 않는다). */
export function enabledEventCount(subscriptions: readonly { eventKey: string }[], groups: readonly EventGroupLike[]): number {
  const known = new Set(groups.flatMap((group) => group.events.map((event) => event.key)));
  return subscriptions.filter((subscription) => known.has(subscription.eventKey)).length;
}

/** 묶음 한 줄 요약 재료 — 켜진 수와 그 이름(목록 순서). */
export function groupSummary(events: readonly { key: string }[], enabled: ReadonlySet<string>, titles: Readonly<Record<string, string>>): { count: number; names: string[] } {
  const on = events.filter((event) => enabled.has(event.key));
  // 이름을 모르는 알림은 요약에 넣지 않는다(안쪽 키를 화면에 내지 않는다) — 수에는 센다.
  return { count: on.length, names: on.map((event) => titles[event.key]).filter((title): title is string => Boolean(title)) };
}

// ── 조건 줄 ───────────────────────────────────────────────────────────────

export const CONDITION_FIELDS = ["channels", "minNights", "maxNights", "minAmount", "maxAmount"] as const;
export type ConditionField = (typeof CONDITION_FIELDS)[number];
/** 편집 중인 조건 한 줄. 숫자 칸은 입력 중 글자를 그대로 든다. */
export type ConditionRow = { field: ConditionField; channels: ReservationChannel[]; value: string };

export function conditionRowsOf(conditions: ChannelConditions): ConditionRow[] {
  const rows: ConditionRow[] = [];
  if (conditions.channels && conditions.channels.length > 0) rows.push({ field: "channels", channels: [...conditions.channels], value: "" });
  for (const field of ["minNights", "maxNights", "minAmount", "maxAmount"] as const) {
    const value = conditions[field];
    if (typeof value === "number") rows.push({ field, channels: [], value: String(value) });
  }
  return rows;
}

/** 아직 줄이 없는 항목 — 한 항목은 한 줄만(모든 조건이 「그리고」라 같은 항목 두 줄은 뜻이 없다). */
export function unusedConditionFields(rows: readonly ConditionRow[]): ConditionField[] {
  const used = new Set(rows.map((row) => row.field));
  return CONDITION_FIELDS.filter((field) => !used.has(field));
}

/**
 * 편집 줄 → 저장 값. 틀린 줄이 있으면 null(저장 단추를 막는다).
 * 빈 예약 채널 줄 · 빈 숫자 = 틀림(지우려면 줄을 지운다). 이상 > 이하 도 틀림.
 */
export function conditionsOfRows(rows: readonly ConditionRow[], limits: { maxNights: number; maxAmount: number }): ChannelConditions | null {
  const out: ChannelConditions = {};
  for (const row of rows) {
    if (row.field in out) return null;
    if (row.field === "channels") {
      if (row.channels.length === 0) return null;
      out.channels = [...row.channels];
      continue;
    }
    if (!/^\d{1,13}$/.test(row.value.trim())) return null;
    const value = Number(row.value.trim());
    const nights = row.field === "minNights" || row.field === "maxNights";
    if (!Number.isSafeInteger(value) || value < (nights ? 1 : 0) || value > (nights ? limits.maxNights : limits.maxAmount)) return null;
    out[row.field] = value;
  }
  if (out.minNights !== undefined && out.maxNights !== undefined && out.minNights > out.maxNights) return null;
  if (out.minAmount !== undefined && out.maxAmount !== undefined && out.minAmount > out.maxAmount) return null;
  return out;
}

export type ConditionSummaryCopy = {
  sources: Readonly<Record<ReservationChannel, string>>;
  minNights: string;
  maxNights: string;
  minAmount: string;
  maxAmount: string;
};

/** 조건마다 낱말 하나(「Airbnb」 · 「3박 이상」 · 「금액 이상」) — 개수 = 조건 수. */
export function conditionParts(conditions: ChannelConditions, copy: ConditionSummaryCopy, money: (amount: number) => string): string[] {
  const parts: string[] = [];
  if (conditions.channels && conditions.channels.length > 0) parts.push(conditions.channels.map((channel) => copy.sources[channel]).join(", "));
  if (conditions.minNights !== undefined) parts.push(copy.minNights.replace("{n}", String(conditions.minNights)));
  if (conditions.maxNights !== undefined) parts.push(copy.maxNights.replace("{n}", String(conditions.maxNights)));
  if (conditions.minAmount !== undefined) parts.push(copy.minAmount.replace("{amount}", money(conditions.minAmount)));
  if (conditions.maxAmount !== undefined) parts.push(copy.maxAmount.replace("{amount}", money(conditions.maxAmount)));
  return parts;
}

// ── 채널 단위 값(건물 범위 · 발송 언어) ─────────────────────────────────────────
// 저장은 구독마다지만 화면은 채널 한 값으로 보여 준다 — 구독들이 같은 값이면 그 값, 다르면 「섞임」.

function sameSet(a: readonly string[], b: readonly string[]) {
  return a.length === b.length && [...a].sort().join("|") === [...b].sort().join("|");
}

/** 건물 사건 구독들의 공통 범위. 구독이 없으면 전체([]). */
export function commonBuildingScope(subscriptions: readonly SubscriptionLike[], scopedKeys: ReadonlySet<string>): { mixed: boolean; ids: string[] } {
  const scoped = subscriptions.filter((subscription) => scopedKeys.has(subscription.eventKey));
  if (scoped.length === 0) return { mixed: false, ids: [] };
  const first = scoped[0].buildingIds;
  return scoped.every((subscription) => sameSet(subscription.buildingIds, first)) ? { mixed: false, ids: [...first] } : { mixed: true, ids: [] };
}

/** 구독들의 공통 언어(null = 회사 기본 언어). */
export function commonLocale(subscriptions: readonly SubscriptionLike[]): { mixed: boolean; locale: string | null } {
  if (subscriptions.length === 0) return { mixed: false, locale: null };
  const first = subscriptions[0].locale;
  return subscriptions.every((subscription) => subscription.locale === first) ? { mixed: false, locale: first } : { mixed: true, locale: null };
}

/** 「채널 추가」에서 Slack 채널 하나에 쓰는 자리 이름 — 채널 id 로 정해져 같은 채널을 두 번 올리면 같은 자리가 된다. */
export function slackSlotForChannel(slackChannelId: string): string | null {
  return /^[A-Z0-9]{1,32}$/.test(slackChannelId) ? `automation.ch_${slackChannelId.toLowerCase()}` : null;
}

/** 구독 묶음을 비교용 한 줄로 — 순서와 상관없이 같은 내용이면 같은 값. */
function subsKey(subscriptions: readonly SubscriptionLike[]): string {
  return JSON.stringify(
    subscriptions
      .map((sub) => sub as SubscriptionLike & { conditions?: unknown; scopeLost?: boolean })
      .map((sub) => [sub.eventKey, [...sub.buildingIds].sort(), sub.locale ?? null, sub.scopeLost ?? false, sub.conditions ?? null])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
  );
}

/**
 * 채널 상세가 서버에서 새 구독 값을 받았을 때 화면 값을 어떻게 할지(2026-12-25 「받을 알림」이 옛 값으로 남던 문제).
 * - same: 내용이 같다 — 그대로.
 * - skip: 저장이 줄에 남아 있다 — 이 값은 버린다(마지막 저장이 끝나면 다시 읽은 값이 또 온다). 화면에서 고친 값을 덮지 않게.
 * - apply: 저장 중이 아니고 내용이 바뀌었다 — 화면 값을 서버 값으로 바꾼다.
 */
export function serverSubsSync(seen: readonly SubscriptionLike[], incoming: readonly SubscriptionLike[], busy: number): "same" | "skip" | "apply" {
  if (subsKey(seen) === subsKey(incoming)) return "same";
  return busy > 0 ? "skip" : "apply";
}
