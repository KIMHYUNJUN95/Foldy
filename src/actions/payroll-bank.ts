"use server";

import { isOrgAdminTier } from "@/lib/user-management-gate";
import { revalidatePath } from "next/cache";
import { logActivity } from "@/lib/activity-log";
import { getCurrentAppSession, hasOrganizationContext } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { attendanceCan } from "@/lib/attendance-review";
import { bankConfirmBlock, last4, parseBankInput, sameAccount, type BankChange, type BankField, type MemberBank } from "@/lib/payroll-bank";
import { loadBankHistory, MEMBER_BANK_SELECT, rowToMemberBank, type MemberBankRow } from "@/lib/payroll-bank-server";

/**
 * 급여 계좌 — 읽기 · 쓰기 · 확인(본인 내 계정 · PC 근태 › 시급 패널 · 모바일 사용자 상세 · 급여 준비가 같이 부른다 → src/actions).
 * 보기 = 본인 또는 `payroll.view`. 고치기 = 본인 또는 `payroll.manage`. 확인 = `payroll.manage`(본인 계좌는 어드민 단계만 — `canConfirmBank`, 0-J J3c).
 * 누가 바꾸든 확인 전(`pending`, 바꾼 사람 = `pending_changed_by`) — 바꾼 사람은 확인하지 못한다(`same_person`, 대표 제외).
 * 이체는 확인된 계좌로만(2026-12-02 급여 점검). 계좌 쓰기 · 확인과 바뀐 기록은 한 거래(`payroll_bank_save` · `payroll_bank_confirm`). 막히면 redirect 대신 `forbidden`. docs/product/39 §3-A · 40
 */

export type MemberBankDetail = {
  bank: MemberBank | null;
  history: BankChange[];
  /** 이 사람 계좌를 고칠 수 있는지(본인 또는 payroll.manage). */
  canEdit: boolean;
  /** 확인함을 누를 수 있는지(payroll.manage + 바꾼 사람이 아님). */
  canConfirm: boolean;
  /** 확인 권한은 있지만 내가 바꾼 변경이라 다른 담당자가 확인해야 함. */
  confirmBlockedSamePerson: boolean;
};

export type MemberBankResult =
  | ({ ok: true } & MemberBankDetail)
  | { ok: false; reason: "forbidden" | "invalid" | "not_member" | "same_person" | "error"; field?: BankField };

type Ctx = {
  service: ReturnType<typeof getSupabaseServiceClient>;
  organizationId: string;
  viewerId: string;
  /** 그 회사 어드민 단계인가(0-J J3c `isOrgAdminTier` — 본인 계좌 확정 · 바꾼 사람 예외). */
  viewerAdminTier: boolean;
  isSelf: boolean;
  canView: boolean;
  canManage: boolean;
};

async function context(userId: unknown): Promise<Ctx | null> {
  const session = await getCurrentAppSession();
  if (!session || !hasOrganizationContext(session) || typeof userId !== "string" || !userId) return null;
  const service = getSupabaseServiceClient();
  const organizationId = session.organization.id;
  const isSelf = userId === session.user.id;
  const [canView, canManage] = await Promise.all([
    attendanceCan(service, organizationId, session.user.id, "payroll.view"),
    attendanceCan(service, organizationId, session.user.id, "payroll.manage"),
  ]);
  return { service, organizationId, viewerId: session.user.id, viewerAdminTier: isOrgAdminTier(session.user), isSelf, canView, canManage };
}

async function isMember(ctx: Ctx, userId: string): Promise<boolean | null> {
  const res = await ctx.service
    .from("memberships")
    .select("user_id")
    .eq("organization_id", ctx.organizationId)
    .eq("user_id", userId)
    .limit(1);
  if (res.error) return null;
  return (res.data ?? []).length > 0;
}

async function readBank(ctx: Ctx, userId: string): Promise<{ ok: true; row: MemberBankRow | null } | { ok: false }> {
  const res = await ctx.service
    .from("member_bank_accounts")
    .select(MEMBER_BANK_SELECT)
    .eq("organization_id", ctx.organizationId)
    .eq("user_id", userId)
    .maybeSingle();
  if (res.error) return { ok: false };
  return { ok: true, row: (res.data as MemberBankRow | null) ?? null };
}

