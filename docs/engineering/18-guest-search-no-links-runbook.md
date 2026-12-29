# 운영 런북 — 202702170101 손님 메시지 내용 검색에서 링크 빼기

이 런북은 운영 적용용이다. 마이그레이션 파일(`supabase/migrations/202702170101_guest_message_search_no_links.sql`)은
로컬 · 새 환경용이라 운영에서 통째로 돌리지 않는다. 파일을 통째로 돌리면 `create index` 가 표를 쓰기 잠금해서 그동안 웹훅 저장이 멈춘다.

- 실행 위치: Supabase Dashboard → SQL Editor (postgres 역할).
- **한 칸에 한 문장만 돌린다.** 특히 `... concurrently` 는 트랜잭션 밖이어야 한다. 다른 문장과 같이 붙여 돌리면
  「cannot run inside a transaction block」 오류가 난다.
- 순서: 1단계 → 2단계 → 3단계. 각 단계마다 적용 → 확인 → (문제가 있을 때만) 되돌리기 순서로 진행한다.
  되돌리기는 거꾸로(3 → 2 → 1) 한다.
- 표를 다시 쓰는 작업은 없다. 칸 추가도 없다.
- 로컬에서 이 순서 그대로 적용 → 확인 → 되돌리기 → 다시 적용까지 돌려 봤다(가짜 14만 줄, 2026-12-29).
- 운영 적용은 사용자 확인 뒤에만 한다(CLAUDE.md Rule 10).

---

## 1단계 — 링크 뺀 글 함수 · 새 색인 · 식 통계 (검색 결과는 아직 그대로)

### 1-적용

**1-a.** 함수와 권한. 아래 SQL 을 한 번에 돌린다(트랜잭션이어도 된다).

```sql
create or replace function public.guest_message_search_text(p_body text)
returns text
language sql
immutable
strict
parallel safe
set search_path = ''
as $fn$
  select pg_catalog.regexp_replace(p_body, 'https?://[A-Za-z0-9._~:/?#@!$&*+,;=%-]+', ' ', 'gi')
$fn$;

revoke all on function public.guest_message_search_text(text) from public, anon, authenticated;
grant execute on function public.guest_message_search_text(text) to service_role;
```

**1-b.** 새 색인. 이 한 문장**만** 돌린다(잠금 없음, 로컬 14만 줄 기준 약 5초).

```sql
create index concurrently if not exists guest_messages_search_text_trgm_idx
  on public.guest_messages using gin (public.guest_message_search_text(body) extensions.gin_trgm_ops)
  with (fastupdate = off)
  where direction in ('guest', 'host');
```

**1-c.** 식 통계. 이 한 문장만 돌린다.

```sql
create statistics if not exists public.guest_messages_search_text_stats
  on (public.guest_message_search_text(body)) from public.guest_messages;
```

**1-d.** 통계를 채운다. 이 한 문장만 돌린다.

```sql
analyze public.guest_messages;
```

### 1-확인

```sql
-- (0) Postgres 버전 — 식 통계(create statistics … on (식))는 PG14 이상에서만 된다. 14 미만이면 1-c 가 실패하니 멈추고 보고.
show server_version;

-- (1) 새 색인이 유효한가 — indisvalid = true, indisready = true, reloptions = {fastupdate=off} 여야 한다
--     (202612070301 과 같은 설정. 옛 색인도 {fastupdate=off}). 크기도 본다.
select i.indexrelid::regclass as index, i.indisvalid, i.indisready, c.reloptions, pg_size_pretty(pg_relation_size(i.indexrelid)) as size
from pg_index i join pg_class c on c.oid = i.indexrelid
where i.indrelid = 'public.guest_messages'::regclass
  and i.indexrelid::regclass::text in ('guest_messages_body_trgm_idx', 'guest_messages_search_text_trgm_idx');

-- (2) 함수 속성 — provolatile = 'i', proparallel = 's', proisstrict = t, proconfig = {search_path=""},
--     proacl 에 service_role 만 있고 anon · authenticated · PUBLIC(=X/) 은 없다.
select proname, provolatile, proparallel, proisstrict, proconfig, proacl
from pg_proc where oid = 'public.guest_message_search_text(text)'::regprocedure;

-- (3) 링크 빼기가 맞게 되는가 — 결과: 'a   b' 처럼 링크 자리가 공백
select public.guest_message_search_text('a https://www.airbnb.com/x?y=1 b');

-- (4) 식 통계가 채워졌는가 — 한 줄 이상
select statistics_name, n_distinct is not null as has_stats
from pg_stats_ext_exprs where statistics_name = 'guest_messages_search_text_stats';

-- (5) 새 식이 새 색인을 쓰는가 — 계획에 "Bitmap Index Scan on guest_messages_search_text_trgm_idx" 가 나와야 한다.
--     <조직 id> 는 Haru 의 조직 id 로 바꾼다. 드문 낱말을 넣는다(흔한 낱말이면 다른 길을 고를 수 있다 — 그것도 정상).
explain
select distinct m.conversation_id
from public.guest_messages m
where m.organization_id = '<조직 id>'
  and m.direction in ('guest', 'host')
  and public.guest_message_search_text(m.body) ilike '%zzqxw%';
```

