import { DurableObject } from 'cloudflare:workers';
import { applyMove, replay } from '../public/logic.js';

// Links:
//   /                          home page: how to play, and a button to start a game
//   /new                       choose a game on this device or online; online creates the game and goes to /g/<code>
//   /g/<code>                  the game page. Your seat comes from a cookie, so anyone else just watches.
//   /g/<code>/join/<invite>    the invite for the second player
//   /g/<code>/p/<seat token>   a player's private link, to pick up their seat on another device
// The invite and private links set a cookie and redirect straight to /g/<code>, so the
// secret never sits in the address bar or browser history. The invite only takes the
// open seat when the person presses "Join" on the game page (POST /api/games/<code>/join),
// so a chat app fetching the link for a preview can't use it up.

const CODE_RE = /^[a-z0-9]{6}$/;
const TOKEN_RE = /^[a-z0-9]{8,40}$/;
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
const IDLE_MS = 30 * 24 * 60 * 60 * 1000; // forget a game 30 days after its last activity

function randomString(n) {
  const bytes = crypto.getRandomValues(new Uint8Array(n));
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join('');
}

function readCookie(request, name) {
  const header = request.headers.get('Cookie') || '';
  for (const part of header.split(';')) {
    const [k, v] = part.trim().split('=');
    if (k === name && TOKEN_RE.test(v || '')) return v;
  }
  return null;
}

const seatCookie = (code) => `seat_${code}`;
const inviteCookie = (code) => `invite_${code}`;
const readSeat = (request, code) => readCookie(request, seatCookie(code));

function cookie(request, name, value, maxAge) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `${name}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure}`;
}

