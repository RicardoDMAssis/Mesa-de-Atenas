import { app, PluginError } from "@estudarella/plugin-sdk";
import { BUILTIN_CLIENT_ID } from "./config";
import {
  authorizeUrl,
  codeChallenge,
  type Device,
  exchangeCode,
  formatTime,
  type PlaybackState,
  type Playlist,
  pickImage,
  randomString,
  readCallback,
  SpotifyClient,
  SpotifyError,
  TokenError,
  type Tokens,
} from "./spotify";

const root = document.getElementById("app") as HTMLElement;

type Saved = Tokens & { clientId: string };
const client = new SpotifyClient({
  load: () => app.storage.get<Saved>("conta"),
  save: (t) => app.storage.set("conta", t),
  clear: () => app.storage.delete("conta"),
});

/** Sugestões de busca para estudar. */
const STUDY_SEARCHES = ["lo-fi", "foco", "piano", "música clássica", "instrumental", "chuva"];

// ---------- elementos ----------

type Child = Node | string | null | undefined | false;

/** Cria um elemento. Textos entram sempre como texto (nunca HTML vindo do Spotify). */
function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, unknown> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === false) continue;
    if (key === "class") node.className = String(value);
    else if (key.startsWith("on") && typeof value === "function") {
      node.addEventListener(key.slice(2), value as EventListener);
    } else if (key in node && !key.includes("-")) {
      (node as unknown as Record<string, unknown>)[key] = value;
    } else node.setAttribute(key, String(value));
  }
  for (const c of children) if (c) node.append(c);
  return node;
}

const ICONS = {
  play: "M8 5v14l11-7z",
  pause: "M6 5h4v14H6zm8 0h4v14h-4z",
  next: "M6 6l8.5 6L6 18zm10 0h2v12h-2z",
  prev: "M6 6h2v12H6zm3.5 6L18 18V6z",
  note: "M12 3v10.55A4 4 0 1 0 14 17V7h4V3z",
};

function icon(name: keyof typeof ICONS): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", ICONS[name]);
  svg.append(path);
  return svg;
}

const iconButton = (name: keyof typeof ICONS, label: string, onclick: () => void, cls = "") =>
  el(
    "button",
    { class: `icon ${cls}`, type: "button", "aria-label": label, title: label, onclick },
    icon(name),
  );

// As capas vêm de servidores do Spotify; o plugin só exibe imagens locais, então baixa cada
// uma e mostra como blob (guardadas enquanto o plugin está aberto).
const covers = new Map<string, Promise<string | null>>();

function cover(url: string | null, size: number): HTMLElement {
  const box = el(
    "div",
    { class: "cover", style: `width:${size}px;height:${size}px` },
    icon("note"),
  );
  if (!url) return box;
  let blob = covers.get(url);
  if (!blob) {
    blob = fetch(url)
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => (b ? URL.createObjectURL(b) : null))
      .catch(() => null);
    covers.set(url, blob);
  }
  void blob.then((src) => {
    if (src) fill(box, el("img", { src, alt: "" }));
  });
  return box;
}

/** Troca o conteúdo de um elemento, ignorando os filhos vazios. */
function fill(node: Element, ...children: Child[]) {
  node.replaceChildren(...children.filter((c): c is Node | string => Boolean(c)));
}

function status(text: string, kind: "info" | "error" = "info") {
  return el("p", { class: `status ${kind}`, role: kind === "error" ? "alert" : "status" }, text);
}

const errorText = (e: unknown) =>
  e instanceof SpotifyError || e instanceof Error ? e.message : "Algo deu errado.";

// ---------- conta ----------

async function clientId(): Promise<string> {
  return ((await app.storage.get<string>("clientId")) ?? "").trim() || BUILTIN_CLIENT_ID;
}

async function connected(): Promise<boolean> {
  return Boolean(await app.storage.get<Saved>("conta"));
}

/** Login com PKCE. O app abre a página do Spotify e devolve o endereço de volta. */
async function connect(): Promise<boolean> {
  const id = await clientId();
  if (!id) throw new Error("Falta o Client ID do Spotify (em Ajustes do plugin).");
  const redirectUri = await app.auth.redirectUri();
  const verifier = randomString(48);
  const state = randomString(24);
  const url = authorizeUrl({
    clientId: id,
    redirectUri,
    challenge: await codeChallenge(verifier),
    state,
  });
  const back = await app.auth.authorize(url);
  if (!back) return false;
  const code = readCallback(back.url, state);
  try {
    const tokens = await exchangeCode(fetch, { clientId: id, code, redirectUri, verifier });
    await app.storage.set("conta", { ...tokens, clientId: id });
  } catch (e) {
    if (e instanceof TokenError && e.code === "invalid_client") {
      throw new Error("O Spotify não reconheceu o Client ID. Confira em Ajustes do plugin.");
    }
    throw new Error("Não foi possível concluir o login. Tente de novo.");
  }
  return true;
}

