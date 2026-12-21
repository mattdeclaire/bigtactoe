# Big Tac Toe

Tic tac toe, nested. The big board has a small tic tac toe board in each of its nine cells. Play two players on one device, or start an online game and send the link to a friend.

## Rules

- Players take turns placing X or O in a cell of any small board they're allowed to play in. X goes first.
- Where you play decides where your opponent plays next: if you play in, say, the top-right cell of a small board, your opponent must play in the top-right small board of the big board.
- Winning a small board claims that cell of the big board for you.
- Three big cells in a row wins the game.
- If you're sent to a small board that's already won or full, you may play in any open board.

## How it's built

- `public/` is the site: `index.html`, `style.css`, `game.js` (the UI) and `logic.js` (the rules, shared with the server).
- `src/worker.js` is a Cloudflare Worker. It serves `public/` as static assets and runs online games.
- Each online game is a room at `/g/<code>`. The browser opens a WebSocket to `/api/rooms/<code>/ws?player=<id>`, which is handled by one `GameRoom` Durable Object per room. The room keeps the list of moves, checks every move with `logic.js`, and sends the game to everyone connected.
- The first two browsers to open a room take X and O (each browser keeps a random player id in `localStorage`); anyone after that watches. After a finished game, "New game" swaps sides.
- Rooms are deleted 30 days after their last move.

### WebSocket messages

Client to server: `{ "type": "move", "b": 0-8, "c": 0-8 }`, `{ "type": "undo" }` (your own last move, before the other player moves), `{ "type": "newGame" }` (once the game is over).

Server to client: `{ "type": "state", state, you: "X" | "O" | null, moveCount, seated: {X, O}, online: {X, O}, watchers }` after every change, and `{ "type": "error", message }` when a request is refused.

## Running it

```sh
npm install
npx wrangler dev
```

Then open http://localhost:8787. Local two-player mode also works by opening `public/index.html` through any static server.

## Hosting

Deployed to Cloudflare Workers with `npx wrangler deploy`, on the custom domain bigtactoe.declaire.com (set in `wrangler.jsonc`). The `declaire.com` zone has to be on the same Cloudflare account for the custom domain to attach.
