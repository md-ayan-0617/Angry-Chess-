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

export function isMobilePhoneViewport(width) {
  if (typeof width === 'number') return width < 768;
  if (typeof window !== 'undefined') {
    if (typeof window.matchMedia === 'function') {
      return window.matchMedia('(max-width: 767px)').matches;
    }
    return window.innerWidth < 768;
  }
  return false;
}

/**
 * Mobile-only (<768px) performance profile so phones stay at silky 60 FPS
 * while desktop (>=768px) retains 100% untouched visual fidelity, shadows, PMREM blur,
 * full particles, idle motion, and physics cadence.
 */
export function computeMobilePerformanceProfile(isMobile, devicePixelRatio = 1) {
  const dpr = Math.max(devicePixelRatio || 1, 1);
  if (!isMobile) {
    return {
      isMobile: false,
      maxPixelRatio: Math.min(dpr, 2),
      shadowsEnabled: true,
      useStudioEnvMap: true,
      particleScale: 1,
      maxParticles: 72,
      enableIdleMotion: true,
      physicsTimeStep: 1 / 60,
      maxPhysicsSubsteps: 4,
      enableHitstop: true,
      knockbackMaxLife: 2.2,
    };
  }
  return {
    isMobile: true,
    maxPixelRatio: Math.min(dpr, 1.5),
    shadowsEnabled: false,
    useStudioEnvMap: false,
    particleScale: 0.25,
    maxParticles: 16,
    enableIdleMotion: false,
    physicsTimeStep: 1 / 45,
    maxPhysicsSubsteps: 2,
    enableHitstop: false,
    knockbackMaxLife: 1.25,
  };
}

export const BLENDER_CAMERA_LIMITS = {
  dampingFactor: 0.06,
  minPolarAngle: 0.05,
  maxPolarAngle: Math.PI - 0.1,
  arenaMinDistance: 0.85,
  arenaMaxDistance: 24.0,
  arenaMaxDistanceCompact: 26.0,
  heroMinDistance: 1.0,
  heroMaxDistance: 22.0,
  panBoundsMin: [-6.5, -2.2, -6.5],
  panBoundsMax: [6.5, 4.5, 6.5],
};

/**
 * Computes responsive vertical FOV, Hero 360 showcase pose, and Arena layout offsets
 * so the 608mm chessboard never clips horizontally on 360px–430px phones, landscape phones,
 * tablets, or desktop screens.
 */
