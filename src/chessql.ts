// ChessQL: a tiny SQL dialect over a chess vault.
//
//   SHOW TABLES  |  SELECT * FROM lichess
//   INSERT INTO lichess (name, data) VALUES ('todo', 'buy milk') [ENCRYPT WITH 'pass']
//   SELECT data FROM lichess WHERE name = 'todo' [DECRYPT WITH 'pass']
//
// Every INSERT is encrypted with the vault key (the passcode) unless ENCRYPT WITH
// gives a note-specific passphrase. Reading an encrypted note needs the same key.
//   EXPLAIN INSERT ...                      (dry run: games, plies, bits/move)
//   DELETE FROM lichess WHERE name = 'todo' (forgets the entry; Lichess keeps the games)
//
// One table only: lichess. Each row is a note; each note is a set of games.

import { Chess } from "chess.js";
import { encode, decode, movesFromPgn, stats } from "./codec.js";
import { importGame, exportPgn } from "./lichess.js";
import { loadManifest, saveManifest, sha256, encrypt, decrypt, type Entry } from "./store.js";

export type Statement =
  | { kind: "show" }
  | { kind: "insert"; name: string; data: string; passphrase?: string; explain: boolean }
  | { kind: "select"; name: string; passphrase?: string }
  | { kind: "delete"; name: string };

const STR = `'((?:[^']|'')*)'`; // SQL string with '' escaping
const unq = (s: string) => s.replace(/''/g, "'");

export function parse(sql: string): Statement {
  const s = sql.trim().replace(/;$/, "").trim();
  let m: RegExpMatchArray | null;
  if (/^show\s+tables$/i.test(s) || /^select\s+\*\s+from\s+lichess$/i.test(s)) return { kind: "show" };
  if ((m = s.match(new RegExp(`^(explain\\s+)?insert\\s+into\\s+lichess\\s*\\(\\s*name\\s*,\\s*data\\s*\\)\\s*values\\s*\\(\\s*${STR}\\s*,\\s*${STR}\\s*\\)(?:\\s+encrypt\\s+with\\s+${STR})?$`, "is"))))
    return { kind: "insert", explain: !!m[1], name: unq(m[2]), data: unq(m[3]), passphrase: m[4] !== undefined ? unq(m[4]) : undefined };
  if ((m = s.match(new RegExp(`^select\\s+(?:data|\\*)\\s+from\\s+lichess\\s+where\\s+name\\s*=\\s*${STR}(?:\\s+decrypt\\s+with\\s+${STR})?$`, "is"))))
    return { kind: "select", name: unq(m[1]), passphrase: m[2] !== undefined ? unq(m[2]) : undefined };
  if ((m = s.match(new RegExp(`^delete\\s+from\\s+lichess\\s+where\\s+name\\s*=\\s*${STR}$`, "is"))))
    return { kind: "delete", name: unq(m[1]) };
  throw new Error(`cannot parse ChessQL: ${s.slice(0, 80)}`);
}

export interface GameView { index: number; total: number; moves: string[]; fens: string[]; url?: string }

export interface Result {
  kind: Statement["kind"];
  ok: true;
  message: string;
  rows?: Entry[];
  data?: string;
  games?: GameView[];
  stats?: { games: number; plies: number; bitsPerMove: number };
}

function fensFor(moves: string[]): string[] {
  const c = new Chess();
  const out = [c.fen()];
  for (const m of moves) { c.move(m); out.push(c.fen()); }
  return out;
}

export interface Ctx { vaultKey?: string }

export class NeedKey extends Error { needPasscode = true }

export async function run(st: Statement, ctx: Ctx = {}): Promise<Result> {
  const manifest = await loadManifest();

  if (st.kind === "show") {
    const rows = Object.values(manifest.entries).sort((a, b) => a.created.localeCompare(b.created));
    return { kind: "show", ok: true, message: `${rows.length} table(s)`, rows };
  }

  if (st.kind === "delete") {
    if (!manifest.entries[st.name]) throw new Error(`no such table: ${st.name}`);
    delete manifest.entries[st.name];
    await saveManifest(manifest);
    return { kind: "delete", ok: true, message: `forgot ${st.name}. The games stay on Lichess; only the index is gone.` };
  }

  if (st.kind === "insert") {
    if (manifest.entries[st.name] && !st.explain) throw new Error(`table ${st.name} already exists, DELETE it first`);
    let bytes: Uint8Array = new TextEncoder().encode(st.data);
    const plain = bytes;
    const cipher: Entry["cipher"] = st.passphrase ? "custom" : ctx.vaultKey ? "vault" : "none";
    const key = st.passphrase ?? ctx.vaultKey;
    if (key) bytes = encrypt(bytes, key);
    const games = encode(bytes, st.name);
    const s = stats(games, bytes.length);
    const views: GameView[] = games.map((g) => ({ index: g.index, total: g.total, moves: g.moves, fens: fensFor(g.moves) }));
    if (st.explain) {
      return { kind: "insert", ok: true, message: `would store ${plain.length} bytes${key ? " (encrypted, " + bytes.length + " bytes)" : ""} as ${s.games} game(s), ${s.plies} moves, ${s.bitsPerMove.toFixed(2)} bits/move`, games: views, stats: s };
    }
    const entry: Entry = { name: st.name, size: plain.length, sha256: sha256(plain), encrypted: cipher !== "none", cipher, games: [], created: new Date().toISOString() };
    for (const g of games) {
      const imported = await importGame(g.pgn);
      entry.games.push({ id: imported.id, url: imported.url, plies: g.moves.length });
      views[g.index].url = imported.url;
    }
    manifest.entries[st.name] = entry;
    await saveManifest(manifest);
    return { kind: "insert", ok: true, message: `stored ${plain.length} bytes${cipher === "none" ? " in plain" : " encrypted"} as ${s.games} game(s) on Lichess, ${s.plies} moves, ${s.bitsPerMove.toFixed(2)} bits/move`, games: views, stats: s, rows: [entry] };
  }

  // select
  const entry = manifest.entries[st.name];
  if (!entry) throw new Error(`no such table: ${st.name}`);
  const movesPerGame: string[][] = [];
  const views: GameView[] = [];
  for (const [i, g] of entry.games.entries()) {
    const pgn = await exportPgn(g.id);
    const moves = movesFromPgn(pgn);
    movesPerGame.push(moves);
    views.push({ index: i, total: entry.games.length, moves, fens: fensFor(moves), url: g.url });
  }
  let bytes = decode(movesPerGame);
  const mode = entry.cipher ?? (entry.encrypted ? "custom" : "none");
  if (mode === "custom") {
    if (!st.passphrase) throw new Error(`${st.name} has its own passphrase, add DECRYPT WITH '...'`);
    try { bytes = decrypt(bytes, st.passphrase); } catch { throw new Error("wrong passphrase"); }
  } else if (mode === "vault") {
    if (!ctx.vaultKey) throw new NeedKey(`${st.name} is locked with the vault key`);
    try { bytes = decrypt(bytes, ctx.vaultKey); } catch { throw new Error("wrong vault key"); }
  }
  const ok = sha256(bytes) === entry.sha256;
  if (!ok) throw new Error("checksum mismatch after decoding");
  return { kind: "select", ok: true, message: `read ${bytes.length} bytes back from ${entry.games.length} game(s), checksum ok`, data: new TextDecoder().decode(bytes), games: views, rows: [entry] };
}
