-- 외부 연결 권한 키 등록 — integrations.read · integrations.manage (2026-12-02, PMS (a) 0-A-2 · 0-C-1 바탕).
--
-- 목적: 202612020009(공용 연동 표)의 RLS 읽기 정책이 `capability_organization_ids('integrations.read')` 를 보는데,
--   그 키가 DB 에 없어 지금은 아무도(개발자 제외) 연결 줄을 못 읽는다. 이 파일이 키를 DB 사본에 넣는다.
--   - 2026-12-02 사용자 결정: 대표 · 전무가 기본, 개발자는 platform_bypass 로 통과, 그 밖의 사람은 대표 · 전무가
--     개인 부여로만 연다(기한 없음 · 차단 없음 — `checkin.*` · `ops_admin.access` 와 같은 정책).
--     Beds24 연결은 회사 전체 예약을 바꾸는 열쇠라서 처음부터 좁게 시작한다. 비밀값은 어느 키로도 안 보인다(끝 4자리만).
--   - `integrations.manage`(연결 · 끊기 · 비밀값 바꾸기)는 RLS 가 아니라 서버 액션이 확인한다 — 쓰기는 service_role 뿐.
--   - 판정은 앱 서버(레지스트리 `src/config/capabilities.ts`) — 이 표는 `has_capability` 가 읽는 DB 사본이다.
--     레지스트리 생성 구간(202609100001)도 같이 고쳤다 — 그 파일은 이미 적용돼 기존 DB 에서는 이 파일이 행을 넣는다.
--   - foundation generated 구간 = 레지스트리 사본 동기화, 운영 반영은 0010(이 파일). 이미 적용한 마이그레이션을 고치는 일반 경우가 아님.
--   - 두 번 돌려도 같은 결과(정책은 on conflict do update, 역할은 on conflict do nothing).
--
-- 되돌리기(운영에서 필요할 때만, 사람이 직접 — 개인 부여 줄 · 역할 줄 · 정책 줄 순서로 두 키를 지운다):
--   membership_permission_overrides (permission_key) · capability_roles (capability) · capability_policies (capability)
--   에서 'integrations.read' · 'integrations.manage' 줄. 그 뒤에는 202612020009 의 연결 표를 개발자만 읽는다.
--
-- 문서: docs/engineering/05-rls-permissions.md 「공용 연동 표」 · 17-multi-tenant-foundation.md §2-1 · 17b-0C.md Q1.

insert into public.capability_policies (capability, individual_grant, individual_deny, platform_bypass) values
  ('integrations.read', true, false, true),
  ('integrations.manage', true, false, true)
on conflict (capability) do update set
  individual_grant = excluded.individual_grant,
  individual_deny = excluded.individual_deny,
  platform_bypass = excluded.platform_bypass;

insert into public.capability_roles (capability, role) values
  ('integrations.read', 'owner'::public.organization_role),
  ('integrations.read', 'senior_managing_director'::public.organization_role),
  ('integrations.manage', 'owner'::public.organization_role),
  ('integrations.manage', 'senior_managing_director'::public.organization_role)
on conflict do nothing;
