import { describe, expect, it } from "vitest";
import { checkAuthorizeUrl, matchesCallback } from "./oauth";

const REDIRECT = "https://app.exemplo/oauth.html";
const NETWORK = ["https://accounts.spotify.com"];
const login = (params: Record<string, string>, base = "https://accounts.spotify.com/authorize") =>
  `${base}?${new URLSearchParams(params)}`;
const STATE = "abcdefghijklmnop1234";

describe("checkAuthorizeUrl", () => {
  it("aceita login de uma origem do manifesto, com state e redirect_uri do app", () => {
    const { state } = checkAuthorizeUrl(
      login({ redirect_uri: REDIRECT, state: STATE }),
      NETWORK,
      REDIRECT,
    );
    expect(state).toBe(STATE);
  });

  it("recusa origem fora de network, http, redirect diferente e state curto", () => {
    const ok = { redirect_uri: REDIRECT, state: STATE };
    expect(() => checkAuthorizeUrl(login(ok, "https://outro.site/a"), NETWORK, REDIRECT)).toThrow(
      /network/,
    );
    expect(() =>
      checkAuthorizeUrl(login(ok, "http://accounts.spotify.com/authorize"), NETWORK, REDIRECT),
    ).toThrow(/https/);
    expect(() =>
      checkAuthorizeUrl(
        login({ ...ok, redirect_uri: "https://ladrao.site/cb" }),
        NETWORK,
        REDIRECT,
      ),
    ).toThrow(/redirect_uri/);
    expect(() => checkAuthorizeUrl(login({ ...ok, state: "curto" }), NETWORK, REDIRECT)).toThrow(
      /state/,
    );
  });
});

describe("matchesCallback", () => {
  it("só aceita a volta com o mesmo endereço e o mesmo state", () => {
    expect(matchesCallback(`${REDIRECT}?code=x&state=${STATE}`, REDIRECT, STATE)).toBe(true);
    expect(matchesCallback(`${REDIRECT}?code=x&state=outro`, REDIRECT, STATE)).toBe(false);
    expect(matchesCallback(`https://outro.site/oauth.html?state=${STATE}`, REDIRECT, STATE)).toBe(
      false,
    );
    expect(
      matchesCallback(
        `com.estudarella.app://oauth?code=x&state=${STATE}`,
        "com.estudarella.app://oauth",
        STATE,
      ),
    ).toBe(true);
  });
});
