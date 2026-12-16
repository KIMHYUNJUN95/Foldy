import "server-only";

/**
 * 3순위 「출근 · 퇴근」 알림 원본(연결 묶음 3-d, 24a §3-3 `attendance.clock_in` · `attendance.clock_out`) — 직원이 QR 로
 * 출근 · 퇴근을 찍는 데 성공한 뒤에만(`submitAttendanceScan`). 관리자 수정 · 정정 승인 · 실패한 찍기는 울리지 않는다.
 *
 * - 받는 사람은 엔진: 그 직원을 사람 따라가기한 사람 · 개인 설정에서 켠 사람 중 `attendance.manage` 를 가진 사람만
 *   (엔진이 권한을 다시 판정). 찍은 본인은 빠진다. 사업장에 건물이 있으면 건물 범위로 줄인 사람은 그 건물만.
 * - 키는 근무(세션)마다 출근 하나 · 퇴근 하나 — 다시 연 근무의 두 번째 퇴근은 또 울리지 않는다.
 * - 이름 · 회사 시간대 시각만 싣는다 — 위치 · 기기 · 메모는 싣지 않는다.
 * - 응답 다음에(`after`) 넣는다 — 실패해도 찍기는 그대로(로그만).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { enqueueNotification, type EnqueueResult } from "@/lib/notifications/enqueue";
import { loadTargetFollowers } from "@/lib/notifications/sources/activity-feed";
import { scheduleNotificationSource } from "@/lib/notifications/sources/run-after";
import { readOrgLocale } from "@/lib/org-locale";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

type Service = SupabaseClient<Database>;

export type AttendancePunchNotice = {
  organizationId: string;
  sessionId: string;
  kind: "in" | "out";
};

function timeLabel(iso: string, timezone: string): string | null {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-US", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(
      new Date(iso),
    );
  } catch {
    // 회사 시간대 값이 이상하면(RangeError) 시각 없이 이름만 보낸다.
    return null;
  }
  const hour = parts.find((p) => p.type === "hour")?.value;
  const minute = parts.find((p) => p.type === "minute")?.value;
  return hour && minute ? `${hour}:${minute}` : null;
}

export async function notifyAttendancePunch(service: Service, notice: AttendancePunchNotice): Promise<EnqueueResult | null> {
  const eventKey = notice.kind === "in" ? "attendance.clock_in" : "attendance.clock_out";
  const { data: session, error } = await service
    .from("attendance_sessions")
    .select("id, user_id, operating_date, clock_in_at, clock_out_at, clock_in_site_id, clock_out_site_id")
    .eq("organization_id", notice.organizationId)
    .eq("id", notice.sessionId)
    .maybeSingle();
  if (error) throw new Error(`attendance session read failed: ${error.message}`);
  const at = notice.kind === "in" ? session?.clock_in_at : session?.clock_out_at;
  if (!session || !at) return null;
  const siteId = notice.kind === "in" ? session.clock_in_site_id : session.clock_out_site_id;

  const [site, profile, timezone, followerUserIds] = await Promise.all([
    siteId
      ? service.from("attendance_sites").select("properties(building_id)").eq("organization_id", notice.organizationId).eq("id", siteId).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    service.from("profiles").select("name").eq("id", session.user_id).maybeSingle(),
    readOrgLocale(service, notice.organizationId)
      .then((locale) => locale.timezone)
      .catch((err: unknown) => {
        console.error("[notifications] attendance punch org timezone read failed", {
          error: err instanceof Error ? err.message : String(err),
        });
        return null;
      }),
    loadTargetFollowers(service, notice.organizationId, "person", [session.user_id], eventKey),
  ]);
  // 사업장을 못 읽으면 건물 모름 — 건물 범위로 줄인 사람에게 다른 건물 소식이 새지 않게(엔진 `buildingUnknown`).
  const siteReadFailed = Boolean(site.error);
  if (siteReadFailed) {
    console.error("[notifications] attendance punch site read failed", { error: site.error?.message ?? "unknown" });
  }
  const property = siteReadFailed ? null : ((site.data as { properties: { building_id: string | null } | null } | null)?.properties ?? null);

  return enqueueNotification(service, {
    organizationId: notice.organizationId,
    eventKey,
    actorUserId: session.user_id,
    followerUserIds,
    buildingId: property?.building_id ?? null,
    buildingUnknown: siteReadFailed,
    href: `/mobile/attendance/roster?date=${session.operating_date}`,
    sourceType: "attendance_session",
    sourceId: notice.sessionId,
    dedupeKey: `attendance_clock_${notice.kind}:${notice.sessionId}`,
    payload: {
      sessionId: notice.sessionId,
      userId: session.user_id,
      // 이름이 비면 화면이 일반 이름(「스태프」)으로 바꿔 보여 준다.
      personName: (profile.data as { name: string | null } | null)?.name?.trim() ?? "",
      timeLabel: timezone ? timeLabel(at, timezone) : null,
      operatingDate: session.operating_date,
    },
  });
}

export function scheduleAttendancePunch(notice: AttendancePunchNotice): void {
  scheduleNotificationSource(notice.kind === "in" ? "attendance.clock_in" : "attendance.clock_out", () =>
    notifyAttendancePunch(getSupabaseServiceClient(), notice),
  );
}
