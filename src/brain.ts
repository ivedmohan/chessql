// The agent: Claude through the Sprites anthropic connector gateway.
// The gateway signs requests on behalf of the Sprite, so no API key lives here.

const BRAIN_BASE = (process.env.ANTHROPIC_BASE ?? "https://api.anthropic.com").replace(/\/$/, "");
const MODEL = process.env.CHESSQL_MODEL ?? "claude-sonnet-5-5";

export interface Turn { role: "user" | "assistant"; content: unknown }

const SYSTEM = `You are ChessQL, a personal archivist that stores the user's notes as chess games on Lichess.
Every position has N legal moves; picking move number i encodes floor(log2 N) bits. A note becomes a series of games.
You never write to storage yourself. You translate the user's request into exactly one ChessQL statement and call the run_chessql tool.
The user sees every statement and must approve INSERT and DELETE before they run.

ChessQL grammar (one table, "lichess"):
  SHOW TABLES                   (same as SELECT * FROM lichess)
  INSERT INTO lichess (name, data) VALUES ('name', 'text') [ENCRYPT WITH 'passphrase']
  SELECT data FROM lichess WHERE name = 'name' [DECRYPT WITH 'passphrase']
  EXPLAIN INSERT ...            dry run, shows how many games it would take
  DELETE FROM lichess WHERE name = 'name'
Escape single quotes inside strings by doubling them. Names are short slugs.
Every INSERT is encrypted with the user's vault key automatically; the games on Lichess are unreadable without it. Only use ENCRYPT WITH if the user explicitly wants a separate passphrase for one note.
Keep replies to one or two short sentences. Be dry. This is deliberately terrible storage, about 4 bits per move, and you know it.`;

const TOOLS = [{
  name: "run_chessql",
  description: "Run one ChessQL statement against the vault.",
  input_schema: { type: "object", properties: { statement: { type: "string" } }, required: ["statement"] },
}];

export async function think(history: Turn[]): Promise<{ text: string; statement?: string; toolUseId?: string; raw: unknown }> {
  const res = await fetch(`${BRAIN_BASE}/v1/messages`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "anthropic-version": "2023-06-01",
      ...(process.env.ANTHROPIC_API_KEY ? { "x-api-key": process.env.ANTHROPIC_API_KEY } : {}),
    },
    body: JSON.stringify({ model: MODEL, max_tokens: 600, system: SYSTEM, tools: TOOLS, messages: history }),
  });
  if (!res.ok) throw new Error(`brain error ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const j = (await res.json()) as { content: { type: string; text?: string; name?: string; id?: string; input?: { statement?: string } }[] };
  const text = j.content.filter((c) => c.type === "text").map((c) => c.text).join("\n").trim();
  const tool = j.content.find((c) => c.type === "tool_use" && c.name === "run_chessql");
  return { text, statement: tool?.input?.statement, toolUseId: tool?.id, raw: j.content };
}
