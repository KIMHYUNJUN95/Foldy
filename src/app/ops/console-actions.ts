"use server";

/**
 * G5 운영자 콘솔(`/ops`) 서버 액션. 보호는 두 겹(notice-actions · operators 와 같다):
 * ① 로그인한 사람이 활성 운영자인지 서버에서 확인(아니면 `forbidden` — redirect 없음).
 * ② 회사 기능 · 시간대 · 통화 · 비상 접근은 사용자 클라이언트로 RPC 를 불러 DB 가 is_platform_admin() 을 다시 보고 그 회사 로그를 남긴다.
 * 회사 만들기 · 이름 바꾸기 · 지우기는 RPC 가 없어 ① 뒤에 service role 로(예전 설정 › 조직에서 옮김, 17e §5-1).
 * 만들기 · 이름 바꾸기는 RPC 와 같은 모양(feature 'settings' · metadata.actor_kind 'foldy_support')으로 그 회사 로그에 한 줄.
 * 지우기는 남기지 않는다 — audit_logs 가 회사를 ON DELETE CASCADE 로 참조하고 회사 없는 줄은 트리거가 거절해 남길 자리가 없다.
 * 설계: docs/engineering/17-appendix/17e-0G.md §8.
 */

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { resolveOrgLocaleForNewOrganization, type OrgLocaleValues } from "@/config/country-presets";
import { isFeatureKey } from "@/config/features";
import { actionResult } from "@/lib/action-result";
import { logActivity } from "@/lib/activity-log";
import { getIdentityRows } from "@/lib/identity-rows";
import { schedulePlatformAccessRequestedNotification } from "@/lib/notifications/sources/platform-access";
import { OPS_ACCESS_HOURS_MAX, OPS_ACCESS_HOURS_MIN, OPS_ACCESS_REASON_MAX } from "@/lib/ops-console";
import { scheduleOrganizationFilePurge } from "@/lib/organization-files/purge";
import { buildSupportModeCookie, grantMatchesSupportMode, parseSupportModeCookie, SUPPORT_MODE_COOKIE } from "@/lib/support-mode";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import type { Database } from "@/types/database";

type MembershipInsert = Database["public"]["Tables"]["memberships"]["Insert"];

export type OpsConsoleActionError =
  | "forbidden"
  | "invalid"
  | "not_found"
  | "org_not_empty"
  | "slug_taken"
  | "rate_limited"
  | "already_open"
  | "expired"
  | "failed";
export type OpsConsoleActionResult = { ok: true; changed?: boolean } | { ok: false; error: OpsConsoleActionError };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ORG_NAME_MAX = 120;

async function operatorContext() {
  const supabase = await getSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  const identity = await getIdentityRows(user.id);
  if (identity.platformAdminRole === null) return null;
  // 지원 보기 중엔 회사 읽기 전용 세션이다 — 그 상태로 플랫폼 쓰기를 하지 않게 막는다.
  const supportCookie = (await cookies()).get(SUPPORT_MODE_COOKIE)?.value;
  if (parseSupportModeCookie(supportCookie, Date.now()).status === "active") return null;
  return { supabase, userId: user.id, name: identity.profile?.name ?? null };
}

type OpsCtx = NonNullable<Awaited<ReturnType<typeof operatorContext>>>;

/** 회사 만들기 · 이름 바꾸기 기록 — 실패해도 액션은 성공으로 둔다(logActivity 는 던지지 않음). */
async function logOrganizationChange(
  ctx: OpsCtx,
  organizationId: string,
  action: "organization.create" | "organization.rename",
  label: string,
  before: string | null,
) {
  await logActivity({
    organizationId,
    actorUserId: ctx.userId,
    actorName: ctx.name,
    feature: "settings",
    action,
    targetType: "organization",
    targetId: organizationId,
    targetLabel: label,
    changes: [{ field: "name", before, after: label }],
    metadata: { actor_kind: "foldy_support" },
  });
}

function rpcError(error: { code?: string }): OpsConsoleActionError {
  switch (error.code) {
    case "42501":
      return "forbidden";
    case "22023":
    case "23514":
      return "invalid";
    case "P0002":
      return "not_found";
    case "PA429":
      return "rate_limited";
    case "23505":
      return "already_open";
    default:
      return "failed";
  }
}

function cleanName(value: unknown): string | null {
  const name = typeof value === "string" ? value.trim() : "";
  return name && name.length <= ORG_NAME_MAX ? name : null;
}

