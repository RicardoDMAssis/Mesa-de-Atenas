import { expect, type Route, test } from "@playwright/test";

/*
 * Plugin "Spotify": login OAuth pelo app (janela própria, volta por oauth.html) e controle da
 * música pela Web API. O Spotify é simulado: login, token e API respondem daqui.
 */

const CLIENT_ID = "0123456789abcdef0123456789abcdef";
const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, content-type",
  "access-control-allow-methods": "GET, POST, PUT, OPTIONS",
};
// PNG de 1×1 pixel, para as capas.
const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

const track = (name: string) => ({
  is_playing: true,
  progress_ms: 30_000,
  currently_playing_type: "track",
  device: {
    id: "d1",
    name: "Celular da Ana",
    type: "Smartphone",
    is_active: true,
    is_restricted: false,
    supports_volume: true,
    volume_percent: 60,
  },
  item: {
    name,
    duration_ms: 300_000,
    artists: [{ name: "Debussy" }],
    album: { images: [{ url: "https://i.scdn.co/image/capa", width: 300 }] },
  },
  actions: { disallows: {} },
});

test("Spotify: conecta pelo login do Spotify, mostra o que toca e controla", async ({
  page,
  context,
}) => {
  const calls: string[] = [];
  let premium = true;
  let state = track("Clair de Lune");

  await context.route("https://accounts.spotify.com/**", async (route: Route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/authorize") {
      expect(url.searchParams.get("client_id")).toBe(CLIENT_ID);
      expect(url.searchParams.get("code_challenge_method")).toBe("S256");
      const back = new URL(url.searchParams.get("redirect_uri") ?? "");
      back.searchParams.set("code", "codigo-1");
      back.searchParams.set("state", url.searchParams.get("state") ?? "");
      return route.fulfill({ status: 302, headers: { location: back.href } });
    }
    const body = new URLSearchParams(route.request().postData() ?? "");
    expect(body.get("grant_type")).toBe("authorization_code");
    expect(body.get("code")).toBe("codigo-1");
    expect(body.get("code_verifier")?.length).toBeGreaterThanOrEqual(43);
    return route.fulfill({
      headers: CORS,
      json: { access_token: "tk", refresh_token: "rf", expires_in: 3600 },
    });
  });

  await context.route("https://api.spotify.com/**", async (route: Route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    const url = new URL(req.url());
    const path = url.pathname.replace("/v1", "");
    calls.push(`${req.method()} ${path}${req.postData() ? ` ${req.postData()}` : ""}`);
    expect(req.headers().authorization).toBe("Bearer tk");
    const json = (data: unknown) => route.fulfill({ headers: CORS, json: data });
    if (path === "/me") return json({ id: "ana", display_name: "Ana" });
    if (path === "/me/player" && req.method() === "GET") return json(state);
    if (path === "/me/playlists") {
      return json({
        items: [{ id: "p1", name: "Estudo", uri: "spotify:playlist:p1", images: null }],
      });
    }
    if (path === "/search") {
      expect(url.searchParams.get("limit")).toBe("10");
      return json({
        playlists: {
          items: [
            null,
            { id: "p2", name: "Lo-fi para estudar", uri: "spotify:playlist:p2", images: [] },
          ],
        },
      });
    }
    if (path === "/me/player/devices") return json({ devices: [state.device] });
    if (!premium) {
      return route.fulfill({
        status: 403,
        headers: CORS,
        json: { error: { status: 403, message: "Premium required", reason: "PREMIUM_REQUIRED" } },
      });
    }
    if (path === "/me/player/pause") state = { ...state, is_playing: false };
    if (path === "/me/player/next") state = track("Rêverie");
    return route.fulfill({ status: 204, headers: CORS });
  });

  await context.route("https://i.scdn.co/**", (route) =>
    route.fulfill({ headers: { ...CORS, "content-type": "image/png" }, body: PIXEL }),
  );

  // Ativar: a permissão nova aparece em linguagem de usuário.
  await page.goto("/plugins");
  await page.getByRole("switch", { name: "Ativar Spotify" }).click();
  await expect(page.getByText(/Entrar na sua conta de um serviço de fora/)).toBeVisible();
  await page.getByRole("button", { name: "Permitir e ativar" }).click();
  await page.goto("/plugins/spotify");

  const plugin = page.frameLocator('iframe[title="Spotify"]');
  // Sem Client ID: o passo a passo mostra o endereço de volta deste app.
  await expect(plugin.getByText(/oauth\.html/)).toBeVisible();
  await plugin.getByLabel("Client ID do Spotify").fill(CLIENT_ID);
  await plugin.getByRole("button", { name: "Salvar" }).click();

  await plugin.getByRole("button", { name: "Conectar ao Spotify" }).click();
  const dialog = page.getByRole("dialog", { name: "Entrar em outro serviço" });
  await expect(dialog).toContainText("accounts.spotify.com");
  await expect(dialog).toContainText("não vê a sua senha");
  const popup = page.waitForEvent("popup");
  await dialog.getByRole("button", { name: "Continuar" }).click();
  await popup;
  await expect(dialog).toBeHidden();

  // Conectado: o que está tocando, a conta e as playlists.
  await expect(plugin.getByText("Clair de Lune")).toBeVisible();
  await expect(plugin.getByText("Debussy")).toBeVisible();
  await expect(plugin.getByText("Conectado como Ana")).toBeVisible();
  await expect(plugin.getByText("Estudo", { exact: true })).toBeVisible();
  await expect(plugin.locator(".player img")).toBeVisible(); // capa baixada como blob

  await plugin.getByRole("button", { name: "Pausar" }).click();
  await expect(plugin.getByRole("button", { name: "Tocar", exact: true })).toBeVisible();
  await expect(plugin.getByRole("button", { name: "Tocar Estudo" })).toBeVisible();
  await plugin.getByRole("button", { name: "Próxima" }).click();
  await expect(plugin.getByText("Rêverie")).toBeVisible();

  // Sugestão para estudar: busca e toca uma playlist.
  await plugin.getByRole("button", { name: "lo-fi" }).click();
  await expect(plugin.getByText("Lo-fi para estudar")).toBeVisible();
  await plugin.getByRole("button", { name: "Tocar Lo-fi para estudar" }).click();
  await expect
    .poll(() => calls.find((c) => c.startsWith("PUT /me/player/play")))
    .toContain('"context_uri":"spotify:playlist:p2"');

  // Conta grátis: o controle é recusado com explicação.
  premium = false;
  await plugin.getByRole("button", { name: "Próxima" }).click();
  await expect(plugin.getByText(/precisa do Spotify Premium/)).toBeVisible();

  // Desconectar volta para a tela de conexão.
  await plugin.getByRole("button", { name: "Desconectar" }).click();
  await expect(plugin.getByRole("button", { name: "Conectar ao Spotify" })).toBeVisible();
});

test("Spotify: desistir do login não conecta", async ({ page }) => {
  await page.goto("/plugins");
  await page.getByRole("switch", { name: "Ativar Spotify" }).click();
  await page.getByRole("button", { name: "Permitir e ativar" }).click();
  await page.goto("/plugins/spotify");
  const plugin = page.frameLocator('iframe[title="Spotify"]');
  await plugin.getByLabel("Client ID do Spotify").fill(CLIENT_ID);
  await plugin.getByRole("button", { name: "Salvar" }).click();
  await plugin.getByRole("button", { name: "Conectar ao Spotify" }).click();
  await page
    .getByRole("dialog", { name: "Entrar em outro serviço" })
    .getByRole("button", { name: "Cancelar" })
    .click();
  await expect(plugin.getByRole("button", { name: "Conectar ao Spotify" })).toBeEnabled();
  await expect(plugin.getByText("Clair de Lune")).toHaveCount(0);
});
