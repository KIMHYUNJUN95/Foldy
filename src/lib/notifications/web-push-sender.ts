import "server-only";

/**
 * 웹 푸시 보내는 쪽(단계 N2, 문서 24 §8) — 보내기 크론의 `push` 칸에 꽂힌다.
 *
 * - 배달 줄은 사람 기준(알림 하나 × 사람 하나)이라 그 사람의 이 회사 구독 **전부**에 보낸다. 결과 합치기(`combinePushOutcomes`):
 *   하나라도 성공 → 성공 / 아니면 하나라도 일시 실패(429 · 5xx · 네트워크) → 다시 시도 / 아니면 영구 실패.
 *   일부 성공이면 다시 보내지 않는다(이미 받은 기기에 두 번 울리지 않게 — 일시 실패 기기는 그 한 건을 놓친다).
 * - 404 · 410 = 구독이 사라짐 → 그 구독 줄을 지운다(회사 id 같이). 다른 4xx(VAPID 키 불일치 등)는 지우지 않는다.
 * - 글은 서버에서 받는 사람 언어로 만든다. 잠금 화면에 보이므로 **본문은 정해진 종류만** — 그 밖은 제목 + 「열어서 보기」.
 *   손님 이름 · 전화 · 메시지 본문 · 금액은 어떤 종류에도 싣지 않는다.
 * - B1(24b): 끈 기기 · 「급한 것만」 기기 거르기, 단계(level)별 silent · requireInteraction, 미리보기 수준(회사 · 개인 중 더 숨기는 쪽),
 *   앱 아이콘 숫자(badge — 받는 사람이 끄지 않았으면 안 읽은 수), 버튼(actions)을 싣는다. 배지만 바꾸는 조용한 웹 푸시는 없다
 *   (브라우저가 푸시마다 알림을 보이라고 함 — userVisibleOnly) → 닫힌 기기 숫자는 다음 푸시 · 앱 열 때 맞춰진다.
 * - VAPID 값(`NEXT_PUBLIC_VAPID_PUBLIC_KEY` · `VAPID_PRIVATE_KEY` · `VAPID_SUBJECT`)이 하나라도 없으면 null —
 *   크론은 지금처럼 `push_sender_not_configured` 영구 실패로 닫는다.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import webpush from "web-push";
import { hiddenNotificationSourceTypes } from "@/config/features";
import { notificationBuildingsFor } from "@/lib/buildings/catalog";
import { tryReadOrganizationFeatures } from "@/lib/features";
import { getDictionary, resolveLocale, type Locale } from "@/lib/i18n";
import {
  actionsForLevel,
  catalogEntry,
  isNotificationOsLevel,
  type NotificationAction,
  type NotificationOsLevel,
} from "@/lib/notifications/catalog";
import type { DeliverySender, SendResult } from "@/lib/notifications/dispatch";
import { EMPTY_NOTIFICATION_BUILDINGS, getNotificationDisplay, type NotificationBuildings } from "@/lib/notifications/display";
import { isMissingColumnError, withB1ColumnFallback } from "@/lib/notifications/b1-schema-fallback";
import { DEFAULT_PREVIEW_LEVEL, effectivePreviewLevel, type PreviewLevel } from "@/lib/notifications/native-settings";
import { countUnreadNotifications } from "@/lib/notifications/queries";
import { deviceAcceptsLevel } from "@/lib/notifications/recipients";
import { isAttendanceNotificationPayload, PUSH_SUBSCRIPTIONS_PER_USER, type NotificationRow } from "@/lib/notifications/types";
import type { Database } from "@/types/database";

type Service = SupabaseClient<Database>;

export type VapidConfig = { publicKey: string; privateKey: string; subject: string };

export function readVapidConfig(env: Record<string, string | undefined> = process.env): VapidConfig | null {
  const publicKey = env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim();
  const privateKey = env.VAPID_PRIVATE_KEY?.trim();
  const subject = env.VAPID_SUBJECT?.trim();
  if (!publicKey || !privateKey || !subject) return null;
  return { publicKey, privateKey, subject };
}

export type PushMessage = {
  title: string;
  body: string;
  url: string;
  tag: string;
  /** B1 울림 단계 — sw.js 가 silent(quiet) · requireInteraction · renotify(urgent)로 바꾼다. */
  level: NotificationOsLevel;
  /** 앱 아이콘 숫자(안 읽은 수). null = 끔(개인 badge_count 'off') 또는 셀 수 없음 — sw.js 는 건드리지 않는다. */
  badge: number | null;
  /** 받는 사람 언어로 만든 버튼(Chrome · Edge 만 보임). ack 는 사건 키, read 는 알림 id 로 서버를 부른다. */
  actions: { action: NotificationAction; title: string }[];
  notificationId: string;
  incidentKey: string | null;
};

