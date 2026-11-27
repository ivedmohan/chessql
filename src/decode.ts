// Decode any ChessQL game straight from a Lichess link, no manifest needed.
import { Chess } from "chess.js";
import { decode, movesFromPgn } from "./codec.js";
import { exportPgn } from "./lichess.js";
import { loadManifest, decrypt } from "./store.js";

export interface DecodeView { index: number; total: number; moves: string[]; fens: string[]; url: string; name: string }

function idsFrom(input: string): string[] {
  const out: string[] = [];
  for (const tok of input.split(/[\s,]+/).filter(Boolean)) {
    const m = tok.match(/lichess\.org\/(?:game\/)?([A-Za-z0-9]{8})/) ?? tok.match(/^([A-Za-z0-9]{8})$/);
    if (m) out.push(m[1]);
  }
  return [...new Set(out)];
}

export async function decodeGames(input: string, passphrase?: string, vaultKey?: string) {
  let ids = idsFrom(input);
  if (!ids.length) throw new Error("paste a Lichess game link, e.g. https://lichess.org/game/ia5lQGLE");

  // Which note is this? Only the vault index knows; the PGN tags are blank on purpose.
  const manifest = await loadManifest();
  const entry = Object.values(manifest.entries).find((e) => e.games.some((g) => ids.includes(g.id)));
  const name = entry?.name ?? "unknown";
  if (entry && ids.length < entry.games.length) ids = entry.games.map((g) => g.id);
  if (entry) ids = entry.games.map((g) => g.id).filter((id) => ids.includes(id));

  const parts: { k: number; moves: string[]; url: string }[] = [];
  for (const [k, id] of ids.entries()) {
    const pgn = await exportPgn(id);
    parts.push({ k, moves: movesFromPgn(pgn), url: `https://lichess.org/${id}` });
  }

  let bytes = decode(parts.map((p) => p.moves));
  const mode = entry ? (entry.cipher ?? (entry.encrypted ? "custom" : "none")) : "unknown";
  const key = mode === "vault" ? vaultKey : mode === "custom" ? passphrase : (passphrase || vaultKey);
  let encrypted = false, locked = false;
  if (mode === "none") {
    // plain, nothing to do
  } else if (key) {
    try { bytes = decrypt(bytes, key); encrypted = true; } catch { if (mode !== "unknown") throw new Error(mode === "vault" ? "wrong vault key" : "wrong passphrase"); }
  } else if (mode !== "unknown") {
    locked = true;
  }
  const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  const looksEncrypted = locked || (!encrypted && mode !== "none" && (text.includes("\uFFFD") || /[\x00-\x08\x0E-\x1F]/.test(text)));

  const views: DecodeView[] = parts.map((p, i) => {
    const c = new Chess(); const fens = [c.fen()];
    for (const mv of p.moves) { c.move(mv); fens.push(c.fen()); }
    return { index: i, total: parts.length, moves: p.moves, fens, url: p.url, name };
  });
  return { name, mode, bytes: bytes.length, text: looksEncrypted ? undefined : text, looksEncrypted, encrypted, games: views };
}
