import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "./fake-supabase";

/** 활동 로그(docs/product/57) 3단계 B — 급여 계좌 변경(값은 비움 · 실패도 남김) · 신분 서류 대신 올리기(서류 번호 · 사진 경로 없음). */
const state = vi.hoisted(() => ({
  log: vi.fn(async (entry: Record<string, unknown>) => void entry),
  rpcFails: false,
}));

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/activity-log", () => ({ logActivity: state.log, logActivityAfterResponse: state.log }));
vi.mock("@/lib/session", () => ({
  getCurrentAppSession: async () => ({
    organization: { id: ORG },
    user: { id: ADMIN, name: "Kim", role: "owner" },
    capabilities: [],
  }),
  hasOrganizationContext: () => true,
}));
vi.mock("@/lib/attendance-review", () => ({ attendanceCan: async () => true }));
vi.mock("@/lib/payroll-bank-server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/payroll-bank-server")>()),
  loadBankHistory: async () => [],
}));
vi.mock("@/lib/staff-documents/review-access", () => ({
  canReviewStaffDocuments: async () => true,
  canReviewStaffDocumentOf: async (s: { user: { id: string } }, subject: string) => subject !== s.user.id && true,
}));
vi.mock("@/lib/staff-documents/roster-server", () => ({
  loadUploadTarget: async () => ({ userId: MEMBER, name: "Lee", kind: "my_number_card", nameEn: "", nameJa: "リー", birthDate: "1990-01-01" }),
}));

const ORG = "00000000-0000-4000-8000-000000000001";
const ADMIN = "00000000-0000-4000-8000-000000000002";
const MEMBER = "00000000-0000-4000-8000-000000000003";
const DOC = "00000000-0000-4000-8000-000000000004";

let fake: ReturnType<typeof createFakeSupabase>;
const storage = { list: vi.fn(), remove: vi.fn(async () => ({ data: [], error: null })) };
vi.mock("@/lib/supabase/service", () => ({
  getSupabaseServiceClient: () => ({
    ...fake.client,
    rpc: async (name: string, args: Record<string, unknown>) => {
      fake.rpcCalls.push({ name, args });
      if (state.rpcFails) return { data: null, error: { message: "boom" } };
      if (name === "payroll_bank_save") {
        const a = args.p_account as Record<string, string>;
        return {
          data: [{ organization_id: ORG, user_id: MEMBER, ...a, pending: true, pending_changed_by: ADMIN, confirmed: null }],
          error: null,
        };
      }
      return { data: true, error: null };
    },
    storage: { from: () => storage },
  }),
}));

import { saveMemberBank } from "@/actions/payroll-bank";
import { saveStaffIdDocumentByAdmin } from "@/actions/staff-documents";

const account = {
  bankName: "みずほ銀行",
  branchName: "新宿支店",
  accountType: "ordinary",
  accountNumber: "1234567",
  holderKana: "リー アン",
};

beforeEach(() => {
  state.log.mockClear();
  state.rpcFails = false;
  fake = createFakeSupabase({
    memberships: [{ organization_id: ORG, user_id: MEMBER, status: "active" }],
    member_bank_accounts: [],
    staff_id_documents: [],
  });
});

describe("saveMemberBank — 활동 로그", () => {
  it("바뀌면 payroll_bank_update 한 줄 — 바뀐 칸은 bank_account, 값은 비움(번호 · 은행 이름 없음)", async () => {
    const result = await saveMemberBank({ userId: MEMBER, account });
    expect(result.ok).toBe(true);
    expect(state.log).toHaveBeenCalledTimes(1);
    const entry = state.log.mock.calls[0][0];
    expect(entry).toEqual({
      organizationId: ORG,
      actorUserId: ADMIN,
      feature: "payroll",
      action: "payroll_bank_update",
      targetType: "payroll_bank",
      targetId: MEMBER,
      changes: [{ field: "bank_account", before: null, after: null }],
      metadata: { subject_user_id: MEMBER, by_self: false, pending: true, kind: "created" },
    });
    const text = JSON.stringify(entry);
    for (const secret of ["1234567", "4567", "みずほ", "新宿", "リー アン"]) expect(text).not.toContain(secret);
  });

  it("저장이 실패해도 실패 한 줄", async () => {
    state.rpcFails = true;
    const result = await saveMemberBank({ userId: MEMBER, account });
    expect(result).toEqual({ ok: false, reason: "error" });
    expect(state.log).toHaveBeenCalledTimes(1);
    expect(state.log.mock.calls[0][0]).toMatchObject({ action: "payroll_bank_update", result: "failed", errorCode: "error" });
  });
});

describe("saveStaffIdDocumentByAdmin — 활동 로그", () => {
  const front = `${ORG}/${MEMBER}/${DOC}/front-abc123.jpg`;

  it("올리기가 끝나면 staff_document.upload 한 줄 — 서류 id · 종류만(사진 경로 없음)", async () => {
    storage.list.mockResolvedValue({ data: [{ name: "front-abc123.jpg" }], error: null });
    const result = await saveStaffIdDocumentByAdmin({
      userId: MEMBER,
      documentId: DOC,
      frontPath: front,
      backPath: null,
      fields: { expiresOn: "2030-01-01" },
    } as never);
    expect(result).toEqual({ ok: true });
    expect(state.log).toHaveBeenCalledTimes(1);
    const entry = state.log.mock.calls[0][0];
    expect(entry).toEqual({
      organizationId: ORG,
      actorUserId: ADMIN,
      feature: "staff_documents",
      action: "staff_document.upload",
      targetType: "staff_document",
      targetId: DOC,
      metadata: { subject_user_id: MEMBER, kind: "my_number_card" },
    });
    expect(JSON.stringify(entry)).not.toContain("front-");
  });

  it("사진이 없으면 로그 없음", async () => {
    storage.list.mockResolvedValue({ data: [], error: null });
    const result = await saveStaffIdDocumentByAdmin({
      userId: MEMBER,
      documentId: DOC,
      frontPath: front,
      backPath: null,
      fields: { expiresOn: "2030-01-01" },
    } as never);
    expect(result).toEqual({ ok: false, errorKey: "photo_missing" });
    expect(state.log).not.toHaveBeenCalled();
  });
});
