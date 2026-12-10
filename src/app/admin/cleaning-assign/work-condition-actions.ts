"use server";

import { guardAssignAction, isUuid, revalidate, type AssignFail, type AssignOk } from "@/actions/cleaning-assign-guards";
import { minutesToLabel, timeToMinutes } from "@/lib/cleaning-assign/day-state";
import { writeSettingLog } from "@/lib/cleaning-assign/setting-log-server";
import { getCurrentAppSession, hasOrganizationContext } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { isTeamKind, type TeamKind } from "@/lib/work-conditions";

/**
 * 근무 조건 · 소속 지점 저장(0-J J3e, 17f §3-5).
 * - 근무 조건: 회사 기본(`siteId: null`) 또는 지점 × 팀 종류마다 「처음 출근 시각」 한 칸. 시각 null = 그 칸 지우기.
 * - 소속 지점: 사람마다 한 지점(`memberships.home_site_id`). null = 지점 없음.
 * 권한은 둘 다 `work_conditions.manage`(어드민 · 매니저 단계) — 청소 배정 권한(`cleaning.assign`)만으로는 못 바꾼다. 화면이 칸을 숨겨도 서버가 본다.
 * 표의 RLS · memberships 트리거도 같은 키로 막는다 — 여기는 서비스 키라 직접 검사한다. 바꾸면 설정 기록(`cleaning_assign_setting_logs`)을 남긴다.
 * 사람별 시각(배정 담당마다)은 여기가 아니라 `saveStaffProfile`(배정 권한) — 「회사 값 따르기」는 그 값을 null 로.
 */

type ManagerSession = { organizationId: string; userId: string };

async function manager(): Promise<ManagerSession | null> {
  const session = await getCurrentAppSession();
  if (!session || !hasOrganizationContext(session) || !session.capabilities.includes("work_conditions.manage")) return null;
  return { organizationId: session.organization.id, userId: session.user.id };
}

/** 같은 회사 지점인가(활성만 새로 고를 수 있다 — 지우기 · 비우기는 비활성 지점도 된다). */
async function siteOf(organizationId: string, siteId: string): Promise<{ active: boolean } | null> {
  const result = await getSupabaseServiceClient().from("attendance_sites").select("is_active").eq("organization_id", organizationId).eq("id", siteId).maybeSingle();
  if (result.error) throw new Error(result.error.message);
  return result.data ? { active: result.data.is_active } : null;
}

export async function saveWorkCondition(input: { siteId: string | null; teamKind: TeamKind; time: string | null }): Promise<AssignOk | AssignFail> {
  return guardAssignAction("saveWorkCondition", () => saveWorkConditionBody(input));
}

async function saveWorkConditionBody(input: { siteId: string | null; teamKind: TeamKind; time: string | null }): Promise<AssignOk | AssignFail> {
  const actor = await manager();
  if (!actor) return { ok: false, reason: "forbidden" };
  if (!input || !isTeamKind(input.teamKind)) return { ok: false, reason: "invalid" };
  const siteId = input.siteId ?? null;
  if (siteId !== null && !isUuid(siteId)) return { ok: false, reason: "invalid" };
  const clear = input.time === null;
  const minutes = typeof input.time === "string" ? timeToMinutes(input.time) : null;
  if (!clear && minutes === null) return { ok: false, reason: "invalid" };
  const { organizationId } = actor;
  if (siteId !== null) {
    const site = await siteOf(organizationId, siteId);
    // 다른 회사 지점 · 없는 지점은 막는다(표의 복합 외래 키도 막는다). 새 값은 활성 지점에만.
    if (!site || (!clear && !site.active)) return { ok: false, reason: "invalid" };
  }
  const service = getSupabaseServiceClient();
  // 지점 없음 줄의 유일성은 부분 유일 인덱스라 upsert(on conflict)가 못 쓴다 — 읽고 고치거나 넣거나 지운다.
  let find = service.from("work_conditions").select("id, first_start_time").eq("organization_id", organizationId).eq("team_kind", input.teamKind);
  find = siteId === null ? find.is("site_id", null) : find.eq("site_id", siteId);
  const existing = await find.maybeSingle();
  if (existing.error) throw new Error(existing.error.message);
  const before = existing.data?.first_start_time ?? null;
  let after: string | null = null;
  let result: { error: { code?: string } | null };
  if (clear) {
    if (!existing.data) return { ok: true };
    result = await service.from("work_conditions").delete().eq("organization_id", organizationId).eq("id", existing.data.id);
  } else {
    after = `${minutesToLabel(minutes).padStart(5, "0")}:00`;
    const fields = { first_start_time: after, updated_at: new Date().toISOString(), updated_by: actor.userId };
    result = existing.data
      ? await service.from("work_conditions").update(fields).eq("organization_id", organizationId).eq("id", existing.data.id)
      : await service.from("work_conditions").insert({ ...fields, organization_id: organizationId, site_id: siteId, team_kind: input.teamKind });
  }
  if (result.error) {
    // 같은 순간 다른 사람이 먼저 넣음(부분 유일 인덱스) — 다시 읽게 한다.
    if (result.error.code === "23505") return { ok: false, reason: "conflict" };
    console.error("[work-conditions] save failed", { code: result.error.code });
    return { ok: false, reason: "error" };
  }
  await writeSettingLog(organizationId, actor.userId, { after, area: "work_conditions", before, siteId, teamKind: input.teamKind });
  revalidate();
  return { ok: true };
}

