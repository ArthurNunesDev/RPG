-- Registro retroativo: as colunas de aprovação de fichas e as funções de gatilho
-- private.guard_character_approval / private.protect_character_campaign_approval foram criadas
-- direto no banco publicado e nunca entraram no repositório. Sem este arquivo, um banco novo
-- falha na migração seguinte (20261113022357), que já usa campaign_approval_status.
--
-- Tudo aqui é condicional: no banco publicado, onde esses objetos já existem, nada é alterado.

alter table public.characters
  add column if not exists campaign_approval_status text not null default 'not_submitted'
    check (campaign_approval_status in ('not_submitted', 'pending', 'approved', 'rejected')),
  add column if not exists campaign_approval_updated_at timestamptz,
  add column if not exists campaign_approval_updated_by uuid references public.profiles(id) on delete set null;

do $do$
begin
  -- Somente o mestre aprova ou recusa; jogadores enviam (pending) ou retiram a ficha.
  if to_regprocedure('private.guard_character_approval()') is null then
    execute $fn$
      create function private.guard_character_approval()
      returns trigger
      language plpgsql
      security definer
      set search_path = ''
      as $body$
      begin
        if (select auth.uid()) is null then return new; end if;
        if new.campaign_id is not null and (select private.is_campaign_gm(new.campaign_id)) then return new; end if;
        if tg_op = 'INSERT' then
          if new.campaign_approval_status in ('approved', 'rejected') then
            raise exception 'CHARACTER_APPROVAL_REQUIRES_GM';
          end if;
          return new;
        end if;
        if (new.campaign_approval_status = 'approved'
              and (old.campaign_approval_status is distinct from 'approved' or old.campaign_id is distinct from new.campaign_id))
          or (new.campaign_approval_status = 'rejected' and old.campaign_approval_status is distinct from 'rejected')
        then
          raise exception 'CHARACTER_APPROVAL_REQUIRES_GM';
        end if;
        return new;
      end;
      $body$
    $fn$;
    execute 'create trigger characters_guard_approval before insert or update on public.characters
             for each row execute function private.guard_character_approval()';
  end if;

  -- Ao mudar de campanha, registra quem e quando alterou a aprovação.
  if to_regprocedure('private.protect_character_campaign_approval()') is null then
    execute $fn$
      create function private.protect_character_campaign_approval()
      returns trigger
      language plpgsql
      security definer
      set search_path = ''
      as $body$
      begin
        if new.campaign_approval_status is distinct from old.campaign_approval_status then
          new.campaign_approval_updated_at := now();
          new.campaign_approval_updated_by := coalesce((select auth.uid()), new.campaign_approval_updated_by);
        end if;
        return new;
      end;
      $body$
    $fn$;
    execute 'create trigger characters_protect_campaign_approval before update on public.characters
             for each row execute function private.protect_character_campaign_approval()';
  end if;
end;
$do$;
