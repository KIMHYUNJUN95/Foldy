-- 0-J J5 ⑦ — 초대코드가 역할 대신 **단계**를 고른다(+ 고용 형태는 골라도 · 안 골라도). 기존 마이그레이션은 고치지 않는다.
-- docs/engineering/17-appendix/17f-0J-roles.md §5 「J5 ⑦ 결과」 · docs/engineering/05-rls-permissions.md · 04-data-model.md
-- 적용 순서: 앱 → 202612220101 → 202612220102 → 이 파일을 이어서(07 「J5 ⑦」 창 표). 0101 의 member_management_rank ·
-- tier_change_allowed · can_change_employment_type · employment_type_history_admin_only 에 기댄다.
--
-- 1) 칸 — invite_codes.tier(null 가능) · employment_type(null 가능, hourly | salaried) · issued_by_user_id(책임자).
--    결정 B: 이미 만든 코드(tier null)는 그대로 쓰이고, 합류 단계 = default_tier_for_role(default_role). 「효과 단계」 =
--    coalesce(tier, default_tier_for_role(default_role)). **예전 역할 코드도 아래 책임자 규칙을 똑같이 따른다.**
--    issued_by_user_id = 「지금 이 코드를 내주는 사람」. 만들 때 = 만든 사람, 다시 켤 때 = 다시 켠 사람. created_by_user_id 는
--    처음 만든 사람 기록이라 덮어쓰지 않는다. 기존 줄은 created_by_user_id 로 채운다. 프로필이 지워지면 null(= 멈춤).
-- 2) 쓰기 판정 트리거 invite_codes_tier_guard — 만들기 · 고치기 · 지우기 **모두** 「하는 사람」으로 판정한다.
--    하는 사람 = 거래 설정 foldy.invite_actor(아래 RPC 만 넣는다) → auth.uid() → (만들기만) created_by_user_id. 없으면 거절.
--    단계 순서 = tier_change_allowed(하는 사람 순위, 'staff', 효과 단계) — 바꾸기 전 · 뒤 단계(와 회사) 둘 다. 어드민은 전부, 매니저는
--    스태프 코드만(J-D3 · E3). 켜진 채로 남는 코드에 고용 형태가 있으면 can_change_employment_type — 어드민 단계만(결정 5).
--    끄기 · 꺼진 코드 고치기 · 지우기는 단계만 본다(내주는 쪽이 아니라서) — 다만 고용 형태 넣기 · 바꾸기 · 비우기는 켜짐 · 꺼짐과
--    상관없이 어드민만(고치기 4). 회사를 옮기면 옮긴 사람이 책임자가 된다. 합류가 올리는 used_count 만 바뀌면 판정하지 않는다.
--    책임자 칸: 만들 때 · 다시 켤 때 트리거가 하는 사람으로 채운다. 하는 사람이 아닌 값으로 바꾸려 하면 **무시**(그대로 둔다).
--    created_by_user_id 도 바꿔도 무시한다. 프로필 삭제(SET NULL) · 회사 삭제(CASCADE)는 pg_trigger_depth() > 1 이라 지나간다.
--    한계(고용 이력과 같다): 서비스 키로 만들 때 created_by_user_id 는 믿는다 — 서버가 늘 세션 사람을 넣는다.
-- 3) set_invite_code_active · delete_invite_code RPC — 한 거래 안에서 「하는 사람」을 정해 쓴다(supabase-js 호출마다 거래가 달라
--    앱이 설정을 미리 넣을 수 없다). 켜기(p_active = true)는 이미 켜져 있어도 책임자를 하는 사람으로 바꾼다 — 책임자가 권한을 잃어
--    멈춘 코드를 다시 살리는 길이다.
-- 4) join_organization_with_invite_code — ② 책임자 확인: 책임자가 지금도 그 회사 활성 멤버이고 tier_change_allowed(책임자 순위,
--    'staff', 효과 단계)이며, 고용 형태가 있으면 can_change_employment_type(책임자)여야 한다. 아니면 invite_inactive.
--    고용 형태 이력은 **책임자 이름으로** 넣는다(좁은 길: foldy.employment_join = 코드 id — 아래 5)). 같은 사람 · 같은 회사 합류는
--    advisory lock 으로 한 줄로 세운다(「이력 없음」 확인 + 넣기 사이 **합류끼리** 경합 없음 — 어드민이 화면에서 이력을 넣는
--    apply_employment_type_change 는 이 잠금을 잡지 않는다, J6 목록). 책임자 확인에서 책임자 멤버십 줄을 FOR SHARE 로
--    잡아 그 사이 단계가 바뀌지 않는다. 그래도 이력 판정이 거절하면(플랫폼 운영자 해제 같은 드문 경합) invite_inactive 로 합류 전체를 되돌린다.
-- 5) employment_type_history_admin_only 다시 정의 — 0101 판정에 「합류 길」 하나만 더한다. foldy.employment_join 이 있으면 그 줄이
--    그 코드와 맞는지(회사 · 고용 형태 · 쓴 사람 = 책임자 · 합류한 사람이 활성 멤버 · effective_to null · 책임자가 지금 고용 형태를 바꿀
--    수 있음)만 보고, 아니면 거절한다. 거래 안 설정이라 PostgREST(외부)에서는 넣을 수 없다 — set_config 는 노출되지 않는다.
-- 되돌리기: scripts/dev/0j-j5-rollback.sql 맨 앞 「⑦」 블록.

