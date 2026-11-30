import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity, ArrowDown, ArrowUp, Check, ChevronRight, CirclePause, CirclePlay, Crosshair, Flag, HeartPulse,
  Lock, LockOpen, MoreHorizontal, Plus, RefreshCw, Shield, ShieldOff, SkipForward, Sparkles, Swords, Target,
  Timer, UserCog, Users, X, Zap,
} from "lucide-react";
import { supabase } from "../lib/supabase.js";
import { getOrderInitiative, getOrderVitals, rollDice } from "../lib/combat.js";
import "../styles/combat.css";

const REACTION_TYPES = ["dodge", "counterattack", "defend"];
const SIDE_LABELS = { players: "Jogador", enemies: "Inimigo", allies: "Aliado", neutral: "Neutro" };
const NPC_ROLE_LABELS = { enemy: "Inimigo", ally: "Aliado", neutral: "Neutro" };
const REACTION_LABELS = { dodge: "Esquiva", counterattack: "Contra-ataque", defend: "Defesa" };

function getSide(character) {
  if (character.character_type === "player") return "players";
  if (character.npc_role === "enemy") return "enemies";
  if (character.npc_role === "ally") return "allies";
  return "neutral";
}

function getActions(combatant, kind) {
  const value = combatant?.sheet_snapshot?.[kind] ?? [];
  if (Array.isArray(value)) return value.filter((item) => item && typeof item === "object" && item.name);
  return typeof value === "string"
    ? value.split("\n").filter(Boolean).map((name) => ({ id: name, name, testFormula: "1d20", damageFormula: kind === "attacks" ? "2d10" : "", skill: "Luta" }))
    : [];
}

function isPassive(action) {
  return action.category === "passive" || action.actionCost === "passiva";
}

function isReaction(action) {
  return REACTION_TYPES.includes(action.actionType);
}

/** Todas as ações utilizáveis do combatente, já normalizadas com o tipo (ataque/habilidade). */
function getUsableActions(combatant) {
  return [
    ...getActions(combatant, "attacks").map((action) => ({ ...action, kind: "attack" })),
    ...getActions(combatant, "abilities").filter((action) => !isPassive(action)).map((action) => ({ ...action, kind: "ability" })),
  ];
}

function actionKey(action) {
  return `${action.kind}:${action.id || action.name}`;
}

function needsTarget(action) {
  if (!action) return false;
  if (action.kind === "attack") return true;
  if (action.actionType === "counterattack") return true;
  return action.effectType !== "utility" || Boolean(action.statusEffect);
}

function describeAction(action) {
  if (action.kind === "attack") return action.damageFormula ? `Ataque · dano ${action.damageFormula}` : "Ataque";
  if (isReaction(action)) return `Reação · ${REACTION_LABELS[action.actionType]}`;
  if (action.effectType === "damage") return action.damageFormula ? `Habilidade · dano ${action.damageFormula}` : "Habilidade de dano";
  if (action.effectType === "healing") return action.healingFormula ? `Habilidade · cura ${action.healingFormula}` : "Habilidade de cura";
  return action.statusEffect ? `Habilidade · aplica ${action.statusEffect}` : "Habilidade de utilidade";
}

function getRequestAction(combatants, request) {
  const actor = combatants.find((item) => item.character_id === request.actor_character_id);
  return getUsableActions(actor).find((action) => action.id === request.action_id || action.name === request.action_id) ?? null;
}

function describeEvent(event) {
  const result = event.result ?? {};
  return result.message || (event.event_type === "initiative" ? "Iniciativa registrada." : event.event_type);
}

function hpTone(current, max) {
  if (!max) return "empty";
  const ratio = current / max;
  if (ratio <= 0) return "down";
  if (ratio <= 0.25) return "critical";
  if (ratio <= 0.5) return "hurt";
  return "healthy";
}

function percent(current, max) {
  return max > 0 ? Math.max(0, Math.min(100, (current / max) * 100)) : 0;
}

function buildCombatantPayload(character, userId, order) {
  const initiative = getOrderInitiative(character);
  const vitals = getOrderVitals(character);
  const side = getSide(character);
  return {
    character_id: character.id,
    character_name: character.name,
    owner_id: character.owner_id,
    side,
    initiative: initiative.total,
    initiative_rolls: initiative.rolls,
    current_hp: vitals.hp,
    max_hp: vitals.hpMax,
    current_pe: vitals.pe,
    max_pe: vitals.peMax,
    current_pd: vitals.pd,
    max_pd: vitals.pdMax,
    defense: Number(character.sheet?.vitals?.defense) || 10,
    sheet_snapshot: character.sheet && typeof character.sheet === "object" ? character.sheet : {},
    turn_order: order + 1,
    sort_order: order,
    turn_control: character.owner_id === userId ? "gm" : side === "players" ? "player" : "gm",
  };
}

