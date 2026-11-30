
alter table public.characters
  add column if not exists approval_status text not null default 'approved';

alter table public.characters
  drop constraint if exists characters_approval_status_check;
alter table public.characters
  add constraint characters_approval_status_check
  check (approval_status in ('pending', 'approved', 'rejected'));

create index if not exists characters_campaign_approval_idx
  on public.characters (campaign_id, approval_status, character_type);

create or replace function private.guard_character_approval()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.campaign_id is not null
       and new.character_type = 'player'
       and new.owner_id = auth.uid()
       and not private.is_campaign_gm(new.campaign_id) then
      new.approval_status := 'pending';
    elsif new.approval_status not in ('approved', 'pending', 'rejected') then
      raise exception 'INVALID_CHARACTER_APPROVAL_STATUS';
    end if;
    return new;
  end if;

  if auth.uid() is not null
     and not private.is_campaign_gm(old.campaign_id)
     and new.approval_status is distinct from old.approval_status then
    raise exception 'ONLY_GAME_MASTER_CAN_REVIEW_CHARACTER';
  end if;

  if auth.uid() is not null
     and new.campaign_id is distinct from old.campaign_id
     and new.campaign_id is not null
     and new.character_type = 'player'
     and not private.is_campaign_gm(new.campaign_id) then
    new.approval_status := 'pending';
  end if;

  return new;
end;
$$;

drop trigger if exists characters_guard_approval on public.characters;
create trigger characters_guard_approval
before insert or update on public.characters
for each row execute function private.guard_character_approval();

drop policy if exists "owners and campaign members read characters" on public.characters;
create policy "owners and approved campaign characters read"
on public.characters for select
using (
  owner_id = (select auth.uid())
  or (
    campaign_id is not null
    and approval_status = 'approved'
    and (select private.is_campaign_member(characters.campaign_id))
  )
  or (
    campaign_id is not null
    and (select private.is_campaign_gm(characters.campaign_id))
  )
);