-- 1) 칸 ------------------------------------------------------------------------------------------------------------
-- 예전(⑦ 첫 판) 트리거가 있으면 먼저 내린다 — 책임자 채우기가 막히지 않게.
drop trigger if exists invite_codes_tier_guard on public.invite_codes;

alter table public.invite_codes
  add column if not exists tier public.org_tier,
  add column if not exists employment_type text,
  add column if not exists issued_by_user_id uuid;

alter table public.invite_codes drop constraint if exists invite_codes_employment_type_check;
alter table public.invite_codes
  add constraint invite_codes_employment_type_check
  check (employment_type is null or employment_type in ('hourly', 'salaried'));

alter table public.invite_codes drop constraint if exists invite_codes_issued_by_user_id_fkey;
alter table public.invite_codes
  add constraint invite_codes_issued_by_user_id_fkey
  foreign key (issued_by_user_id) references public.profiles(id) on delete set null;

create index if not exists invite_codes_issued_by_user_id_idx on public.invite_codes (issued_by_user_id);

update public.invite_codes
   set issued_by_user_id = created_by_user_id
 where issued_by_user_id is null
   and created_by_user_id is not null;

comment on column public.invite_codes.tier is
  '0-J J5 ⑦: tier the code joins at. null = codes made before J5 ⑦ — they join at default_tier_for_role(default_role).';
comment on column public.invite_codes.employment_type is
  '0-J J5 ⑦: optional employment type (hourly | salaried) written to employment_type_history on join, as the code''s issuer. null = decide later.';
comment on column public.invite_codes.issued_by_user_id is
  '0-J J5 ⑦: person currently vouching for the code (creator on insert, re-enabler on re-enable; set by invite_codes_tier_guard only). Join requires this person to still be able to give the code; null (profile deleted) = stopped. created_by_user_id keeps the original creator.';

-- 2) 쓰기 판정 트리거 ---------------------------------------------------------------------------------------------------
create or replace function public.invite_codes_tier_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor    uuid := coalesce(
    nullif(current_setting('foldy.invite_actor', true), '')::uuid,
    auth.uid()
  );
  v_old_tier public.org_tier;
  v_new_tier public.org_tier;
  v_vouch    boolean := false;
