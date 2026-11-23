import { redirectUri, startAuthorization } from "../../plugin-host/oauth";

/*
 * "Entrar com OpenRouter": OAuth com PKCE que devolve uma chave de API do próprio usuário
 * (https://openrouter.ai/docs/use-cases/oauth-pkce). O OpenRouter não usa `state`, então o
 * `state` vai dentro do endereço de volta, para o app reconhecer a volta deste login.
 */

function base64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const random = (n: number) => base64url(crypto.getRandomValues(new Uint8Array(n)));

async function challengeOf(verifier: string) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return base64url(new Uint8Array(hash));
}

/**
 * Abre o login (chame dentro de um toque) e devolve a chave, ou `null` se o usuário desistir.
 * O SHA-256 leva microssegundos; a janela ainda abre dentro do prazo do toque.
 */
export function loginWithOpenRouter(): Promise<string | null> {
  const verifier = random(48);
  const state = random(24);
  const callback = `${redirectUri()}?state=${state}`;
  return challengeOf(verifier).then(async (challenge) => {
    const url = new URL("https://openrouter.ai/auth");
    url.searchParams.set("callback_url", callback);
    url.searchParams.set("code_challenge", challenge);
    url.searchParams.set("code_challenge_method", "S256");
    const flow = startAuthorization(url, state);
    if (flow.blocked)
      throw new Error("O navegador bloqueou a janela de login. Permita janelas deste site.");
    const back = await flow.result;
    if (!back) return null;
    const code = new URL(back).searchParams.get("code");
    if (!code) throw new Error("O OpenRouter não devolveu o código de acesso.");
    const res = await fetch("https://openrouter.ai/api/v1/auth/keys", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code, code_verifier: verifier, code_challenge_method: "S256" }),
    });
    const data = (await res.json().catch(() => ({}))) as { key?: string };
    if (!res.ok || !data.key) throw new Error("Não foi possível concluir o login no OpenRouter.");
    return data.key;
  });
}
