-- 편의시설 표 실시간 — docs/product/51a §10-18 「실시간」 · docs/engineering/04-data-model.md.
--
-- 편의시설 네 표(값 · 자료가 말한 값 · 입력 실행 · 회사 항목)가 바뀌면 「이 회사 표가 바뀌었다」는 신호만 보낸다.
--   토픽: 손님 메시지와 같은 private 토픽 `guest-messages:<회사 id>`. 받기 정책(202612100102)이 이 표들의 읽기 정책과 같은
--         `guest_messages.view` + 지원 접근 회사라서 새 정책을 두지 않는다. 손님 메시지 화면은 표 이름으로 걸러 이 신호를 무시한다.
--   신호: { table: <바뀐 표 이름>, eventType: 'UPDATE', organization_id } — 값 · 인용 · 객실은 싣지 않는다. 화면이 서버에서 다시 읽는다.
--   문장(statement)마다 회사별 한 번 — 자료 하나가 수십 칸을 채워도 신호는 하나. 「미확인」으로 되돌리기는 줄 삭제라 DELETE 도 보낸다
--   (publication 방식은 조직 필터가 있는 DELETE 를 배달하지 않아 쓰지 않는다).
--   신호가 실패해도 원래 쓰기는 막지 않는다.
--
-- 표 · 칸 · RLS · 권한은 그대로다. 앱보다 먼저 나가도(신호를 듣는 화면이 없음) 나중에 나가도(지금처럼 동작) 괜찮다.
-- 되돌리기: 아래 트리거 12개와 함수를 drop 하면 된다. 여러 번 돌려도 같다.

begin;
set local lock_timeout = '5s';

create or replace function public.equipment_live_signal()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
begin
  if to_regprocedure('realtime.send(jsonb,text,text,boolean)') is null then
    return null;
  end if;
  begin
    for v_org in select distinct c.organization_id from changed_rows c loop
      perform realtime.send(
        jsonb_build_object('table', tg_table_name, 'eventType', 'UPDATE', 'organization_id', v_org::text),
        'change',
        'guest-messages:' || v_org::text,
        true
      );
    end loop;
  exception when others then
    raise warning 'equipment_live_signal(%): %', tg_table_name, sqlerrm;
  end;
  return null;
end
$$;

comment on function public.equipment_live_signal() is
  'Sends one id-only private signal per company when equipment tables change. Never blocks the write. 51a §10-18.';
revoke all on function public.equipment_live_signal() from public, anon, authenticated, service_role;

-- `create or replace trigger` 는 읽기를 막지 않는다(drop 은 읽기까지 막는 잠금을 잡는다).
do $$
declare
  t text;
begin
  foreach t in array array['equipment_kinds_custom', 'equipment_values', 'equipment_findings', 'equipment_fill_runs']
  loop
    execute format('create or replace trigger %I after insert on public.%I referencing new table as changed_rows for each statement execute function public.equipment_live_signal()', t || '_live_insert', t);
    execute format('create or replace trigger %I after update on public.%I referencing new table as changed_rows for each statement execute function public.equipment_live_signal()', t || '_live_update', t);
    execute format('create or replace trigger %I after delete on public.%I referencing old table as changed_rows for each statement execute function public.equipment_live_signal()', t || '_live_delete', t);
  end loop;
end $$;

commit;
