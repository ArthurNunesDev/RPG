
alter table public.characters
  add column if not exists campaign_approval_status text not null default 'not_submitted',
  add column if not exists campaign_approval_updated_at timestamptz,
  add column if not exists campaign_approval_updated_by uuid references public.profiles(id);

alter table public.characters
  drop constraint if exists characters_campaign_approval_status_check;
alter table public.characters
  add constraint characters_campaign_approval_status_check
  check (campaign_approval_status in ('not_submitted','pending','approved','rejected'));

update public.characters
set campaign_approval_status = 'approved'
where campaign_id is not null and character_type = 'player'
  and campaign_approval_status = 'not_submitted';

update public.characters
set campaign_approval_status = 'approved'
where campaign_id is not null and character_type = 'npc'
  and campaign_approval_status = 'not_submitted';

create or replace function private.protect_character_campaign_approval()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.campaign_approval_status is distinct from old.campaign_approval_status then
    if new.campaign_id is null then
      if new.campaign_approval_status <> 'not_submitted' then
        raise exception 'CHARACTER_APPROVAL_REQUIRES_CAMPAIGN';
      end if;
    elsif not private.is_campaign_gm(new.campaign_id) then
      if new.campaign_approval_status <> 'pending' then
        raise exception 'ONLY_GAME_MASTER_CAN_APPROVE_CHARACTERS';
      end if;
      if old.campaign_approval_status not in ('not_submitted','pending','rejected') then
        raise exception 'CHARACTER_ALREADY_APPROVED';
      end if;
    else
      new.campaign_approval_updated_at := now();
      new.campaign_approval_updated_by := auth.uid();
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists protect_character_campaign_approval on public.characters;
create trigger protect_character_campaign_approval
before update on public.characters
for each row execute function private.protect_character_campaign_approval();

drop policy if exists "owners and campaign members read characters" on public.characters;
create policy "owners game masters and approved campaign members read characters"
on public.characters for select
using (
  owner_id = (select auth.uid())
  or (
    campaign_id is not null
    and (
      (select private.is_campaign_gm(campaign_id))
      or (
        campaign_approval_status = 'approved'
        and (select private.is_campaign_member(campaign_id))
      )
    )
  )
);

drop policy if exists "campaign members create characters" on public.characters;
create policy "campaign members submit characters and GMs create NPCs"
on public.characters for insert
with check (
  owner_id = (select auth.uid())
  and (
    (
      campaign_id is null
      and character_type = 'player'
      and npc_role is null
      and campaign_approval_status = 'not_submitted'
      and exists (
        select 1 from public.game_systems gs
        where gs.id = characters.game_system_id
          and (gs.is_official or gs.created_by = (select auth.uid()))
      )
    )
    or
    (
      campaign_id is not null
      and exists (
        select 1 from public.campaigns c
        where c.id = characters.campaign_id
          and c.game_system_id = characters.game_system_id
      )
      and (
        (
          character_type = 'player'
          and npc_role is null
          and campaign_approval_status = 'pending'
          and exists (
            select 1 from public.campaign_members cm
            where cm.campaign_id = characters.campaign_id
              and cm.user_id = (select auth.uid())
              and cm.role = 'player'
          )
        )
        or
        (
          character_type = 'npc'
          and npc_role in ('ally','enemy','neutral')
          and campaign_approval_status = 'approved'
          and (select private.is_campaign_gm(campaign_id))
        )
      )
    )
  )
);