export default function CombatPanel({ sessionId, campaignId, gameSystemId, characters, memberNames, userId, isGm, isObserver }) {
  const [encounter, setEncounter] = useState(null);
  const [systemSlug, setSystemSlug] = useState("");
  const [combatants, setCombatants] = useState([]);
  const [events, setEvents] = useState([]);
  const [requests, setRequests] = useState([]);
  const [effects, setEffects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Seleções do painel de ação.
  const [actorId, setActorId] = useState("");
  const [targetId, setTargetId] = useState("");
  const [actionId, setActionId] = useState("");
  const [gmTool, setGmTool] = useState("action");
  const [expandedId, setExpandedId] = useState("");
  const [newCombatantId, setNewCombatantId] = useState("");

  // Preparação.
  const [rosterSelection, setRosterSelection] = useState(() => new Set());

  // Ferramentas do mestre.
  const [manualAmount, setManualAmount] = useState("");
  const [effectName, setEffectName] = useState("Veneno");
  const [effectDurationFormula, setEffectDurationFormula] = useState("1d5");
  const [effectDamageFormula, setEffectDamageFormula] = useState("1d4");
  const [effectDuplicateMode, setEffectDuplicateMode] = useState("refresh");
  const [editingEffectId, setEditingEffectId] = useState("");
  const [editingEffectName, setEditingEffectName] = useState("");
  const [editingEffectDamage, setEditingEffectDamage] = useState("0");
  const [editingEffectRounds, setEditingEffectRounds] = useState("1");

  const loadCombat = useCallback(async (silent = false) => {
    if (!supabase || !sessionId) return;
    if (!silent) setLoading(true);
    try {
      const { data: active, error: encounterError } = await supabase.from("combat_encounters")
        .select("*").eq("session_id", sessionId).eq("status", "active").maybeSingle();
      if (encounterError) throw encounterError;
      setEncounter(active);
      if (!active) {
        setCombatants([]); setEvents([]); setRequests([]); setEffects([]);
        return;
      }
      const [cb, ev, rq, fx] = await Promise.all([
        supabase.from("combatants").select("*").eq("encounter_id", active.id).order("turn_order", { ascending: true }).order("id", { ascending: true }),
        supabase.from("combat_events").select("*").eq("encounter_id", active.id).order("created_at", { ascending: false }).limit(60),
        supabase.from("combat_action_requests").select("*").eq("encounter_id", active.id).order("requested_at", { ascending: false }).limit(30),
        supabase.from("combat_effects").select("*").eq("encounter_id", active.id).gt("remaining_rounds", 0).order("created_at", { ascending: true }),
      ]);
      if (cb.error) throw cb.error;
      if (ev.error) throw ev.error;
      if (rq.error) throw rq.error;
      if (fx.error) throw fx.error;

      const combatantIds = (cb.data ?? []).map((item) => item.id);
      let sheetRows = [];
      if (combatantIds.length) {
        const { data: sheets, error: sheetsError } = await supabase
          .from("combatant_sheets")
          .select("combatant_id,sheet_snapshot")
          .in("combatant_id", combatantIds);
        if (sheetsError) throw sheetsError;
        sheetRows = sheets ?? [];
      }
      const sheetByCombatant = new Map(sheetRows.map((item) => [item.combatant_id, item.sheet_snapshot]));
      setCombatants((cb.data ?? []).map((item) => ({ ...item, sheet_snapshot: sheetByCombatant.get(item.id) ?? null })));
      setEvents(ev.data ?? []); setRequests(rq.data ?? []); setEffects(fx.data ?? []);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Não foi possível carregar o combate.");
    } finally {
      if (!silent) setLoading(false);
    }
  }, [sessionId]);

  useEffect(() => {
    let cancelled = false;
    if (!gameSystemId || !supabase) { setSystemSlug(""); return undefined; }
    supabase.from("game_systems").select("slug").eq("id", gameSystemId).maybeSingle()
      .then(({ data, error: systemError }) => {
        if (!cancelled) setSystemSlug(systemError ? "" : data?.slug || "");
      });
    return () => { cancelled = true; };
  }, [gameSystemId]);

  useEffect(() => { loadCombat(); }, [loadCombat]);

  useEffect(() => {
    if (!supabase || !sessionId) return undefined;
    const channel = supabase.channel("combat-live:" + sessionId)
      .on("postgres_changes", { event: "*", schema: "public", table: "combat_encounters", filter: "session_id=eq." + sessionId }, () => loadCombat(true));
    if (encounter?.id) {
      const filter = "encounter_id=eq." + encounter.id;
      for (const table of ["combatants", "combat_events", "combat_action_requests", "combat_effects"]) {
        channel.on("postgres_changes", { event: "*", schema: "public", table, filter }, () => loadCombat(true));
      }
    }
    channel.subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [sessionId, encounter?.id, loadCombat]);

  const isOrderSystem = systemSlug === "ordem-paranormal";

  const approvedCharacters = useMemo(() => characters.filter((item) => {
    if (item.status !== "active" || item.game_system_id !== gameSystemId) return false;
    const isCampaignCharacter = item.campaign_id === campaignId && (
      item.campaign_approval_status === "approved"
      || (isGm && item.owner_id === userId)
    );
    const isGmPersonalCharacter = isGm && !item.campaign_id && item.owner_id === userId;
    return isCampaignCharacter || isGmPersonalCharacter;
  }), [characters, campaignId, gameSystemId, isGm, userId]);

  const sortedCombatants = useMemo(
    () => [...combatants].sort((a, b) => a.turn_order - b.turn_order || a.id.localeCompare(b.id)),
    [combatants],
  );
  const eligibleCombatants = useMemo(() => sortedCombatants.filter((item) => item.is_active && !item.turn_blocked), [sortedCombatants]);
  const currentCombatant = eligibleCombatants[encounter?.turn_index ?? 0] ?? null;
  const pendingRequests = requests.filter((request) => request.status === "pending");
  const availableToAdd = approvedCharacters.filter((character) => !combatants.some((item) => item.character_id === character.id));
  const rosterGroups = useMemo(() => {
    const master = availableToAdd.filter((character) => character.owner_id === userId);
    const byOwner = new Map();
    availableToAdd.filter((character) => character.owner_id !== userId).forEach((character) => {
      if (!byOwner.has(character.owner_id)) byOwner.set(character.owner_id, []);
      byOwner.get(character.owner_id).push(character);
    });
    const players = [...byOwner.entries()]
      .map(([ownerId, items]) => ({ ownerId, ownerName: memberNames?.get?.(ownerId) || "Jogador", characters: items }))
      .sort((a, b) => a.ownerName.localeCompare(b.ownerName, "pt-BR"));
    return { master, players };
  }, [availableToAdd, memberNames, userId]);

  const isMyTurn = Boolean(currentCombatant && currentCombatant.owner_id === userId && currentCombatant.turn_control === "player" && !isGm);
  const ownCombatant = sortedCombatants.find((item) => item.owner_id === userId && item.side === "players" && item.is_active && !item.turn_blocked && item.turn_control === "player") ?? null;

  // Quem age: o mestre pode escolher qualquer combatente; o jogador age com o próprio personagem.
  const actor = isGm
    ? sortedCombatants.find((item) => item.id === actorId) ?? currentCombatant
    : isMyTurn ? currentCombatant : ownCombatant;
  const canPlayerAct = !isGm && !isObserver && !encounter?.turns_paused && Boolean(actor);
  const actorActions = useMemo(() => {
    const actions = getUsableActions(actor);
    if (isGm || isMyTurn) return actions;
    return actions.filter(isReaction); // Fora do próprio turno o jogador só pode reagir.
  }, [actor, isGm, isMyTurn]);
  const selectedAction = actorActions.find((action) => actionKey(action) === actionId) ?? null;
  const target = sortedCombatants.find((item) => item.id === targetId) ?? null;

  // Limpa seleções que deixaram de existir (combatente removido, troca de turno etc.).
  useEffect(() => {
    if (actionId && !selectedAction) setActionId("");
  }, [actionId, selectedAction]);
  useEffect(() => {
    if (targetId && !combatants.some((item) => item.id === targetId)) setTargetId("");
    if (actorId && !combatants.some((item) => item.id === actorId)) setActorId("");
  }, [combatants, targetId, actorId]);
  // Na troca de turno, o mestre volta a controlar o combatente da vez.
  useEffect(() => { setActorId(""); setActionId(""); }, [currentCombatant?.id]);

  const report = (message) => { setNotice(message); setError(""); };
  const fail = (err, fallback) => { setError(err instanceof Error ? err.message : fallback); setNotice(""); };

  async function run(task, fallback) {
    if (busy) return;
    setBusy(true); setError(""); setNotice("");
    try { await task(); }
    catch (err) { fail(err, fallback); }
    finally { setBusy(false); }
  }

  const startCombat = () => {
    if (!isGm || !isOrderSystem || !approvedCharacters.length) return;
    return run(async () => {
      const chosen = approvedCharacters.filter((character) => rosterSelection.has(character.id));
      if (!chosen.length) throw new Error("Selecione ao menos um personagem para iniciar o combate.");
      const ordered = chosen.map((character, index) => buildCombatantPayload(character, userId, index))
        .sort((a, b) => b.initiative - a.initiative || a.sort_order - b.sort_order)
        .map((item, index) => ({ ...item, turn_order: index + 1, sort_order: index }));
      const { error: createError } = await supabase.rpc("start_combat_encounter", {
        p_session_id: sessionId,
        p_campaign_id: campaignId,
        p_game_system: "ordem-paranormal",
        p_combatants: ordered,
      });
      if (createError) throw createError;
      setRosterSelection(new Set());
      await loadCombat(true);
      report(`Iniciativa rolada para ${ordered.length} combatente(s). ${ordered[0].character_name} começa.`);
    }, "Não foi possível iniciar o combate.");
  };

  const addCombatant = (characterId) => {
    if (!isGm || !encounter || !characterId) return;
    const character = availableToAdd.find((item) => item.id === characterId);
    if (!character) return;
    return run(async () => {
      const nextOrder = sortedCombatants.length ? Math.max(...sortedCombatants.map((item) => item.turn_order)) : 0;
      const payload = { ...buildCombatantPayload(character, userId, nextOrder), sort_order: sortedCombatants.length };
      const { data, error: insertError } = await supabase.rpc("add_combatant_to_encounter", {
        p_encounter_id: encounter.id,
        p_combatant: payload,
      });
      if (insertError) throw insertError;
      setNewCombatantId("");
      await loadCombat(true);
      report(data?.message || `${character.name} entrou no combate (iniciativa ${payload.initiative}).`);
    }, "Não foi possível adicionar o combatente.");
  };

  const updateCombatant = (combatant, patch, message) => {
    if (!isGm || !encounter) return;
    return run(async () => {
      const changesTurnAvailability = "turn_blocked" in patch || "is_active" in patch;
      if (changesTurnAvailability) {
        const { error: stateError } = await supabase.rpc("set_combatant_turn_state", {
          p_combatant_id: combatant.id,
          p_turn_blocked: patch.turn_blocked ?? combatant.turn_blocked,
          p_is_active: patch.is_active ?? combatant.is_active,
        });
        if (stateError) throw stateError;
      }
      const remainingPatch = Object.fromEntries(Object.entries(patch).filter(([key]) => !["turn_blocked", "is_active"].includes(key)));
      if (Object.keys(remainingPatch).length) {
        const { error: updateError } = await supabase.from("combatants")
          .update({ ...remainingPatch, updated_at: new Date().toISOString() }).eq("id", combatant.id);
        if (updateError) throw updateError;
      }
      await loadCombat(true);
      if (message) report(message);
    }, "Não foi possível atualizar o combatente.");
  };

  const giveTurnTo = (combatant) => {
    const index = eligibleCombatants.findIndex((item) => item.id === combatant.id);
    if (!isGm || !encounter || index < 0 || combatant.id === currentCombatant?.id) return;
    return run(async () => {
      const { data, error: turnError } = await supabase.rpc("advance_combat_turn", {
        p_encounter_id: encounter.id,
        p_target_character_id: combatant.character_id,
        p_advance_round: false,
        p_skip: false,
      });
      if (turnError) throw turnError;
      await loadCombat(true);
      report(data?.message || `Agora é a vez de ${combatant.character_name}.`);
    }, "Não foi possível definir o turno.");
  };

  const advanceTurn = (skip = false) => {
    if (!isGm || !encounter || !eligibleCombatants.length) return;
    return run(async () => {
      const { data, error: turnError } = await supabase.rpc("advance_combat_turn", {
        p_encounter_id: encounter.id,
        p_target_character_id: null,
        p_advance_round: true,
        p_skip: skip,
      });
      if (turnError) throw turnError;
      await loadCombat(true);
      report(data?.message || (skip ? "Turno pulado." : "Turno avançado."));
    }, "Não foi possível avançar o turno.");
  };

  const togglePause = () => {
    if (!isGm || !encounter) return;
    return run(async () => {
      const paused = !encounter.turns_paused;
      const { error: updateError } = await supabase.from("combat_encounters")
        .update({ turns_paused: paused, updated_at: new Date().toISOString() }).eq("id", encounter.id);
      if (updateError) throw updateError;
      await loadCombat(true);
      report(paused ? "Turnos pausados. Os jogadores não podem agir até você retomar." : "Turnos retomados.");
    }, "Não foi possível alterar os turnos.");
  };

  const reorderCombatant = (combatant, direction) => {
    const index = sortedCombatants.findIndex((item) => item.id === combatant.id);
    const other = sortedCombatants[index + direction];
    if (!isGm || !other || !encounter) return;
    return run(async () => {
      const { error: swapError } = await supabase.rpc("swap_combatant_turn_order", {
        p_encounter_id: encounter.id,
        p_first_combatant_id: combatant.id,
        p_second_combatant_id: other.id,
      });
      if (swapError) throw swapError;
      await loadCombat(true);
    }, "Não foi possível reorganizar os turnos.");
  };

  const endCombat = () => {
    if (!isGm || !encounter) return;
    if (!window.confirm("Encerrar este combate? O histórico será preservado.")) return;
    return run(async () => {
      const now = new Date().toISOString();
      const { error: updateError } = await supabase.from("combat_encounters")
        .update({ status: "completed", ended_at: now, updated_at: now }).eq("id", encounter.id);
      if (updateError) throw updateError;
      setTargetId(""); setActorId(""); setActionId("");
      await loadCombat(true);
      report("Combate encerrado. O histórico foi preservado.");
    }, "Não foi possível encerrar o combate.");
  };

  const submitAction = () => {
    if (!encounter || !actor || !selectedAction) return;
    if (needsTarget(selectedAction) && !target) { setError("Escolha um alvo clicando em um combatente da lista."); return; }
    const asGm = isGm;
    const reaction = isReaction(selectedAction);
    if (!asGm) {
      const allowed = !encounter.turns_paused && actor.owner_id === userId && !actor.turn_blocked && actor.turn_control === "player"
        && (isMyTurn || (reaction && !actor.actions_used?.reaction));
      if (!allowed) { setError("Você não pode agir agora. Aguarde a liberação do mestre."); return; }
    }
    return run(async () => {
      const { data: createdRequest, error: insertError } = await supabase.from("combat_action_requests").insert({
        encounter_id: encounter.id,
        actor_character_id: actor.character_id,
        target_character_id: target?.character_id ?? null,
        action_id: selectedAction.id || selectedAction.name,
        action_type: selectedAction.kind === "attack" ? "attack" : reaction ? selectedAction.actionType : "ability",
        payload: {
          action: { name: selectedAction.name, description: selectedAction.description },
          message: `${actor.character_name} solicitou ${selectedAction.name}${target ? ` contra ${target.character_name}` : ""}.`,
        },
        requested_by: userId,
      }).select("id").single();
      if (insertError) throw insertError;
      if (asGm) {
        const { data, error: resolveError } = await supabase.rpc("resolve_combat_action", { p_request_id: createdRequest.id, p_resolution: {} });
        if (resolveError) throw resolveError;
        report(data?.message || "Ação executada.");
      } else {
        report("Ação enviada. O mestre vai confirmar e o resultado aparecerá no histórico.");
      }
      setActionId("");
      await loadCombat(true);
    }, "Não foi possível executar a ação.");
  };

  const resolveRequest = (request, approved) => {
    if (!isGm) return;
    return run(async () => {
      let message = "Ação recusada.";
      if (approved) {
        const { data, error: rpcError } = await supabase.rpc("resolve_combat_action", { p_request_id: request.id, p_resolution: {} });
        if (rpcError) throw rpcError;
        message = data?.message || "Ação aprovada e aplicada.";
      } else {
        const { error: updateError } = await supabase.from("combat_action_requests").update({
          status: "rejected", resolved_by: userId, resolved_at: new Date().toISOString(),
        }).eq("id", request.id).eq("status", "pending");
        if (updateError) throw updateError;
      }
      await loadCombat(true);
      report(message);
    }, "Não foi possível resolver a solicitação.");
  };

  const applyManualChange = (mode) => {
    const amount = Math.floor(Number(manualAmount));
    if (!isGm || !encounter || !target) return;
    if (!Number.isFinite(amount) || amount <= 0) { setError("Informe um valor maior que zero."); return; }
    return run(async () => {
      const { data, error: updateError } = await supabase.rpc("apply_manual_combat_vitals", {
        p_combatant_id: target.id,
        p_damage: mode === "damage" ? amount : 0,
        p_healing: mode === "healing" ? amount : 0,
      });
      if (updateError) throw updateError;
      setManualAmount("");
      await loadCombat(true);
      report(data?.message || `${target.character_name} ${mode === "damage" ? "sofreu" : "recuperou"} ${amount} PV.`);
    }, "Não foi possível alterar os pontos de vida.");
  };

  const applyPeriodicEffect = () => {
    if (!isGm || !encounter || !target || !effectName.trim()) return;
    return run(async () => {
      const duration = rollDice(effectDurationFormula);
      const damage = rollDice(effectDamageFormula);
      if (duration.total < 1 || duration.total > 100 || damage.total < 0) {
        throw new Error("Use duração entre 1 e 100 turnos e dano não negativo.");
      }
      const { data, error: applyError } = await supabase.rpc("apply_combat_effect", {
        p_encounter_id: encounter.id,
        p_target_character_id: target.character_id,
        p_effect_name: effectName.trim(),
        p_duration: duration.total,
        p_damage: damage.total,
        p_duplicate_mode: effectDuplicateMode,
        p_source_name: actor?.character_name || "Mestre",
      });
      if (applyError) throw applyError;
      await loadCombat(true);
      report(data?.message || `${effectName.trim()} aplicado em ${target.character_name}: ${damage.total} de dano por ${duration.total} turno(s).`);
    }, "Não foi possível aplicar o efeito.");
  };

  const beginEditEffect = (effect) => {
    setEditingEffectId(effect.id);
    setEditingEffectName(effect.effect_name);
    setEditingEffectDamage(String(effect.damage_per_round));
    setEditingEffectRounds(String(effect.remaining_rounds));
  };

  const saveEffect = (effect, overrides = {}) => {
    if (!isGm) return;
    const name = overrides.name ?? editingEffectName.trim();
    const damage = overrides.damage ?? Number(editingEffectDamage);
    const rounds = overrides.rounds ?? Number(editingEffectRounds);
    if (!name || !Number.isInteger(damage) || damage < 0 || !Number.isInteger(rounds) || rounds < 0 || rounds > 100) {
      setError("Informe um nome, dano não negativo e duração entre 0 e 100 turnos.");
      return;
    }
    return run(async () => {
      const { data, error: updateError } = await supabase.rpc("update_combat_effect", {
        p_effect_id: effect.id,
        p_effect_name: name,
        p_damage: damage,
        p_remaining_rounds: rounds,
      });
      if (updateError) throw updateError;
      setEditingEffectId("");
      await loadCombat(true);
      report(data?.message || (rounds === 0 ? `${effect.effect_name} encerrado.` : "Efeito atualizado."));
    }, "Não foi possível atualizar o efeito.");
  };

  function selectCombatant(combatant) {
    setTargetId((current) => (current === combatant.id ? "" : combatant.id));
  }

  if (loading) return <div className="panel cb-empty">Carregando combate...</div>;

  const effectsByTarget = new Map();
  effects.forEach((effect) => {
    if (!effectsByTarget.has(effect.target_character_id)) effectsByTarget.set(effect.target_character_id, []);
    effectsByTarget.get(effect.target_character_id).push(effect);
  });

  const status = !encounter ? null
    : encounter.turns_paused ? { tone: "paused", label: "Turnos pausados" }
    : isMyTurn ? { tone: "mine", label: "Sua vez" }
    : currentCombatant ? { tone: "waiting", label: isGm ? (currentCombatant.turn_control === "player" ? "Aguardando o jogador" : "Você controla este turno") : "Aguardando" }
    : { tone: "paused", label: "Nenhum combatente pode agir" };

  return (
    <div className="cb">
      <header className="cb-bar">
        <div className="cb-bar-copy">
          <span className="eyebrow"><Swords size={12} /> {encounter ? `COMBATE · RODADA ${encounter.round_number}` : "PREPARAÇÃO DO COMBATE"}</span>
          <h3>{encounter ? (currentCombatant ? `Vez de ${currentCombatant.character_name}` : "Sem turno liberado") : isGm ? "Monte o elenco e role a iniciativa" : "Aguardando o mestre iniciar o combate"}</h3>
          {status && <span className={`cb-chip cb-chip--${status.tone}`}>{status.label}</span>}
        </div>
        {isGm && encounter && <div className="cb-bar-actions">
          <button className="button button-secondary" type="button" disabled={busy} onClick={togglePause} title={encounter.turns_paused ? "Retomar turnos" : "Pausar turnos"}>
            {encounter.turns_paused ? <CirclePlay size={15} /> : <CirclePause size={15} />}{encounter.turns_paused ? "Retomar" : "Pausar"}
          </button>
          <button className="button button-secondary" type="button" disabled={busy || !eligibleCombatants.length} onClick={() => advanceTurn(true)} title="Pula o turno atual sem contar ações">
            <SkipForward size={15} />Pular
          </button>
          <button className="button button-primary" type="button" disabled={busy || !eligibleCombatants.length} onClick={() => advanceTurn(false)}>
            Próximo turno<ChevronRight size={15} />
          </button>
          <button className="button cb-danger" type="button" disabled={busy} onClick={endCombat}><Flag size={14} />Encerrar</button>
        </div>}
      </header>

      {!isOrderSystem && <p className="cb-note">O combate automático está disponível para campanhas de Ordem Paranormal. Os demais sistemas serão integrados depois.</p>}
      {error && <p className="cb-feedback cb-feedback--error" role="alert">{error}</p>}
      {notice && <p className="cb-feedback cb-feedback--ok" role="status">{notice}</p>}

      {!encounter
        ? <Preparation
            isGm={isGm}
            isOrderSystem={isOrderSystem}
            groups={rosterGroups}
            selection={rosterSelection}
            setSelection={setRosterSelection}
            busy={busy}
            onStart={startCombat}
          />
        : <div className="cb-layout">
          <section className="cb-column">
            <div className="cb-column-heading"><h4><Users size={15} /> Ordem de iniciativa</h4><small>Clique em um combatente para escolhê-lo como alvo.</small></div>
            <ol className="cb-order">
              {sortedCombatants.map((combatant, index) => {
                const isCurrent = combatant.id === currentCombatant?.id;
                const isTarget = combatant.id === targetId;
                const tone = hpTone(combatant.current_hp, combatant.max_hp);
                const combatantEffects = effectsByTarget.get(combatant.character_id) ?? [];
                const expanded = expandedId === combatant.id;
                return (
                  <li key={combatant.id} className={["cb-unit", `cb-unit--${combatant.side}`, isCurrent && "is-current", isTarget && "is-target", (!combatant.is_active || combatant.turn_blocked) && "is-muted"].filter(Boolean).join(" ")}>
                    <button type="button" className="cb-unit-main" onClick={() => selectCombatant(combatant)} aria-pressed={isTarget}>
                      <span className="cb-unit-order">{isCurrent ? <Zap size={14} /> : index + 1}</span>
                      <span className="cb-unit-body">
                        <span className="cb-unit-title">
                          <strong>{combatant.character_name}</strong>
                          <span className={`cb-side cb-side--${combatant.side}`}>{SIDE_LABELS[combatant.side] ?? "Neutro"}</span>
                        </span>
                        <span className={`cb-hp cb-hp--${tone}`} aria-label={`${combatant.current_hp} de ${combatant.max_hp} pontos de vida`}>
                          <span style={{ width: percent(combatant.current_hp, combatant.max_hp) + "%" }} />
                        </span>
                        <span className="cb-unit-stats">
                          <span><HeartPulse size={11} />{combatant.current_hp}/{combatant.max_hp} PV</span>
                          {combatant.max_pe > 0 && <span><Sparkles size={11} />{combatant.current_pe}/{combatant.max_pe} PE</span>}
                          <span><Shield size={11} />DEF {combatant.defense}</span>
                          <span title="Iniciativa">INI {combatant.initiative}</span>
                        </span>
                        {(combatantEffects.length > 0 || combatant.conditions?.length > 0 || !combatant.is_active || combatant.turn_blocked || combatant.actions_used?.reaction) && <span className="cb-tags">
                          {!combatant.is_active && <span className="cb-tag cb-tag--down">Fora de combate</span>}
                          {combatant.turn_blocked && <span className="cb-tag">Turno bloqueado</span>}
                          {combatant.actions_used?.reaction && <span className="cb-tag">Reação usada</span>}
                          {combatant.conditions?.map((condition) => <span className="cb-tag cb-tag--condition" key={condition}>{condition}</span>)}
                          {combatantEffects.map((effect) => <span className="cb-tag cb-tag--effect" key={effect.id}>{effect.effect_name} · {effect.remaining_rounds}t</span>)}
                        </span>}
                      </span>
                      {isTarget && <span className="cb-target-mark"><Crosshair size={13} />Alvo</span>}
                    </button>
                    {isGm && <button className="icon-button cb-unit-more" type="button" aria-expanded={expanded} aria-label={`Opções de ${combatant.character_name}`} title="Opções do mestre" onClick={() => setExpandedId(expanded ? "" : combatant.id)}><MoreHorizontal size={15} /></button>}
                    {isGm && expanded && <div className="cb-unit-menu">
                      <button type="button" disabled={busy || isCurrent || !combatant.is_active || combatant.turn_blocked} onClick={() => giveTurnTo(combatant)}><Zap size={13} />Dar a vez</button>
                      <button type="button" disabled={busy} onClick={() => setActorId(combatant.id)}><Swords size={13} />Agir com ele</button>
                      <button type="button" disabled={busy || index === 0} onClick={() => reorderCombatant(combatant, -1)}><ArrowUp size={13} />Subir</button>
                      <button type="button" disabled={busy || index === sortedCombatants.length - 1} onClick={() => reorderCombatant(combatant, 1)}><ArrowDown size={13} />Descer</button>
                      <button type="button" disabled={busy} onClick={() => updateCombatant(combatant, { turn_blocked: !combatant.turn_blocked }, combatant.turn_blocked ? "Turno desbloqueado." : "Turno bloqueado: ele será pulado.")}>{combatant.turn_blocked ? <LockOpen size={13} /> : <Lock size={13} />}{combatant.turn_blocked ? "Desbloquear turno" : "Bloquear turno"}</button>
                      {combatant.side === "players" && <button type="button" disabled={busy} onClick={() => updateCombatant(combatant, { turn_control: combatant.turn_control === "player" ? "gm" : "player" }, "Controle do turno atualizado.")}><UserCog size={13} />{combatant.turn_control === "player" ? "Assumir controle" : "Devolver ao jogador"}</button>}
                      <button type="button" disabled={busy} onClick={() => updateCombatant(combatant, { is_active: !combatant.is_active }, combatant.is_active ? `${combatant.character_name} saiu do combate.` : `${combatant.character_name} voltou ao combate.`)}>{combatant.is_active ? <X size={13} /> : <Check size={13} />}{combatant.is_active ? "Tirar do combate" : "Trazer de volta"}</button>
                      {combatant.conditions?.length > 0 && <button type="button" disabled={busy} onClick={() => updateCombatant(combatant, { conditions: [] }, "Condições removidas.")}><ShieldOff size={13} />Limpar condições</button>}
                    </div>}
                  </li>
                );
              })}
            </ol>
            {isGm && availableToAdd.length > 0 && <div className="cb-add">
              <select value={newCombatantId} onChange={(event) => setNewCombatantId(event.target.value)} aria-label="Personagem para adicionar ao combate">
                <option value="">Adicionar ao combate...</option>
                {availableToAdd.map((character) => <option key={character.id} value={character.id}>{character.name}{character.character_type === "npc" ? ` · ${NPC_ROLE_LABELS[character.npc_role] ?? "NPC"}` : ` · ${memberNames?.get?.(character.owner_id) || "Jogador"}`}</option>)}
              </select>
              <button className="button button-secondary" type="button" disabled={busy || !newCombatantId} onClick={() => addCombatant(newCombatantId)}><Plus size={14} />Adicionar</button>
            </div>}
          </section>

          <section className="cb-column cb-column--action">
            {isGm && <div className="cb-tabs" role="tablist" aria-label="Ferramentas do mestre">
              {[["action", "Ação", Swords], ["vitals", "Dano / cura", HeartPulse], ["effect", "Efeito contínuo", Timer]].map(([id, label, Icon]) => (
                <button key={id} type="button" role="tab" aria-selected={gmTool === id} className={gmTool === id ? "active" : ""} onClick={() => setGmTool(id)}><Icon size={14} />{label}</button>
              ))}
            </div>}

            {(isGm ? gmTool === "action" : true) && <ActionComposer
              isGm={isGm}
              isObserver={isObserver}
              isMyTurn={isMyTurn}
              paused={Boolean(encounter.turns_paused)}
              canPlayerAct={canPlayerAct}
              actor={actor}
              currentCombatant={currentCombatant}
              combatants={sortedCombatants}
              actorId={actorId}
              setActorId={setActorId}
              actions={actorActions}
              actionId={actionId}
              setActionId={setActionId}
              selectedAction={selectedAction}
              target={target}
              clearTarget={() => setTargetId("")}
              busy={busy}
              onSubmit={submitAction}
            />}

            {isGm && gmTool === "vitals" && <div className="cb-card">
              <TargetLine target={target} onClear={() => setTargetId("")} />
              <label className="cb-field"><span>Quantidade de PV</span><input type="number" min="1" inputMode="numeric" value={manualAmount} onChange={(event) => setManualAmount(event.target.value)} placeholder="Ex.: 8" /></label>
              <div className="cb-row">
                <button className="button cb-danger" type="button" disabled={busy || !target || !(Number(manualAmount) > 0)} onClick={() => applyManualChange("damage")}><Target size={14} />Causar dano</button>
                <button className="button button-secondary" type="button" disabled={busy || !target || !(Number(manualAmount) > 0)} onClick={() => applyManualChange("healing")}><HeartPulse size={14} />Curar</button>
              </div>
              <small className="cb-hint">Ajuste manual, sem rolagem. Fica registrado no histórico.</small>
            </div>}

            {isGm && gmTool === "effect" && <div className="cb-card">
              <TargetLine target={target} onClear={() => setTargetId("")} />
              <div className="cb-grid-2">
                <label className="cb-field"><span>Nome do efeito</span><input value={effectName} onChange={(event) => setEffectName(event.target.value)} placeholder="Veneno" maxLength={60} /></label>
                <label className="cb-field"><span>Se já existir</span><select value={effectDuplicateMode} onChange={(event) => setEffectDuplicateMode(event.target.value)}><option value="refresh">Renovar duração</option><option value="replace">Substituir</option><option value="stack">Acumular</option></select></label>
                <label className="cb-field"><span>Duração (rolagem)</span><input value={effectDurationFormula} onChange={(event) => setEffectDurationFormula(event.target.value)} placeholder="1d5" /></label>
                <label className="cb-field"><span>Dano por turno (rolagem)</span><input value={effectDamageFormula} onChange={(event) => setEffectDamageFormula(event.target.value)} placeholder="1d4" /></label>
              </div>
              <button className="button button-primary" type="button" disabled={busy || !target || !effectName.trim()} onClick={applyPeriodicEffect}><Timer size={14} />Aplicar efeito</button>
              <small className="cb-hint">A duração e o dano são rolados agora; o dano é aplicado a cada turno do alvo.</small>
            </div>}
          </section>

          <aside className="cb-column cb-column--side">
            {isGm && <section className={pendingRequests.length ? "cb-card cb-requests has-pending" : "cb-card cb-requests"}>
              <div className="cb-card-heading"><h4><Activity size={14} />Ações dos jogadores</h4>{pendingRequests.length > 0 && <span className="cb-count">{pendingRequests.length}</span>}</div>
              {pendingRequests.length ? pendingRequests.map((request) => {
                const requestActor = combatants.find((item) => item.character_id === request.actor_character_id);
                const requestTarget = combatants.find((item) => item.character_id === request.target_character_id);
                const action = getRequestAction(combatants, request);
                return <article key={request.id} className="cb-request">
                  <strong>{requestActor?.character_name || "Personagem"} → {action?.name || "ação não encontrada"}</strong>
                  <small>{requestTarget ? `Alvo: ${requestTarget.character_name}` : "Sem alvo"}{action ? ` · ${describeAction(action)}` : ""}</small>
                  <div className="cb-row">
                    <button className="button button-primary" type="button" disabled={busy || !action} onClick={() => resolveRequest(request, true)}><Check size={13} />Aprovar e rolar</button>
                    <button className="button button-secondary" type="button" disabled={busy} onClick={() => resolveRequest(request, false)}>Recusar</button>
                  </div>
                </article>;
              }) : <small className="cb-hint">Quando um jogador usar uma ação, ela aparece aqui para você aprovar.</small>}
            </section>}

            {!isGm && pendingRequests.some((request) => request.requested_by === userId) && <section className="cb-card">
              <div className="cb-card-heading"><h4><Activity size={14} />Aguardando o mestre</h4></div>
              {pendingRequests.filter((request) => request.requested_by === userId).map((request) => <small key={request.id} className="cb-hint">{request.payload?.message || "Ação enviada."}</small>)}
            </section>}

            {effects.length > 0 && <section className="cb-card">
              <div className="cb-card-heading"><h4><Timer size={14} />Efeitos ativos</h4></div>
              {effects.map((effect) => <article key={effect.id} className="cb-effect">
                <div><strong>{effect.effect_name}</strong><small>{effect.target_name} · {effect.damage_per_round} dano/turno · {effect.remaining_rounds} turno(s)</small></div>
                {isGm && (editingEffectId === effect.id
                  ? <div className="cb-effect-edit">
                    <label className="cb-field"><span>Nome</span><input value={editingEffectName} onChange={(event) => setEditingEffectName(event.target.value)} /></label>
                    <label className="cb-field"><span>Dano/turno</span><input type="number" min="0" value={editingEffectDamage} onChange={(event) => setEditingEffectDamage(event.target.value)} /></label>
                    <label className="cb-field"><span>Turnos</span><input type="number" min="0" max="100" value={editingEffectRounds} onChange={(event) => setEditingEffectRounds(event.target.value)} /></label>
                    <div className="cb-row"><button className="button button-primary" type="button" disabled={busy} onClick={() => saveEffect(effect)}>Salvar</button><button className="button button-secondary" type="button" disabled={busy} onClick={() => setEditingEffectId("")}>Cancelar</button></div>
                  </div>
                  : <div className="cb-row"><button className="button button-secondary" type="button" disabled={busy} onClick={() => beginEditEffect(effect)}>Editar</button><button className="button button-secondary" type="button" disabled={busy} onClick={() => saveEffect(effect, { name: effect.effect_name, damage: effect.damage_per_round, rounds: 0 })}>Encerrar</button></div>)}
              </article>)}
            </section>}

            <section className="cb-card cb-log">
              <div className="cb-card-heading"><h4>Histórico</h4><button className="icon-button" type="button" onClick={() => loadCombat(true)} aria-label="Atualizar histórico" title="Atualizar"><RefreshCw size={14} /></button></div>
              {events.length ? <ol>{events.map((event) => <li key={event.id}><time>{new Date(event.created_at).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</time><span>{describeEvent(event)}</span></li>)}</ol> : <small className="cb-hint">Nenhuma ação registrada ainda.</small>}
            </section>
          </aside>
        </div>}
    </div>
  );
}

function TargetLine({ target, onClear }) {
  return <div className={target ? "cb-target-line has-target" : "cb-target-line"}>
    <Crosshair size={14} />
    {target ? <><span>Alvo: <strong>{target.character_name}</strong> · {target.current_hp}/{target.max_hp} PV · DEF {target.defense}</span><button type="button" className="cb-link" onClick={onClear}>trocar</button></>
      : <span>Nenhum alvo. Clique em um combatente na ordem de iniciativa.</span>}
  </div>;
}

function ActionComposer({ isGm, isObserver, isMyTurn, paused, canPlayerAct, actor, currentCombatant, combatants, actorId, setActorId, actions, actionId, setActionId, selectedAction, target, clearTarget, busy, onSubmit }) {
  if (isObserver) return <div className="cb-card cb-waiting"><Users size={22} /><strong>Você está assistindo</strong><small>Acompanhe a ordem de iniciativa e o histórico em tempo real.</small></div>;
  if (!isGm && paused) return <div className="cb-card cb-waiting"><CirclePause size={22} /><strong>Turnos pausados</strong><small>O mestre pausou o combate. Aguarde.</small></div>;
  if (!isGm && !actor) return <div className="cb-card cb-waiting"><Swords size={22} /><strong>{currentCombatant ? `Vez de ${currentCombatant.character_name}` : "Aguardando"}</strong><small>Você não tem um personagem que possa agir agora.</small></div>;
  if (isGm && !actor) return <div className="cb-card cb-waiting"><Swords size={22} /><strong>Nenhum combatente pode agir</strong><small>Desbloqueie um turno ou traga alguém de volta ao combate.</small></div>;

  const reactionOnly = !isGm && !isMyTurn;
  const reactionUsed = reactionOnly && actor.actions_used?.reaction;
  const missingTarget = needsTarget(selectedAction) && !target;

  return <div className="cb-card cb-composer">
    <div className="cb-step">
      <span className="cb-step-number">1</span>
      <div className="cb-step-body">
        <span className="cb-step-label">{reactionOnly ? "Reação de" : "Quem age"}</span>
        {isGm
          ? <select value={actorId || actor.id} onChange={(event) => setActorId(event.target.value === currentCombatant?.id ? "" : event.target.value)} aria-label="Combatente que vai agir">
            {combatants.map((item) => <option key={item.id} value={item.id}>{item.character_name}{item.id === currentCombatant?.id ? " (vez atual)" : ""}</option>)}
          </select>
          : <strong>{actor.character_name}</strong>}
        {reactionOnly && <small className="cb-hint">Fora do seu turno você só pode usar uma reação por rodada.</small>}
      </div>
    </div>

    <div className="cb-step">
      <span className="cb-step-number">2</span>
      <div className="cb-step-body">
        <span className="cb-step-label">Escolha a ação</span>
        {actions.length ? <div className="cb-actions">
          {actions.map((action) => {
            const key = actionKey(action);
            const cost = Number(action.peCost) || 0;
            const disabled = !isGm && (reactionUsed || (cost > 0 && actor.current_pe < cost));
            return <button key={key} type="button" disabled={disabled || busy} aria-pressed={actionId === key} className={actionId === key ? "cb-action selected" : "cb-action"} onClick={() => setActionId(actionId === key ? "" : key)}>
              <strong>{action.name}</strong>
              <small>{describeAction(action)}</small>
              <span className="cb-action-meta">{action.testFormula && <span>Teste {action.testFormula}{action.skill ? ` · ${action.skill}` : ""}</span>}{cost > 0 && <span>{cost} PE</span>}{needsTarget(action) && <span><Crosshair size={10} />alvo</span>}</span>
            </button>;
          })}
        </div> : <small className="cb-hint">{reactionOnly ? "Sua ficha não tem reações (esquiva, defesa ou contra-ataque)." : "A ficha deste personagem ainda não tem ataques ou habilidades. Edite a ficha na aba Personagens."}</small>}
        {reactionUsed && <small className="cb-hint">Reação já usada nesta rodada.</small>}
      </div>
    </div>

    <div className="cb-step">
      <span className="cb-step-number">3</span>
      <div className="cb-step-body">
        <span className="cb-step-label">Alvo</span>
        {selectedAction && !needsTarget(selectedAction)
          ? <small className="cb-hint">Esta ação não precisa de alvo.</small>
          : <TargetLine target={target} onClear={clearTarget} />}
      </div>
    </div>

    <button className="button button-primary cb-submit" type="button" disabled={busy || !selectedAction || missingTarget || (!isGm && !canPlayerAct)} onClick={onSubmit}>
      <Swords size={15} />
      {!selectedAction ? "Escolha uma ação" : missingTarget ? "Escolha um alvo" : isGm ? `Executar ${selectedAction.name}` : `Enviar ${selectedAction.name} ao mestre`}
    </button>
    {isGm && actor.turn_control === "player" && actor.id === currentCombatant?.id && <small className="cb-hint">Este turno está com o jogador. Você ainda pode agir por ele se precisar.</small>}
  </div>;
}

function Preparation({ isGm, isOrderSystem, groups, selection, setSelection, busy, onStart }) {
  if (!isGm) {
    return <div className="panel cb-empty"><Swords size={28} /><strong>Nenhum combate em andamento</strong><p>Quando o mestre iniciar, a ordem de iniciativa e o seu turno aparecerão aqui.</p></div>;
  }
  const all = [...groups.master, ...groups.players.flatMap((group) => group.characters)];
  const toggle = (id) => setSelection((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const setMany = (ids, include) => setSelection((current) => {
    const next = new Set(current);
    ids.forEach((id) => (include ? next.add(id) : next.delete(id)));
    return next;
  });
  const renderOption = (character) => <label key={character.id} className={selection.has(character.id) ? "cb-roster-option selected" : "cb-roster-option"}>
    <input type="checkbox" checked={selection.has(character.id)} onChange={() => toggle(character.id)} />
    <span><strong>{character.name}</strong><small>{character.character_type === "npc" ? NPC_ROLE_LABELS[character.npc_role] ?? "NPC" : "Personagem"}{!character.campaign_id ? " · pessoal" : ""}</small></span>
  </label>;

  return <div className="cb-prep">
    <ol className="cb-prep-steps">
      <li><span>1</span>Marque quem participa</li>
      <li><span>2</span>Role a iniciativa</li>
      <li><span>3</span>Conduza os turnos</li>
    </ol>
    {!all.length ? <div className="panel cb-empty"><Users size={26} /><strong>Nenhum personagem disponível</strong><p>Aprove fichas de jogadores ou crie NPCs na aba Personagens para montar o combate.</p></div>
      : <div className="cb-roster">
        <section className="cb-card">
          <div className="cb-card-heading"><h4>Seus NPCs e personagens</h4>{groups.master.length > 0 && <button type="button" className="cb-link" onClick={() => setMany(groups.master.map((item) => item.id), !groups.master.every((item) => selection.has(item.id)))}>{groups.master.every((item) => selection.has(item.id)) ? "Desmarcar todos" : "Marcar todos"}</button>}</div>
          {groups.master.length ? groups.master.map(renderOption) : <small className="cb-hint">Nenhum NPC disponível.</small>}
        </section>
        <section className="cb-card">
          <div className="cb-card-heading"><h4>Personagens dos jogadores</h4>{groups.players.length > 0 && <button type="button" className="cb-link" onClick={() => { const ids = groups.players.flatMap((group) => group.characters.map((item) => item.id)); setMany(ids, !ids.every((id) => selection.has(id))); }}>{groups.players.every((group) => group.characters.every((item) => selection.has(item.id))) ? "Desmarcar todos" : "Marcar todos"}</button>}</div>
          {groups.players.length ? groups.players.map((group) => <div key={group.ownerId} className="cb-roster-group"><h5>{group.ownerName}</h5>{group.characters.map(renderOption)}</div>) : <small className="cb-hint">Nenhuma ficha de jogador aprovada.</small>}
        </section>
      </div>}
    <div className="cb-prep-footer">
      <small>{selection.size ? `${selection.size} selecionado(s). A iniciativa usa 1d20 + Agilidade + Iniciativa da ficha.` : "Nenhum combatente selecionado."}</small>
      <button className="button button-primary" type="button" disabled={busy || !isOrderSystem || !selection.size} onClick={onStart}><Swords size={15} />{busy ? "Rolando..." : "Rolar iniciativa e começar"}</button>
    </div>
  </div>;
}
