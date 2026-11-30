-- Gestão de participantes pelo mestre: trocar jogador ↔ observador e remover alguém da campanha.
-- Quem é removido não volta só com o PIN: o mestre precisa liberar de novo.

create table if not exists private.campaign_removed_members (
  campaign_id uuid not null references public.campaigns(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  removed_by uuid references public.profiles(id) on delete set null,
  removed_at timestamptz not null default now(),
  primary key (campaign_id, user_id)
);
alter table private.campaign_removed_members enable row level security;

create or replace function public.set_campaign_member_role(p_campaign_id uuid, p_user_id uuid, p_role text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (select private.is_campaign_gm(p_campaign_id)) then raise exception 'CAMPAIGN_GM_REQUIRED'; end if;
  if p_role not in ('player', 'observer') then raise exception 'Papel inválido.'; end if;
  update public.campaign_members
  set role = p_role
  where campaign_id = p_campaign_id and user_id = p_user_id and role in ('player', 'observer');
  if not found then raise exception 'Participante não encontrado.'; end if;
end;
$$;

create or replace function public.remove_campaign_member(p_campaign_id uuid, p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (select private.is_campaign_gm(p_campaign_id)) then raise exception 'CAMPAIGN_GM_REQUIRED'; end if;

  delete from public.campaign_members
  where campaign_id = p_campaign_id and user_id = p_user_id and role in ('player', 'observer');
  if not found then raise exception 'Participante não encontrado.'; end if;

  insert into private.campaign_removed_members (campaign_id, user_id, removed_by)
  values (p_campaign_id, p_user_id, (select auth.uid()))
  on conflict (campaign_id, user_id) do update set removed_by = excluded.removed_by, removed_at = now();

  delete from private.realm_session_members sm
  using private.realm_sessions s
  where sm.session_id = s.id and s.campaign_id = p_campaign_id and sm.user_id = p_user_id;

  -- As fichas continuam com o dono, apenas desvinculadas da campanha.
  update public.characters
  set campaign_id = null, campaign_approval_status = 'not_submitted'
  where campaign_id = p_campaign_id and owner_id = p_user_id and character_type = 'player';
end;
$$;

create or replace function public.list_removed_campaign_members(p_campaign_id uuid)
returns table (user_id uuid, username text, removed_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (select private.is_campaign_gm(p_campaign_id)) then raise exception 'CAMPAIGN_GM_REQUIRED'; end if;
  return query
    select r.user_id, p.username, r.removed_at
    from private.campaign_removed_members r
    join public.profiles p on p.id = r.user_id
    where r.campaign_id = p_campaign_id
    order by r.removed_at desc;
end;
$$;

create or replace function public.allow_campaign_member_return(p_campaign_id uuid, p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (select private.is_campaign_gm(p_campaign_id)) then raise exception 'CAMPAIGN_GM_REQUIRED'; end if;
  delete from private.campaign_removed_members where campaign_id = p_campaign_id and user_id = p_user_id;
end;
$$;

-- Mesma função da migração 20261112184641, agora recusando quem foi removido pelo mestre.
create or replace function public.join_realm_session(p_user_id uuid, p_pin text, p_role text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_session private.realm_sessions%rowtype;
  existing_role text;
begin
  if p_user_id is null
    or p_pin !~ '^[A-Z0-9]{8}$'
    or p_role not in ('player', 'observer')
  then
    raise exception 'INVALID_SESSION_DETAILS';
  end if;

  select * into target_session
  from private.realm_sessions
  where pin = p_pin and status = 'active'
  for update;

  if not found then
    raise exception 'SESSION_NOT_FOUND';
  end if;

  if exists (
    select 1 from private.campaign_removed_members r
    where r.campaign_id = target_session.campaign_id and r.user_id = p_user_id
  ) then
    raise exception 'CAMPAIGN_ACCESS_REVOKED';
  end if;

  select cm.role into existing_role
  from public.campaign_members cm
  where cm.campaign_id = target_session.campaign_id
    and cm.user_id = p_user_id;

  if existing_role is null then
    insert into public.campaign_members(campaign_id, user_id, role)
    values (target_session.campaign_id, p_user_id, p_role);
  end if;

  insert into private.realm_session_members(session_id, user_id)
  values (target_session.id, p_user_id)
  on conflict (session_id, user_id) do nothing;

  return target_session.id;
end;
$$;

revoke all on function public.join_realm_session(uuid, text, text) from public, anon, authenticated;
grant execute on function public.join_realm_session(uuid, text, text) to service_role;
revoke all on function public.list_removed_campaign_members(uuid) from public, anon;
revoke all on function public.allow_campaign_member_return(uuid, uuid) from public, anon;
grant execute on function public.list_removed_campaign_members(uuid) to authenticated;
grant execute on function public.allow_campaign_member_return(uuid, uuid) to authenticated;
revoke all on function public.set_campaign_member_role(uuid, uuid, text) from public, anon;
revoke all on function public.remove_campaign_member(uuid, uuid) from public, anon;
grant execute on function public.set_campaign_member_role(uuid, uuid, text) to authenticated;
grant execute on function public.remove_campaign_member(uuid, uuid) to authenticated;