async function disconnect() {
  await app.storage.delete("conta");
  await app.storage.delete("perfil");
}

// ---------- tocador ----------

/** Estado do que está tocando, compartilhado pelas partes da tela. */
const player = {
  state: null as PlaybackState | null,
  fetchedAt: 0,
  error: "" as string,
  views: new Set<() => void>(),
  ticks: new Set<() => void>(),
  pausedUntil: 0,
  timer: 0,
};

// Avança a barra de progresso entre uma consulta e outra.
setInterval(() => {
  for (const t of player.ticks) t();
}, 1000);

function redraw() {
  for (const v of player.views) v();
}

async function refreshPlayback() {
  if (Date.now() < player.pausedUntil) return;
  try {
    player.state = await client.request<PlaybackState>(
      "GET",
      "/me/player?additional_types=episode",
    );
    player.fetchedAt = Date.now();
    player.error = "";
  } catch (e) {
    if (e instanceof SpotifyError && e.status === 401) return void start();
    if (e instanceof SpotifyError && e.status === 429) player.pausedUntil = Date.now() + 30_000;
    player.error = errorText(e);
  }
  redraw();
}

/** Executa um comando e atualiza logo depois (o Spotify demora um pouco a refletir). */
async function command(run: () => Promise<unknown>) {
  try {
    await run();
    player.error = "";
  } catch (e) {
    if (e instanceof SpotifyError && e.status === 401) return void start();
    player.error = errorText(e);
    redraw();
    return;
  }
  redraw();
  setTimeout(() => void refreshPlayback(), 700);
}

const togglePlay = () =>
  command(async () => {
    const playing = player.state?.is_playing;
    await client.request("PUT", playing ? "/me/player/pause" : "/me/player/play");
    if (player.state) player.state.is_playing = !playing;
  });

/** Toca uma playlist; sem aparelho ativo, usa o primeiro disponível. */
async function playContext(uri: string) {
  await command(async () => {
    let device = "";
    if (!player.state?.device?.is_active) {
      const list = await client.request<{ devices: Device[] }>("GET", "/me/player/devices");
      device = list?.devices.find((d) => d.id && !d.is_restricted)?.id ?? "";
    }
    const query = device ? `?device_id=${encodeURIComponent(device)}` : "";
    await client.request("PUT", `/me/player/play${query}`, { context_uri: uri });
  });
}

function progressOf(state: PlaybackState): number {
  const base = state.progress_ms ?? 0;
  const elapsed = state.is_playing ? Date.now() - player.fetchedAt : 0;
  return Math.min(base + elapsed, state.item?.duration_ms ?? base);
}

