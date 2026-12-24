# Big Tac Toe

Tic tac toe, nested. The big board has a small tic tac toe board in each of its nine cells. Play two players on one device, or start an online game and send the link to a friend.

Play at https://bigtactoe.declaire.com.

## Rules

- Players take turns placing X or O in a cell of any small board they're allowed to play in. X goes first.
- Where you play decides where your opponent plays next: if you play in, say, the top-right cell of a small board, your opponent must play in the top-right small board of the big board.
- Winning a small board claims that cell of the big board for you.
- Three big cells in a row wins the game.
- If you're sent to a small board that's already won or full, you may play in any open board.

## How it's built

- `public/` is the site: `index.html`, `style.css`, `game.js` (the UI) and `logic.js` (the rules, shared with the server).
- `src/worker.js` is a Cloudflare Worker. It serves `public/` as static assets and runs online games.
- Each online game is a room with a six-letter code, backed by one `GameRoom` Durable Object. The room keeps the list of moves and a secret token for each seat, checks every move with `logic.js`, and sends the game to everyone connected. After a finished game, "New game" swaps sides.
- There are no accounts. A browser's seat is an HttpOnly cookie, `seat_<code>`, holding that seat's token. Without it you watch.

### Links

- `/` is the home page: how to play, and a "Start a new game" button.
- `/new` asks how you want to play. "On this device" plays right there, with no URL of its own; its moves are kept in `localStorage` (a reload resumes it, and the home page offers to continue it). "Online" asks which side you want, creates the game with `POST /api/games` and goes to its game link, where the invite flow begins.
- A game on this device can still move online later with "Play online": pick your side, and the moves carry over (`POST /api/games` with `{ moves, seat }`). The invite is shown as a link and a QR code so the other player can scan it.
- `/g/<code>` is the game link. Anyone can open it to watch, and players with a seat cookie play.
- `/g/<code>/join/<invite>` is the invite for the other player. It saves the invite in a cookie and redirects to the game link, where a "Join the game" button takes the open seat (`POST /api/games/<code>/join`). The button step means a chat app fetching the link for a preview can't use the invite up. Once used, the invite stops working.
- `/g/<code>/p/<token>` is a player's private link, shown under "Play on your other devices". Opening it on a phone or another computer sets that seat's cookie and redirects to the game link, so the secret never stays in the address bar or browser history and the URL people see and share is always the plain game link.
- Rooms are deleted 30 days after their last move.

The browser connects to `/api/games/<code>/ws`; the Worker passes the seat and invite cookies on to the room.

### WebSocket messages

Client to server: `{ "type": "move", "b": 0-8, "c": 0-8 }`, `{ "type": "undo" }` (your own last move, before the other player moves), `{ "type": "newGame" }` (once the game is over).

Server to client: `{ "type": "state", state, you: "X" | "O" | null, moveCount, seated: {X, O}, online: {X, O}, watchers }` after every change (players also get `seatToken` and, until O joins, `invite`; a browser holding the invite gets `canJoin: true`), `{ "type": "missing" }` for a code with no game, and `{ "type": "error", message }` when a request is refused.

## Running it

```sh
npm install
npx wrangler dev
```

Then open http://localhost:8787. Local two-player mode also works by opening `public/index.html` through any static server.

## Hosting

Every push to `main` deploys to Cloudflare Workers through `.github/workflows/deploy.yml`, on the custom domain bigtactoe.declaire.com (set in `wrangler.jsonc`). It needs two repository Actions secrets:

- `CLOUDFLARE_API_TOKEN`: a token made from the "Edit Cloudflare Workers" template, limited to the account that holds `declaire.com` and to the `declaire.com` zone.
- `CLOUDFLARE_ACCOUNT_ID`: that account's ID.

You can also run the deploy by hand from the Actions tab ("Deploy to Cloudflare", Run workflow), or locally with `npx wrangler deploy`.

GitHub Pages also serves a static copy from the root of `main` at https://mattdeclaire.github.io/bigtactoe/. The root `index.html` redirects to `public/`, and the page detects the folder: links resolve from it, `/new` becomes `?page=new`, and online play is turned off, since there is no server there. Games on one device work the same.
