import { describe, expect, it } from "vitest";
import { tiersWithCapability, type Capability, type OrgTier } from "@/config/capabilities";

/**
 * 단계 × 기능 표 — 예전 「역할 × 기능 표」(2026-10-20 권한 정리 ③)를 0-J J6c 2단계에서 단계로 바꿨다. 단계 표(`TIER_CAPABILITIES`)를
 * 바꾸면 이 표가 깨진다 — 의도한 변경이면 이 표와 문서(17f §3-1)를 같이 고친다.
 */
const ADMIN_MANAGER: readonly OrgTier[] = ["admin", "manager"];
const ADMIN_ONLY: readonly OrgTier[] = ["admin"];

const EXPECTED: Partial<Record<Capability, readonly OrgTier[]>> = {
  "announcement.create": ADMIN_MANAGER,
  "announcement.manage": ADMIN_MANAGER,
  "cleaning.work": ["admin", "manager", "staff"],
  "cleaning.read_all": ADMIN_MANAGER,
  "cleaning.assign": ADMIN_MANAGER,
  "cleaning.force_complete": ADMIN_MANAGER,
  "linen.manage": ADMIN_MANAGER,
  "property_info.edit": ADMIN_MANAGER,
  "complaint.write": ADMIN_MANAGER,
  "complaint.manage": ADMIN_MANAGER,
  "complaint.comment": ADMIN_MANAGER,
  "request.delete_any": ADMIN_MANAGER,
  "bug.review": ADMIN_MANAGER,
  "board.manage": ADMIN_MANAGER,
  "ops_calendar.write": ADMIN_MANAGER,
  order_processor: ADMIN_MANAGER,
  "attendance.manage": ADMIN_ONLY,
  "payroll.view": ADMIN_ONLY,
  "payroll.manage": ADMIN_ONLY,
  "wages.manage": ADMIN_ONLY,
  "leave.approve": ADMIN_ONLY,
  "activity_log.view": ADMIN_ONLY,
};

describe("단계 × 기능 표", () => {
  for (const [capability, allowed] of Object.entries(EXPECTED) as [Capability, readonly OrgTier[]][]) {
    it(capability, () => {
      expect(tiersWithCapability(capability)).toEqual([...allowed]);
    });
  }

  it("판매 캘린더 바꾸기는 보기와 같은 단계(5-1 — 오늘 쓰는 사람은 그대로)", () => {
    expect(tiersWithCapability("ops_calendar.write")).toEqual(tiersWithCapability("ops_calendar.view"));
  });
});
