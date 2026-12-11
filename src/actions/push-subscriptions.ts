"use server";

/**
 * 웹 푸시 구독 공용 액션(단계 N2) — PC 알림 종 · 모바일 알림 화면이 같이 쓴다(CLAUDE.md `src/actions`).
 * 오류 문구: `dictionary.mobile.notifications.w.pushFailed`. 문서: docs/planning/24-notification-batch-plan.md §8 (N2)
 *
 * - 권한은 서버에서: 세션 · 회사가 없거나 지원 보기(읽기 전용)면 redirect 없이 `forbidden`.
 * - 저장은 서비스 롤 `insert … on conflict (endpoint) do nothing` 뒤 내 줄(회사 · 사람 · 주소)을 다시 읽는다. 회사는 세션에서만.
 *   주소가 이미 **다른 사람 · 다른 회사** 줄이면 `taken` — 남의 줄을 덮어 회사를 옮기지 않는다(upsert 충돌 키 규칙, 문서 17 §3).
 *   그때 브라우저가 구독을 끊고 새로 받아(새 주소) 다시 저장한다 → 앞 사람 줄은 죽은 주소라 다음 보내기에서 410 으로 지워진다.
 * - 입력 검사: https 주소 ≤ 2000자 + 브라우저 푸시 서비스 호스트만(FCM · Mozilla · Apple · Windows — 회사 데이터가 아니라 웹 표준 서비스),
 *   p256dh 는 base64url 로 65바이트 · auth 는 16바이트(Web Push 규격), 기기 정보는 400자로 자른다.
 * - 내 줄이면 키를 새로 한다(같은 주소로 다시 구독하면 키가 바뀔 수 있음). 사람 한 명(회사 안) 구독은 최근 10개만 남긴다.
 * - 구독 줄 id 는 httpOnly 쿠키에 — 로그아웃할 때 그 줄을 지운다(`forgetDevicePushSubscription`).
 */

import { PUSH_SUBSCRIPTIONS_PER_USER } from "@/lib/notifications/types";
import { clearDevicePushCookie, rememberDevicePushSubscription } from "@/lib/push-subscription-device";
import { getCurrentAppSession, hasOrganizationContext, type AppSession } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

export type PushSubscriptionErrorKey = "forbidden" | "invalid" | "failed" | "taken";
export type PushSubscriptionResult = { ok: true } | { ok: false; errorKey: PushSubscriptionErrorKey };

const KEY_RE = /^[A-Za-z0-9_-]+=*$/;
const P256DH_BYTES = 65;
const AUTH_BYTES = 16;
/** 브라우저 푸시 서비스 — 정확히 같은 호스트이거나 그 아래 호스트만. */
const PUSH_HOSTS = ["fcm.googleapis.com"];
const PUSH_HOST_SUFFIXES = [".push.services.mozilla.com", ".push.apple.com", ".notify.windows.com"];

type Gate = { ok: true; session: AppSession & { organization: { id: string } } } | { ok: false; errorKey: "forbidden" };

async function memberGate(): Promise<Gate> {
  const session = await getCurrentAppSession().catch(() => null);
  if (!session || !hasOrganizationContext(session) || session.supportMode) return { ok: false, errorKey: "forbidden" };
  return { ok: true, session };
}

function validEndpoint(value: unknown): value is string {
  if (typeof value !== "string" || !value.startsWith("https://") || value.length > 2000) return false;
  try {
    const host = new URL(value).hostname.toLowerCase();
    return PUSH_HOSTS.includes(host) || PUSH_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
  } catch {
    return false;
  }
}

function validKey(value: unknown, bytes: number): value is string {
  return (
    typeof value === "string" &&
    value.length <= 200 &&
    KEY_RE.test(value) &&
    Buffer.from(value, "base64url").length === bytes
  );
}