export function computeResponsiveViewportProfile(width, height, sidePanelVisible = true) {
  const w = Math.max(width || 1280, 1);
  const h = Math.max(height || 720, 1);
  const aspect = w / h;
  const fullView = sidePanelVisible === false;

  const isPortrait = aspect < 1.0;
  const isMobilePhone = w < 768;
  const isLandscapeShort = h <= 560 && aspect >= 1.25;
  const isPhonePortrait = isMobilePhone && isPortrait;
  const isTabletCompact = (w <= 1024 || isLandscapeShort) && !isPhonePortrait;
  const isCompact = w <= 1024 || isLandscapeShort;

  let fov = 38;
  if (aspect < 1.15) {
    const tanHalfBase = Math.tan((38 * Math.PI) / 360);
    const scaleFactor = Math.pow(1.15 / Math.max(aspect, 0.42), 0.56);
    const rawFov = (2 * Math.atan(tanHalfBase * scaleFactor) * 180) / Math.PI;
    fov = Math.min(58, Math.max(38, rawFov));
  } else if (isLandscapeShort) {
    fov = 43;
  }

  let hero;
  if (!isCompact) {
    hero = {
      pos: [5.05, 4.35, 8.35],
      target: [0, 0.12, 0],
      boardScale: 0.84,
      viewOffsetXFrac: -0.2,
      viewOffsetYFrac: 0,
      minDistance: BLENDER_CAMERA_LIMITS.heroMinDistance,
      maxDistance: BLENDER_CAMERA_LIMITS.heroMaxDistance,
    };
  } else if (isLandscapeShort) {
    hero = {
      pos: [4.6, 4.2, 8.6],
      target: [0, 0.12, 0],
      boardScale: 0.76,
      viewOffsetXFrac: -0.22,
      viewOffsetYFrac: 0.04,
      minDistance: BLENDER_CAMERA_LIMITS.heroMinDistance,
      maxDistance: BLENDER_CAMERA_LIMITS.heroMaxDistance,
    };
  } else if (isPhonePortrait) {
    hero = {
      pos: [3.6, 6.1, 11.8],
      target: [0, 0.12, 0],
      boardScale: 0.64,
      viewOffsetXFrac: 0,
      viewOffsetYFrac: 0.17,
      minDistance: BLENDER_CAMERA_LIMITS.heroMinDistance,
      maxDistance: BLENDER_CAMERA_LIMITS.heroMaxDistance,
    };
  } else {
    hero = {
      pos: [3.6, 5.2, 9.8],
      target: [0, 0.12, 0],
      boardScale: 0.72,
      viewOffsetXFrac: 0,
      viewOffsetYFrac: 0.1,
      minDistance: BLENDER_CAMERA_LIMITS.heroMinDistance,
      maxDistance: BLENDER_CAMERA_LIMITS.heroMaxDistance,
    };
  }

  let arena;
  if (!isCompact) {
    arena = fullView
      ? {
          boardX: 0.0,
          boardY: -0.18,
          boardScale: 1.0,
          camPos: [0.0, 5.15, 8.75],
          lookAt: [0.0, 0.06, -0.12],
          viewOffsetXFrac: 0,
          viewOffsetYFrac: 0,
          minDistance: BLENDER_CAMERA_LIMITS.arenaMinDistance,
          maxDistance: BLENDER_CAMERA_LIMITS.arenaMaxDistance,
          presetSideDist: 9.25,
          presetSideHeight: 2.85,
          presetTopHeight: 8.85,
          presetBehindPull: 2.35,
          presetBehindHeight: 1.32,
          presetFollowPos: [0.0, 3.55, 7.25],
        }
      : {
          boardX: -1.1,
          boardY: -0.22,
          boardScale: 0.9,
          camPos: [0.58, 5.05, 8.75],
          lookAt: [0.18, 0.08, -0.15],
          viewOffsetXFrac: 0,
          viewOffsetYFrac: 0,
          minDistance: BLENDER_CAMERA_LIMITS.arenaMinDistance,
          maxDistance: BLENDER_CAMERA_LIMITS.arenaMaxDistance,
          presetSideDist: 8.65,
          presetSideHeight: 2.75,
          presetTopHeight: 8.65,
          presetBehindPull: 2.28,
          presetBehindHeight: 1.28,
          presetFollowPos: [0.16, 3.45, 7.15],
        };
  } else if (isLandscapeShort) {
    arena = fullView
      ? {
          boardX: 0.0,
          boardY: -0.12,
          boardScale: 0.92,
          camPos: [0.0, 4.65, 8.25],
          lookAt: [0.0, 0.06, -0.12],
          viewOffsetXFrac: 0,
          viewOffsetYFrac: 0,
          minDistance: BLENDER_CAMERA_LIMITS.arenaMinDistance,
          maxDistance: BLENDER_CAMERA_LIMITS.arenaMaxDistanceCompact,
          presetSideDist: 8.35,
          presetSideHeight: 2.68,
          presetTopHeight: 8.65,
          presetBehindPull: 2.5,
          presetBehindHeight: 1.38,
          presetFollowPos: [0.0, 3.65, 7.45],
        }
      : {
          boardX: -1.25,
          boardY: -0.14,
          boardScale: 0.84,
          camPos: [0.15, 4.45, 7.95],
          lookAt: [-0.15, 0.08, -0.15],
          viewOffsetXFrac: 0,
          viewOffsetYFrac: 0,
          minDistance: BLENDER_CAMERA_LIMITS.arenaMinDistance,
          maxDistance: BLENDER_CAMERA_LIMITS.arenaMaxDistanceCompact,
          presetSideDist: 7.65,
          presetSideHeight: 2.55,
          presetTopHeight: 8.4,
          presetBehindPull: 2.45,
          presetBehindHeight: 1.35,
          presetFollowPos: [-0.45, 3.55, 7.15],
        };
  } else if (isPhonePortrait) {
    arena = fullView
      ? {
          boardX: 0,
          boardY: 0.08,
          boardScale: 0.8,
          camPos: [0.0, 6.65, 11.1],
          lookAt: [0.0, 0.0, -0.08],
          viewOffsetXFrac: 0,
          viewOffsetYFrac: 0.0,
          minDistance: BLENDER_CAMERA_LIMITS.arenaMinDistance,
          maxDistance: BLENDER_CAMERA_LIMITS.arenaMaxDistanceCompact,
          presetSideDist: 11.8,
          presetSideHeight: 4.0,
          presetTopHeight: 11.9,
          presetBehindPull: 3.3,
          presetBehindHeight: 1.72,
          presetFollowPos: [0.0, 5.4, 10.2],
        }
      : {
          boardX: 0,
          boardY: 0.15,
          boardScale: 0.74,
          camPos: [0.0, 6.45, 10.85],
          lookAt: [0.0, 0.0, -0.1],
          viewOffsetXFrac: 0,
          viewOffsetYFrac: 0.1,
          minDistance: BLENDER_CAMERA_LIMITS.arenaMinDistance,
          maxDistance: BLENDER_CAMERA_LIMITS.arenaMaxDistanceCompact,
          presetSideDist: 11.4,
          presetSideHeight: 3.9,
          presetTopHeight: 11.5,
          presetBehindPull: 3.2,
          presetBehindHeight: 1.68,
          presetFollowPos: [0.0, 5.2, 9.9],
        };
  } else {
    arena = fullView
      ? {
          boardX: 0,
          boardY: 0.1,
          boardScale: 0.88,
          camPos: [0.0, 5.35, 9.25],
          lookAt: [0.0, 0.0, -0.1],
          viewOffsetXFrac: 0,
          viewOffsetYFrac: 0.0,
          minDistance: BLENDER_CAMERA_LIMITS.arenaMinDistance,
          maxDistance: BLENDER_CAMERA_LIMITS.arenaMaxDistanceCompact,
          presetSideDist: 10.8,
          presetSideHeight: 3.45,
          presetTopHeight: 10.2,
          presetBehindPull: 2.75,
          presetBehindHeight: 1.46,
          presetFollowPos: [0.0, 4.5, 8.4],
        }
      : {
          boardX: 0,
          boardY: 0.2,
          boardScale: 0.82,
          camPos: [0.0, 5.2, 8.95],
          lookAt: [0.0, 0.0, -0.15],
          viewOffsetXFrac: 0,
          viewOffsetYFrac: 0.055,
          minDistance: BLENDER_CAMERA_LIMITS.arenaMinDistance,
          maxDistance: BLENDER_CAMERA_LIMITS.arenaMaxDistanceCompact,
          presetSideDist: 10.4,
          presetSideHeight: 3.35,
          presetTopHeight: 9.8,
          presetBehindPull: 2.65,
          presetBehindHeight: 1.42,
          presetFollowPos: [0.0, 4.35, 8.15],
        };
  }

  return {
    width: w,
    height: h,
    aspect,
    fov,
    isMobilePhone,
    isCompact,
    isPhonePortrait,
    isTabletCompact,
    isLandscapeShort,
    sidePanelVisible: !fullView,
    hero,
    arena,
  };
}

