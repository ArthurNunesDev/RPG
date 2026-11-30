
create or replace function private.protect_character_campaign_approval()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.campaign_id is distinct from old.campaign_id then
    if new.campaign_id is null then
      new.campaign_approval_status := 'not_submitted';
      new.campaign_approval_updated_at := null;
      new.campaign_approval_updated_by := null;
    elsif not private.is_campaign_gm(new.campaign_id) then
      new.campaign_approval_status := 'pending';
      new.campaign_approval_updated_at := null;
      new.campaign_approval_updated_by := null;
    end if;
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
      if new.campaign_id is not distinct from old.campaign_id
         and old.campaign_approval_status not in ('not_submitted','pending','rejected') then
        raise exception 'CHARACTER_ALREADY_APPROVED';
      end if;
      new.campaign_approval_updated_at := null;
      new.campaign_approval_updated_by := null;
    else
      new.campaign_approval_updated_at := now();
      new.campaign_approval_updated_by := auth.uid();
    end if;
  elsif not private.is_campaign_gm(coalesce(new.campaign_id, old.campaign_id)) then
    new.campaign_approval_updated_at := old.campaign_approval_updated_at;
    new.campaign_approval_updated_by := old.campaign_approval_updated_by;
  end if;
  return new;
end;
$$;