색인이 `indisvalid = false` 이면(시간 초과 · 끊김) 아래 1-되돌리기의 첫 줄로 지우고 1-b 를 다시 돌린다.

### 1-되돌리기 (한 줄씩 순서대로)

> **경고 — 2단계를 이미 적용했다면 2-되돌리기를 먼저 한다.** (3단계까지 했다면 3-되돌리기 → 2-되돌리기 → 1-되돌리기.)
> 검색 함수는 동적 SQL(`execute format(...)`)이라 함수가 기대하는 색인을 지워도 오류 없이 **조용히 성공**한다.
> 새 함수가 남은 채 새 색인만 지우면 검색마다 메시지 전체를 줄마다 정규식으로 훑어 57014 가 난다.
> 함수까지 지우면(마지막 줄) 새 검색 함수는 「function does not exist」 로 모든 검색이 실패한다.
> 시작 전에 2-확인 (1) 이 has_new = **f** 인지 먼저 본다. t 이면 멈추고 2-되돌리기부터.

```sql
drop index concurrently if exists public.guest_messages_search_text_trgm_idx;
```
```sql
drop statistics if exists public.guest_messages_search_text_stats;
```
```sql
drop function if exists public.guest_message_search_text(text);
```

되돌리기 확인: 아래 세 줄이 모두 0 / null 이어야 한다.

```sql
select count(*) from pg_class where relname = 'guest_messages_search_text_trgm_idx';
select count(*) from pg_statistic_ext where stxname = 'guest_messages_search_text_stats';
select to_regprocedure('public.guest_message_search_text(text)');
```

---

## 2단계 — 검색 함수 바꾸기 (여기서부터 링크 안 글자로는 안 맞음)

### 2-적용

마이그레이션 `202702170101` 의 72~350줄(함수 정의 + revoke · grant)만 잘라 한 번에 돌린다(함수만 바꾸므로 표 잠금은 없다). 이 파일은
202702170101 의 `guest_conversation_search` 정의와 권한 두 줄(revoke · grant)을 그대로 담았다.
202611200002 와 비교하면 내용 검색 조건 두 줄만 다르다.

### 2-확인

```sql
-- (1) 새 정의인가 — has_new = t, is_old = f
--     (새 정의에도 2글자 블록 안에 'm.body ilike $2' 글자가 있으므로 그 글자로 옛 정의를 가리지 않는다.)
select position('public.guest_message_search_text(m.body) ilike $2' in prosrc) > 0 as has_new,
       position('v_body_hit constant text' in prosrc) > 0 as is_old
from pg_proc
where oid = 'public.guest_conversation_search(uuid, text, text[], text, text, text, text[], boolean, timestamptz, text, text, text, text, timestamptz, integer)'::regprocedure;

-- (1b) 함수 본문이 저장소와 글자까지 같은가 — 2단계 뒤 = e18ad8d661eb145a257ddef609195fb0 (202702170101),
--      2-되돌리기 뒤 · 적용 전 = aa0cbace3f0413f61d4e3cd25b107bf2 (202611200002). 둘 다 아니면 멈춘다.
select md5(prosrc)
from pg_proc
where oid = 'public.guest_conversation_search(uuid, text, text[], text, text, text, text[], boolean, timestamptz, text, text, text, text, timestamptz, integer)'::regprocedure;

-- (2) 권한 · 보안 설정이 그대로인가 — prosecdef = f (security invoker), proconfig = {search_path=""},
--     proacl = {postgres=X/postgres,service_role=X/postgres}
select prosecdef, proconfig, proacl
from pg_proc
where oid = 'public.guest_conversation_search(uuid, text, text[], text, text, text, text[], boolean, timestamptz, text, text, text, text, timestamptz, integer)'::regprocedure;

-- (3) 실제로 불러 본다(읽기만) — <조직 id> 를 바꾼다. 몇 ms 안에 돌아와야 한다(SQL Editor 아래 실행 시간 표시를 본다).
select count(*) from public.guest_conversation_search('<조직 id>', '%체크인%', p_body => true);
select count(*) from public.guest_conversation_search('<조직 id>', '%airbnb.com%', p_body => true);  -- 링크 안 글자는 이제 0 근처

-- (4) 앱에서 손님 메시지함 검색을 한 번 해 본다(내용 낱말 하나 · 이름 하나).
```

