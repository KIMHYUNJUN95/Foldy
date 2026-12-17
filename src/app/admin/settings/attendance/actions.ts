"use server";

import { logActivity } from "@/lib/activity-log";
import { redirect } from "next/navigation";
import {
  createAttendanceSite,
  deleteAttendanceSite,
  getActiveQrToken,
  AttendanceSitePropertyError,
  getAttendanceSite,
  issueAttendanceQr,
  setAttendanceSiteActive,
  updateAttendanceSite,
} from "@/lib/attendance-sites";
import { revokeTrustedDevice } from "@/lib/attendance-trusted-device";
import { isValidSiteRadius } from "@/lib/attendance";
import { EARLY_CLOCK_IN_OPEN_MINUTES_MAX, LATE_GRACE_MINUTES_MAX, type EarlyClockInSettings } from "@/lib/attendance-first-start";
import { loadEarlyClockInSettings } from "@/lib/attendance-first-start-server";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { requireAdminSession } from "@/lib/admin-session";
import { hasOrganizationContext } from "@/lib/session";
import { siteFormErrorHref } from "@/lib/attendance-site-form";

function parseText(formData: FormData, key: string) {
  return String(formData.get(key) ?? "").trim();
}

function parseNumberField(value: string) {
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

async function requireOwnerOrgSession() {
  const session = await requireAdminSession();
  if (!session.capabilities.includes("attendance.settings") || !hasOrganizationContext(session)) {
    redirect("/admin/settings?error=forbidden");
  }
  return session;
}

export async function saveAttendanceSiteSettings(formData: FormData) {
  const session = await requireOwnerOrgSession();
  const organizationId = session.organization.id;
  const siteId = parseText(formData, "siteId");
  const name = parseText(formData, "name");
  const latitude = parseNumberField(parseText(formData, "latitude"));
  const longitude = parseNumberField(parseText(formData, "longitude"));
  const radius = parseNumberField(parseText(formData, "radius"));
  const printName = parseText(formData, "printName");
  // 빈 값은 「건물 아님」(사무실 등)이다 — null 로 저장해 연결을 끊는다.
  const propertyId = parseText(formData, "propertyId") || null;
  // 실패하면 새 근무지 폼으로 돌아가며 친 값을 되살린다(2026-11-11, `siteFormErrorHref`).
  function fail(code: string): never {
    redirect(
      siteFormErrorHref(siteId, code, {
        name,
        printName,
        latitude: parseText(formData, "latitude"),
        longitude: parseText(formData, "longitude"),
        radius: parseText(formData, "radius"),
        propertyId: propertyId ?? "",
      }),
    );
  }

  if (!name || latitude == null || longitude == null) {
    fail("invalid_coordinates");
  }
  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
    fail("invalid_coordinates");
  }
  // 반경은 1 ~ 500m 정수(2026-11-11, `ATTENDANCE_MAX_SITE_RADIUS_METERS`) — 넓게 잡으면 현장 밖 打刻이 통과한다.
  if (!isValidSiteRadius(radius)) {
    fail("invalid_radius");
  }
  let savedSiteId: string;
  try {
    const site = siteId
      ? await updateAttendanceSite(organizationId, siteId, {
          name,
          printName,
          latitude,
          longitude,
          allowedRadiusMeters: radius,
          propertyId,
        })
      : await createAttendanceSite({
          organizationId,
          name,
          printName,
          latitude,
          longitude,
          allowedRadiusMeters: radius,
          propertyId,
          isActive: true,
        });
    savedSiteId = site.id;
  } catch (error) {
    // 연결할 건물이 이 조직 것이 아니면 따로 알린다(2026-11-11).
    const code = error instanceof AttendanceSitePropertyError ? "invalid_property" : "site_save_failed";
    fail(code);
  }
  redirect(`/admin/settings/attendance?site=${savedSiteId}&saved=1`);
}

