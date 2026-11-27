// Lichess client. Talks either directly to lichess.org (local dev, anonymous
// import works) or through a Sprites custom_api connector gateway, which adds
// the stored token and never exposes it to this process.

export interface LichessConfig {
  base: string;          // e.g. https://lichess.org or https://api.sprites.dev/v1/gateway/custom_api/conn_xxx
  token?: string;        // only for direct mode
}

export interface ImportedGame { id: string; url: string }

export function lichessConfig(): LichessConfig {
  return {
    base: (process.env.LICHESS_BASE ?? "https://lichess.org").replace(/\/$/, ""),
    token: process.env.LICHESS_TOKEN,
  };
}

function headers(cfg: LichessConfig, extra: Record<string, string> = {}) {
  const h: Record<string, string> = { ...extra };
  if (cfg.token) h.Authorization = `Bearer ${cfg.token}`;
  return h;
}

export async function importGame(pgn: string, cfg = lichessConfig()): Promise<ImportedGame> {
  const res = await fetch(`${cfg.base}/api/import`, {
    method: "POST",
    headers: headers(cfg, { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" }),
    body: new URLSearchParams({ pgn }),
  });
  if (res.status === 429) throw new Error("lichess rate limit hit, wait a minute and retry");
  if (!res.ok) throw new Error(`lichess import failed: ${res.status} ${(await res.text()).slice(0, 200)}`);
  const j = (await res.json()) as { id: string; url: string };
  return { id: j.id, url: j.url };
}

export async function exportPgn(id: string, cfg = lichessConfig()): Promise<string> {
  const res = await fetch(`${cfg.base}/game/export/${id}?moves=true&tags=true&clocks=false&evals=false`, {
    headers: headers(cfg, { Accept: "application/x-chess-pgn" }),
  });
  if (!res.ok) throw new Error(`lichess export failed for ${id}: ${res.status}`);
  return await res.text();
}
