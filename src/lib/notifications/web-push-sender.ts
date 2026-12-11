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
 * - VAPID 값(`NEXT_PUBLIC_VAPID_PUBLIC_KEY` · `VAPID_PRIVATE_KEY` · `VAPID_SUBJECT`)이 하나라도 없으면 null —
 *   크론은 지금처럼 `push_sender_not_configured` 영구 실패로 닫는다.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import webpush from "web-push";
import { notificationBuildingsFor } from "@/lib/buildings/catalog";
import { getDictionary, resolveLocale, type Locale } from "@/lib/i18n";
import type { DeliverySender, SendResult } from "@/lib/notifications/dispatch";
import { EMPTY_NOTIFICATION_BUILDINGS, getNotificationDisplay, type NotificationBuildings } from "@/lib/notifications/display";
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

export type PushMessage = { title: string; body: string; url: string; tag: string };

/** 잠금 화면에 본문을 보여도 되는 종류 — 건물 · 방 · 고정 문구만 들어간다. */
function bodyAllowed(row: Pick<NotificationRow, "type" | "payload">): boolean {
  if (row.type === "maintenance_urgent") return true;
  if (row.type === "checkin_staff_call" || row.type === "checkin_call_missed" || row.type === "checkin_staff_check") return true;
  return row.type === "attendance_activity" && isAttendanceNotificationPayload(row.payload) && row.payload.event === "open_session_reminder";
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
): PushMessage {
  const display = getNotificationDisplay(row, locale, buildings);
  const copy = getDictionary(locale).mobile.notifications;
  const payload = (row.payload ?? {}) as Record<string, unknown>;
  const incidentKey = typeof payload.incidentKey === "string" ? payload.incidentKey : null;
  return {
    title: display.title,
    body: bodyAllowed(row) ? display.body : copy.fallbackBody,
    url: safePushUrl(row.href),
    tag: incidentKey || row.id,
  };
}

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

type SubscriptionRow = Pick<Database["public"]["Tables"]["push_subscriptions"]["Row"], "id" | "endpoint" | "p256dh" | "auth">;

export type WebPushSenderDeps = {
  config?: VapidConfig | null;
  send?: (subscription: { endpoint: string; keys: { p256dh: string; auth: string } }, payload: string, options: webpush.RequestOptions) => Promise<unknown>;
  loadBuildings?: (organizationId: string, locale: Locale) => Promise<NotificationBuildings>;
};

const PUSH_TTL_SECONDS = 60 * 60;
/** 푸시 서비스 한 곳이 느려도 크론 한 틱(시간 예산 40초, dispatch.ts)을 다 먹지 않게. */
const PUSH_TIMEOUT_MS = 10_000;

export function createWebPushSender(deps: WebPushSenderDeps = {}): DeliverySender | null {
  const config = deps.config === undefined ? readVapidConfig() : deps.config;
  if (!config) return null;
  const send = deps.send ?? ((subscription, payload, options) => webpush.sendNotification(subscription, payload, options));
  const loadBuildings = deps.loadBuildings ?? notificationBuildingsFor;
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

    const subs = await service
      .from("push_subscriptions")
      .select("id, endpoint, p256dh, auth")
      .eq("organization_id", orgId)
      .eq("user_id", delivery.recipient_user_id)
      .order("updated_at", { ascending: false })
      .limit(PUSH_SUBSCRIPTIONS_PER_USER);
    if (subs.error) return { ok: false, error: `push_subscription_read_failed:${subs.error.code ?? "unknown"}`, permanent: false };
    const subscriptions = (subs.data ?? []) as SubscriptionRow[];
    if (subscriptions.length === 0) return combinePushOutcomes([]);

    const profile = await service.from("profiles").select("preferred_language").eq("id", delivery.recipient_user_id).maybeSingle();
    const locale = resolveLocale(profile.data?.preferred_language ?? null);
    const buildings = await loadBuildings(orgId, locale).catch(() => EMPTY_NOTIFICATION_BUILDINGS);
    const message = buildPushMessage(note.data, locale, buildings);
    const body = JSON.stringify(message);
    const options: webpush.RequestOptions = { vapidDetails, TTL: PUSH_TTL_SECONDS, urgency: "high", timeout: PUSH_TIMEOUT_MS };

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
