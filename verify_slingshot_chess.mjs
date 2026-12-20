import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Chess } from 'chess.js';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import {
  BLENDER_CAMERA_LIMITS,
  BOARD_SURFACE_Y,
  BOARD_WIDTH,
  CAMERA_PRESETS,
  CAMERA_STATES,
  GRAVITY_Y,
  MAX_PULL_DISTANCE,
  MAX_THROW_SQUARES,
  SQUARE_SIZE,
  assetKeyFromChessPiece,
  computeBallisticForDisplacement,
  computeMobilePerformanceProfile,
  computeResponsiveViewportProfile,
  isMobilePhoneViewport,
  resolveSecondStrikeMove,
  squareToWorldXZ,
  worldXZToSquare,
} from './src/game/constants.js';
import {
  DIFFICULTY_PRESETS,
  chooseFallbackMove,
  matchUciToChessMove,
} from './src/game/chessAI.js';

const ASSETS_DIR = path.resolve('./public/assets');
const manifest = JSON.parse(
  fs.readFileSync(path.join(ASSETS_DIR, 'assets-manifest.json'), 'utf8')
);

console.log('1. Checking all 13 GLB binaries, camera presets & 32-piece starting mapping...');
assert.equal(CAMERA_PRESETS.length, 5, 'Must define exactly 5 camera presets (Keys 1-5)');
assert.deepEqual(
  CAMERA_PRESETS.map((c) => c.key),
  ['1', '2', '3', '4', '5'],
  'Camera keys must match 1-5'
);
const expectedFiles = [manifest.board.file, ...Object.values(manifest.pieces).map((p) => p.file)];
assert.equal(expectedFiles.length, 13);
for (const filename of expectedFiles) {
  const buf = fs.readFileSync(path.join(ASSETS_DIR, filename));
  assert.equal(buf.subarray(0, 4).toString('ascii'), 'glTF', `${filename} magic`);
  assert.equal(buf.readUInt32LE(4), 2, `${filename} glTF 2.0`);
}

const initChess = new Chess();
const startBoard = initChess.board();
let pieceCount = 0;
for (let r = 0; r < 8; r += 1) {
  for (let f = 0; f < 8; f += 1) {
    const cell = startBoard[r][f];
    if (!cell) continue;
    pieceCount += 1;
    const key = assetKeyFromChessPiece(cell.color, cell.type);
    assert.ok(manifest.pieces[key], `Missing manifest piece for ${key}`);
  }
}
assert.equal(pieceCount, 32, 'Must start with exactly 32 mapped pieces');
const forwardZ = (turn, flipped) => (turn === 'w' ? -1 : 1) * (flipped ? -1 : 1);
assert.equal(forwardZ('w', false), -1, 'White unflipped aims toward -Z');
assert.equal(forwardZ('b', false), 1, 'Black unflipped aims toward +Z');
assert.equal(forwardZ('b', true), -1, 'Black flipped aims toward -Z');

// Verify Hero 360 spherical orbit handoff never cuts across board from back-side angles
{
  const target = new THREE.Vector3(0, 0.12, 0);
  const backOrbitedCam = new THREE.Vector3(-4.2, 3.6, -8.4);
  const flipEndCam = new THREE.Vector3(0.32, 4.35, 7.65);
  const sphA = new THREE.Spherical().setFromVector3(backOrbitedCam.clone().sub(target));
  const sphB = new THREE.Spherical().setFromVector3(flipEndCam.clone().sub(target));
  let dTheta = sphB.theta - sphA.theta;
  while (dTheta > Math.PI) dTheta -= Math.PI * 2;
  while (dTheta < -Math.PI) dTheta += Math.PI * 2;
  for (const alpha of [0, 0.25, 0.5, 0.75, 1]) {
    const midSph = new THREE.Spherical(
      THREE.MathUtils.lerp(sphA.radius, sphB.radius, alpha),
      THREE.MathUtils.lerp(sphA.phi, sphB.phi, alpha),
      sphA.theta + dTheta * alpha
    );
    const pos = target.clone().add(new THREE.Vector3().setFromSpherical(midSph));
    assert.ok(pos.distanceTo(target) > 4.0, 'Spherical handoff must maintain safe orbital radius');
  }
}
console.log('   [PASS] 13 GLBs, 5 Camera Presets, Hero 360 spherical handoff & 32 pieces validated.');

console.log('2. Testing Slingshot Force -> Square Mapping & Ballistic Endpoint Parity...');
{
  // Open file test: Rook on a1 pulled straight back for 3 squares forward -> lands cleanly on a4
  const c = new Chess('4k3/8/8/8/8/8/8/R3K3 w - - 0 1');
  const originXZ = squareToWorldXZ('a1');
  const targetSquares = 3.0;
  const pullNorm = targetSquares / MAX_THROW_SQUARES;
  const throwDist = pullNorm * MAX_THROW_SQUARES * SQUARE_SIZE;
  const predLandX = originXZ.x + 0 * throwDist;
  const predLandZ = originXZ.z - 1 * throwDist; // -Z is forward for White
  const landedSq = worldXZToSquare(predLandX, predLandZ);
  assert.equal(landedSq, 'a4', `Expected Rook 3-square pull to hit a4, got ${landedSq}`);

  const legal = c.moves({ square: 'a1', verbose: true }).find((m) => m.to === landedSq);
  assert.ok(legal, 'Expected a1->a4 to be a legal Rook move');

  // Verify ballistic equation solves exact touchdown at (a4.x, 0, a4.z)
  const drawnPos = { x: originXZ.x, y: 0.04, z: originXZ.z + 0.25 };
  const destXZ = squareToWorldXZ('a4');
  const b = computeBallisticForDisplacement(drawnPos, destXZ, 'r');
  const endX = drawnPos.x + b.vx * b.duration;
  const endY = drawnPos.y + b.vy * b.duration + 0.5 * GRAVITY_Y * b.duration * b.duration;
  const endZ = drawnPos.z + b.vz * b.duration;
  assert.ok(Math.abs(endX - destXZ.x) < 1e-6);
  assert.ok(Math.abs(endY - BOARD_SURFACE_Y) < 1e-6);
  assert.ok(Math.abs(endZ - destXZ.z) < 1e-6);

  // Too hard pull (10 squares straight forward) -> Out of bounds / overshoot
  const hardDist = 10.0 * SQUARE_SIZE;
  const hardSq = worldXZToSquare(originXZ.x, originXZ.z - hardDist);
  assert.equal(hardSq, null, '10-square forward throw must overshoot board');
  console.log('   [PASS] Rook 3-square force lands exact a4 (y=0.000000), overshoot rejected.');
}

