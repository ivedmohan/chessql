import { describe, it, expect } from "vitest";
import { encode, decode, movesFromPgn, stats } from "../src/codec.js";

const roundTrip = (bytes: Uint8Array) => {
  const games = encode(bytes, "t");
  const back = decode(games.map((g) => movesFromPgn(g.pgn)));
  return { games, back };
};

describe("codec", () => {
  it("round-trips short text", () => {
    const input = new TextEncoder().encode("hello from the sprite");
    const { games, back } = roundTrip(input);
    expect(new TextDecoder().decode(back)).toBe("hello from the sprite");
    expect(games.length).toBeGreaterThan(0);
  });

  it("round-trips empty input", () => {
    const { back } = roundTrip(new Uint8Array(0));
    expect(back.length).toBe(0);
  });

  it("round-trips 2 KB of random bytes across several games", { timeout: 30000 }, () => {
    const input = new Uint8Array(2048);
    for (let i = 0; i < input.length; i++) input[i] = (i * 7919 + 13) & 0xff;
    const { games, back } = roundTrip(input);
    expect(games.length).toBeGreaterThan(1);
    expect(Buffer.from(back).equals(Buffer.from(input))).toBe(true);
    const s = stats(games, input.length);
    expect(s.bitsPerMove).toBeGreaterThan(3);
    expect(s.bitsPerMove).toBeLessThan(6);
  });

  it("produces PGN that chess.js can parse", () => {
    const games = encode(new TextEncoder().encode("pgn check"), "x");
    for (const g of games) expect(movesFromPgn(g.pgn)).toEqual(g.moves);
  });
});
