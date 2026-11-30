import { supabase } from "./supabase.js";

/**
 * Chama a Edge Function "realm-sessions" e devolve o corpo da resposta.
 * A função responde erros de regra com status 4xx/5xx e { error }; o supabase-js só expõe
 * isso dentro de error.context, então extraímos a mensagem em português daqui.
 */
export async function invokeRealmSessions(body) {
  if (!supabase) throw new Error("O serviço de sessões não está configurado.");
  const { data, error } = await supabase.functions.invoke("realm-sessions", { body });
  if (error) {
    let message = "";
    try {
      const payload = await error.context?.json?.();
      message = typeof payload?.error === "string" ? payload.error : "";
    } catch {
      // Resposta sem JSON: usa a mensagem padrão abaixo.
    }
    throw new Error(message || "Não foi possível falar com o servidor de sessões. Tente novamente.");
  }
  if (data?.error) throw new Error(data.error);
  return data ?? {};
}