/** O que está tocando, com os controles. `compact` = painel e quadro do Início. */
function playerView(mode: "page" | "panel" | "widget"): HTMLElement {
  const box = el("section", { class: `player ${mode}`, "aria-label": "Tocando agora" });
  let bar: HTMLElement | null = null;
  let time: HTMLElement | null = null;

  const draw = () => {
    const s = player.state;
    const item = s?.item;
    const coverSize = mode === "page" ? 112 : mode === "panel" ? 72 : 64;
    const disallows = s?.actions?.disallows ?? {};

    if (!s || !item) {
      fill(
        box,
        el(
          "div",
          { class: "row" },
          cover(null, coverSize),
          el(
            "div",
            { class: "info" },
            el("p", { class: "title" }, "Nada tocando"),
            el(
              "p",
              { class: "muted small" },
              s?.device
                ? `Em ${s.device.name}`
                : "Abra o Spotify num aparelho ou escolha uma playlist.",
            ),
          ),
        ),
        player.error && mode !== "widget" ? status(player.error, "error") : null,
      );
      bar = time = null;
      return;
    }

    const images = item.album?.images ?? item.images ?? item.show?.images;
    const subtitle = item.artists?.map((a) => a.name).join(", ") || item.show?.name || "";
    bar = el("div", { class: "bar-fill" });
    time = el("span", { class: "muted small" });

    fill(
      box,
      el(
        "div",
        { class: "row" },
        cover(pickImage(images, coverSize * 2), coverSize),
        el(
          "div",
          { class: "info" },
          el("p", { class: "title", title: item.name }, item.name),
          el("p", { class: "muted small ellipsis" }, subtitle),
          mode !== "widget"
            ? el("p", { class: "muted small ellipsis" }, `Em ${s.device.name}`)
            : null,
        ),
      ),
      mode !== "widget"
        ? el("div", { class: "progress" }, el("div", { class: "bar" }, bar), time)
        : null,
      el(
        "div",
        { class: "controls" },
        mode !== "widget" && !disallows.skipping_prev
          ? iconButton("prev", "Anterior", () =>
              command(() => client.request("POST", "/me/player/previous")),
            )
          : null,
        iconButton(
          s.is_playing ? "pause" : "play",
          s.is_playing ? "Pausar" : "Tocar",
          () => void togglePlay(),
          "main",
        ),
        !disallows.skipping_next
          ? iconButton("next", "Próxima", () =>
              command(() => client.request("POST", "/me/player/next")),
            )
          : null,
      ),
      mode === "page" && s.device.supports_volume !== false && s.device.volume_percent !== null
        ? el(
            "label",
            { class: "volume" },
            el("span", { class: "muted small" }, "Volume"),
            el("input", {
              type: "range",
              min: "0",
              max: "100",
              value: String(s.device.volume_percent),
              onchange: (e: Event) => {
                const v = (e.target as HTMLInputElement).value;
                void command(() => client.request("PUT", `/me/player/volume?volume_percent=${v}`));
              },
            }),
          )
        : null,
      player.error && mode !== "widget" ? status(player.error, "error") : null,
    );
    tick();
  };

  const tick = () => {
    const s = player.state;
    if (!s?.item || !bar || !time) return;
    const now = progressOf(s);
    bar.style.width = `${(now / Math.max(1, s.item.duration_ms)) * 100}%`;
    time.textContent = `${formatTime(now)} / ${formatTime(s.item.duration_ms)}`;
  };

  player.views.add(draw);
  player.ticks.add(tick);
  draw();
  return box;
}

/** Atualiza a cada poucos segundos enquanto o app está à vista. */
function startPolling(everyMs: number) {
  clearInterval(player.timer);
  void refreshPlayback();
  player.timer = window.setInterval(() => {
    if (document.visibilityState === "visible") void refreshPlayback();
  }, everyMs);
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && player.timer) void refreshPlayback();
});

// ---------- listas (tela cheia) ----------

function playlistRow(p: Playlist): HTMLElement {
  return el(
    "li",
    { class: "item" },
    cover(pickImage(p.images, 96), 48),
    el(
      "div",
      { class: "info" },
      el("p", { class: "ellipsis" }, p.name),
      p.owner?.display_name
        ? el("p", { class: "muted small ellipsis" }, p.owner.display_name)
        : null,
    ),
    el(
      "button",
      { type: "button", "aria-label": `Tocar ${p.name}`, onclick: () => void playContext(p.uri) },
      "Tocar",
    ),
  );
}

function playlistsSection(): HTMLElement {
  const list = el("ul", { class: "list" });
  const message = el("div");
  const heading = el("h2", {}, "Suas playlists");

  const show = (title: string, items: Playlist[], empty: string) => {
    heading.textContent = title;
    fill(message, items.length ? "" : status(empty));
    fill(list, ...items.map(playlistRow));
  };
  const load = async (title: string, run: () => Promise<Playlist[]>, empty: string) => {
    fill(message, status("Carregando…"));
    try {
      show(title, await run(), empty);
    } catch (e) {
      fill(message, status(errorText(e), "error"));
    }
  };
  const mine = () =>
    load(
      "Suas playlists",
      async () =>
        (await client.request<{ items: Playlist[] }>("GET", "/me/playlists?limit=50"))?.items ?? [],
      "Você ainda não tem playlists.",
    );
  const search = (q: string) =>
    load(
      `Playlists: “${q}”`,
      async () => {
        const params = new URLSearchParams({ q, type: "playlist", limit: "10" });
        const data = await client.request<{ playlists: { items: (Playlist | null)[] } }>(
          "GET",
          `/search?${params}`,
        );
        return (data?.playlists.items ?? []).filter((p): p is Playlist => Boolean(p));
      },
      "Nenhuma playlist encontrada.",
    );

  const input = el("input", {
    type: "search",
    placeholder: "Buscar playlists",
    "aria-label": "Buscar playlists",
  });
  const form = el(
    "form",
    {
      class: "search",
      onsubmit: (e: Event) => {
        e.preventDefault();
        const q = input.value.trim();
        if (q) void search(q);
        else void mine();
      },
    },
    input,
    el("button", { type: "submit" }, "Buscar"),
  );
  const chips = el(
    "div",
    { class: "chips", role: "group", "aria-label": "Sugestões para estudar" },
    el(
      "button",
      {
        type: "button",
        class: "chip",
        onclick: () => {
          input.value = "";
          void mine();
        },
      },
      "Minhas",
    ),
    ...STUDY_SEARCHES.map((q) =>
      el(
        "button",
        {
          type: "button",
          class: "chip",
          onclick: () => {
            input.value = q;
            void search(q);
          },
        },
        q,
      ),
    ),
  );

  void mine();
  return el(
    "section",
    { class: "stack" },
    el("h2", {}, "Música para estudar"),
    chips,
    form,
    heading,
    message,
    list,
  );
}

