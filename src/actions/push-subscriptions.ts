"use server";

/**
 * 웹 푸시 구독 공용 액션(단계 N2) — PC 알림 종 · 모바일 알림 화면이 같이 쓴다(CLAUDE.md `src/actions`).
 * 오류 문구: `dictionary.mobile.notifications.w.pushFailed`. 문서: docs/planning/24-notification-batch-plan.md §8 (N2)
 *
 * 껍데기만 — 쿠키 세션을 읽어 `src/lib/notifications/push-devices-core.ts`(검사 · 권한 · 저장, 문서 23 §6-1)를 부른다.
 * 웹 전용으로 남는 것: 구독 줄 id 를 httpOnly 쿠키에 두기 — 로그아웃할 때 그 줄을 지운다(`forgetDevicePushSubscription`).
 */

import {
  readPushDeviceState,
  registerPushDevice,
  unregisterPushDevice,
  type PushDeviceErrorKey,
  type PushDeviceResult,
  type WebPushDeviceInput,
} from "@/lib/notifications/push-devices-core";
import { clearDevicePushCookie, rememberDevicePushSubscription } from "@/lib/push-subscription-device";
import { getCurrentAppSession } from "@/lib/session";

export type PushSubscriptionErrorKey = PushDeviceErrorKey;
export type PushSubscriptionResult = PushDeviceResult;

async function currentSession() {
  return getCurrentAppSession().catch(() => null);
}

export async function savePushSubscription(input: WebPushDeviceInput): Promise<PushSubscriptionResult> {
  const result = await registerPushDevice(await currentSession(), input);
  if (!result.ok) return result;
  await rememberDevicePushSubscription(result.deviceId, result.organizationId);
  return { ok: true };
}

export async function removePushSubscription(input: { endpoint: string }): Promise<PushSubscriptionResult> {
  const result = await unregisterPushDevice(await currentSession(), input);
  if (!result.ok) return result;
  await clearDevicePushCookie();
  return { ok: true };
}

export async function getPushSubscriptionState(input: {
  endpoint: string;
}): Promise<{ ok: true; active: boolean } | { ok: false; errorKey: PushSubscriptionErrorKey }> {
  return readPushDeviceState(await currentSession(), input);
}