console.log('3. Testing Real Chess Rules: Captures, En Passant, Castling, Promotion, Strict Mode, Checkmate & AI...');
{
  // Scholar's Mate verification
  const g = new Chess();
  g.move('e4');
  g.move('e5');
  g.move('Qh5');
  g.move('Nc6');
  g.move('Bc4');
  g.move('Nf6');
  const mate = g.move('Qxf7#');
  assert.ok(mate.captured === 'p');
  assert.equal(g.isCheckmate(), true);

  // Castling verification
  const castleGame = new Chess('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
  const ks = castleGame.moves({ square: 'e1', verbose: true }).find((m) => m.to === 'g1');
  assert.ok(ks && ks.flags.includes('k'), 'Kingside castling must be recognized');

  // En passant verification
  const epGame = new Chess('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1');
  const ep = epGame.moves({ square: 'e5', verbose: true }).find((m) => m.to === 'd6');
  assert.ok(ep && ep.flags.includes('e'), 'En passant must be recognized');

  // Pawn promotion verification
  const promGame = new Chess('7k/P7/8/8/8/8/8/4K3 w - - 0 1');
  const promos = promGame.moves({ square: 'a7', verbose: true }).filter((m) => m.to === 'a8');
  assert.equal(promos.length, 4, 'Must offer Q, R, B, N promotions');

  // Strict Mode setTurn verification when not in check
  const strictGame = new Chess();
  strictGame.setTurn('b');
  assert.equal(strictGame.turn(), 'b', 'Strict Mode setTurn swap must succeed');

  // Verify Stockfish assets exist cleanly in public/stockfish/
  assert.ok(fs.existsSync('./public/stockfish/stockfish-19-lite-single.js'));
  assert.ok(fs.existsSync('./public/stockfish/stockfish-19-lite-single.wasm'));

  // Fast fallback AI verification across Easy, Medium, Hard
  const aiGame = new Chess();
  aiGame.move('e4');
  for (const diff of Object.keys(DIFFICULTY_PRESETS)) {
    const t0 = performance.now();
    const fallbackMove = chooseFallbackMove(aiGame, diff);
    const dtMs = performance.now() - t0;
    assert.ok(fallbackMove && fallbackMove.color === 'b', `Fallback AI failed for ${diff}`);
    console.log(`   [PASS] Fallback ${diff} chose ${fallbackMove.san} in ${dtMs.toFixed(1)} ms.`);
  }

  // Test UCI matching including promotion
  const uciPromoGame = new Chess('7k/P7/8/8/8/8/8/4K3 w - - 0 1');
  const uciMatched = matchUciToChessMove(uciPromoGame, 'a7a8q');
  assert.ok(uciMatched && uciMatched.promotion === 'q', 'UCI promotion conversion must match Queen');

  // Verify actual Stockfish 19 WASM UCI search cleanly in Node
  const { createRequire } = await import('node:module');
  const req = createRequire(import.meta.url);
  const sfFactory = req('./node_modules/stockfish/bin/stockfish-19-lite-single.js');
  const sfEngine = sfFactory();
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Stockfish UCI timeout')), 4000);
    // Capture STDOUT cleanly from Stockfish process
    const origWrite = process.stdout.write.bind(process.stdout);
    let captured = '';
    process.stdout.write = (chunk, ...args) => {
      captured += String(chunk);
      if (captured.includes('bestmove ')) {
        clearTimeout(timer);
        process.stdout.write = origWrite;
        const line = captured.split('\n').find((l) => l.startsWith('bestmove ')) || '';
        const token = line.split(/\s+/)[1];
        const legal = matchUciToChessMove(aiGame, token);
        assert.ok(legal && legal.color === 'b', `Invalid Stockfish UCI move: ${token}`);
        origWrite(`   [PASS] Stockfish 19 Lite WASM chose ${legal.san} (${token})\n`);
        resolve();
        return true;
      }
      return true;
    };
    sfEngine.processCommand('uci');
    sfEngine.processCommand('setoption name Skill Level value 9');
    sfEngine.processCommand(`position fen ${aiGame.fen()}`);
    sfEngine.processCommand('go depth 4');
  });
}

console.log('4. Testing Rapier3D Dynamic Knockback on Captured Piece...');
await RAPIER.init();
{
  const world = new RAPIER.World({ x: 0, y: GRAVITY_Y, z: 0 });
  const floor = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  world.createCollider(
    RAPIER.ColliderDesc.cuboid(BOARD_WIDTH / 2, 0.29, BOARD_WIDTH / 2).setTranslation(0, -0.29, 0),
    floor
  );

  const sq = squareToWorldXZ('d5');
  const rb = world.createRigidBody(
    RAPIER.RigidBodyDesc.dynamic().setTranslation(sq.x, 0.04, sq.z)
  );
  world.createCollider(
    RAPIER.ColliderDesc.cylinder(0.26, 0.14).setTranslation(0, 0.26, 0).setMass(1.4),
    rb
  );
  rb.setLinvel({ x: 0, y: 3.4, z: -4.8 }, true);
  rb.setAngvel({ x: -9.5, y: 0, z: 0 }, true);

  for (let i = 0; i < 60; i += 1) world.step();
  const pos = rb.translation();
  assert.ok(!Number.isNaN(pos.x) && !Number.isNaN(pos.y) && !Number.isNaN(pos.z));
  assert.ok(Math.hypot(pos.x - sq.x, pos.z - sq.z) > 1.0, 'Captured piece should be knocked away');
  console.log(`   [PASS] Captured piece physically knocked to (${pos.x.toFixed(2)}, ${pos.y.toFixed(2)}, ${pos.z.toFixed(2)}).`);
}