export type PushMessageOptions = {
  previewLevel?: PreviewLevel;
  badge?: number | null;
};

/** 「safe」에서 잠금 화면에 본문을 보여도 되는 종류 — 건물 · 방 · 고정 문구만 들어간다. */
function bodyAllowed(row: Pick<NotificationRow, "type" | "payload">): boolean {
  if (row.type === "maintenance_urgent") return true;
  if (row.type === "checkin_staff_call" || row.type === "checkin_call_missed" || row.type === "checkin_staff_check") return true;
  if (row.type !== "attendance_activity" || !isAttendanceNotificationPayload(row.payload)) return false;
  // 본인에게 가는 고정 문구(이름 없음)만 — 관리자용 이상 근무는 직원 이름이 들어가 싣지 않는다.
  return row.payload.event === "open_session_reminder" || (row.payload.event === "abnormal_session" && row.payload.audience === "self");
}

/** 「full」에서도 본문을 싣지 않는 종류 — 금액 · 재류카드 · 직원 서류(24 §7, 24b §1-8). */
const NEVER_BODY_TYPES: ReadonlySet<NotificationRow["type"]> = new Set([
  "payroll_activity",
  "id_document_expiring",
  "staff_document_activity",
]);

function previewBodyAllowed(row: Pick<NotificationRow, "type" | "payload">, level: PreviewLevel): boolean {
  if (level === "title_only") return false;
  if (level === "full") return !NEVER_BODY_TYPES.has(row.type);
  return bodyAllowed(row);
}

/**
 * 알림 줄의 단계 — 보낼 때 엔진이 실은 값(회사 내리기 반영), 없으면(B1 전 줄) 카탈로그 기본, 그것도 없으면 「바로」
 * (B1 전과 같은 울림 — 푸시 urgency high · 소리 있음 · 남기지 않음).
 */
export function pushLevelFor(row: Pick<NotificationRow, "payload">): NotificationOsLevel {
  const payload = (row.payload ?? {}) as Record<string, unknown>;
  if (isNotificationOsLevel(payload.osLevel)) return payload.osLevel;
  const entry = typeof payload.eventKey === "string" ? catalogEntry(payload.eventKey) : undefined;
  return entry?.osLevel ?? "immediate";
}

/** 같은 출처 경로만 — `/x` 는 되고 `//x` · `https://…` · 빈 값은 `/` 로. */
export function safePushUrl(href: string | null | undefined): string {
  if (typeof href !== "string" || !href.startsWith("/") || href.startsWith("//") || href.startsWith("/\\")) return "/";
  return href;
}

export function buildPushMessage(
  row: Pick<NotificationRow, "id" | "type" | "payload" | "href">,
  locale: Locale,
  buildings: NotificationBuildings = EMPTY_NOTIFICATION_BUILDINGS,
  options: PushMessageOptions = {},
): PushMessage {
  const display = getNotificationDisplay(row, locale, buildings);
  const copy = getDictionary(locale).mobile.notifications;
  const payload = (row.payload ?? {}) as Record<string, unknown>;
  const incidentKey = typeof payload.incidentKey === "string" && payload.incidentKey ? payload.incidentKey : null;
  const level = pushLevelFor(row);
  const entry = typeof payload.eventKey === "string" ? catalogEntry(payload.eventKey) : undefined;
  const titles: Record<NotificationAction, string> = {
    ack: copy.pushActionAck,
    open: copy.pushActionOpen,
    read: copy.pushActionRead,
  };
  // 「확인」은 열린 사건이 있을 때만(넘기기를 멈추는 버튼) — 사건 키가 없으면 뺀다.
  const actions = (entry ? actionsForLevel(entry, level) : [])
    .filter((a) => a !== "ack" || incidentKey)
    .map((action) => ({ action, title: titles[action] }));
  return {
    title: display.title,
    body: previewBodyAllowed(row, options.previewLevel ?? DEFAULT_PREVIEW_LEVEL) ? display.body : copy.fallbackBody,
    url: safePushUrl(row.href),
    tag: incidentKey || row.id,
    level,
    badge: options.badge ?? null,
    actions,
    notificationId: row.id,
    incidentKey,
  };
}

/**
 * 받는 사람의 미리보기 · 배지 설정(회사 '*' 줄 + 개인 '*' 줄). 보내기는 막지 않는다.
 * - 회사 줄이든 개인 줄이든 읽기 실패 → 미리보기 title_only(가장 숨기는 쪽, fail-closed — 잠금 · 개인 선택을 모른 채 더 보이지 않게).
 * - B1 칸이 아직 없음(마이그레이션 전 배포) → 예전 동작(safe · 배지 셈). 실패가 아니라 「설정이 아직 없음」이다.
 */
