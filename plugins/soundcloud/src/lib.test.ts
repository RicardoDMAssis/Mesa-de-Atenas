import { describe, expect, it, vi } from "vitest";
import { lookup, soundCloudLink } from "./lib";

describe("soundCloudLink", () => {
  it("aceita links do SoundCloud, inclusive o texto do compartilhar do celular", () => {
    expect(soundCloudLink("https://soundcloud.com/lofi_girl/")).toBe(
      "https://soundcloud.com/lofi_girl",
    );
    expect(
      soundCloudLink("Ouça LoFi no #SoundCloud https://m.soundcloud.com/dkoops/sets/lofi"),
    ).toBe("https://soundcloud.com/dkoops/sets/lofi");
    expect(soundCloudLink("https://on.soundcloud.com/AbC123")).toBe(
      "https://on.soundcloud.com/AbC123",
    );
  });

  it("recusa outros sites", () => {
    expect(soundCloudLink("https://youtube.com/watch?v=1")).toBeNull();
    expect(soundCloudLink("https://soundcloud.com.ladrao.site/x")).toBeNull();
    expect(soundCloudLink("lofi")).toBeNull();
  });
});

describe("lookup", () => {
  it("lê título, autor e capa do oEmbed", async () => {
    const fetcher = vi.fn(async () =>
      Response.json({
        title: "LoFi by DKooPS",
        author_name: "DKooPS",
        thumbnail_url: "https://i1.sndcdn.com/a-t500x500.jpg",
        html: '<iframe src="https://w.soundcloud.com/player/?visual=true&url=https%3A%2F%2Fapi.soundcloud.com%2Fplaylists%2F2234404943&show_artwork=true"></iframe>',
      }),
    );
    expect(await lookup("https://soundcloud.com/dkoops/sets/lofi", fetcher)).toEqual({
      title: "LoFi by DKooPS",
      author: "DKooPS",
      thumbnail: "https://i1.sndcdn.com/a-t500x500.jpg",
      apiUrl: "https://api.soundcloud.com/playlists/2234404943",
    });
  });

  it("link inexistente ou sem internet: null", async () => {
    expect(
      await lookup(
        "x",
        vi.fn(async () => new Response("", { status: 404 })),
      ),
    ).toBeNull();
    expect(
      await lookup(
        "x",
        vi.fn(async () => {
          throw new TypeError("offline");
        }),
      ),
    ).toBeNull();
  });
});
