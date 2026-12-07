import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PLATFORM_TRANSLATION_MONTHLY_CHARS } from "@/lib/org-settings-model";

/**
 * 2026-11-26 보안 점검 「낮음」 수정(2026-12-07) — 마이그레이션 파일 검사. 실제 DB 동작은 로컬 스택(local-sb)에서
 * begin…rollback 으로 확인했다(docs/engineering/05-rls-permissions.md 「낮음 5개 수정(2026-12-07)」).
 */

const read = (name: string) =>
  readFileSync(join(process.cwd(), "supabase/migrations", name), "utf8").replace(/--.*$/gm, "");

describe("202612070003 — 지운 게시글 첨부 읽기 막기", () => {
  const sql = read("202612070003_board_attachments_live_posts_only.sql");

  it("예전 읽기 정책을 지우고 새 읽기 정책 하나만 만든다", () => {
    expect(sql).toContain('drop policy if exists "board attachments: org members can read" on storage.objects;');
    expect(sql.match(/create policy/g)).toHaveLength(1);
    expect(sql).toMatch(/for select\s+to authenticated/);
  });

  it("읽기 = 활성 멤버 AND (지우지 않은 같은 조직 글 OR 내가 1시간 안에 올린 파일)", () => {
    expect(sql).toMatch(/m\.user_id = \(select auth\.uid\(\)\)\s+and m\.status = 'active'/);
    expect(sql).toMatch(/p\.id::text = split_part\(name, '\/', 2\)\s+and p\.organization_id::text = split_part\(name, '\/', 1\)\s+and p\.deleted_at is null/);
    expect(sql).toMatch(/owner_id = \(select auth\.uid\(\)\)::text\s+and created_at > now\(\) - interval '1 hour'/);
  });

  it("올리기 · 지우기 정책은 건드리지 않는다", () => {
    expect(sql).not.toMatch(/can upload|uploader can delete/);
  });
});

describe("202612070004 — Beds24 수신 기록 보관 기간", () => {
  const sql = read("202612070004_beds24_webhook_events_retention.sql");

  it("서버(service_role)만 부르는 정리 함수 · search_path 고정", () => {
    expect(sql).toMatch(/set search_path = ''/);
    expect(sql).toContain("revoke all on function public.prune_beds24_webhook_events(integer, integer, integer) from public, anon, authenticated;");
    expect(sql).toContain("grant execute on function public.prune_beds24_webhook_events(integer, integer, integer) to service_role;");
  });

  it("30일 지난 원문 비우기 · 180일 지난 줄 지우기 · 한 번에 상한까지만", () => {
    expect(sql).toMatch(/set raw_payload = null,\s+content_type = null/);
    expect(sql).toMatch(/delete from public\.beds24_webhook_events/);
    expect(sql.match(/limit p_batch/g)).toHaveLength(2);
    expect(sql).toContain("select public.prune_beds24_webhook_events(30, 180, 50000)");
  });

  it("매일 도쿄 04:40(19:40 UTC) · 이름으로 다시 걸어도 하나", () => {
    expect(sql).toMatch(/cron\.unschedule\('beds24-webhook-events-retention'\)/);
    expect(sql).toMatch(/cron\.schedule\(\s*'beds24-webhook-events-retention',\s*'40 19 \* \* \*'/);
  });

  it("Beds24 를 부르지 않는다(폴링 없음)", () => {
    expect(sql).not.toMatch(/net\.http|http_post|vault/i);
  });
});

describe("202612070005 — 기존 회사 번역 한도 유지", () => {
  const sql = read("202612070005_translation_cap_keep_existing_orgs.sql");

  it("기준 시각(2026-12-08 00:00 도쿄) 이전 회사에만 플랫폼 한도 값을 적는다 — 다시 돌려도 새 회사는 안 채움 · 회사 id 를 박지 않는다 · 이미 적은 값은 그대로", () => {
    expect(sql).toContain(`select o.id, ${PLATFORM_TRANSLATION_MONTHLY_CHARS}`);
    expect(sql).toMatch(/from public\.organizations o\s+where o\.created_at < '2026-12-08T00:00:00\+09:00'::timestamptz\s+on conflict \(organization_id\) do update/);
    expect(sql).toMatch(/where public\.organization_settings\.translation_monthly_char_cap is null;/);
    expect(sql).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  });
});