console.log('5. Testing TOTAL ANGRY Sandbox Physics, Multi-Piece Knockdown & Snapshot Restore...');
{
  // Snapshot FEN + PGN mid-game & restore parity
  const g = new Chess();
  g.move('e4');
  g.move('e5');
  g.move('Nf3');
  const snapFen = g.fen();
  const snapPgn = g.pgn();

  const restored = new Chess();
  restored.loadPgn(snapPgn);
  assert.equal(restored.fen(), snapFen, 'Snapshot PGN must restore exact FEN');
  assert.deepEqual(restored.history(), ['e4', 'e5', 'Nf3'], 'Snapshot PGN must preserve move log');

  // Rapier3D multi-body collision transfer + kinematic pickup -> dynamic launch test
  const world = new RAPIER.World({ x: 0, y: GRAVITY_Y, z: 0 });
  const eq = new RAPIER.EventQueue(true);
  const floor = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  world.createCollider(
    RAPIER.ColliderDesc.cuboid(BOARD_WIDTH / 2, 0.29, BOARD_WIDTH / 2).setTranslation(0, -0.29, 0),
    floor
  );

  // Target piece standing on e7
  const e7 = squareToWorldXZ('e7');
  const targetRb = world.createRigidBody(
    RAPIER.RigidBodyDesc.dynamic().setTranslation(e7.x, 0, e7.z).setCanSleep(true)
  );
  const targetCol = world.createCollider(
    RAPIER.ColliderDesc.cylinder(0.22, 0.14)
      .setTranslation(0, 0.22, 0)
      .setMass(1.05)
      .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
    targetRb
  );
  targetRb.sleep();

  // Launched piece on e2 (kinematic while pulling -> dynamic on launch!)
  const e2 = squareToWorldXZ('e2');
  const projRb = world.createRigidBody(
    RAPIER.RigidBodyDesc.dynamic().setTranslation(e2.x, 0, e2.z)
  );
  const projCol = world.createCollider(
    RAPIER.ColliderDesc.cylinder(0.26, 0.17)
      .setTranslation(0, 0.26, 0)
      .setMass(2.65)
      .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
    projRb
  );

  // Simulate pickup pause then fiery release straight down e-file
  projRb.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true);
  projCol.setSensor(true);
  projRb.setNextKinematicTranslation({ x: e2.x, y: 0.12, z: e2.z + 0.45 });
  world.step(eq);
  projRb.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
  projCol.setSensor(false);
  projRb.enableCcd(true);
  projRb.setLinvel({ x: 0, y: 3.1, z: -10.8 }, true);

  let hits = 0;
  for (let i = 0; i < 120; i += 1) {
    world.step(eq);
    eq.drainCollisionEvents((h1, h2, started) => {
      if (started && ((h1 === targetCol.handle && h2 === projCol.handle) || (h2 === targetCol.handle && h1 === projCol.handle))) {
        hits += 1;
      }
    });
  }

  const tp = targetRb.translation();
  const tq = targetRb.rotation();
  const upY = 1 - 2 * (tq.x * tq.x + tq.z * tq.z);
  assert.ok(hits > 0, 'TOTAL ANGRY projectile must collide cleanly with target collider');
  assert.ok(upY < Math.cos((45 * Math.PI) / 180) || tp.y < -0.5, 'Target piece must tip/topple on impact');
  console.log(`   [PASS] TOTAL ANGRY collision (${hits} events) toppled target to (${tp.x.toFixed(2)}, ${tp.y.toFixed(2)}, ${tp.z.toFixed(2)}), PGN/FEN snapshot exact.`);
}

