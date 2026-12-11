// N1 — 알림 받는 사람(권한 키 하나) 공용 판정. 후보는 DB `notification_member_candidates`(활성 · 정지 아님 · 운영자 아님)가,
// 키는 단계 표(`tierCan`)가 정한다. 근태 · 직원 서류 · 버그 신고가 모두 이 한 곳을 쓴다(24a §0 「운영자는 늘 뺀다」).
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { notificationRecipientIdsWithCapability } from "@/lib/notifications/recipients-server";

function fakeService(result: { data: unknown; error: { code?: string; message: string } | null }) {
  const calls: { fn: string; args: unknown }[] = [];
  return {
    calls,
    client: {
      rpc: async (fn: string, args: unknown) => {
        calls.push({ fn, args });
        return result;
      },
    } as never,
  };
}

describe("notificationRecipientIdsWithCapability", () => {
  it("후보 함수에 회사 id 를 넘기고, 그 키가 있는 단계만 남긴다", async () => {
    const s = fakeService({
      data: [
        { user_id: "a", tier: "admin" },
        { user_id: "m", tier: "manager" },
        { user_id: "s", tier: "staff" },
      ],
      error: null,
    });
    const ids = await notificationRecipientIdsWithCapability(s.client, "org-1", "attendance.manage");
    expect(s.calls).toEqual([{ fn: "notification_member_candidates", args: { p_organization_id: "org-1" } }]);
    expect(ids).toContain("a");
    expect(ids).not.toContain("s");
  });

  it("읽기 실패면 아무에게도 보내지 않는다(닫기) + 오류 로그", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const s = fakeService({ data: null, error: { code: "XX", message: "down" } });
    expect(await notificationRecipientIdsWithCapability(s.client, "org-1", "payroll.view")).toEqual([]);
    expect(errors).toHaveBeenCalled();
    errors.mockRestore();
  });
});