### 2-되돌리기

마이그레이션 `202611200002` 의 `guest_conversation_search` 정의(224~490줄)와 그 함수의 revoke · grant 두 줄만 잘라 한 번에 돌린다(202611200002 의 정의 + 같은 권한 두 줄).
되돌리기 확인: 위 2-확인 (1) 이 has_new = f, is_old = t, (1b) 가 aa0cbace… 여야 한다. (2) 는 같은 값이어야 한다.

주의: 3단계에서 옛 색인을 이미 지웠다면 2-되돌리기 **전에** 3-되돌리기(옛 색인 다시 만들기)를 먼저 한다.
그렇지 않으면 옛 함수가 색인 없이 메시지 전체를 훑는다.

---

## 3단계 — 옛 본문 색인 지우기

옛 · 새 GIN 색인 두 개가 함께 있는 동안(1단계 ~ 3단계)은 메시지 한 줄을 넣을 때 trigram 색인 두 개를 모두 고쳐야 해서
저장이 **지금보다 더 무겁다**(로컬 1000줄: 옛 색인만 ~365ms → 둘 다 있으면 대략 그 합). 그래서 지켜보는 시간은 짧게 둔다.

- 기본: 2단계 확인 (3) · (4) 가 정상이면 **30분 ~ 1시간 안에** 3단계로 간다(하루 기다리지 않는다).
- **곧바로 3단계로 가는 규칙**: 1단계 뒤 아무 때나, 아래 「저장 타임아웃 확인」에서 메시지 저장 57014 가 **한 건이라도 새로 나오거나
  1단계 전보다 늘면** 지켜보기를 멈추고 바로 3단계를 적용한다(2단계가 아직이면 2단계 → 3단계를 이어서).
  옛 색인을 지우는 것이 저장 부담을 줄이는 가장 빠른 방법이다.

저장 타임아웃 확인 (1단계 직전에 한 번, 이후 10~15분마다):

```sql
-- (a) Supabase Dashboard → Logs → Logs Explorer (postgres_logs, SQL 편집기 아님). 최근 1시간 statement timeout 건수.
--     기준값은 1단계 직전에 같은 쿼리로 잰 값. 새로 생기거나 늘면 바로 3단계.
select timestamp, event_message
from postgres_logs
  cross join unnest(metadata) as m
  cross join unnest(m.parsed) as p
where p.sql_state_code = '57014'
  and timestamp > timestamp_sub(current_timestamp(), interval 1 hour)
order by timestamp desc
limit 100;
```

```sql
-- (b) SQL Editor — 끝까지 된 메시지 저장의 평균 · 최대 시간(ms). 최대가 수 초로 오르면 같은 신호.
--     (시간 초과로 끊긴 문장은 여기 안 남는다 — (a) 와 함께 본다.)
select calls, round(mean_exec_time::numeric, 1) as mean_ms, round(max_exec_time::numeric, 1) as max_ms, left(query, 80) as q
from extensions.pg_stat_statements
where query ilike '%insert into "public"."guest_messages"%'
order by calls desc
limit 5;
```

(c) 앱 쪽: Vercel 런타임 로그에서 `message insert failed` / `statement timeout` 검색(웹훅 · outbox 저장 실패 줄).

### 3-적용 (이 한 문장만)

```sql
drop index concurrently if exists public.guest_messages_body_trgm_idx;
```

### 3-확인

```sql
-- 옛 색인은 없고(0), 새 색인만 유효해야 한다.
select count(*) from pg_class where relname = 'guest_messages_body_trgm_idx';
select indexrelid::regclass, indisvalid from pg_index
where indrelid = 'public.guest_messages'::regclass and indexrelid::regclass::text like '%trgm%';

-- 함수가 옛 색인을 찾지 않는지 — 2-확인 (3) 을 다시 돌려 시간이 같은지 본다.
```

### 3-되돌리기 (이 한 문장만)

```sql
create index concurrently if not exists guest_messages_body_trgm_idx
  on public.guest_messages using gin (body extensions.gin_trgm_ops)
  with (fastupdate = off)
  where direction in ('guest', 'host');
```

