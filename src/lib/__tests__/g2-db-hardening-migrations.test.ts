import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 0-G G2 독립 검사(2026-12-09) 고침 가드 — 마이그레이션 글로 「마지막 정의」를 본다.
 * 실제 DB 동작 확인은 scripts/dev/0g-g2-apply-check.sql · 로컬 역할 시험(17e §G2).
 */
const DIR = "supabase/migrations";
const files = readdirSync(DIR)
  .filter((name) => name.endsWith(".sql"))
  .sort();

function lastMatch(pattern: RegExp, endMarker: RegExp): { file: string; body: string } {
  let found: { file: string; body: string } | null = null;
  for (const file of files) {
    const text = readFileSync(path.join(DIR, file), "utf8");
    for (const match of text.matchAll(new RegExp(pattern.source, "gi"))) {
      const start = match.index ?? 0;
      const rest = text.slice(start);
      const end = rest.search(endMarker);
      found = { file, body: end === -1 ? rest : rest.slice(0, end) };
    }
  }
  if (!found) throw new Error(`정의를 못 찾음: ${pattern}`);
  return found;
}

describe("0-G G2 DB 고침", () => {
  it("read_profile 은 본인 행만 — 같은 회사 동료에게 전체 프로필(생년월일 · 국적 · 입사일)을 열지 않는다", () => {
    const { body } = lastMatch(/create or replace function public\.read_profile\(/, /\n\$(function)?\$;/);
    expect(body).toMatch(/p\.id\s*=\s*auth\.uid\(\)/);
    expect(body).not.toMatch(/memberships/i);
    expect(body).not.toMatch(/is_platform_admin/i);
  });

  it("개인 지정 표 읽기는 역할 이름이 아니라 permission.manage 키로", () => {
    const { body } = lastMatch(
      /create policy "membership_permission_overrides_owner_admin_select"/,
      /;\s*\n/,
    );
    expect(body).toMatch(/has_capability\(\s*organization_id\s*,[^,]+,\s*'permission\.manage'/i);
    expect(body).not.toMatch(/has_org_role/i);
  });

  it("회사 고치기(UPDATE) 정책에 운영자 갈래가 없다 — USING · WITH CHECK 둘 다", () => {
    const { body } = lastMatch(/create policy "owners can update organization"/, /;\s*\n/);
    expect(body).toMatch(/with check/i);
    expect(body).not.toMatch(/is_platform_admin|platform_admins/i);
  });
});
