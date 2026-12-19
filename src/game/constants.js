/**
 * Spatial, chess rule, material scoring, and projectile calibration constants
 * for The Walnut Court — Slingshot Real Chess.
 */

export const WORLD_SCALE = 10;

export const SQUARE_SIZE_M = 0.06;
export const SQUARE_SIZE = SQUARE_SIZE_M * WORLD_SCALE; // 0.60 world units per square
export const BOARD_HALF_FIELD = 4 * SQUARE_SIZE; // 2.40 (playing grid edge)
export const BOARD_WIDTH = 0.608 * WORLD_SCALE; // 6.08 (outer ogee frame)
export const BOARD_SURFACE_Y = 0.0;

// Ballistic Slingshot Calibration (exact algebraic landing parity)
export const GRAVITY_Y = -16.2;
export const MAX_PULL_DISTANCE = 2.15;
export const CANCEL_PULL_NORM = 0.055; // Inside ~0.6 squares safely cancels pull
export const MAX_THROW_SQUARES = 10.8; // Diagonal corner-to-corner = 9.90 sq (+ overshoot headroom)
export const TRAJECTORY_DOT_COUNT = 22;

export const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

export const PIECE_NAMES = {
  p: 'Pawn',
  n: 'Knight',
  b: 'Bishop',
  r: 'Rook',
  q: 'Queen',
  k: 'King',
};

export const PIECE_VALUES = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 0,
};

export const PIECE_GLYPHS = {
  w: { k: '♔', q: '♕', r: '♖', b: '♗', n: '♘', p: '♙' },
  b: { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' },
};

export const PIECE_PHYSICS_CONFIG = {
  p: { loftDeg: 30, mass: 1.05, spinRate: 3.5, flightTimeMin: 0.30, flightTimeMax: 0.52 },
  n: { loftDeg: 48, mass: 1.95, spinRate: 6.2, flightTimeMin: 0.44, flightTimeMax: 0.68 },
  b: { loftDeg: 25, mass: 1.75, spinRate: 4.0, flightTimeMin: 0.32, flightTimeMax: 0.65 },
  r: { loftDeg: 28, mass: 3.15, spinRate: 2.2, flightTimeMin: 0.34, flightTimeMax: 0.68 },
  q: { loftDeg: 31, mass: 2.65, spinRate: 4.4, flightTimeMin: 0.34, flightTimeMax: 0.72 },
  k: { loftDeg: 32, mass: 2.35, spinRate: 2.0, flightTimeMin: 0.32, flightTimeMax: 0.48 },
};

export const CAMERA_STATES = {
  HERO_IDLE: 'HERO_IDLE',
  SCROLL_MORPH: 'SCROLL_MORPH',
  AIM_READY: 'AIM_READY',
  FOLLOW_FLIGHT: 'FOLLOW_FLIGHT',
  CAPTURE_IMPACT: 'CAPTURE_IMPACT',
  RETURN_TO_AIM: 'RETURN_TO_AIM',
};

export const CAMERA_PRESETS = [
  { id: 1, key: '1', name: 'Classic 3/4', desc: 'Balanced slingshot depth view' },
  { id: 2, key: '2', name: 'Top-Down', desc: 'Overhead 8×8 tactical scan (~83°)' },
  { id: 3, key: '3', name: 'Behind Piece', desc: 'Low first-person aim angle' },
  { id: 4, key: '4', name: 'Broadcast Side', desc: 'Side elevation to judge arc height' },
  { id: 5, key: '5', name: 'Dynamic Follow', desc: 'Tracks throw & holds capture impact' },
];

export function assetKeyFromChessPiece(color, type) {
  const side = color === 'w' ? 'light' : 'dark';
  const typeMap = {
    k: 'king',
    q: 'queen',
    r: 'rook',
    b: 'bishop',
    n: 'knight',
    p: 'pawn',
  };
  return `${side}_${typeMap[type]}`;
}

export function squareToWorldXZ(square) {
  const fileIdx = FILES.indexOf(square[0].toLowerCase());
  const rankIdx = parseInt(square[1], 10) - 1;
  if (fileIdx < 0 || Number.isNaN(rankIdx) || rankIdx < 0 || rankIdx > 7) {
    throw new Error(`Invalid square: ${square}`);
  }
  return {
    x: (fileIdx - 3.5) * SQUARE_SIZE,
    z: (3.5 - rankIdx) * SQUARE_SIZE,
  };
}

export function worldXZToSquare(x, z) {
  // Outside exact 8x8 playing field bounds (+/- 2.40) -> out of bounds
  if (
    Math.abs(x) > BOARD_HALF_FIELD + 0.04 ||
    Math.abs(z) > BOARD_HALF_FIELD + 0.04
  ) {
    return null;
  }
  const fileIdx = Math.max(0, Math.min(7, Math.floor((x + BOARD_HALF_FIELD) / SQUARE_SIZE)));
  const rankFromTop = Math.max(0, Math.min(7, Math.floor((z + BOARD_HALF_FIELD) / SQUARE_SIZE)));
  const rankIdx = 7 - rankFromTop;
  return `${FILES[fileIdx]}${rankIdx + 1}`;
}

export function computeBallisticForDisplacement(startPos, destXZ, pieceType) {
  const cfg = PIECE_PHYSICS_CONFIG[pieceType] || PIECE_PHYSICS_CONFIG.p;
  const dx = destXZ.x - startPos.x;
  const dz = destXZ.z - startPos.z;
  const groundDist = Math.hypot(dx, dz);
  const gAbs = Math.abs(GRAVITY_Y);
  const theta = (cfg.loftDeg * Math.PI) / 180;
  const sin2Theta = Math.max(Math.sin(2 * theta), 0.25);

  const idealSpeed = Math.sqrt((groundDist * gAbs) / sin2Theta);
  const idealDuration = (2 * idealSpeed * Math.sin(theta)) / gAbs;
  const duration = Math.max(cfg.flightTimeMin, Math.min(cfg.flightTimeMax, idealDuration || cfg.flightTimeMin));

  const startY = startPos.y || 0;
  const vx = dx / duration;
  const vz = dz / duration;
  // Solves startY + vy*T + 0.5*GRAVITY_Y*T^2 = BOARD_SURFACE_Y identically for preview & launch
  const vy = (BOARD_SURFACE_Y - startY - 0.5 * GRAVITY_Y * duration * duration) / duration;

  return {
    vx,
    vy,
    vz,
    duration,
    groundDist,
    squaresDist: groundDist / SQUARE_SIZE,
  };
}
