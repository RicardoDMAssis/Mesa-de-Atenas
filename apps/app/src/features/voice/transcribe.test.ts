import { describe, expect, it } from "vitest";
import { encodeWav } from "./transcribe";

describe("encodeWav", () => {
  it("reduz para 16 kHz mono, 16 bits, com o cabeçalho certo", async () => {
    // 0,1 s a 48 kHz, em dois pedaços.
    const half = new Float32Array(2400).fill(0.5);
    const wav = encodeWav([half, new Float32Array(2400).fill(-1)], 48_000);
    const v = new DataView(await wav.arrayBuffer());
    const ascii = (at: number) => String.fromCharCode(...new Uint8Array(v.buffer, at, 4));
    expect(ascii(0)).toBe("RIFF");
    expect(ascii(8)).toBe("WAVE");
    expect(v.getUint32(24, true)).toBe(16_000);
    expect(v.getUint32(40, true)).toBe(1600 * 2);
    expect(v.getInt16(44, true)).toBe(Math.floor(0.5 * 0x7fff));
    expect(v.getInt16(44 + 1599 * 2, true)).toBe(-0x8000);
  });
});