console.log('6. Testing Responsive 3D Frustum Framing Across Phone, Tablet, Landscape & Desktop...');
{
  const viewports = [
    { name: '360x740 Phone Portrait', w: 360, h: 740 },
    { name: '430x932 Large Phone', w: 430, h: 932 },
    { name: '768x1024 Tablet Portrait', w: 768, h: 1024 },
    { name: '844x390 Phone Landscape', w: 844, h: 390 },
    { name: '1280x720 Laptop Desktop', w: 1280, h: 720 },
    { name: '1440x900 Desktop', w: 1440, h: 900 },
  ];

  const halfBoard = BOARD_WIDTH / 2;
  const boardCornersLocal = [
    [-halfBoard, 0, -halfBoard],
    [halfBoard, 0, -halfBoard],
    [-halfBoard, 0, halfBoard],
    [halfBoard, 0, halfBoard],
  ];

  for (const vp of viewports) {
    const p = computeResponsiveViewportProfile(vp.w, vp.h);

    // Hero Showcase Frustum Check
    const heroCam = new THREE.PerspectiveCamera(p.fov, vp.w / vp.h, 0.1, 80);
    heroCam.position.set(...p.hero.pos);
    heroCam.lookAt(...p.hero.target);
    if (p.hero.viewOffsetXFrac || p.hero.viewOffsetYFrac) {
      heroCam.setViewOffset(
        vp.w,
        vp.h,
        p.hero.viewOffsetXFrac * vp.w,
        p.hero.viewOffsetYFrac * vp.h,
        vp.w,
        vp.h
      );
    }
    heroCam.updateMatrixWorld();
    heroCam.updateProjectionMatrix();

    for (const [cx, cy, cz] of boardCornersLocal) {
      const pt = new THREE.Vector3(cx * p.hero.boardScale, -0.06 + cy, cz * p.hero.boardScale).project(heroCam);
      assert.ok(
        Math.abs(pt.x) <= 0.99 && Math.abs(pt.y) <= 0.99,
        `Hero corner clipped on ${vp.name}: ndc=(${pt.x.toFixed(3)}, ${pt.y.toFixed(3)})`
      );
    }

    // Arena Default + Top-Down + Broadcast Side Frustum Check
    const arenaStates = [
      {
        label: 'Arena 3/4',
        pos: p.arena.camPos,
        look: p.arena.lookAt,
      },
      {
        label: 'Top-Down',
        pos: [p.arena.boardX, p.arena.presetTopHeight, 1.15],
        look: [p.arena.boardX, p.arena.boardY + 0.08, -0.05],
      },
      {
        label: 'Broadcast Side',
        pos: [p.arena.boardX + p.arena.presetSideDist, p.arena.presetSideHeight, p.isCompact ? 0.0 : 0.05],
        look: [p.arena.boardX, p.arena.boardY + (p.isCompact ? 0.25 : 0.44), p.isCompact ? 0.0 : -0.78],
      },
    ];

    for (const st of arenaStates) {
      const cam = new THREE.PerspectiveCamera(p.fov, vp.w / vp.h, 0.1, 80);
      cam.position.set(...st.pos);
      cam.lookAt(...st.look);
      if (p.arena.viewOffsetXFrac || p.arena.viewOffsetYFrac) {
        cam.setViewOffset(
          vp.w,
          vp.h,
          p.arena.viewOffsetXFrac * vp.w,
          p.arena.viewOffsetYFrac * vp.h,
          vp.w,
          vp.h
        );
      }
      cam.updateMatrixWorld();
      cam.updateProjectionMatrix();

      for (const [cx, cy, cz] of boardCornersLocal) {
        const pt = new THREE.Vector3(
          p.arena.boardX + cx * p.arena.boardScale,
          p.arena.boardY + cy,
          cz * p.arena.boardScale
        ).project(cam);
        assert.ok(
          Math.abs(pt.x) <= 0.99 && Math.abs(pt.y) <= 0.99,
          `${st.label} corner clipped on ${vp.name}: ndc=(${pt.x.toFixed(3)}, ${pt.y.toFixed(3)})`
        );
      }
    }
    console.log(
      `   [PASS] ${vp.name}: fov=${p.fov.toFixed(1)}°, boardScale=${p.arena.boardScale}, 0 corners clipped.`
    );
  }
}

console.log('7. Testing EASY / HARD Aim Difficulty Switching, Guide Visibility & Rubber-Band Retention...');
{
  const { ChessEngine } = await import('./src/game/ChessEngine.js');
  const makeFakeMesh = () => ({
    visible: false,
    position: new THREE.Vector3(),
    quaternion: new THREE.Quaternion(),
    scale: new THREE.Vector3(1, 1, 1),
    material: { color: new THREE.Color(), opacity: 1 },
  });
  const protoEngine = Object.create(ChessEngine.prototype);
  protoEngine.aimDifficulty = 'EASY';
  protoEngine.gameMode = '2p';
  protoEngine.isDragging = true;
  protoEngine.dragOriginSquare = 'e2';
  protoEngine.chess = new Chess();
  protoEngine.pieceMeshesBySquare = new Map([
    ['e2', { mesh: { position: new THREE.Vector3(0.3, 0.05, 1.65) } }],
  ]);
  protoEngine.landingTileGroup = makeFakeMesh();
  protoEngine.landingFillMat = { color: new THREE.Color() };
  protoEngine.landingBorderMat = { color: new THREE.Color() };
  protoEngine.originTileMesh = makeFakeMesh();
  protoEngine.tetherLine = {
    visible: false,
    geometry: { attributes: { position: { array: new Float32Array(6), needsUpdate: false } } },
  };
  protoEngine.tetherMat = { color: new THREE.Color() };
  protoEngine.tetherBandMesh = makeFakeMesh();
  protoEngine.tetherBandMat = { color: new THREE.Color(), opacity: 0.78 };
  protoEngine.trajectoryDots = Array.from({ length: 22 }, makeFakeMesh);
  protoEngine.callbacks = {};
  protoEngine._emitHUD = () => {};

  const e2 = squareToWorldXZ('e2');
  const e4 = squareToWorldXZ('e4');
  protoEngine.dragEvaluation = {
    status: 'legal',
    powerPct: 42,
    landingSquare: 'e4',
    targetPos: new THREE.Vector3(e4.x, 0, e4.z),
    ballistic: computeBallisticForDisplacement({ x: e2.x, y: 0.04, z: e2.z + 0.3 }, e4, 'p'),
  };

  // EASY mode shows tether + landing preview + trajectory arc
  protoEngine._renderAimGuides(e2, new THREE.Vector3(e2.x, 0.04, e2.z + 0.3), protoEngine.dragEvaluation, 0.42);
  assert.equal(protoEngine.landingTileGroup.visible, true, 'EASY mode must show landing indicator');
  assert.equal(protoEngine.trajectoryDots.every((d) => d.visible), true, 'EASY mode must show trajectory dots');
  assert.equal(protoEngine.tetherBandMesh.visible, true, 'EASY mode must show pull rubber band');

  // Switch mid-drag to HARD -> hides landing + trajectory immediately, retains rubber band feel
  const fenBefore = protoEngine.chess.fen();
  protoEngine.setAimDifficulty('HARD');
  assert.equal(protoEngine.aimDifficulty, 'HARD');
  assert.equal(protoEngine.landingTileGroup.visible, false, 'HARD mode must hide landing indicator');
  assert.equal(protoEngine.trajectoryDots.every((d) => !d.visible), true, 'HARD mode must hide all trajectory dots');
  assert.equal(protoEngine.tetherBandMesh.visible, true, 'HARD mode must keep pull rubber-band indicator');
  assert.equal(protoEngine.chess.fen(), fenBefore, 'Toggling difficulty must never reset or alter match state');

  // Switch back to EASY -> restores trajectory + landing cleanly mid-game
  protoEngine.setAimDifficulty('EASY');
  assert.equal(protoEngine.landingTileGroup.visible, true, 'Switching back to EASY restores landing indicator');
  assert.equal(protoEngine.trajectoryDots.every((d) => d.visible), true, 'Switching back to EASY restores trajectory arc');

  // Verify responsive CSS tap height >= 40px and localStorage persistence wiring exist
  const cssSrc = fs.readFileSync('./src/styles/app.css', 'utf8');
  const appSrc = fs.readFileSync('./src/App.jsx', 'utf8');
  const panelSrc = fs.readFileSync('./src/components/AnalyticsPanel.jsx', 'utf8');
  assert.ok(cssSrc.includes('.aim-diff-btn') && cssSrc.includes('min-height: 40px'), 'Must enforce >= 40px tap height');
  assert.ok(appSrc.includes('angry_chess_aim_difficulty'), 'Must persist aim difficulty to localStorage');
  assert.ok(panelSrc.includes('aim-diff-segmented'), 'Must render EASY | HARD toggle in AnalyticsPanel');
  console.log('   [PASS] EASY/HARD visibility, mid-drag/mid-game switching, rubber-band retention & >=40px CSS verified.');
}