function confirmBlock(ctx: Ctx, row: MemberBankRow | null) {
  return bankConfirmBlock({
    adminTier: ctx.viewerAdminTier,
    viewerId: ctx.viewerId,
    isSelf: ctx.isSelf,
    canManage: ctx.canManage,
    pendingChangedBy: row?.pending ? (row.pending_changed_by ?? null) : null,
  });
}

async function detail(ctx: Ctx, userId: string, row: MemberBankRow | null): Promise<MemberBankResult> {
  const block = confirmBlock(ctx, row);
  return {
    ok: true,
    bank: row ? rowToMemberBank(row) : null,
    history: await loadBankHistory(ctx.service, ctx.organizationId, userId),
    canEdit: ctx.isSelf || ctx.canManage,
    canConfirm: block === null,
    confirmBlockedSamePerson: block === "same_person",
  };
}

/**
 * 계좌 기록 — 「계좌가 바뀌었다」만 남긴다. 은행 · 지점 · 번호 · 끝 4자리 · 이름은 넣지 않는다(값은 비움).
 * 자세한 이력은 계좌 기록 표(`member_bank_account_changes`)에 있다.
 */
async function logBank(
  ctx: Ctx,
  action: "payroll_bank_update" | "payroll_bank_confirm",
  userId: string,
  metadata: { by_self?: boolean; pending?: boolean; kind?: string },
  failed = false,
) {
  await logActivity({
    organizationId: ctx.organizationId,
    actorUserId: ctx.viewerId,
    feature: "payroll",
    action,
    targetType: "payroll_bank",
    targetId: userId,
    changes: action === "payroll_bank_update" ? [{ field: "bank_account", before: null, after: null }] : [],
    metadata: { subject_user_id: userId, ...metadata },
    ...(failed ? { result: "failed" as const, errorCode: "error" } : {}),
  });
}

/** setof 를 돌려주는 함수(rpc)의 첫 줄. */
function firstRow(data: unknown): MemberBankRow | null {
  return Array.isArray(data) && data.length > 0 ? (data[0] as MemberBankRow) : null;
}

function revalidate() {
  revalidatePath("/account");
  revalidatePath("/admin/attendance/payroll");
  revalidatePath("/admin/attendance/wages");
  revalidatePath("/mobile/payroll");
  revalidatePath("/mobile/users", "layout");
}

/** 한 사람 계좌 + 바뀐 기록 — 패널 · 시트를 열 때. */
export async function getMemberBank(input: { userId: string }): Promise<MemberBankResult> {
  const ctx = await context(input?.userId);
  if (!ctx) return { ok: false, reason: "forbidden" };
  if (!ctx.isSelf && !ctx.canView) return { ok: false, reason: "forbidden" };
  const member = await isMember(ctx, input.userId);
  if (member === null) return { ok: false, reason: "error" };
  if (!member) return { ok: false, reason: "not_member" };
  const read = await readBank(ctx, input.userId);
  if (!read.ok) return { ok: false, reason: "error" };
  return detail(ctx, input.userId, read.row);
}