begin
  -- 회사 삭제(CASCADE) · 프로필 삭제(SET NULL) — FK 동작은 다른 트리거 안이라 깊이가 2 이상이다
  if pg_trigger_depth() > 1 then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if tg_op = 'INSERT' then
    if v_actor is not null and new.created_by_user_id is not null and new.created_by_user_id <> v_actor then
      raise exception 'invite_tier_forbidden' using errcode = '42501';
    end if;
    v_actor := coalesce(v_actor, new.created_by_user_id);
    if v_actor is null then
      raise exception 'invite_actor_required' using errcode = '42501';
    end if;
    new.issued_by_user_id := v_actor;
    v_new_tier := coalesce(new.tier, public.default_tier_for_role(new.default_role));
    if not coalesce(
      public.tier_change_allowed(public.member_management_rank(new.organization_id, v_actor), 'staff'::public.org_tier, v_new_tier),
      false
    ) then
      raise exception 'invite_tier_forbidden' using errcode = '42501';
    end if;
    if new.is_active and new.employment_type is not null
       and not public.can_change_employment_type(new.organization_id, v_actor) then
      raise exception 'invite_employment_admin_only' using errcode = '42501';
    end if;
    return new;
  end if;

  if tg_op = 'DELETE' then
    if v_actor is null then
      raise exception 'invite_actor_required' using errcode = '42501';
    end if;
    v_old_tier := coalesce(old.tier, public.default_tier_for_role(old.default_role));
    if not coalesce(
      public.tier_change_allowed(public.member_management_rank(old.organization_id, v_actor), 'staff'::public.org_tier, v_old_tier),
      false
    ) then
      raise exception 'invite_tier_forbidden' using errcode = '42501';
    end if;
    return old;
  end if;

  -- UPDATE --------------------------------------------------------------------------------------------------------
  -- 처음 만든 사람 기록은 바꾸지 않는다(무시)
  new.created_by_user_id := old.created_by_user_id;
  -- 책임자는 하는 사람 자신으로만 바뀔 수 있다(보증). 다른 값은 무시.
  if new.issued_by_user_id is distinct from old.issued_by_user_id then
    if v_actor is not null and new.issued_by_user_id = v_actor then
      v_vouch := true;
    else
      new.issued_by_user_id := old.issued_by_user_id;
    end if;
  end if;
  -- 다시 켜기 = 하는 사람이 책임자가 된다
  if new.is_active and not old.is_active and v_actor is not null then
    new.issued_by_user_id := v_actor;
    v_vouch := true;
  end if;

  if not v_vouch
     and (new.organization_id, new.code, new.name, new.default_role, new.tier, new.employment_type,
          new.expires_at, new.max_uses, new.is_active)
         is not distinct from
         (old.organization_id, old.code, old.name, old.default_role, old.tier, old.employment_type,
          old.expires_at, old.max_uses, old.is_active) then
    -- 합류의 used_count 만 바뀜(또는 무시된 칸만) — 판정하지 않는다
    return new;
  end if;

  if v_actor is null then
    raise exception 'invite_actor_required' using errcode = '42501';
  end if;

  v_old_tier := coalesce(old.tier, public.default_tier_for_role(old.default_role));
  v_new_tier := coalesce(new.tier, public.default_tier_for_role(new.default_role));
  if not coalesce(
       public.tier_change_allowed(public.member_management_rank(old.organization_id, v_actor), 'staff'::public.org_tier, v_old_tier),
       false)
     or not coalesce(
       public.tier_change_allowed(public.member_management_rank(new.organization_id, v_actor), 'staff'::public.org_tier, v_new_tier),
       false) then
    raise exception 'invite_tier_forbidden' using errcode = '42501';
  end if;

  -- 고용 형태 넣기 · 바꾸기 · 비우기, 고용 형태 코드의 회사 옮기기는 코드가 켜져 있든 꺼져 있든 어드민만(고치기 4 — 결정 2 · 보충).
  -- 꺼진 코드에 매니저가 넣어 두거나 다른 회사로 옮겨 두고 어드민이 켜게 만드는 길을 막는다.
  if (new.employment_type is distinct from old.employment_type
      or (new.employment_type is not null and new.organization_id is distinct from old.organization_id))
     and not public.can_change_employment_type(new.organization_id, v_actor) then
    raise exception 'invite_employment_admin_only' using errcode = '42501';
  end if;

  -- 회사를 옮긴 코드는 옮긴 사람이 책임자가 된다(고치기 4 — RLS 재감사 LOW). 예전 회사 사람이 책임자로 남지 않게.
  if new.organization_id is distinct from old.organization_id then
    new.issued_by_user_id := v_actor;
  end if;

  -- 켜진 채로 남는 코드(다시 켜기 · 기한 · 횟수 · 칸 바꾸기)는 하는 사람이 코드의 전부를 줄 수 있어야 한다 — 고용 형태는 어드민만
  if new.is_active and new.employment_type is not null
     and not public.can_change_employment_type(new.organization_id, v_actor) then
    raise exception 'invite_employment_admin_only' using errcode = '42501';
  end if;

  return new;
end;
$function$;

revoke all on function public.invite_codes_tier_guard() from public, anon, authenticated;

