import { app, PluginError } from "@estudarella/plugin-sdk";
import { lookup, SAVED_MAX, SUGGESTIONS, soundCloudLink } from "./lib";

/*
 * SoundCloud sem login: o plugin só escolhe o que tocar. Quem toca é o player do app (barra
 * embaixo, com o player oficial do SoundCloud), que continua tocando ao trocar de tela.
 */

const root = document.getElementById("app") as HTMLElement;

interface Saved {
  /** O que o player toca (endereço da API, quando o oEmbed devolve; senão o próprio link). */
  url: string;
  link: string;
  title: string;
  author: string;
  thumbnail: string | null;
}

type PlayerState = Awaited<ReturnType<typeof app.player.getState>>;

// ---------- elementos ----------

type Child = Node | string | null | undefined | false;

/** Cria um elemento. Textos entram sempre como texto (nunca HTML de fora). */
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
  fill(node, ...children);
  return node;
}

function fill(node: Element, ...children: Child[]) {
  node.replaceChildren(...children.filter((c): c is Node | string => Boolean(c)));
}

const ICONS = {
  play: "M8 5v14l11-7z",
  pause: "M6 5h4v14H6zm8 0h4v14h-4z",
  next: "M6 6l8.5 6L6 18zm10 0h2v12h-2z",
  stop: "M6 6h12v12H6z",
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

// Capas: o plugin só mostra imagens locais, então baixa e mostra como blob.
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

const status = (text: string, kind: "info" | "error" = "info") =>
  el("p", { class: `status ${kind}`, role: kind === "error" ? "alert" : "status" }, text);

const errorText = (e: unknown) => (e instanceof Error ? e.message : "Algo deu errado.");

// ---------- tocar ----------

async function play(url: string, title: string) {
  try {
    await app.player.play(url, title);
    void refresh();
  } catch (e) {
    void app.ui.toast(errorText(e));
  }
}

async function control(action: "toggle" | "next" | "stop") {
  await app.player.control(action);
  setTimeout(() => void refresh(), 400);
}

// ---------- tocando agora ----------

let state: PlayerState | null = null;
const views = new Set<() => void>();

async function refresh() {
  try {
    state = await app.player.getState();
  } catch {
    state = null;
  }
  for (const v of views) v();
}

function nowPlaying(compact: boolean): HTMLElement {
  const box = el("section", { class: "now", "aria-label": "Tocando agora" });
  const draw = () => {
    if (!state?.source) {
      box.hidden = true;
      return;
    }
    box.hidden = false;
    const title = state.track?.title ?? state.source.title ?? "Carregando…";
    fill(
      box,
      el(
        "div",
        { class: "info" },
        el("p", { class: "label muted small" }, state.playing ? "Tocando agora" : "No player"),
        el("p", { class: "title", title }, title),
        state.track?.artist ? el("p", { class: "muted small ellipsis" }, state.track.artist) : null,
        state.error && !compact ? el("p", { class: "status error" }, state.error) : null,
      ),
      el(
        "div",
        { class: "controls" },
        iconButton(
          state.playing ? "pause" : "play",
          state.playing ? "Pausar" : "Tocar",
          () => void control("toggle"),
          "main",
        ),
        iconButton("next", "Próxima", () => void control("next")),
        compact ? null : iconButton("stop", "Parar e fechar o player", () => void control("stop")),
      ),
    );
  };
  views.add(draw);
  draw();
  return box;
}

/** Acompanha o player enquanto o app está à vista. */
function startPolling() {
  void refresh();
  setInterval(() => {
    if (document.visibilityState === "visible") void refresh();
  }, 2000);
}

// ---------- listas ----------

function row(o: {
  title: string;
  subtitle: string;
  thumbnail: string | null;
  onPlay: () => void;
  onRemove?: () => void;
}): HTMLElement {
  return el(
    "li",
    { class: "item" },
    cover(o.thumbnail, 44),
    el(
      "div",
      { class: "info" },
      el("p", { class: "ellipsis" }, o.title),
      o.subtitle ? el("p", { class: "muted small ellipsis" }, o.subtitle) : null,
    ),
    el("button", { type: "button", "aria-label": `Tocar ${o.title}`, onclick: o.onPlay }, "Tocar"),
    o.onRemove
      ? el(
          "button",
          {
            type: "button",
            class: "link",
            "aria-label": `Remover ${o.title}`,
            onclick: o.onRemove,
          },
          "Remover",
        )
      : null,
  );
}

function suggestions(): HTMLElement {
  return el(
    "section",
    { class: "stack" },
    el("h2", {}, "Para estudar"),
    el(
      "ul",
      { class: "list" },
      ...SUGGESTIONS.map((s) =>
        row({
          title: s.title,
          subtitle: s.description,
          thumbnail: null,
          onPlay: () => void play(s.url, s.title),
        }),
      ),
    ),
  );
}

async function loadSaved(): Promise<Saved[]> {
  return (await app.storage.get<Saved[]>("links")) ?? [];
}

function savedSection(withForm: boolean): HTMLElement {
  const list = el("ul", { class: "list" });
  const message = el("div");
  const section = el("section", { class: "stack" }, el("h2", {}, "Seus links"));

  const draw = async () => {
    const saved = await loadSaved();
    fill(
      message,
      saved.length || !withForm
        ? null
        : status("Cole o link de uma música, playlist ou perfil do SoundCloud para guardar aqui."),
    );
    section.hidden = !withForm && saved.length === 0;
    fill(
      list,
      ...saved.map((s) =>
        row({
          title: s.title,
          subtitle: s.author,
          thumbnail: s.thumbnail,
          onPlay: () => void play(s.url, s.title),
          onRemove: async () => {
            await app.storage.set(
              "links",
              (await loadSaved()).filter((x) => x.url !== s.url),
            );
            void draw();
          },
        }),
      ),
    );
  };

  if (withForm) {
    const input = el("input", {
      // Texto (não "url"): o compartilhar do celular manda "Ouça … https://…".
      type: "text",
      inputMode: "url",
      placeholder: "https://soundcloud.com/…",
      "aria-label": "Link do SoundCloud",
    });
    const button = el("button", { type: "submit" }, "Adicionar");
    const form = el(
      "form",
      {
        class: "search",
        onsubmit: async (e: Event) => {
          e.preventDefault();
          const link = soundCloudLink(input.value);
          if (!link) {
            fill(message, status("Esse não é um link do SoundCloud.", "error"));
            return;
          }
          button.disabled = true;
          fill(message, status("Conferindo o link…"));
          const info = await lookup(link);
          button.disabled = false;
          if (!info) {
            fill(
              message,
              status(
                "Não achei esse link no SoundCloud (ou ele é privado). Confira e tente de novo.",
                "error",
              ),
            );
            return;
          }
          const item: Saved = {
            url: info.apiUrl ?? link,
            link,
            title: info.title,
            author: info.author,
            thumbnail: info.thumbnail,
          };
          const saved = (await loadSaved()).filter((x) => x.url !== item.url);
          await app.storage.set("links", [item, ...saved].slice(0, SAVED_MAX));
          input.value = "";
          void draw();
          void play(item.url, item.title);
        },
      },
      input,
      button,
    );
    section.append(form);
  }
  section.append(message, list);
  void draw();
  return section;
}

// ---------- telas ----------

function showPage() {
  fill(
    root,
    el("h1", {}, "SoundCloud"),
    el(
      "p",
      { class: "muted" },
      "Toca no player do app, embaixo da tela: a música continua enquanto você estuda as notas.",
    ),
    nowPlaying(false),
    suggestions(),
    savedSection(true),
    el(
      "p",
      { class: "muted small" },
      "Sem login e sem conta. Algumas músicas só tocam no próprio SoundCloud; nesse caso, o player avisa.",
    ),
  );
  startPolling();
}

function showPanel() {
  fill(root, nowPlaying(false), suggestions(), savedSection(false));
  startPolling();
}

function showWidget() {
  const first = SUGGESTIONS[0] as (typeof SUGGESTIONS)[number];
  const idle = el(
    "div",
    { class: "idle" },
    el("p", { class: "small" }, "Música para estudar"),
    el(
      "button",
      { type: "button", class: "primary", onclick: () => void play(first.url, first.title) },
      `Tocar ${first.title}`,
    ),
  );
  views.add(() => {
    idle.hidden = Boolean(state?.source);
  });
  fill(root, nowPlaying(true), idle);
  startPolling();
}

void (async () => {
  const context = await app.ready();
  root.classList.add(context.surface);
  try {
    if (context.surface === "widget") showWidget();
    else if (context.surface === "panel") showPanel();
    else showPage();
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
