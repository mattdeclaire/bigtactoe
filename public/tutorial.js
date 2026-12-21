// An animated walkthrough of the rules for the home page. It plays scripted moves
// through the real game logic, so what it shows always matches how the game plays.
import { newState, isPlayable, applyMove, winningLine } from './logic.js';

// A mid-game position: each string is one small board, read left to right, top to bottom.
function position(boards, player, nextBoard) {
  const state = newState();
  state.cells = boards.map((s) => [...s].map((ch) => (ch === '.' ? null : ch)));
  state.boardResults = state.cells.map((cells) => {
    const line = winningLine(cells);
    return line ? cells[line[0]] : cells.every(Boolean) ? 'draw' : null;
  });
  state.player = player;
  state.nextBoard = nextBoard;
  return state;
}

const LATER = position([
  'X..O.....', '.O..X....', 'XXXO.O...',
  'O.......X', 'XO.O....X', '..O.X....',
  'XO.OX....', '....O..X.', '..O......',
], 'X', 6);

const SCENES = [
  {
    text: 'Every square of the big board is a small tic tac toe board.',
    setup: () => newState(),
    async play(t) {
      t.render({ free: false });
      for (let b = 0; b < 9; b++) {
        t.spot(b);
        await t.wait(260);
      }
      t.spot(null);
    },
  },
  {
    text: 'X goes first, and can play in any square of any board.',
    setup: () => newState(),
    async play(t) {
      await t.wait(700);
      await t.move(4, 2);
    },
  },
  {
    text: 'X played in the top-right square, so O must play in the top-right board.',
    setup: () => applyMove(newState(), 4, 2),
    async play(t) {
      t.render({ hideNext: true });
      await t.wait(500);
      await t.send(4, 2);
    },
  },
  {
    text: 'O plays in the bottom-left square, which sends X to the bottom-left board.',
    setup: () => applyMove(newState(), 4, 2),
    async play(t) {
      await t.wait(500);
      await t.move(2, 6, { hideNext: true });
      await t.send(2, 6);
    },
  },
  {
    text: 'Three in a row wins a small board, and claims that square of the big board.',
    setup: () => LATER,
    async play(t) {
      await t.wait(700);
      await t.move(6, 8);
    },
  },
  {
    text: 'If you\u2019re sent to a board that\u2019s already won or full, you can play in any open board.',
    setup: () => applyMove(LATER, 6, 8),
    async play(t) {
      await t.wait(500);
      await t.move(8, 6, { hideNext: true });
      await t.send(8, 6, { blocked: true });
    },
  },
  {
    text: 'Win three small boards in a row to win the game.',
    setup: () => applyMove(applyMove(LATER, 6, 8), 8, 6),
    async play(t) {
      await t.wait(700);
      await t.move(4, 4);
      await t.wait(2200);
    },
  },
];

class Cancelled extends Error {}