export async function savePushSubscription(input: {
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent?: string | null;
}): Promise<PushSubscriptionResult> {
  const gate = await memberGate();
  if (!gate.ok) return gate;
  if (!validEndpoint(input?.endpoint) || !validKey(input.p256dh, P256DH_BYTES) || !validKey(input.auth, AUTH_BYTES)) {
    return { ok: false, errorKey: "invalid" };
  }
  const userAgent = typeof input.userAgent === "string" && input.userAgent.trim() ? input.userAgent.trim().slice(0, 400) : null;
  const service = getSupabaseServiceClient();
  const organizationId = gate.session.organization.id;
  const inserted = await service
    .from("push_subscriptions")
    .upsert(
      {
        organization_id: organizationId,
        user_id: gate.session.user.id,
        endpoint: input.endpoint,
        p256dh: input.p256dh,
        auth: input.auth,
        user_agent: userAgent,
      },
      { onConflict: "endpoint", ignoreDuplicates: true },
    );
  if (inserted.error) {
    console.error("[push] subscribe failed", { code: inserted.error.code ?? "unknown" });
    return { ok: false, errorKey: "failed" };
  }
  const { data, error } = await service
    .from("push_subscriptions")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("user_id", gate.session.user.id)
    .eq("endpoint", input.endpoint)
    .maybeSingle();
  if (error) {
    console.error("[push] subscribe failed", { code: error.code ?? "unknown" });
    return { ok: false, errorKey: "failed" };
  }
  if (!data) return { ok: false, errorKey: "taken" };
  const refreshed = await service
    .from("push_subscriptions")
    .update({ p256dh: input.p256dh, auth: input.auth, user_agent: userAgent })
    .eq("organization_id", organizationId)
    .eq("user_id", gate.session.user.id)
    .eq("id", data.id);
  if (refreshed.error) {
    console.error("[push] subscribe failed", { code: refreshed.error.code ?? "unknown" });
    return { ok: false, errorKey: "failed" };
  }
  await trimOldSubscriptions(organizationId, gate.session.user.id, data.id);
  await rememberDevicePushSubscription(data.id, organizationId);
  return { ok: true };
}

/** 최근 것(updated_at)부터 상한까지만 남기고 지운다. 실패해도 저장은 성공 — 다음 저장 때 다시 자른다. */
async function trimOldSubscriptions(organizationId: string, userId: string, keepId: string): Promise<void> {
  const service = getSupabaseServiceClient();
  const list = await service
    .from("push_subscriptions")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("user_id", userId)
    .order("updated_at", { ascending: false });
  if (list.error) {
    console.error("[push] trim failed", { code: list.error.code ?? "unknown" });
    return;
  }
  const extra = (list.data ?? [])
    .filter((row) => row.id !== keepId)
    .slice(PUSH_SUBSCRIPTIONS_PER_USER - 1)
    .map((row) => row.id);
  if (extra.length === 0) return;
  const del = await service
    .from("push_subscriptions")
    .delete()
    .eq("organization_id", organizationId)
    .eq("user_id", userId)
    .in("id", extra);
  if (del.error) console.error("[push] trim failed", { code: del.error.code ?? "unknown" });
}

export async function removePushSubscription(input: { endpoint: string }): Promise<PushSubscriptionResult> {
  const gate = await memberGate();
  if (!gate.ok) return gate;
  if (!validEndpoint(input?.endpoint)) return { ok: false, errorKey: "invalid" };
  const { error } = await getSupabaseServiceClient()
    .from("push_subscriptions")
    .delete()
    .eq("organization_id", gate.session.organization.id)
    .eq("user_id", gate.session.user.id)
    .eq("endpoint", input.endpoint);
  if (error) {
    console.error("[push] unsubscribe failed", { code: error.code ?? "unknown" });
    return { ok: false, errorKey: "failed" };
  }
  await clearDevicePushCookie();
  return { ok: true };
}

/** 이 기기 구독이 「지금 사람 · 지금 회사」 것인지 — 아니면 화면은 꺼짐으로 보이고, 켜기를 눌러야 주인이 바뀐다. */
export async function getPushSubscriptionState(input: {
  endpoint: string;
}): Promise<{ ok: true; active: boolean } | { ok: false; errorKey: PushSubscriptionErrorKey }> {
  const gate = await memberGate();
  if (!gate.ok) return gate;
  if (!validEndpoint(input?.endpoint)) return { ok: false, errorKey: "invalid" };
  const { data, error } = await getSupabaseServiceClient()
    .from("push_subscriptions")
    .select("id")
    .eq("organization_id", gate.session.organization.id)
    .eq("user_id", gate.session.user.id)
    .eq("endpoint", input.endpoint)
    .maybeSingle();
  if (error) return { ok: false, errorKey: "failed" };
  return { ok: true, active: Boolean(data) };
}
