import "server-only";

import { cache } from "react";
import { redirect } from "next/navigation";
import { FEATURE_KEYS, isFeatureKey, type FeatureKey } from "@/config/features";
import type { BugStatus } from "@/lib/bug-reports";
import { getIdentityRows } from "@/lib/identity-rows";
import { OPS_HOME_PATH } from "@/lib/onboarding-landing";
import { opsLocaleOf, type OpsAccessGrantRow, type OpsLocale } from "@/lib/ops-console";
import type { PlatformNoticeRow } from "@/lib/platform-notices";
import { storagePathFromPublicUrl } from "@/lib/storage-url-guard";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

/**
 * G5 운영자 콘솔 읽기 — 늘 ① 로그인한 사람이 활성 운영자인지 서버에서 보고 ② 회사 목록 · 상태 · 내 요청은 사용자 클라이언트로
 * `ops_*` RPC(DB 가 is_platform_admin() 을 다시 봄), ③ RPC 가 없는 회사 표(기능 스위치 · 기록 · 버그 신고)만 service role 로
 * **회사 하나씩** `.eq("organization_id")` 를 붙여 읽는다. 버그 신고자 이름 · 연락처는 읽지 않는다.
 */

export type OpsOperator = { userId: string; locale: OpsLocale; name: string };

