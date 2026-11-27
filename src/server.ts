import { Hono } from "hono";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { parse, run, NeedKey } from "./chessql.js";
import { think, type Turn } from "./brain.js";
import { loadManifest } from "./store.js";
import { decodeGames } from "./decode.js";

const app = new Hono();

app.get("/api/manifest", async (c) => c.json(await loadManifest()));

import { readFileSync } from "node:fs";
import path from "node:path";

// Passcode for INSERT/DELETE: env var, or a file next to the manifest so it never passes through a shell history or git.
function readPasscode(): string | undefined {
  if (process.env.CHESSQL_PASSCODE) return process.env.CHESSQL_PASSCODE;
  try { return readFileSync(path.join(process.env.CHESSQL_DATA ?? "./data", "passcode"), "utf8").trim() || undefined; } catch { return undefined; }
}
const PASSCODE = readPasscode();

app.get("/api/config", (c) => c.json({ passcode: !!PASSCODE }));

app.post("/api/chessql", async (c) => {
  const { statement } = (await c.req.json()) as { statement: string };
  try {
    const st = parse(statement);
    const given = c.req.header("x-chessql-passcode");
    const hasKey = !!PASSCODE && given === PASSCODE;
    const isWrite = st.kind === "delete" || (st.kind === "insert" && !st.explain);
    if (isWrite && PASSCODE && !hasKey) {
      return c.json({ ok: false, error: "vault key required for INSERT and DELETE", needPasscode: true }, 401);
    }
    const result = await run(st, { vaultKey: hasKey ? PASSCODE : undefined });
    return c.json(result);
  } catch (e) {
    if (e instanceof NeedKey) return c.json({ ok: false, error: e.message + ", type the vault key", needPasscode: true }, 401);
    return c.json({ ok: false, error: (e as Error).message }, 400);
  }
});

// One agent turn. Returns Claude's text and, if it proposed one, a statement for the user to approve.
app.post("/api/chat", async (c) => {
  const { history } = (await c.req.json()) as { history: Turn[] };
  try {
    const out = await think(history);
    return c.json({ ok: true, text: out.text, statement: out.statement, toolUseId: out.toolUseId, assistant: out.raw });
  } catch (e) {
    return c.json({ ok: false, error: (e as Error).message }, 502);
  }
});

// Reveal: any Lichess link in, text out. No passcode, reading is free; the passphrase is the only secret.
app.post("/api/decode", async (c) => {
  const { games, passphrase } = (await c.req.json()) as { games: string; passphrase?: string };
  const given = c.req.header("x-chessql-passcode");
  const vaultKey = PASSCODE && given === PASSCODE ? PASSCODE : undefined;
  try { return c.json({ ok: true, ...(await decodeGames(games, passphrase || undefined, vaultKey)) }); }
  catch (e) { return c.json({ ok: false, error: (e as Error).message }, 400); }
});

app.get("/healthz", (c) => c.text("ok"));
app.use("/*", serveStatic({ root: "./public" }));

const port = Number(process.env.PORT ?? 8080);
serve({ fetch: app.fetch, port, hostname: "0.0.0.0" }, () => console.log(`chessql listening on :${port}`));
