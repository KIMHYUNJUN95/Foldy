import { describe, expect, it } from "vitest";
import { requesterBlockedFromSlot, undoableSlot } from "@/lib/payroll-approval";
import { canChangePayrollApprovers } from "@/lib/payroll-settings-rules";

// 알바 급여 점검 수정(2026-12-02) — 결재자 설정 권한 · 「내 결재 취소」 칸 · 요청자 사장 칸 막기.
describe("canChangePayrollApprovers", () => {
  it("조직 대표(owner)만 결재자를 바꾼다 — 전무 · 플랫폼 개발자도 안 됨", () => {
    expect(canChangePayrollApprovers("owner")).toBe(true);
    for (const role of ["senior_managing_director", "developer_super_admin", "office_admin", "cs_staff", "field_manager", "staff", "part_time_staff"] as const) {
      expect(canChangePayrollApprovers(role)).toBe(false);
    }
  });
});

describe("undoableSlot", () => {
  const base = { senmuApprovedBy: "s", presidentApprovedBy: "p" };
  it("전무 칸 — 사장 결재 대기 중이고 내가 찍었을 때만", () => {
    expect(undoableSlot({ ...base, status: "approval_president", viewerId: "s" })).toBe("senmu");
    expect(undoableSlot({ ...base, status: "approval_president", viewerId: "x" })).toBeNull();
    expect(undoableSlot({ ...base, status: "paying", viewerId: "s" })).toBeNull();
  });
  it("사장 칸 — 지급 중이고 내가 찍었을 때만", () => {
    expect(undoableSlot({ ...base, status: "paying", viewerId: "p" })).toBe("president");
    expect(undoableSlot({ ...base, status: "paid", viewerId: "p" })).toBeNull();
    expect(undoableSlot({ ...base, status: "approval_senmu", viewerId: "p" })).toBeNull();
  });
  it("결재 칸이 비어 있으면 없음", () => {
    expect(undoableSlot({ status: "paying", senmuApprovedBy: null, presidentApprovedBy: null, viewerId: "p" })).toBeNull();
  });
});

describe("requesterBlockedFromSlot", () => {
  it("결재를 요청한 사람은 사장 칸을 찍지 못한다", () => {
    expect(requesterBlockedFromSlot("president", "u1", "u1", "office_admin")).toBe(true);
    expect(requesterBlockedFromSlot("president", "u1", "u2", "office_admin")).toBe(false);
    expect(requesterBlockedFromSlot("senmu", "u1", "u1", "office_admin")).toBe(false);
    expect(requesterBlockedFromSlot("president", null, "u1", "office_admin")).toBe(false);
    // 대표는 예외 — 요청하고 사장 칸도 찍을 수 있다(최종 책임자). 전무 · 플랫폼 개발자는 예외 없음.
    expect(requesterBlockedFromSlot("president", "u1", "u1", "owner")).toBe(false);
    expect(requesterBlockedFromSlot("president", "u1", "u1", "senior_managing_director")).toBe(true);
    expect(requesterBlockedFromSlot("president", "u1", "u1", "developer_super_admin")).toBe(true);
  });
});
