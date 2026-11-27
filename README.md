# ChessQL

SQL for chess games. `INSERT` your data as moves, `SELECT` it back.

A personal archivist agent that runs on a [Fly.io Sprite](https://fly.io/sprites) and
stores your notes as chess games on Lichess. Built for Hacksgiving 2026.

## How it works

In any chess position there are N legal moves. Picking move number *i* encodes
`floor(log2 N)` bits. Play enough nonsense moves and the game *is* your file.
Decoding replays the game and reads each move's index back out.

A note becomes a handful of games, each imported to Lichess where it sits in
public looking like chess. About 4 bits per move. This is deliberately terrible
storage, and it works.

```
SHOW TABLES
INSERT INTO lichess (name, data) VALUES ('todo', 'buy milk') [ENCRYPT WITH 'pass']
SELECT data FROM lichess WHERE name = 'todo' [DECRYPT WITH 'pass']
EXPLAIN INSERT ...                      dry run: games, moves, bits/move
DELETE FROM lichess WHERE name = 'todo' forgets the index; Lichess keeps the games
```

The agent (Claude, via the Sprites **anthropic** connector) turns "store my todo"
into a statement. You see every statement and approve `INSERT` and `DELETE`
before anything is written. Lichess is reached through a Sprites **custom_api**
connector, so no token ever lives on the Sprite.

## Run it

```sh
npm install
npm run dev          # http://localhost:8080
npm test
```

Env:

| var | purpose |
|---|---|
| `ANTHROPIC_BASE` | gateway base, e.g. `https://api.sprites.dev/v1/gateway/anthropic/<conn>` (default: api.anthropic.com, needs `ANTHROPIC_API_KEY`) |
| `LICHESS_BASE` | gateway base for the custom_api connector (default: `https://lichess.org`, anonymous import) |
| `CHESSQL_DATA` | where `manifest.json` lives (default `./data`) |
| `PORT` | default 8080, which is what the Sprite URL proxies to |

## Layout

- `src/codec.ts` bytes ⇄ games, with a 32-bit length header. The only interesting file.
- `src/chessql.ts` the statement parser and executor
- `src/lichess.ts` import / export through the gateway
- `src/store.ts` manifest on the Sprite's persistent disk, AES-256-GCM for `ENCRYPT WITH`
- `src/brain.ts` the agent
- `public/index.html` chat, statement approval, and a board that plays your bytes

Credit: the encoding trick is from WintrCat's chess encryption experiment.

MIT.
