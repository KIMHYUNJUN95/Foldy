import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * 0-G G4 가드 — platform_notices 마이그레이션을 **문장 단위로 정확히** 비교한다(공백만 하나로 줄임).
 * 정책 · 권한 · CHECK · 길이 · 함수 · 트리거가 한 글자라도 넓어지면(or true · grant all · 길이 100000 · disable row level security 등) 깨진다.
 * 의도해서 바꿀 때는 마이그레이션과 아래 EXPECTED 를 함께 고친다. 실제 DB 쪽은 scripts/dev/0g-g4-apply-check.sql.
 * 환경변수 PLATFORM_NOTICES_MIGRATION 으로 다른 파일을 읽을 수 있다(변형해서 이 시험이 깨지는지 보는 용도).
 */
const path = process.env.PLATFORM_NOTICES_MIGRATION ?? "supabase/migrations/202612110101_g4_platform_notices.sql";
const sql = readFileSync(path, "utf8");

const norm = (v: string) => v.replace(/\s+/g, " ").trim();
const SEMI = "\u0001";

/** 줄 주석을 떼고, $$ 본문 안의 ; 는 지킨 채 문장으로 나눈다. */
function statements(source: string): string[] {
  const noComments = source
    .split("\n")
    .map((line) => line.replace(/--.*$/, ""))
    .join("\n")
    .replace(/\$\$([\s\S]*?)\$\$/g, (_m, body: string) => `$$${norm(body).split(";").join(SEMI)}$$`);
  return noComments
    .split(";")
    .map((part) => norm(part).split(SEMI).join(";"))
    .filter((part) => part.length > 0);
}

const EXPECTED = [
  "begin",
  "set local lock_timeout = '5s'",
  "create or replace function public.platform_notice_text_ok(value text, max_len integer) returns boolean language sql immutable set search_path = '' as $$select value is not null and char_length(value) <= max_len * 2 and char_length(regexp_replace(value, '^[[:space:]\\u3000\\u200B\\uFEFF]+|[[:space:]\\u3000\\u200B\\uFEFF]+$', '', 'g')) between 1 and max_len$$",
  "revoke all on function public.platform_notice_text_ok(text, integer) from public, anon",
  "grant execute on function public.platform_notice_text_ok(text, integer) to authenticated",
  "create table if not exists public.platform_notices ( id uuid primary key default gen_random_uuid(), title_ko text not null, title_ja text not null, title_en text not null, body_ko text not null, body_ja text not null, body_en text not null, severity text not null default 'info', starts_at timestamptz not null, ends_at timestamptz not null, created_by uuid references public.profiles(id) on delete set null, created_at timestamptz not null default now(), updated_by uuid references public.profiles(id) on delete set null, updated_at timestamptz not null default now(), constraint platform_notices_severity_check check (severity in ('info', 'warning', 'critical')), constraint platform_notices_window_check check (ends_at > starts_at), constraint platform_notices_title_check check ( public.platform_notice_text_ok(title_ko, 120) and public.platform_notice_text_ok(title_ja, 120) and public.platform_notice_text_ok(title_en, 120) ), constraint platform_notices_body_check check ( public.platform_notice_text_ok(body_ko, 1000) and public.platform_notice_text_ok(body_ja, 1000) and public.platform_notice_text_ok(body_en, 1000) ) )",
  "comment on table public.platform_notices is '0-G G4 Foldy notices: read-only banner for every company screen. No organization column. Writes: platform operators only.'",
  "create index if not exists platform_notices_window_idx on public.platform_notices (ends_at desc, starts_at)",
  "create or replace function public.platform_notices_set_audit() returns trigger language plpgsql set search_path = '' as $$begin if tg_op = 'UPDATE' then new.created_by := old.created_by; new.created_at := old.created_at; else new.created_at := now(); end if; new.updated_at := now(); new.updated_by := (select auth.uid()); return new; end;$$",
  "revoke all on function public.platform_notices_set_audit() from public, anon, authenticated",
  "drop trigger if exists platform_notices_set_audit on public.platform_notices",
  "create trigger platform_notices_set_audit before insert or update on public.platform_notices for each row execute function public.platform_notices_set_audit()",
  "alter table public.platform_notices enable row level security",
  "revoke all on public.platform_notices from anon",
  "revoke truncate, references, trigger on public.platform_notices from anon, authenticated",
  "grant select, insert, delete on public.platform_notices to authenticated",
  "revoke update on public.platform_notices from authenticated",
  "grant update (title_ko, title_ja, title_en, body_ko, body_ja, body_en, severity, starts_at, ends_at) on public.platform_notices to authenticated",
  "drop policy if exists \"authenticated can read active platform notices\" on public.platform_notices",
  "create policy \"authenticated can read active platform notices\" on public.platform_notices for select to authenticated using ( (select public.is_platform_admin()) or (starts_at <= now() and now() < ends_at) )",
  "drop policy if exists \"platform admins can insert platform notices\" on public.platform_notices",
  "create policy \"platform admins can insert platform notices\" on public.platform_notices for insert to authenticated with check ((select public.is_platform_admin()) and created_by = (select auth.uid()))",
  "drop policy if exists \"platform admins can update platform notices\" on public.platform_notices",
  "create policy \"platform admins can update platform notices\" on public.platform_notices for update to authenticated using ((select public.is_platform_admin())) with check ((select public.is_platform_admin()))",
  "drop policy if exists \"platform admins can delete platform notices\" on public.platform_notices",
  "create policy \"platform admins can delete platform notices\" on public.platform_notices for delete to authenticated using ((select public.is_platform_admin()))",
  "commit",
];

