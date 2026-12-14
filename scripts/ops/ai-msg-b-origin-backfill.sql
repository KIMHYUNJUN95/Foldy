-- AI 손님 메시지 묶음 B — 옛 guest_messages.origin 채우기(운영 절차, docs/engineering/07 「AI 묶음 B origin 채우기」).
--
-- 0. 먼저 권한 시험(한 번): `begin; set local session_replication_role = replica; rollback;`
--    (2026-12-14 운영 실측: 대시보드 postgres 역할은 이 권한이 없어 「대안」을 썼다 — 1만 줄은 upstream timeout, 2천 줄씩 됨)
--    오류 없이 끝나면 아래 「기본」, 권한 오류(42501)면 맨 아래 「대안」을 쓴다.
--
-- 마이그레이션 202612260101 적용 뒤, SQL 편집기에서 이 블록을 「UPDATE 0」이 나올 때까지 되풀이한다(한 번에 1만 줄).
-- - 테이블 트리거를 끄지 않는다(ALTER TABLE … DISABLE 은 다른 세션 쓰기의 실시간 신호까지 막는다).
--   대신 이 트랜잭션 안에서만 session_replication_role = replica — 이 줄들의 updated_at · 실시간 신호만 건너뛰고(화면이 13만 번
--   다시 읽지 않게), 같은 시각 다른 세션의 쓰기는 트리거가 그대로 돈다.
-- - 잠긴 줄은 건너뛰고(skip locked) 다음 번에 채운다. 채널에서 직접 보낸 답(host · outbox 없음)은 null 로 남는다(알 수 없음).
begin;
set local session_replication_role = replica;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
with batch as (
  select m.id, public.guest_message_origin_for(m.direction, o.kind) as origin
  from public.guest_messages m
  left join public.guest_message_outbox o
    on o.id = m.outbox_id and o.organization_id = m.organization_id
  where m.origin is null
    and public.guest_message_origin_for(m.direction, o.kind) is not null
  order by m.id
  limit 10000
  for update of m skip locked
)
update public.guest_messages g
set origin = batch.origin
from batch
where g.id = batch.id;
commit;

-- 남은 줄 확인(0 이면 끝 — host · outbox 없음 줄은 세지 않는다):
-- select count(*) from public.guest_messages m
-- left join public.guest_message_outbox o on o.id = m.outbox_id and o.organization_id = m.organization_id
-- where m.origin is null and public.guest_message_origin_for(m.direction, o.kind) is not null;

-- ── 대안(session_replication_role 권한이 없을 때) — 트리거를 거래 안에서만 끄고 같은 거래에서 다시 켠다 ─────────────
-- ALTER TABLE 잠금(SHARE ROW EXCLUSIVE)을 거래 끝까지 쥐므로 그동안 다른 세션의 쓰기는 **기다렸다가** 커밋 뒤 켜진 트리거로 돈다
-- — 다른 세션의 실시간 신호 · updated_at 은 잃지 않고, 이 줄들의 updated_at 은 그대로. 대신 그 몇 초 동안 손님 메시지 쓰기가
-- 멈추므로 한 번에 2천 줄로 줄이고 `UPDATE 0` 까지 되풀이(웹훅은 기다렸다 들어온다 — lock_timeout 을 넘기면 재시도된다).
-- begin;
-- set local lock_timeout = '5s';
-- set local statement_timeout = '30s';
-- alter table public.guest_messages disable trigger guest_messages_live_update;
-- alter table public.guest_messages disable trigger guest_messages_set_updated_at;
-- with batch as (
--   select m.id, public.guest_message_origin_for(m.direction, o.kind) as origin
--   from public.guest_messages m
--   left join public.guest_message_outbox o on o.id = m.outbox_id and o.organization_id = m.organization_id
--   where m.origin is null and public.guest_message_origin_for(m.direction, o.kind) is not null
--   order by m.id
--   limit 2000
-- )
-- update public.guest_messages g set origin = batch.origin from batch where g.id = batch.id;
-- alter table public.guest_messages enable trigger guest_messages_set_updated_at;
-- alter table public.guest_messages enable trigger guest_messages_live_update;
-- commit;

