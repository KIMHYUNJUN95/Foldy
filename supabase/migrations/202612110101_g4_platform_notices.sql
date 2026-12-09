-- 0-G G4 1/1 — Foldy 안내(platform_notices) 표 (2026-12-09).
-- 근거: docs/engineering/17-appendix/17e-0G.md §7 · G-D3. 회사 데이터 없음 — organization 칸을 두지 않는다(모든 회사가 같은 안내를 본다).
--
-- 언어 저장: ko · ja · en 세 칸씩(title_ko/ja/en · body_ko/ja/en) — jsonb 가 아니다.
--   이유: 지원 언어가 고정 3개(i18n 전략) · 세 언어가 모두 있다는 보장을 NOT NULL + 빈 글 CHECK 로 DB 가 한다 ·
--   database.ts 타입이 칸마다 생기고 JSON 모양이 어긋나지 않는다. 언어를 늘리면 마이그레이션 한 번.
-- 쓰기: 플랫폼 운영자만(is_platform_admin() — 활성 platform_admins 줄). 읽기: 로그인한 누구나 기간 안(starts_at <= now() < ends_at)만,
--   운영자는 모든 줄. anon 은 아무것도 못 봄.
--
-- 빈 글 판정: 앞뒤 공백(스페이스 · 탭 · 줄바꿈 · 전각 공백 U+3000 · 폭 없는 공백 U+200B · BOM U+FEFF)을 떼고 1~최대 글자. 원문 길이도 최대의 2배까지만(btrim 은 줄바꿈 · U+3000 을 못 뗌).
-- 고치기: created_at 은 트리거가 INSERT 때 now() 로 채우고(받은 값 무시) · created_by · created_at 은 UPDATE 에서 고정하고 updated_at · updated_by 를 채운다. authenticated 는 글 · 심각도 · 기간 칸만 UPDATE(칸 단위 권한).
--
-- 되돌리기(새 마이그레이션으로): drop table public.platform_notices; (정책 · 색인은 함께 지워진다).

begin;
set local lock_timeout = '5s';

-- 빈 글 판정(제목 120 · 본문 1000 — 같은 규칙을 src/lib/platform-notices.ts 가 한다).
create or replace function public.platform_notice_text_ok(value text, max_len integer)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select value is not null
    and char_length(value) <= max_len * 2
    and char_length(regexp_replace(value, '^[[:space:]\u3000\u200B\uFEFF]+|[[:space:]\u3000\u200B\uFEFF]+$', '', 'g')) between 1 and max_len
$$;

revoke all on function public.platform_notice_text_ok(text, integer) from public, anon;
grant execute on function public.platform_notice_text_ok(text, integer) to authenticated;

create table if not exists public.platform_notices (
  id uuid primary key default gen_random_uuid(),
  title_ko text not null,
  title_ja text not null,
  title_en text not null,
  body_ko text not null,
  body_ja text not null,
  body_en text not null,
  severity text not null default 'info',
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  constraint platform_notices_severity_check check (severity in ('info', 'warning', 'critical')),
  constraint platform_notices_window_check check (ends_at > starts_at),
  constraint platform_notices_title_check check (
    public.platform_notice_text_ok(title_ko, 120)
    and public.platform_notice_text_ok(title_ja, 120)
    and public.platform_notice_text_ok(title_en, 120)
  ),
  constraint platform_notices_body_check check (
    public.platform_notice_text_ok(body_ko, 1000)
    and public.platform_notice_text_ok(body_ja, 1000)
    and public.platform_notice_text_ok(body_en, 1000)
  )
);

comment on table public.platform_notices is
  '0-G G4 Foldy notices: read-only banner for every company screen. No organization column. Writes: platform operators only.';

-- 기간 안 안내만 읽는 쿼리(회사 화면 띠) — 끝나는 시각순.
create index if not exists platform_notices_window_idx on public.platform_notices (ends_at desc, starts_at);

-- 만든 사람 · 만든 때는 바꿀 수 없고, 고친 사람 · 고친 때는 항상 서버가 채운다.
create or replace function public.platform_notices_set_audit()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    new.created_by := old.created_by;
    new.created_at := old.created_at;
  else
    new.created_at := now();
  end if;
  new.updated_at := now();
  new.updated_by := (select auth.uid());
  return new;
end;
$$;

revoke all on function public.platform_notices_set_audit() from public, anon, authenticated;

drop trigger if exists platform_notices_set_audit on public.platform_notices;
create trigger platform_notices_set_audit
  before insert or update on public.platform_notices
  for each row execute function public.platform_notices_set_audit();

alter table public.platform_notices enable row level security;

revoke all on public.platform_notices from anon;
revoke truncate, references, trigger on public.platform_notices from anon, authenticated;
grant select, insert, delete on public.platform_notices to authenticated;
revoke update on public.platform_notices from authenticated;
grant update (title_ko, title_ja, title_en, body_ko, body_ja, body_en, severity, starts_at, ends_at)
  on public.platform_notices to authenticated;

-- 읽기: 로그인한 누구나 기간 안 · 운영자는 전부.
drop policy if exists "authenticated can read active platform notices" on public.platform_notices;
create policy "authenticated can read active platform notices"
  on public.platform_notices for select to authenticated
  using (
    (select public.is_platform_admin())
    or (starts_at <= now() and now() < ends_at)
  );

-- 쓰기: 플랫폼 운영자만.
drop policy if exists "platform admins can insert platform notices" on public.platform_notices;
create policy "platform admins can insert platform notices"
  on public.platform_notices for insert to authenticated
  with check ((select public.is_platform_admin()) and created_by = (select auth.uid()));

drop policy if exists "platform admins can update platform notices" on public.platform_notices;
create policy "platform admins can update platform notices"
  on public.platform_notices for update to authenticated
  using ((select public.is_platform_admin()))
  with check ((select public.is_platform_admin()));

drop policy if exists "platform admins can delete platform notices" on public.platform_notices;
create policy "platform admins can delete platform notices"
  on public.platform_notices for delete to authenticated
  using ((select public.is_platform_admin()));

commit;
