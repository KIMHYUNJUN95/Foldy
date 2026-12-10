-- 0-J J3d 배포 전 확인 — **읽기만 한다**(표 · 함수에 쓰지 않는다, select 한 문장). 운영에서 그대로 돌려도 된다.
-- 사람 이름 · 메일은 내지 않는다 — 회사 id · 수 · 멤버 user_id 만.
-- 기준: docs/engineering/17-appendix/17f-0J-roles.md §5 「J3d 결과」 · docs/engineering/07-environment-setup.md 「0-J J3d」.
--
-- 왜: J3d 부터 「시급이냐」는 employment_type_history 의 그날 줄로 본다. 줄이 없으면 결정 6 기본값
--     (역할 part_time_staff → 시급, 그 밖 → 시급 아님). 그래서 **역할 staff(리더)인데 이력 줄이 하나도 없는 활성 멤버**는
--     배포하면 「시급」 → 「시급 아님」으로 바뀐다(연차 대상이 되고, 청소 월 비교표에서 「직원」으로 빠진다).
--     part_time_staff 는 줄이 없어도 기본값이 시급이라 바뀌지 않는다 — 참고용 수만 낸다.
--
-- 결과(회사마다 한 줄, 둘 다 0 인 회사는 빠진다)
--   organization_id               — 회사 id
--   staff_without_history         — 역할 staff · 활성 · 이력 줄 0 인 멤버 수 (★ 배포로 판정이 바뀌는 사람)
--   staff_without_history_ids     — 그 멤버들의 user_id(이름 · 메일 없음)
--   part_time_without_history     — 역할 part_time_staff · 활성 · 이력 줄 0 인 멤버 수(참고 — 판정 안 바뀜)
--
-- 다음: 사용자가 staff_without_history_ids 의 사람마다 「시급이 맞나」를 정한다 → 맞으면 그 사람에게 hourly 이력 줄을 넣는다
--       (운영 데이터 변경 — 사용자 허락 뒤) → 이 쿼리를 다시 돌려 남은 사람이 의도대로인지 확인 → 그 뒤에만 배포.
select
  m.organization_id,
  count(*) filter (where m.role = 'staff')                                        as staff_without_history,
  coalesce(array_agg(m.user_id order by m.user_id) filter (where m.role = 'staff'), '{}') as staff_without_history_ids,
  count(*) filter (where m.role = 'part_time_staff')                              as part_time_without_history
from public.memberships m
where m.status = 'active'
  and m.role in ('staff', 'part_time_staff')
  and not exists (
    select 1
    from public.employment_type_history h
    where h.organization_id = m.organization_id
      and h.user_id = m.user_id
  )
group by m.organization_id
order by m.organization_id;
