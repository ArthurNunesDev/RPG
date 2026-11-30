import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  ArrowLeft, BookOpen, Check, Copy, Dice5, Eye, ImagePlus, LogOut,
  Map as MapIcon, Menu, MessageCircle, Send, Shield, Swords, Trash2,
  UserRound, Users, X, CheckCircle2, XCircle, LockKeyhole, Unlock,
} from "lucide-react";
import { supabase } from "../lib/supabase.js";
import { invokeRealmSessions } from "../lib/realmSessions.js";
import { useAuth } from "../contexts/AuthContext.jsx";
import PresenceTracker from "../components/PresenceTracker.jsx";
import SessionMapViewer from "../components/SessionMapViewer.jsx";
import CombatPanel from "../components/CombatPanel.jsx";
import CharacterSheetEditor, { createCharacterSheet } from "../components/CharacterSheetEditor.jsx";
import CampaignSoundtrack from "../components/CampaignSoundtrack.jsx";
import DicePage from "./DicePage.jsx";
import "../styles/session.css";
import "../styles/characters.css";

const MAX_MAP_SIZE = 15 * 1024 * 1024;
const ALLOWED_MAP_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];

const ROOM_SECTIONS = new Set(["overview", "maps", "characters", "battles", "dice", "chat", "members"]);

function getRoomStorageKey(sessionId, userId) {
  return "realms:session-room:" + sessionId + ":" + userId;
}

function readRoomState(sessionId, userId) {
  if (!sessionId || !userId || typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(getRoomStorageKey(sessionId, userId));
    if (!raw) return null;
    const value = JSON.parse(raw);
    return value && value.version === 1 && value.userId === userId ? value : null;
  } catch {
    return null;
  }
}

function formatTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit" }).format(date);
}

function SessionMapCard({ item, isGm, canView, canRequestAccess, requestStatus, isActiveMap, onRequestAccess, onOpen, onVisibility, onDelete }) {
  const [url, setUrl] = useState("");
  const [imageError, setImageError] = useState("");
  useEffect(() => {
    let active = true;
    if (!canView) { setUrl(""); return undefined; }
    supabase.storage.from("campaign-assets").createSignedUrl(item.storage_path, 3600)
      .then(({ data, error }) => { if (!active) return; if (error) setImageError("Não foi possível carregar este mapa."); else setUrl(data?.signedUrl ?? ""); })
      .catch(() => { if (active) setImageError("Não foi possível carregar este mapa."); });
    return () => { active = false; };
  }, [item.storage_path, canView]);
  return (
    <article className="panel room-map-card">
      {canView && url ? <div className="room-map-image"><img src={url} alt={"Mapa: " + item.title} loading="lazy" /></div> : <div className="room-map-image room-map-image--empty">{canView ? imageError || "Carregando mapa..." : <><LockKeyhole size={20} /> Acesso controlado pelo mestre</>}</div>}
      <div className="room-map-card-body"><div><strong>{item.title}</strong>{item.description && <p>{item.description}</p>}{!isGm && requestStatus && <small className={"room-map-request-status " + requestStatus}>{requestStatus === "pending" ? "Solicitação pendente" : requestStatus === "approved" ? "Acesso aprovado" : "Solicitação recusada"}</small>}</div>
      <div className="room-map-actions">{isGm ? <><button className="button button-primary" type="button" onClick={onOpen}>{isActiveMap ? "Fechar mapa" : "Abrir para sessão"}</button><button className="button button-secondary" type="button" onClick={onVisibility}><Eye size={14} /> {item.is_visible ? "Ocultar" : "Disponibilizar"}</button><button className="icon-button" type="button" onClick={onDelete} aria-label={"Excluir mapa " + item.title} title="Excluir mapa"><Trash2 size={15} /></button></> : requestStatus === "approved" && isActiveMap ? <span className="room-map-approved"><CheckCircle2 size={15} /> Liberado</span> : requestStatus === "pending" ? <span className="room-map-pending"><LockKeyhole size={14} /> Aguardando mestre</span> : <button className="button button-secondary" type="button" onClick={onRequestAccess}><Unlock size={14} /> Solicitar acesso ao mapa</button>}</div></div>
    </article>
  );
}
function CharacterEditDialog({ character, systemName, saving, error, onClose, onSave, onChange }) {
  if (!character) return null;
  return (
    <div className="room-dialog-backdrop" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget && !saving) onClose();
    }}>
      <form className="panel room-character-dialog" role="dialog" aria-modal="true" aria-labelledby="room-character-title" onSubmit={onSave}>
        <div className="room-dialog-heading">
          <div><span className="eyebrow">FICHA DA CAMPANHA</span><h2 id="room-character-title">Editar personagem</h2></div>
          <button className="icon-button" type="button" onClick={onClose} disabled={saving} aria-label="Fechar"><X size={17} /></button>
        </div>
        <label className="room-field"><span>Nome</span><input value={character.name} onChange={(event) => onChange("name", event.target.value)} maxLength={80} required /></label>
        <label className="room-field"><span>Descrição / conceito</span><textarea value={character.concept} onChange={(event) => onChange("concept", event.target.value)} maxLength={1000} rows={4} /></label>
        <label className="room-field"><span>URL da imagem</span><input type="url" value={character.avatar_url || ""} onChange={(event) => onChange("avatar_url", event.target.value)} maxLength={1000} placeholder="https://..." /></label>
        <CharacterSheetEditor systemName={systemName} value={character.sheet} onChange={(nextSheet) => onChange("sheet", nextSheet)} />
        {character.character_type === "player" && <label className="room-visibility-toggle"><input type="checkbox" checked={character.is_visible_to_players !== false} onChange={(event) => onChange("is_visible_to_players", event.target.checked)} /><span><strong>Compartilhar ficha com outros participantes</strong><small>Desative para deixar a ficha privada. Somente você e o mestre poderão visualizá-la.</small></span></label>}
        {character.character_type === "npc" && <label className="room-field"><span>Tipo de NPC</span><select value={character.npc_role || "neutral"} onChange={(event) => onChange("npc_role", event.target.value)}><option value="ally">Aliado</option><option value="enemy">Inimigo</option><option value="neutral">Neutro</option></select></label>}
        <label className="room-field"><span>Status</span><select value={character.status} onChange={(event) => onChange("status", event.target.value)}><option value="active">Ativo</option><option value="retired">Aposentado</option><option value="deceased">Morto</option></select></label>
        {error && <p className="room-error" role="alert">{error}</p>}
        <div className="room-dialog-actions"><button className="button button-secondary" type="button" onClick={onClose} disabled={saving}>Cancelar</button><button className="button button-primary" type="submit" disabled={saving}>{saving ? "Salvando..." : "Salvar alterações"}</button></div>
      </form>
    </div>
  );
}

const sections = [
  { id: "overview", label: "Visão geral", icon: BookOpen },
  { id: "maps", label: "Mapas", icon: MapIcon },
  { id: "characters", label: "Personagens", icon: UserRound },
  { id: "battles", label: "Batalhas", icon: Swords },
  { id: "dice", label: "Rolagem de dados", icon: Dice5 },
  { id: "chat", label: "Chat da sessão", icon: MessageCircle },
  { id: "members", label: "Participantes", icon: Users },
];