function normalizeSlug(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function refresh() {
  revalidatePath("/ops", "layout");
}

/** 회사 만들기 — 나라 프리셋으로 시간대 · 통화 · 언어를 채운다(출시 나라가 하나일 때만 칸 없이). `addOwner` 면 만든 사람을 어드민 단계 멤버로. */
export async function createOpsOrganization(input: { name: string; slug?: string; addOwner: boolean }): Promise<OpsConsoleActionResult & { id?: string }> {
  return actionResult(async () => {
    const ctx = await operatorContext();
    if (!ctx) return { ok: false as const, error: "forbidden" as const };
    const name = cleanName(input?.name);
    const slug = normalizeSlug(String(input?.slug ?? "") || (name ?? ""));
    if (!name || !slug) return { ok: false as const, error: "invalid" as const };

    let orgLocale: OrgLocaleValues;
    try {
      orgLocale = resolveOrgLocaleForNewOrganization("");
    } catch {
      return { ok: false as const, error: "invalid" as const };
    }

    const service = getSupabaseServiceClient();
    const { data, error } = await service
      .from("organizations")
      .insert({
        name,
        slug,
        timezone: orgLocale.timezone,
        currency_code: orgLocale.currencyCode,
        country_code: orgLocale.countryCode,
        default_locale: orgLocale.defaultLocale,
      })
      .select("id")
      .single();
    if (error || !data) return { ok: false as const, error: error?.code === "23505" ? ("slug_taken" as const) : ("failed" as const) };

    if (input?.addOwner === true) {
      const membership: MembershipInsert = {
        organization_id: data.id,
        user_id: ctx.userId,
        // 0-J J6c — 만든 사람은 어드민 단계(역할은 넣지 않는다 — 옛 칸은 DB 트리거가 채우고, 팀은 단계 기본 팀이 붙는다).
        tier: "admin",
        status: "active",
        joined_at: new Date().toISOString(),
      };
      const { error: membershipError } = await service
        .from("memberships")
        .upsert(membership, { onConflict: "organization_id,user_id" });
      if (membershipError) {
        // 대표 없는 빈 회사를 남기지 않게 되돌린다(막 만든 줄이라 딸린 데이터 없음).
        await service.from("organizations").delete().eq("id", data.id);
        return { ok: false as const, error: "failed" as const };
      }
    }

    await logOrganizationChange(ctx, data.id, "organization.create", name, null);

    refresh();
    return { ok: true as const, id: data.id as string };
  }, "failed");
}

/** 회사 이름 바꾸기 — 이름만. slug 는 링크 · 캐시가 참조할 수 있어 고정. */
export async function renameOpsOrganization(organizationId: string, nextName: string): Promise<OpsConsoleActionResult> {
  return actionResult(async (): Promise<OpsConsoleActionResult> => {
    const ctx = await operatorContext();
    if (!ctx) return { ok: false, error: "forbidden" };
    const name = cleanName(nextName);
    if (typeof organizationId !== "string" || !UUID.test(organizationId) || !name) return { ok: false, error: "invalid" };
    const service = getSupabaseServiceClient();
    const { data: current, error: readError } = await service.from("organizations").select("name").eq("id", organizationId).maybeSingle();
    if (readError) return { ok: false, error: "failed" };
    if (!current) return { ok: false, error: "not_found" };
    if (current.name === name) return { ok: true, changed: false };
    const { data, error } = await service.from("organizations").update({ name }).eq("id", organizationId).select("id");
    if (error) return { ok: false, error: "failed" };
    if (!data || data.length === 0) return { ok: false, error: "not_found" };
    await logOrganizationChange(ctx, organizationId, "organization.rename", name, current.name);
    refresh();
    return { ok: true };
  }, "failed");
}

/**
 * 회사 지우기 — 빈 회사(멤버십 0)만. 회사 표는 모두 organization_id 를 ON DELETE CASCADE 로 참조해, 멤버가 있는 회사를 지우면
 * 근태 · 청소 · 예약이 조용히 사라진다. 여기서 막는다(예전 설정 › 조직과 같은 규칙).
 */
export async function deleteOpsOrganization(organizationId: string): Promise<OpsConsoleActionResult> {
  return actionResult(async (): Promise<OpsConsoleActionResult> => {
    const ctx = await operatorContext();
    if (!ctx) return { ok: false, error: "forbidden" };
    if (typeof organizationId !== "string" || !UUID.test(organizationId)) return { ok: false, error: "invalid" };
    // 세기와 지우기를 DB 함수 한 거래로(회사 줄 잠금 → 멤버십 0 일 때만 삭제) — 사이에 멤버십이 들어와 CASCADE 로 사라지는 틈이 없다.
    const { data, error } = await ctx.supabase.rpc("ops_delete_empty_organization", { p_org: organizationId });
    if (error) return { ok: false, error: rpcError(error) };
    if (data === "org_not_empty") return { ok: false, error: "org_not_empty" };
    if (data !== "deleted") return { ok: false, error: "not_found" };
    // 저장소 파일은 응답 뒤에 바로 지운다. 못 지운 것은 삭제와 같은 거래로 남은 작업 줄을 매일 크론이 이어서 처리한다.
    scheduleOrganizationFilePurge(organizationId);
    refresh();
    return { ok: true };
  }, "failed");
}

/** 회사 기능 스위치 한 줄 — RPC 가 켜고 끄고 그 회사 설정 로그를 남긴다. */
export async function setOpsOrganizationFeature(organizationId: string, feature: string, enabled: boolean): Promise<OpsConsoleActionResult> {
  return actionResult(async (): Promise<OpsConsoleActionResult> => {
    const ctx = await operatorContext();
    if (!ctx) return { ok: false, error: "forbidden" };
    if (typeof organizationId !== "string" || !UUID.test(organizationId) || !isFeatureKey(feature) || typeof enabled !== "boolean") {
      return { ok: false, error: "invalid" };
    }
    const { data, error } = await ctx.supabase.rpc("ops_set_organization_feature", {
      p_org: organizationId,
      p_feature: feature,
      p_enabled: enabled,
    });
    if (error) return { ok: false, error: rpcError(error) };
    refresh();
    return { ok: true, changed: data === "updated" };
  }, "failed");
}

/** 회사 시간대 · 통화 — 값 검사는 DB(IANA 시간대 · 대문자 3글자 통화)가 다시 한다. */
export async function setOpsOrganizationLocale(organizationId: string, timeZone: string, currency: string): Promise<OpsConsoleActionResult> {
  return actionResult(async (): Promise<OpsConsoleActionResult> => {
    const ctx = await operatorContext();
    if (!ctx) return { ok: false, error: "forbidden" };
    if (
      typeof organizationId !== "string" ||
      !UUID.test(organizationId) ||
      typeof timeZone !== "string" ||
      timeZone.length === 0 ||
      timeZone.length > 64 ||
      typeof currency !== "string" ||
      !/^[A-Z]{3}$/.test(currency)
    ) {
      return { ok: false, error: "invalid" };
    }
    const { data, error } = await ctx.supabase.rpc("ops_set_organization_locale", {
      p_org: organizationId,
      p_timezone: timeZone,
      p_currency: currency,
    });
    if (error) return { ok: false, error: rpcError(error) };
    refresh();
    return { ok: true, changed: data === "updated" };
  }, "failed");
}

/** 비상 접근 요청 — 그 회사 어드민이 승인해야 열린다. 하루 5건 한도 · 열린 요청 중복은 DB 가 막는다(PA429 · 23505). */
export async function requestOpsAccess(organizationId: string, reason: string, hours: number): Promise<OpsConsoleActionResult> {
  return actionResult(async (): Promise<OpsConsoleActionResult> => {
    const ctx = await operatorContext();
    if (!ctx) return { ok: false, error: "forbidden" };
    const text = typeof reason === "string" ? reason.trim() : "";
    if (
      typeof organizationId !== "string" ||
      !UUID.test(organizationId) ||
      text.length === 0 ||
      text.length > OPS_ACCESS_REASON_MAX ||
      !Number.isInteger(hours) ||
      hours < OPS_ACCESS_HOURS_MIN ||
      hours > OPS_ACCESS_HOURS_MAX
    ) {
      return { ok: false, error: "invalid" };
    }
    const { data: grantId, error } = await ctx.supabase.rpc("request_platform_access", {
      target_organization_id: organizationId,
      access_reason: text,
      p_duration_hours: hours,
    });
    if (error) return { ok: false, error: rpcError(error) };
    // 그 회사 어드민에게 「지원 접근 요청」(24a platform_access.requested) — 같은 요청은 한 번(키 = 요청 id), 응답 뒤.
    if (typeof grantId === "string" && UUID.test(grantId)) {
      schedulePlatformAccessRequestedNotification({ organizationId, grantId, operatorUserId: ctx.userId });
    }
    refresh();
    return { ok: true };
  }, "failed");
}

/**
 * 지원 보기 시작 — 승인된 요청의 회사로 지원 보기 쿠키를 건다. 끝 시각은 DB 가 돌려준 `expires_at` 그대로(쿠키가 더 오래 살지 않게).
 * 그 뒤 화면이 `/admin` 으로 통째로 넘어가면 세션이 같은 RPC 로 다시 확인한다(src/lib/session.ts).
 */
export async function startOpsSupportView(organizationId: string, grantId: string): Promise<OpsConsoleActionResult> {
  return actionResult(async (): Promise<OpsConsoleActionResult> => {
    const ctx = await operatorContext();
    if (!ctx) return { ok: false, error: "forbidden" };
    if (typeof organizationId !== "string" || !UUID.test(organizationId) || typeof grantId !== "string" || !UUID.test(grantId)) {
      return { ok: false, error: "invalid" };
    }
    const { data, error } = await ctx.supabase.rpc("current_platform_access", { org: organizationId });
    if (error) return { ok: false, error: rpcError(error) };
    const rows = Array.isArray(data) ? data : data ? [data] : [];
    const row = rows.find((r: { grant_id?: string }) => r?.grant_id === grantId) as { grant_id: string; expires_at: string } | undefined;
    const now = Date.now();
    if (!row || !grantMatchesSupportMode([row], { grantId, expiresAt: row.expires_at }, now)) return { ok: false, error: "expired" };
    const cookie = buildSupportModeCookie(
      { organizationId, grantId, expiresAt: row.expires_at },
      { now, secure: process.env.NODE_ENV === "production" },
    );
    if (!cookie) return { ok: false, error: "expired" };
    (await cookies()).set(cookie.name, cookie.value, cookie.options);
    return { ok: true };
  }, "failed");
}