/** 화면 가드 — 로그인 안 했으면 로그인, 운영자가 아니면 온보딩으로. 레이아웃과 페이지가 같이 불러도 한 번만 읽는다. */
export const requireOpsOperator = cache(async (nextPath: string = OPS_HOME_PATH): Promise<OpsOperator> => {
  const supabase = await getSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/auth/login?next=${encodeURIComponent(nextPath)}`);
  const identity = await getIdentityRows(user.id);
  if (identity.platformAdminRole === null) redirect("/onboarding");
  return { userId: user.id, locale: opsLocaleOf(identity.profile?.preferred_language), name: identity.profile?.name ?? "" };
});

export type OpsOrganization = {
  id: string;
  name: string;
  status: string;
  createdAt: string;
  memberCount: number;
  /** 상태와 상관없이 모든 멤버십 수 — 지우기 조건(서버 deleteOpsOrganization 과 같은 기준). */
  membershipCount: number | null;
  timezone: string;
  currencyCode: string;
  countryCode: string;
};

export async function loadOpsOrganizations(): Promise<OpsOrganization[] | null> {
  const supabase = await getSupabaseServerClient();
  const { data, error } = await supabase.rpc("ops_organizations_overview");
  if (error || !Array.isArray(data)) return null;
  const service = getSupabaseServiceClient();
  const membershipCounts = await Promise.all(
    data.map(async (row) => {
      const { count } = await service
        .from("memberships")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", row.organization_id);
      // 못 세면 null — 화면은 지우기 단추를 열지 않는다(서버가 다시 막는다).
      return count ?? null;
    }),
  );
  return data.map((row, index) => ({
    id: row.organization_id,
    name: row.name,
    status: row.status,
    createdAt: row.created_at,
    memberCount: Number(row.active_member_count ?? 0),
    membershipCount: membershipCounts[index] ?? null,
    timezone: row.timezone,
    currencyCode: row.currency_code,
    countryCode: row.country_code,
  }));
}

export type OpsFeatureLogEntry = {
  id: string;
  createdAt: string;
  actorName: string;
  feature: string;
  enabled: boolean | null;
};

export type OpsFeatureState = { enabled: Record<FeatureKey, boolean>; log: OpsFeatureLogEntry[] };

/** 그 회사 기능 스위치 + 최근 기록(설정 로그 중 운영자 스위치 줄만). 운영자 판정은 부르는 쪽(requireOpsOperator)이 먼저 한다. */
export async function loadOpsFeatureState(organizationId: string): Promise<OpsFeatureState | null> {
  const service = getSupabaseServiceClient();
  const [features, audit] = await Promise.all([
    service.from("organization_features").select("feature_key, enabled").eq("organization_id", organizationId),
    service
      .from("audit_logs")
      .select("id, created_at, actor_name, target_label, metadata")
      .eq("organization_id", organizationId)
      .eq("feature", "settings")
      .eq("action", "organization_feature.update")
      .order("created_at", { ascending: false })
      .limit(20),
  ]);
  if (features.error || audit.error) return null;
  const enabled = Object.fromEntries(FEATURE_KEYS.map((key) => [key, false])) as Record<FeatureKey, boolean>;
  for (const row of features.data ?? []) {
    if (isFeatureKey(row.feature_key)) enabled[row.feature_key] = row.enabled === true;
  }
  const log = (audit.data ?? []).map((row) => {
    const after = row.metadata && typeof row.metadata === "object" && !Array.isArray(row.metadata) ? (row.metadata as Record<string, unknown>).after : null;
    return {
      id: String(row.id),
      createdAt: row.created_at,
      actorName: row.actor_name ?? "",
      feature: row.target_label ?? "",
      enabled: typeof after === "boolean" ? after : null,
    };
  });
  return { enabled, log };
}

export type OpsIntegrationHealth = {
  id: string | null;
  provider: string;
  purpose: string | null;
  status: string;
  lastSuccessAt: string | null;
  lastErrorAt: string | null;
  lastErrorCode: string | null;
  lastWebhookAt: string | null;
};
export type OpsJobHealth = { kind: string; total24h: number; failed24h: number; pending: number; lastAt: string | null };
export type OpsUsage = { metric: string; value: number };
export type OpsHealth = { integrations: OpsIntegrationHealth[]; jobs: OpsJobHealth[]; usage: OpsUsage[] };

export async function loadOpsHealth(organizationId: string): Promise<OpsHealth | null> {
  const supabase = await getSupabaseServerClient();
  const args = { target_organization_id: organizationId };
  const [integrations, jobs, usage] = await Promise.all([
    supabase.rpc("ops_integration_health", args),
    supabase.rpc("ops_job_health", args),
    supabase.rpc("ops_usage_counts", args),
  ]);
  if (integrations.error || jobs.error || usage.error) return null;
  return {
    integrations: (integrations.data ?? []).map((row) => ({
      id: row.integration_id,
      provider: row.provider,
      purpose: row.purpose,
      status: row.status,
      lastSuccessAt: row.last_success_at,
      lastErrorAt: row.last_error_at,
      lastErrorCode: row.last_error_code,
      lastWebhookAt: row.last_webhook_at,
    })),
    jobs: (jobs.data ?? []).map((row) => ({
      kind: row.job_kind,
      total24h: Number(row.total_24h ?? 0),
      failed24h: Number(row.failed_24h ?? 0),
      pending: Number(row.pending ?? 0),
      lastAt: row.last_at,
    })),
    usage: (usage.data ?? []).map((row) => ({ metric: row.metric, value: Number(row.value ?? 0) })),
  };
}

export type OpsBugReport = {
  id: string;
  organizationId: string;
  title: string;
  description: string;
  status: BugStatus;
  createdAt: string;
  updatedAt: string;
  /** 같은 회사 저장 경로(`{org}/bug-reports/…`)를 가리키는 사진만. */
  imageUrls: string[];
};

const BUG_STATUSES: readonly BugStatus[] = ["submitted", "reviewing", "fixed", "closed"];
export function isBugStatus(value: unknown): value is BugStatus {
  return typeof value === "string" && (BUG_STATUSES as readonly string[]).includes(value);
}

/** 버그 신고 — 회사마다 하나씩 읽는다(회사 경계 검사기 · 한 회사 조건 없는 읽기 금지). 신고자 칸은 고르지 않는다. */
export async function loadOpsBugReports(organizationIds: readonly string[], status: BugStatus | null): Promise<OpsBugReport[] | null> {
  const service = getSupabaseServiceClient();
  const results = await Promise.all(
    organizationIds.map(async (organizationId) => {
      let query = service
        .from("bug_reports")
        .select("id, organization_id, title, description, status, image_urls, created_at, updated_at")
        .eq("organization_id", organizationId)
        .order("created_at", { ascending: false })
        .limit(100);
      if (status) query = query.eq("status", status);
      return query;
    }),
  );
  if (results.some((r) => r.error)) return null;
  return results
    .flatMap((r) => r.data ?? [])
    .map((row) => ({
      id: row.id,
      organizationId: row.organization_id,
      title: row.title,
      description: row.description,
      status: isBugStatus(row.status) ? row.status : "submitted",
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      imageUrls: (row.image_urls ?? []).filter((url: string) => {
        const path = storagePathFromPublicUrl(url, "request-images");
        return path !== null && path.startsWith(`${row.organization_id}/bug-reports/`);
      }),
    }))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

export async function loadMyAccessGrants(): Promise<OpsAccessGrantRow[] | null> {
  const supabase = await getSupabaseServerClient();
  const { data, error } = await supabase.rpc("ops_list_my_access_grants");
  if (error || !Array.isArray(data)) return null;
  return data as OpsAccessGrantRow[];
}

/** Foldy 안내 — 운영자는 RLS 로 기간 밖 안내까지 모두 본다(사용자 클라이언트). */
export async function loadPlatformNotices(): Promise<PlatformNoticeRow[] | null> {
  const supabase = await getSupabaseServerClient();
  const { data, error } = await supabase
    .from("platform_notices")
    .select("id, title_ko, title_ja, title_en, body_ko, body_ja, body_en, severity, starts_at, ends_at, updated_at")
    .order("starts_at", { ascending: false })
    .limit(100);
  if (error) return null;
  return (data ?? []) as PlatformNoticeRow[];
}

/** 주소의 `?org=` — 목록에 있는 회사일 때만. */
export function pickOrganization(organizations: readonly OpsOrganization[], raw: string | string[] | undefined): OpsOrganization | null {
  const id = Array.isArray(raw) ? raw[0] : raw;
  return organizations.find((org) => org.id === id) ?? null;
}

/** 요청 한 번의 「지금」 — 서버 그림에서 회사 시간대 날짜 · 「오늘이면 시각만」을 정할 때. */
export function opsNow(): number {
  return Date.now();
}
