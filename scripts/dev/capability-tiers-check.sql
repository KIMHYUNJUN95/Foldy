-- capability_tiers ↔ TIER_CAPABILITIES(src/config/capabilities.ts) 맞는지 확인 — **읽기 전용**(select 만, 임시 표도 없음).
-- 운영 DB 에 단계 표를 바꾸는 마이그레이션을 적용한 뒤 한 번 돌린다. `read only` 연결에서도 돌아간다.
-- 결과의 tier | keys | md5 가 아래 「기대값」과 줄마다 같으면 맞다. 다르면 마이그레이션이 덜 적용됐거나 TS 원본이 바뀐 것.
-- 기대값은 src/lib/__tests__/j1-capability-tiers.test.ts 가 TS 원본에서 다시 계산해 이 주석과 비교한다(어긋나면 테스트 실패).
-- 지문 = md5(키를 C 정렬해 쉼표로 이은 글자).
--
-- expected: admin 57 484672cdbb40631a6b1488f72a90e11b
-- expected: manager 32 4121616e642d7baf615530e4838fb9c8
-- expected: staff 1 c92eb1545d71d569816a8cb06b9df7ca

select
  tier::text as tier,
  count(*) as keys,
  md5(string_agg(capability, ',' order by capability collate "C")) as md5
from public.capability_tiers
group by tier
order by tier;

-- 레지스트리(capability_policies)에 없는 키가 단계 표에 있으면 0 이 아니다.
select count(*) as unknown_keys
from public.capability_tiers ct
where not exists (select 1 from public.capability_policies cp where cp.capability = ct.capability);
