import "server-only";

/**
 * 푸시 기기 서버 함수(core, 단계 N2) — 세션 객체를 받는 순수 함수(문서 23 §6-1). 웹은 `src/actions/push-subscriptions.ts` 껍데기가
 * 쿠키 세션을 읽어 부르고 「이 기기」 httpOnly 쿠키(구독 줄 id)를 다룬다. 지금 기기 = 웹 푸시 구독(`push_subscriptions`).
 * 나중의 Expo 기기 토큰도 같은 이름(등록 · 해제 · 상태)으로 붙인다. 문서: docs/planning/24-notification-batch-plan.md §8 (N2)
 *
 * - 권한은 서버에서: 세션 · 회사가 없거나 지원 보기(읽기 전용)면 redirect 없이 `forbidden`(`notificationMemberGate`).
 * - 저장은 서비스 롤 `insert … on conflict (endpoint) do nothing` 뒤 내 줄(회사 · 사람 · 주소)을 다시 읽는다. 회사는 세션에서만.
 *   주소가 이미 **다른 사람 · 다른 회사** 줄이면 `taken` — 남의 줄을 덮어 회사를 옮기지 않는다(upsert 충돌 키 규칙, 문서 17 §3).
 *   그때 브라우저가 구독을 끊고 새로 받아(새 주소) 다시 저장한다 → 앞 사람 줄은 죽은 주소라 다음 보내기에서 410 으로 지워진다.
 * - 입력 검사: https 주소 ≤ 2000자 + 브라우저 푸시 서비스 호스트만(FCM · Mozilla · Apple · Windows — 회사 데이터가 아니라 웹 표준 서비스),
 *   p256dh 는 base64url 로 65바이트 · auth 는 16바이트(Web Push 규격), 기기 정보는 400자로 자른다.
 * - 내 줄이면 키를 새로 한다(같은 주소로 다시 구독하면 키가 바뀔 수 있음). 사람 한 명(회사 안) 구독은 최근 10개만 남긴다.
 */

import { DEVICE_LABEL_MAX, isDeviceLevelFilter, type DeviceLevelFilter } from "@/lib/notifications/native-settings";
import { withB1ColumnFallback } from "@/lib/notifications/b1-schema-fallback";
import { notificationMemberGate } from "@/lib/notifications/session-gate";
import { PUSH_SUBSCRIPTIONS_PER_USER } from "@/lib/notifications/types";
import type { AppSession } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

export type { DeviceLevelFilter };
export type PushDeviceErrorKey = "forbidden" | "invalid" | "failed" | "taken";
export type PushDeviceResult = { ok: true } | { ok: false; errorKey: PushDeviceErrorKey };

export type WebPushDeviceInput = {
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent?: string | null;
};

/** 등록 성공이면 그 기기 줄 id · 회사 id — 웹 껍데기는 이걸 「이 기기」 쿠키에 둔다(로그아웃 때 그 줄을 지움). */
export type PushDeviceRegistration =
  { ok: true; deviceId: string; organizationId: string } | { ok: false; errorKey: PushDeviceErrorKey };

const KEY_RE = /^[A-Za-z0-9_-]+=*$/;
const P256DH_BYTES = 65;
const AUTH_BYTES = 16;
/** 브라우저 푸시 서비스 — 정확히 같은 호스트이거나 그 아래 호스트만. */
const PUSH_HOSTS = ["fcm.googleapis.com"];
const PUSH_HOST_SUFFIXES = [".push.services.mozilla.com", ".push.apple.com", ".notify.windows.com"];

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

