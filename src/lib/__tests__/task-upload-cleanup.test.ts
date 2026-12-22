import { afterEach, expect, it, vi } from "vitest";
import { cleanupTaskUploads } from "@/lib/task-upload-cleanup";
import { MOBILE_TASK_UPLOAD_DIR } from "@/lib/request-image-folders";
import { storagePublicObjectUrl } from "@/lib/storage-public-url";

const now = new Date("2026-12-22T12:00:00Z");
const org = "a4fcdf21-f25d-4375-823c-ea94463fda63";
const file = (n: number) => `mobile-v1-12345678-1234-4123-8123-12345678901${n}.jpg`;
const old = { id: "object", created_at: "2026-12-10T00:00:00Z", updated_at: "2026-12-10T00:00:00Z" };

function fixture(fail = false) {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://test.supabase.co");
  const remove = vi.fn(async () => ({ error: null }));
  const list = vi.fn(async (dir: string) => {
    expect(dir).toMatch(new RegExp(`^${org}/task(-update)?-images/${MOBILE_TASK_UPLOAD_DIR}$`));
    return { data: [
      { ...old, name: file(1) },
      { ...old, name: file(2) },
      { ...old, name: file(3), updated_at: "2026-12-20T12:00:00Z" },
      { ...old, name: file(4), created_at: "invalid" },
      { ...old, name: "../" + file(5) },
      { ...old, name: "legacy.jpg" },
      { ...old, name: file(6), id: null },
    ] };
  });
  const service = {
    storage: { from: () => ({ list, remove }) },
    from(table: string) {
      const folder = table === "tasks" ? "task-images" : "task-update-images";
      const url = storagePublicObjectUrl("request-images", `${org}/${folder}/${MOBILE_TASK_UPLOAD_DIR}/${file(2)}`);
      let done = false;
      const q = {
        count: 1, select: () => q, order: () => q, filter: () => q,
        eq(key: string, id: string) {
          if (table !== "organizations") {
            expect(key).toBe(table === "tasks" ? "organization_id" : "tasks.organization_id");
            expect(id).toBe(org);
          }
          return q;
        },
        range: () => ({ data: [{ id: org }] }),
        gt: () => { done = true; return q; },
        limit: () => ({ data: done ? [] : [{ id: "row", image_urls: [url + "?old"] }], error: fail ? { message: "test" } : null }),
      };
      return q;
    },
  };
  return { service: service as unknown as Parameters<typeof cleanupTaskUploads>[0], remove, list };
}
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

it("두 폴더에서 48시간 넘은 미참조 전용 파일만 정리한다", async () => {
  const { service, remove } = fixture();
  expect(await cleanupTaskUploads(service, now)).toMatchObject({ candidates: 4, failed: 0 });
  expect(remove.mock.calls).toEqual(["task-images", "task-update-images"].map(folder =>
    [[`${org}/${folder}/${MOBILE_TASK_UPLOAD_DIR}/${file(1)}`]]));
});
it("참조 조회 실패나 주소 설정 누락 시 파일을 지우지 않는다", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const { service, remove } = fixture(true);
  await cleanupTaskUploads(service, now);
  expect(remove).not.toHaveBeenCalled();
  const missing = fixture();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
  await cleanupTaskUploads(missing.service, now);
  expect(missing.remove).not.toHaveBeenCalled();
});
