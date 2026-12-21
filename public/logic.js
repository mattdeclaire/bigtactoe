// Game rules for Big Tac Toe, shared by the browser and the online game server.

const LINES = [
  [0, 1, 2], [3, 4, 5], [6, 7, 8],
  [0, 3, 6], [1, 4, 7], [2, 5, 8],
  [0, 4, 8], [2, 4, 6],
];

// Returns the winning line [a, b, c] if one player owns all three cells, else null.
export function winningLine(cells) {
  for (const line of LINES) {
    const [a, b, c] = line;
    if (cells[a] && cells[a] !== 'draw' && cells[a] === cells[b] && cells[a] === cells[c]) {
      return line;
    }
  }
  return null;
}

export function newState() {
  return {
    cells: Array.from({ length: 9 }, () => Array(9).fill(null)), // cells[board][cell]
    boardResults: Array(9).fill(null), // null | 'X' | 'O' | 'draw'
    player: 'X',
    nextBoard: null, // index of the board the player must play in, or null for any open board
    winner: null, // null | 'X' | 'O' | 'draw'
    winLine: null, // the three big cells that won the game
    lastMove: null, // { b, c } of the most recent play
  };
}

export function isBoardOpen(state, b) {
  return state.boardResults[b] === null;
}

export function isPlayable(state, b) {
  if (state.winner || !isBoardOpen(state, b)) return false;
  return state.nextBoard === null || state.nextBoard === b;
}

export function isLegalMove(state, b, c) {
  return Number.isInteger(b) && Number.isInteger(c) && b >= 0 && b < 9 && c >= 0 && c < 9 &&
    isPlayable(state, b) && !state.cells[b][c];
}

// Returns the state after the current player plays cell c of board b, or null if the move is illegal.
export function applyMove(prev, b, c) {
  if (!isLegalMove(prev, b, c)) return null;
  const state = structuredClone(prev);
  state.cells[b][c] = state.player;
  state.lastMove = { b, c };

  // Resolve the small board.
  const smallLine = winningLine(state.cells[b]);
  if (smallLine) state.boardResults[b] = state.cells[b][smallLine[0]];
  else if (state.cells[b].every(Boolean)) state.boardResults[b] = 'draw';

  // Resolve the big board.
  const bigLine = winningLine(state.boardResults);
  if (bigLine) {
    state.winner = state.boardResults[bigLine[0]];
    state.winLine = bigLine;
  } else if (state.boardResults.every((r) => r !== null)) state.winner = 'draw';

  // The opponent is sent to the big cell matching the small cell just played.
  // If that board is already won or full, they may play in any open board.
  state.nextBoard = isBoardOpen(state, c) ? c : null;
  state.player = state.player === 'X' ? 'O' : 'X';
  return state;
}

// Rebuilds the state from a list of [b, c] moves.
export function replay(moves) {
  let state = newState();
  for (const [b, c] of moves) state = applyMove(state, b, c) ?? state;
  return state;
}
