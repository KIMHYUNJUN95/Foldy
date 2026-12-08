import { createClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { requireStoragePublicObjectUrl, storagePublicObjectUrl } from "@/lib/storage-public-url";
import { canonicalRequestImageUrl, isOrgTaskImageUrl } from "@/lib/task-images";

/**
 * 저장용 표준 주소(PMS 0-F 2026-12-08) — 예전 업로더가 부르던 supabase-js `getPublicUrl()` 과 **글자까지 같아야** 한다.
 * DB 에 이미 저장된 주소 · 서버 주소 검사 · 참조 비교가 모두 문자열 비교라 한 글자만 달라도 사진이 버려지거나 남는다.
 */
const ORG = "11111111-1111-4111-8111-111111111111";
const REC = "22222222-2222-4222-8222-222222222222";
const FILE = "33333333-3333-4333-8333-333333333333";

const BASES = [
  "https://proj.supabase.co",
  "https://proj.supabase.co/",
  "  https://proj.supabase.co  ",
  "http://127.0.0.1:54321",
  "http://localhost:54321/",
];
const PATHS = [
  `${ORG}/complaint-images/${REC}/${FILE}.jpg`,
  `${ORG}/complaint-comment-images/${REC}/${FILE}/${FILE}.png`,
  `${ORG}/bug-reports/${REC}/${FILE}.webp`,
  `${ORG}/board-posts/${REC}/${FILE}.svg+xml`, // 확장자 없을 때 MIME 꼬리 — `+` 가 그대로여야 한다
  `${ORG}/lost-items/${REC}/${FILE}.jpeg`,
  `/${ORG}/maintenance-reports/${REC}/${FILE}.jpg`, // 앞 `/` 는 getPublicUrl 처럼 뗀다
  `${ORG}/x/${REC}/이름 공백 %.jpg`,
];
const BUCKETS = ["request-images", "announcement-images"];

function supabaseJsPublicUrl(base: string, bucket: string, path: string): string {
  const client = createClient(base.trim(), "anon-key", { auth: { persistSession: false, autoRefreshToken: false } });
  return client.storage.from(bucket).getPublicUrl(path).data.publicUrl;
}

describe("storagePublicObjectUrl — supabase-js getPublicUrl 과 같은 문자열", () => {
  for (const base of BASES) {
    for (const bucket of BUCKETS) {
      for (const path of PATHS) {
        it(`${base.trim()} · ${bucket} · ${path}`, () => {
          expect(storagePublicObjectUrl(bucket, path, base)).toBe(supabaseJsPublicUrl(base, bucket, path));
        });
      }
    }
  }

  it("고정 문자열 — 운영 모양 그대로", () => {
    expect(storagePublicObjectUrl("request-images", `${ORG}/board-posts/${REC}/${FILE}.svg+xml`, "https://proj.supabase.co")).toBe(
      `https://proj.supabase.co/storage/v1/object/public/request-images/${ORG}/board-posts/${REC}/${FILE}.svg+xml`,
    );
    expect(storagePublicObjectUrl("announcement-images", `${ORG}/${REC}/${FILE}.jpg`, "https://proj.supabase.co/")).toBe(
      `https://proj.supabase.co/storage/v1/object/public/announcement-images/${ORG}/${REC}/${FILE}.jpg`,
    );
  });

  it("기준 주소가 없거나 이상하면 null", () => {
    expect(storagePublicObjectUrl("request-images", "a/b", "")).toBeNull();
    expect(storagePublicObjectUrl("request-images", "a/b", "proj.supabase.co")).toBeNull();
  });
});

describe("기본 기준 주소(NEXT_PUBLIC_SUPABASE_URL) · 서버 검사와 같은 규칙", () => {
  let saved: string | undefined;
  beforeEach(() => {
    saved = process.env.NEXT_PUBLIC_SUPABASE_URL;
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://proj.supabase.co";
  });
  afterEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = saved;
  });

  it("업로더가 저장하는 주소 = task-images 검사의 표준 주소 → 검사 통과", () => {
    const path = `${ORG}/task-images/${REC}/${FILE}.svg+xml`;
    const stored = requireStoragePublicObjectUrl("request-images", path);
    expect(stored).toBe(supabaseJsPublicUrl("https://proj.supabase.co", "request-images", path));
    expect(canonicalRequestImageUrl(path)).toBe(stored);
    expect(isOrgTaskImageUrl(stored, ORG)).toBe(true);
  });

  it("기준 주소가 없으면 저장 주소 만들기는 던진다", () => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    expect(() => requireStoragePublicObjectUrl("request-images", "a/b")).toThrow("upload_failed");
  });
});
