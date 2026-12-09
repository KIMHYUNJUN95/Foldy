import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const manage = vi.hoisted(() => ({ value: true }));
vi.mock("@/lib/user-management-access", () => ({ actorCanManageUsersInOrg: async () => manage.value }));

import { canReviewStaffDocumentOf, canReviewStaffDocuments } from "@/lib/staff-documents/review-access";

/** 재류카드 확인 · 대신 올리기 문 — view + 사용자 관리 한 판정(docs/product/41 §4). */
const session = (capabilities: string[]) =>
  ({ capabilities, organization: { id: "o" }, user: { id: "u", role: "office_admin" } }) as never;

describe("canReviewStaffDocuments", () => {
  beforeEach(() => {
    manage.value = true;
  });
  it("view + 사용자 관리 둘 다 있어야 통과", async () => {
    expect(await canReviewStaffDocuments(session(["staff_documents.view"]))).toBe(true);
  });
  it("view 만 있으면 막는다", async () => {
    manage.value = false;
    expect(await canReviewStaffDocuments(session(["staff_documents.view"]))).toBe(false);
  });
  it("사용자 관리만 있으면 막는다", async () => {
    expect(await canReviewStaffDocuments(session([]))).toBe(false);
  });
});

/** 0-G G1(17e §5-1 G-D4) — 자기 서류는 누구도 스스로 확인 · 대신 올리기 하지 않는다(예전 개발자 예외 없앰). */
describe("canReviewStaffDocumentOf", () => {
  beforeEach(() => {
    manage.value = true;
  });
  const reviewer = (role: string, platformOperator = false) =>
    ({
      capabilities: ["staff_documents.view"],
      organization: { id: "o" },
      user: { id: "u", role, platformOperator },
    }) as never;
  it("다른 사람 서류는 view + 사용자 관리면 통과", async () => {
    expect(await canReviewStaffDocumentOf(reviewer("owner"), "other")).toBe(true);
  });
  it("자기 서류는 대표도 막는다", async () => {
    expect(await canReviewStaffDocumentOf(reviewer("owner"), "u")).toBe(false);
  });
  it("자기 서류는 플랫폼 운영자도 막는다", async () => {
    expect(await canReviewStaffDocumentOf(reviewer("owner", true), "u")).toBe(false);
  });
  it("권한이 없으면 남의 서류도 막는다", async () => {
    manage.value = false;
    expect(await canReviewStaffDocumentOf(reviewer("owner"), "other")).toBe(false);
  });
});