console.log('8. Testing Strict Mobile (<768px) Performance Profile & Desktop Non-Regression...');
{
  assert.equal(isMobilePhoneViewport(375), true);
  assert.equal(isMobilePhoneViewport(767), true);
  assert.equal(isMobilePhoneViewport(768), false);
  assert.equal(isMobilePhoneViewport(1440), false);

  const desktopPerf = computeMobilePerformanceProfile(false, 2.5);
  assert.equal(desktopPerf.isMobile, false);
  assert.equal(desktopPerf.maxPixelRatio, 2);
  assert.equal(desktopPerf.shadowsEnabled, true);
  assert.equal(desktopPerf.useStudioEnvMap, true);
  assert.equal(desktopPerf.particleScale, 1);
  assert.equal(desktopPerf.enableIdleMotion, true);
  assert.equal(desktopPerf.physicsTimeStep, 1 / 60);

  const mobilePerf = computeMobilePerformanceProfile(true, 3);
  assert.equal(mobilePerf.isMobile, true);
  assert.equal(mobilePerf.maxPixelRatio, 1.5);
  assert.equal(mobilePerf.shadowsEnabled, false);
  assert.equal(mobilePerf.useStudioEnvMap, false);
  assert.equal(mobilePerf.particleScale, 0.25);
  assert.equal(mobilePerf.maxParticles, 16);
  assert.equal(mobilePerf.enableIdleMotion, false);
  assert.equal(mobilePerf.physicsTimeStep, 1 / 45);
  assert.equal(mobilePerf.maxPhysicsSubsteps, 2);

  // Verify particle scaling strictly cuts mobile particles while keeping desktop untouched
  const { ChessEngine } = await import('./src/game/ChessEngine.js');
  const testEngine = Object.create(ChessEngine.prototype);
  testEngine.particlesGroup = new THREE.Group();
  testEngine.particles = [];
  testEngine._sparkGeomIntense = null;
  testEngine._sparkGeomSoft = null;

  testEngine.perf = desktopPerf;
  testEngine._spawnImpactSparks(new THREE.Vector3(0, 0.2, 0), 18, true);
  assert.equal(testEngine.particles.length, 18, 'Desktop must retain full 18-spark burst');

  testEngine.particles = [];
  testEngine.perf = mobilePerf;
  testEngine._spawnImpactSparks(new THREE.Vector3(0, 0.2, 0), 18, true);
  assert.ok(testEngine.particles.length <= 5 && testEngine.particles.length >= 2, 'Mobile must cut capture sparks to ~25%');

  const cssSrc = fs.readFileSync('./src/styles/app.css', 'utf8');
  assert.ok(cssSrc.includes('@media (max-width: 767px)'), 'Mobile styles must scope strictly below 768px');
  assert.ok(cssSrc.includes('overscroll-behavior: none'), 'Must prevent mobile pull-to-refresh while dragging');
  console.log('   [PASS] Mobile DPR<=1.5, shadows/PMREM off, ~25% sparks, idle pause, 45Hz physics & desktop untouched.');
}

