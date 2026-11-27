// chessql codec: bytes <-> chess games.
//
// In any position with n legal moves we can encode k = floor(log2 n) bits by
// picking move number (next k bits) from a deterministic ordering of the legal
// moves. Decoding replays the game and reads the index of each move back.
// A 32-bit big-endian byte length is prepended so the decoder knows where the
// payload stops and the padding of the final move begins.

import { Chess, type Move } from "chess.js";

export const MAX_PLIES = 200; // keep each game Lichess-import friendly

/** Deterministic ordering shared by encoder and decoder. */
function orderedMoves(chess: Chess): Move[] {
  return chess
    .moves({ verbose: true })
    .sort((a, b) => (a.from + a.to + (a.promotion ?? "")).localeCompare(b.from + b.to + (b.promotion ?? "")));
}

function bitsFor(n: number): number {
  return n <= 1 ? 0 : Math.floor(Math.log2(n));
}

class BitReader {
  private pos = 0;
  constructor(private readonly bytes: Uint8Array) {}
  get remaining() { return this.bytes.length * 8 - this.pos; }
  /** Read k bits as an unsigned int, zero-padding past the end. */
  read(k: number): number {
    let v = 0;
    for (let i = 0; i < k; i++) {
      const byte = this.bytes[this.pos >> 3] ?? 0;
      const bit = (byte >> (7 - (this.pos & 7))) & 1;
      v = (v << 1) | bit;
      this.pos++;
    }
    return v;
  }
}

class BitWriter {
  private bits: number[] = [];
  write(v: number, k: number) {
    for (let i = k - 1; i >= 0; i--) this.bits.push((v >> i) & 1);
  }
  get length() { return this.bits.length; }
  toBytes(limitBytes?: number): Uint8Array {
    const n = limitBytes ?? Math.ceil(this.bits.length / 8);
    const out = new Uint8Array(n);
    for (let i = 0; i < n * 8 && i < this.bits.length; i++) {
      if (this.bits[i]) out[i >> 3] |= 1 << (7 - (i & 7));
    }
    return out;
  }
}

export interface EncodedGame {
  index: number;      // 0-based part number
  total: number;      // number of parts
  moves: string[];    // SAN moves
  pgn: string;
}

/** Encode bytes into one or more games. */
export function encode(data: Uint8Array, name = "chessql"): EncodedGame[] {
  const framed = new Uint8Array(4 + data.length);
  new DataView(framed.buffer).setUint32(0, data.length, false);
  framed.set(data, 4);

  const reader = new BitReader(framed);
  const games: string[][] = [];
  let chess = new Chess();
  let moves: string[] = [];

  while (reader.remaining > 0) {
    const legal = orderedMoves(chess);
    const k = bitsFor(legal.length);
    const idx = reader.read(k);
    const mv = legal[idx];
    chess.move(mv);
    moves.push(mv.san);
    if (chess.isGameOver() || moves.length >= MAX_PLIES) {
      games.push(moves);
      chess = new Chess();
      moves = [];
    }
  }
  if (moves.length) games.push(moves);

  return games.map((m, i) => ({
    index: i,
    total: games.length,
    moves: m,
    pgn: toPgn(m, i, games.length, name),
  }));
}

// Tags say nothing. The vault index is the only thing that knows which game is which note.
export function toPgn(moves: string[], _index: number, _total: number, _name: string): string {
  const tags = [
    `[Event "?"]`,
    `[Site "?"]`,
    `[White "Anonymous"]`,
    `[Black "Anonymous"]`,
    `[Result "*"]`,
  ];
  const body: string[] = [];
  for (let i = 0; i < moves.length; i++) {
    if (i % 2 === 0) body.push(`${i / 2 + 1}.`);
    body.push(moves[i]);
  }
  return `${tags.join("\n")}\n\n${body.join(" ")} *\n`;
}

/** Pull SAN moves out of a PGN (ours or Lichess's export of ours). */
export function movesFromPgn(pgn: string): string[] {
  const chess = new Chess();
  chess.loadPgn(pgn);
  return chess.history();
}

/** Decode games (in part order) back into the original bytes. */
export function decode(gamesMoves: string[][]): Uint8Array {
  const writer = new BitWriter();
  for (const moves of gamesMoves) {
    const chess = new Chess();
    for (const san of moves) {
      const legal = orderedMoves(chess);
      const k = bitsFor(legal.length);
      const played = chess.move(san);
      const idx = legal.findIndex((m) => m.from === played.from && m.to === played.to && (m.promotion ?? "") === (played.promotion ?? ""));
      if (idx < 0) throw new Error(`move ${san} not found in legal move list`);
      writer.write(idx, k);
    }
  }
  const all = writer.toBytes();
  if (all.length < 4) throw new Error("not enough data for a length header");
  const len = new DataView(all.buffer, all.byteOffset).getUint32(0, false);
  if (all.length < 4 + len) throw new Error(`truncated: expected ${len} bytes, have ${all.length - 4}`);
  return all.slice(4, 4 + len);
}

/** Rough capacity stats for the README and the UI. */
export function stats(games: EncodedGame[], byteLength: number) {
  const plies = games.reduce((n, g) => n + g.moves.length, 0);
  return { games: games.length, plies, bitsPerMove: plies ? ((byteLength + 4) * 8) / plies : 0 };
}
