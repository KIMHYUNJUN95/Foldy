-- 손님 메시지 저장 시간 초과 고치기 (2026-12-07) — docs/product/47-guest-messaging.md §5-10 · docs/engineering/04-data-model.md
--
-- 증상: 웹훅 · 보정 작업의 `guest_messages` 넣기가 하루 몇 번 `canceling statement due to statement timeout`(API 8초 한도).
-- 평균 9ms 인데 최대 약 8초 — 메시지 내용 검색 색인(`guest_messages_body_trgm_idx`, GIN trigram)의 「대기 목록」 때문.
-- GIN 은 기본(fastupdate = on)으로 새 항목을 대기 목록에 모았다가 4MB 가 차면 **그때 넣던 한 건이** 본 색인에 한꺼번에
-- 합친다. 자동 청소(autovacuum)가 먼저 비워 주면 괜찮지만, 표가 커서(13만 줄) 넣기 기준(1000 + 20%)에 한참 못 미쳐
-- 자동 청소가 거의 안 돈다. 합치다 8초에 끊기면 되돌려져 다음 넣기가 또 떠안는다(연달아 실패).
--
-- 고침: 대기 목록을 끄고(넣을 때마다 바로 색인 — 한 건당 조금 더 들지만 몰아서 멈추지 않음), 쌓인 대기 목록을 한 번 비운다.
-- 메시지는 한 번에 몇 줄씩 들어오고 읽기(검색)가 드문 표라 이쪽이 맞다. 회사 수가 늘어도 같은 규칙.
--
-- 잠금 (로컬 PG 17 에서 확인): 대기 목록 비우기는 쓰기를 막는 잠금 없음(RowExclusive 만 — 넣기와 같이 돈다). fastupdate 바꾸기는 색인을 **독점 잠금**(ACCESS EXCLUSIVE)
-- 하고 트랜잭션 끝까지 쥔다 — 그동안 메시지 넣기가 기다린다. 그래서 ① 비우기를 먼저(오래 걸려도 아무것도 막지 않음),
-- ② 설정 바꾸기는 맨 끝(바로 커밋). 오래 도는 쓰기 뒤에 줄 서서 다른 쓰기까지 막지 않게 lock_timeout 3초 — 걸리면 다시 돌린다.
--
-- 색인 소유자(postgres — SQL 편집기 기본)로, 파일 전체를 한 번에 돌린다(`set local` 은 트랜잭션 안에서만 듣는다).
--
-- 되돌리기: alter index public.guest_messages_body_trgm_idx set (fastupdate = on);

set local statement_timeout = '5min';

select pg_catalog.gin_clean_pending_list('public.guest_messages_body_trgm_idx'::regclass);

set local lock_timeout = '3s';
alter index public.guest_messages_body_trgm_idx set (fastupdate = off);