function redirectToGame(request, code, cookies = []) {
  const headers = new Headers({ Location: `/g/${code}`, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  for (const c of cookies) headers.append('Set-Cookie', c);
  return new Response(null, { status: 302, headers });
}

const seatCookieFor = (request, code, token) => cookie(request, seatCookie(code), token, IDLE_MS / 1000);

// Creates a room under a fresh code. Returns { code, token } with the host's seat token.
async function startGame(env, options) {
  for (let i = 0; i < 5; i++) {
    const code = randomString(6);
    const token = await room(env, code).create(options);
    if (token) return { code, token };
  }
  return null;
}

function room(env, code) {
  return env.ROOMS.get(env.ROOMS.idFromName(code));
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const parts = url.pathname.split('/').filter(Boolean);

    // The new game page: pick a game on this device or online (which then POSTs /api/games).
    if (url.pathname === '/new') return env.ASSETS.fetch(new Request(new URL('/', url), request));

    // Starts an online game, optionally carrying over a game played on one device: { moves: [[b, c], ...], seat: 'X' | 'O' }.
    if (url.pathname === '/api/games' && request.method === 'POST') {
      let body;
      try { body = await request.json(); } catch { body = null; }
      const moves = body?.moves;
      const seat = body?.seat;
      if (!Array.isArray(moves) || moves.length > 81 || (seat !== 'X' && seat !== 'O') ||
          !moves.every((m) => Array.isArray(m) && m.length === 2)) {
        return new Response('Bad game', { status: 400 });
      }
      let state = replay([]);
      for (const [b, c] of moves) {
        state = applyMove(state, b, c);
        if (!state) return new Response('Bad game', { status: 400 });
      }
      const started = await startGame(env, { moves, seat });
      if (!started) return new Response('Could not start a game, try again.', { status: 503 });
      const headers = new Headers({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      headers.append('Set-Cookie', seatCookieFor(request, started.code, started.token));
      return new Response(JSON.stringify({ code: started.code }), { headers });
    }

    if (parts[0] === 'g' && CODE_RE.test(parts[1] || '')) {
      const code = parts[1];
      if (parts.length === 2) {
        // The game page. Renew the seat cookie so it lasts as long as the game does.
        const page = await env.ASSETS.fetch(new Request(new URL('/', url), request));
        const token = readSeat(request, code);
        if (!token) return page;
        const res = new Response(page.body, page);
        res.headers.append('Set-Cookie', seatCookieFor(request, code, token));
        res.headers.set('Cache-Control', 'no-store');
        return res;
      }
      if (parts.length === 4 && parts[2] === 'join' && TOKEN_RE.test(parts[3])) {
        // Someone who already has a seat here keeps it, rather than picking up the invite.
        if (readSeat(request, code)) return redirectToGame(request, code);
        return redirectToGame(request, code, [cookie(request, inviteCookie(code), parts[3], 7 * 24 * 60 * 60)]);
      }
      if (parts.length === 4 && parts[2] === 'p' && TOKEN_RE.test(parts[3])) {
        const valid = await room(env, code).isSeatToken(parts[3]);
        return redirectToGame(request, code, valid ? [seatCookieFor(request, code, parts[3])] : []);
      }
      return redirectToGame(request, code);
    }

    if (parts[0] === 'api' && parts[1] === 'games' && CODE_RE.test(parts[2] || '') && parts.length === 4) {
      const code = parts[2];
      if (parts[3] === 'ws') {
        if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
        const headers = new Headers(request.headers);
        headers.set('X-Seat-Token', readSeat(request, code) || '');
        headers.set('X-Invite', readCookie(request, inviteCookie(code)) || '');
        return room(env, code).fetch(new Request(request, { headers }));
      }
      if (parts[3] === 'join' && request.method === 'POST') {
        if (readSeat(request, code)) return new Response('You already have a seat in this game.', { status: 409 });
        const invite = readCookie(request, inviteCookie(code));
        const token = invite && (await room(env, code).join(invite));
        const headers = new Headers({ 'Cache-Control': 'no-store' });
        headers.append('Set-Cookie', cookie(request, inviteCookie(code), '', 0));
        if (!token) return new Response('That invite has already been used.', { status: 409, headers });
        headers.append('Set-Cookie', seatCookieFor(request, code, token));
        return new Response(null, { status: 204, headers });
      }
    }

    return new Response('Not found', { status: 404 });
  },
};

// One Durable Object per game. It holds the moves and the secret token for each seat,
// checks every move, and sends the game to everyone connected.
export class GameRoom extends DurableObject {
  async load() {
    if (this.room === undefined) {
      this.room = (await this.ctx.storage.get('room')) ?? null;
      this.state = this.room ? replay(this.room.moves) : null;
    }
    return this.room;
  }

  async save() {
    await this.ctx.storage.put('room', this.room);
    await this.ctx.storage.setAlarm(Date.now() + IDLE_MS);
  }

  async alarm() {
    await this.ctx.storage.deleteAll();
    this.room = null;
    this.state = null;
    for (const ws of this.ctx.getWebSockets()) ws.close(1000, 'Game expired');
  }

  // Sets up a new game, optionally continuing one played on one device. The host takes
  // `seat`; the invite is for the other one. Returns the host's seat token, or null if
  // this code is already in use.
  async create({ moves = [], seat = 'X' } = {}) {
    if (await this.load()) return null;
    this.room = {
      moves,
      seats: { X: null, O: null },
      invite: randomString(12),
    };
    this.room.seats[seat] = randomString(24);
    this.state = replay(moves);
    await this.save();
    return this.room.seats[seat];
  }

  // Claims the open seat with the invite. Returns its seat token, or null if the invite is wrong or used.
  async join(invite) {
    const room = await this.load();
    const open = !room ? null : !room.seats.X ? 'X' : !room.seats.O ? 'O' : null;
    if (!open || room.invite !== invite) return null;
    room.seats[open] = randomString(24);
    room.invite = null;
    await this.save();
    this.broadcast();
    return room.seats[open];
  }

  async isSeatToken(token) {
    const room = await this.load();
    return Boolean(room && (room.seats.X === token || room.seats.O === token));
  }

  seatFor(token) {
    if (!token || !this.room) return null;
    if (this.room.seats.X === token) return 'X';
    if (this.room.seats.O === token) return 'O';
    return null;
  }

  async fetch(request) {
    await this.load();
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1]);
    pair[1].serializeAttachment({
      token: request.headers.get('X-Seat-Token') || null,
      invite: request.headers.get('X-Invite') || null,
    });
    if (this.room) this.broadcast();
    else pair[1].send(JSON.stringify({ type: 'missing' }));
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  async webSocketMessage(ws, data) {
    if (!(await this.load())) return;
    const seat = this.seatFor(ws.deserializeAttachment()?.token);
    let msg;
    try { msg = JSON.parse(data); } catch { return; }
    if (!seat) return this.sendError(ws, 'You are watching this game.');

    const { room } = this;
    if (msg.type === 'move') {
      if (!room.seats.X || !room.seats.O) return this.sendError(ws, 'Wait for your friend to join.');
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
      if (!room.seats.X || !room.seats.O) return this.sendError(ws, 'Wait for your friend to join.');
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

  webSocketClose(ws, code) {
    try { ws.close(code === 1005 ? 1000 : code); } catch {}
    this.broadcast();
  }
  webSocketError() { this.broadcast(); }

  sendError(ws, message) {
    ws.send(JSON.stringify({ type: 'error', message }));
  }

  broadcast() {
    if (!this.room) return;
    const sockets = this.ctx.getWebSockets().filter((s) => s.readyState === WebSocket.OPEN);
    const seatOf = (s) => this.seatFor(s.deserializeAttachment()?.token);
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
      const you = seatOf(s);
      const msg = { ...base, you };
      if (you) {
        msg.seatToken = this.room.seats[you]; // for the "play on your other devices" link
        if (this.room.invite) msg.invite = this.room.invite;
      } else if (this.room.invite && s.deserializeAttachment()?.invite === this.room.invite) {
        msg.canJoin = true; // this browser holds the invite and can take the open seat
      }
      try { s.send(JSON.stringify(msg)); } catch {}
    }
  }
}
