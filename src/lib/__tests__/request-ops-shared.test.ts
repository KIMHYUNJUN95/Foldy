// 업무 요청(고장 · 분실물 · 주문 · 삭제) 쓰기의 본체 — docs/planning/23a-rn-r2-design.md §7-30
//
// 본체는 `"use server"` 밖에 있고 웹 액션과 직원 앱 API 가 같은 함수를 부른다. 보는 것:
//  ① 웹 액션은 세션만 확인하고 본체를 부르는 껍데기다(판정 · 저장 · 로그 · 알림을 따로 갖지 않는다).
//  ② 본체는 쿠키를 읽지 않고, 표를 읽고 쓰는 모든 줄에 회사 조건을 건다.
//  ③ DB 정책이 두 회사를 다 보여 줘도(로컬 점검에서 확인한 빈틈 — 고장 · 주문 표) 본체는 고른 회사가 아닌 기록을 읽지도 고치지도 지우지도 않는다.
//  ④ 읽기 함수는 넘겨받은 클라이언트를 쓰고 회사 조건을 건다.
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase } from "./fake-supabase";

const state = vi.hoisted(() => ({ logs: [] as unknown[], notified: [] as string[], revalidated: [] as string[], cookieReads: 0 }));

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: (path: string) => void state.revalidated.push(path) }));
vi.mock("next/headers", () => ({
  headers: async () => (state.cookieReads++, new Headers()),
  cookies: async () => (state.cookieReads++, { get: () => undefined, getAll: () => [] }),
}));
vi.mock("@/lib/activity-log", () => ({ logActivityAfterResponse: async (entry: unknown) => void state.logs.push(entry) }));
vi.mock("@/lib/maintenance-access", () => ({ canHandleMaintenance: async () => true }));
vi.mock("@/lib/order-permissions", () => ({ canProcessOrders: async () => true }));
vi.mock("@/lib/storage-url-guard", () => ({ isOwnStoragePublicUrl: () => true, storagePathFromPublicUrl: () => null }));
vi.mock("@/lib/notifications/maintenance-urgent", () => ({ scheduleMaintenanceUrgentClose: () => void state.notified.push("urgent") }));
vi.mock("@/lib/notifications/sources/maintenance-resolved", () => ({
  maintenanceBecameResolved: () => true,
  scheduleMaintenanceResolved: () => void state.notified.push("resolved"),
}));
vi.mock("@/lib/notifications/sources/lost-items", () => ({ scheduleLostItemReturned: () => void state.notified.push("returned") }));
vi.mock("@/lib/notifications/sources/orders", () => ({ scheduleOrderRejectedNotification: () => void state.notified.push("rejected") }));
vi.mock("@/lib/supabase/service", () => ({
  getSupabaseServiceClient: () => {
    throw new Error("service client must not be needed for a refused request");
  },
}));
// 쿠키 세션 클라이언트를 만들면 실패 — 읽기 함수가 넘겨받은 클라이언트를 쓰는지 본다.
vi.mock("@/lib/supabase/server", () => ({
  getSupabaseServerClient: async () => {
    throw new Error("cookie client must not be created");
  },
  getSessionSupabaseClient: async () => {
    throw new Error("cookie client must not be created");
  },
}));

import { updateLostItemHandlingCore } from "@/lib/lost-item-handling-ops";
import { getLostItemById, getMyLostItems, getOrgLostItems } from "@/lib/lost-found";
import { updateMaintenanceHandlingCore } from "@/lib/maintenance-handling-ops";
import { getMaintenanceReportById, getMyMaintenanceReports, getOrgMaintenanceReports } from "@/lib/maintenance-reports";
import { updateOrderDeliveryCore, updateOrderStatusCore } from "@/lib/order-ops";
import { getOrderRequestById, getOrgOrderRequests } from "@/lib/order-requests";
import { deleteRequestRowCore } from "@/lib/request-delete-ops";
import type { AppSession } from "@/lib/session";

const ORG_A = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";
const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ID_A = "00000000-0000-4000-8000-00000000000a";
const ID_B = "00000000-0000-4000-8000-00000000000b";

// 두 회사 소속 — 지금 고른 회사는 ORG_A. 권한은 모두 있다(권한이 아니라 회사 조건이 막는지 본다).
const session = {
  capabilities: ["lost_found.handle", "request.delete_any", "maintenance.handle"],
  organization: { id: ORG_A, name: "A" },
  user: { id: USER, name: "두 회사", role: "admin" },
} as unknown as AppSession;

