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

function tag(pgn: string, name: string): string | undefined {
  return pgn.match(new RegExp(`\\[${name} "([^"]*)"\\]`))?.[1];
}

export async function decodeGames(input: string, passphrase?: string, vaultKey?: string) {
  let ids = idsFrom(input);
  if (!ids.length) throw new Error("paste a Lichess game link, e.g. https://lichess.org/game/ia5lQGLE");

  const first = await exportPgn(ids[0]);
  const name = (tag(first, "Black") ?? "unknown").trim();
  const round = tag(first, "Round") ?? "1/1";
  const total = Number(round.split("/")[1] ?? 1);

  const manifest = await loadManifest();
  const entry = manifest.entries[name];
  // Multi-part note but only one link given: fill in from the manifest if we know it.
  if (total > 1 && ids.length < total) {
    if (entry && entry.games.length === total) ids = entry.games.map((g) => g.id);
    else throw new Error(`this note has ${total} parts, paste all ${total} links`);
  }

  const parts: { k: number; moves: string[]; url: string }[] = [];
  for (const id of ids) {
    const pgn = id === ids[0] ? first : await exportPgn(id);
    const k = Number((tag(pgn, "Round") ?? "1/1").split("/")[0]);
    parts.push({ k, moves: movesFromPgn(pgn), url: `https://lichess.org/${id}` });
  }
  parts.sort((a, b) => a.k - b.k);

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