export async function issueAttendanceSiteQr(formData: FormData) {
  const session = await requireOwnerOrgSession();
  const organizationId = session.organization.id;
  const siteId = parseText(formData, "siteId");

  if (!siteId) {
    redirect("/admin/settings/attendance?error=invalid_site");
  }

  let site: Awaited<ReturnType<typeof getAttendanceSite>>;
  try {
    site = await getAttendanceSite(organizationId, siteId);
  } catch {
    redirect(`/admin/settings/attendance?site=${encodeURIComponent(siteId)}&error=qr_issue_failed`);
  }
  if (!site) {
    redirect("/admin/settings/attendance?error=invalid_site");
  }

  // 성공 redirect 는 try 밖 — 안에서 부르면 NEXT_REDIRECT 가 catch 에 잡혀 「발급 실패」로 보이고,
  // 그걸 믿고 다시 발급하면 이미 인쇄한 QR 이 무효가 된다.
  let hadActive: boolean;
  try {
    hadActive = Boolean(await getActiveQrToken(organizationId, siteId));
    await issueAttendanceQr({
      organizationId,
      siteId,
      createdByUserId: session.user.id,
    });
  } catch {
    redirect(`/admin/settings/attendance?site=${encodeURIComponent(siteId)}&error=qr_issue_failed`);
  }
  redirect(`/admin/settings/attendance?site=${encodeURIComponent(siteId)}&${hadActive ? "reissued" : "issued"}=1`);
}

/**
 * 기억된 근태 기기 해지 (2026-07-31).
 *
 * 휴대폰 분실·퇴사처럼 그 기기에서 더 이상 打刻하면 안 되는 상황에서 쓴다. 해지하면 그 기기는
 * 즉시 정상 로그인을 다시 요구한다. 조직 스코프로 제한해 다른 조직 기기는 건드릴 수 없다.
 * 참고: docs/product/24-attendance-workflow.md → "Trusted Device".
 */
export async function revokeAttendanceTrustedDevice(formData: FormData) {
  const session = await requireOwnerOrgSession();
  const organizationId = session.organization.id;
  const deviceId = parseText(formData, "deviceId");
  const siteId = parseText(formData, "siteId");
  const back = siteId
    ? `/admin/settings/attendance?site=${encodeURIComponent(siteId)}`
    : "/admin/settings/attendance";

  if (!deviceId) {
    redirect(`${back}${back.includes("?") ? "&" : "?"}error=invalid_device`);
  }

  const ok = await revokeTrustedDevice(organizationId, deviceId);
  if (!ok) {
    redirect(`${back}${back.includes("?") ? "&" : "?"}error=device_revoke_failed`);
  }

  await writeTrustedDeviceAudit(organizationId, session.user.id, deviceId);
  redirect(`${back}${back.includes("?") ? "&" : "?"}device_revoked=1`);
}

async function writeTrustedDeviceAudit(
  organizationId: string,
  actorUserId: string,
  deviceId: string,
) {
  // 활동 로그(docs/product/57) — 던지지 않는다.
  await logActivity({
    organizationId,
    actorUserId,
    feature: "attendance",
    action: "attendance_trusted_device_revoke",
    targetType: "attendance_trusted_device",
    targetId: deviceId,
  });
}

/**
 * 현장 삭제 (2026-07-31).
 *
 * 출퇴근 기록이 있는 현장은 DB(FK restrict)가 삭제를 거부한다 — 급여 근거가 되는 기록을 지우지
 * 않기 위한 설계이므로 그대로 둔다. 그런 현장은 `deactivateAttendanceSite` 로 운영에서만 뺀다.
 * QR 토큰은 cascade 로 함께 삭제된다.
 */
export async function deleteAttendanceSiteAction(formData: FormData) {
  const session = await requireOwnerOrgSession();
  const organizationId = session.organization.id;
  const siteId = parseText(formData, "siteId");
  if (!siteId) {
    redirect("/admin/settings/attendance?error=invalid_site");
  }

  const result = await deleteAttendanceSite(organizationId, siteId);
  if (!result.ok) {
    const key = result.reason === "in_use" ? "site_in_use" : "site_delete_failed";
    redirect(`/admin/settings/attendance?site=${encodeURIComponent(siteId)}&error=${key}`);
  }

  await writeSiteAudit(organizationId, session.user.id, "attendance_site_delete", siteId);
  redirect("/admin/settings/attendance?site_deleted=1");
}