console.log('9. Testing 2-Strike Rule (Grace Forgiveness, Case A Ray Clamp, Case B Auto-Move & Edge Cases)...');
{
  // Case A1: Rook on a1, friendly Knight on a5, overshoots forward -> clamps to a4 (before friendly piece)
  const cFriendly = new Chess('4k3/8/8/N7/8/8/8/R3K3 w - - 0 1');
  const a1 = squareToWorldXZ('a1');
  const resFriendly = resolveSecondStrikeMove({
    chess: cFriendly,
    originSq: 'a1',
    dirX: 0,
    dirZ: -1,
    targetXZ: { x: a1.x, z: a1.z - 7 * SQUARE_SIZE },
    throwDist: 7 * SQUARE_SIZE,
  });
  assert.equal(resFriendly.kind, 'clamped');
  assert.equal(resFriendly.move.to, 'a4', 'Overpowered Rook must clamp cleanly to a4 before friendly Na5');
  assert.equal(resFriendly.captureSquare, null);

  // Case A2: Rook on a1, Black Bishop on a6, overshoots off board -> clamps cleanly to capture a6!
  const cCapture = new Chess('4k3/8/b7/8/8/8/8/R3K3 w - - 0 1');
  const resCapture = resolveSecondStrikeMove({
    chess: cCapture,
    originSq: 'a1',
    dirX: 0,
    dirZ: -1,
    targetXZ: { x: a1.x, z: a1.z - 9 * SQUARE_SIZE },
    throwDist: 9 * SQUARE_SIZE,
  });
  assert.equal(resCapture.kind, 'clamped');
  assert.equal(resCapture.move.to, 'a6', 'Overpowered Rook must clamp onto enemy capture square a6');
  assert.equal(resCapture.captureSquare, 'a6');

  // Case A3: Pawn on e2 overpowered forward -> clamps to e4 (2-square max)
  const cPawn = new Chess();
  const e2 = squareToWorldXZ('e2');
  const resPawn = resolveSecondStrikeMove({
    chess: cPawn,
    originSq: 'e2',
    dirX: 0,
    dirZ: -1,
    targetXZ: { x: e2.x, z: e2.z - 6 * SQUARE_SIZE },
    throwDist: 6 * SQUARE_SIZE,
  });
  assert.equal(resPawn.kind, 'clamped');
  assert.equal(resPawn.move.to, 'e4');

  // Case B1: White Knight on g1 thrown off-line toward d2 -> auto-selects closest legal Knight square (f3 vs h3 -> f3)
  const cKnight = new Chess();
  const g1 = squareToWorldXZ('g1');
  const d2 = squareToWorldXZ('d2');
  const kDx = d2.x - g1.x;
  const kDz = d2.z - g1.z;
  const kLen = Math.hypot(kDx, kDz);
  const resKnight = resolveSecondStrikeMove({
    chess: cKnight,
    originSq: 'g1',
    dirX: kDx / kLen,
    dirZ: kDz / kLen,
    targetXZ: d2,
    throwDist: kLen,
  });
  assert.equal(resKnight.kind, 'auto');
  assert.equal(resKnight.move.to, 'f3', 'Off-line Knight throw toward d2 should auto-move to closest legal f3');

  // Case B2: White Rook on a1 thrown diagonally toward c4 -> auto-selects closest legal Rook square (a4)
  const cRookOff = new Chess('4k3/8/8/8/8/8/8/R3K3 w - - 0 1');
  const c4 = squareToWorldXZ('c4');
  const rDx = c4.x - a1.x;
  const rDz = c4.z - a1.z;
  const rLen = Math.hypot(rDx, rDz);
  const resRookOff = resolveSecondStrikeMove({
    chess: cRookOff,
    originSq: 'a1',
    dirX: rDx / rLen,
    dirZ: rDz / rLen,
    targetXZ: c4,
    throwDist: rLen,
  });
  assert.equal(resRookOff.kind, 'auto');
  assert.equal(resRookOff.move.to, 'a4', 'Diagonal off-line Rook throw toward c4 should auto-move to closest legal a4');

  // Edge Case: Piece with 0 legal moves (trapped Bishop behind own Pawns in start pos on c1)
  const cBlocked = new Chess();
  const resZero = resolveSecondStrikeMove({
    chess: cBlocked,
    originSq: 'c1',
    dirX: 0.707,
    dirZ: -0.707,
    targetXZ: squareToWorldXZ('f4'),
    throwDist: 4.2 * SQUARE_SIZE,
  });
  assert.equal(resZero.kind, 'no_legal_moves');
  assert.equal(resZero.move, null);

  // Runtime test on ChessEngine: Strike #1 forgives turn even in strictMode, Strike #2 resolves Case A/B!
  const { ChessEngine } = await import('./src/game/ChessEngine.js');
  const mockEngine = Object.create(ChessEngine.prototype);
  mockEngine.chess = new Chess();
  mockEngine.gameMode = '2p';
  mockEngine.strictMode = true;
  mockEngine.invalidMoveCounts = { w: 0, b: 0 };
  mockEngine.reducedMotion = true;
  mockEngine.arenaActive = false;
  mockEngine.isMobile = false;
  mockEngine.perf = computeMobilePerformanceProfile(false, 2);
  mockEngine.particlesGroup = new THREE.Group();
  mockEngine.particles = [];
  mockEngine._sparkGeomIntense = null;
  mockEngine._sparkGeomSoft = null;
  mockEngine.settleTimeline = null;
  mockEngine.soundEngine = { playFoulBounce() {}, playSquareLand() {} };
  const toasts = [];
  mockEngine.callbacks = {
    onToast: (t) => toasts.push(t.text),
    onCameraStateChange: () => {},
  };
  mockEngine._emitHUD = () => {};
  const pawnMesh = new THREE.Group();
  const e2XZ = squareToWorldXZ('e2');
  pawnMesh.position.set(e2XZ.x, 0, e2XZ.z);
  const entry = { square: 'e2', color: 'w', type: 'p', mesh: pawnMesh };

  // Trigger Strike #1 invalid throw -> forgiven, turn remains White!
  mockEngine._finalizeFlightLanding({
    entry,
    originSquare: 'e2',
    originXZ: e2XZ,
    destPos: { x: e2XZ.x, z: e2XZ.z - 5 * SQUARE_SIZE },
    rawTargetXZ: { x: e2XZ.x, z: e2XZ.z - 5 * SQUARE_SIZE },
    dirX: 0,
    dirZ: -1,
    throwDist: 5 * SQUARE_SIZE,
    isLegal: false,
    matchedMoves: [],
    isAI: false,
  });
  assert.equal(mockEngine.invalidMoveCounts.w, 1, 'First invalid throw sets White count to 1');
  assert.equal(mockEngine.chess.turn(), 'w', 'Strike #1 must keep turn with White (forgiven)');
  assert.ok(toasts[0].includes('First miss forgiven'), 'Strike #1 must emit forgiveness toast');

  // Trigger Strike #2 overpowered straight throw -> increments to 2 and does NOT fail or snap back!
  mockEngine._finalizeFlightLanding({
    entry,
    originSquare: 'e2',
    originXZ: e2XZ,
    destPos: { x: e2XZ.x, z: e2XZ.z - 5 * SQUARE_SIZE },
    rawTargetXZ: { x: e2XZ.x, z: e2XZ.z - 5 * SQUARE_SIZE },
    dirX: 0,
    dirZ: -1,
    throwDist: 5 * SQUARE_SIZE,
    isLegal: false,
    matchedMoves: [],
    isAI: false,
  });
  assert.equal(mockEngine.invalidMoveCounts.w, 2, 'Second invalid throw increments White count to 2');
  assert.ok(toasts[1].includes('Clamped to E4'), `Expected Strike #2 clamp toast, got: ${toasts[1]}`);
  mockEngine.settleTimeline?.kill();

  console.log('   [PASS] 2-strike forgiveness, Case A ray clamping, Case B closest legal move & 0-move fallback verified.');
}

