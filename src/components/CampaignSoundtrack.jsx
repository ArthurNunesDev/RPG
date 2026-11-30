import { useEffect, useRef, useState } from "react";
import { Music2, Pause, Play, Volume2, VolumeX } from "lucide-react";
import { supabase } from "../lib/supabase.js";

/**
 * Player compacto que segue a trilha escolhida pelo mestre (tabela campaign_playback).
 * Usado na sala da sessão, onde o grupo passa a partida.
 */
export default function CampaignSoundtrack({ campaignId, isGm, userId }) {
  const audioRef = useRef(null);
  const [tracks, setTracks] = useState([]);
  const [playback, setPlayback] = useState(null);
  const [audioUrl, setAudioUrl] = useState("");
  const [blocked, setBlocked] = useState(false);
  const [muted, setMuted] = useState(false);

  useEffect(() => {
    if (!supabase || !campaignId) return undefined;
    let active = true;
    async function load() {
      const [trackResult, playbackResult] = await Promise.all([
        supabase.from("campaign_tracks").select("id,title,storage_path,is_visible").eq("campaign_id", campaignId),
        supabase.from("campaign_playback").select("campaign_id,track_id,is_playing,position_seconds,updated_at").eq("campaign_id", campaignId).maybeSingle(),
      ]);
      if (!active) return;
      if (!trackResult.error) setTracks(trackResult.data ?? []);
      if (!playbackResult.error) setPlayback(playbackResult.data ?? null);
    }
    load();
    const channel = supabase.channel(`session-soundtrack:${campaignId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "campaign_playback", filter: `campaign_id=eq.${campaignId}` }, (payload) => setPlayback(payload.new ?? null))
      .on("postgres_changes", { event: "*", schema: "public", table: "campaign_tracks", filter: `campaign_id=eq.${campaignId}` }, () => load())
      .subscribe();
    return () => { active = false; supabase.removeChannel(channel); };
  }, [campaignId]);

  const track = tracks.find((item) => item.id === playback?.track_id) ?? null;

  useEffect(() => {
    let active = true;
    if (!supabase || !track?.storage_path) { setAudioUrl(""); return undefined; }
    supabase.storage.from("campaign-assets").createSignedUrl(track.storage_path, 3600)
      .then(({ data, error }) => { if (active) setAudioUrl(error ? "" : data?.signedUrl ?? ""); });
    return () => { active = false; };
  }, [track?.storage_path]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (!audioUrl) { audio.pause(); return; }
    if (playback?.is_playing) {
      const position = Number(playback.position_seconds ?? 0);
      if (Math.abs(audio.currentTime - position) > 3) audio.currentTime = position;
      audio.play().then(() => setBlocked(false)).catch(() => setBlocked(true));
    } else {
      audio.pause();
    }
  }, [audioUrl, playback?.is_playing, playback?.position_seconds]);

  // O mestre mantém a posição sincronizada para quem entrar no meio da música.
  useEffect(() => {
    if (!isGm || !supabase || !playback?.is_playing || !playback?.track_id) return undefined;
    const timer = window.setInterval(() => {
      const position = audioRef.current?.currentTime;
      if (!Number.isFinite(position)) return;
      void supabase.from("campaign_playback").update({ position_seconds: position, updated_by: userId, updated_at: new Date().toISOString() }).eq("campaign_id", campaignId);
    }, 12_000);
    return () => window.clearInterval(timer);
  }, [isGm, playback?.is_playing, playback?.track_id, campaignId, userId]);

  async function togglePlayback() {
    if (!isGm || !supabase || !playback?.track_id) return;
    await supabase.from("campaign_playback").update({
      is_playing: !playback.is_playing,
      position_seconds: audioRef.current?.currentTime ?? Number(playback.position_seconds ?? 0),
      updated_by: userId,
      updated_at: new Date().toISOString(),
    }).eq("campaign_id", campaignId);
  }

  if (!track) return null;

  return (
    <div className="room-soundtrack">
      <audio ref={audioRef} src={audioUrl || undefined} muted={muted} preload="auto" hidden loop />
      <span className="room-soundtrack-icon"><Music2 size={14} /></span>
      <span className="room-soundtrack-copy"><small>{playback?.is_playing ? "Tocando" : "Pausada"}</small><strong>{track.title}</strong></span>
      {blocked && playback?.is_playing
        ? <button type="button" className="room-soundtrack-button" onClick={() => audioRef.current?.play().then(() => setBlocked(false)).catch(() => {})} title="O navegador bloqueou o som automático"><Volume2 size={14} />Ouvir</button>
        : <button type="button" className="icon-button" onClick={() => setMuted((value) => !value)} aria-label={muted ? "Ativar som" : "Silenciar para mim"} title={muted ? "Ativar som" : "Silenciar para mim"}>{muted ? <VolumeX size={14} /> : <Volume2 size={14} />}</button>}
      {isGm && <button type="button" className="icon-button" onClick={togglePlayback} aria-label={playback?.is_playing ? "Pausar para todos" : "Retomar para todos"} title={playback?.is_playing ? "Pausar para todos" : "Retomar para todos"}>{playback?.is_playing ? <Pause size={14} /> : <Play size={14} />}</button>}
    </div>
  );
}
