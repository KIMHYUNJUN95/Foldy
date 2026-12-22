import { afterEach, expect, it, vi } from "vitest";
import { MOBILE_TASK_UPLOAD_DIR } from "@/lib/request-image-folders";
import { newRequestImagesOwnedBy } from "@/lib/request-image-owners";
vi.mock("server-only", () => ({}));

function fixture(age: number) {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://test.supabase.co");
  const path = `org/task-update-images/${MOBILE_TASK_UPLOAD_DIR}/mobile-v1-photo.jpg`;
  const url = "https://test.supabase.co/storage/v1/object/public/request-images/" + path;
  const info = vi.fn(async () => ({ data: { createdAt: new Date(Date.now() - age).toISOString() }, error: null }));
  const rpc = vi.fn(async () => ({ data: [{ name: path, owner_id: "user" }], error: null }));
  const client = { rpc, storage: { from: () => ({ info }) } };
  return { url, info, client };
}
afterEach(() => vi.unstubAllEnvs());
it("24시간 된 미연결 사진은 거절하고 기존 기록 재전송은 허용한다", async () => {
  const { url, info, client } = fixture(86_400_000);
  expect(await newRequestImagesOwnedBy(client, [url], [], "user")).toBe(false);
  expect(await newRequestImagesOwnedBy(client, [url], [url], "user")).toBe(true);
  expect(info).toHaveBeenCalledOnce();
});
it("본인 확인 뒤에만 저장소 시각을 확인하며 읽기 실패 시 저장하지 않는다", async () => {
  const { url, info, client } = fixture(1000);
  expect(await newRequestImagesOwnedBy(client, [url], [], "other")).toBe(false);
  expect(info).not.toHaveBeenCalled();
  expect(await newRequestImagesOwnedBy(client, [url], [], "user")).toBe(true);
  info.mockRejectedValueOnce(Error("offline"));
  expect(await newRequestImagesOwnedBy(client, [url], [], "user")).toBe("error");
});