export async function loadRecipientPushPrefs(
  service: Service,
  organizationId: string,
  userId: string,
): Promise<{ previewLevel: PreviewLevel; badgeOn: boolean }> {
  const [org, pref] = await Promise.all([
    service
      .from("notification_org_settings")
      .select("preview_level, preview_locked")
      .eq("organization_id", organizationId)
      .eq("event_key", "*")
      .maybeSingle(),
    service
      .from("notification_preferences")
      .select("preview_level, badge_count")
      .eq("organization_id", organizationId)
      .eq("user_id", userId)
      .eq("event_key", "*")
      .maybeSingle(),
  ]);
  if (isMissingColumnError(org.error) || isMissingColumnError(pref.error)) {
    return { previewLevel: DEFAULT_PREVIEW_LEVEL, badgeOn: true };
  }
  if (org.error || pref.error) {
    console.error("[notifications/push] prefs read failed", { code: org.error?.code ?? pref.error?.code ?? "unknown" });
    return { previewLevel: "title_only", badgeOn: !pref.error && pref.data?.badge_count !== "off" };
  }
  return {
    previewLevel: effectivePreviewLevel(org.data?.preview_level, org.data?.preview_locked, pref.data?.preview_level),
    badgeOn: pref.data?.badge_count !== "off",
  };
}

/**
 * 앱 아이콘 숫자 = 종 배지와 같은 값(꺼진 기능의 옛 알림 빼고 안 읽은 수, B-6).
 * 안 읽은 수 · 회사 기능 목록 중 하나라도 못 읽으면 null(이번 푸시는 배지를 건드리지 않음 — 틀린 숫자보다 낫다).
 */
export async function countBadgeForUser(service: Service, organizationId: string, userId: string): Promise<number | null> {
  try {
    const features = await tryReadOrganizationFeatures(service, organizationId);
    if (!features.ok) return null;
    const excludeSourceTypes = hiddenNotificationSourceTypes({ enabledFeatures: features.features });
    return await countUnreadNotifications(service, { userId, organizationId, excludeSourceTypes });
  } catch {
    return null;
  }
}

const WEB_PUSH_URGENCY: Record<NotificationOsLevel, webpush.RequestOptions["urgency"]> = {
  urgent: "high",
  immediate: "high",
  normal: "normal",
  quiet: "low",
};

export type PushOutcome = "sent" | "gone" | "transient" | "rejected";

/** 상태 코드 없이 오는 일시적 네트워크 오류 — 이것만 다시 시도. 그 밖의 코드 없는 오류(잘못된 키 · 설정)는 다시 해도 같다. */
const TRANSIENT_NETWORK_CODES = new Set([
  "ECONNRESET",
  "ETIMEDOUT",
  "ESOCKETTIMEDOUT",
  "ENOTFOUND",
  "EAI_AGAIN",
  "ECONNREFUSED",
  "ECONNABORTED",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "EPIPE",
]);

export function classifyPushError(error: unknown): Exclude<PushOutcome, "sent"> {
  const e = (error ?? {}) as { statusCode?: unknown; code?: unknown };
  const status = typeof e.statusCode === "number" ? e.statusCode : null;
  if (status === 404 || status === 410) return "gone";
  if (status === 429 || (status !== null && status >= 500)) return "transient";
  if (status === null && typeof e.code === "string" && TRANSIENT_NETWORK_CODES.has(e.code)) return "transient";
  return "rejected";
}

export function combinePushOutcomes(outcomes: readonly PushOutcome[]): SendResult {
  if (outcomes.length === 0) return { ok: false, error: "push_no_subscription", permanent: true };
  if (outcomes.includes("sent")) return { ok: true };
  if (outcomes.includes("transient")) return { ok: false, error: "push_transient", permanent: false };
  if (outcomes.every((o) => o === "gone")) return { ok: false, error: "push_subscription_gone", permanent: true };
  return { ok: false, error: "push_rejected", permanent: true };
}

type SubscriptionRow = Pick<Database["public"]["Tables"]["push_subscriptions"]["Row"], "id" | "endpoint" | "p256dh" | "auth" | "level_filter">;

export type WebPushSenderDeps = {
  config?: VapidConfig | null;
  send?: (subscription: { endpoint: string; keys: { p256dh: string; auth: string } }, payload: string, options: webpush.RequestOptions) => Promise<unknown>;
  loadBuildings?: (organizationId: string, locale: Locale) => Promise<NotificationBuildings>;
  countBadge?: (service: Service, organizationId: string, userId: string) => Promise<number | null>;
};