export async function registerPushDevice(
  rawSession: AppSession | null,
  input: WebPushDeviceInput,
): Promise<PushDeviceRegistration> {
  const gate = notificationMemberGate(rawSession);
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
  const refresh = (extra: { last_seen_at?: string }) =>
    service
      .from("push_subscriptions")
      .update({ p256dh: input.p256dh, auth: input.auth, user_agent: userAgent, ...extra })
      .eq("organization_id", organizationId)
      .eq("user_id", gate.session.user.id)
      .eq("id", data.id);
  // last_seen_at 은 B1 칸 — 마이그레이션 전 배포에서도 기기 등록이 깨지지 않게 칸이 없으면 빼고 한 번 더.
  const refreshed = await withB1ColumnFallback(
    "push_register",
    () => refresh({ last_seen_at: new Date().toISOString() }),
    () => refresh({}),
  );
  if (refreshed.error) {
    console.error("[push] subscribe failed", { code: refreshed.error.code ?? "unknown" });
    return { ok: false, errorKey: "failed" };
  }
  await trimOldPushDevices(organizationId, gate.session.user.id, data.id);
  return { ok: true, deviceId: data.id, organizationId };
}

/** 최근 것(updated_at)부터 상한까지만 남기고 지운다. 실패해도 저장은 성공 — 다음 저장 때 다시 자른다. */
async function trimOldPushDevices(organizationId: string, userId: string, keepId: string): Promise<void> {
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

export async function unregisterPushDevice(
  rawSession: AppSession | null,
  input: { endpoint: string },
): Promise<PushDeviceResult> {
  const gate = notificationMemberGate(rawSession);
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
  return { ok: true };
}

/** 이 기기 구독이 「지금 사람 · 지금 회사」 것인지 — 아니면 화면은 꺼짐으로 보이고, 켜기를 눌러야 주인이 바뀐다. */
export async function readPushDeviceState(
  rawSession: AppSession | null,
  input: { endpoint: string },
): Promise<{ ok: true; active: boolean; enabled: boolean } | { ok: false; errorKey: PushDeviceErrorKey }> {
  const gate = notificationMemberGate(rawSession);
  if (!gate.ok) return gate;
  if (!validEndpoint(input?.endpoint)) return { ok: false, errorKey: "invalid" };
  const service = getSupabaseServiceClient();
  const organizationId = gate.session.organization.id;
  const userId = gate.session.user.id;
  const { data, error } = await withB1ColumnFallback<{ data: { id: string; enabled?: boolean } | null; error: { code?: string } | null }>(
    "push_device_state",
    () =>
      service
        .from("push_subscriptions")
        .select("id, enabled")
        .eq("organization_id", organizationId)
        .eq("user_id", userId)
        .eq("endpoint", input.endpoint)
        .maybeSingle(),
    () =>
      service
        .from("push_subscriptions")
        .select("id")
        .eq("organization_id", organizationId)
        .eq("user_id", userId)
        .eq("endpoint", input.endpoint)
        .maybeSingle(),
  );
  if (error) return { ok: false, errorKey: "failed" };
  // active = 이 브라우저 구독이 서버에 있음 · enabled = 「받는 기기」에서 끄지 않음(B1). 있지만 꺼짐이면 active true · enabled false.
  return { ok: true, active: Boolean(data), enabled: Boolean(data) && data?.enabled !== false };
}

// ── B1 기기 목록(24b §1-5 · B-10) — 「받는 기기」 화면: 이름 · 켜기/끄기 · 급한 것만 · 지우기 ────────────────

export type PushDeviceSummary = {
  id: string;
  label: string | null;
  userAgent: string | null;
  enabled: boolean;
  levelFilter: DeviceLevelFilter;
  lastSeenAt: string | null;
  /** 지금 보고 있는 이 브라우저의 구독인가(화면이 넘긴 endpoint 와 같음). */
  isThisDevice: boolean;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 내 웹 푸시 기기(이 회사) — 최근 것부터. endpoint 는 돌려주지 않는다(받는 주소 = 비밀에 가까움). */
export async function listPushDevicesForSession(
  rawSession: AppSession | null,
  input: { currentEndpoint?: string | null } = {},
): Promise<{ ok: true; devices: PushDeviceSummary[] } | { ok: false; errorKey: PushDeviceErrorKey }> {
  const gate = notificationMemberGate(rawSession);
  if (!gate.ok) return gate;
  const { data, error } = await getSupabaseServiceClient()
    .from("push_subscriptions")
    .select("id, endpoint, label, user_agent, enabled, level_filter, last_seen_at")
    .eq("organization_id", gate.session.organization.id)
    .eq("user_id", gate.session.user.id)
    .order("updated_at", { ascending: false });
  if (error) {
    console.error("[push] device list failed", { code: error.code ?? "unknown" });
    return { ok: false, errorKey: "failed" };
  }
  const current = typeof input?.currentEndpoint === "string" ? input.currentEndpoint : null;
  return {
    ok: true,
    devices: (data ?? []).map((row) => ({
      id: row.id,
      label: row.label,
      userAgent: row.user_agent,
      enabled: row.enabled,
      levelFilter: isDeviceLevelFilter(row.level_filter) ? row.level_filter : "all",
      lastSeenAt: row.last_seen_at,
      isThisDevice: current !== null && row.endpoint === current,
    })),
  };
}

/** 기기 하나 바꾸기 — 내 줄만. 보낸 칸만(label null = 이름 지우기, levelFilter null = 모두 받기). */
export async function updatePushDeviceForSession(
  rawSession: AppSession | null,
  input: { deviceId: string; enabled?: boolean; label?: string | null; levelFilter?: DeviceLevelFilter | null },
): Promise<PushDeviceResult | { ok: false; errorKey: "not_found" }> {
  const gate = notificationMemberGate(rawSession);
  if (!gate.ok) return gate;
  if (typeof input?.deviceId !== "string" || !UUID_RE.test(input.deviceId)) return { ok: false, errorKey: "invalid" };
  if (input.enabled !== undefined && typeof input.enabled !== "boolean") return { ok: false, errorKey: "invalid" };
  if (input.levelFilter != null && !isDeviceLevelFilter(input.levelFilter)) return { ok: false, errorKey: "invalid" };
  let label: string | null | undefined = undefined;
  if (input.label !== undefined) {
    if (input.label !== null && typeof input.label !== "string") return { ok: false, errorKey: "invalid" };
    label = input.label?.trim() || null;
    if (label && label.length > DEVICE_LABEL_MAX) return { ok: false, errorKey: "invalid" };
  }
  const fields = {
    ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
    ...(label !== undefined ? { label } : {}),
    ...(input.levelFilter !== undefined ? { level_filter: input.levelFilter === "all" ? null : input.levelFilter } : {}),
  };
  if (Object.keys(fields).length === 0) return { ok: false, errorKey: "invalid" };
  const { data, error } = await getSupabaseServiceClient()
    .from("push_subscriptions")
    .update(fields)
    .eq("organization_id", gate.session.organization.id)
    .eq("user_id", gate.session.user.id)
    .eq("id", input.deviceId)
    .select("id");
  if (error) {
    console.error("[push] device update failed", { code: error.code ?? "unknown" });
    return { ok: false, errorKey: "failed" };
  }
  if (!data || data.length === 0) return { ok: false, errorKey: "not_found" };
  return { ok: true };
}

/** 목록에서 기기 지우기(다른 기기 포함 — 내 줄만). 이 브라우저 줄이면 화면이 구독도 끊는다. */
export async function removePushDeviceByIdForSession(
  rawSession: AppSession | null,
  input: { deviceId: string },
): Promise<PushDeviceResult> {
  const gate = notificationMemberGate(rawSession);
  if (!gate.ok) return gate;
  if (typeof input?.deviceId !== "string" || !UUID_RE.test(input.deviceId)) return { ok: false, errorKey: "invalid" };
  const { error } = await getSupabaseServiceClient()
    .from("push_subscriptions")
    .delete()
    .eq("organization_id", gate.session.organization.id)
    .eq("user_id", gate.session.user.id)
    .eq("id", input.deviceId);
  if (error) {
    console.error("[push] device remove failed", { code: error.code ?? "unknown" });
    return { ok: false, errorKey: "failed" };
  }
  return { ok: true };
}