function devicesSection(): HTMLElement {
  const list = el("ul", { class: "list" });
  const message = el("div");
  const load = async () => {
    try {
      const data = await client.request<{ devices: Device[] }>("GET", "/me/player/devices");
      const devices = (data?.devices ?? []).filter((d) => d.id);
      fill(
        message,
        devices.length
          ? ""
          : status("Nenhum aparelho. Abra o Spotify no celular ou no computador."),
      );
      fill(
        list,
        ...devices.map((d) =>
          el(
            "li",
            { class: "item" },
            el(
              "div",
              { class: "info" },
              el("p", { class: "ellipsis" }, d.name),
              el("p", { class: "muted small" }, d.is_active ? "Tocando aqui" : d.type),
            ),
            d.is_active || d.is_restricted
              ? null
              : el(
                  "button",
                  {
                    type: "button",
                    onclick: () =>
                      void command(async () => {
                        await client.request("PUT", "/me/player", {
                          device_ids: [d.id],
                          play: true,
                        });
                        setTimeout(() => void load(), 900);
                      }),
                  },
                  "Tocar aqui",
                ),
          ),
        ),
      );
    } catch (e) {
      fill(message, status(errorText(e), "error"));
    }
  };
  void load();
  return el(
    "section",
    { class: "stack" },
    el(
      "div",
      { class: "heading-row" },
      el("h2", {}, "Aparelhos"),
      el("button", { type: "button", class: "link", onclick: () => void load() }, "Atualizar"),
    ),
    message,
    list,
  );
}

// ---------- telas ----------

async function setupSteps(): Promise<HTMLElement> {
  const redirect = await app.auth.redirectUri();
  const native = redirect.startsWith("com.estudarella.app:");
  return el(
    "ol",
    { class: "steps" },
    el(
      "li",
      {},
      "Entre em developer.spotify.com/dashboard e crie um app (a conta dona do app precisa ter Premium).",
    ),
    el(
      "li",
      {},
      "Em “Redirect URIs”, cadastre: ",
      el("code", {}, redirect),
      native ? "" : " e, para o app no celular, ",
      native ? "" : el("code", {}, "com.estudarella.app://oauth"),
    ),
    el("li", {}, "Marque “Web API” e salve."),
    el(
      "li",
      {},
      "Em “User Management”, adicione o e-mail da conta Spotify de quem vai usar (até 5 pessoas).",
    ),
    el("li", {}, "Copie o Client ID e cole abaixo."),
  );
}

function clientIdForm(current: string, after: () => void): HTMLElement {
  const input = el("input", {
    value: current,
    placeholder: "Client ID",
    "aria-label": "Client ID do Spotify",
    autocomplete: "off",
    spellcheck: false,
  });
  return el(
    "form",
    {
      class: "search",
      onsubmit: async (e: Event) => {
        e.preventDefault();
        const value = input.value.trim();
        if (value && !/^[0-9a-f]{32}$/i.test(value)) {
          void app.ui.toast("O Client ID tem 32 letras e números.");
          return;
        }
        await app.storage.set("clientId", value);
        await disconnect();
        after();
      },
    },
    input,
    el("button", { type: "submit" }, "Salvar"),
  );
}

