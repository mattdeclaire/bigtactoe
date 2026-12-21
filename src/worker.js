import { DurableObject } from 'cloudflare:workers';
import { applyMove, replay } from '../public/logic.js';

// Static files in public/ are served by Workers Assets. Online games live at /g/<code>
// (the single-page fallback serves index.html there), and each game's browser
// connects to /api/rooms/<code>/ws, which is backed by one GameRoom Durable Object.

const ROOM_RE = /^[a-z0-9]{4,12}$/;
const IDLE_MS = 30 * 24 * 60 * 60 * 1000; // forget a room 30 days after its last activity

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const m = url.pathname.match(/^\/api\/rooms\/([^/]+)\/ws$/);
    if (m) {
      const code = m[1].toLowerCase();
      if (!ROOM_RE.test(code)) return new Response('Bad room code', { status: 400 });
      if (request.headers.get('Upgrade') !== 'websocket') {
        return new Response('Expected a WebSocket', { status: 426 });
      }
      return env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(request);
    }
    return new Response('Not found', { status: 404 });
  },
};

// One Durable Object per game room. It holds the moves and who sits in which seat,
// checks every move, and sends the game to everyone connected.
export class GameRoom extends DurableObject {
  async load() {
    if (!this.room) {
      this.room = (await this.ctx.storage.get('room')) ?? { moves: [], seats: { X: null, O: null } };
      this.state = replay(this.room.moves);
    }
  }

  async save() {
    await this.ctx.storage.put('room', this.room);
    await this.ctx.storage.setAlarm(Date.now() + IDLE_MS);
  }

  async alarm() {
    await this.ctx.storage.deleteAll();
    this.room = null;
    for (const ws of this.ctx.getWebSockets()) ws.close(1000, 'Game expired');
  }

  seatFor(playerId) {
    if (playerId && this.room.seats.X === playerId) return 'X';
    if (playerId && this.room.seats.O === playerId) return 'O';
    return null;
  }

  async fetch(request) {
    await this.load();
    const playerId = (new URL(request.url).searchParams.get('player') || '').slice(0, 64);
    if (!playerId) return new Response('Missing player id', { status: 400 });

    // The first two players to open the game take X and O; anyone after that watches.
    const { seats } = this.room;
    if (!this.seatFor(playerId)) {
      const free = !seats.X ? 'X' : !seats.O ? 'O' : null;
      if (free) {
        seats[free] = playerId;
        await this.save();
      }
    }

    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1]);
    pair[1].serializeAttachment({ playerId });
    this.broadcast();
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  async webSocketMessage(ws, data) {
    await this.load();
    const seat = this.seatFor(ws.deserializeAttachment()?.playerId);
    let msg;
    try { msg = JSON.parse(data); } catch { return; }
    if (!seat) return this.sendError(ws, 'You are watching this game.');

    const { room } = this;
    if (msg.type === 'move') {
      if (this.state.player !== seat) return this.sendError(ws, "It's not your turn.");
      const next = applyMove(this.state, msg.b, msg.c);
      if (!next) return this.sendError(ws, "You can't play there.");
      room.moves.push([msg.b, msg.c]);
      this.state = next;
    } else if (msg.type === 'undo') {
      // You may take back your own last move, as long as the other player hasn't moved since.
      if (!room.moves.length || this.state.player === seat) return this.sendError(ws, 'Nothing of yours to undo.');
      room.moves.pop();
      this.state = replay(room.moves);
    } else if (msg.type === 'newGame') {
      if (!this.state.winner && room.moves.length) return this.sendError(ws, 'Finish this game first.');
      // Swap sides so the other player goes first next time.
      room.seats = { X: room.seats.O, O: room.seats.X };
      room.moves = [];
      this.state = replay([]);
    } else {
      return;
    }
    await this.save();
    this.broadcast();
  }

  webSocketClose() { this.broadcast(); }
  webSocketError() { this.broadcast(); }

  sendError(ws, message) {
    ws.send(JSON.stringify({ type: 'error', message }));
  }

  broadcast() {
    if (!this.room) return;
    const sockets = this.ctx.getWebSockets().filter((s) => s.readyState === WebSocket.OPEN);
    const seatOf = (s) => this.seatFor(s.deserializeAttachment()?.playerId);
    const online = { X: false, O: false };
    let watchers = 0;
    for (const s of sockets) {
      const seat = seatOf(s);
      if (seat) online[seat] = true;
      else watchers++;
    }
    const base = {
      type: 'state',
      state: this.state,
      moveCount: this.room.moves.length,
      seated: { X: Boolean(this.room.seats.X), O: Boolean(this.room.seats.O) },
      online,
      watchers,
    };
    for (const s of sockets) {
      try { s.send(JSON.stringify({ ...base, you: seatOf(s) })); } catch {}
    }
  }
}
