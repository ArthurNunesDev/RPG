-- A mesa de dados rolava no navegador e gravava o total enviado pelo cliente, o que permitia forjar
-- resultados. Agora a rolagem acontece no banco e o cliente não pode mais inserir no histórico.

create or replace function public.roll_dice(
  p_sides integer,
  p_quantity integer default 1,
  p_modifier integer default 0,
  p_mode text default 'normal',
  p_scope text default 'personal',
  p_campaign_id uuid default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_count integer;
  v_rolls jsonb := '[]'::jsonb;
  v_values integer[] := '{}';
  v_kept integer;
  v_sum integer := 0;
  v_total integer;
  v_formula text;
  v_row public.roll_history%rowtype;
  i integer;
begin
  if v_user is null then raise exception 'AUTH_REQUIRED'; end if;
  if p_sides not in (4, 6, 8, 10, 12, 20, 100) then raise exception 'Dado inválido.'; end if;
  if p_quantity is null or p_quantity < 1 or p_quantity > 20 then raise exception 'Quantidade deve ficar entre 1 e 20.'; end if;
  if p_modifier is null or p_modifier < -1000 or p_modifier > 1000 then raise exception 'Modificador fora do limite.'; end if;
  if p_mode not in ('normal', 'advantage', 'disadvantage') then raise exception 'Modo de rolagem inválido.'; end if;
  if p_mode <> 'normal' and (p_sides <> 20 or p_quantity <> 1) then raise exception 'Vantagem e desvantagem valem apenas para 1d20.'; end if;
  if p_scope not in ('personal', 'campaign') then raise exception 'Escopo inválido.'; end if;
  if p_scope = 'campaign' and p_campaign_id is null then raise exception 'Selecione uma campanha.'; end if;

  -- Mesmas regras da antiga política de inserção: observadores não rolam.
  if p_campaign_id is null then
    if not exists (select 1 from public.profiles p where p.id = v_user and p.preferred_role in ('gm', 'player')) then
      raise exception 'Observadores não podem rolar dados.';
    end if;
  elsif not (select private.can_roll_in_campaign(p_campaign_id)) then
    raise exception 'Você não pode rolar dados nesta campanha.';
  end if;

  v_count := case when p_mode = 'normal' then p_quantity else 2 end;
  for i in 1..v_count loop
    v_values := v_values || (floor(random() * p_sides)::integer + 1);
  end loop;

  if p_mode = 'normal' then
    v_kept := null;
  elsif v_values[1] = v_values[2] then
    v_kept := 1;
  elsif p_mode = 'advantage' then
    v_kept := case when v_values[1] > v_values[2] then 1 else 2 end;
  else
    v_kept := case when v_values[1] < v_values[2] then 1 else 2 end;
  end if;

  for i in 1..v_count loop
    v_rolls := v_rolls || jsonb_build_object('sides', p_sides, 'value', v_values[i], 'kept', v_kept is null or v_kept = i);
    if v_kept is null or v_kept = i then v_sum := v_sum + v_values[i]; end if;
  end loop;

  v_total := v_sum + p_modifier;
  v_formula := (case when p_mode = 'normal' then p_quantity else 1 end)::text || 'd' || p_sides::text
    || case p_mode when 'advantage' then ' (vantagem)' when 'disadvantage' then ' (desvantagem)' else '' end
    || case when p_modifier >= 0 then '+' else '' end || p_modifier::text;

  insert into public.roll_history (user_id, campaign_id, scope, formula, rolls, total)
  values (v_user, p_campaign_id, p_scope, v_formula, v_rolls, v_total)
  returning * into v_row;

  return jsonb_build_object(
    'id', v_row.id, 'user_id', v_row.user_id, 'campaign_id', v_row.campaign_id, 'scope', v_row.scope,
    'formula', v_row.formula, 'rolls', v_row.rolls, 'total', v_row.total, 'created_at', v_row.created_at
  );
end;
$$;

revoke all on function public.roll_dice(integer, integer, integer, text, text, uuid) from public, anon;
grant execute on function public.roll_dice(integer, integer, integer, text, text, uuid) to authenticated;

-- Sem política de inserção, o cliente só grava rolagens pela função acima.
drop policy if exists "users create their own roll history" on public.roll_history;
revoke insert on public.roll_history from authenticated;