export function mountTutorial(root) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  root.innerHTML = `
    <div class="demo-stage">
      <div class="big-board demo-board" aria-hidden="true"></div>
      <svg class="demo-arrows" aria-hidden="true"></svg>
      <div class="demo-finger" aria-hidden="true"></div>
    </div>
    <p class="demo-caption" aria-live="polite"></p>
    <div class="demo-controls">
      <button type="button" class="demo-prev" aria-label="Previous step">&#8249;</button>
      <div class="demo-dots"></div>
      <button type="button" class="demo-next" aria-label="Next step">&#8250;</button>
      <button type="button" class="demo-pause"></button>
    </div>`;
  const stage = root.querySelector('.demo-stage');
  const boardEl = root.querySelector('.demo-board');
  const arrows = root.querySelector('.demo-arrows');
  const finger = root.querySelector('.demo-finger');
  const caption = root.querySelector('.demo-caption');
  const pauseEl = root.querySelector('.demo-pause');
  const dotsEl = root.querySelector('.demo-dots');
  const dots = SCENES.map((_, i) => {
    const dot = document.createElement('button');
    dot.type = 'button';
    dot.setAttribute('aria-label', `Step ${i + 1}`);
    dot.addEventListener('click', () => go(i));
    dotsEl.appendChild(dot);
    return dot;
  });

  let state = newState();
  let scene = 0;
  let run = 0; // bumped to cancel whatever scene is playing
  let playing = !reduced.matches;
  let visible = false;
  let done = false; // the current scene has played to the end

  const speed = () => (reduced.matches ? 0.25 : 1);

  const t = {
    wait(ms, id = run) {
      return new Promise((resolve, reject) => {
        setTimeout(() => (id === run ? resolve() : reject(new Cancelled())), ms * speed());
      });
    },
    render({ free = true, hideNext = false } = {}) {
      boardEl.innerHTML = '';
      const showNext = free && !hideNext;
      boardEl.classList.toggle('free-choice', showNext && !state.winner && state.nextBoard === null);
      for (let b = 0; b < 9; b++) {
        const small = document.createElement('div');
        small.className = 'small-board';
        if (showNext && isPlayable(state, b)) small.classList.add('active');
        if (state.winLine?.includes(b)) small.classList.add('win-line', 'win-' + state.winner.toLowerCase());
        for (let c = 0; c < 9; c++) {
          const cell = document.createElement('div');
          cell.className = 'cell';
          const v = state.cells[b][c];
          if (v) {
            cell.textContent = v;
            cell.classList.add('mark-' + v.toLowerCase());
          }
          if (state.lastMove?.b === b && state.lastMove?.c === c) cell.classList.add('last-move');
          small.appendChild(cell);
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
    },
    spot(b) {
      [...boardEl.children].forEach((el, i) => el.classList.toggle('demo-spot', i === b));
    },
    center(el) {
      const s = stage.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      return { x: r.left - s.left + r.width / 2, y: r.top - s.top + r.height / 2 };
    },
    cellEl(b, c) { return boardEl.children[b].children[c]; },
    // The finger moves to a cell and taps it, and the mark appears.
    async move(b, c, opts = {}) {
      const id = run;
      const p = t.center(t.cellEl(b, c));
      finger.classList.add('shown');
      finger.style.transform = `translate(${p.x}px, ${p.y}px)`;
      await t.wait(750, id);
      finger.classList.add('tap');
      await t.wait(180, id);
      state = applyMove(state, b, c);
      t.render(opts);
      t.cellEl(b, c).classList.add('demo-pop');
      if (state.boardResults[b]) boardEl.children[b].querySelector('.winner-overlay').classList.add('demo-pop');
      finger.classList.remove('tap');
      await t.wait(350, id);
      finger.classList.remove('shown');
      await t.wait(700, id);
    },
    // An arrow from the square just played to the board it sends the next player to.
    async send(b, c, { blocked = false } = {}) {
      const id = run;
      const from = t.center(t.cellEl(b, c));
      const to = t.center(boardEl.children[c]);
      const s = stage.getBoundingClientRect();
      arrows.setAttribute('viewBox', `0 0 ${s.width} ${s.height}`);
      const dx = to.x - from.x;
      const dy = to.y - from.y;
      const len = Math.hypot(dx, dy);
      const end = { x: to.x - (dx / len) * 14, y: to.y - (dy / len) * 14 };
      // Bend the arrow a little so it doesn't run along the grid lines.
      const mid = { x: (from.x + end.x) / 2 - dy * 0.18, y: (from.y + end.y) / 2 + dx * 0.18 };
      arrows.innerHTML = `
        <defs><marker id="demo-head" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
          <path d="M0,0 L10,5 L0,10 z" /></marker></defs>
        <circle cx="${from.x}" cy="${from.y}" r="${t.cellEl(b, c).offsetWidth * 0.55}" />
        <path class="demo-arrow" d="M${from.x},${from.y} Q${mid.x},${mid.y} ${end.x},${end.y}" marker-end="url(#demo-head)" />`;
      const path = arrows.querySelector('.demo-arrow');
      const total = path.getTotalLength();
      path.style.strokeDasharray = total;
      path.style.strokeDashoffset = total;
      path.getBoundingClientRect();
      path.style.strokeDashoffset = 0;
      arrows.classList.add('shown');
      await t.wait(900, id);
      if (blocked) {
        boardEl.children[c].classList.add('demo-blocked');
        await t.wait(1100, id);
        arrows.classList.remove('shown');
        boardEl.children[c].classList.remove('demo-blocked');
      }
      t.render();
      await t.wait(blocked ? 300 : 1400, id);
      arrows.classList.remove('shown');
    },
  };

  function clearEffects() {
    arrows.classList.remove('shown');
    finger.classList.remove('shown', 'tap');
  }

  async function go(i) {
    const id = ++run;
    done = false;
    scene = (i + SCENES.length) % SCENES.length;
    clearEffects();
    state = SCENES[scene].setup();
    caption.textContent = SCENES[scene].text;
    dots.forEach((d, j) => d.setAttribute('aria-current', j === scene ? 'step' : 'false'));
    t.render();
    try {
      await SCENES[scene].play(t);
      await t.wait(scene === 1 ? 1200 : 2000, id);
    } catch (e) {
      if (e instanceof Cancelled) return;
      throw e;
    }
    if (id !== run) return;
    done = true;
    if (playing && visible) go(scene + 1);
  }

  function setPlaying(on) {
    playing = on;
    pauseEl.textContent = on ? 'Pause' : 'Play';
    pauseEl.setAttribute('aria-pressed', String(!on));
    // A paused scene that already played out moves on to the next one.
    if (on && visible && done) go(scene + 1);
  }

  root.querySelector('.demo-prev').addEventListener('click', () => go(scene - 1));
  root.querySelector('.demo-next').addEventListener('click', () => go(scene + 1));
  pauseEl.addEventListener('click', () => setPlaying(!playing));

  // Start when the guide scrolls into view, and stop when it leaves.
  let started = false;
  new IntersectionObserver(([entry]) => {
    const was = visible;
    visible = entry.isIntersecting;
    if (visible && !started) {
      started = true;
      go(0);
    } else if (visible && !was && playing) {
      go(scene);
    }
  }, { threshold: 0.4 }).observe(stage);

  setPlaying(playing);
  state = SCENES[0].setup();
  caption.textContent = SCENES[0].text;
  t.render({ free: false });
}