/**
 * Smart 2-Strike Resolver (Normal Chess Mode only, triggered once invalidMoveCount >= 2):
 * - Case A: Overpowered along a valid ray/direction -> clamps to the farthest legal square in that direction.
 * - Case B: Off-line / wrong spot -> selects the closest legal destination using the exact same piece.
 * - Edge Case: Returns kind='no_legal_moves' if the grabbed piece has zero legal moves.
 */
export function resolveSecondStrikeMove({
  chess,
  originSq,
  dirX = 0,
  dirZ = -1,
  targetXZ,
  throwDist = 0,
}) {
  const legalMoves = chess.moves({ square: originSq, verbose: true });
  if (!legalMoves || legalMoves.length === 0) {
    return {
      kind: 'no_legal_moves',
      move: null,
      matchedMoves: [],
      destXZ: null,
      captureSquare: null,
    };
  }

  const destMap = new Map();
  for (const m of legalMoves) {
    if (!destMap.has(m.to)) destMap.set(m.to, []);
    destMap.get(m.to).push(m);
  }

  const originXZ = squareToWorldXZ(originSq);
  const normLen = Math.hypot(dirX, dirZ) || 1;
  const uDirX = dirX / normLen;
  const uDirZ = dirZ / normLen;

  let maxRayDist = -Infinity;
  let farthestAlignedMoves = null;
  for (const [destSq, moves] of destMap.entries()) {
    const destXZ = squareToWorldXZ(destSq);
    const vx = destXZ.x - originXZ.x;
    const vz = destXZ.z - originXZ.z;
    const dist = Math.hypot(vx, vz);
    if (dist < 1e-4) continue;
    const dot = (vx / dist) * uDirX + (vz / dist) * uDirZ;
    if (dot >= 0.91 && dist > maxRayDist) {
      maxRayDist = dist;
      farthestAlignedMoves = moves;
    }
  }

  let kind = 'auto';
  let chosenMoves = null;

  if (farthestAlignedMoves && throwDist > maxRayDist) {
    kind = 'clamped';
    chosenMoves = farthestAlignedMoves;
  } else {
    const tx = targetXZ?.x ?? originXZ.x;
    const tz = targetXZ?.z ?? originXZ.z;
    let bestErr = Infinity;
    for (const [destSq, moves] of destMap.entries()) {
      const destXZ = squareToWorldXZ(destSq);
      const err = Math.hypot(destXZ.x - tx, destXZ.z - tz);
      if (err < bestErr) {
        bestErr = err;
        chosenMoves = moves;
      }
    }
  }

  const primaryMove =
    chosenMoves.find((m) => m.promotion === 'q') || chosenMoves[0];

  let captureSquare = null;
  if (primaryMove.flags.includes('c') || primaryMove.flags.includes('e')) {
    captureSquare = primaryMove.flags.includes('e')
      ? `${primaryMove.to[0]}${primaryMove.from[1]}`
      : primaryMove.to;
  }

  return {
    kind,
    move: primaryMove,
    matchedMoves: chosenMoves,
    destXZ: squareToWorldXZ(primaryMove.to),
    captureSquare,
  };
}