console.log('10. Testing Blender-Style Orbit/Pan/Zoom, Instant Override, Dbl-Click Focus & Touch/CSS Separation...');
{
  assert.equal(BLENDER_CAMERA_LIMITS.dampingFactor, 0.06);
  assert.equal(BLENDER_CAMERA_LIMITS.minPolarAngle, 0.05);
  assert.equal(BLENDER_CAMERA_LIMITS.maxPolarAngle, Math.PI - 0.1);

  const desk = computeResponsiveViewportProfile(1440, 900);
  const phone = computeResponsiveViewportProfile(390, 844);
  assert.ok(desk.arena.minDistance <= 1.0 && phone.arena.minDistance <= 1.0, 'Must allow close macro zoom');
  assert.ok(desk.arena.maxDistance >= 24 && phone.arena.maxDistance >= 24, 'Must allow generous overview pull-back');

  const { ChessEngine } = await import('./src/game/ChessEngine.js');
  const camEngine = Object.create(ChessEngine.prototype);
  let killed = false;
  camEngine.camTween = { kill: () => { killed = true; } };
  camEngine.cameraState = CAMERA_STATES.FOLLOW_FLIGHT;
  camEngine.arenaActive = true;
  camEngine.manualCameraOverride = false;
  camEngine.camera = new THREE.PerspectiveCamera(38, 16 / 9, 0.05, 90);
  camEngine.camera.position.set(0, 5, 8);
  camEngine.controls = {
    target: new THREE.Vector3(0, 0, 0),
    minPolarAngle: BLENDER_CAMERA_LIMITS.minPolarAngle,
    maxPolarAngle: BLENDER_CAMERA_LIMITS.maxPolarAngle,
    enablePan: true,
    update: () => {},
  };
  camEngine.renderer = { domElement: { clientHeight: 800 } };
  camEngine.callbacks = { onCameraStateChange: () => {} };

  // Instant takeover kills GSAP tween & stops Preset 5 Follow fight
  camEngine._cancelCameraAnimations();
  assert.equal(killed, true, 'Manual orbit/zoom must kill active camTween immediately');
  assert.equal(camEngine.camTween, null);
  assert.equal(camEngine.manualCameraOverride, true);
  assert.equal(camEngine.cameraState, CAMERA_STATES.AIM_READY);

  // Orbit & pan move target/position cleanly within pan bounds
  const prevDist = camEngine.camera.position.distanceTo(camEngine.controls.target);
  camEngine._orbitCameraByAngles(0.5, -0.15);
  const newDist = camEngine.camera.position.distanceTo(camEngine.controls.target);
  assert.ok(Math.abs(newDist - prevDist) < 1e-4, 'Orbit must preserve radius around target');

  camEngine.camera.updateMatrixWorld();
  camEngine._panCameraByScreenPixels(60, 40);
  assert.ok(camEngine.controls.target.length() > 0.01, 'Pan must move target smoothly across scene');

  camEngine.controls.target.set(99, 99, 99);
  camEngine._clampCameraTarget();
  assert.ok(camEngine.controls.target.x <= BLENDER_CAMERA_LIMITS.panBoundsMax[0]);

  const engineSrc = fs.readFileSync('./src/game/ChessEngine.js', 'utf8');
  const cssSrc = fs.readFileSync('./src/styles/app.css', 'utf8');
  assert.ok(engineSrc.includes('MIDDLE: THREE.MOUSE.ROTATE') && engineSrc.includes('RIGHT: THREE.MOUSE.PAN'));
  assert.ok(engineSrc.includes('TWO: THREE.TOUCH.DOLLY_PAN') && engineSrc.includes('dblclick'));
  assert.ok(cssSrc.includes('touch-action: none') && cssSrc.includes('overscroll-behavior: none'));
  console.log('   [PASS] Blender 360 orbit, free pan, macro zoom, dbl-click focus & instant manual takeover verified.');
}

