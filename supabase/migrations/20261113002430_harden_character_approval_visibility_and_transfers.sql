
drop policy if exists "owners and approved campaign characters read" on public.characters;

create or replace function private.protect_character_campaign_approval()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.campaign_id is distinct from old.campaign_id
     and new.campaign_id is not null
     and not private.is_campaign_gm(new.campaign_id) then
    new.campaign_approval_status := 'pending';
    new.campaign_approval_updated_at := null;
    new.campaign_approval_updated_by := null;
  elsif new.campaign_id is null and old.campaign_id is not null
        and not private.is_campaign_gm(old.campaign_id) then
    new.campaign_approval_status := 'not_submitted';
    new.campaign_approval_updated_at := null;
    new.campaign_approval_updated_by := null;
  end if;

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
