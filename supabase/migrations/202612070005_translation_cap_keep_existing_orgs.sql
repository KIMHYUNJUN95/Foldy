-- 번역 한도 — 새 회사 기본값을 플랫폼 전체에서 회사 몫으로(2026-12-07, 2026-11-26 보안 점검 「낮음」).
--
-- DeepL 키는 모든 회사가 같이 쓴다(플랫폼 한 달 450,000자, src/lib/org-settings-model.ts PLATFORM_TRANSLATION_MONTHLY_CHARS).
-- 202612020007 은 organization_settings.translation_monthly_char_cap 이 비면(null · 행 없음) 「플랫폼 전체」를 회사 한도로 봤다 —
-- 오늘 가입한 회사 한 곳이 한 달 몫을 다 써서 다른 모든 회사 번역을 멈출 수 있었다.
--
-- 앱(같은 작업)이 null 을 「새 회사 기본 몫」(DEFAULT_ORG_TRANSLATION_MONTHLY_CHARS = 100,000자)으로 읽도록 바뀐다.
-- 이미 쓰던 회사가 배포 날 갑자기 줄어들지 않게, 지금 있는 모든 회사에 지금과 같은 값(450,000 = 예전 null 과 같은 동작)을 적는다.
-- 처음 한 번만 · 기준 시각 이전 회사만: organizations.created_at < 2026-12-08 00:00 도쿄 인 회사만 채운다(회사 이름 · id 를 박지 않는다).
-- 앱 배포 뒤 누가 이 파일을 다시 돌려도 그 사이 가입한 새 회사는 450,000 을 받지 않는다 — 행이 없거나 null → 새 기본 몫.
-- 이미 값을 적은 회사는 건드리지 않는다. 두 번 돌려도 같다.
--
-- 적용 순서: 이 마이그레이션 먼저 → 그 다음 앱 배포(반대로 하면 그 사이 기존 회사가 100,000자로 묶인다).
-- 이 파일만 먼저 적용돼도 예전 앱 동작은 그대로다(450,000 = 플랫폼 한도 = 예전 null 처리).
--
-- 되돌리기: 이 파일이 적은 450000 을 다시 null 로 — 앱도 함께 되돌릴 때만.
--   update public.organization_settings set translation_monthly_char_cap = null where translation_monthly_char_cap = 450000;
--   주의: 관리자가 일부러 450000 을 적은 회사도 null 이 된다.
--
-- 확인 SQL(읽기만):
--   select count(*) from public.organizations o
--    left join public.organization_settings s on s.organization_id = o.id
--    where s.translation_monthly_char_cap is null
--      and o.created_at < '2026-12-08T00:00:00+09:00'::timestamptz;
--   -- 기대: 0 (기준 시각 뒤에 만든 회사는 null 그대로가 맞다)

insert into public.organization_settings (organization_id, translation_monthly_char_cap)
select o.id, 450000
  from public.organizations o
 where o.created_at < '2026-12-08T00:00:00+09:00'::timestamptz
on conflict (organization_id) do update
  set translation_monthly_char_cap = excluded.translation_monthly_char_cap
  where public.organization_settings.translation_monthly_char_cap is null;

comment on column public.organization_settings.translation_monthly_char_cap is
  '이 회사 번역 한 달 상한(글자). null = 새 회사 기본 몫(앱 DEFAULT_ORG_TRANSLATION_MONTHLY_CHARS, 2026-12-07 부터). 플랫폼 상한(450,000)을 넘을 수 없다.';
