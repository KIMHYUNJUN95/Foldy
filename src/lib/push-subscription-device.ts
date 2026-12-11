import "server-only";

/**
 * 이 기기의 웹 푸시 구독(단계 N2) — 구독할 때 그 줄 id · 회사 id 를 httpOnly 쿠키에 남기고, 로그아웃할 때 그 줄을 지운다.
 * 로그아웃 단추가 여러 곳(서버 액션 `signOut` · `/auth/sign-out`)이라 브라우저가 아니라 서버가 한 곳에서 정리한다.
 * 문서: docs/planning/24-notification-batch-plan.md §8 (N2)
 */
import { cookies } from "next/headers";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

export const PUSH_DEVICE_COOKIE = "foldy_push_sub";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

export async function rememberDevicePushSubscription(subscriptionId: string, organizationId: string): Promise<void> {
  (await cookies()).set(PUSH_DEVICE_COOKIE, `${subscriptionId}.${organizationId}`, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: ONE_YEAR_SECONDS,
  });
}

export async function clearDevicePushCookie(): Promise<void> {
  (await cookies()).delete(PUSH_DEVICE_COOKIE);
}

/** 로그아웃 직전(세션이 살아 있을 때) 부른다. 실패해도 로그아웃은 막지 않는다. */
export async function forgetDevicePushSubscription(): Promise<void> {
  try {
    const store = await cookies();
    const raw = store.get(PUSH_DEVICE_COOKIE)?.value ?? "";
    if (!raw) return;
    const [id = "", organizationId = ""] = raw.split(".");
    if (!UUID.test(id) || !UUID.test(organizationId)) {
      store.delete(PUSH_DEVICE_COOKIE);
      return;
    }
    const { data } = await (await getSupabaseServerClient()).auth.getUser();
    if (!data.user) return;
    // 회사는 지금 세션이 아니라 구독할 때 쿠키에 남긴 회사 — 구독한 뒤 회사를 바꿨어도 그 기기 구독을 지운다. 「내 줄」 조건이 같이 걸린다.
    const res = await getSupabaseServiceClient()
      .from("push_subscriptions")
      .delete()
      .eq("organization_id", organizationId)
      .eq("id", id)
      .eq("user_id", data.user.id);
    // 쿠키는 DB 에서 지운 뒤에만(0줄도 성공) — 실패면 남겨 다음 로그아웃 때 다시 지운다.
    if (res.error) {
      console.error("[push] logout cleanup failed", { code: res.error.code ?? "unknown" });
      return;
    }
    store.delete(PUSH_DEVICE_COOKIE);
  } catch (error) {
    console.error("[push] logout cleanup failed", error instanceof Error ? error.message : "unknown");
  }
}