async function showConnect(mode: "page" | "panel" | "widget") {
  const id = await clientId();
  if (mode !== "page") {
    fill(
      root,
      el(
        "div",
        { class: "stack" },
        el("p", {}, "Conecte sua conta do Spotify para controlar a música enquanto estuda."),
        el(
          "button",
          { type: "button", class: "primary", onclick: () => void app.ui.openPage() },
          "Conectar",
        ),
      ),
    );
    return;
  }
  const message = el("div");
  const button = el(
    "button",
    {
      type: "button",
      class: "primary",
      onclick: async () => {
        button.disabled = true;
        fill(message, status("Esperando o login no Spotify…"));
        try {
          if (await connect()) return void start();
          fill(message);
        } catch (e) {
          fill(message, status(errorText(e), "error"));
        } finally {
          button.disabled = false;
        }
      },
    },
    "Conectar ao Spotify",
  );
  fill(
    root,
    el("h1", {}, "Spotify"),
    el(
      "p",
      {},
      "Veja o que está tocando, pause, pule e escolha playlists para estudar sem sair do Estudarella.",
    ),
    ...(id
      ? [button, message]
      : [
          el("p", { class: "muted" }, "Antes, é preciso um Client ID do Spotify (uma vez só):"),
          await setupSteps(),
          clientIdForm("", () => void start()),
        ]),
    el(
      "p",
      { class: "muted small" },
      "O login é feito na página do próprio Spotify. A conexão fica guardada só neste aparelho; o Estudarella não vê sua senha.",
    ),
  );
}

async function profileName(): Promise<string> {
  const cached = await app.storage.get<string>("perfil");
  if (cached) return cached;
  const me = await client.request<{ display_name?: string; id: string }>("GET", "/me");
  const name = me?.display_name || me?.id || "";
  if (name) await app.storage.set("perfil", name);
  return name;
}

function showPage() {
  const who = el("p", { class: "muted small" });
  void profileName()
    .then((n) => (who.textContent = n ? `Conectado como ${n}` : "Conectado"))
    .catch(() => (who.textContent = "Conectado"));
  fill(
    root,
    el(
      "div",
      { class: "heading-row" },
      el("h1", {}, "Spotify"),
      el(
        "button",
        {
          type: "button",
          class: "link",
          onclick: async () => {
            await disconnect();
            void start();
          },
        },
        "Desconectar",
      ),
    ),
    who,
    playerView("page"),
    playlistsSection(),
    devicesSection(),
  );
  startPolling(5000);
}

async function showSettings() {
  const id = (await app.storage.get<string>("clientId")) ?? "";
  const isConnected = await connected();
  fill(
    root,
    el("h1", {}, "Spotify"),
    el("h2", {}, "Client ID"),
    el(
      "p",
      { class: "muted small" },
      BUILTIN_CLIENT_ID
        ? "O plugin já vem com um Client ID. Preencha só se quiser usar o seu próprio app do Spotify."
        : "Para conectar, o plugin precisa do Client ID de um app seu no Spotify:",
    ),
    await setupSteps(),
    clientIdForm(id, () => {
      void app.ui.toast("Client ID salvo.");
      void showSettings();
    }),
    el("h2", {}, "Conexão"),
    el("p", {}, isConnected ? "Conectado." : "Não conectado."),
    isConnected
      ? el(
          "button",
          {
            type: "button",
            onclick: async () => {
              await disconnect();
              void showSettings();
            },
          },
          "Desconectar",
        )
      : null,
    el(
      "p",
      { class: "muted small" },
      "Para tirar o acesso de vez, remova o app em spotify.com › Conta › Apps.",
    ),
  );
}

let started = false;
async function start() {
  const context = app.context ?? (await app.ready());
  // Tela nova: para a consulta e esquece as partes da tela anterior.
  clearInterval(player.timer);
  player.timer = 0;
  player.views.clear();
  player.ticks.clear();
  if (!started) {
    started = true;
    root.classList.add(context.surface);
  }
  if (context.surface === "settings") return showSettings();
  const mode =
    context.surface === "widget" ? "widget" : context.surface === "panel" ? "panel" : "page";
  if (!(await connected())) return showConnect(mode);
  if (mode === "page") return showPage();
  fill(
    root,
    playerView(mode),
    mode === "panel"
      ? el(
          "button",
          { type: "button", onclick: () => void app.ui.openPage() },
          "Playlists e aparelhos",
        )
      : null,
  );
  startPolling(mode === "widget" ? 15_000 : 5000);
}

void (async () => {
  await app.ready();
  try {
    await start();
  } catch (e) {
    const forbidden = e instanceof PluginError && e.code === "forbidden";
    fill(
      root,
      status(
        forbidden ? "Ative as permissões do plugin em Ajustes › Plugins." : errorText(e),
        "error",
      ),
    );
  }
})();