export default function SessionPage() {
  const { sessionId } = useParams();
  const navigate = useNavigate();
  const { user, profile } = useAuth();
  const [session, setSession] = useState(null);
  const [campaignId, setCampaignId] = useState("");
  const [campaignGameSystemId, setCampaignGameSystemId] = useState("");
  const [maps, setMaps] = useState([]);
  const [mapState, setMapState] = useState(null);
  const [mapRequests, setMapRequests] = useState([]);
  const [mapAnnotations, setMapAnnotations] = useState([]);
  const [mapTokens, setMapTokens] = useState([]);
  const [activeMapUrl, setActiveMapUrl] = useState("");
  const [characters, setCharacters] = useState([]);
  const [messages, setMessages] = useState([]);
  const [onlineIds, setOnlineIds] = useState([]);
  const [activeSection, setActiveSection] = useState("overview");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [showLeaveDialog, setShowLeaveDialog] = useState(false);
  const [draft, setDraft] = useState("");
  const [mapTitle, setMapTitle] = useState("");
  const [mapDescription, setMapDescription] = useState("");
  const [mapFile, setMapFile] = useState(null);
  const [editingCharacter, setEditingCharacter] = useState(null);
  const [characterError, setCharacterError] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [uploadingMap, setUploadingMap] = useState(false);
  const [savingCharacter, setSavingCharacter] = useState(false);
  const [busyAction, setBusyAction] = useState("");
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const bottomRef = useRef(null);
  const persistenceReadyRef = useRef(false);
  const restoredScrollRef = useRef(false);

  const membership = useMemo(
    () => session?.members?.find((member) => member.userId === user?.id) ?? null,
    [session?.members, user?.id],
  );
  const isGm = membership?.role === "gm";
  const isObserver = membership?.role === "observer";
  const memberNames = useMemo(
    () => new Map((session?.members ?? []).map((member) => [member.userId, member.displayName])),
    [session?.members],
  );
  const visibleMaps = maps.filter((item) => isGm || item.is_visible);
  const activeMap = maps.find((item) => item.id === mapState?.active_map_id) || null;
  const activeMapRequest = mapRequests.find((request) => request.map_id === activeMap?.id && request.user_id === user?.id);
  const canViewActiveMap = Boolean(activeMap && mapState?.is_open && (isGm || activeMapRequest?.status === "approved"));
  const canMoveOwnMapTokens = Boolean(!isGm && !isObserver && mapState?.allow_player_movement && activeMapRequest?.status === "approved");

  const loadSession = useCallback(async (silent = false) => {
    if (!supabase || !user?.id || !sessionId) {
      if (!silent) setLoading(false);
      setError("Não foi possível carregar esta sessão.");
      return;
    }
    if (!silent) {
      setLoading(true);
      setError("");
    }
    try {
      const [
        { data: sessionData, error: sessionError },
        { data: messageData, error: messageError },
        { data: mapStateData, error: mapStateError },
        { data: mapRequestData, error: mapRequestError },
        { data: mapAnnotationData, error: mapAnnotationError },
        { data: mapTokenData, error: mapTokenError },
      ] = await Promise.all([
        invokeRealmSessions({ action: "info", sessionId }).then((data) => ({ data, error: null }), (error) => ({ data: null, error })),
        supabase.from("session_messages").select("id, session_id, author_id, content, created_at").eq("session_id", sessionId).order("created_at", { ascending: false }).limit(150),
        supabase.from("session_map_states").select("session_id, campaign_id, active_map_id, is_open, allow_player_movement, view_zoom, view_offset_x, view_offset_y, updated_at").eq("session_id", sessionId).maybeSingle(),
        supabase.from("session_map_access_requests").select("id, session_id, campaign_id, map_id, user_id, status, requested_at").eq("session_id", sessionId).order("requested_at", { ascending: false }),
        supabase.from("session_map_annotations").select("id, session_id, map_id, annotation_type, payload, created_at").eq("session_id", sessionId).order("created_at", { ascending: true }),
        supabase.from("session_map_tokens").select("id, session_id, campaign_id, map_id, character_id, owner_id, x, y, characters(name)").eq("session_id", sessionId),
      ]);
      if (sessionError) throw sessionError;
      if (sessionData?.error) throw new Error(sessionData.error);
      if (messageError) throw messageError;
      if (mapStateError) throw mapStateError;
      if (mapRequestError) throw mapRequestError;
      if (mapAnnotationError) throw mapAnnotationError;
      if (mapTokenError) throw mapTokenError;
      const currentSession = sessionData?.session;
      if (!currentSession) throw new Error("Sessão não encontrada.");
      const currentCampaignId = currentSession.campaignId || currentSession.campaign_id || "";
      setSession(currentSession);
      setCampaignId(currentCampaignId);
      // Busca as mensagens mais recentes e as exibe em ordem cronológica.
      setMessages((messageData ?? []).slice().reverse());
      setMapState(mapStateData ?? null);
      setMapRequests(mapRequestData ?? []);
      setMapAnnotations(mapAnnotationData ?? []);
      setMapTokens(mapTokenData ?? []);

      if (currentCampaignId) {
        const [campaignResult, mapResult, characterResult, personalResult] = await Promise.all([
          supabase.from("campaigns").select("game_system_id").eq("id", currentCampaignId).single(),
          supabase.from("campaign_maps")
            .select("id, campaign_id, title, description, storage_path, is_visible, sort_order, created_at")
            .eq("campaign_id", currentCampaignId)
            .order("sort_order", { ascending: true })
            .order("created_at", { ascending: true }),
          supabase.from("characters")
            .select("id, owner_id, campaign_id, game_system_id, name, concept, character_type, npc_role, status, avatar_url, sheet, is_visible_to_players, campaign_approval_status, created_at, updated_at, game_systems(name)")
            .eq("campaign_id", currentCampaignId)
            .order("updated_at", { ascending: false }),
          supabase.from("characters")
            .select("id, owner_id, campaign_id, game_system_id, name, concept, character_type, npc_role, status, avatar_url, sheet, is_visible_to_players, campaign_approval_status, created_at, updated_at, game_systems(name)")
            .eq("owner_id", user.id).is("campaign_id", null)
            .order("updated_at", { ascending: false }),
        ]);
        if (campaignResult.error) throw campaignResult.error;
        if (mapResult.error) throw mapResult.error;
        if (characterResult.error) throw characterResult.error;
        if (personalResult.error) throw personalResult.error;
        setCampaignGameSystemId(campaignResult.data.game_system_id);
        setMaps(mapResult.data ?? []);
        setCharacters([...(characterResult.data ?? []), ...(personalResult.data ?? [])]);
      }
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Não foi possível carregar a sessão.");
    } finally {
      if (!silent) setLoading(false);
    }
  }, [sessionId, user?.id]);

  useEffect(() => { loadSession(false); }, [loadSession]);

  // Recarrega apenas a camada do mapa (estado, pedidos, anotações e tokens). Essas tabelas mudam
  // com muita frequência (arrastar o mapa, mover tokens) e não precisam recarregar a sala inteira.
  const loadMapLayer = useCallback(async () => {
    if (!supabase || !sessionId) return;
    const [stateResult, requestResult, annotationResult, tokenResult] = await Promise.all([
      supabase.from("session_map_states").select("session_id, campaign_id, active_map_id, is_open, allow_player_movement, view_zoom, view_offset_x, view_offset_y, updated_at").eq("session_id", sessionId).maybeSingle(),
      supabase.from("session_map_access_requests").select("id, session_id, campaign_id, map_id, user_id, status, requested_at").eq("session_id", sessionId).order("requested_at", { ascending: false }),
      supabase.from("session_map_annotations").select("id, session_id, map_id, annotation_type, payload, created_at").eq("session_id", sessionId).order("created_at", { ascending: true }),
      supabase.from("session_map_tokens").select("id, session_id, campaign_id, map_id, character_id, owner_id, x, y, characters(name)").eq("session_id", sessionId),
    ]);
    if (!stateResult.error) setMapState(stateResult.data ?? null);
    if (!requestResult.error) setMapRequests(requestResult.data ?? []);
    if (!annotationResult.error) setMapAnnotations(annotationResult.data ?? []);
    if (!tokenResult.error) setMapTokens(tokenResult.data ?? []);
  }, [sessionId]);

  const mapReloadTimerRef = useRef(0);
  const scheduleMapReload = useCallback(() => {
    window.clearTimeout(mapReloadTimerRef.current);
    mapReloadTimerRef.current = window.setTimeout(() => { void loadMapLayer(); }, 150);
  }, [loadMapLayer]);
  useEffect(() => () => window.clearTimeout(mapReloadTimerRef.current), []);
  
  useEffect(() => {
    let active = true;
    if (!canViewActiveMap || !activeMap?.storage_path) { setActiveMapUrl(""); return undefined; }
    supabase.storage.from("campaign-assets").createSignedUrl(activeMap.storage_path, 3600)
      .then(({ data, error: signedUrlError }) => {
        if (!active) return;
        if (signedUrlError) setError("Não foi possível carregar o mapa autorizado.");
        else setActiveMapUrl(data?.signedUrl || "");
      })
      .catch(() => { if (active) setError("Não foi possível carregar o mapa autorizado."); });
    return () => { active = false; };
  }, [canViewActiveMap, activeMap?.id, activeMap?.storage_path]);

  useEffect(() => {
    persistenceReadyRef.current = false;
    restoredScrollRef.current = false;
    const saved = readRoomState(sessionId, user?.id);
    if (saved) {
      if (ROOM_SECTIONS.has(saved.activeSection)) setActiveSection(saved.activeSection);
      setDraft(typeof saved.draft === "string" ? saved.draft : "");
      setMapTitle(typeof saved.mapTitle === "string" ? saved.mapTitle : "");
      setMapDescription(typeof saved.mapDescription === "string" ? saved.mapDescription : "");
      setEditingCharacter(saved.editingCharacter && typeof saved.editingCharacter === "object" ? saved.editingCharacter : null);
    } else {
      setActiveSection("overview");
      setDraft("");
      setMapTitle("");
      setMapDescription("");
      setEditingCharacter(null);
    }
    persistenceReadyRef.current = true;
  }, [sessionId, user?.id]);

  useEffect(() => {
    if (!persistenceReadyRef.current || !sessionId || !user?.id) return;
    try {
      const previous = readRoomState(sessionId, user.id);
      window.sessionStorage.setItem(getRoomStorageKey(sessionId, user.id), JSON.stringify({
        version: 1,
        userId: user.id,
        activeSection,
        draft,
        mapTitle,
        mapDescription,
        editingCharacter,
        scrollY: previous?.scrollY ?? window.scrollY,
      }));
    } catch {
      // A sala continua funcional mesmo quando o armazenamento do navegador está indisponível.
    }
  }, [sessionId, user?.id, activeSection, draft, mapTitle, mapDescription, editingCharacter]);

  useEffect(() => {
    if (loading || !session || restoredScrollRef.current) return undefined;
    restoredScrollRef.current = true;
    const saved = readRoomState(sessionId, user?.id);
    if (typeof saved?.scrollY !== "number" || !Number.isFinite(saved.scrollY)) return undefined;
    const frame = window.requestAnimationFrame(() => window.scrollTo({ top: saved.scrollY, behavior: "instant" }));
    return () => window.cancelAnimationFrame(frame);
  }, [loading, session, sessionId, user?.id, activeSection]);

  useEffect(() => {
    if (!sessionId || !user?.id || !persistenceReadyRef.current) return undefined;
    let frame = 0;
    const persistScroll = () => {
      if (frame) window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        try {
          const previous = readRoomState(sessionId, user.id) || {};
          window.sessionStorage.setItem(getRoomStorageKey(sessionId, user.id), JSON.stringify({
            ...previous,
            version: 1,
            userId: user.id,
            activeSection,
            draft,
            mapTitle,
            mapDescription,
            editingCharacter,
            scrollY: window.scrollY,
          }));
        } catch {
          // Falha de armazenamento não deve bloquear a navegação.
        }
      });
    };
    window.addEventListener("scroll", persistScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", persistScroll);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [sessionId, user?.id, activeSection, draft, mapTitle, mapDescription, editingCharacter]);


  useEffect(() => {
    if (!supabase || !campaignId) return undefined;
    const channel = supabase.channel("room-resources:" + campaignId)
      .on("postgres_changes", { event: "*", schema: "public", table: "campaign_maps", filter: "campaign_id=eq." + campaignId }, () => loadSession(true))
      .on("postgres_changes", { event: "*", schema: "public", table: "characters", filter: "campaign_id=eq." + campaignId }, () => loadSession(true))
      .on("postgres_changes", { event: "*", schema: "public", table: "session_map_access_requests", filter: "campaign_id=eq." + campaignId }, scheduleMapReload)
      .on("postgres_changes", { event: "*", schema: "public", table: "session_map_states", filter: "session_id=eq." + sessionId }, scheduleMapReload)
      .on("postgres_changes", { event: "*", schema: "public", table: "session_map_annotations", filter: "session_id=eq." + sessionId }, scheduleMapReload)
      .on("postgres_changes", { event: "*", schema: "public", table: "session_map_tokens", filter: "session_id=eq." + sessionId }, scheduleMapReload)
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [campaignId, sessionId, loadSession, scheduleMapReload]);

  useEffect(() => {
    if (!supabase || !user?.id || !sessionId) return undefined;
    let active = true;
    const channel = supabase.channel("realm-session:" + sessionId, {
      config: { private: true, presence: { key: user.id } },
    });
    channel
      .on("postgres_changes", {
        event: "INSERT", schema: "public", table: "session_messages", filter: "session_id=eq." + sessionId,
      }, (payload) => {
        if (!active) return;
        const next = payload.new;
        setMessages((current) => current.some((message) => message.id === next.id) ? current : [...current, next]);
      })
      .on("presence", { event: "sync" }, () => {
        if (!active) return;
        const entries = Object.values(channel.presenceState()).flat();
        const ids = entries.map((entry) => entry.userId).filter(Boolean);
        setOnlineIds([...new Set(ids)]);
        setSession((current) => {
          if (!current) return current;
          const knownMembers = new Map((current.members ?? []).map((member) => [member.userId, member]));
          for (const entry of entries) {
            if (entry.userId && !knownMembers.has(entry.userId)) {
              knownMembers.set(entry.userId, {
                userId: entry.userId,
                displayName: entry.displayName || "Aventureiro",
                role: entry.role === "observer" ? "observer" : "player",
                joinedAt: entry.joinedAt || new Date().toISOString(),
              });
            }
          }
          return { ...current, members: [...knownMembers.values()] };
        });
      })
      .subscribe(async (status) => {
        if (status === "SUBSCRIBED" && active) {
          const trackStatus = await channel.track({
            userId: user.id,
            displayName: profile?.username ? "@" + profile.username : "Aventureiro",
            role: membership?.role || (profile?.preferred_role === "observer" ? "observer" : "player"),
            joinedAt: new Date().toISOString(),
          });
          if (trackStatus !== "ok" && active) setError("A conexão em tempo real não foi estabelecida.");
        } else if ((status === "CHANNEL_ERROR" || status === "TIMED_OUT") && active) {
          setError("A conexão em tempo real foi interrompida. Atualize a página para reconectar.");
        }
      });
    return () => {
      active = false;
      supabase.removeChannel(channel);
    };
  }, [sessionId, user?.id, profile?.username, profile?.preferred_role, membership?.role]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length]);

  async function handleSend(event) {
    event.preventDefault();
    const content = draft.trim();
    if (!content || content.length > 2000 || !supabase || !user?.id || isObserver || session?.status !== "active" || sending) return;
    setSending(true);
    setError("");
    try {
      const { data, error: sendError } = await supabase.from("session_messages")
        .insert({ session_id: sessionId, author_id: user.id, content })
        .select("id, session_id, author_id, content, created_at")
        .single();
      if (sendError) throw sendError;
      setMessages((current) => current.some((message) => message.id === data.id) ? current : [...current, data]);
      setDraft("");
    } catch (sendError) {
      setError(sendError instanceof Error ? sendError.message : "Não foi possível enviar a mensagem.");
    } finally {
      setSending(false);
    }
  }

  async function handleCopyPin() {
    if (!session?.pin) return;
    try {
      await navigator.clipboard.writeText(session.pin);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setError("Não foi possível copiar o PIN neste navegador.");
    }
  }

  async function handleLeaveSession() {
    if (!supabase || busyAction || isGm) return;
    setShowLeaveDialog(false);
    setBusyAction("leave");
    setError("");
    try {
      await invokeRealmSessions({ action: "leave", sessionId });
      navigate("/campaigns", { replace: true });
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : "Não foi possível sair da mesa.");
    } finally {
      setBusyAction("");
    }
  }

  async function handleUploadMap(event) {
    event.preventDefault();
    const formElement = event.currentTarget;
    if (!supabase || !campaignId || !user?.id || !isGm || uploadingMap) return;
    const title = mapTitle.trim();
    if (!title || title.length > 100 || !mapFile) {
      setError("Informe um nome e selecione a imagem do mapa.");
      return;
    }
    if (!ALLOWED_MAP_TYPES.includes(mapFile.type) || mapFile.size > MAX_MAP_SIZE) {
      setError("Use JPG, PNG, WebP ou GIF com até 15 MB.");
      return;
    }
    setUploadingMap(true);
    setError("");
    setNotice("");
    const safeName = mapFile.name.replace(/[^a-zA-Z0-9._-]/g, "_");
    const storagePath = campaignId + "/maps/" + crypto.randomUUID() + "-" + safeName;
    try {
      const { error: uploadError } = await supabase.storage.from("campaign-assets")
        .upload(storagePath, mapFile, { contentType: mapFile.type, upsert: false });
      if (uploadError) throw uploadError;
      const { error: insertError } = await supabase.from("campaign_maps").insert({
        campaign_id: campaignId,
        created_by: user.id,
        title,
        description: mapDescription.trim(),
        storage_path: storagePath,
      });
      if (insertError) {
        await supabase.storage.from("campaign-assets").remove([storagePath]);
        throw insertError;
      }
      setMapTitle("");
      setMapDescription("");
      setMapFile(null);
      formElement.reset();
      setNotice("Mapa adicionado à sala da sessão.");
      await loadSession(true);
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : "Não foi possível adicionar o mapa.");
    } finally {
      setUploadingMap(false);
    }
  }

  async function handleMapVisibility(item) {
    if (!supabase || !isGm || !campaignId) return;
    setError(""); setNotice("");
    const { error: visibilityError } = await supabase.rpc("set_campaign_map_visibility", {
      p_campaign_id: campaignId,
      p_map_id: item.id,
      p_is_visible: !item.is_visible,
    });
    if (visibilityError) { setError(visibilityError.message); return; }
    setNotice(item.is_visible ? "Mapa ocultado e fechado na sessão." : "Mapa disponibilizado. Abra-o quando quiser iniciar a exploração.");
    await loadSession(true);
  }

  async function handleOpenMap(item) {
    if (!supabase || !isGm || !campaignId || !user?.id) return;
    const closing = mapState?.is_open && mapState.active_map_id === item.id;
    const statePayload = {
      active_map_id: closing ? null : item.id,
      is_open: !closing,
      view_zoom: 1,
      view_offset_x: 0,
      view_offset_y: 0,
      updated_by: user.id,
      updated_at: new Date().toISOString(),
    };
    const stateQuery = mapState
      ? supabase.from("session_map_states").update(statePayload).eq("session_id", sessionId)
      : supabase.from("session_map_states").insert({ session_id: sessionId, campaign_id: campaignId, ...statePayload });
    const { error: stateError } = await stateQuery;
    if (stateError) { setError(stateError.message); return; }
    setNotice(closing ? "Mapa fechado para os participantes." : "Mapa aberto. Os participantes podem solicitar acesso.");
    await loadMapLayer();
  }

  async function handleRequestMapAccess(item) {
    if (!supabase || !user?.id || isGm || !mapState?.is_open || mapState.active_map_id !== item.id) return;
    if (mapRequests.some((request) => request.map_id === item.id && request.user_id === user.id && ["pending", "approved"].includes(request.status))) return;
    const { error: requestError } = await supabase.from("session_map_access_requests").insert({ session_id: sessionId, campaign_id: campaignId, map_id: item.id, user_id: user.id, status: "pending" });
    if (requestError) setError(requestError.message);
    else { setNotice("Solicitação enviada ao mestre."); await loadMapLayer(); }
  }

  async function handleDecideMapAccess(request, status) {
    if (!supabase || !isGm || !["approved", "rejected"].includes(status)) return;
    const { error: decisionError } = await supabase.from("session_map_access_requests").update({ status, decided_at: new Date().toISOString(), decided_by: user.id }).eq("id", request.id);
    if (decisionError) setError(decisionError.message);
    else { setNotice(status === "approved" ? "Acesso ao mapa aprovado." : "Solicitação de acesso recusada."); await loadMapLayer(); }
  }

  async function handleMapViewportChange(viewport) {
    if (!supabase || !isGm || !mapState?.is_open) return;
    const { error: viewportError } = await supabase.from("session_map_states").update({
      view_zoom: viewport.zoom, view_offset_x: viewport.x, view_offset_y: viewport.y,
      updated_by: user.id, updated_at: new Date().toISOString(),
    }).eq("session_id", sessionId);
    if (viewportError) setError("Não foi possível sincronizar a posição do mapa: " + viewportError.message);
  }
  async function handleCreateMapAnnotation(annotationType, payload) {
    if (!supabase || !isGm || !activeMap || !mapState?.is_open) return;
    const { error: annotationError } = await supabase.from("session_map_annotations").insert({ session_id: sessionId, campaign_id: campaignId, map_id: activeMap.id, created_by: user.id, annotation_type: annotationType, payload });
    if (annotationError) { setError(annotationError.message); throw annotationError; }
  }
  async function handleTogglePlayerMovement(allowed) {
    if (!supabase || !isGm || !mapState?.is_open) return;
    const { error: permissionError } = await supabase.from("session_map_states")
      .update({ allow_player_movement: allowed, updated_by: user.id, updated_at: new Date().toISOString() })
      .eq("session_id", sessionId);
    if (permissionError) setError("Não foi possível atualizar a permissão de movimento: " + permissionError.message);
    else {
      setMapState((current) => current ? { ...current, allow_player_movement: allowed } : current);
      setNotice(allowed ? "Movimentação liberada para os jogadores." : "Movimentação dos jogadores bloqueada.");
    }
  }

  async function handleAddMapToken(character) {
    if (!supabase || !isGm || !activeMap || !mapState?.is_open || !character?.id) return;
    if (mapTokens.some((token) => token.map_id === activeMap.id && token.character_id === character.id)) return;
    const { error: insertError } = await supabase.from("session_map_tokens").insert({
      session_id: sessionId,
      campaign_id: campaignId,
      map_id: activeMap.id,
      character_id: character.id,
      owner_id: character.owner_id,
      created_by: user.id,
      updated_by: user.id,
      x: 0.5,
      y: 0.5,
    });
    if (insertError) setError("Não foi possível adicionar o personagem ao mapa: " + insertError.message);
    else {
      setNotice(character.name + " foi adicionado ao mapa.");
      await loadMapLayer();
    }
  }

  async function handleMoveMapToken(tokenId, position) {
    if (!supabase || !activeMap || !mapState?.is_open) return;
    const token = mapTokens.find((item) => item.id === tokenId && item.map_id === activeMap.id);
    if (!token) return;
    const canMove = isGm || (
      !isObserver
      && mapState.allow_player_movement
      && activeMapRequest?.status === "approved"
      && token.owner_id === user?.id
    );
    if (!canMove) return;
    const { error: moveError } = await supabase.from("session_map_tokens")
      .update({ x: position.x, y: position.y, updated_by: user.id, updated_at: new Date().toISOString() })
      .eq("id", tokenId);
    if (moveError) setError("Não foi possível mover o personagem: " + moveError.message);
  }

  async function handleDeleteAnnotation(annotationId) {
    if (!supabase || !isGm || !annotationId) return;
    const { error: deleteError } = await supabase.from("session_map_annotations").delete().eq("id", annotationId);
    if (deleteError) setError("Não foi possível apagar a anotação: " + deleteError.message);
    else await loadMapLayer();
  }

  async function handleClearAnnotations() {
    if (!supabase || !isGm || !activeMap) return;
    const { error: deleteError } = await supabase.from("session_map_annotations").delete().eq("session_id", sessionId).eq("map_id", activeMap.id);
    if (deleteError) setError("Não foi possível apagar as anotações: " + deleteError.message);
    else { setNotice("Anotações do mapa apagadas."); await loadMapLayer(); }
  }

  async function handleRemoveMapToken(tokenId) {
    if (!supabase || !isGm || !tokenId) return;
    const { error: deleteError } = await supabase.from("session_map_tokens").delete().eq("id", tokenId);
    if (deleteError) setError("Não foi possível tirar o personagem do mapa: " + deleteError.message);
    else await loadMapLayer();
  }

  async function handleDeleteMap(item) {
    if (!supabase || !isGm) return;
    if (!window.confirm('Excluir o mapa "' + item.title + '" da campanha?')) return;
    const { data, error: deleteError } = await supabase.rpc("delete_campaign_map", { p_map_id: item.id });
    if (deleteError) { setError(deleteError.message); return; }
    const { error: storageError } = await supabase.storage.from("campaign-assets").remove([data?.storage_path || item.storage_path]);
    await loadSession(true);
    if (storageError) setError("O mapa foi removido, mas o arquivo não pôde ser excluído: " + storageError.message);
    else setNotice("Mapa removido.");
  }

  async function handleSubmitCharacter(character) {
    if (!supabase || !user?.id || isGm || isObserver || character.owner_id !== user.id || character.campaign_id || character.game_system_id !== campaignGameSystemId) return;
    setBusyAction("submit-character:" + character.id);
    setError("");
    setNotice("");
    try {
      const { error: submitError } = await supabase.from("characters")
        .update({ campaign_id: campaignId, campaign_approval_status: "pending" })
        .eq("id", character.id).eq("owner_id", user.id).is("campaign_id", null)
        .select("id").single();
      if (submitError) throw submitError;
      setNotice("Personagem enviado ao mestre. Aguarde a aprovação.");
      await loadSession(true);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Não foi possível enviar o personagem.");
    } finally {
      setBusyAction("");
    }
  }

  async function handleCharacterApproval(character, approvalStatus) {
    if (!supabase || !isGm || !["approved", "rejected"].includes(approvalStatus)) return;
    setBusyAction("approval:" + character.id);
    setError("");
    setNotice("");
    try {
      const { error: approvalError } = await supabase.from("characters")
        .update({
          campaign_approval_status: approvalStatus,
          campaign_approval_updated_at: new Date().toISOString(),
          campaign_approval_updated_by: user.id,
        })
        .eq("id", character.id).eq("campaign_id", campaignId)
        .select("id").single();
      if (approvalError) throw approvalError;
      setNotice(approvalStatus === "approved" ? "Personagem aprovado e adicionado à sessão." : "Personagem recusado.");
      await loadSession(true);
    } catch (approvalError) {
      setError(approvalError instanceof Error ? approvalError.message : "Não foi possível atualizar a solicitação.");
    } finally {
      setBusyAction("");
    }
  }

  function openCharacterEditor(character) {
    if (isObserver || (!isGm && character.owner_id !== user?.id)) return;
    setCharacterError("");
    const currentSheet = character.sheet && typeof character.sheet === "object" && Object.keys(character.sheet).length
      ? character.sheet
      : createCharacterSheet(character.game_systems?.name || "");
    setEditingCharacter({ ...character, sheet: currentSheet });
  }

  function changeCharacter(field, value) {
    setEditingCharacter((current) => {
      if (!current) return current;
      const nextValue = typeof value === "function" ? value(current[field]) : value;
      return { ...current, [field]: nextValue };
    });
  }

  async function handleSaveCharacter(event) {
    event.preventDefault();
    if (!supabase || !editingCharacter || savingCharacter) return;
    const name = editingCharacter.name.trim();
    const concept = editingCharacter.concept.trim();
    const sheet = editingCharacter.sheet && typeof editingCharacter.sheet === "object" && !Array.isArray(editingCharacter.sheet)
      ? editingCharacter.sheet
      : {};
    if (JSON.stringify(sheet).length > 64000) {
      setCharacterError("A ficha ultrapassa o limite de 64 KB.");
      return;
    }
    const avatarUrl = (editingCharacter.avatar_url || "").trim();
    if (avatarUrl && !/^https:\/\//i.test(avatarUrl)) {
      setCharacterError("A imagem precisa usar uma URL HTTPS.");
      return;
    }
    if (!name || name.length > 80 || concept.length > 1000 || avatarUrl.length > 1000) {
      setCharacterError("Confira o nome, a descrição e a URL da imagem.");
      return;
    }
    setSavingCharacter(true);
    setCharacterError("");
    try {
      const payload = {
        name,
        concept,
        status: editingCharacter.status,
        npc_role: editingCharacter.character_type === "npc" ? editingCharacter.npc_role : null,
        avatar_url: avatarUrl || null,
        sheet,
        is_visible_to_players: editingCharacter.is_visible_to_players !== false,
      };
      const { error: updateError } = await supabase.from("characters").update(payload)
        .eq("id", editingCharacter.id);
      if (updateError) throw updateError;
      setEditingCharacter(null);
      setNotice("Ficha de personagem atualizada.");
      await loadSession(true);
    } catch (saveError) {
      setCharacterError(saveError instanceof Error ? saveError.message : "Não foi possível salvar a ficha.");
    } finally {
      setSavingCharacter(false);
    }
  }

  function selectSection(sectionId) {
    setActiveSection(sectionId);
    setMobileMenuOpen(false);
    setError("");
    setNotice("");
  }

  if (loading) return <main className="session-room"><div className="room-loading panel">Preparando a sala da sessão...</div></main>;
  if (!session) return <main className="session-room"><div className="room-unavailable panel"><Swords size={25} /><h1>Sessão indisponível</h1><p>{error || "Não foi possível encontrar esta sessão."}</p><Link className="button button-secondary" to="/campaigns"><ArrowLeft size={15} /> Voltar às campanhas</Link></div></main>;

  const currentSection = sections.find((section) => section.id === activeSection) || sections[0];

  return (
    <main className="session-room">
      <PresenceTracker />
      {mobileMenuOpen && <button className="room-sidebar-backdrop" type="button" aria-label="Fechar menu" onClick={() => setMobileMenuOpen(false)} />}
      <aside className={"room-sidebar" + (mobileMenuOpen ? " room-sidebar--open" : "")}>
        <div className="room-brand">
          <Link to="/campaigns" className="room-brand-mark" aria-label="Voltar às campanhas"><Swords size={21} /></Link>
          <div><strong>REALMS</strong><span>SALA DE AVENTURA</span></div>
          <button className="icon-button room-mobile-close" type="button" onClick={() => setMobileMenuOpen(false)} aria-label="Fechar menu"><X size={17} /></button>
        </div>
        <div className="room-campaign-identity">
          <span className="eyebrow">CAMPANHA ATUAL</span>
          <strong>{session.campaignTitle || "Aventura"}</strong>
          <span className="room-role-tag">{isGm ? "Mestre" : isObserver ? "Observador" : "Jogador"}</span>
        </div>
        <nav className="room-navigation" aria-label="Seções da sala">
          <span className="room-nav-caption">MESA DE JOGO</span>
          {sections.map(({ id, label, icon: Icon }) => (
            <button type="button" key={id} className={"room-nav-item" + (activeSection === id ? " active" : "")} onClick={() => selectSection(id)} aria-current={activeSection === id ? "page" : undefined}>
              <Icon size={17} /><span>{label}</span>{id === "chat" && messages.length > 0 && <small>{messages.length}</small>}
            </button>
          ))}
        </nav>
        <div className="room-sidebar-bottom">
          {campaignId && <CampaignSoundtrack campaignId={campaignId} isGm={isGm} userId={user?.id} />}
          <div className="room-online-summary"><span className="room-online-indicator" />{onlineIds.length} online agora</div>
          <button className="room-leave-button" type="button" onClick={() => setShowLeaveDialog(true)} disabled={Boolean(busyAction)}>
            <LogOut size={15} />{busyAction === "leave" ? "Saindo..." : "Sair da sessão"}
          </button>
          <Link to={"/campaigns/" + (campaignId || "")} className="room-back-campaign"><ArrowLeft size={14} /> Voltar à campanha</Link>
        </div>
      </aside>

      <section className="room-main">
        <header className="room-topbar">
          <div className="room-topbar-title">
            <button className="icon-button room-mobile-menu" type="button" onClick={() => setMobileMenuOpen(true)} aria-label="Abrir menu"><Menu size={19} /></button>
            <div><span className="eyebrow">MESA VIRTUAL · {session.status === "active" ? "AO VIVO" : "ENCERRADA"}</span><h1>{currentSection.label}</h1></div>
          </div>
          <div className="room-topbar-meta">
            <span className={session.status === "active" ? "room-status active" : "room-status"}><i />{session.status === "active" ? "Sessão ativa" : "Sessão encerrada"}</span>
            {session.pin && <button className="room-pin-button" type="button" onClick={handleCopyPin}><span>PIN <strong>{session.pin}</strong></span>{copied ? <Check size={14} /> : <Copy size={14} />}</button>}
            <span className="room-user-chip"><span>{profile?.avatar_url ? <img src={profile.avatar_url} alt="" /> : (profile?.username?.charAt(0)?.toUpperCase() || "A")}</span>@{profile?.username || "aventureiro"}</span>
          </div>
        </header>

        <div className="room-content">
          {error && <p className="room-feedback error" role="alert">{error}</p>}
          {notice && <p className="room-feedback success" role="status">{notice}</p>}

          {activeSection === "overview" && <section className="room-overview">
            <div className="room-welcome panel">
              <div><span className="eyebrow">SUA AVENTURA ACONTECE AQUI</span><h2>{session.campaignTitle || "Mesa de jogo"}</h2><p>{isGm ? "Prepare o cenário, organize os personagens e conduza a aventura." : isObserver ? "Acompanhe o desenrolar da aventura em tempo real." : "Acompanhe o cenário, consulte sua ficha e participe da aventura."}</p></div>
              <div className="room-welcome-emblem"><Swords size={48} /></div>
            </div>
            <div className="room-summary-grid">
              <button className="panel room-summary-card" type="button" onClick={() => selectSection("maps")}><span><MapIcon size={18} /></span><strong>{visibleMaps.length}</strong><small>Mapas disponíveis</small><b>Abrir mapas</b></button>
              <button className="panel room-summary-card" type="button" onClick={() => selectSection("characters")}><span><UserRound size={18} /></span><strong>{characters.length}</strong><small>Personagens</small><b>Ver fichas</b></button>
              <button className="panel room-summary-card" type="button" onClick={() => selectSection("members")}><span><Users size={18} /></span><strong>{session.members?.length || 0}</strong><small>Participantes</small><b>Ver grupo</b></button>
              <button className="panel room-summary-card" type="button" onClick={() => selectSection("dice")}><span><Dice5 size={18} /></span><strong>D20</strong><small>Mesa de rolagem</small><b>Rolar dados</b></button>
            </div>
            <div className="room-overview-bottom">
              <section className="panel room-overview-info"><span className="eyebrow">INFORMAÇÕES DA MESA</span><h3>Uma campanha, uma sala</h3><p>O PIN continua vinculado à campanha. Os participantes podem sair e retornar sem perder o acesso enquanto a campanha existir.</p><div><span>Sistema</span><strong>{session.gameSystemName || "Sistema da campanha"}</strong></div><div><span>Seu papel</span><strong>{isGm ? "Mestre" : isObserver ? "Observador" : "Jogador"}</strong></div></section>
              <section className="panel room-overview-info"><span className="eyebrow">PARTICIPANTES</span><h3>Seu grupo</h3>{(session.members || []).slice(0, 5).map((member) => <div className="room-mini-member" key={member.userId}><span>{member.displayName?.trim()?.charAt(0)?.toUpperCase() || "?"}</span><strong>{member.displayName || "Aventureiro"}</strong><small>{member.role === "gm" ? "Mestre" : member.role === "observer" ? "Observador" : "Jogador"}</small></div>)}<button className="room-text-action" type="button" onClick={() => selectSection("members")}>Ver todos os participantes <ArrowLeft size={13} /></button></section>
            </div>
          </section>}

          {activeSection === "maps" && <section className="room-section">
            <div className="room-section-heading"><div><span className="eyebrow">CENÁRIOS E CARTOGRAFIA</span><h2>Mapas da aventura</h2><p>{isGm ? "Abra um mapa para a mesa e controle o que os participantes autorizados visualizam." : "Solicite acesso ao mapa aberto pelo mestre. A visualização só será liberada após aprovação."}</p></div><span className="room-count">{visibleMaps.length} {visibleMaps.length === 1 ? "mapa" : "mapas"}</span></div>
            {isGm && <form className="panel room-map-upload" onSubmit={handleUploadMap}>
              <div className="room-upload-intro"><ImagePlus size={19} /><div><strong>Adicionar mapa</strong><span>JPG, PNG, WebP ou GIF · até 15 MB</span></div></div>
              <label className="room-field"><span>Nome do mapa</span><input value={mapTitle} onChange={(event) => setMapTitle(event.target.value)} maxLength={100} placeholder="Ex.: Ruínas de Valdora" required /></label>
              <label className="room-field"><span>Descrição <small>(opcional)</small></span><input value={mapDescription} onChange={(event) => setMapDescription(event.target.value)} maxLength={1000} placeholder="Uma breve descrição do local" /></label>
              <label className="room-file-picker"><ImagePlus size={16} /><span>{mapFile?.name || "Selecionar imagem do mapa"}</span><input type="file" accept={ALLOWED_MAP_TYPES.join(",")} onChange={(event) => setMapFile(event.target.files?.[0] || null)} required /></label>
              <button className="button button-primary" type="submit" disabled={uploadingMap}>{uploadingMap ? "Enviando..." : "Adicionar mapa"}</button>
            </form>}
            {isGm && mapRequests.some((request) => request.status === "pending") && <section className="panel room-map-requests">
              <div className="room-battle-heading"><div><span className="eyebrow">ACESSO AO CENÁRIO</span><h3>Solicitações de acesso ao mapa</h3></div><span className="room-count">{mapRequests.filter((request) => request.status === "pending").length} pendentes</span></div>
              {mapRequests.filter((request) => request.status === "pending").map((request) => {
                const requester = session.members?.find((member) => member.userId === request.user_id);
                const requestedMap = maps.find((item) => item.id === request.map_id);
                return <div className="room-map-request-row" key={request.id}><div><strong>{requester?.displayName || "Participante"}</strong><small>{requester?.role === "observer" ? "Observador" : "Jogador"} · {requestedMap?.title || "Mapa"}</small></div><div className="room-approval-actions"><button className="button button-primary" type="button" onClick={() => handleDecideMapAccess(request, "approved")}><Check size={14} /> Aceitar</button><button className="button button-secondary" type="button" onClick={() => handleDecideMapAccess(request, "rejected")}><XCircle size={14} /> Recusar</button></div></div>;
              })}
            </section>}
            {canViewActiveMap && activeMap && (activeMapUrl ? <SessionMapViewer
              key={activeMap.id}
              url={activeMapUrl}
              title={activeMap.title}
              annotations={mapAnnotations.filter((item) => item.map_id === activeMap.id)}
              tokens={mapTokens.filter((item) => item.map_id === activeMap.id)}
              availableCharacters={isGm ? characters.filter((item) => item.campaign_id === campaignId && item.campaign_approval_status === "approved" && item.status === "active") : []}
              isGm={isGm}
              userId={user?.id}
              canMoveOwnTokens={canMoveOwnMapTokens}
              allowPlayerMovement={Boolean(mapState?.allow_player_movement)}
              onTogglePlayerMovement={handleTogglePlayerMovement}
              onAddToken={handleAddMapToken}
              onMoveToken={handleMoveMapToken}
              onRemoveToken={handleRemoveMapToken}
              onDeleteAnnotation={handleDeleteAnnotation}
              onClearAnnotations={handleClearAnnotations}
              viewport={{ zoom: Number(mapState?.view_zoom) || 1, x: Number(mapState?.view_offset_x) || 0, y: Number(mapState?.view_offset_y) || 0 }}
              onViewportChange={handleMapViewportChange}
              onCreateAnnotation={handleCreateMapAnnotation}
            /> : <div className="panel room-empty">Carregando mapa autorizado...</div>)}
            {visibleMaps.length ? <div className="room-map-grid">{visibleMaps.map((item) => {
              const request = mapRequests.find((entry) => entry.map_id === item.id && entry.user_id === user?.id);
              const isActiveMap = Boolean(mapState?.is_open && mapState.active_map_id === item.id);
              return <SessionMapCard key={item.id} item={item} isGm={isGm} canView={isGm || (isActiveMap && request?.status === "approved")} canRequestAccess={isActiveMap} requestStatus={request?.status} isActiveMap={isActiveMap} onRequestAccess={() => handleRequestMapAccess(item)} onOpen={() => handleOpenMap(item)} onVisibility={() => handleMapVisibility(item)} onDelete={() => handleDeleteMap(item)} />;
            })}</div> : <div className="panel room-empty"><MapIcon size={28} /><strong>{isGm ? "Nenhum mapa cadastrado" : "Nenhum mapa disponível"}</strong><p>{isGm ? "Adicione o primeiro mapa para preparar o cenário da sessão." : "Quando o mestre disponibilizar um mapa, ele aparecerá nesta seção."}</p></div>}
          </section>}
          {activeSection === "characters" && <section className="room-section">
            <div className="room-section-heading"><div><span className="eyebrow">HERÓIS E FIGURAS DO CENÁRIO</span><h2>Personagens</h2><p>{isGm ? "Aprove solicitações e gerencie livremente as fichas da campanha." : isObserver ? "Consulte os personagens liberados para esta campanha." : "Aqui aparecem apenas suas fichas. Envie um personagem ao mestre para participar da campanha."}</p></div><span className="room-count">{(isGm ? characters.filter((item) => item.campaign_id === campaignId) : characters.filter((item) => item.owner_id === user?.id)).length} registros</span></div>
            {isGm && characters.some((item) => item.campaign_id === campaignId && item.character_type === "player" && item.campaign_approval_status === "pending") && <section className="panel room-pending-panel"><div className="room-battle-heading"><div><span className="eyebrow">AGUARDANDO SUA DECISÃO</span><h3>Solicitações de personagens</h3></div><span className="room-count">{characters.filter((item) => item.campaign_id === campaignId && item.character_type === "player" && item.campaign_approval_status === "pending").length} pendentes</span></div><div className="room-character-grid">{characters.filter((item) => item.campaign_id === campaignId && item.character_type === "player" && item.campaign_approval_status === "pending").map((character) => <article className="panel room-character-card" key={character.id}><div className="room-character-symbol"><UserRound size={22} /></div><div className="room-character-copy"><div><span>Solicitação pendente</span></div><h3>{character.name}</h3><p>{character.concept || "Nenhuma descrição cadastrada."}</p></div><div className="room-approval-actions"><button className="button button-primary" type="button" disabled={busyAction === "approval:" + character.id} onClick={() => handleCharacterApproval(character, "approved")}>Aprovar</button><button className="button button-secondary" type="button" disabled={busyAction === "approval:" + character.id} onClick={() => handleCharacterApproval(character, "rejected")}>Recusar</button></div></article>)}</div></section>}
            {(() => {
              const visibleCharacters = isGm ? characters.filter((item) => item.campaign_id === campaignId && item.campaign_approval_status !== "pending") : isObserver ? characters.filter((item) => item.campaign_id === campaignId && item.campaign_approval_status === "approved" && item.is_visible_to_players) : characters.filter((item) => item.owner_id === user?.id || (item.campaign_id === campaignId && item.campaign_approval_status === "approved" && item.is_visible_to_players));
              const hasPendingForGm = isGm && characters.some((item) => item.campaign_id === campaignId && item.campaign_approval_status === "pending");
              return visibleCharacters.length ? <div className="room-character-grid">{visibleCharacters.map((character) => {
                const npc = character.character_type === "npc";
                const canEdit = !isObserver && (isGm || character.owner_id === user?.id);
                const approval = character.campaign_approval_status;
                const label = approval === "pending" ? "Pendente" : approval === "rejected" ? "Recusado" : approval === "approved" ? "Aprovado" : "Não enviado";
                const roleLabel = npc ? (character.npc_role === "ally" ? "Aliado" : character.npc_role === "enemy" ? "Inimigo" : "Neutro") : "Personagem";
                return <article className="panel room-character-card" key={character.id}>
                  <div className={npc ? "room-character-symbol npc" : "room-character-symbol"}>{character.avatar_url ? <img className="room-character-avatar" src={character.avatar_url} alt="" /> : npc ? <Shield size={22} /> : <UserRound size={22} />}</div>
                  <div className="room-character-copy"><div><span>{roleLabel}</span><small>{character.campaign_id ? label : "Pessoal"}</small></div><h3>{character.name}</h3><p>{character.concept || "Nenhuma descrição cadastrada."}</p><small>{character.owner_id === user?.id ? "Seu personagem" : npc ? "NPC da campanha" : "Personagem de jogador"}</small></div>
                  {canEdit && <button className="button button-secondary room-edit-character" type="button" onClick={() => openCharacterEditor(character)}><Eye size={14} /> Editar ficha</button>}
                  {!isGm && !isObserver && !character.campaign_id && character.character_type === "player" && character.game_system_id === campaignGameSystemId && <button className="button button-primary room-submit-character" type="button" disabled={busyAction === "submit-character:" + character.id} onClick={() => handleSubmitCharacter(character)}>{busyAction === "submit-character:" + character.id ? "Enviando..." : "Enviar ao mestre"}</button>}
                </article>;
              })}</div> : hasPendingForGm ? null : <div className="panel room-empty"><UserRound size={28} /><strong>{isGm ? "Nenhum personagem na campanha" : "Nenhum personagem para mostrar"}</strong><p>{isGm ? "Quando os jogadores enviarem fichas, elas aparecerão para aprovação." : isObserver ? "Os personagens aprovados aparecerão aqui." : "Crie uma ficha na área Personagens e envie-a ao mestre para aprovação."}</p></div>;
            })()}
            {isObserver && <p className="room-readonly-note"><Eye size={14} /> Como observador, você pode consultar as fichas, mas não alterá-las.</p>}
          </section>}

          {activeSection === "battles" && <section className="room-section room-battles">
            <div className="room-section-heading"><div><span className="eyebrow">CONFRONTO E SOBREVIVÊNCIA</span><h2>Batalhas</h2><p>Iniciativa, ordem de turnos e histórico compartilhados em tempo real.</p></div></div>
            <CombatPanel sessionId={sessionId} campaignId={campaignId} gameSystemId={campaignGameSystemId} characters={characters} memberNames={memberNames} userId={user?.id} isGm={isGm} isObserver={isObserver} onRefreshCharacters={() => loadSession(true)} />
          </section>}

          {activeSection === "dice" && <section className="room-section"><div className="room-section-heading"><div><span className="eyebrow">SORTE E DESTINO</span><h2>Mesa de rolagem</h2><p>Role dados e consulte os registros pessoais ou compartilhados da campanha.</p></div></div><DicePage campaignIdProp={campaignId} embedded readOnly={isObserver} /></section>}

          {activeSection === "chat" && <section className="panel room-chat">
            <div className="room-panel-heading"><div><span className="eyebrow">COMUNICAÇÃO DO GRUPO</span><h2><MessageCircle size={18} /> Chat da sessão</h2></div><span>{messages.length} mensagens</span></div>
            <div className="room-messages" aria-live="polite">{messages.length ? messages.map((message) => {
              const mine = message.author_id === user?.id;
              return <article className={mine ? "room-message mine" : "room-message"} key={message.id}><div><strong>{mine ? "Você" : memberNames.get(message.author_id) || "Aventureiro"}</strong><time dateTime={message.created_at}>{formatTime(message.created_at)}</time></div><p>{message.content}</p></article>;
            }) : <div className="room-empty"><MessageCircle size={25} /><strong>O chat está vazio</strong><p>Comece a conversa com seu grupo.</p></div>}<div ref={bottomRef} /></div>
            {isObserver ? <div className="room-readonly-note"><Eye size={14} /> Você está acompanhando como observador e não pode enviar mensagens.</div>
              : session.status === "active" ? <form className="room-compose" onSubmit={handleSend}><input value={draft} onChange={(event) => setDraft(event.target.value)} maxLength={2000} placeholder="Escreva uma mensagem..." aria-label="Mensagem" /><button className="button button-primary" type="submit" disabled={sending || !draft.trim()}>{sending ? "..." : <Send size={16} />}</button></form>
                : <div className="room-readonly-note">Esta sessão foi encerrada. O histórico continua disponível.</div>}
          </section>}

          {activeSection === "members" && <section className="room-section">
            <div className="room-section-heading"><div><span className="eyebrow">AVENTUREIROS</span><h2>Participantes da sessão</h2><p>Veja quem faz parte desta mesa e quem está conectado agora.</p></div><span className="room-count">{session.members?.length || 0} participantes</span></div>
            <div className="panel room-member-list">{(session.members || []).map((member) => <article key={member.userId} className="room-member-row"><span className="room-member-avatar">{member.displayName?.trim()?.charAt(0)?.toUpperCase() || "?"}</span><div><strong>{member.displayName || "Aventureiro"}</strong><small>{member.role === "gm" ? "Mestre" : member.role === "observer" ? "Observador" : "Jogador"}</small></div><span className={onlineIds.includes(member.userId) ? "room-member-presence online" : "room-member-presence"}><i />{onlineIds.includes(member.userId) ? "Online" : "Offline"}</span></article>)}</div>
          </section>}
        </div>
      </section>

      {showLeaveDialog && <div className="room-dialog-backdrop room-leave-backdrop" role="presentation" onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busyAction) setShowLeaveDialog(false);
      }}>
        <section className="panel room-leave-dialog" role="alertdialog" aria-modal="true" aria-labelledby="room-leave-title" aria-describedby="room-leave-description">
          <div className="room-leave-dialog-icon"><LogOut size={22} /></div>
          <span className="eyebrow">{isGm ? "AÇÃO DO MESTRE" : "SESSÃO DA CAMPANHA"}</span>
          <h2 id="room-leave-title">{isGm ? "Sair da sala da sessão?" : "Sair desta sessão?"}</h2>
          <p id="room-leave-description">{isGm
            ? "Como mestre, você continua dono da mesa. A sala permanece aberta com o mesmo PIN e os jogadores mantêm o acesso; volte quando quiser."
            : "Você deixará a mesa virtual, mas continuará fazendo parte da campanha. Seu personagem, suas fichas e o histórico da aventura permanecerão salvos."}</p>
          <div className="room-leave-details">
            <div><Users size={16} /><span><strong>{session.campaignTitle || "Campanha"}</strong><small>{isGm ? "A mesa continuará vinculada a você." : "Os outros participantes continuarão na sessão."}</small></span></div>
            <div><Shield size={16} /><span><strong>{isGm ? "Nada é perdido" : "Seu progresso será preservado"}</strong><small>{isGm ? "Mapas, fichas, combate e chat ficam salvos na campanha." : "O PIN continuará ativo e você poderá retornar quando quiser."}</small></span></div>
          </div>
          <div className="room-dialog-actions">
            <button className="button button-secondary" type="button" onClick={() => setShowLeaveDialog(false)} disabled={Boolean(busyAction)}>{isGm ? "Ficar na sala" : "Permanecer na sessão"}</button>
            {isGm && <Link className="button button-primary" to={"/campaigns/" + (campaignId || "")}><ArrowLeft size={15} /> Voltar à campanha</Link>}
            {!isGm && <button className="button room-leave-confirm" type="button" onClick={handleLeaveSession} disabled={Boolean(busyAction)}>{busyAction === "leave" ? "Saindo..." : <><LogOut size={15} /> Sair da sessão</>}</button>}
          </div>
        </section>
      </div>}
      <CharacterEditDialog character={editingCharacter} systemName={editingCharacter?.game_systems?.name || ""} saving={savingCharacter} error={characterError} onClose={() => setEditingCharacter(null)} onSave={handleSaveCharacter} onChange={changeCharacter} />
    </main>
  );
}
