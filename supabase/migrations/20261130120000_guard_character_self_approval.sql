-- Trava extra contra autoaprovação de fichas, independente das funções de gatilho que existem só
-- no banco publicado (ver 20261113022300). Pode ser aplicada no banco publicado sem conflito.

-- Somente o mestre da campanha pode aprovar ou recusar uma ficha. Um jogador pode enviar (pending)
-- ou retirar a ficha, mas nunca marcá-la como aprovada nem levar uma aprovação para outra campanha.
-- Chamadas sem usuário (service role, cascatas de exclusão) continuam livres.
create or replace function private.enforce_character_approval_flow()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    return new;
  end if;

  if new.campaign_id is not null and (select private.is_campaign_gm(new.campaign_id)) then
    return new;
  end if;

  if new.campaign_approval_status = 'approved'
    and (old.campaign_approval_status is distinct from 'approved'
      or old.campaign_id is distinct from new.campaign_id)
  then
    raise exception 'CHARACTER_APPROVAL_REQUIRES_GM'
      using hint = 'Somente o mestre da campanha pode aprovar esta ficha.';
  end if;

  if new.campaign_approval_status = 'rejected'
    and old.campaign_approval_status is distinct from 'rejected'
  then
    raise exception 'CHARACTER_APPROVAL_REQUIRES_GM'
      using hint = 'Somente o mestre da campanha pode recusar esta ficha.';
  end if;

  return new;
end;
$$;

revoke all on function private.enforce_character_approval_flow() from public, anon, authenticated;

drop trigger if exists characters_enforce_approval_flow on public.characters;
create trigger characters_enforce_approval_flow
  before update of campaign_approval_status, campaign_id on public.characters
  for each row execute function private.enforce_character_approval_flow();