comment on function public.invite_codes_tier_guard() is
  '0-J J5 ⑦: every invite_codes insert / update / delete is judged by the acting person (foldy.invite_actor, else auth.uid(), else created_by_user_id on insert). Actor must give the old and new effective tier (tier_change_allowed(rank, staff, tier)); an active code with an employment type, and any change to employment_type (on or off), needs an admin; moving a code to another organization makes the mover its issuer. Fills issued_by_user_id on insert / re-enable; other writes to issued_by / created_by are ignored. used_count-only updates and FK actions pass.';

create trigger invite_codes_tier_guard
  before insert or update or delete
  on public.invite_codes
  for each row execute function public.invite_codes_tier_guard();

-- 3) 켜기 · 끄기 · 지우기 RPC ---------------------------------------------------------------------------------------------
create or replace function public.set_invite_code_active(
  p_actor_user_id uuid,
  p_invite_code_id uuid,
  p_organization_id uuid,
  p_active boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_row public.invite_codes%rowtype;
  v_id  uuid;
begin
  if p_actor_user_id is null or p_invite_code_id is null or p_organization_id is null or p_active is null then
    return jsonb_build_object('result', 'invalid');
  end if;

  select ic.* into v_row
    from public.invite_codes ic
   where ic.id = p_invite_code_id
     and ic.organization_id = p_organization_id
   for update;
  if not found then
    return jsonb_build_object('result', 'not_found');
  end if;
  -- 바뀌는 게 없어도(이미 꺼진 코드 끄기) 단계를 줄 수 없는 코드면 거절 — 트리거가 아무 일 없이 통과시키지 않게
  if not coalesce(
    public.tier_change_allowed(
      public.member_management_rank(p_organization_id, p_actor_user_id),
      'staff'::public.org_tier,
      coalesce(v_row.tier, public.default_tier_for_role(v_row.default_role))
    ),
    false
  ) then
    return jsonb_build_object('result', 'forbidden');
  end if;

  perform set_config('foldy.invite_actor', p_actor_user_id::text, true);
  begin
    if p_active then
      update public.invite_codes ic
         set is_active = true,
             issued_by_user_id = p_actor_user_id
       where ic.id = p_invite_code_id
      returning ic.id into v_id;
    else
      update public.invite_codes ic
         set is_active = false
       where ic.id = p_invite_code_id
      returning ic.id into v_id;
    end if;
  exception when insufficient_privilege then
    perform set_config('foldy.invite_actor', '', true);
    if sqlerrm = 'invite_employment_admin_only' then
      return jsonb_build_object('result', 'employment_admin_only');
    end if;
    return jsonb_build_object('result', 'forbidden');
  end;
  perform set_config('foldy.invite_actor', '', true);

  if v_id is null then
    return jsonb_build_object('result', 'not_found');
  end if;
  return jsonb_build_object('result', 'ok');
end;
$function$;

revoke all on function public.set_invite_code_active(uuid, uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.set_invite_code_active(uuid, uuid, uuid, boolean) to service_role;

comment on function public.set_invite_code_active(uuid, uuid, uuid, boolean) is
  '0-J J5 ⑦: turn an invite code on/off as p_actor_user_id in one transaction. Turning on makes the actor the issuer (issued_by_user_id), even if the code is already on. Judged by invite_codes_tier_guard under today''s rules. Result jsonb {result: ok | forbidden | employment_admin_only | not_found | invalid}. Service role only.';

create or replace function public.delete_invite_code(
  p_actor_user_id uuid,
  p_invite_code_id uuid,
  p_organization_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_id uuid;
begin
  if p_actor_user_id is null or p_invite_code_id is null or p_organization_id is null then
    return jsonb_build_object('result', 'invalid');
  end if;

  perform set_config('foldy.invite_actor', p_actor_user_id::text, true);
  begin
    delete from public.invite_codes ic
     where ic.id = p_invite_code_id
       and ic.organization_id = p_organization_id
    returning ic.id into v_id;
  exception when insufficient_privilege then
    perform set_config('foldy.invite_actor', '', true);
    return jsonb_build_object('result', 'forbidden');
  end;
  perform set_config('foldy.invite_actor', '', true);

  if v_id is null then
    return jsonb_build_object('result', 'not_found');
  end if;
  return jsonb_build_object('result', 'ok');
end;
$function$;

revoke all on function public.delete_invite_code(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.delete_invite_code(uuid, uuid, uuid) to service_role;

comment on function public.delete_invite_code(uuid, uuid, uuid) is
  '0-J J5 ⑦: delete an invite code as p_actor_user_id; invite_codes_tier_guard rejects codes whose tier the actor cannot give. Result jsonb {result: ok | forbidden | not_found | invalid}. Service role only.';

-- 4) 고용 형태 이력 판정 — 0101 정의 + 합류 길 ------------------------------------------------------------------------------
create or replace function public.employment_type_history_admin_only()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor uuid := coalesce(
    nullif(current_setting('foldy.employment_actor', true), '')::uuid,
    auth.uid()
  );
  v_join_invite uuid := nullif(current_setting('foldy.employment_join', true), '')::uuid;
begin
  -- Skips rows touched by another trigger (FK cascade on organization delete). Caveat: if a trigger that writes to
  -- employment_type_history is ever added, its writes bypass this guard too.
  if pg_trigger_depth() > 1 then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  -- J5 ⑦ 합류 길: join_organization_with_invite_code 만 거래 안에서 넣는다. 그 코드와 맞는 한 줄만 통과.
  if v_join_invite is not null then
    if tg_op = 'INSERT' and exists (
      select 1
        from public.invite_codes ic
        join public.memberships m
          on m.organization_id = ic.organization_id
         and m.user_id = new.user_id
         and m.status = 'active'::public.membership_status
       where ic.id = v_join_invite
         and ic.organization_id = new.organization_id
         and ic.employment_type = new.employment_type
         and ic.issued_by_user_id is not null
         and new.created_by_user_id = ic.issued_by_user_id
         and new.effective_to is null
         and public.can_change_employment_type(ic.organization_id, ic.issued_by_user_id)
    ) then
      return new;
    end if;
    raise exception 'employment_type_admin_only' using errcode = '42501';
  end if;

  if tg_op = 'INSERT' then
    if v_actor is not null and new.created_by_user_id is distinct from v_actor then
      raise exception 'employment_type_admin_only' using errcode = '42501';
    end if;
    v_actor := coalesce(v_actor, new.created_by_user_id);
  elsif v_actor is null then
    raise exception 'employment_type_actor_required' using errcode = '42501';
  end if;

  if tg_op in ('UPDATE', 'DELETE')
     and not public.can_change_employment_type(old.organization_id, v_actor) then
    raise exception 'employment_type_admin_only' using errcode = '42501';
  end if;
  if tg_op in ('INSERT', 'UPDATE')
     and not public.can_change_employment_type(new.organization_id, v_actor) then
    raise exception 'employment_type_admin_only' using errcode = '42501';
  end if;

  return case when tg_op = 'DELETE' then old else new end;
end;
$function$;

revoke all on function public.employment_type_history_admin_only() from public, anon, authenticated;

-- 5) 초대 수락 — J2 정의(202612130101 4a) + 코드 단계 + 책임자 확인 + 고용 형태 ------------------------------------------------
create or replace function public.join_organization_with_invite_code(p_user_id uuid, p_code text)
returns table(organization_id uuid, role public.organization_role, status text)
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_invite     public.invite_codes%rowtype;
  v_membership public.memberships%rowtype;
  v_org_status public.organization_status;
  v_org_tz     text;
  v_code       text := upper(trim(coalesce(p_code, '')));
  v_join_tier  public.org_tier;
begin
  if p_user_id is null then
    raise exception 'missing_user' using errcode = 'P0001';
  end if;

  if auth.uid() is not null and auth.uid() <> p_user_id then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;

  if v_code = '' then
    raise exception 'missing_invite' using errcode = 'P0001';
  end if;

  select ic.*
    into v_invite
    from public.invite_codes ic
   where ic.code = v_code
   for update;

  if not found then
    raise exception 'invalid_invite' using errcode = 'P0001';
  end if;

  select o.status, o.timezone into v_org_status, v_org_tz from public.organizations o where o.id = v_invite.organization_id;
  if v_org_status is distinct from 'active'::public.organization_status then
    raise exception 'invalid_invite' using errcode = 'P0001';
  end if;

  if not v_invite.is_active then
    raise exception 'invite_inactive' using errcode = 'P0001';
  end if;

  -- J5 ⑦: 코드에 단계가 있으면 그 단계, 없으면(예전 코드) 역할의 기본 단계 — 결정 B
  v_join_tier := coalesce(v_invite.tier, public.default_tier_for_role(v_invite.default_role));

  -- J5 ⑦ ②: 책임자가 지금도 이 코드를 내줄 수 있어야 한다(예전 역할 코드도 같다). 책임자 멤버십 줄을 잡아 그 사이 바뀌지 않게.
  if v_invite.issued_by_user_id is null then
    raise exception 'invite_inactive' using errcode = 'P0001';
  end if;
  perform 1
     from public.memberships im
    where im.organization_id = v_invite.organization_id
      and im.user_id = v_invite.issued_by_user_id
      and im.status = 'active'::public.membership_status
    for share;
  if not coalesce(
       public.tier_change_allowed(
         public.member_management_rank(v_invite.organization_id, v_invite.issued_by_user_id),
         'staff'::public.org_tier,
         v_join_tier),
       false)
     or (v_invite.employment_type is not null
         and not public.can_change_employment_type(v_invite.organization_id, v_invite.issued_by_user_id)) then
    raise exception 'invite_inactive' using errcode = 'P0001';
  end if;

  if v_invite.expires_at is not null and v_invite.expires_at < now() then
    raise exception 'invite_expired' using errcode = 'P0001';
  end if;

  -- 같은 사람 · 같은 회사 합류를 한 줄로(다른 코드로 동시에 들어와도) — 멤버십 · 고용 이력 확인과 넣기 사이 경합을 없앤다
  perform pg_advisory_xact_lock(
    hashtextextended('foldy.invite_join:' || v_invite.organization_id::text || ':' || p_user_id::text, 0)
  );

  select m.*
    into v_membership
    from public.memberships m
   where m.organization_id = v_invite.organization_id
     and m.user_id = p_user_id
   for update;

  if found then
    if v_membership.status = 'active' then
      return query
      select v_membership.organization_id, v_membership.role, v_membership.status::text;
      return;
    end if;

    if v_membership.status in ('suspended', 'removed') then
      raise exception 'membership_blocked' using errcode = 'P0001';
    end if;

    -- 'invited': same rules as a new join (the code's role, tier and use count)
    if v_invite.used_count >= v_invite.max_uses then
      raise exception 'invite_maxed' using errcode = 'P0001';
    end if;

    update public.memberships m
       set status    = 'active',
           role      = v_invite.default_role,
           tier      = case
                         when v_invite.tier is not null then v_invite.tier
                         when m.role is distinct from v_invite.default_role or m.tier is null
                           then public.default_tier_for_role(v_invite.default_role)
                         else m.tier
                       end,
           joined_at = coalesce(m.joined_at, now())
     where m.id = v_membership.id
     returning m.* into v_membership;
  else
    if v_invite.used_count >= v_invite.max_uses then
      raise exception 'invite_maxed' using errcode = 'P0001';
    end if;

    insert into public.memberships (
      organization_id, user_id, role, tier, status, joined_at
    )
    values (
      v_invite.organization_id, p_user_id,
      v_invite.default_role, v_join_tier, 'active', now()
    )
    returning * into v_membership;
  end if;

  update public.invite_codes ic
     set used_count = ic.used_count + 1
   where ic.id = v_invite.id;

  -- J5 ⑦: 고용 형태 — 이 회사 고용 이력이 아직 없을 때만, 책임자 이름으로(좁은 길 foldy.employment_join). 이미 있으면 건너뛴다.
  if v_invite.employment_type is not null
     and not exists (
       select 1 from public.employment_type_history h
        where h.organization_id = v_invite.organization_id
          and h.user_id = p_user_id
     ) then
    perform set_config('foldy.employment_join', v_invite.id::text, true);
    begin
      insert into public.employment_type_history
        (organization_id, user_id, employment_type, effective_from, effective_to, created_by_user_id)
      values
        (v_invite.organization_id, p_user_id, v_invite.employment_type,
         (now() at time zone coalesce(v_org_tz, 'UTC'))::date, null, v_invite.issued_by_user_id);
    exception when insufficient_privilege then
      perform set_config('foldy.employment_join', '', true);
      -- 드문 경합(책임자 권한이 방금 사라짐) — 합류 전체를 되돌리고 코드가 멈춘 것으로 알린다
      raise exception 'invite_inactive' using errcode = 'P0001';
    end;
    perform set_config('foldy.employment_join', '', true);
  end if;

  return query
  select v_membership.organization_id, v_membership.role, v_membership.status::text;
end;
$function$;
