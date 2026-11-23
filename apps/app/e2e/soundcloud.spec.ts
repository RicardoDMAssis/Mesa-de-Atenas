import { expect, test } from "@playwright/test";

/*
 * Plugin "SoundCloud" e o player do app. O player oficial (w.soundcloud.com) é simulado com o
 * mesmo protocolo de mensagens ({"method","value"} em JSON); o oEmbed também.
 */

const FAKE_WIDGET = `<!doctype html><body><p id="url"></p><script>
  const params = new URLSearchParams(location.search);
  const url = params.get("url");
  document.getElementById("url").textContent = url;
  const artist = url.includes("lofi_girl") ? "Lofi Girl" : url.includes("playlists/2234404943") ? "DKooPS" : "Outro";
  const tracks = ["Faixa 1", "Faixa 2", "Faixa 3"];
  let i = 0;
  const listeners = new Set();
  const emit = (method, value = null) => parent.postMessage(JSON.stringify({ method, value }), "*");
  const event = (name) => { if (listeners.has(name)) emit(name); };
  let playing = false;
  addEventListener("message", (e) => {
    const { method, value } = JSON.parse(e.data);
    if (method === "addEventListener") listeners.add(value);
    if (method === "getCurrentSound") emit("getCurrentSound", { title: tracks[i], user: { username: artist }, permalink_url: "https://soundcloud.com/x/" + i, artwork_url: null });
    if (method === "toggle") { playing = !playing; event(playing ? "play" : "pause"); }
    if (method === "next") { i = (i + 1) % tracks.length; playing = true; event("play"); }
  });
  emit("ready");
  if (params.get("auto_play") === "true") setTimeout(() => { playing = true; event("play"); }, 100);
</script></body>`;

test("SoundCloud: toca sem login, continua ao trocar de tela e guarda links", async ({
  page,
  context,
}) => {
  await context.route("https://w.soundcloud.com/player/**", (route) =>
    route.fulfill({ contentType: "text/html", body: FAKE_WIDGET }),
  );
  await context.route("https://soundcloud.com/oembed**", (route) => {
    const url = new URL(route.request().url()).searchParams.get("url") ?? "";
    if (!url.includes("dkoops")) return route.fulfill({ status: 404, body: "" });
    return route.fulfill({
      headers: { "access-control-allow-origin": "*" },
      json: {
        title: "LoFi by DKooPS",
        author_name: "DKooPS",
        thumbnail_url: "https://i1.sndcdn.com/capa-t500x500.jpg",
        html: '<iframe src="https://w.soundcloud.com/player/?visual=true&url=https%3A%2F%2Fapi.soundcloud.com%2Fplaylists%2F2234404943&show_artwork=true"></iframe>',
      },
    });
  });
  await context.route("https://i1.sndcdn.com/**", (route) =>
    route.fulfill({ status: 404, headers: { "access-control-allow-origin": "*" }, body: "" }),
  );

  await page.goto("/plugins");
  await page.getByRole("switch", { name: "Ativar SoundCloud" }).click();
  await expect(page.getByText("Tocar músicas do SoundCloud no player do app")).toBeVisible();
  await page.getByRole("button", { name: "Permitir e ativar" }).click();
  await page.goto("/plugins/soundcloud");

  const plugin = page.frameLocator('iframe[title="SoundCloud"]');
  const player = page.getByRole("region", { name: "Player de música" });
  await expect(player).toHaveCount(0);

  // Sugestão: toca na hora, sem login.
  await plugin.getByRole("button", { name: "Tocar Lofi Girl" }).click();
  await expect(player.getByText("Faixa 1")).toBeVisible();
  await expect(player.getByText(/Lofi Girl/)).toBeVisible();
  await expect(player.getByRole("button", { name: "Pausar" })).toBeVisible();
  // O plugin também vê o que está tocando.
  await expect(plugin.getByText("Tocando agora")).toBeVisible();

  // Trocar de tela não para a música: o mesmo player continua montado.
  const widget = page.locator('iframe[title="Player do SoundCloud"]');
  await widget.evaluate((f) => {
    (f as HTMLIFrameElement & { marca?: number }).marca = 42;
  });
  await page.getByRole("link", { name: "Notas" }).filter({ visible: true }).first().click();
  await expect(page).toHaveURL(/\/notas/);
  await expect(player.getByText("Faixa 1")).toBeVisible();
  expect(await widget.evaluate((f) => (f as HTMLIFrameElement & { marca?: number }).marca)).toBe(
    42,
  );

  // Controles da barra.
  await player.getByRole("button", { name: "Pausar" }).click();
  await expect(player.getByRole("button", { name: "Tocar" })).toBeVisible();
  await player.getByRole("button", { name: "Próxima" }).click();
  await expect(player.getByText("Faixa 2")).toBeVisible();
  await expect(player.getByRole("button", { name: "Pausar" })).toBeVisible();

  // Mostrar o player oficial (créditos do SoundCloud).
  await player.getByRole("button", { name: "Mostrar o player" }).click();
  await expect(widget).toBeVisible();
  await player.getByRole("button", { name: "Esconder o player" }).click();

  // Link colado do "compartilhar" do celular: confere pelo oEmbed, guarda e toca.
  await page.goBack();
  await plugin.getByLabel("Link do SoundCloud").fill("https://youtube.com/watch?v=1");
  await plugin.getByRole("button", { name: "Adicionar" }).click();
  await expect(plugin.getByText("Esse não é um link do SoundCloud.")).toBeVisible();
  await plugin
    .getByLabel("Link do SoundCloud")
    .fill("Ouça LoFi no #SoundCloud https://m.soundcloud.com/dkoops/sets/lofi");
  await plugin.getByRole("button", { name: "Adicionar" }).click();
  await expect(plugin.getByRole("button", { name: "Tocar LoFi by DKooPS" })).toBeVisible();
  await expect(player.getByText(/DKooPS/)).toBeVisible();
  await expect(widget.contentFrame().locator("#url")).toHaveText(
    "https://api.soundcloud.com/playlists/2234404943",
  );

  // Link que não existe.
  await plugin.getByLabel("Link do SoundCloud").fill("https://soundcloud.com/nao/existe");
  await plugin.getByRole("button", { name: "Adicionar" }).click();
  await expect(plugin.getByText(/Não achei esse link/)).toBeVisible();

  // O link guardado continua depois de recarregar; remover tira da lista.
  await page.reload();
  await expect(plugin.getByRole("button", { name: "Tocar LoFi by DKooPS" })).toBeVisible();
  await plugin.getByRole("button", { name: "Remover LoFi by DKooPS" }).click();
  await expect(plugin.getByRole("button", { name: "Tocar LoFi by DKooPS" })).toHaveCount(0);

  // Fechar o player.
  await plugin.getByRole("button", { name: "Tocar Chillhop Music" }).click();
  await expect(player).toBeVisible();
  await player.getByRole("button", { name: "Fechar o player" }).click();
  await expect(player).toHaveCount(0);
});