const PUSH_TTL_SECONDS = 60 * 60;
/** 푸시 서비스 한 곳이 느려도 크론 한 틱(시간 예산 40초, dispatch.ts)을 다 먹지 않게. */
const PUSH_TIMEOUT_MS = 10_000;

export function createWebPushSender(deps: WebPushSenderDeps = {}): DeliverySender | null {
  const config = deps.config === undefined ? readVapidConfig() : deps.config;
  if (!config) return null;
  const send = deps.send ?? ((subscription, payload, options) => webpush.sendNotification(subscription, payload, options));
  const loadBuildings = deps.loadBuildings ?? notificationBuildingsFor;
  const countBadge = deps.countBadge ?? countBadgeForUser;
  const vapidDetails = { subject: config.subject, publicKey: config.publicKey, privateKey: config.privateKey };

  return async (delivery, service: Service) => {
    const orgId = delivery.organization_id;
    const note = await service
      .from("notifications")
      .select("id, type, payload, href, recipient_user_id")
      .eq("organization_id", orgId)
      .eq("id", delivery.notification_id)
      .maybeSingle();
    if (note.error) return { ok: false, error: `push_notification_read_failed:${note.error.code ?? "unknown"}`, permanent: false };
    if (!note.data) return { ok: false, error: "push_notification_missing", permanent: true };

    const subs = await withB1ColumnFallback<{ data: SubscriptionRow[] | null; error: { code?: string } | null }>(
      "push_subscriptions",
      () =>
        service
          .from("push_subscriptions")
          .select("id, endpoint, p256dh, auth, level_filter")
          .eq("organization_id", orgId)
          .eq("user_id", delivery.recipient_user_id)
          .eq("enabled", true)
          .order("updated_at", { ascending: false })
          .limit(PUSH_SUBSCRIPTIONS_PER_USER),
      async () => {
        const res = await service
          .from("push_subscriptions")
          .select("id, endpoint, p256dh, auth")
          .eq("organization_id", orgId)
          .eq("user_id", delivery.recipient_user_id)
          .order("updated_at", { ascending: false })
          .limit(PUSH_SUBSCRIPTIONS_PER_USER);
        return { data: res.data?.map((r) => ({ ...r, level_filter: null })) ?? null, error: res.error };
      },
    );
    if (subs.error) return { ok: false, error: `push_subscription_read_failed:${subs.error.code ?? "unknown"}`, permanent: false };
    const level = pushLevelFor(note.data);
    // B1 기기별 — 끈 기기는 위에서, 「급한 것만」 기기는 여기서 뺀다(대기열에 넣은 뒤 바꿨을 수 있어 보낼 때 다시 본다).
    const subscriptions = (subs.data ?? []).filter((s) => deviceAcceptsLevel(s.level_filter, level));
    if (subscriptions.length === 0) return combinePushOutcomes([]);

    const profile = await service.from("profiles").select("preferred_language").eq("id", delivery.recipient_user_id).maybeSingle();
    const locale = resolveLocale(profile.data?.preferred_language ?? null);
    const [buildings, prefs] = await Promise.all([
      loadBuildings(orgId, locale).catch(() => EMPTY_NOTIFICATION_BUILDINGS),
      loadRecipientPushPrefs(service, orgId, delivery.recipient_user_id),
    ]);
    // 숫자를 끈 사람은 0(아이콘 숫자 지우기) — 예전에 붙은 숫자가 남지 않게.
    const badge = prefs.badgeOn ? await countBadge(service, orgId, delivery.recipient_user_id) : 0;
    const message = buildPushMessage(note.data, locale, buildings, { previewLevel: prefs.previewLevel, badge });
    const body = JSON.stringify(message);
    const options: webpush.RequestOptions = {
      vapidDetails,
      TTL: PUSH_TTL_SECONDS,
      urgency: WEB_PUSH_URGENCY[level],
      timeout: PUSH_TIMEOUT_MS,
    };

    const outcomes: PushOutcome[] = [];
    for (const sub of subscriptions) {
      try {
        await send({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, body, options);
        outcomes.push("sent");
      } catch (error) {
        const outcome = classifyPushError(error);
        outcomes.push(outcome);
        if (outcome === "gone") {
          const del = await service.from("push_subscriptions").delete().eq("organization_id", orgId).eq("id", sub.id);
          if (del.error) console.error("[notifications/push] subscription cleanup failed", { code: del.error.code ?? "unknown" });
        }
      }
    }
    return combinePushOutcomes(outcomes);
  };
}