/** 현장 활성/비활성 전환. 비활성 현장에서는 출퇴근을 찍을 수 없고, 기록은 그대로 보존된다. */
export async function setAttendanceSiteActiveAction(formData: FormData) {
  const session = await requireOwnerOrgSession();
  const organizationId = session.organization.id;
  const siteId = parseText(formData, "siteId");
  const activate = parseText(formData, "activate") === "1";
  if (!siteId) {
    redirect("/admin/settings/attendance?error=invalid_site");
  }

  try {
    await setAttendanceSiteActive(organizationId, siteId, activate);
  } catch {
    redirect(`/admin/settings/attendance?site=${encodeURIComponent(siteId)}&error=save_failed`);
  }

  await writeSiteAudit(
    organizationId,
    session.user.id,
    activate ? "attendance_site_activate" : "attendance_site_deactivate",
    siteId,
  );
  redirect(
    `/admin/settings/attendance?site=${encodeURIComponent(siteId)}&${activate ? "site_activated" : "site_deactivated"}=1`,
  );
}

/** 0 이상 정수 글자만(빈 값 · 소수 · 지수 표기 거절). 범위를 넘으면 null. */
function parseMinutes(value: string, max: number): number | null {
  if (!/^\d{1,3}$/.test(value)) return null;
  const minutes = Number(value);
  return minutes <= max ? minutes : null;
}

/**
 * 이른 출근 막기 설정 저장(24). 폼 칸: `enabled`("1" | "0") · `openMinutes`(0~60) · `lateGraceMinutes`(0~120).
 * 회사는 세션에서만. 성공 `?early_clock_in_saved=1`, 실패 `?error=early_clock_in_invalid | early_clock_in_save_failed`.
 */
export async function saveEarlyClockInSettings(formData: FormData) {
  const session = await requireOwnerOrgSession();
  const organizationId = session.organization.id;
  const enabled = parseText(formData, "enabled");
  const openMinutes = parseMinutes(parseText(formData, "openMinutes"), EARLY_CLOCK_IN_OPEN_MINUTES_MAX);
  const graceMinutes = parseMinutes(parseText(formData, "lateGraceMinutes"), LATE_GRACE_MINUTES_MAX);
  if ((enabled !== "0" && enabled !== "1") || openMinutes === null || graceMinutes === null) {
    redirect("/admin/settings/attendance?error=early_clock_in_invalid");
  }
  const next: EarlyClockInSettings = { enabled: enabled === "1", graceMinutes, openMinutes };

  const service = getSupabaseServiceClient();
  let before: EarlyClockInSettings | null = null;
  try {
    before = await loadEarlyClockInSettings(service, organizationId);
    const { error } = await service.from("attendance_org_settings").upsert(
      {
        organization_id: organizationId,
        early_clock_in_block_enabled: next.enabled,
        early_clock_in_open_minutes: next.openMinutes,
        late_grace_minutes: next.graceMinutes,
        updated_by: session.user.id,
      },
      { onConflict: "organization_id" },
    );
    if (error) throw new Error(error.message);
  } catch (error) {
    console.error("[early-clock-in] settings save failed", { message: error instanceof Error ? error.message : "unknown", organizationId });
    before = null;
  }
  if (!before) redirect("/admin/settings/attendance?error=early_clock_in_save_failed");

  await logActivity({
    organizationId,
    actorUserId: session.user.id,
    feature: "attendance",
    action: "attendance_early_clock_in_settings_save",
    targetType: "attendance_org_settings",
    targetId: organizationId,
    changes: [
      { field: "enabled", before: before.enabled, after: next.enabled },
      { field: "open_minutes", before: before.openMinutes, after: next.openMinutes },
      { field: "late_grace_minutes", before: before.graceMinutes, after: next.graceMinutes },
    ],
  });
  redirect("/admin/settings/attendance?early_clock_in_saved=1");
}

async function writeSiteAudit(
  organizationId: string,
  actorUserId: string,
  action: string,
  siteId: string,
) {
  await logActivity({
    organizationId,
    actorUserId,
    feature: "attendance",
    action,
    targetType: "attendance_site",
    targetId: siteId,
  });
}