console.log('11. Testing Side HUD Hide/Show Toggle & Full-View Board Centering Across All Viewports...');
{
  const halfBoard = BOARD_WIDTH / 2;
  const corners = [
    [-halfBoard, 0, -halfBoard],
    [halfBoard, 0, -halfBoard],
    [-halfBoard, 0, halfBoard],
    [halfBoard, 0, halfBoard],
  ];

  const vps = [
    { name: '360x740 Phone Portrait', w: 360, h: 740 },
    { name: '430x932 Large Phone', w: 430, h: 932 },
    { name: '768x1024 Tablet Portrait', w: 768, h: 1024 },
    { name: '844x390 Phone Landscape', w: 844, h: 390 },
    { name: '1280x720 Laptop Desktop', w: 1280, h: 720 },
    { name: '1440x900 Desktop', w: 1440, h: 900 },
  ];

  for (const vp of vps) {
    const p = computeResponsiveViewportProfile(vp.w, vp.h, false);
    assert.equal(p.sidePanelVisible, false);
    assert.equal(p.arena.boardX, 0, `Full-view board must center on X=0 for ${vp.name}`);
    assert.equal(p.arena.viewOffsetYFrac, 0, `Full-view board must center vertically for ${vp.name}`);

    const cam = new THREE.PerspectiveCamera(p.fov, vp.w / vp.h, 0.05, 90);
    cam.position.set(...p.arena.camPos);
    cam.lookAt(...p.arena.lookAt);
    cam.updateMatrixWorld();
    cam.updateProjectionMatrix();

    for (const [cx, cy, cz] of corners) {
      const proj = new THREE.Vector3(
        p.arena.boardX + cx * p.arena.boardScale,
        p.arena.boardY + cy,
        cz * p.arena.boardScale
      ).project(cam);
      assert.ok(
        Math.abs(proj.x) <= 0.99 && Math.abs(proj.y) <= 0.99,
        `Full-view centered corner clipped on ${vp.name}: (${proj.x.toFixed(3)}, ${proj.y.toFixed(3)})`
      );
    }

    // Check Broadcast Side preset with full-view centered scale too
    const sideCam = new THREE.PerspectiveCamera(p.fov, vp.w / vp.h, 0.05, 90);
    sideCam.position.set(p.arena.presetSideDist, p.arena.presetSideHeight, p.isCompact ? 0.0 : 0.05);
    sideCam.lookAt(0, p.arena.boardY + (p.isCompact ? 0.25 : 0.44), 0.0);
    sideCam.updateMatrixWorld();
    sideCam.updateProjectionMatrix();
    for (const [cx, cy, cz] of corners) {
      const proj = new THREE.Vector3(
        cx * p.arena.boardScale,
        p.arena.boardY + cy,
        cz * p.arena.boardScale
      ).project(sideCam);
      assert.ok(
        Math.abs(proj.x) <= 0.99 && Math.abs(proj.y) <= 0.99,
        `Full-view Broadcast Side clipped on ${vp.name}: (${proj.x.toFixed(3)}, ${proj.y.toFixed(3)})`
      );
    }
  }

  // Test setSidePanelVisible state transition on ChessEngine.prototype
  const { ChessEngine } = await import('./src/game/ChessEngine.js');
  const hudEngine = Object.create(ChessEngine.prototype);
  hudEngine.sidePanelVisible = true;
  hudEngine.arenaActive = false;
  hudEngine.container = { clientWidth: 1440, clientHeight: 900 };
  hudEngine.layoutTween = null;
  hudEngine.arenaLiveLayout = null;
  hudEngine.setSidePanelVisible(false);
  assert.equal(hudEngine.sidePanelVisible, false);
  assert.equal(hudEngine.arenaLiveLayout.boardX, 0);
  assert.equal(hudEngine.arenaLiveLayout.boardScale, 1.0);
  hudEngine.setSidePanelVisible(true);
  assert.equal(hudEngine.arenaLiveLayout.boardX, -1.1);
  assert.equal(hudEngine.arenaLiveLayout.boardScale, 0.9);

  // Dragging a piece keeps manualCameraOverride=false so Full View re-centers camera symmetrically
  hudEngine.manualCameraOverride = false;
  hudEngine.camTween = null;
  hudEngine.cameraState = CAMERA_STATES.AIM_READY;
  hudEngine.callbacks = {};
  hudEngine._cancelCameraAnimations({ manualCamera: false });
  assert.equal(hudEngine.manualCameraOverride, false, 'Piece grab must not lock Full View recentering');

  // Even when manualCameraOverride=true (after manual orbit), Full View shifts target to X=0 so board centers on screen
  const orbCam = new THREE.PerspectiveCamera(38, 1440 / 900, 0.05, 90);
  orbCam.position.set(5.0, 4.5, 6.0);
  const orbTarget = new THREE.Vector3(0.18, 0.08, -0.15);
  const nextCenter = computeResponsiveViewportProfile(1440, 900, false).arena;
  const dxTarget = nextCenter.lookAt[0] - orbTarget.x;
  const dzTarget = nextCenter.lookAt[2] - orbTarget.z;
  orbCam.position.x += dxTarget;
  orbCam.position.z += dzTarget;
  orbTarget.set(nextCenter.lookAt[0], orbTarget.y, nextCenter.lookAt[2]);
  orbCam.lookAt(orbTarget);
  orbCam.updateMatrixWorld();
  orbCam.updateProjectionMatrix();
  const centeredBoardProj = new THREE.Vector3(nextCenter.boardX, nextCenter.boardY, 0).project(orbCam);
  assert.ok(
    Math.abs(centeredBoardProj.x) < 0.02,
    `Full View after manual orbit must center board horizontally, got ndc.x=${centeredBoardProj.x.toFixed(3)}`
  );

  const appSrc = fs.readFileSync('./src/App.jsx', 'utf8');
  const cssSrc = fs.readFileSync('./src/styles/app.css', 'utf8');
  const panelSrc = fs.readFileSync('./src/components/AnalyticsPanel.jsx', 'utf8');
  assert.ok(appSrc.includes('restore-hud-btn') && panelSrc.includes('hide-hud-btn'));
  assert.ok(
    appSrc.includes("style={{ pointerEvents: 'none' }}") &&
      cssSrc.includes('.analytics-dock-shell.dock-active .analytics-panel'),
    'Dock shell must remain pointer-events:none so chess pieces stay draggable while sidebar is open'
  );
  const engSrc = fs.readFileSync('./src/game/ChessEngine.js', 'utf8');
  assert.ok(
    appSrc.includes("gameMode: 'ai'") && engSrc.includes("this.gameMode = 'ai'"),
    'Vs AI Bot must be selected by default'
  );
  console.log('   [PASS] Full-view board centering, pointer pass-through, default AI mode & HUD hide/show verified.');
}
