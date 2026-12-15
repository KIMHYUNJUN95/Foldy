import { revalidatePath } from "next/cache";
import { NextResponse, type NextRequest } from "next/server";

import { getNotificationBadgeForSession, markNotificationAsReadForSession } from "@/lib/notifications/inbox-core";
import { notificationMemberGate } from "@/lib/notifications/session-gate";
import { acknowledgeNotificationIncidentForSession } from "@/lib/notifications/settings-core";
import { getCurrentAppSession } from "@/lib/session";
import { getSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/**
 * 알림 B1 — 웹 푸시 알림의 버튼(「확인」 · 「읽음」)을 서비스 워커가 창 없이 부르는 곳(문서 24b §1-6 · B-9).
 *
 * - 로그인은 쿠키 세션 그대로(SW 의 같은 출처 fetch 는 쿠키를 싣는다). 앱(RN)은 이 route 가 아니라 Bearer API 로 같은 core 를 부른다.
 * - 다른 사이트 요청 막기: Origin 이 꼭 있고 이 사이트여야 하며, Sec-Fetch-Site 가 있으면 same-origin, 본문은 JSON 만
 *   (JSON 은 다른 사이트 폼으로 못 보내고, fetch 로 보내면 CORS 사전 확인에서 막힌다).
 * - 지원 보기(읽기 전용) · 회사 없는 세션은 두 버튼 모두 여기서 403(`notificationMemberGate`) — 「읽음」 core 는 지원 보기를 거르지 않아서.
 *   회사 경계는 core 가 본다 — 「확인」은 그 사건 알림을 받은 사람만, 「읽음」은 내 알림만.
 * - 응답에 앱 아이콘 숫자(badge)를 실어 SW 가 바로 맞춘다. 내 「앱 아이콘 숫자」가 꺼져 있으면 0(지움).
 */
export async function POST(request: NextRequest) {
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");
  if (!origin || origin !== request.nextUrl.origin || (fetchSite && fetchSite !== "same-origin")) {
    return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });
  }
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
    return NextResponse.json({ ok: false, error: "invalid" }, { status: 415 });
  }
  const body = (await request.json().catch(() => null)) as
    | { action?: unknown; incidentKey?: unknown; notificationId?: unknown }
    | null;
  if (!body || typeof body !== "object") return NextResponse.json({ ok: false, error: "invalid" }, { status: 400 });

  const session = await getCurrentAppSession().catch(() => null);
  if (!session) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  if (!notificationMemberGate(session).ok) return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });

  let ok = false;
  let error: string | undefined;
  if (body.action === "ack" && typeof body.incidentKey === "string") {
    const res = await acknowledgeNotificationIncidentForSession(session, body.incidentKey);
    ok = res.ok;
    if (!res.ok) error = res.errorKey;
  } else if (body.action === "read" && typeof body.notificationId === "string") {
    const res = await markNotificationAsReadForSession(session, getSupabaseServerClient, body.notificationId);
    ok = res.result.ok;
    if (!res.result.ok) error = "error" in res.result ? res.result.error : "not_found";
    if (res.changed) {
      revalidatePath("/mobile/notifications");
      revalidatePath("/admin/notifications");
    }
  } else {
    return NextResponse.json({ ok: false, error: "invalid" }, { status: 400 });
  }

  const badge = await getNotificationBadgeForSession(session, getSupabaseServerClient).catch(() => null);
  const count = badge && badge.ok ? (badge.badgeOn ? badge.badge : 0) : undefined;
  const status = ok ? 200 : error === "forbidden" ? 403 : error === "not_found" ? 404 : error === "unauthorized" ? 401 : 400;
  return NextResponse.json({ ok, ...(error ? { error } : {}), ...(count !== undefined ? { badge: count } : {}) }, { status });
}
