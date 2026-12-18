-- ai_org_settings.monthly_budget_micro_usd 정리(2026-12-18 사용자 결정).
-- 만든 뒤(202612260102) 어떤 코드 · 함수 · 뷰도 읽거나 쓰지 않았다. 회사별 AI 한도는
-- organization_settings.guest_ai_monthly_cap_micro_usd 하나가 기준이다 — 이름이 비슷한 빈 칸이 헷갈림을 만들어 지운다.
-- 운영에서 값이 들어 있는 줄 0개 · 의존 객체는 자기 check 제약 하나뿐임을 확인했다(2026-12-18).

alter table public.ai_org_settings
  drop column if exists monthly_budget_micro_usd;