const base = (org: string, id: string) => ({ id, organization_id: org, reported_by_user_id: USER, created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z" });
const seed = () => ({
  maintenance_reports: [ORG_A, ORG_B].map((org, i) => ({ ...base(org, i ? ID_B : ID_A), status: "open", issue_title: `고장-${org.slice(0, 2)}`, resolution_image_urls: [], resolution_memo: null })),
  lost_items: [ORG_A, ORG_B].map((org, i) => ({ ...base(org, i ? ID_B : ID_A), status: "stored", item_name: `지갑-${org.slice(0, 2)}`, handling_memo: null, handling_image_urls: [] })),
  order_requests: [ORG_A, ORG_B].map((org, i) => ({ ...base(org, i ? ID_B : ID_A), status: "requested", title: `주문-${org.slice(0, 2)}`, building_name: "B", room_label: "1", image_urls: [] })),
  profiles: [{ id: USER, name: "두 회사" }],
});

// 정책이 두 회사를 다 보여 주는 DB — 가짜 표는 회사로 거르지 않는다. 막는 것은 본체의 회사 조건뿐이다.
let fake = createFakeSupabase(seed());
const db = () => fake.client as never;
beforeEach(() => {
  fake = createFakeSupabase(seed());
  state.logs = [];
  state.notified = [];
  state.revalidated = [];
  state.cookieReads = 0;
});
const untouched = () => {
  expect(fake.tables).toEqual(seed());
  expect(state.logs).toEqual([]);
  expect(state.notified).toEqual([]);
  expect(state.cookieReads).toBe(0);
};

describe("본체 — 고른 회사가 아닌 기록은 없는 것으로 본다(DB 정책과 별개)", () => {
  it("고장 처리", async () => {
    expect(await updateMaintenanceHandlingCore(session, db(), { reportId: ID_B, status: "closed", memo: "x", resolutionImageUrls: [] })).toEqual({ ok: false, error: "not_found" });
    untouched();
  });

  it("분실물 처리", async () => {
    expect(await updateLostItemHandlingCore(session, db(), { itemId: ID_B, status: "disposal_scheduled", memo: "x", handlingImageUrls: [] })).toEqual({ ok: false, error: "not_found" });
    untouched();
  });

  it("주문 상태 · 배송일", async () => {
    expect(await updateOrderStatusCore(session, db(), { orderId: ID_B, targetStatus: "approved" })).toEqual({ ok: false, error: "not_found" });
    expect(await updateOrderDeliveryCore(session, db(), { orderId: ID_B, deliveryDate: "2027-01-05" })).toEqual({ ok: false, error: "not_found" });
    untouched();
  });

  it("삭제 — 세 표 모두", async () => {
    for (const table of ["maintenance_reports", "lost_items", "order_requests"] as const) {
      expect(await deleteRequestRowCore(session, db(), table, ID_B)).toEqual({ ok: false, error: "not_found" });
    }
    untouched();
  });

  it("같은 본체가 고른 회사의 기록은 처리한다(막는 것이 회사 조건이라는 확인)", async () => {
    expect(await updateOrderStatusCore(session, db(), { orderId: ID_A, targetStatus: "approved" })).toEqual({ ok: true, status: "approved" });
    expect(fake.tables.order_requests.map((row) => row.status)).toEqual(["approved", "requested"]);
    expect(state.logs).toHaveLength(1);
    expect(state.cookieReads).toBe(0);
  });
});

describe("읽기 — 넘겨받은 클라이언트로, 고른 회사 것만", () => {
  it("목록 · 상세 · 내 것 모두 다른 회사 기록을 돌려주지 않는다", async () => {
    const ids = (rows: { id: string }[]) => rows.map((row) => row.id);
    expect(ids(await getOrgMaintenanceReports(session, {}, db()))).toEqual([ID_A]);
    expect(ids(await getMyMaintenanceReports(session, {}, db()))).toEqual([ID_A]);
    expect(await getMaintenanceReportById(session, ID_B, db())).toBeNull();
    expect((await getMaintenanceReportById(session, ID_A, db()))?.id).toBe(ID_A);

    expect(ids(await getOrgLostItems(session, {}, db()))).toEqual([ID_A]);
    expect(ids(await getMyLostItems(session, {}, db()))).toEqual([ID_A]);
    expect(await getLostItemById(session, ID_B, db())).toBeNull();

    expect(ids(await getOrgOrderRequests(session, {}, db()))).toEqual([ID_A]);
    expect(await getOrderRequestById(session, ID_B, db())).toBeNull();
    expect((await getOrderRequestById(session, ID_A, db()))?.id).toBe(ID_A);
    expect(state.cookieReads).toBe(0);
  });
});

describe("구조", () => {
  const read = (file: string) => readFileSync(join(process.cwd(), file), "utf8").replace(/^\uFEFF/, "");
  const OPS = ["src/lib/maintenance-handling-ops.ts", "src/lib/lost-item-handling-ops.ts", "src/lib/order-ops.ts", "src/lib/request-delete-ops.ts"];
  const SHELLS: [file: string, cores: string[]][] = [
    ["src/app/mobile/requests/maintenance/actions.ts", ["updateMaintenanceHandlingCore(session,"]],
    ["src/app/mobile/requests/lost-found/actions.ts", ["updateLostItemHandlingCore(session,"]],
    ["src/actions/orders.ts", ["updateOrderStatusCore(session,", "updateOrderDeliveryCore(session,"]],
    ["src/actions/request-delete.ts", ["deleteRequestRowCore(session,"]],
  ];

  it("본체는 서버 액션 파일이 아니고 쿠키 세션 · 쿠키 클라이언트를 만들지 않는다", () => {
    for (const file of OPS) {
      const text = read(file);
      expect(text.startsWith('import "server-only";'), file).toBe(true);
      expect(text, file).not.toMatch(/^["']use server["']/m);
      expect(text, file).not.toMatch(/getCurrentAppSession\(|getSupabaseServerClient\(|getSessionSupabaseClient\(|next\/headers|redirect\(/);
    }
  });

  it("본체가 요청 표를 읽고 쓰는 모든 줄에 회사 조건이 있다", () => {
    for (const file of OPS) {
      const text = read(file);
      const chains = text.split(/\n\s*\.from\(/).slice(1).map((rest) => rest.split(/;\n|\n\n/)[0]);
      const requestChains = chains.filter((chain) => /^("maintenance_reports"|"lost_items"|"order_requests"|table)\)/.test(chain));
      expect(requestChains.length, file).toBeGreaterThanOrEqual(2);
      for (const chain of requestChains) expect(chain, file).toContain('.eq("organization_id", session.organization.id)');
    }
  });

  it("웹 액션은 세션만 확인하고 본체를 부른다 — 표를 직접 만지지 않고 로그 · 알림 · 다시 그리기를 따로 갖지 않는다", () => {
    for (const [file, cores] of SHELLS) {
      const text = read(file);
      expect(text, file).toMatch(/^["']use server["'];/);
      for (const core of cores) expect(text, file).toContain(core);
      expect(text, file).not.toMatch(/\.from\(|logActivityAfterResponse\(|revalidatePath\(|schedule[A-Z]\w+\(/);
    }
  });

  it("웹 액션이 넘기는 클라이언트는 옮기기 전과 같다 — 분실물만 회사 머리말 클라이언트", () => {
    expect(read("src/app/mobile/requests/lost-found/actions.ts")).toContain("await getSessionSupabaseClient(session), input)");
    for (const file of ["src/app/mobile/requests/maintenance/actions.ts", "src/actions/orders.ts", "src/actions/request-delete.ts"]) {
      expect(read(file), file).toMatch(/Core\(session, await getSupabaseServerClient\(\),/);
    }
  });

  it("읽기 함수는 넘겨받은 클라이언트가 있으면 그것을 쓴다(없으면 지금처럼 쿠키 클라이언트)", () => {
    for (const file of ["src/lib/maintenance-reports.ts", "src/lib/lost-found.ts", "src/lib/order-requests.ts"]) {
      const text = read(file);
      expect(text, file).toContain("export type RequestReadClient = SupabaseClient<Database>;");
      // 클라이언트를 만드는 줄은 모두 `client ?? (…)` 꼴이다.
      const makes = text.split("\n").filter((line) => /await get(Session)?Supabase(Server)?Client\(/.test(line));
      expect(makes.length, file).toBeGreaterThan(0);
      for (const line of makes) expect(line, file).toContain("const supabase = client ?? (await ");
    }
  });
});
