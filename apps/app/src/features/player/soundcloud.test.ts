import { describe, expect, it } from "vitest";
import { normalizeSoundCloudUrl, parseWidgetMessage, trackOf, widgetSrc } from "./soundcloud";

describe("normalizeSoundCloudUrl", () => {
  it("aceita perfil, música e playlist (também do celular e com parâmetros)", () => {
    expect(normalizeSoundCloudUrl("https://soundcloud.com/lofi_girl")).toBe(
      "https://soundcloud.com/lofi_girl",
    );
    expect(
      normalizeSoundCloudUrl("https://m.soundcloud.com/dkoops/sets/lofi?si=abc&utm_source=x"),
    ).toBe("https://soundcloud.com/dkoops/sets/lofi");
    expect(normalizeSoundCloudUrl(" https://soundcloud.com/liamhiggo/piano-1/ ")).toBe(
      "https://soundcloud.com/liamhiggo/piano-1",
    );
    expect(normalizeSoundCloudUrl("https://api.soundcloud.com/playlists/911561164")).toBe(
      "https://api.soundcloud.com/playlists/911561164",
    );
  });

  it("recusa outros sites, http e caminhos estranhos", () => {
    expect(normalizeSoundCloudUrl("https://soundcloud.com.ladrao.site/x")).toBeNull();
    expect(normalizeSoundCloudUrl("http://soundcloud.com/lofi_girl")).toBeNull();
    expect(normalizeSoundCloudUrl("https://soundcloud.com/a/b/c/d")).toBeNull();
    expect(normalizeSoundCloudUrl("javascript:alert(1)")).toBeNull();
    expect(normalizeSoundCloudUrl("https://on.soundcloud.com/abc")).toBeNull();
  });
});

describe("player", () => {
  it("monta o endereço do player oficial", () => {
    const src = new URL(widgetSrc("https://soundcloud.com/lofi_girl"));
    expect(src.origin).toBe("https://w.soundcloud.com");
    expect(src.searchParams.get("url")).toBe("https://soundcloud.com/lofi_girl");
    expect(src.searchParams.get("auto_play")).toBe("true");
  });

  it("lê as mensagens e a música atual", () => {
    expect(parseWidgetMessage('{"method":"play","value":null}')).toEqual({
      method: "play",
      value: null,
    });
    expect(parseWidgetMessage("lixo")).toBeNull();
    expect(parseWidgetMessage({ method: "play" })).toBeNull();
    expect(
      trackOf({
        title: "Snowfall",
        user: { username: "Lofi Girl" },
        permalink_url: "https://soundcloud.com/x/y",
      }),
    ).toEqual({
      title: "Snowfall",
      artist: "Lofi Girl",
      url: "https://soundcloud.com/x/y",
      artwork: null,
    });
  });
});
