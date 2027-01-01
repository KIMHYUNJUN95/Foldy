-- 활동 로그에 「무엇을 거쳐 했나」 칸 둘 — 유라 확인 카드(Y6-0). docs/product/57-activity-log.md · 51c §6-3
--
--   via      null = 사람이 화면에서(지금까지의 모든 줄) · yura = 유라 카드로 실행 · yura_undo = 유라 카드로 되돌림
--   via_ref  yura_action_proposals 의 번호. 외래 키가 아니다 — 대화를 지우거나 제안이 정리돼도 로그는 그대로 남는다.
--
-- 누가 했는지(actor)는 그대로 사람이다. 앱은 유라 실행 때만 두 칸을 보내므로, 이 파일이 적용되기 전에도 보통 기록은 저장된다.
-- 고칠 수 없음 트리거는 줄 전체를 견주므로 새 칸도 지킨다. 새 칸은 기본값이 없어 표를 다시 쓰지 않는다.
-- CHECK 는 not valid 로 붙인다 — 옛 줄은 모두 null 이라 훑을 것이 없고, 새 줄에는 바로 적용된다.
--
-- 되돌리기(앱을 먼저 내린 뒤 — 「유라로」 표시가 사라진다):
--   alter table public.audit_logs drop column via_ref, drop column via;

begin;

set local lock_timeout = '5s';

alter table public.audit_logs
  add column if not exists via text,
  add column if not exists via_ref uuid;

alter table public.audit_logs drop constraint if exists audit_logs_via_check;
alter table public.audit_logs add constraint audit_logs_via_check check (via in ('yura', 'yura_undo')) not valid;

grant select (via, via_ref) on public.audit_logs to authenticated;

commit;