const found = statements(sql);
const all = found.join("\n");

describe("G4 platform_notices 마이그레이션 — 정확히 같은 문장", () => {
  it("문장 목록이 기대와 한 글자도 다르지 않다", () => {
    expect(found).toEqual(EXPECTED);
  });

  it("정책 4개 본문이 정확하다(읽기 = 운영자 또는 기간 안 · 쓰기 = 운영자만 · INSERT 는 created_by = 본인)", () => {
    const policies = found.filter((s) => s.startsWith("create policy"));
    expect(policies).toHaveLength(4);
    expect(policies).toEqual(EXPECTED.filter((s) => s.startsWith("create policy")));
  });

  it("넓히는 문장이 없다", () => {
    expect(all).not.toMatch(/disable row level security/i);
    expect(all).not.toMatch(/no force row level security/i);
    expect(all).not.toMatch(/grant all/i);
    for (const grant of found.filter((x) => x.startsWith("grant "))) {
      expect(grant, grant).not.toMatch(/\b(truncate|references|trigger)\b/i);
    }
    expect(all).not.toMatch(/to anon|to public/i);
    expect(all).not.toMatch(/using \(\s*true\s*\)|with check \(\s*true\s*\)|or true/i);
    expect(all).not.toMatch(/organization_id/i);
    expect(all).not.toMatch(/security definer/i);
  });

  it("길이 상한은 제목 120 · 본문 1000 · 원문 2배 — 그 밖의 숫자가 없다", () => {
    const table = found.find((s) => s.startsWith("create table")) ?? "";
    expect([...table.matchAll(/platform_notice_text_ok\((\w+), (\d+)\)/g)].map((m) => `${m[1]}:${m[2]}`)).toEqual([
      "title_ko:120",
      "title_ja:120",
      "title_en:120",
      "body_ko:1000",
      "body_ja:1000",
      "body_en:1000",
    ]);
    const fn = found.find((s) => s.startsWith("create or replace function public.platform_notice_text_ok")) ?? "";
    expect(fn).toContain("char_length(value) <= max_len * 2");
    expect(fn).toContain("between 1 and max_len");
  });

  it("UPDATE 는 글 · 심각도 · 기간 칸에만(칸 단위) — created_by · updated_by 는 못 바꾼다", () => {
    expect(found).toContain("revoke update on public.platform_notices from authenticated");
    const grants = found.filter((s) => /^grant update \(/.test(s));
    expect(grants).toEqual([
      "grant update (title_ko, title_ja, title_en, body_ko, body_ja, body_en, severity, starts_at, ends_at) on public.platform_notices to authenticated",
    ]);
  });

  it("빈 글 규칙에 U+200B · U+FEFF · U+3000 이 들어 있고, 트리거가 INSERT 때 created_at := now() 를 한다", () => {
    const fn = found.find((x) => x.startsWith("create or replace function public.platform_notice_text_ok")) ?? "";
    expect(fn).toContain("[[:space:]\\u3000\\u200B\\uFEFF]");
    const audit = found.find((x) => x.startsWith("create or replace function public.platform_notices_set_audit")) ?? "";
    expect(audit).toContain("else new.created_at := now(); end if;");
  });

  it("begin / commit 로 감싼다 · 회사 칸이 없다", () => {
    expect(found[0]).toBe("begin");
    expect(found[found.length - 1]).toBe("commit");
    expect(all).not.toMatch(/organizations\s*\(/i);
  });
});
