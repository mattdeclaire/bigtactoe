import { newState, isPlayable, applyMove, replay } from './logic.js';

// Pages: / is the home page, /new picks how to play (a game on this device is played
// right there), and online games live at /g/<code>.
// A static copy of the site (GitHub Pages) serves it from a folder, with no server for
// online games; index.html sets <base> to that folder.
const BASE = new URL(document.baseURI).pathname;
const staticCopy = BASE !== '/';
// The static copy has no /new page, so its links to it use ?page=new instead.
if (staticCopy) {
  for (const a of document.querySelectorAll('a[href^="new"]')) a.href = '?page=new' + a.hash;
}
const roomMatch = location.pathname.match(/^\/g\/([a-z0-9]{6})\/?$/);
const roomCode = roomMatch ? roomMatch[1] : null;

const boardEl = document.getElementById('board');
const statusEl = document.getElementById('status');
const undoEl = document.getElementById('undo');
const resetEl = document.getElementById('reset');
const gameOverEl = document.getElementById('game-over');
const gameOverTitle = document.getElementById('game-over-title');
const playAgainEl = document.getElementById('play-again');
const gameOverUndoEl = document.getElementById('game-over-undo');
const onlineEl = document.getElementById('online');
const shareEl = document.getElementById('share');
const shareLinkEl = document.getElementById('share-link');
const copyEl = document.getElementById('copy-link');
const joinEl = document.getElementById('join');
const joinButtonEl = document.getElementById('join-game');
const devicesEl = document.getElementById('devices');
const privateLinkEl = document.getElementById('private-link');
const copyPrivateEl = document.getElementById('copy-private');
const playersEl = document.getElementById('players');
const toastEl = document.getElementById('toast');
const gameEl = document.getElementById('game');
const rulesEl = document.getElementById('rules');

function markSpan(p) {
  return `<span class="mark-${p.toLowerCase()}">${p}</span>`;
}

let state = newState();
let dismissedFor = null; // the finished game whose game-over card was dismissed

// --- Local play -------------------------------------------------------------

// A game on one device has no URL. Its moves are kept in localStorage so a reload
// doesn't lose it, and so it can be moved online later.
const LOCAL_KEY = 'bigtactoe-local';

const local = {
  moves: [],
  history: [],
  canUndo: () => local.history.length > 0,
  canNewGame: () => true,
  canPlay: () => true,
  play(b, c) {
    const next = applyMove(state, b, c);
    if (!next) return;
    local.history.push(state);
    local.moves.push([b, c]);
    state = next;
    local.save();
    render();
  },
  undo() {
    if (!local.history.length) return;
    state = local.history.pop();
    local.moves.pop();
    local.save();
    render();
  },
  newGame() {
    local.history = [];
    local.moves = [];
    state = newState();
    local.save();
    render();
  },
  save() {
    try {
      if (local.moves.length) localStorage.setItem(LOCAL_KEY, JSON.stringify(local.moves));
      else localStorage.removeItem(LOCAL_KEY);
    } catch {}
  },
  restore() {
    let moves = [];
    try { moves = JSON.parse(localStorage.getItem(LOCAL_KEY)) || []; } catch {}
    if (!Array.isArray(moves)) return;
    for (const [b, c] of moves) {
      const next = applyMove(state, b, c);
      if (!next) break;
      local.history.push(state);
      local.moves.push([b, c]);
      state = next;
    }
  },
};

// --- Online play ------------------------------------------------------------