/** 계좌 저장 — 누가 바꾸든 확인 전(이전에 확인한 계좌로 되돌린 건 제외). 바꾼 사람을 `pending_changed_by` 에 남긴다. */
export async function saveMemberBank(input: { userId: string; account: unknown }): Promise<MemberBankResult> {
  const ctx = await context(input?.userId);
  if (!ctx) return { ok: false, reason: "forbidden" };
  if (!ctx.isSelf && !ctx.canManage) return { ok: false, reason: "forbidden" };
  const parsed = parseBankInput(input.account);
  if (!parsed.ok) return { ok: false, reason: "invalid", field: parsed.field };
  const member = await isMember(ctx, input.userId);
  if (member === null) return { ok: false, reason: "error" };
  if (!member) return { ok: false, reason: "not_member" };
  const read = await readBank(ctx, input.userId);
  if (!read.ok) return { ok: false, reason: "error" };

  const next = parsed.account;
  const before = read.row ? rowToMemberBank(read.row) : null;
  if (before && sameAccount(before.current, next)) return detail(ctx, input.userId, read.row);

  // 누가 바꾸든 확인 전 — 단, 이전에 확인한 계좌로 되돌린 거면 확인할 게 없다(2026-12-02: 관리자 변경도 확인 전).
  const bySelf = ctx.isSelf;
  const pending = !sameAccount(before?.confirmed ?? null, next);
  // 계좌 쓰기 + 바뀐 기록 한 줄을 한 거래로 — `payroll_bank_save`(202612020101). 기록이 실패하면 계좌도 안 바뀐다.
  const saved = await ctx.service.rpc("payroll_bank_save", {
    p_org: ctx.organizationId,
    p_user: input.userId,
    p_actor: ctx.viewerId,
    p_account: {
      bank_name: next.bankName,
      branch_name: next.branchName,
      account_type: next.accountType,
      account_number: next.accountNumber,
      holder_kana: next.holderKana,
    },
    p_pending: pending,
    p_history: {
      kind: before ? "updated" : "created",
      by_self: bySelf,
      prev_bank_name: before?.current.bankName ?? null,
      prev_last4: before ? last4(before.current.accountNumber) : null,
      new_bank_name: next.bankName,
      new_last4: last4(next.accountNumber),
    },
  });
  const savedRow = firstRow(saved.data);
  if (saved.error || !savedRow) {
    console.error("[payroll-bank] save failed:", saved.error?.message);
    await logBank(ctx, "payroll_bank_update", input.userId, { by_self: bySelf, pending, kind: before ? "updated" : "created" }, true);
    return { ok: false, reason: "error" };
  }
  await logBank(ctx, "payroll_bank_update", input.userId, { by_self: bySelf, pending, kind: before ? "updated" : "created" });
  revalidate();
  return detail(ctx, input.userId, savedRow);
}

/** 바뀐 계좌를 (바꾼 사람이 아닌) 급여 담당이 확인 — 이 뒤로 이체에 새 계좌를 쓴다. 다섯 칸이 연 화면과 같을 때만. */
export async function confirmMemberBank(input: { userId: string }): Promise<MemberBankResult> {
  const ctx = await context(input?.userId);
  if (!ctx) return { ok: false, reason: "forbidden" };
  const read = await readBank(ctx, input.userId);
  if (!read.ok) return { ok: false, reason: "error" };
  const block = confirmBlock(ctx, read.row);
  if (block) return { ok: false, reason: block };
  if (!read.row) return { ok: false, reason: "invalid" };
  if (!read.row.pending) return detail(ctx, input.userId, read.row);
  // 확인 + 기록 한 줄을 한 거래로 — `payroll_bank_confirm`(202612020101). 연 화면의 다섯 칸 · 바꾼 사람이 그대로일 때만
  // (확인 창을 연 뒤 또 바뀌었으면 그 값은 확인하지 않는다 — 빈 결과).
  const saved = await ctx.service.rpc("payroll_bank_confirm", {
    p_org: ctx.organizationId,
    p_user: input.userId,
    p_actor: ctx.viewerId,
    p_expect: {
      bank_name: read.row.bank_name,
      branch_name: read.row.branch_name,
      account_type: read.row.account_type,
      account_number: read.row.account_number,
      holder_kana: read.row.holder_kana,
      pending_changed_by: read.row.pending_changed_by ?? null,
    },
  });
  if (saved.error) {
    console.error("[payroll-bank] confirm failed:", saved.error.message);
    await logBank(ctx, "payroll_bank_confirm", input.userId, {}, true);
    return { ok: false, reason: "error" };
  }
  const savedRow = firstRow(saved.data);
  if (!savedRow) {
    const again = await readBank(ctx, input.userId);
    return again.ok ? detail(ctx, input.userId, again.row) : { ok: false, reason: "error" };
  }
  await logBank(ctx, "payroll_bank_confirm", input.userId, {});
  revalidate();
  return detail(ctx, input.userId, savedRow);
}
