import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  updates: vi.fn(), insert: vi.fn(), notify: vi.fn(), log: vi.fn(), refresh: vi.fn(), owner: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.refresh }));
vi.mock("@/lib/supabase/service", () => ({
  getSupabaseServiceClient: () => ({ from: () => ({ insert: mocks.insert }) }),
}));
vi.mock("@/lib/session", () => ({
  getCurrentAppSession: async () => ({
    capabilities: [], organization: { id: "org" }, user: { id: "me", role: "office_admin" }, enabledFeatures: ["tasks"],
  }),
  hasOrganizationContext: () => true,
}));
vi.mock("@/lib/tasks", () => ({
  getTaskDetail: async () => ({ id: "t1", title: "test", updates: mocks.updates(), participants: [{ userId: "other" }] }),
}));
vi.mock("@/lib/notifications/create", () => ({ notifyTaskParticipants: mocks.notify }));
vi.mock("@/lib/task-activity", () => ({ logTaskActivity: mocks.log }));
vi.mock("@/lib/request-image-owners", () => ({ newRequestImagesOwnedBy: mocks.owner }));

const { addTaskUpdate } = await import("@/app/mobile/tasks/[id]/actions");
beforeEach(() => {
  vi.resetAllMocks();
  mocks.insert.mockResolvedValue({ error: null });
  mocks.owner.mockResolvedValue(true);
  mocks.updates.mockReturnValue([]);
});
function note() {
  const form = new FormData();
  form.set("taskId", "t1");
  form.set("body", "hello");
  return form;
}
it("저장 실패 시 알림과 활동 기록을 남기지 않는다", async () => {
  mocks.insert.mockResolvedValueOnce({ error: { message: "failed" } }).mockRejectedValueOnce(Error());
  expect(await addTaskUpdate(note())).toBe(false);
  expect(await addTaskUpdate(note())).toBe(false);
  expect(mocks.notify).not.toHaveBeenCalled();
  expect(mocks.log).not.toHaveBeenCalled();
  expect(mocks.refresh).not.toHaveBeenCalled();
});
it("다른 경로 사진을 본문만으로 저장하지 않는다", async () => {
  const data = note();
  data.append("imageUrls", "https://example.org/foreign.jpg");
  expect(await addTaskUpdate(data)).toBe(false);
  expect(mocks.insert).not.toHaveBeenCalled();
});
it("저장 뒤 알림이 실패해도 성공을 돌려주고 화면과 활동 기록을 갱신한다", async () => {
  mocks.notify.mockRejectedValueOnce(Error());
  expect(await addTaskUpdate(note())).toBe(true);
  expect(mocks.insert).toHaveBeenCalledOnce();
  expect(mocks.notify).toHaveBeenCalledOnce();
  expect(mocks.log).toHaveBeenCalledOnce();
  expect(mocks.refresh).toHaveBeenCalledWith("/mobile/tasks/t1");
});

it("응답 유실 후 같은 기록만 성공 처리하고 후속 작업을 반복하지 않는다", async () => {
  const id = "12345678-0000-4000-8000-000000000000";
  const data = note();
  data.set("noteId", id);
  const entry = { id, byUserId: "me", type: "note", body: "hello", imageUrls: [] };
  mocks.updates.mockReturnValueOnce([{ ...entry, byUserId: "other" }]).mockReturnValue([entry]);
  expect(await addTaskUpdate(data)).toBe(false);
  expect(await addTaskUpdate(data)).toBe(true);
  expect(mocks.insert).not.toHaveBeenCalled();
  data.set("body", "different");
  expect(await addTaskUpdate(data)).toBe(false);
  expect(mocks.notify).not.toHaveBeenCalled();
  expect(mocks.log).not.toHaveBeenCalled();
});
