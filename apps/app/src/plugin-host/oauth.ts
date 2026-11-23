import { App } from "@capacitor/app";
import { Browser } from "@capacitor/browser";
import { Capacitor } from "@capacitor/core";

/*
 * Login OAuth para plugins (Fase 4.2). O plugin monta o endereço de login (com PKCE e `state`);
 * o app abre esse endereço fora do iframe — janela própria no computador, Custom Tab no Android —
 * e espera o serviço voltar para o endereço de volta. Quem entrega a volta:
 *  - web: `public/oauth.html`, pelo BroadcastChannel (a página de login corta o `opener`);
 *  - Android: o esquema `com.estudarella.app://oauth`, pelo evento `appUrlOpen`.
 * O app nunca vê senha nem token: só repassa o endereço de volta (com `code`) ao plugin.
 */

export const NATIVE_REDIRECT = "com.estudarella.app://oauth";
export const OAUTH_CHANNEL = "estudarella-oauth";

export function redirectUri(): string {
  if (Capacitor.isNativePlatform()) return NATIVE_REDIRECT;
  return new URL(`${import.meta.env.BASE_URL}oauth.html`, location.origin).href;
}

/**
 * Confere o endereço de login pedido pelo plugin. Devolve o `state` ou lança um erro com a
 * explicação (mostrada ao desenvolvedor do plugin).
 */
export function checkAuthorizeUrl(raw: string, network: readonly string[], redirect: string) {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("Endereço de login inválido.");
  }
  if (url.protocol !== "https:") throw new Error("O login precisa ser em https.");
  if (!network.includes(url.origin)) {
    throw new Error(`A origem ${url.origin} não está em "network" no manifesto.`);
  }
  if (url.searchParams.get("redirect_uri") !== redirect) {
    throw new Error("Use como redirect_uri o endereço de app.auth.redirectUri().");
  }
  const state = url.searchParams.get("state") ?? "";
  if (state.length < 16 || state.length > 200) {
    throw new Error("O endereço precisa de um state aleatório (16 a 200 caracteres).");
  }
  return { url, state };
}

/** O endereço de volta é deste login? (mesmo início e mesmo `state`) */
export function matchesCallback(raw: string, redirect: string, state: string): boolean {
  try {
    const url = new URL(raw);
    const base = new URL(redirect);
    return (
      url.protocol === base.protocol &&
      url.host === base.host &&
      url.pathname === base.pathname &&
      url.searchParams.get("state") === state
    );
  } catch {
    return false;
  }
}

/**
 * Abre o login e espera a volta. Chame dentro do toque do usuário (o navegador bloqueia janelas
 * abertas sem toque). `cancel()` desiste e libera a escuta.
 */
export function startAuthorization(url: URL, state: string) {
  const redirect = redirectUri();
  let done: (value: string | null) => void = () => {};
  const result = new Promise<string | null>((resolve) => {
    done = resolve;
  });
  const cleanups: (() => void)[] = [];
  const finish = (value: string | null) => {
    for (const c of cleanups) c();
    cleanups.length = 0;
    done(value);
  };
  const receive = (raw: unknown) => {
    if (typeof raw === "string" && matchesCallback(raw, redirect, state)) finish(raw);
  };

  // Desiste sozinho depois de 10 minutos.
  const timer = setTimeout(() => finish(null), 10 * 60_000);
  cleanups.push(() => clearTimeout(timer));

  if (Capacitor.isNativePlatform()) {
    const listener = App.addListener("appUrlOpen", (e) => {
      if (!matchesCallback(e.url, redirect, state)) return;
      void Browser.close().catch(() => {});
      receive(e.url);
    });
    cleanups.push(() => void listener.then((l) => l.remove()));
    void Browser.open({ url: url.href }).catch(() => finish(null));
  } else {
    const channel = new BroadcastChannel(OAUTH_CHANNEL);
    channel.onmessage = (e) => receive((e.data as { url?: unknown } | null)?.url);
    cleanups.push(() => channel.close());
    const popup = window.open(url.href, "estudarella-login", "popup,width=500,height=720");
    if (!popup) {
      finish(null);
      return { result, cancel: () => {}, blocked: true };
    }
    cleanups.push(() => {
      try {
        popup.close();
      } catch {
        /* a página de login pode ter cortado o acesso à janela */
      }
    });
  }
  return { result, cancel: () => finish(null), blocked: false };
}
