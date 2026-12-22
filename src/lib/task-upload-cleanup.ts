import type { getSupabaseServiceClient } from "@/lib/supabase/service";
import { MOBILE_TASK_UPLOAD_DIR } from "@/lib/request-image-folders";
import { storagePublicObjectUrl } from "@/lib/storage-public-url";
import {
  cleanupRemovedTaskImages, cleanupRemovedTaskUpdateImages,
  REQUEST_IMAGE_BUCKET, type TaskImageFolder,
} from "@/lib/task-images";

type Service = ReturnType<typeof getSupabaseServiceClient>;
const DAY = 86_400_000;
const FILE = /^mobile-v1-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.[a-z0-9]{1,12}$/;
const PAGE = 200;
const ORGS = 8;

async function scan(service: Service, id: string, folder: TaskImageFolder, now: number) {
  const dir = `${id}/${folder}/${MOBILE_TASK_UPLOAD_DIR}`;
  const bucket = service.storage.from(REQUEST_IMAGE_BUCKET);
  const list = (offset: number) => bucket.list(dir, {
    offset, limit: PAGE, sortBy: { column: "name", order: "asc" },
  });
  const first = await list(0);
  if (first.error || !first.data) throw Error("task_upload_list");
  const entries = first.data.slice();
  if (entries.length === PAGE) {
    // 앞쪽이 전부 저장된 파일이어도 뒤쪽을 표본 검사한다. 작은 페이지 번호에 더 자주 접근한다.
    const page = Math.floor(1 / Math.max(Math.random(), 1 / 10000));
    const extra = await list(page * PAGE);
    if (extra.error || !extra.data) throw Error("task_upload_list");
    entries.push(...extra.data);
  }
  const urls: string[] = [];
  for (const file of entries) {
    if (!file.id || !file.created_at || !file.updated_at || !FILE.test(file.name)) continue;
    const latest = Math.max(Date.parse(file.created_at), Date.parse(file.updated_at));
    if (!Number.isFinite(latest) || latest >= now - 2 * DAY) continue;
    const url = storagePublicObjectUrl(REQUEST_IMAGE_BUCKET, `${dir}/${file.name}`);
    if (url) urls.push(url);
  }
  if (urls.length) {
    const cleanup = folder === "task-images" ? cleanupRemovedTaskImages : cleanupRemovedTaskUpdateImages;
    await cleanup(service, urls, id);
  }
  return urls.length;
}

// 인증된 일일 정리만 호출한다. 정리 대상은 요청 본문이 아닌 저장소 목록에서 고른다.
export async function cleanupTaskUploads(service: Service, now: Date) {
  const deadline = Date.now() + 8000;
  const { count, error } = await service.from("organizations").select("id", { count: "exact", head: true }).eq("status", "active");
  if (error || count === null) throw Error("task_upload_org_count");
  const stats = { organizations: 0, candidates: 0, failed: 0 };
  if (!count) return stats;
  const start = Math.floor(now.getTime() / DAY) % count;
  const size = Math.min(count, ORGS);
  const read = async (start: number, end: number) => {
    const result = await service.from("organizations").select("id").eq("status", "active").order("id").range(start, end);
    if (result.error || !result.data) throw Error("task_upload_org_read");
    return result.data;
  };
  const orgs = await read(start, Math.min(count, start + size) - 1);
  if (start + size > count) orgs.push(...await read(0, start + size - count - 1));
  for (const { id } of orgs) {
    if (Date.now() >= deadline) break;
    stats.organizations++;
    for (const folder of ["task-images", "task-update-images"] as const) {
      if (Date.now() >= deadline) break;
      try {
        stats.candidates += await scan(service, id, folder, now.getTime());
      } catch {
        stats.failed++;
      }
    }
  }
  return stats;
}