되돌리기 확인: 1-확인 (1) 에서 `guest_messages_body_trgm_idx` 가 indisvalid = t · reloptions = {fastupdate=off} 여야 한다.

---

## 마지막 — 마이그레이션 기록

**운영 적용 기록(2026-12-30, 도쿄 0:53~1:35):** 1 · 2 · 3단계 모두 끝. 새 색인 유효 · 77MB, 함수 md5 `e18ad8d661eb145a257ddef609195fb0`,
옛 색인 없음. 이제 되돌리려면 옛 색인을 먼저 다시 만들어야 한다. 마이그레이션 이력은 SQL Editor 로 적용하면 안 남으므로
`insert into supabase_migrations.schema_migrations(version, name) values ('202702170101', 'guest_message_search_no_links') on conflict do nothing;` 한 줄로 남긴다.
파일은 멱등이다(`if not exists` · `create or replace` · `drop … if exists`). 나중에 통째로 다시 돌아가도 이미 있는 것은 건너뛴다.
단, 파일 안의 `create index` 는 이미 있으면 건너뛰므로 잠금이 생기지 않는다.

---

## 다른 문서에 옮길 내용 (2026-12-30 — 47 · 04 · 05 는 다른 작업이 잡고 있어 여기 먼저 적음)

- **47 §5-9 · §5-10 검색 중 실시간**: 실시간 신호 · 내 동작 뒤에는 결과 안 대화만 다시 읽고 줄 자리를 지킨다(5초마다 다시 찾기 없음). 처리 끝 대화는
  남고 없어진 대화만 뺀다. 전체 검색은 검색어 · 필터 변경, 제출, 그리고 화면이 보일 때 60초 간격의 합치기(따라잡기 · 새로 맞은 대화를 맨 위에)에서만 돈다.
  검색이 실패한 상태에서는 직접 다시 실행할 때만 찾는다. 줄 다시 읽기가 실패하면 다음 합치기에서 바로잡는다. 목록과 검색이 같은 줄을 두 번 읽는 것은 나중에 합칠 수 있다.
- **47 §4-0 · engineering 01 중복 배달**: 같은 배달이 옛 주소와 연결별 주소로 동시에 와도 같은 회사 · 예약은 한 번에 하나만 넣는다 — `beds24_sync_locks` 의
  `guest_msg_ingest:<회사>:<provider>:<예약>` 잠금(45초). 진 쪽은 배달 하나에 최대 3초 다시 잡아 보고, 잡으면 이미 들어간 것을 읽기만 한다. 못 잡으면 잠금 없이
  넣고(멱등) 이유(`busy_after_wait` · `wait_budget_spent`)를 경고로 남긴다. 놓을 때 내 줄만 지운다. 함수가 죽어 남은 만료 줄은 따로 정리하지 않고, reconcile · backfill 은 잠금을 잡지 않는다.
- **47 §5-10 링크 빼기**: 메시지 내용 검색은 링크(http · https 주소)를 뺀 글에서 찾는다(`guest_message_search_text`). 도메인 · 링크 경로 · 링크 안 코드로는 맞지 않는다.
  예약번호 · 이름 · 건물 · 전화 · 이메일 검색과 미리보기 원문, 2글자 90일 규칙은 그대로.
- **engineering 04**: `guest_message_search_text(text)` immutable · 색인 `guest_messages_search_text_trgm_idx` · 식 통계 `guest_messages_search_text_stats`(꼭 필요) · 옛 색인 `guest_messages_body_trgm_idx` 삭제.
- **engineering 05**: 새 함수 실행은 service_role 만 — 검색 RPC 와 `guest_messages` 쓰기를 서버 키로만 하기 때문.

### 47 §5-10 · 16 에 옮길 문구 — 뒤로 와도 검색어 유지(2026-12-30)

- **47 §5-10:** 검색어는 주소 `q` 에 서버 렌더 없이 쓴다. 대화를 열었다가 뒤로 오면 목록은 주소의 `q` 를 기준으로 다시 시작한다(주소가 그 목록
  화면일 때만 믿고, 앞으로 이동할 때는 서버가 준 값). 뒤로 왔을 때 전체 검색은 한 번이다. 떠날 때의 결과는 같은 회사 · 사용자 · 화면 · 필터 ·
  검색어로 5분 안에 돌아왔을 때 첫 그리기에 한 번만 쓴다(탭 메모리만, 새로 고침에서는 없음).
- **16:** `replaceState` 로 주소만 바꾸는 목록 화면은 뒤로 왔을 때 서버가 준 처음 값이 아니라 주소를 기준으로 상태를 되살린다(예: 고객 메시지 검색).
