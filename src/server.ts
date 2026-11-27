import { Hono } from "hono";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { parse, run } from "./chessql.js";
import { think, type Turn } from "./brain.js";
import { loadManifest } from "./store.js";

const app = new Hono();

app.get("/api/manifest", async (c) => c.json(await loadManifest()));

app.post("/api/chessql", async (c) => {
  const { statement } = (await c.req.json()) as { statement: string };
  try {
    const st = parse(statement);
    const result = await run(st);
    return c.json(result);
  } catch (e) {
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

app.get("/healthz", (c) => c.text("ok"));
app.use("/*", serveStatic({ root: "./public" }));

const port = Number(process.env.PORT ?? 8080);
serve({ fetch: app.fetch, port, hostname: "0.0.0.0" }, () => console.log(`chessql listening on :${port}`));