const online = {
  ws: null,
  info: null, // the latest message from the server
  retry: 0,
  connected: false,
  missing: false,
  connect() {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${location.host}/api/games/${roomCode}/ws`);
    online.ws = ws;
    ws.addEventListener('open', () => { online.retry = 0; online.connected = true; });
    ws.addEventListener('message', (e) => {
      const msg = JSON.parse(e.data);
      if (msg.type === 'state') {
        online.info = msg;
        state = msg.state;
        render();
      } else if (msg.type === 'missing') {
        online.missing = true;
        ws.close();
        render();
      } else if (msg.type === 'error') {
        toast(msg.message);
      }
    });
    ws.addEventListener('close', () => {
      online.connected = false;
      render();
      if (online.missing) return;
      const delay = Math.min(10000, 500 * 2 ** online.retry++);
      setTimeout(online.connect, delay);
    });
  },
  send(msg) {
    if (online.ws?.readyState === WebSocket.OPEN) online.ws.send(JSON.stringify(msg));
  },
  you: () => online.info?.you ?? null,
  canPlay: () => online.connected && online.you() !== null && online.you() === state.player,
  canUndo: () => online.connected && online.you() !== null && (online.info?.moveCount ?? 0) > 0 && state.player !== online.you(),
  canNewGame: () => online.connected && online.you() !== null && online.info.seated.X && online.info.seated.O && (Boolean(state.winner) || online.info?.moveCount === 0),
  play: (b, c) => online.send({ type: 'move', b, c }),
  undo: () => online.send({ type: 'undo' }),
  newGame: () => online.send({ type: 'newGame' }),
};

const mode = roomCode ? online : local;

// --- Rendering --------------------------------------------------------------

function statusText() {
  if (state.winner === 'draw') return "It's a draw.";
  if (state.winner) {
    if (mode === online && online.you()) return state.winner === online.you() ? 'You win!' : `${markSpan(state.winner)} wins.`;
    return `${markSpan(state.winner)} wins!`;
  }
  const where = state.nextBoard === null ? 'any open board' : 'the highlighted board';
  if (mode === online) {
    if (online.missing) return "This game doesn't exist, or it has expired.";
    if (!online.info) return 'Connecting…';
    const you = online.you();
    if (online.info.canJoin) return `Join to play as ${markSpan(online.info.seated.X ? 'O' : 'X')}.`;
    if (you && !online.info.seated[you === 'X' ? 'O' : 'X']) return 'Waiting for a friend to join…';
    if (you === state.player) return `Your turn (${markSpan(you)}): play in ${where}`;
    if (you) return `Waiting for ${markSpan(state.player)} to play…`;
  }
  return `${markSpan(state.player)} to play in ${where}`;
}

function renderOnline() {
  onlineEl.hidden = mode !== online;
  if (mode !== online) return;
  const info = online.info;
  const you = online.you();
  const them = you === 'X' ? 'O' : 'X';
  shareEl.hidden = !info?.invite;
  joinEl.hidden = !info?.canJoin;
  if (info?.invite) showInvite(`${location.origin}/g/${roomCode}/join/${info.invite}`);
  devicesEl.hidden = !info?.seatToken;
  if (info?.seatToken) privateLinkEl.value = `${location.origin}/g/${roomCode}/p/${info.seatToken}`;
  const parts = [];
  if (online.missing) {
    playersEl.innerHTML = '';
    return;
  }
  if (!online.connected) parts.push('<span class="offline">Reconnecting…</span>');
  if (info) {
    if (you) {
      parts.push(`You are ${markSpan(you)}`);
      if (info.seated[them]) parts.push(info.online[them] ? 'Your friend is here' : '<span class="offline">Your friend is away</span>');
    } else {
      parts.push('You are watching');
    }
    if (info.watchers > (you ? 0 : 1)) parts.push(`${info.watchers - (you ? 0 : 1)} watching`);
  }
  playersEl.innerHTML = parts.join(' · ');
}

function render() {
  statusEl.innerHTML = statusText();
  statusEl.classList.toggle('game-ended', Boolean(state.winner));
  undoEl.disabled = !mode.canUndo();
  resetEl.disabled = !mode.canNewGame();
  gameOverUndoEl.hidden = !mode.canUndo();
  playAgainEl.disabled = !mode.canNewGame();
  renderOnline();

  const myTurn = mode.canPlay();
  boardEl.innerHTML = '';
  boardEl.classList.toggle('free-choice', !state.winner && state.nextBoard === null);
  boardEl.classList.toggle('their-turn', !myTurn && !state.winner);
  for (let b = 0; b < 9; b++) {
    const small = document.createElement('div');
    const playable = isPlayable(state, b);
    small.className = 'small-board ' + (playable ? 'active' : 'inactive');
    if (state.winLine && state.winLine.includes(b)) {
      small.classList.add('win-line', 'win-' + state.winner.toLowerCase());
    }

    for (let c = 0; c < 9; c++) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cell';
      const v = state.cells[b][c];
      if (v) {
        btn.textContent = v;
        btn.classList.add('mark-' + v.toLowerCase());
      }
      btn.disabled = !playable || !myTurn || Boolean(v);
      if (state.lastMove && state.lastMove.b === b && state.lastMove.c === c) {
        btn.classList.add('last-move');
      }
      btn.setAttribute('aria-label', `Board ${b + 1}, cell ${c + 1}${v ? ', ' + v : ''}`);
      btn.addEventListener('click', () => mode.play(b, c));
      small.appendChild(btn);
    }

    const result = state.boardResults[b];
    if (result) {
      const overlay = document.createElement('div');
      overlay.className = 'winner-overlay ' + (result === 'draw' ? 'draw' : 'mark-' + result.toLowerCase());
      overlay.textContent = result === 'draw' ? 'Draw' : result;
      small.appendChild(overlay);
    }

    boardEl.appendChild(small);
  }

  const gameKey = state.winner ? JSON.stringify(state.lastMove) + state.winner : null;
  if (state.winner && dismissedFor !== gameKey) showGameOver();
  else gameOverEl.hidden = true;
}

function showGameOver() {
  gameOverEl.hidden = false;
  gameOverEl.className = 'game-over ' + (state.winner === 'draw' ? 'draw' : 'win-' + state.winner.toLowerCase());
  if (state.winner === 'draw') gameOverTitle.innerHTML = "It's a draw!";
  else if (mode === online && online.you()) {
    gameOverTitle.innerHTML = state.winner === online.you() ? 'You win the game!' : `${markSpan(state.winner)} wins the game.`;
  } else gameOverTitle.innerHTML = `${markSpan(state.winner)} wins the game!`;
}

let toastTimer;
function toast(text) {
  toastEl.textContent = text;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.hidden = true; }, 2500);
}

// --- Controls ---------------------------------------------------------------

playAgainEl.addEventListener('click', () => { dismissedFor = null; mode.newGame(); });
document.getElementById('dismiss').addEventListener('click', () => {
  dismissedFor = JSON.stringify(state.lastMove) + state.winner;
  gameOverEl.hidden = true;
});
resetEl.addEventListener('click', () => mode.newGame());
undoEl.addEventListener('click', () => mode.undo());
gameOverUndoEl.addEventListener('click', () => mode.undo());
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && mode.canUndo()) {
    e.preventDefault();
    mode.undo();
  }
});

// --- Going online -------------------------------------------------------------

const goOnlineEl = document.getElementById('go-online');
const goOnlineTextEl = document.getElementById('go-online-text');

let carryMoves = false; // whether going online takes the game on this device with it

function askSide(carry) {
  carryMoves = carry && local.moves.length > 0 && !state.winner;
  goOnlineTextEl.textContent = carryMoves
    ? 'Move this game online to finish it on two devices. Which side are you?'
    : 'Start a game online. Which side do you want?';
  goOnlineEl.showModal();
}

document.getElementById('play-online').addEventListener('click', () => askSide(true));
document.getElementById('go-online-cancel').addEventListener('click', () => goOnlineEl.close());
for (const btn of goOnlineEl.querySelectorAll('[data-seat]')) {
  btn.addEventListener('click', () => goOnline(btn.dataset.seat));
}

async function goOnline(seat) {
  for (const b of goOnlineEl.querySelectorAll('button')) b.disabled = true;
  try {
    const moves = carryMoves ? local.moves : [];
    const res = await fetch('/api/games', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ moves, seat }),
    });
    if (!res.ok) throw new Error(await res.text());
    const { code } = await res.json();
    if (carryMoves) {
      local.moves = [];
      local.save(); // the game lives online now
    }
    location.href = `/g/${code}`;
  } catch {
    toast("Couldn't start an online game. Try again.");
    for (const b of goOnlineEl.querySelectorAll('button')) b.disabled = false;
  }
}

// Shows the invite link and a QR code for it, so the other player can scan it.
let invitedLink = null;
async function showInvite(link) {
  shareLinkEl.value = link;
  if (link === invitedLink) return;
  invitedLink = link;
  try {
    const { default: qrcode } = await import('./vendor/qrcode.mjs');
    const qr = qrcode(0, 'M');
    qr.addData(link);
    qr.make();
    document.getElementById('invite-qr').innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true, alt: 'QR code for the invite link' });
  } catch {}
}

// Takes the open seat with the invite this browser was given, then reconnects as that player.
async function joinGame() {
  joinButtonEl.disabled = true;
  try {
    const res = await fetch(`/api/games/${roomCode}/join`, { method: 'POST' });
    if (!res.ok) toast((await res.text()) || "Couldn't join this game.");
  } catch {
    toast("Couldn't reach the game. Try again.");
  }
  joinButtonEl.disabled = false;
  online.retry = 0;
  online.ws?.close(); // the close handler reconnects, now with the seat cookie
}

async function copyLink(input, { share = false } = {}) {
  try {
    if (share && navigator.share && matchMedia('(pointer: coarse)').matches) {
      await navigator.share({ title: 'Big Tac Toe', text: 'Play Big Tac Toe with me', url: input.value });
      return;
    }
    await navigator.clipboard.writeText(input.value);
    toast('Link copied');
  } catch (e) {
    if (e?.name !== 'AbortError') input.select();
  }
}

if (staticCopy) document.getElementById('play-online').hidden = true;
if (mode === online) {
  document.getElementById('play-online').hidden = true;
  document.getElementById('play-local').hidden = false;
  copyEl.addEventListener('click', () => copyLink(shareLinkEl, { share: true }));
  copyPrivateEl.addEventListener('click', () => copyLink(privateLinkEl));
  joinButtonEl.addEventListener('click', joinGame);
  online.connect();
}
else {
  const path = new URLSearchParams(location.search).get('page') === 'new'
    ? '/new' : '/' + location.pathname.slice(BASE.length);
  const page = path.replace(/\/+$/, '') || '/';
  const hasSaved = (() => { try { return Boolean(localStorage.getItem(LOCAL_KEY)); } catch { return false; } })();
  const views = { home: document.getElementById('home'), newGame: document.getElementById('new-game') };
  const show = (name) => {
    views.home.hidden = name !== 'home';
    views.newGame.hidden = name !== 'newGame';
    gameEl.hidden = name !== 'game';
    rulesEl.hidden = name !== 'game';
  };
  const playLocal = (resume) => {
    try { sessionStorage.setItem('bigtactoe-playing', '1'); } catch {} // a reload keeps playing
    if (resume) local.restore();
    else local.newGame();
    show('game');
    render();
  };

  if (page === '/new') {
    document.getElementById('choose-local').addEventListener('click', () => playLocal(false));
    document.getElementById('choose-online').addEventListener('click', () => askSide(false));
    document.getElementById('choose-online').disabled = staticCopy;
    document.getElementById('online-unavailable').hidden = !staticCopy;
    const cont = document.getElementById('continue-local');
    cont.hidden = !hasSaved;
    cont.addEventListener('click', () => playLocal(true));
    // Reloading mid-game keeps playing; opening /new afresh asks again.
    const reloaded = performance.getEntriesByType('navigation')[0]?.type === 'reload';
    let playing = false;
    try { playing = reloaded && sessionStorage.getItem('bigtactoe-playing') === '1'; } catch {}
    if ((location.hash === '#continue' || playing) && hasSaved) {
      history.replaceState(null, '', staticCopy ? '?page=new' : '/new');
      playLocal(true);
    } else {
      try { sessionStorage.removeItem('bigtactoe-playing'); } catch {}
      show('newGame');
    }
  } else {
    try { sessionStorage.removeItem('bigtactoe-playing'); } catch {}
    document.getElementById('home-rules').innerHTML = rulesEl.querySelector('ul').innerHTML;
    document.getElementById('home-continue').hidden = !hasSaved;
    show('home');
    import('./tutorial.js').then(({ mountTutorial }) => mountTutorial(document.getElementById('how-to-play')));
  }
}
if (mode === online) {
  gameEl.hidden = false;
  rulesEl.hidden = false;
}
render();
