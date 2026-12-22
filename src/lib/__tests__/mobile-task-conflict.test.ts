import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  version: "2026-12-22T10:00:00.123456+09:00",
  eq: vi.fn(), update: vi.fn(), cleanup: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw Error(url); } }));
vi.mock("@/lib/session", () => ({
  getCurrentAppSession: async () => ({
    capabilities: [], organization: { id: "org" }, user: { id: "me", role: "office_admin" }, enabledFeatures: ["tasks"],
  }),
  hasOrganizationContext: () => true,
}));
vi.mock("@/lib/supabase/service", () => ({
  getSupabaseServiceClient: () => ({ from: () => ({
    update: state.update, eq: state.eq, select() { return this; },
    maybeSingle: async () => ({ data: null, error: null }),
  }) }),
}));
vi.mock("@/lib/tasks", () => ({
  getTaskDetail: async () => ({ id: "t", updatedAt: state.version, imageUrls: [], status: "open" }),
  canEditTaskCore: () => true, resolveRecurrenceRule: () => null, taskTimeWithoutDate: () => false,
  normalizeTaskDateTime: () => ({}), taskAnchorDateInput: () => null, taskNeedsRecurrenceDate: () => false,
}));
vi.mock("@/lib/task-linked-context", () => ({ linkedContextBelongsToOrg: async () => true }));
vi.mock("@/lib/task-images", () => ({ cleanupRemovedTaskImages: state.cleanup, mergeTaskImageUrls: () => [] }));
vi.mock("@/lib/request-image-owners", () => ({ newRequestImagesOwnedBy: async () => true }));
vi.mock("@/lib/task-create", () => ({ createTaskRecord: async () => ({ ok: false, error: "save_failed" }) }));
const { updateTaskCore } = await import("@/app/mobile/tasks/[id]/actions");
const { createTask } = await import("@/app/mobile/tasks/new/actions");
beforeEach(() => {
  vi.clearAllMocks();
  state.eq.mockReturnThis();
  state.update.mockReturnThis();
});
function form() {
  const data = new FormData();
  data.set("taskId", "t");
  data.set("title", "test");
  return data;
}
it("버전 누락 또는 마이크로초 차이도 쓰기 전에 거절한다", async () => {
  const data = form();
  await expect(updateTaskCore(data)).rejects.toThrow("error=save_failed&conflict=1");
  data.set("expectedUpdatedAt", state.version.replace("456", "455"));
  await expect(updateTaskCore(data)).rejects.toThrow("error=save_failed&conflict=1");
  expect(state.update).not.toHaveBeenCalled();
});
it("조회 뒤에 변경된 업무는 저장과 사진 삭제를 중단한다", async () => {
  const data = form();
  data.set("expectedUpdatedAt", state.version);
  await expect(updateTaskCore(data)).rejects.toThrow("error=save_failed&conflict=1");
  expect(state.eq.mock.calls).toEqual([["id","t"],["organization_id","org"],["updated_at",state.version]]);
  expect(state.cleanup).not.toHaveBeenCalled();
});
it("생성 실패 후 프로젝트·구역·지시 맥락을 유지한다", async () => {
  const data = form();
  data.set("projectId", "a&b");
  data.set("sectionId", "s");
  data.set("directive", "0");
  data.set("draftDirective", "1");
  data.set("draftSeed", "a".repeat(64));
  await expect(createTask(data)).rejects.toThrow(`/mobile/tasks/new?error=save_failed&seed=${"a".repeat(64)}&project=a%26b&section=s&directive=1`);
});