/** 지점 줄 통째로 지우기(현장 · 사무 둘 다). 그 지점 사람들은 회사 기본으로 내려간다. */
export async function deleteSiteWorkConditions(input: { siteId: string }): Promise<AssignOk | AssignFail> {
  return guardAssignAction("deleteSiteWorkConditions", () => deleteSiteWorkConditionsBody(input));
}

async function deleteSiteWorkConditionsBody(input: { siteId: string }): Promise<AssignOk | AssignFail> {
  const actor = await manager();
  if (!actor) return { ok: false, reason: "forbidden" };
  if (!input || !isUuid(input.siteId)) return { ok: false, reason: "invalid" };
  const { organizationId } = actor;
  const result = await getSupabaseServiceClient()
    .from("work_conditions")
    .delete()
    .eq("organization_id", organizationId)
    .eq("site_id", input.siteId)
    .select("team_kind, first_start_time");
  if (result.error) {
    console.error("[work-conditions] delete failed", { code: result.error.code });
    return { ok: false, reason: "error" };
  }
  if ((result.data ?? []).length > 0) {
    await writeSettingLog(organizationId, actor.userId, { area: "work_conditions", before: result.data, deleted: true, siteId: input.siteId });
  }
  revalidate();
  return { ok: true };
}

/** 소속 지점 — 사람마다 한 지점. siteId null = 지점 없음(회사 기본을 따른다). */
export async function saveMemberHomeSite(input: { userId: string; siteId: string | null }): Promise<AssignOk | AssignFail> {
  return guardAssignAction("saveMemberHomeSite", () => saveMemberHomeSiteBody(input));
}

async function saveMemberHomeSiteBody(input: { userId: string; siteId: string | null }): Promise<AssignOk | AssignFail> {
  const actor = await manager();
  if (!actor) return { ok: false, reason: "forbidden" };
  if (!input || !isUuid(input.userId)) return { ok: false, reason: "invalid" };
  const siteId = input.siteId ?? null;
  if (siteId !== null && !isUuid(siteId)) return { ok: false, reason: "invalid" };
  const { organizationId } = actor;
  if (siteId !== null) {
    const site = await siteOf(organizationId, siteId);
    if (!site?.active) return { ok: false, reason: "invalid" };
  }
  const service = getSupabaseServiceClient();
  const member = await service.from("memberships").select("home_site_id").eq("organization_id", organizationId).eq("user_id", input.userId).maybeSingle();
  if (member.error) throw new Error(member.error.message);
  if (!member.data) return { ok: false, reason: "invalid" };
  const before = member.data.home_site_id ?? null;
  if (before === siteId) return { ok: true };
  const result = await service.from("memberships").update({ home_site_id: siteId }).eq("organization_id", organizationId).eq("user_id", input.userId);
  if (result.error) {
    console.error("[work-conditions] home site save failed", { code: result.error.code });
    return { ok: false, reason: "error" };
  }
  await writeSettingLog(organizationId, actor.userId, { after: siteId, area: "home_site", before, userId: input.userId });
  revalidate();
  return { ok: true };
}
