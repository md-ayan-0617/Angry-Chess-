import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import RAPIER from '@dimforge/rapier3d-compat';
import { Chess } from 'chess.js';
import gsap from 'gsap';
import {
  BLENDER_CAMERA_LIMITS,
  BOARD_HALF_FIELD,
  BOARD_SURFACE_Y,
  BOARD_WIDTH,
  CAMERA_STATES,
  CANCEL_PULL_NORM,
  FILES,
  GRAVITY_Y,
  MAX_PULL_DISTANCE,
  MAX_THROW_SQUARES,
  PIECE_NAMES,
  PIECE_PHYSICS_CONFIG,
  PIECE_VALUES,
  SQUARE_SIZE,
  TRAJECTORY_DOT_COUNT,
  WORLD_SCALE,
  assetKeyFromChessPiece,
  computeBallisticForDisplacement,
  computeMobilePerformanceProfile,
  computeResponsiveViewportProfile,
  isMobilePhoneViewport,
  resolveSecondStrikeMove,
  squareToWorldXZ,
  worldXZToSquare,
} from './constants.js';
import { ChessBotEngine } from './chessAI.js';

const PIECE_ASSET_KEYS = [
  'light_king',
  'light_queen',
  'light_rook',
  'light_bishop',
  'light_knight',
  'light_pawn',
  'dark_king',
  'dark_queen',
  'dark_rook',
  'dark_bishop',
  'dark_knight',
  'dark_pawn',
];

function createStudioEnvironmentTexture(renderer) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x0c0806);

  const topStrip = new THREE.Mesh(
    new THREE.PlaneGeometry(14, 4.5),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(2.6, 2.35, 1.95), side: THREE.DoubleSide })
  );
  topStrip.position.set(0, 9.5, -0.5);
  topStrip.rotation.x = Math.PI / 2;
  envScene.add(topStrip);

  const keyCard = new THREE.Mesh(
    new THREE.PlaneGeometry(8, 8),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(2.8, 2.45, 1.95), side: THREE.DoubleSide })
  );
  keyCard.position.set(-8.5, 6.2, 5.2);
  keyCard.lookAt(0, 0, 0);
  envScene.add(keyCard);

  const rimCard = new THREE.Mesh(
    new THREE.PlaneGeometry(12, 5),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 1.95, 1.35), side: THREE.DoubleSide })
  );
  rimCard.position.set(2.5, 5.0, -9.5);
  rimCard.lookAt(0, 0, 0);
  envScene.add(rimCard);

  const fillCard = new THREE.Mesh(
    new THREE.PlaneGeometry(8, 6),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(0.95, 1.02, 1.15), side: THREE.DoubleSide })
  );
  fillCard.position.set(9.0, 4.0, 4.5);
  fillCard.lookAt(0, 0, 0);
  envScene.add(fillCard);

  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(24, 24),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(0.06, 0.04, 0.03), side: THREE.DoubleSide })
  );
  floor.position.set(0, -6, 0);
  floor.rotation.x = -Math.PI / 2;
  envScene.add(floor);

  const envRT = pmrem.fromScene(envScene, 0.045);
  pmrem.dispose();
  return envRT;
}

export class ChessEngine {
  constructor(container, { soundEngine, callbacks, reducedMotion = false, initialAimDifficulty = 'EASY' }) {
    this.container = container;
    this.soundEngine = soundEngine;
    this.callbacks = callbacks || {};
    this.reducedMotion = reducedMotion;
    this.aimDifficulty = initialAimDifficulty === 'HARD' ? 'HARD' : 'EASY';
    this.isMobile = this._detectMobileViewport();
    this.perf = computeMobilePerformanceProfile(
      this.isMobile,
      typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1
    );

    this.disposed = false;
    this.ready = false;
    this.scrollProgress = 0;
    this.arenaActive = false;

    this.chess = new Chess();
    this.botEngine = new ChessBotEngine();
    this.gameMode = 'ai'; // '2p' | 'ai'
    this.botDifficulty = 'medium'; // 'easy' | 'medium' | 'hard'
    this.botThinking = false;
    this.aiEngineLabel = 'Stockfish 19 WASM';
    this.aiTurnToken = 0;
    this.aiTimeline = null;
    this.strictMode = false;
    this.invalidMoveCounts = { w: 0, b: 0 };
    this.autoFlip = false;
    this.boardFlipped = false;

    this.cameraState = CAMERA_STATES.HERO_IDLE;
    this.cameraPreset = 1; // 1..5 switchable camera presets
    this.camTween = null;
    this.layoutTween = null;
    this.sidePanelVisible = true;
    this.arenaLiveLayout = null;
    this.manualCameraOverride = false;
    this.focusSquare = 'e2';
    this.impactHoldTimer = null;
    this.heroIdleTimer = null;
    this.heroUserDragging = false;
    this.heroModeActive = true;
    this.appliedOffsetXFrac = 0;
    this.appliedOffsetYFrac = 0;
    this.shakeTrauma = 0;
    this.aiPendingTimer = null;

    this.pieceMeshesBySquare = new Map();
    this.hoveredSquare = null;
    this.isDragging = false;
    this.dragOriginSquare = null;
    this.dragEvaluation = null;
    this.pendingPromotion = null;
    this.flightState = null;
    this.settleTimeline = null;

    // Rapier dynamic bodies strictly for knocked/captured piece tumbles off-board
    this.knockbackBodies = [];
    this.particles = [];
    this._sparkGeomIntense = null;
    this._sparkGeomSoft = null;
    this._chaosQ = new THREE.Quaternion();
    this._chaosUp = new THREE.Vector3();

    // TOTAL ANGRY sandbox rage physics state
    this.chaosEntries = [];
    this.chaosColliderToEntry = new Map();
    this.hoveredChaosEntry = null;
    this.dragChaosEntry = null;
    this.chaosThrownEntry = null;
    this.chaosKnockdowns = 0;
    this.chaosShotCount = 0;
    this.hitstopRemaining = 0;
    this.isRestoring = false;
    this.restoreTweens = [];

    this.pointerNDC = new THREE.Vector2(0, 0);
    this.parallaxTarget = new THREE.Vector2(0, 0);
    this.parallaxCurrent = new THREE.Vector2(0, 0);

    const heroDefault = this._getHeroDefaultPose();
    this.heroDeparturePos = heroDefault.pos.clone();
    this.heroDepartureTarget = heroDefault.target.clone();
    const initArena = this._getArenaLayoutOffsets();
    this.arenaDeparturePos = initArena.camPos.clone();
    this.arenaDepartureTarget = initArena.lookAt.clone();
    this.heroThreshold = 0.045;

    this.choreo = {
      boardX: 0,
      boardY: -0.06,
      boardZ: 0,
      rotX: 0,
      rotY: 0,
      rotZ: 0,
      boardScale: heroDefault.boardScale,
      camX: heroDefault.pos.x,
      camY: heroDefault.pos.y,
      camZ: heroDefault.pos.z,
      lookX: heroDefault.target.x,
      lookY: heroDefault.target.y,
      lookZ: heroDefault.target.z,
      viewOffsetXFrac: heroDefault.viewOffsetXFrac,
      viewOffsetYFrac: heroDefault.viewOffsetYFrac,
      keyIntensity: 2.65,
      rimIntensity: 2.25,
    };

    this.cameraGoalPos = new THREE.Vector3();
    this.cameraGoalLook = new THREE.Vector3();
    this.cameraCurrLook = heroDefault.target.clone();

    this.raycaster = new THREE.Raycaster();
    this.boardPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this.elapsedTime = 0;
    this.lastFrameTime = performance.now();
    this.physicsAccumulator = 0;
    this.rafId = null;

    this._initScene();
  }

  _detectMobileViewport() {
    const cw = this.container?.clientWidth;
    if (cw) return isMobilePhoneViewport(cw);
    return isMobilePhoneViewport();
  }

  _initScene() {
    const width = Math.max(this.container.clientWidth || window.innerWidth, 1);
    const height = Math.max(this.container.clientHeight || window.innerHeight, 1);
    this.isMobile = this._detectMobileViewport();
    this.perf = computeMobilePerformanceProfile(this.isMobile, window.devicePixelRatio || 1);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(this.perf.maxPixelRatio);
    this.renderer.setSize(width, height);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.shadowMap.enabled = this.perf.shadowsEnabled;
    if (this.perf.shadowsEnabled) {
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    }
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    if (this.perf.useStudioEnvMap) {
      this.envRT = createStudioEnvironmentTexture(this.renderer);
      this.scene.environment = this.envRT.texture;
    } else {
      this.envRT = null;
      this.scene.environment = null;
    }

    const heroDefault = this._getHeroDefaultPose();
    const profile = this._getViewportProfile();
    this.camera = new THREE.PerspectiveCamera(profile.fov, width / height, 0.05, 90);
    this.camera.position.copy(heroDefault.pos);
    this._applyCameraViewOffset(heroDefault.viewOffsetXFrac, heroDefault.viewOffsetYFrac);
    this.camera.lookAt(heroDefault.target);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = BLENDER_CAMERA_LIMITS.dampingFactor;
    this.controls.enablePan = true;
    this.controls.screenSpacePanning = true;
    this.controls.panSpeed = 0.88;
    this.controls.rotateSpeed = 0.86;
    this.controls.zoomSpeed = 1.0;
    this.controls.enableZoom = true;
    this.controls.mouseButtons = {
      LEFT: THREE.MOUSE.ROTATE,
      MIDDLE: THREE.MOUSE.ROTATE,
      RIGHT: THREE.MOUSE.PAN,
    };
    this.controls.touches = {
      ONE: THREE.TOUCH.ROTATE,
      TWO: THREE.TOUCH.DOLLY_PAN,
    };
    this.controls.target.copy(heroDefault.target);
    this._applyControlsProfile('hero');
    this.controls.enabled = true;
    this.controls.autoRotate = !this.reducedMotion && this.perf.enableIdleMotion;
    this.controls.update();

    this.controls.addEventListener('start', () => {
      this._cancelCameraAnimations();
      if (!this.arenaActive && this.scrollProgress <= this.heroThreshold) {
        this.heroUserDragging = true;
        this.controls.autoRotate = false;
        clearTimeout(this.heroIdleTimer);
        if (this.renderer?.domElement) this.renderer.domElement.style.cursor = 'grabbing';
      }
    });

    this.controls.addEventListener('change', () => {
      if (!this.camTween && this.controls?.target) {
        this._clampCameraTarget();
      }
    });

    this.controls.addEventListener('end', () => {
      if (this.heroUserDragging) {
        this.heroUserDragging = false;
        if (!this.arenaActive && this.scrollProgress <= this.heroThreshold) {
          if (this.renderer?.domElement) this.renderer.domElement.style.cursor = 'grab';
          this._scheduleHeroAutoRotateResume(3000);
        }
      }
    });

    this.hemiLight = new THREE.HemisphereLight(0xfff1d6, 0x160f0b, 0.44);
    this.scene.add(this.hemiLight);

    this.keyLight = new THREE.DirectionalLight(0xfff4e0, 2.75);
    this.keyLight.position.set(-7.5, 9.5, 5.2);
    this.keyLight.castShadow = this.perf.shadowsEnabled;
    this.keyLight.shadow.mapSize.set(2048, 2048);
    this.keyLight.shadow.camera.near = 1.5;
    this.keyLight.shadow.camera.far = 28;
    const d = 5.4;
    this.keyLight.shadow.camera.left = -d;
    this.keyLight.shadow.camera.right = d;
    this.keyLight.shadow.camera.top = d;
    this.keyLight.shadow.camera.bottom = -d;
    this.keyLight.shadow.bias = -0.00035;
    this.keyLight.shadow.normalBias = 0.022;
    this.scene.add(this.keyLight);

    this.fillLight = new THREE.DirectionalLight(0xdce5f4, 0.9);
    this.fillLight.position.set(8.5, 4.8, 4.5);
    this.scene.add(this.fillLight);

    this.rimLight = new THREE.DirectionalLight(0xffdba8, 2.35);
    this.rimLight.position.set(3.2, 6.2, -9.0);
    this.scene.add(this.rimLight);

    this._applyMobileRenderProfile(false);

    this.boardStageGroup = new THREE.Group();
    this.scene.add(this.boardStageGroup);
    this.keyLight.target = this.boardStageGroup;

    // Inner rotator rotates smoothly 180 deg on Flip Board while preserving board-local raycast
    this.boardRotatorGroup = new THREE.Group();
    this.boardStageGroup.add(this.boardRotatorGroup);

    this.boardMeshGroup = new THREE.Group();
    this.boardMeshGroup.scale.setScalar(WORLD_SCALE);
    this.boardRotatorGroup.add(this.boardMeshGroup);

    this.piecesGroup = new THREE.Group();
    this.boardRotatorGroup.add(this.piecesGroup);

    this.knockbackGroup = new THREE.Group();
    this.boardRotatorGroup.add(this.knockbackGroup);

    this.particlesGroup = new THREE.Group();
    this.boardRotatorGroup.add(this.particlesGroup);

    this._initAimVisuals();
    this._bindEvents();
  }

  _initAimVisuals() {
    this.aimGroup = new THREE.Group();
    this.boardRotatorGroup.add(this.aimGroup);

    // 1. Origin square highlight ring
    this.originTileMesh = this._createSquareHighlight(0xc9a34a, 0.45);
    this.originTileMesh.visible = false;
    this.aimGroup.add(this.originTileMesh);

    // 2. Landing square highlight ring + translucent fill
    const landingGroup = new THREE.Group();
    const fillGeo = new THREE.PlaneGeometry(SQUARE_SIZE * 0.88, SQUARE_SIZE * 0.88);
    fillGeo.rotateX(-Math.PI / 2);
    this.landingFillMat = new THREE.MeshBasicMaterial({
      color: 0xc9a34a,
      transparent: true,
      opacity: 0.28,
      side: THREE.DoubleSide,
    });
    const fillMesh = new THREE.Mesh(fillGeo, this.landingFillMat);
    fillMesh.position.y = 0.01;
    landingGroup.add(fillMesh);

    this.landingBorderMat = new THREE.MeshBasicMaterial({
      color: 0xe0c378,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
    });
    const borderGeo = new THREE.RingGeometry(SQUARE_SIZE * 0.42, SQUARE_SIZE * 0.49, 4);
    borderGeo.rotateZ(Math.PI / 4);
    borderGeo.rotateX(-Math.PI / 2);
    const borderMesh = new THREE.Mesh(borderGeo, this.landingBorderMat);
    borderMesh.position.y = 0.014;
    borderMesh.scale.set(1.26, 1, 1.26);
    landingGroup.add(borderMesh);
    landingGroup.visible = false;
    this.landingTileGroup = landingGroup;
    this.aimGroup.add(landingGroup);

    // 3. Threatened King Crimson Pulse Ring
    this.checkKingRing = this._createSquareHighlight(0xb8292f, 0.85);
    this.checkKingRing.visible = false;
    this.aimGroup.add(this.checkKingRing);

    // 4. Elastic pull tether guide from origin square to pulled piece
    const tetherGeo = new THREE.BufferGeometry();
    tetherGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
    this.tetherMat = new THREE.LineBasicMaterial({
      color: 0xe0c378,
      transparent: true,
      opacity: 0.9,
    });
    this.tetherLine = new THREE.Line(tetherGeo, this.tetherMat);
    this.tetherLine.frustumCulled = false;
    this.tetherLine.visible = false;
    this.aimGroup.add(this.tetherLine);

    // Elastic 3D pull-back rubber band tension strap (visible in both EASY & HARD)
    const bandGeo = new THREE.CylinderGeometry(0.018, 0.028, 1, 10);
    this.tetherBandMat = new THREE.MeshBasicMaterial({
      color: 0xe0c378,
      transparent: true,
      opacity: 0.78,
    });
    this.tetherBandMesh = new THREE.Mesh(bandGeo, this.tetherBandMat);
    this.tetherBandMesh.visible = false;
    this.aimGroup.add(this.tetherBandMesh);

    // 5. Dotted Parabolic Trajectory Preview Arc
    this.trajectoryDots = [];
    const dotGeo = new THREE.SphereGeometry(0.042, 12, 10);
    for (let i = 0; i < TRAJECTORY_DOT_COUNT; i += 1) {
      const t = i / (TRAJECTORY_DOT_COUNT - 1);
      const mat = new THREE.MeshBasicMaterial({
        color: 0xe0c378,
        transparent: true,
        opacity: 0.92 * (1 - t * 0.55),
      });
      const dot = new THREE.Mesh(dotGeo, mat);
      dot.scale.setScalar(1.0 - t * 0.42);
      dot.visible = false;
      this.aimGroup.add(dot);
      this.trajectoryDots.push(dot);
    }
  }

  _createSquareHighlight(hexColor, opacity) {
    const g = new THREE.Group();
    const fillGeo = new THREE.PlaneGeometry(SQUARE_SIZE * 0.88, SQUARE_SIZE * 0.88);
    fillGeo.rotateX(-Math.PI / 2);
    const fill = new THREE.Mesh(
      fillGeo,
      new THREE.MeshBasicMaterial({
        color: hexColor,
        transparent: true,
        opacity: opacity * 0.55,
        side: THREE.DoubleSide,
      })
    );
    fill.position.y = 0.008;

    const ringGeo = new THREE.RingGeometry(SQUARE_SIZE * 0.41, SQUARE_SIZE * 0.47, 36);
    ringGeo.rotateX(-Math.PI / 2);
    const ring = new THREE.Mesh(
      ringGeo,
      new THREE.MeshBasicMaterial({
        color: hexColor,
        transparent: true,
        opacity,
        side: THREE.DoubleSide,
      })
    );
    ring.position.y = 0.012;
    g.add(fill, ring);
    return g;
  }

  _applyMobileRenderProfile(syncMeshes = true) {
    if (!this.renderer || !this.scene) return;
    this.renderer.setPixelRatio(this.perf.maxPixelRatio);
    this.renderer.shadowMap.enabled = this.perf.shadowsEnabled;
    if (this.perf.shadowsEnabled) {
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    }

    if (this.perf.useStudioEnvMap) {
      if (!this.envRT) {
        this.envRT = createStudioEnvironmentTexture(this.renderer);
      }
      this.scene.environment = this.envRT.texture;
      this.hemiLight?.color.setHex(0xfff1d6);
      this.hemiLight?.groundColor.setHex(0x160f0b);
      if (this.hemiLight) this.hemiLight.intensity = 0.44;
      if (this.fillLight) this.fillLight.intensity = 0.9;
      if (this.keyLight) {
        this.keyLight.castShadow = true;
        this.keyLight.intensity = 2.75;
      }
      if (this.rimLight) this.rimLight.intensity = 2.35;
    } else {
      this.scene.environment = null;
      // Fast, bright 3-point direct rig keeps ivory, espresso wood & gold clear without PMREM/shadow cost
      this.hemiLight?.color.setHex(0xfff4de);
      this.hemiLight?.groundColor.setHex(0x281c14);
      if (this.hemiLight) this.hemiLight.intensity = 0.96;
      if (this.fillLight) this.fillLight.intensity = 1.35;
      if (this.keyLight) {
        this.keyLight.castShadow = false;
        this.keyLight.intensity = 3.15;
      }
      if (this.rimLight) this.rimLight.intensity = 2.65;
    }

    if (this.controls && !this.perf.enableIdleMotion) {
      this.controls.autoRotate = false;
      clearTimeout(this.heroIdleTimer);
    }

    if (syncMeshes) {
      const castRecv = this.perf.shadowsEnabled;
      this.boardMeshGroup?.traverse((child) => {
        if (child.isMesh) {
          child.castShadow = castRecv;
          child.receiveShadow = castRecv;
        }
      });
      this.piecesGroup?.traverse((child) => {
        if (child.isMesh) {
          child.castShadow = castRecv;
          child.receiveShadow = castRecv;
        }
      });
    }
  }

  _bindEvents() {
    this._onResize = () => {
      if (this.disposed) return;
      const w = Math.max(this.container.clientWidth || window.innerWidth, 1);
      const h = Math.max(this.container.clientHeight || window.innerHeight, 1);
      const nextIsMobile = this._detectMobileViewport();
      const mobileChanged = nextIsMobile !== this.isMobile;
      this.isMobile = nextIsMobile;
      this.perf = computeMobilePerformanceProfile(nextIsMobile, window.devicePixelRatio || 1);

      const profile = this._getViewportProfile();
      this.camera.fov = profile.fov;
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setPixelRatio(this.perf.maxPixelRatio);
      this.renderer.setSize(w, h);
      if (mobileChanged) {
        this._applyMobileRenderProfile(true);
      }
      this._applyControlsProfile(this.arenaActive ? 'arena' : 'hero');
      if (this.scrollProgress <= this.heroThreshold) {
        const heroDef = this._getHeroDefaultPose();
        this._applyCameraViewOffset(heroDef.viewOffsetXFrac, heroDef.viewOffsetYFrac, true);
      } else if (this.arenaActive) {
        const arena = this._getArenaLayoutOffsets();
        if (!this.layoutTween) {
          this.arenaLiveLayout = {
            boardX: arena.boardX,
            boardY: arena.boardY,
            boardScale: arena.boardScale,
            viewOffsetXFrac: arena.viewOffsetXFrac,
            viewOffsetYFrac: arena.viewOffsetYFrac,
          };
        }
        const liveLayout = this.arenaLiveLayout || arena;
        this._applyCameraViewOffset(liveLayout.viewOffsetXFrac, liveLayout.viewOffsetYFrac, true);
      } else {
        this._applyCameraViewOffset(this.appliedOffsetXFrac, this.appliedOffsetYFrac, true);
      }
    };

    this._onOrientationChange = () => {
      this._onResize();
      clearTimeout(this.orientationTimer);
      this.orientationTimer = setTimeout(() => {
        if (!this.disposed) this._onResize();
      }, 160);
    };

    this._onTouchMove = (e) => {
      if (this.isDragging && e.cancelable) {
        e.preventDefault();
      }
    };

    this._onPointerMove = (e) => {
      const rect = this.renderer.domElement.getBoundingClientRect();
      this.pointerNDC.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointerNDC.y = -(((e.clientY - rect.top) / rect.height) * 2 - 1);
      this.parallaxTarget.set(this.pointerNDC.x, this.pointerNDC.y);

      if (!this.ready || !this.arenaActive) return;

      if (this.isDragging) {
        this._updatePullFromPointer(e);
        return;
      }

      if (this.isMobile || e.pointerType === 'touch') {
        return;
      }

      if (this._canInteract()) {
        this._updateHoverFromPointer(e);
      } else {
        this._clearHover();
      }
    };

    this._onPointerDown = (e) => {
      if (!this.ready) return;
      if (e.pointerType === 'touch' && this.controls) {
        this.controls.enableZoom = true;
      }

      // Secondary finger touches or right/middle/Shift/Ctrl/Alt/Meta clicks always belong to Blender camera orbit/pan
      const isModifierOrAuxClick =
        e.pointerType !== 'touch' &&
        (e.button !== 0 || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey);
      const isMultiTouch = e.pointerType === 'touch' && !e.isPrimary;
      if (isModifierOrAuxClick || isMultiTouch) {
        this._cancelCameraAnimations();
        if (this.controls) {
          this.controls.enabled =
            this.arenaActive || (!this.arenaActive && this.scrollProgress <= this.heroThreshold);
        }
        return;
      }

      if (!this.arenaActive) {
        // Hero 360 showcase: OrbitControls handles orbit, pan & pinch zoom
        this._cancelCameraAnimations();
        return;
      }

      this.soundEngine?.ensureContext();

      if (!this._canInteract()) {
        this._cancelCameraAnimations();
        if (this.controls) this.controls.enabled = true;
        return;
      }

      if (this.gameMode === 'TOTAL_ANGRY') {
        const cEntry = this._findChaosEntryAtPointer(e);
        if (!cEntry) {
          this._cancelCameraAnimations();
          this.controls.enabled = true;
          return;
        }
        this.controls.enabled = false;
        this._cancelCameraAnimations({ manualCamera: false });
        this.isDragging = true;
        this.dragChaosEntry = cEntry;
        this.focusSquare = cEntry.square || 'e4';
        this._clearHover();

        const p = cEntry.body.translation();
        cEntry.dragAnchor = { x: p.x, y: Math.max(BOARD_SURFACE_Y, p.y), z: p.z };
        cEntry.body.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true);
        cEntry.colliders.forEach((col) => col.setSensor(true));

        this.renderer.domElement.setPointerCapture?.(e.pointerId);
        this.renderer.domElement.style.cursor = 'grabbing';
        this.originTileMesh.position.set(cEntry.dragAnchor.x, 0, cEntry.dragAnchor.z);
        this.originTileMesh.visible = true;
        this._setPieceRimGlow(cEntry, 0xff5a2a, 0.36);

        this.callbacks.onDragChange?.(true);
        this._updatePullFromPointer(e);
        return;
      }

      const targetSq = this._findLegalPieceAtPointer(e);
      if (!targetSq) {
        this._cancelCameraAnimations();
        this.controls.enabled = true;
        return;
      }

      this.controls.enabled = false;
      this._cancelCameraAnimations({ manualCamera: false });
      this.isDragging = true;
      this.dragOriginSquare = targetSq;
      this.focusSquare = targetSq;
      this._clearHover();
      this.renderer.domElement.setPointerCapture?.(e.pointerId);
      this.renderer.domElement.style.cursor = 'grabbing';

      const sqXZ = squareToWorldXZ(targetSq);
      this.originTileMesh.position.set(sqXZ.x, 0, sqXZ.z);
      this.originTileMesh.visible = true;
      this._setPieceRimGlow(this.pieceMeshesBySquare.get(targetSq), 0xe0c378, 0.3);

      this.callbacks.onDragChange?.(true);
      this._updatePullFromPointer(e);
    };

    this._onWheelCapture = (e) => {
      if (!this.controls || !this.controls.enabled) return;
      const inHero = !this.arenaActive && this.scrollProgress <= this.heroThreshold;
      const zoomModifier = Boolean(e.ctrlKey || e.altKey || e.metaKey);

      if (inHero) {
        if (zoomModifier) {
          this._cancelCameraAnimations();
          this._pauseHeroAutoRotateAndScheduleResume();
          this.controls.enableZoom = true;
          if (e.cancelable) e.preventDefault();
        } else if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
          if (e.cancelable) e.preventDefault();
          this.controls.enableZoom = false;
        } else {
          this.controls.enableZoom = false;
        }
        return;
      }

      if (!this.arenaActive) return;

      this._cancelCameraAnimations();
      if (e.cancelable) e.preventDefault();

      if (e.ctrlKey || e.metaKey) {
        this.controls.enableZoom = true;
        return;
      }

      const absX = Math.abs(e.deltaX);
      const absY = Math.abs(e.deltaY);

      // Shift + wheel/trackpad swipe -> smooth Blender pan across board
      if (e.shiftKey) {
        this.controls.enableZoom = false;
        this._panCameraByScreenPixels(-e.deltaX * 0.65, -e.deltaY * 0.65);
        return;
      }

      // 2-finger angled/horizontal Mac trackpad drag -> smooth Blender 360° orbit
      if (absX >= 2.5 && absX >= absY * 0.35) {
        this.controls.enableZoom = false;
        this._orbitCameraByAngles(-e.deltaX * 0.0055, -e.deltaY * 0.0045);
        return;
      }

      // Vertical mouse wheel / vertical trackpad pinch -> smooth detail zoom
      this.controls.enableZoom = true;
    };

    this._onPointerUp = (e) => {
      if (!this.isDragging) return;
      this.isDragging = false;
      this.controls.enabled =
        this.arenaActive || (!this.arenaActive && this.scrollProgress <= this.heroThreshold);
      this.renderer.domElement.releasePointerCapture?.(e.pointerId);
      this.renderer.domElement.style.cursor = 'default';
      this.callbacks.onDragChange?.(false);
      this._releaseSlingshot();
    };

    this._onContextMenu = (e) => {
      e.preventDefault();
    };

    this._onDblClick = (e) => {
      if (!this.ready || this.isDragging || this.pendingPromotion || this.isRestoring) return;
      const inHero = !this.arenaActive && this.scrollProgress <= this.heroThreshold;
      if (!this.arenaActive && !inHero) return;

      const hitEntry = this._findAnyPieceEntryAtPointer(e);
      if (hitEntry) {
        this.focusPieceEntry(hitEntry);
      } else if (this.arenaActive) {
        this.resetCamera();
      } else {
        this.resetHeroView();
      }
    };

    window.addEventListener('resize', this._onResize);
    window.addEventListener('orientationchange', this._onOrientationChange);
    document.addEventListener('fullscreenchange', this._onOrientationChange);
    window.addEventListener('pointermove', this._onPointerMove);
    this.renderer.domElement.addEventListener('pointerdown', this._onPointerDown, { capture: true });
    this.renderer.domElement.addEventListener('touchmove', this._onTouchMove, { passive: false });
    this.renderer.domElement.addEventListener('wheel', this._onWheelCapture, { capture: true, passive: false });
    this.renderer.domElement.addEventListener('contextmenu', this._onContextMenu);
    this.renderer.domElement.addEventListener('dblclick', this._onDblClick);
    window.addEventListener('pointerup', this._onPointerUp);
    window.addEventListener('pointercancel', this._onPointerUp);
  }

  _canInteract() {
    if (this.isRestoring || this.pendingPromotion) return false;
    if (this.gameMode === 'TOTAL_ANGRY') {
      return this.arenaActive && !this.disposed;
    }
    if (this.flightState || this.settleTimeline || this.chess.isGameOver()) return false;
    if (this.cameraState !== CAMERA_STATES.AIM_READY) return false;
    if (this.gameMode === 'ai' && this.chess.turn() === 'b') return false;
    return true;
  }

  async init() {
    await RAPIER.init();
    if (this.disposed) return;

    this.rapierWorld = new RAPIER.World({ x: 0, y: GRAVITY_Y, z: 0 });
    this.eventQueue = new RAPIER.EventQueue(true);
    const floorBody = this.rapierWorld.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    this.rapierWorld.createCollider(
      RAPIER.ColliderDesc.cuboid(BOARD_WIDTH / 2, 0.29, BOARD_WIDTH / 2)
        .setTranslation(0, -0.29, 0)
        .setFriction(0.68)
        .setRestitution(0.22),
      floorBody
    );

    const manifestResp = await fetch('/assets/assets-manifest.json');
    if (this.disposed) return;
    if (!manifestResp.ok) throw new Error('Failed to load assets-manifest.json');
    this.manifest = await manifestResp.json();
    if (this.disposed) return;

    const loader = new GLTFLoader();
    const loadGLB = (file) =>
      new Promise((resolve, reject) => {
        loader.load(`/assets/${file}`, resolve, undefined, reject);
      });

    const [boardGltf, ...pieceGltfs] = await Promise.all([
      loadGLB(this.manifest.board.file),
      ...PIECE_ASSET_KEYS.map((key) => loadGLB(this.manifest.pieces[key].file)),
    ]);

    if (this.disposed) return;

    this._prepareBoard(boardGltf.scene);
    this.pieceTemplates = {};
    PIECE_ASSET_KEYS.forEach((key, idx) => {
      this._prepareTemplate(pieceGltfs[idx].scene);
      this.pieceTemplates[key] = pieceGltfs[idx].scene;
    });

    this.syncPiecesFromChess();
    this._emitHUD();
    // Pre-warm Stockfish 19 WASM worker silently in background
    this.botEngine.ensureWorker().catch(() => {});

    this.ready = true;
    if (this.renderer?.domElement && !this.arenaActive) {
      this.renderer.domElement.style.cursor = 'grab';
    }
    this.callbacks.onReady?.();
    this._startLoop();
  }

  _prepareMaterial(mat) {
    if (!mat) return;
    if (mat.metalness > 0.5) {
      mat.envMapIntensity = 1.25;
    } else if (mat.roughness < 0.25) {
      mat.envMapIntensity = 0.9;
    } else {
      mat.envMapIntensity = 0.65;
    }
    mat.needsUpdate = true;
  }

  _prepareBoard(boardScene) {
    const useShadows = this.perf.shadowsEnabled;
    boardScene.traverse((child) => {
      if (child.isMesh) {
        child.castShadow = useShadows;
        child.receiveShadow = useShadows;
        if (Array.isArray(child.material)) {
          child.material.forEach((m) => this._prepareMaterial(m));
        } else {
          this._prepareMaterial(child.material);
        }
      }
    });
    this.boardMeshGroup.add(boardScene);
  }

  _prepareTemplate(root) {
    const useShadows = this.perf.shadowsEnabled;
    root.traverse((child) => {
      if (child.isMesh) {
        child.castShadow = useShadows;
        child.receiveShadow = useShadows;
        if (Array.isArray(child.material)) {
          child.material.forEach((m) => this._prepareMaterial(m));
        } else {
          this._prepareMaterial(child.material);
        }
      }
    });
  }

  _spawnPieceMesh(color, type, square) {
    const key = assetKeyFromChessPiece(color, type);
    const template = this.pieceTemplates[key];
    const mesh = template.clone(true);
    mesh.scale.setScalar(WORLD_SCALE);

    // Clone materials per piece so individual hover/drag rim highlights never leak
    const clonedMats = [];
    mesh.traverse((child) => {
      if (child.isMesh) {
        if (Array.isArray(child.material)) {
          child.material = child.material.map((m) => {
            const c = m.clone();
            clonedMats.push(c);
            return c;
          });
        } else if (child.material) {
          const c = child.material.clone();
          clonedMats.push(c);
          child.material = c;
        }
      }
    });

    const xz = squareToWorldXZ(square);
    mesh.position.set(xz.x, BOARD_SURFACE_Y, xz.z);
    this.piecesGroup.add(mesh);

    const entry = { square, color, type, mesh, mats: clonedMats };
    this.pieceMeshesBySquare.set(square, entry);
    return entry;
  }

  syncPiecesFromChess() {
    for (const entry of this.pieceMeshesBySquare.values()) {
      this.piecesGroup.remove(entry.mesh);
    }
    this.pieceMeshesBySquare.clear();

    const grid = this.chess.board();
    for (let r = 0; r < 8; r += 1) {
      for (let f = 0; f < 8; f += 1) {
        const cell = grid[r][f];
        if (!cell) continue;
        const sq = `${FILES[f]}${8 - r}`;
        this._spawnPieceMesh(cell.color, cell.type, sq);
      }
    }

    this._updateCheckHighlight();
  }

  _setPieceRimGlow(entry, hex = 0x000000, intensity = 0) {
    if (!entry) return;
    entry.mats.forEach((m) => {
      if (m.emissive) {
        m.emissive.setHex(hex);
        m.emissiveIntensity = intensity;
      }
    });
  }

  _clearHover() {
    if (this.hoveredChaosEntry) {
      this._setPieceRimGlow(this.hoveredChaosEntry, 0x000000, 0);
      this.hoveredChaosEntry = null;
    }
    if (this.hoveredSquare) {
      const prev = this.pieceMeshesBySquare.get(this.hoveredSquare);
      this._setPieceRimGlow(prev, 0x000000, 0);
      this.hoveredSquare = null;
    }
    if (this.renderer?.domElement && !this.isDragging && this.arenaActive) {
      this.renderer.domElement.style.cursor = 'default';
    }
  }

  _raycastBoardLocal(e, planeY = 0) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -(((e.clientY - rect.top) / rect.height) * 2 - 1)
    );
    this.raycaster.setFromCamera(ndc, this.camera);

    const localPlane = this.boardPlane.clone();
    localPlane.constant = -planeY;
    localPlane.applyMatrix4(this.boardRotatorGroup.matrixWorld);

    const hitWorld = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(localPlane, hitWorld)) return null;
    return this.boardRotatorGroup.worldToLocal(hitWorld);
  }

  _findEntryFromPointer(e, candidates, fallbackRadius = 0.34, useBodyPos = false) {
    if (!candidates || candidates.length === 0) return null;

    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -(((e.clientY - rect.top) / rect.height) * 2 - 1)
    );
    this.raycaster.setFromCamera(ndc, this.camera);

    const hits = this.raycaster.intersectObjects(
      candidates.map((p) => p.mesh),
      true
    );
    if (hits.length > 0) {
      let obj = hits[0].object;
      while (obj && obj.parent !== this.piecesGroup && obj.parent !== this.knockbackGroup) {
        obj = obj.parent;
      }
      const found = candidates.find((p) => p.mesh === obj);
      if (found) return found;
    }

    if (fallbackRadius <= 0) return null;
    const localHit = this._raycastBoardLocal(e, 0.12);
    if (!localHit) return null;
    let best = null;
    let bestDist = fallbackRadius;
    for (const item of candidates) {
      let px;
      let pz;
      if (useBodyPos && item.body) {
        const bp = item.body.translation();
        px = bp.x;
        pz = bp.z;
      } else {
        const xz = squareToWorldXZ(item.square);
        px = xz.x;
        pz = xz.z;
      }
      const d = Math.hypot(localHit.x - px, localHit.z - pz);
      if (d < bestDist) {
        bestDist = d;
        best = item;
      }
    }
    return best;
  }

  _findLegalPieceAtPointer(e) {
    const turn = this.chess.turn();
    const legalPieces = [];
    for (const entry of this.pieceMeshesBySquare.values()) {
      if (entry.color === turn && this.chess.moves({ square: entry.square, verbose: true }).length > 0) {
        legalPieces.push(entry);
      }
    }
    const found = this._findEntryFromPointer(e, legalPieces, 0.34, false);
    return found ? found.square : null;
  }

  _findChaosEntryAtPointer(e) {
    const activeEntries = this.chaosEntries.filter(
      (c) => c.mesh.visible && c.body.translation().y > -1.8
    );
    return this._findEntryFromPointer(e, activeEntries, 0.36, true);
  }

  _findAnyPieceEntryAtPointer(e) {
    if (this.gameMode === 'TOTAL_ANGRY') {
      const visibleChaos = this.chaosEntries.filter((c) => c.mesh.visible);
      return this._findEntryFromPointer(e, visibleChaos, 0.34, true);
    }
    const allPieces = Array.from(this.pieceMeshesBySquare.values()).filter((p) => p.mesh.visible);
    return this._findEntryFromPointer(e, allPieces, 0.32, false);
  }

  _updateHoverFromPointer(e) {
    if (this.gameMode === 'TOTAL_ANGRY') {
      const cEntry = this._findChaosEntryAtPointer(e);
      if (cEntry !== this.hoveredChaosEntry) {
        this._clearHover();
        if (cEntry) {
          this.hoveredChaosEntry = cEntry;
          this._setPieceRimGlow(cEntry, 0xff5a2a, 0.28);
          this.renderer.domElement.style.cursor = 'grab';
        }
      }
      return;
    }

    const sq = this._findLegalPieceAtPointer(e);
    if (sq !== this.hoveredSquare) {
      this._clearHover();
      if (sq) {
        this.hoveredSquare = sq;
        this.focusSquare = sq;
        this._setPieceRimGlow(this.pieceMeshesBySquare.get(sq), 0xc9a34a, 0.22);
        this.renderer.domElement.style.cursor = 'grab';
      }
    }
  }

  _updateChaosPull(e) {
    const entry = this.dragChaosEntry;
    if (!entry) return;
    const localHit = this._raycastBoardLocal(e, 0.16);
    if (!localHit) return;

    const anchor = entry.dragAnchor;
    let rawPullX = localHit.x - anchor.x;
    let rawPullZ = localHit.z - anchor.z;
    const rawDist = Math.hypot(rawPullX, rawPullZ);
    const clampedDist = Math.min(rawDist, MAX_PULL_DISTANCE);

    if (rawDist > 1e-5) {
      rawPullX = (rawPullX / rawDist) * clampedDist;
      rawPullZ = (rawPullZ / rawDist) * clampedDist;
    }

    const pullNorm = clampedDist / MAX_PULL_DISTANCE;
    const powerPct = Math.round(pullNorm * 100);

    const drawOffsetFactor = 0.36;
    const drawnX = anchor.x + rawPullX * drawOffsetFactor;
    const drawnZ = anchor.z + rawPullZ * drawOffsetFactor;
    const drawnY = anchor.y + 0.14 * pullNorm;

    entry.body.setNextKinematicTranslation({ x: drawnX, y: drawnY, z: drawnZ });

    const forwardX = clampedDist > 1e-4 ? -rawPullX / clampedDist : 0;
    const forwardZ = clampedDist > 1e-4 ? -rawPullZ / clampedDist : -1;

    const tiltQ = new THREE.Quaternion();
    if (pullNorm > CANCEL_PULL_NORM) {
      const tiltE = new THREE.Euler(forwardZ * 0.18 * pullNorm, 0, -forwardX * 0.18 * pullNorm);
      tiltQ.setFromEuler(tiltE);
    }
    entry.body.setNextKinematicRotation({ x: tiltQ.x, y: tiltQ.y, z: tiltQ.z, w: tiltQ.w });

    if (pullNorm <= CANCEL_PULL_NORM) {
      this.dragEvaluation = { status: 'cancel', powerPct: 0 };
      this._hidePullTether();
      this.landingTileGroup.visible = false;
      this._hideTrajectory();
      this.callbacks.onTelemetry?.({
        selectedLabel: `${entry.color === 'w' ? 'White' : 'Black'} ${PIECE_NAMES[entry.type]} (Free)`,
        powerPct: 0,
        distanceSquares: 0,
        landingSquare: 'FREE',
        status: 'cancel',
        reason: 'Release to cancel launch',
      });
      return;
    }

    // Free ballistic velocity directly mapped from pull distance
    const speed = pullNorm * 13.8;
    const vx = forwardX * speed;
    const vz = forwardZ * speed;
    const vy = 1.65 + pullNorm * 5.65;
    const gAbs = Math.abs(GRAVITY_Y);
    const disc = vy * vy + 2 * gAbs * drawnY;
    const flightDuration = Math.max(0.24, (vy + Math.sqrt(Math.max(0, disc))) / gAbs);
    const landX = drawnX + vx * flightDuration;
    const landZ = drawnZ + vz * flightDuration;
    const throwDist = Math.hypot(landX - anchor.x, landZ - anchor.z);

    this.dragEvaluation = {
      status: 'rage',
      powerPct,
      vx,
      vy,
      vz,
      forwardX,
      forwardZ,
      drawnPos: new THREE.Vector3(drawnX, drawnY, drawnZ),
      targetPos: new THREE.Vector3(landX, 0, landZ),
    };

    const showGuides = this.aimDifficulty !== 'HARD';
    const bandColor = showGuides
      ? 0xff6b3d
      : pullNorm > 0.72
        ? 0xff5a2a
        : 0xff8c42;

    this._updatePullTether(
      { x: anchor.x, y: anchor.y + 0.08, z: anchor.z },
      { x: drawnX, y: drawnY + 0.14, z: drawnZ },
      bandColor,
      pullNorm
    );

    if (showGuides) {
      this.landingTileGroup.position.set(landX, 0, landZ);
      this.landingFillMat.color.setHex(0xd9381e);
      this.landingBorderMat.color.setHex(0xff8c42);
      this.landingTileGroup.visible = true;

      for (let i = 0; i < TRAJECTORY_DOT_COUNT; i += 1) {
        const frac = (i + 1) / TRAJECTORY_DOT_COUNT;
        const t = frac * flightDuration;
        const dot = this.trajectoryDots[i];
        dot.position.set(
          drawnX + vx * t,
          Math.max(0.02, drawnY + vy * t + 0.5 * GRAVITY_Y * t * t + 0.06 * (1 - frac)),
          drawnZ + vz * t
        );
        dot.material.color.setHex(i % 2 === 0 ? 0xff944d : 0xff4d2e);
        dot.visible = true;
      }
    } else {
      this.landingTileGroup.visible = false;
      this._hideTrajectory();
    }

    this.soundEngine?.playPullTick(powerPct);
    const estSq = worldXZToSquare(landX, landZ);
    this.callbacks.onTelemetry?.({
      selectedLabel: `${entry.color === 'w' ? 'White' : 'Black'} ${PIECE_NAMES[entry.type]} (Free)`,
      powerPct,
      distanceSquares: showGuides ? Number((throwDist / SQUARE_SIZE).toFixed(1)) : null,
      landingSquare: showGuides ? (estSq ? estSq : 'AIR') : 'HIDDEN',
      status: showGuides ? 'rage' : 'hard',
      reason: showGuides ? `SMASH LAUNCH — ${Math.round(speed)} u/s` : 'HARD MODE — Rely on pull tension',
    });
  }

  _updatePullFromPointer(e) {
    if (this.gameMode === 'TOTAL_ANGRY') {
      this._updateChaosPull(e);
      return;
    }

    const originSq = this.dragOriginSquare;
    const entry = this.pieceMeshesBySquare.get(originSq);
    if (!entry) return;

    const localHit = this._raycastBoardLocal(e, 0.14);
    if (!localHit) return;

    const originXZ = squareToWorldXZ(originSq);
    let rawPullX = localHit.x - originXZ.x;
    let rawPullZ = localHit.z - originXZ.z;
    const rawDist = Math.hypot(rawPullX, rawPullZ);
    const clampedDist = Math.min(rawDist, MAX_PULL_DISTANCE);

    if (rawDist > 1e-5) {
      rawPullX = (rawPullX / rawDist) * clampedDist;
      rawPullZ = (rawPullZ / rawDist) * clampedDist;
    }

    const pullNorm = clampedDist / MAX_PULL_DISTANCE;
    const powerPct = Math.round(pullNorm * 100);

    // Visibly pull piece slightly backward along slingshot draw vector
    const drawOffsetFactor = 0.36;
    const drawnX = originXZ.x + rawPullX * drawOffsetFactor;
    const drawnZ = originXZ.z + rawPullZ * drawOffsetFactor;
    const drawnY = BOARD_SURFACE_Y + 0.1 * pullNorm;
    entry.mesh.position.set(drawnX, drawnY, drawnZ);

    // Launch direction points strictly opposite pull vector
    const forwardX = clampedDist > 1e-4 ? -rawPullX / clampedDist : 0;
    const forwardZ = clampedDist > 1e-4 ? -rawPullZ / clampedDist : -1;

    if (pullNorm > CANCEL_PULL_NORM) {
      entry.mesh.rotation.x = forwardZ * 0.15 * pullNorm;
      entry.mesh.rotation.z = -forwardX * 0.15 * pullNorm;
    } else {
      entry.mesh.rotation.set(0, 0, 0);
    }

    const throwDist = pullNorm * MAX_THROW_SQUARES * SQUARE_SIZE;
    const predLandX = originXZ.x + forwardX * throwDist;
    const predLandZ = originXZ.z + forwardZ * throwDist;

    const ev = this._evaluateLandingTarget(
      originSq,
      entry.type,
      originXZ,
      { x: predLandX, z: predLandZ },
      forwardX,
      forwardZ,
      throwDist,
      pullNorm
    );
    ev.powerPct = powerPct;
    ev.dirX = forwardX;
    ev.dirZ = forwardZ;
    ev.throwDist = throwDist;
    ev.rawTargetPos = new THREE.Vector3(predLandX, BOARD_SURFACE_Y, predLandZ);
    ev.drawnPos = new THREE.Vector3(drawnX, drawnY, drawnZ);
    const snapOrRawDest =
      (ev.status === 'legal' || ev.status === 'capture') && ev.landingSquare
        ? squareToWorldXZ(ev.landingSquare)
        : { x: predLandX, z: predLandZ };
    ev.targetPos = new THREE.Vector3(snapOrRawDest.x, BOARD_SURFACE_Y, snapOrRawDest.z);
    ev.ballistic = computeBallisticForDisplacement(ev.drawnPos, snapOrRawDest, entry.type);
    this.dragEvaluation = ev;

    this._renderAimGuides(originXZ, entry.mesh.position, ev, pullNorm);
    if (pullNorm > CANCEL_PULL_NORM) {
      this.soundEngine?.playPullTick(powerPct);
    }

    const blindAim = this.aimDifficulty === 'HARD' && ev.status !== 'cancel';
    this.callbacks.onTelemetry?.({
      selectedLabel: `${entry.color === 'w' ? 'White' : 'Black'} ${PIECE_NAMES[entry.type]} — ${originSq}`,
      powerPct,
      distanceSquares: blindAim ? null : Number((throwDist / SQUARE_SIZE).toFixed(1)),
      landingSquare: blindAim ? 'HIDDEN' : ev.landingSquare || 'OUT',
      status: blindAim ? 'hard' : ev.status,
      reason: blindAim ? 'Hard Mode — Aim by pull distance & feel' : ev.reason,
    });
  }

  _evaluateLandingTarget(originSq, pieceType, originXZ, targetXZ, dirX, dirZ, throwDist, pullNorm) {
    if (pullNorm <= CANCEL_PULL_NORM) {
      return {
        status: 'cancel',
        landingSquare: originSq,
        matchedMoves: [],
        reason: 'Release to cancel pull',
      };
    }

    const landingSquare = worldXZToSquare(targetXZ.x, targetXZ.z);
    const legalMoves = this.chess.moves({ square: originSq, verbose: true });
    const matchedMoves = landingSquare
      ? legalMoves.filter((m) => m.to === landingSquare)
      : [];

    if (matchedMoves.length > 0) {
      const m = matchedMoves[0];
      const isCapture = m.flags.includes('c') || m.flags.includes('e');
      return {
        status: isCapture ? 'capture' : 'legal',
        landingSquare,
        matchedMoves,
        reason: isCapture ? `Legal capture (${m.san})` : `Legal move (${m.san})`,
      };
    }

    if (!landingSquare) {
      return {
        status: 'illegal',
        landingSquare: null,
        matchedMoves: [],
        reason: 'Too strong! Overshot the board',
      };
    }

    if (landingSquare === originSq) {
      return {
        status: 'cancel',
        landingSquare: originSq,
        matchedMoves: [],
        reason: 'Release to cancel pull',
      };
    }

    // Check if there are legal squares along approximately the aimed ray
    let minRayDist = Infinity;
    let maxRayDist = -Infinity;
    let rayLegalTarget = null;
    for (const m of legalMoves) {
      const destXZ = squareToWorldXZ(m.to);
      const vx = destXZ.x - originXZ.x;
      const vz = destXZ.z - originXZ.z;
      const len = Math.hypot(vx, vz);
      if (len < 1e-4) continue;
      const dot = (vx / len) * dirX + (vz / len) * dirZ;
      if (dot > 0.91) {
        if (len < minRayDist) minRayDist = len;
        if (len > maxRayDist) {
          maxRayDist = len;
          rayLegalTarget = m.to;
        }
      }
    }

    let reason = `Illegal destination (${landingSquare}) for ${PIECE_NAMES[pieceType]}`;
    if (rayLegalTarget) {
      if (throwDist > maxRayDist) {
        reason = `Too strong! Overshot ${rayLegalTarget}`;
      } else if (throwDist < minRayDist) {
        reason = 'Too soft! Pull further';
      }
    }

    return {
      status: 'illegal',
      landingSquare,
      matchedMoves: [],
      reason,
    };
  }

  _updatePullTether(startPt, endPt, colorHex, pullNorm = 0.5) {
    const posArr = this.tetherLine.geometry.attributes.position.array;
    posArr[0] = startPt.x;
    posArr[1] = startPt.y;
    posArr[2] = startPt.z;
    posArr[3] = endPt.x;
    posArr[4] = endPt.y;
    posArr[5] = endPt.z;
    this.tetherLine.geometry.attributes.position.needsUpdate = true;
    this.tetherMat.color.setHex(colorHex);
    this.tetherLine.visible = true;

    const a = new THREE.Vector3(startPt.x, startPt.y, startPt.z);
    const b = new THREE.Vector3(endPt.x, endPt.y, endPt.z);
    const diff = b.clone().sub(a);
    const len = diff.length();
    if (len > 1e-4) {
      this.tetherBandMesh.position.copy(a).addScaledVector(diff, 0.5);
      this.tetherBandMesh.quaternion.setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        diff.normalize()
      );
      const radialStretch = THREE.MathUtils.lerp(1.0, 0.62, THREE.MathUtils.clamp(pullNorm, 0, 1));
      this.tetherBandMesh.scale.set(radialStretch, len, radialStretch);
      this.tetherBandMat.color.setHex(colorHex);
      this.tetherBandMat.opacity = THREE.MathUtils.lerp(0.58, 0.92, THREE.MathUtils.clamp(pullNorm, 0, 1));
      this.tetherBandMesh.visible = true;
    } else {
      this.tetherBandMesh.visible = false;
    }
  }

  _hidePullTether() {
    this.tetherLine.visible = false;
    this.tetherBandMesh.visible = false;
  }

  _renderAimGuides(originXZ, drawnPos, ev, pullNorm = 0.5) {
    if (ev.status === 'cancel') {
      this._hidePullTether();
      this.landingTileGroup.visible = false;
      this._hideTrajectory();
      return;
    }

    const showGuides = this.aimDifficulty !== 'HARD';

    // HARD mode: never leak legal/capture status via rubber band color; scale purely with pull strength
    let accentHex = pullNorm > 0.72 ? 0xe59a46 : 0xe0c378;
    let fillHex = 0x55a868;
    if (showGuides) {
      if (ev.status === 'legal') {
        accentHex = 0x7fd68e;
        fillHex = 0x4ca662;
      } else if (ev.status === 'capture') {
        accentHex = 0xe06b5c;
        fillHex = 0xb8372a;
      } else {
        accentHex = 0xd98648;
        fillHex = 0x9e3b24;
      }
    }

    // 1. Elastic pull-back rubber band indicator (always visible so player feels pull distance & direction)
    this._updatePullTether(
      { x: originXZ.x, y: 0.08, z: originXZ.z },
      { x: drawnPos.x, y: drawnPos.y + 0.12, z: drawnPos.z },
      accentHex,
      pullNorm
    );

    if (!showGuides) {
      this.landingTileGroup.visible = false;
      this._hideTrajectory();
      return;
    }

    // 2. Landing square indicator (EASY mode only)
    if (ev.landingSquare) {
      const snapXZ = squareToWorldXZ(ev.landingSquare);
      this.landingTileGroup.position.set(snapXZ.x, 0, snapXZ.z);
    } else {
      const clampX = THREE.MathUtils.clamp(ev.targetPos.x, -BOARD_HALF_FIELD - 0.35, BOARD_HALF_FIELD + 0.35);
      const clampZ = THREE.MathUtils.clamp(ev.targetPos.z, -BOARD_HALF_FIELD - 0.35, BOARD_HALF_FIELD + 0.35);
      this.landingTileGroup.position.set(clampX, 0, clampZ);
    }
    this.landingFillMat.color.setHex(fillHex);
    this.landingBorderMat.color.setHex(accentHex);
    this.landingTileGroup.visible = true;

    // 3. Parabolic dotted trajectory matching EXACT launch solver p0 + v0*t + 0.5*g*t^2
    const { vx, vy, vz, duration } = ev.ballistic;
    const p0 = drawnPos;
    for (let i = 0; i < TRAJECTORY_DOT_COUNT; i += 1) {
      const frac = (i + 1) / TRAJECTORY_DOT_COUNT;
      const t = frac * duration;
      const x = p0.x + vx * t;
      const z = p0.z + vz * t;
      const y = Math.max(0.02, p0.y + vy * t + 0.5 * GRAVITY_Y * t * t + 0.08 * (1 - frac));
      const dot = this.trajectoryDots[i];
      dot.position.set(x, y, z);
      dot.material.color.setHex(accentHex);
      dot.visible = true;
    }
  }

  _hideTrajectory() {
    for (const dot of this.trajectoryDots) dot.visible = false;
  }

  _clearAimVisuals() {
    this.originTileMesh.visible = false;
    this.landingTileGroup.visible = false;
    this._hidePullTether();
    this._hideTrajectory();
  }

  _releaseChaosSlingshot() {
    const entry = this.dragChaosEntry;
    const ev = this.dragEvaluation;
    this.dragChaosEntry = null;
    this.dragEvaluation = null;
    this._clearAimVisuals();

    this.callbacks.onTelemetry?.({
      selectedLabel: 'Grab ANY piece (W or B)',
      powerPct: 0,
      distanceSquares: 0,
      landingSquare: 'FREE',
      status: 'idle',
      reason: 'TOTAL ANGRY — No rules, pure chaos',
    });

    if (!entry) return;
    this._setPieceRimGlow(entry, 0x000000, 0);
    entry.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
    entry.colliders.forEach((col) => col.setSensor(false));

    if (!ev || ev.status === 'cancel') {
      this.soundEngine?.playCancel();
      entry.body.setTranslation(entry.dragAnchor, true);
      entry.body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
      entry.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      entry.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
      return;
    }

    entry.body.enableCcd(true);
    entry.body.setLinearDamping(0.05);
    entry.body.setAngularDamping(0.14);
    entry.body.setLinvel({ x: ev.vx, y: ev.vy, z: ev.vz }, true);
    entry.body.setAngvel(
      {
        x: ev.forwardZ * 6.5,
        y: (Math.random() - 0.5) * 3.5,
        z: -ev.forwardX * 6.5,
      },
      true
    );

    this.chaosThrownEntry = entry;
    this.chaosShotCount += 1;
    this.soundEngine?.playLaunch(ev.powerPct || 75);
    this._emitHUD();
  }

  _releaseSlingshot() {
    if (this.gameMode === 'TOTAL_ANGRY') {
      this._releaseChaosSlingshot();
      return;
    }

    const originSq = this.dragOriginSquare;
    const ev = this.dragEvaluation;
    const entry = this.pieceMeshesBySquare.get(originSq);

    this.dragOriginSquare = null;
    this.dragEvaluation = null;
    this._clearAimVisuals();

    this.callbacks.onTelemetry?.({
      selectedLabel: 'Drag any active piece',
      powerPct: 0,
      distanceSquares: 0,
      landingSquare: '—',
      status: 'idle',
      reason: '',
    });

    if (!entry) return;
    this._setPieceRimGlow(entry, 0x000000, 0);

    if (!ev || ev.status === 'cancel') {
      this.soundEngine?.playCancel();
      const xz = squareToWorldXZ(originSq);
      gsap.to(entry.mesh.position, {
        x: xz.x,
        y: BOARD_SURFACE_Y,
        z: xz.z,
        duration: 0.24,
        ease: 'back.out(1.7)',
      });
      gsap.to(entry.mesh.rotation, { x: 0, z: 0, duration: 0.2 });
      return;
    }

    this._launchPieceArc(entry, ev);
  }

  _launchPieceArc(entry, ev, { isAI = false } = {}) {
    const isLegal = ev.status === 'legal' || ev.status === 'capture';
    const matchedMoves = ev.matchedMoves || [];
    const originXZ = squareToWorldXZ(entry.square);
    const maxMargin = BOARD_HALF_FIELD + 0.55;
    const rawTargetXZ = {
      x: ev.rawTargetPos?.x ?? ev.targetPos.x,
      z: ev.rawTargetPos?.z ?? ev.targetPos.z,
    };
    const destPos = isLegal
      ? squareToWorldXZ(ev.landingSquare)
      : {
          x: THREE.MathUtils.clamp(ev.targetPos.x, -maxMargin, maxMargin),
          z: THREE.MathUtils.clamp(ev.targetPos.z, -maxMargin, maxMargin),
        };

    const startPos = entry.mesh.position.clone();
    const ballistic = computeBallisticForDisplacement(startPos, destPos, entry.type);

    clearTimeout(this.impactHoldTimer);
    this.manualCameraOverride = false;
    if (this.cameraPreset === 5 && this.camTween) {
      this.camTween.kill();
      this.camTween = null;
    }

    this.soundEngine?.playLaunch(ev.powerPct || 55);
    this.cameraState = CAMERA_STATES.FOLLOW_FLIGHT;
    this.callbacks.onCameraStateChange?.(this.cameraState);

    this.flightState = {
      entry,
      originSquare: entry.square,
      originXZ,
      startPos,
      destPos,
      rawTargetXZ,
      dirX: ev.dirX ?? 0,
      dirZ: ev.dirZ ?? -1,
      throwDist: ev.throwDist ?? Math.hypot(rawTargetXZ.x - originXZ.x, rawTargetXZ.z - originXZ.z),
      vx: ballistic.vx,
      vy: ballistic.vy,
      vz: ballistic.vz,
      duration: ballistic.duration,
      elapsed: 0,
      isLegal,
      matchedMoves,
      reason: ev.reason,
      captureTriggered: false,
      isAI,
    };
  }

  _triggerCaptureKnockback(victimEntry, impactDirXZ) {
    if (!victimEntry) return;
    this.pieceMeshesBySquare.delete(victimEntry.square);
    this.piecesGroup.remove(victimEntry.mesh);
    this.knockbackGroup.add(victimEntry.mesh);

    const pos = victimEntry.mesh.position;
    const info = this.manifest.pieces[assetKeyFromChessPiece(victimEntry.color, victimEntry.type)];
    const h = info.height * WORLD_SCALE;
    const r = info.baseRadius * WORLD_SCALE;

    const rb = this.rapierWorld.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(pos.x, pos.y + 0.04, pos.z)
        .setLinearDamping(0.22)
        .setAngularDamping(0.25)
    );
    this.rapierWorld.createCollider(
      RAPIER.ColliderDesc.cylinder(h / 2, r * 0.85)
        .setTranslation(0, h / 2, 0)
        .setMass(1.4)
        .setRestitution(0.3)
        .setFriction(0.45),
      rb
    );

    const dir = new THREE.Vector2(impactDirXZ.x, impactDirXZ.z);
    if (dir.lengthSq() < 1e-5) dir.set(0, -1);
    dir.normalize();

    // Launch captured piece dramatically off the board!
    rb.setLinvel(
      {
        x: dir.x * 4.8 + (Math.random() - 0.5) * 1.4,
        y: 3.4,
        z: dir.y * 4.8 + (Math.random() - 0.5) * 1.4,
      },
      true
    );
    rb.setAngvel(
      {
        x: dir.y * 9.5,
        y: (Math.random() - 0.5) * 6.0,
        z: -dir.x * 9.5,
      },
      true
    );

    this.knockbackBodies.push({
      mesh: victimEntry.mesh,
      body: rb,
      life: 0,
      maxLife: this.perf.knockbackMaxLife,
    });

    this.shakeTrauma = this.isMobile ? 0.42 : 0.65;
    this.cameraState = CAMERA_STATES.CAPTURE_IMPACT;
    this.callbacks.onCameraStateChange?.(this.cameraState);
    this.soundEngine?.playCaptureCrash();
    this._spawnImpactSparks(new THREE.Vector3(pos.x, 0.25, pos.z), 18, true);
    this._emitPopupOnSquare(victimEntry.square, 'CAPTURE!', `${PIECE_NAMES[victimEntry.type]} Taken`);
  }

  _spawnImpactSparks(localPos, count = 10, intense = false) {
    const actualCount = this.perf.isMobile
      ? Math.max(2, Math.round(count * this.perf.particleScale))
      : count;

    if (this.perf.isMobile) {
      while (this.particles.length >= this.perf.maxParticles && this.particles.length > 0) {
        const oldest = this.particles.shift();
        this.particlesGroup.remove(oldest.mesh);
        oldest.mesh.material.dispose();
      }
    }

    if (!this._sparkGeomIntense) {
      this._sparkGeomIntense = new THREE.OctahedronGeometry(0.04, 0);
      this._sparkGeomSoft = new THREE.OctahedronGeometry(0.026, 0);
    }
    const geom = intense ? this._sparkGeomIntense : this._sparkGeomSoft;

    for (let i = 0; i < actualCount; i += 1) {
      const isGold = i % 2 === 0;
      const mat = new THREE.MeshBasicMaterial({
        color: isGold ? 0xe0c378 : 0x5c3c2a,
        transparent: true,
        opacity: 1,
      });
      const mesh = new THREE.Mesh(geom, mat);
      mesh.position.copy(localPos);
      this.particlesGroup.add(mesh);

      const ang = Math.random() * Math.PI * 2;
      const spd = (intense ? 1.8 : 0.9) + Math.random() * (intense ? 2.8 : 1.4);
      this.particles.push({
        mesh,
        vel: new THREE.Vector3(
          Math.cos(ang) * spd,
          (intense ? 1.8 : 0.8) + Math.random() * 1.9,
          Math.sin(ang) * spd
        ),
        life: 0,
        maxLife: intense ? 0.58 : 0.38,
      });
    }
  }

  _emitPopupOnSquare(square, title, subtitle = '') {
    const xz = squareToWorldXZ(square);
    const localPos = new THREE.Vector3(xz.x, 0.65, xz.z);
    const worldPos = localPos.applyMatrix4(this.boardRotatorGroup.matrixWorld);
    const proj = worldPos.project(this.camera);
    const rect = this.renderer.domElement.getBoundingClientRect();
    const x = rect.left + ((proj.x + 1) * 0.5) * rect.width;
    const y = rect.top + ((-proj.y + 1) * 0.5) * rect.height;
    this.callbacks.onFloatingPopup?.({
      id: `${Date.now()}_${Math.random()}`,
      title,
      subtitle,
      x,
      y,
    });
  }

  _finalizeFlightLanding(fs) {
    this.flightState = null;

    if (!fs.isLegal) {
      const turn = this.chess.turn();
      this.invalidMoveCounts[turn] = (this.invalidMoveCounts[turn] || 0) + 1;
      const strikeCount = this.invalidMoveCounts[turn];
      this._emitHUD();

      if (this.settleTimeline) {
        this.settleTimeline.kill();
        this.settleTimeline = null;
      }

      // Strike #1: Forgive first mistake, return piece smoothly to origin square without losing turn
      if (strikeCount === 1) {
        this.soundEngine?.playFoulBounce();
        this._spawnImpactSparks(new THREE.Vector3(fs.destPos.x, 0.08, fs.destPos.z), 8, false);
        this.callbacks.onToast?.({
          type: 'warn',
          text: 'Oops! First miss forgiven — try again',
        });

        const originXZ = fs.originXZ;
        this.settleTimeline = gsap.timeline({
          onComplete: () => {
            this.settleTimeline = null;
            fs.entry.mesh.rotation.set(0, 0, 0);
            this.cameraState = CAMERA_STATES.AIM_READY;
            this.callbacks.onCameraStateChange?.(this.cameraState);
            if (this.arenaActive) {
              this.controls.enabled = true;
              if (this.cameraPreset === 5) this._tweenToPresetPose(5, { duration: 0.72 });
            }
          },
        });
        this.settleTimeline
          .to(fs.entry.mesh.position, { y: 0.24, duration: 0.14, ease: 'power1.out' })
          .to(fs.entry.mesh.position, {
            x: originXZ.x,
            y: BOARD_SURFACE_Y,
            z: originXZ.z,
            duration: 0.36,
            ease: 'back.out(1.4)',
          });
        gsap.to(fs.entry.mesh.rotation, { x: 0, y: 0, z: 0, duration: 0.38 });
        return;
      }

      // Strike #2+: No snap-back! Resolve via Case A (Overpowered clamp) or Case B (Auto-move)
      const resolved = resolveSecondStrikeMove({
        chess: this.chess,
        originSq: fs.originSquare,
        dirX: fs.dirX,
        dirZ: fs.dirZ,
        targetXZ: fs.rawTargetXZ,
        throwDist: fs.throwDist,
      });

      if (resolved.kind === 'no_legal_moves' || !resolved.move) {
        this.soundEngine?.playFoulBounce();
        this._spawnImpactSparks(new THREE.Vector3(fs.destPos.x, 0.08, fs.destPos.z), 6, false);
        this.callbacks.onToast?.({
          type: 'warn',
          text: 'No legal moves for that piece — pick another piece!',
        });
        this.settleTimeline = gsap.timeline({
          onComplete: () => {
            this.settleTimeline = null;
            fs.entry.mesh.position.set(fs.originXZ.x, BOARD_SURFACE_Y, fs.originXZ.z);
            fs.entry.mesh.rotation.set(0, 0, 0);
            this.cameraState = CAMERA_STATES.AIM_READY;
            this.callbacks.onCameraStateChange?.(this.cameraState);
            if (this.arenaActive) this.controls.enabled = true;
          },
        });
        this.settleTimeline
          .to(fs.entry.mesh.position, { y: 0.2, duration: 0.12, ease: 'power1.out' })
          .to(fs.entry.mesh.position, {
            x: fs.originXZ.x,
            y: BOARD_SURFACE_Y,
            z: fs.originXZ.z,
            duration: 0.3,
            ease: 'power2.out',
          });
        return;
      }

      const destXZ = resolved.destXZ;
      const slideDirX = destXZ.x - fs.destPos.x;
      const slideDirZ = destXZ.z - fs.destPos.z;
      const isCaseA = resolved.kind === 'clamped';
      let captureDone = false;

      if (isCaseA) {
        this.soundEngine?.playSquareLand();
        this.callbacks.onToast?.({
          type: 'warn',
          text: `Overpowered (#${strikeCount})! Clamped to ${resolved.move.to.toUpperCase()}`,
        });
      } else {
        this.soundEngine?.playFoulBounce();
        this.callbacks.onToast?.({
          type: 'warn',
          text: `Auto-moved! (Invalid throw #${strikeCount}) → ${resolved.move.san}`,
        });
      }

      this._spawnImpactSparks(new THREE.Vector3(fs.destPos.x, 0.08, fs.destPos.z), 6, false);

      const slideDur = this.reducedMotion ? 0.12 : 0.38;
      this.settleTimeline = gsap.timeline({
        onUpdate: () => {
          if (
            !captureDone &&
            resolved.captureSquare &&
            this.settleTimeline &&
            this.settleTimeline.progress() >= 0.72
          ) {
            captureDone = true;
            const victim = this.pieceMeshesBySquare.get(resolved.captureSquare);
            if (victim) {
              const hitDirX = Math.hypot(slideDirX, slideDirZ) > 0.05 ? slideDirX : fs.dirX;
              const hitDirZ = Math.hypot(slideDirX, slideDirZ) > 0.05 ? slideDirZ : fs.dirZ;
              this._triggerCaptureKnockback(victim, { x: hitDirX, z: hitDirZ });
            }
          }
        },
        onComplete: () => {
          this.settleTimeline = null;
          fs.entry.mesh.position.set(destXZ.x, BOARD_SURFACE_Y, destXZ.z);
          fs.entry.mesh.rotation.set(0, 0, 0);

          if (!resolved.captureSquare) {
            this.soundEngine?.playSquareLand();
            this._spawnImpactSparks(new THREE.Vector3(destXZ.x, 0.04, destXZ.z), 8, false);
          }

          if (!fs.isAI && resolved.move.promotion) {
            this.pendingPromotion = {
              entry: fs.entry,
              from: resolved.move.from,
              to: resolved.move.to,
              color: fs.entry.color,
            };
            this.callbacks.onPromotionRequired?.(this.pendingPromotion);
            return;
          }

          this._commitChessMove(fs.entry, resolved.move);
        },
      });

      this.settleTimeline
        .to(
          fs.entry.mesh.position,
          { x: destXZ.x, z: destXZ.z, duration: slideDur, ease: 'power3.out' },
          0
        )
        .to(
          fs.entry.mesh.position,
          { y: 0.24, duration: slideDur * 0.45, ease: 'power1.out' },
          0
        )
        .to(
          fs.entry.mesh.position,
          { y: BOARD_SURFACE_Y, duration: slideDur * 0.55, ease: 'power2.in' },
          slideDur * 0.45
        )
        .to(
          fs.entry.mesh.rotation,
          { x: 0, y: 0, z: 0, duration: slideDur, ease: 'power2.out' },
          0
        );
      return;
    }

    // Legal chess landing!
    const primaryMove = fs.matchedMoves[0];
    fs.entry.mesh.position.set(fs.destPos.x, BOARD_SURFACE_Y, fs.destPos.z);
    fs.entry.mesh.rotation.set(0, 0, 0);

    if (!fs.captureTriggered) {
      this.soundEngine?.playSquareLand();
      this._spawnImpactSparks(new THREE.Vector3(fs.destPos.x, 0.04, fs.destPos.z), 9, false);
    }

    // Check if human Pawn Promotion is required (4 moves in matchedMoves with promotion flag)
    if (!fs.isAI && primaryMove.promotion) {
      this.pendingPromotion = {
        entry: fs.entry,
        from: primaryMove.from,
        to: primaryMove.to,
        color: fs.entry.color,
      };
      this.callbacks.onPromotionRequired?.(this.pendingPromotion);
      return;
    }

    this._commitChessMove(fs.entry, primaryMove);
  }

  completePromotion(choice = 'q') {
    if (!this.pendingPromotion) return;
    const { entry, from, to, color } = this.pendingPromotion;
    this.pendingPromotion = null;
    this.callbacks.onPromotionRequired?.(null);

    const moveObj = { from, to, promotion: choice };
    // Swap pawn mesh cleanly for promoted piece mesh
    this.pieceMeshesBySquare.delete(from);
    this.piecesGroup.remove(entry.mesh);
    const promotedEntry = this._spawnPieceMesh(color, choice, to);
    if (!this.reducedMotion) {
      promotedEntry.mesh.scale.setScalar(WORLD_SCALE * 0.5);
      gsap.to(promotedEntry.mesh.scale, {
        x: WORLD_SCALE,
        y: WORLD_SCALE,
        z: WORLD_SCALE,
        duration: 0.35,
        ease: 'back.out(1.8)',
      });
    }
    this.chess.move(moveObj);
    this._afterMoveCommitted(to, moveObj);
  }

  _commitChessMove(entry, move) {
    // Move entry in map cleanly
    this.pieceMeshesBySquare.delete(entry.square);
    entry.square = move.to;
    this.pieceMeshesBySquare.set(move.to, entry);

    // Handle AI / non-human promotion cleanly (swap mesh if AI promotes)
    if (move.promotion) {
      this.piecesGroup.remove(entry.mesh);
      this._spawnPieceMesh(move.color, move.promotion, move.to);
    }

    // Special Castling: smoothly arc the Rook over the King too!
    if (move.flags.includes('k') || move.flags.includes('q')) {
      const rank = move.color === 'w' ? '1' : '8';
      const rookFrom = move.flags.includes('k') ? `h${rank}` : `a${rank}`;
      const rookTo = move.flags.includes('k') ? `f${rank}` : `d${rank}`;
      const rookEntry = this.pieceMeshesBySquare.get(rookFrom);
      if (rookEntry) {
        this.pieceMeshesBySquare.delete(rookFrom);
        rookEntry.square = rookTo;
        this.pieceMeshesBySquare.set(rookTo, rookEntry);
        const destXZ = squareToWorldXZ(rookTo);
        gsap.to(rookEntry.mesh.position, { x: destXZ.x, z: destXZ.z, duration: 0.42, ease: 'power2.inOut' });
        gsap.timeline()
          .to(rookEntry.mesh.position, { y: 0.52, duration: 0.21, ease: 'power1.out' })
          .to(rookEntry.mesh.position, { y: BOARD_SURFACE_Y, duration: 0.21, ease: 'power1.in' });
      }
      this.soundEngine?.playCastle();
      this._emitPopupOnSquare(move.to, 'CASTLE!', move.san);
    }

    this.chess.move(move);
    this._afterMoveCommitted(move.to, move);
  }

  _afterMoveCommitted(destSquare, move) {
    this._updateCheckHighlight();
    this._emitHUD();

    if (this.chess.isCheckmate()) {
      const winner = this.chess.turn() === 'w' ? 'Black' : 'White';
      this.soundEngine?.playCheckmate();
      this._emitPopupOnSquare(destSquare, 'CHECKMATE!', `${winner} Wins`);
      this.callbacks.onGameOver?.({
        status: 'checkmate',
        winner,
        moveCount: this.chess.history().length,
      });
    } else if (this.chess.isStalemate() || this.chess.isDraw()) {
      const reason = this.chess.isStalemate()
        ? 'Stalemate'
        : this.chess.isInsufficientMaterial()
          ? 'Insufficient Material'
          : 'Draw';
      this.soundEngine?.playCheckmate();
      this.callbacks.onGameOver?.({
        status: 'draw',
        winner: reason,
        moveCount: this.chess.history().length,
      });
    } else {
      if (this.chess.inCheck()) {
        this.soundEngine?.playCheck();
        const threatenedColor = this.chess.turn();
        const kingSq = this._findKingSquare(threatenedColor);
        if (kingSq) {
          this._emitPopupOnSquare(kingSq, 'CHECK!', 'Defend the King');
        }
      }

      if (this.gameMode === '2p' && this.autoFlip) {
        this.setBoardFlipped(this.chess.turn() === 'b');
      } else if (this.gameMode === 'ai' && this.chess.turn() === 'b') {
        this._scheduleAIMove();
      }
    }

    this.cameraState = CAMERA_STATES.AIM_READY;
    this.callbacks.onCameraStateChange?.(this.cameraState);

    if (this.cameraPreset === 5 && this.arenaActive) {
      // Dynamic Follow: brief impact hold before smoothly gliding back to ready angle
      const holdMs = move.captured ? (this.reducedMotion ? 120 : 480) : (this.reducedMotion ? 80 : 260);
      clearTimeout(this.impactHoldTimer);
      this.impactHoldTimer = setTimeout(() => {
        if (!this.disposed && this.arenaActive && !this.flightState && this.cameraPreset === 5) {
          this.controls.enabled = true;
          this._tweenToPresetPose(5, { duration: 0.84 });
        }
      }, holdMs);
    } else {
      if (this.arenaActive) this.controls.enabled = true;
      if (this.cameraPreset === 3 && this.arenaActive && !(this.gameMode === '2p' && this.autoFlip)) {
        this._tweenToPresetPose(3, { duration: 0.72 });
      }
    }
  }

  _handlePostFoulStrict() {
    if (this.strictMode && !this.chess.inCheck() && !this.chess.isGameOver()) {
      const nextColor = this.chess.turn() === 'w' ? 'b' : 'w';
      try {
        this.chess.setTurn(nextColor);
        this.callbacks.onToast?.({
          type: 'warn',
          text: `Strict Mode: Turn forfeited to ${nextColor === 'w' ? 'White' : 'Black'}`,
        });
        this._emitHUD();
        if (this.gameMode === '2p' && this.autoFlip) {
          this.setBoardFlipped(nextColor === 'b');
        } else if (this.gameMode === 'ai' && nextColor === 'b') {
          this._scheduleAIMove();
        }
      } catch {
        // Keep current turn if setTurn refused
      }
    } else if (this.strictMode && this.chess.inCheck()) {
      this.callbacks.onToast?.({ type: 'warn', text: 'In Check — must play a legal escape!' });
    }
    this.cameraState = CAMERA_STATES.AIM_READY;
    this.callbacks.onCameraStateChange?.(this.cameraState);
    if (this.arenaActive) {
      this.controls.enabled = true;
      if (this.cameraPreset === 5) {
        this._tweenToPresetPose(5, { duration: 0.72 });
      }
    }
  }

  _cancelAITurn() {
    this.aiTurnToken += 1;
    clearTimeout(this.aiPendingTimer);
    if (this.aiTimeline) {
      this.aiTimeline.kill();
      this.aiTimeline = null;
    }
    if (this.aiDrawingOrigin) {
      const { entry, fromXZ } = this.aiDrawingOrigin;
      entry.mesh.position.set(fromXZ.x, BOARD_SURFACE_Y, fromXZ.z);
      entry.mesh.rotation.set(0, 0, 0);
      this._setPieceRimGlow(entry, 0x000000, 0);
      this.aiDrawingOrigin = null;
    }
    this.botEngine.cancel();
    if (this.botThinking) {
      this.botThinking = false;
      this._clearAimVisuals();
      this.callbacks.onTelemetry?.({
        selectedLabel: 'Drag any active piece',
        powerPct: 0,
        distanceSquares: 0,
        landingSquare: '—',
        status: 'idle',
        reason: '',
      });
    }
  }

  async _scheduleAIMove() {
    this._cancelAITurn();
    const token = this.aiTurnToken;
    if (
      this.disposed ||
      this.gameMode !== 'ai' ||
      !this.arenaActive ||
      this.chess.turn() !== 'b' ||
      this.chess.isGameOver()
    ) {
      return;
    }

    this.botThinking = true;
    this._emitHUD();

    const tStart = performance.now();
    const result = await this.botEngine.requestBestMove(this.chess, this.botDifficulty);
    const elapsed = performance.now() - tStart;
    const minPause = this.reducedMotion ? 200 : 720;
    if (elapsed < minPause) {
      await new Promise((res) => {
        this.aiPendingTimer = setTimeout(res, minPause - elapsed);
      });
    }

    if (
      token !== this.aiTurnToken ||
      this.disposed ||
      this.gameMode !== 'ai' ||
      !this.arenaActive ||
      this.chess.turn() !== 'b' ||
      this.chess.isGameOver()
    ) {
      this.botThinking = false;
      this._emitHUD();
      return;
    }

    const move = result?.move;
    if (result?.engine) this.aiEngineLabel = result.engine;
    if (!move) {
      this.botThinking = false;
      this._emitHUD();
      return;
    }

    const entry = this.pieceMeshesBySquare.get(move.from);
    if (!entry) {
      this.botThinking = false;
      this._emitHUD();
      return;
    }

    const fromXZ = squareToWorldXZ(move.from);
    const toXZ = squareToWorldXZ(move.to);
    const dx = toXZ.x - fromXZ.x;
    const dz = toXZ.z - fromXZ.z;
    const dist = Math.hypot(dx, dz);
    const dirX = dist > 1e-4 ? dx / dist : 0;
    const dirZ = dist > 1e-4 ? dz / dist : 1;

    const powerPct = Math.min(98, Math.max(10, Math.round((dist / (MAX_THROW_SQUARES * SQUARE_SIZE)) * 100)));
    const pullBackMag = Math.min(0.46, Math.max(0.22, (powerPct / 100) * 0.56));
    const isCapture = move.flags.includes('c') || move.flags.includes('e');
    const drawState = { frac: 0 };

    this.originTileMesh.position.set(fromXZ.x, 0, fromXZ.z);
    this.originTileMesh.visible = true;
    this._setPieceRimGlow(entry, 0xe0c378, 0.28);
    this.aiDrawingOrigin = { entry, fromXZ };

    const targetVec = new THREE.Vector3(toXZ.x, BOARD_SURFACE_Y, toXZ.z);

    this.aiTimeline = gsap.timeline({
      onComplete: () => {
        this.aiTimeline = null;
        this.aiDrawingOrigin = null;
        if (
          token !== this.aiTurnToken ||
          this.disposed ||
          this.gameMode !== 'ai' ||
          this.chess.turn() !== 'b'
        ) {
          this._clearAimVisuals();
          this._setPieceRimGlow(entry, 0x000000, 0);
          entry.mesh.position.set(fromXZ.x, BOARD_SURFACE_Y, fromXZ.z);
          entry.mesh.rotation.set(0, 0, 0);
          this.botThinking = false;
          this._emitHUD();
          return;
        }

        const drawnPos = entry.mesh.position.clone();
        this._clearAimVisuals();
        this._setPieceRimGlow(entry, 0x000000, 0);
        this.botThinking = false;
        this.callbacks.onTelemetry?.({
          selectedLabel: 'Drag any active piece',
          powerPct: 0,
          distanceSquares: 0,
          landingSquare: '—',
          status: 'idle',
          reason: '',
        });
        this._emitHUD();

        const finalEv = {
          status: isCapture ? 'capture' : 'legal',
          landingSquare: move.to,
          matchedMoves: [move],
          powerPct,
          targetPos: targetVec,
          ballistic: computeBallisticForDisplacement(drawnPos, toXZ, move.piece),
        };
        this._launchPieceArc(entry, finalEv, { isAI: true });
      },
    });

    this.aiTimeline.to(drawState, {
      frac: 1,
      duration: this.reducedMotion ? 0.14 : 0.38,
      ease: 'power2.out',
      onUpdate: () => {
        if (token !== this.aiTurnToken) return;
        const p = drawState.frac;
        const curPull = pullBackMag * p;
        const curY = BOARD_SURFACE_Y + 0.09 * p;
        entry.mesh.position.set(fromXZ.x - dirX * curPull, curY, fromXZ.z - dirZ * curPull);
        entry.mesh.rotation.x = -dirZ * 0.13 * p;
        entry.mesh.rotation.z = dirX * 0.13 * p;

        const ballistic = computeBallisticForDisplacement(entry.mesh.position, toXZ, move.piece);
        this._renderAimGuides(fromXZ, entry.mesh.position, {
          status: isCapture ? 'capture' : 'legal',
          landingSquare: move.to,
          targetPos: targetVec,
          ballistic,
        });

        const livePct = Math.round(powerPct * p);
        if (p > 0.25) this.soundEngine?.playPullTick(livePct);
        this.callbacks.onTelemetry?.({
          selectedLabel: `Bot ${PIECE_NAMES[move.piece]} — ${move.from}`,
          powerPct: livePct,
          distanceSquares: Number(((dist / SQUARE_SIZE) * p).toFixed(1)),
          landingSquare: move.to,
          status: isCapture ? 'capture' : 'legal',
          reason: isCapture ? `Bot aiming capture (${move.san})` : `Bot aiming (${move.san})`,
        });
      },
    }).to({}, { duration: this.reducedMotion ? 0.05 : 0.2 });
  }

  _findKingSquare(color) {
    for (const entry of this.pieceMeshesBySquare.values()) {
      if (entry.color === color && entry.type === 'k') return entry.square;
    }
    return null;
  }

  _updateCheckHighlight() {
    if (this.chess.inCheck()) {
      const kSq = this._findKingSquare(this.chess.turn());
      if (kSq) {
        const xz = squareToWorldXZ(kSq);
        this.checkKingRing.position.set(xz.x, 0, xz.z);
        this.checkKingRing.visible = true;
        return;
      }
    }
    this.checkKingRing.visible = false;
  }

  _clearKnockbackBodies() {
    for (const kb of this.knockbackBodies) {
      this.knockbackGroup.remove(kb.mesh);
      this.rapierWorld?.removeRigidBody(kb.body);
    }
    this.knockbackBodies = [];
  }

  undoMove() {
    if (this.gameMode === 'TOTAL_ANGRY' || this.isRestoring) return;
    if (this.flightState || this.pendingPromotion) return;
    this._cancelAITurn();
    if (this.chess.history().length === 0) return;

    this._clearKnockbackBodies();
    this.chess.undo();
    if (this.gameMode === 'ai' && this.chess.turn() === 'b' && this.chess.history().length > 0) {
      this.chess.undo();
    }
    this.syncPiecesFromChess();
    if (this.gameMode === '2p' && this.autoFlip) {
      this.setBoardFlipped(this.chess.turn() === 'b');
    }
    this.callbacks.onGameOver?.(null);
    this._emitHUD();
  }

  resetGame() {
    if (this.gameMode === 'TOTAL_ANGRY' || this.isRestoring) return;
    this._cancelAITurn();
    this._clearKnockbackBodies();
    if (this.settleTimeline) {
      this.settleTimeline.kill();
      this.settleTimeline = null;
    }
    this.flightState = null;
    this.isDragging = false;
    this.pendingPromotion = null;
    this.invalidMoveCounts = { w: 0, b: 0 };
    this._clearAimVisuals();
    this.chess.reset();
    this.syncPiecesFromChess();
    if (this.autoFlip) this.setBoardFlipped(false);
    this.callbacks.onPromotionRequired?.(null);
    this.callbacks.onGameOver?.(null);
    this.cameraState = this.arenaActive ? CAMERA_STATES.AIM_READY : CAMERA_STATES.HERO_IDLE;
    this._emitHUD();
  }

  setGameMode(mode) {
    if (this.gameMode === 'TOTAL_ANGRY' && mode !== 'TOTAL_ANGRY') return;
    this.gameMode = mode;
    if (mode === '2p') {
      this._cancelAITurn();
    } else if (mode === 'ai' && this.boardFlipped) {
      this.setBoardFlipped(false);
    }
    if (mode === 'ai' && this.chess.turn() === 'b' && this.arenaActive && !this.flightState) {
      this._scheduleAIMove();
    }
    this._emitHUD();
  }

  captureMatchSnapshot() {
    // Settle any pending flight or settle animation visually before snapshotting
    if (this.settleTimeline) {
      this.settleTimeline.kill();
      this.settleTimeline = null;
      this.syncPiecesFromChess();
    }
    if (this.flightState) {
      const fs = this.flightState;
      this.flightState = null;
      const originXZ = fs.originXZ;
      fs.entry.mesh.position.set(originXZ.x, BOARD_SURFACE_Y, originXZ.z);
      fs.entry.mesh.rotation.set(0, 0, 0);
    }

    const pieces = [];
    for (const [square, entry] of this.pieceMeshesBySquare.entries()) {
      pieces.push({
        square,
        color: entry.color,
        type: entry.type,
        position: {
          x: entry.mesh.position.x,
          y: entry.mesh.position.y,
          z: entry.mesh.position.z,
        },
        quaternion: {
          x: entry.mesh.quaternion.x,
          y: entry.mesh.quaternion.y,
          z: entry.mesh.quaternion.z,
          w: entry.mesh.quaternion.w,
        },
        visible: entry.mesh.visible,
      });
    }

    return {
      fen: this.chess.fen(),
      pgn: this.chess.pgn(),
      turn: this.chess.turn(),
      previousMode: this.gameMode === 'TOTAL_ANGRY' ? 'ai' : this.gameMode,
      invalidMoveCounts: { ...this.invalidMoveCounts },
      cameraState: this.cameraState,
      pieces,
    };
  }

  _clearChaosBodies() {
    for (const tw of this.restoreTweens) tw.kill();
    this.restoreTweens = [];
    for (const c of this.chaosEntries) {
      if (c.body && this.rapierWorld) {
        this.rapierWorld.removeRigidBody(c.body);
      }
    }
    this.chaosEntries = [];
    this.chaosColliderToEntry.clear();
    this.hoveredChaosEntry = null;
    this.dragChaosEntry = null;
    this.chaosThrownEntry = null;
  }

  _createChaosRigidBodyForEntry(entry, pos, quat) {
    const info = this.manifest.pieces[assetKeyFromChessPiece(entry.color, entry.type)];
    const cfg = PIECE_PHYSICS_CONFIG[entry.type] || PIECE_PHYSICS_CONFIG.p;
    const h = info.height * WORLD_SCALE;
    const rBase = info.baseRadius * WORLD_SCALE;

    const rb = this.rapierWorld.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(pos.x, pos.y, pos.z)
        .setRotation(quat)
        .setCanSleep(true)
        .setLinearDamping(0.42)
        .setAngularDamping(0.62)
    );

    const lowerH = h * 0.42;
    const upperH = h * 0.56;
    const c1 = this.rapierWorld.createCollider(
      RAPIER.ColliderDesc.cylinder(lowerH / 2, rBase * 0.92)
        .setTranslation(0, lowerH / 2, 0)
        .setMass(cfg.mass * 0.72)
        .setFriction(0.66)
        .setRestitution(0.22)
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
      rb
    );
    const c2 = this.rapierWorld.createCollider(
      RAPIER.ColliderDesc.cylinder(upperH / 2, rBase * 0.58)
        .setTranslation(0, lowerH + upperH / 2, 0)
        .setMass(cfg.mass * 0.28)
        .setFriction(0.6)
        .setRestitution(0.24)
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
      rb
    );
    rb.sleep();

    this.chaosColliderToEntry.set(c1.handle, entry);
    this.chaosColliderToEntry.set(c2.handle, entry);
    entry.body = rb;
    entry.colliders = [c1, c2];
  }

  enterTotalAngry(snapshot) {
    if (!this.ready || this.isRestoring || this.gameMode === 'TOTAL_ANGRY') return;
    this._cancelAITurn();
    this._clearKnockbackBodies();
    this._clearHover();
    this._clearAimVisuals();
    this.checkKingRing.visible = false;
    this.isDragging = false;
    this.hitstopRemaining = 0;
    this.chaosShotCount = 0;
    this.chaosKnockdowns = 0;

    // Drain any stale Rapier collision events before populating chaos bodies
    this.eventQueue?.drainCollisionEvents(() => {});

    for (const tw of this.restoreTweens) tw.kill();
    this.restoreTweens = [];

    this._clearChaosBodies();

    const snapList = snapshot?.pieces || [];
    const bySq = new Map(snapList.map((s) => [s.square, s]));

    for (const [square, entry] of this.pieceMeshesBySquare.entries()) {
      const snap = bySq.get(square);
      const pos = snap ? snap.position : entry.mesh.position;
      const quat = snap
        ? snap.quaternion
        : {
            x: entry.mesh.quaternion.x,
            y: entry.mesh.quaternion.y,
            z: entry.mesh.quaternion.z,
            w: entry.mesh.quaternion.w,
          };

      const cEntry = {
        id: `${entry.color}_${entry.type}_${square}`,
        square,
        color: entry.color,
        type: entry.type,
        mesh: entry.mesh,
        mats: entry.mats,
        knocked: false,
        body: null,
        colliders: [],
      };
      this._createChaosRigidBodyForEntry(cEntry, pos, quat);
      this.chaosEntries.push(cEntry);
    }

    this.pieceMeshesBySquare.clear();
    this.gameMode = 'TOTAL_ANGRY';
    this.cameraState = CAMERA_STATES.AIM_READY;
    this.controls.enabled = this.arenaActive;
    this.soundEngine?.playRageToggle(true);
    this.callbacks.onTelemetry?.({
      selectedLabel: 'Grab ANY piece (W or B)',
      powerPct: 0,
      distanceSquares: 0,
      landingSquare: 'FREE',
      status: 'idle',
      reason: 'TOTAL ANGRY — No rules, pure chaos',
    });
    this._emitHUD();
  }

  resetChaos(snapshot) {
    if (this.gameMode !== 'TOTAL_ANGRY' || !snapshot?.pieces) return;
    this.isDragging = false;
    this.dragChaosEntry = null;
    this.dragEvaluation = null;
    this.hitstopRemaining = 0;
    this._clearAimVisuals();
    this._clearHover();

    const snapMap = new Map(snapshot.pieces.map((p) => [p.square, p]));
    this.chaosKnockdowns = 0;
    this.chaosShotCount = 0;

    for (const c of this.chaosEntries) {
      this._setPieceRimGlow(c, 0x000000, 0);
      const snap = snapMap.get(c.square);
      if (!snap) continue;
      c.knocked = false;
      c.mesh.visible = snap.visible;

      const curPos = c.mesh.position.clone();
      const curQuat = c.mesh.quaternion.clone();
      const dstPos = new THREE.Vector3(snap.position.x, snap.position.y, snap.position.z);
      const dstQuat = new THREE.Quaternion(
        snap.quaternion.x,
        snap.quaternion.y,
        snap.quaternion.z,
        snap.quaternion.w
      );

      // Pause dynamic physics cleanly during quick spring-back standup
      c.body.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true);
      c.colliders.forEach((col) => col.setSensor(true));

      const tweenObj = { t: 0 };
      const tw = gsap.to(tweenObj, {
        t: 1,
        duration: this.reducedMotion ? 0.14 : 0.45,
        ease: 'back.out(1.4)',
        onUpdate: () => {
          const p = tweenObj.t;
          const nextPos = new THREE.Vector3().lerpVectors(curPos, dstPos, p);
          const nextQuat = new THREE.Quaternion().slerpQuaternions(curQuat, dstQuat, p);
          c.body.setNextKinematicTranslation(nextPos);
          c.body.setNextKinematicRotation(nextQuat);
        },
        onComplete: () => {
          if (this.gameMode !== 'TOTAL_ANGRY' || !c.body) return;
          c.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
          c.colliders.forEach((col) => col.setSensor(false));
          c.body.setTranslation(dstPos, true);
          c.body.setRotation(dstQuat, true);
          c.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
          c.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
          c.body.setLinearDamping(0.42);
          c.body.setAngularDamping(0.62);
          c.body.sleep();
        },
      });
      this.restoreTweens.push(tw);
    }

    this.soundEngine?.playRageToggle(true);
    this._emitHUD();
  }

  exitTotalAngry(snapshot) {
    if (this.gameMode !== 'TOTAL_ANGRY') return;
    this.isDragging = false;
    this.dragChaosEntry = null;
    this.dragEvaluation = null;
    this.hitstopRemaining = 0;
    this._clearAimVisuals();
    this._clearHover();

    for (const tw of this.restoreTweens) tw.kill();
    this.restoreTweens = [];

    // Read every piece mesh's current chaotic transform before clearing physics bodies
    const existingBySquare = new Map();
    for (const c of this.chaosEntries) {
      this._setPieceRimGlow(c, 0x000000, 0);
      existingBySquare.set(c.square, {
        square: c.square,
        color: c.color,
        type: c.type,
        mesh: c.mesh,
        mats: c.mats,
        curPos: c.mesh.position.clone(),
        curQuat: c.mesh.quaternion.clone(),
      });
    }

    this._clearChaosBodies();
    this.eventQueue?.drainCollisionEvents(() => {});

    // Restore exact saved chess.js FEN & move history
    if (snapshot) {
      let loaded = false;
      if (snapshot.pgn) {
        try {
          this.chess.loadPgn(snapshot.pgn);
          loaded = this.chess.fen() === snapshot.fen;
        } catch {
          loaded = false;
        }
      }
      if (!loaded && snapshot.fen) {
        this.chess.load(snapshot.fen);
      }
      this.gameMode = snapshot.previousMode || 'ai';
      this.invalidMoveCounts = snapshot.invalidMoveCounts
        ? { ...snapshot.invalidMoveCounts }
        : { w: 0, b: 0 };
    } else {
      this.gameMode = 'ai';
    }

    this.pieceMeshesBySquare.clear();
    this.isRestoring = true;
    this.cameraState = CAMERA_STATES.AIM_READY;
    this.controls.enabled = this.arenaActive;
    this.soundEngine?.playRageToggle(false);

    this.callbacks.onTelemetry?.({
      selectedLabel: 'Drag any active piece',
      powerPct: 0,
      distanceSquares: 0,
      landingSquare: '—',
      status: 'idle',
      reason: '',
    });

    const snapPieces = snapshot?.pieces || [];
    let pendingTweens = snapPieces.length;

    const finishRestore = () => {
      if (this.disposed) return;
      this.isRestoring = false;
      this._updateCheckHighlight();
      this._emitHUD();
      if (this.gameMode === 'ai' && this.chess.turn() === 'b' && this.arenaActive && !this.chess.isGameOver()) {
        this._scheduleAIMove();
      }
    };

    if (pendingTweens === 0) {
      this.syncPiecesFromChess();
      finishRestore();
      return;
    }

    snapPieces.forEach((snap) => {
      let entry = existingBySquare.get(snap.square);
      if (!entry) {
        const spawned = this._spawnPieceMesh(snap.color, snap.type, snap.square);
        entry = {
          ...spawned,
          curPos: spawned.mesh.position.clone(),
          curQuat: spawned.mesh.quaternion.clone(),
        };
      }
      entry.mesh.visible = snap.visible;
      const cleanEntry = {
        square: snap.square,
        color: snap.color,
        type: snap.type,
        mesh: entry.mesh,
        mats: entry.mats,
      };
      this.pieceMeshesBySquare.set(snap.square, cleanEntry);

      const startPos = entry.curPos;
      const startQuat = entry.curQuat;
      const destPos = new THREE.Vector3(snap.position.x, snap.position.y, snap.position.z);
      const destQuat = new THREE.Quaternion(
        snap.quaternion.x,
        snap.quaternion.y,
        snap.quaternion.z,
        snap.quaternion.w
      );

      const tweenProxy = { t: 0 };
      const tw = gsap.to(tweenProxy, {
        t: 1,
        duration: this.reducedMotion ? 0.16 : 0.6,
        ease: 'back.out(1.4)',
        onUpdate: () => {
          const p = tweenProxy.t;
          cleanEntry.mesh.position.lerpVectors(startPos, destPos, p);
          // Subtle graceful arc lift for tumbled/off-board pieces flying home
          cleanEntry.mesh.position.y += Math.sin(p * Math.PI) * 0.48;
          cleanEntry.mesh.quaternion.slerpQuaternions(startQuat, destQuat, p);
        },
        onComplete: () => {
          cleanEntry.mesh.position.copy(destPos);
          cleanEntry.mesh.quaternion.copy(destQuat);
          pendingTweens -= 1;
          if (pendingTweens <= 0) {
            finishRestore();
          }
        },
      });
      this.restoreTweens.push(tw);
    });

    this._emitHUD();
  }

  setBotDifficulty(difficulty) {
    this.botDifficulty = difficulty;
    this._emitHUD();
  }

  setAimDifficulty(mode) {
    const next = mode === 'HARD' ? 'HARD' : 'EASY';
    if (this.aimDifficulty === next) return;
    this.aimDifficulty = next;
    if (next === 'HARD') {
      this.landingTileGroup.visible = false;
      this._hideTrajectory();
    } else if (this.isDragging && this.dragEvaluation) {
      if (this.gameMode === 'TOTAL_ANGRY' && this.dragChaosEntry) {
        const { targetPos, drawnPos, vx, vy, vz } = this.dragEvaluation;
        const gAbs = Math.abs(GRAVITY_Y);
        const flightDuration = Math.max(
          0.24,
          (vy + Math.sqrt(Math.max(0, vy * vy + 2 * gAbs * drawnPos.y))) / gAbs
        );
        this.landingTileGroup.position.set(targetPos.x, 0, targetPos.z);
        this.landingTileGroup.visible = true;
        for (let i = 0; i < TRAJECTORY_DOT_COUNT; i += 1) {
          const frac = (i + 1) / TRAJECTORY_DOT_COUNT;
          const t = frac * flightDuration;
          const dot = this.trajectoryDots[i];
          dot.position.set(
            drawnPos.x + vx * t,
            Math.max(0.02, drawnPos.y + vy * t + 0.5 * GRAVITY_Y * t * t + 0.06 * (1 - frac)),
            drawnPos.z + vz * t
          );
          dot.visible = true;
        }
      } else if (this.dragOriginSquare) {
        const entry = this.pieceMeshesBySquare.get(this.dragOriginSquare);
        if (entry) {
          this._renderAimGuides(
            squareToWorldXZ(this.dragOriginSquare),
            entry.mesh.position,
            this.dragEvaluation,
            (this.dragEvaluation.powerPct || 0) / 100
          );
        }
      }
    }
    this._emitHUD();
  }

  setStrictMode(val) {
    this.strictMode = Boolean(val);
    this._emitHUD();
  }

  setAutoFlip(val) {
    this.autoFlip = Boolean(val);
    if (this.autoFlip && this.gameMode === '2p') {
      this.setBoardFlipped(this.chess.turn() === 'b');
    }
    this._emitHUD();
  }

  setBoardFlipped(flipped) {
    this.boardFlipped = Boolean(flipped);
    gsap.to(this.boardRotatorGroup.rotation, {
      y: this.boardFlipped ? Math.PI : 0,
      duration: this.reducedMotion ? 0.15 : 0.72,
      ease: 'power3.inOut',
    });
    if (this.cameraPreset === 3 && this.arenaActive) {
      this._tweenToPresetPose(3, { duration: 0.72 });
    }
    this._emitHUD();
  }

  toggleFlipBoard() {
    this.setBoardFlipped(!this.boardFlipped);
  }

  _resolveFocusSquare() {
    const turn = this.chess.turn();
    const candidates = [this.dragOriginSquare, this.hoveredSquare, this.focusSquare];
    for (const sq of candidates) {
      if (sq) {
        const entry = this.pieceMeshesBySquare.get(sq);
        if (entry && entry.color === turn) return sq;
      }
    }
    // Fallback to most central active piece (e.g., e2/d2/d7/e7)
    let bestSq = turn === 'w' ? 'e2' : 'e7';
    let bestDist = Infinity;
    for (const entry of this.pieceMeshesBySquare.values()) {
      if (entry.color !== turn) continue;
      if (this.chess.moves({ square: entry.square, verbose: true }).length === 0) continue;
      const xz = squareToWorldXZ(entry.square);
      const d = Math.hypot(xz.x, xz.z);
      if (d < bestDist) {
        bestDist = d;
        bestSq = entry.square;
      }
    }
    return bestSq;
  }

  _getViewportProfile() {
    const w = Math.max(this.container?.clientWidth || window.innerWidth, 1);
    const h = Math.max(this.container?.clientHeight || window.innerHeight, 1);
    return computeResponsiveViewportProfile(w, h, this.sidePanelVisible);
  }

  _getPresetPose(presetId) {
    const profile = this._getViewportProfile();
    const arena = this._getArenaLayoutOffsets();
    const bx = arena.boardX;
    const by = arena.boardY;

    if (presetId === 2) {
      // Top-Down Tactical (~83 deg overhead pitch)
      const topX = profile.isCompact || !this.sidePanelVisible ? bx : -0.22;
      return profile.isCompact
        ? {
            pos: new THREE.Vector3(bx, arena.presetTopHeight, 1.15),
            target: new THREE.Vector3(bx, by + 0.08, -0.05),
          }
        : {
            pos: new THREE.Vector3(topX, arena.presetTopHeight, 0.98),
            target: new THREE.Vector3(topX, by, -0.04),
          };
    }

    if (presetId === 3) {
      // Behind-the-Piece / First-Person Aim angle aligned behind active piece's forward direction
      const sq = this._resolveFocusSquare();
      const sqXZ = squareToWorldXZ(sq);
      const localPt = new THREE.Vector3(sqXZ.x, 0, sqXZ.z);
      const turn = this.chess.turn();
      const fwdDir = new THREE.Vector3(0, 0, turn === 'w' ? -1 : 1);
      if (this.boardFlipped) {
        localPt.applyAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
        fwdDir.applyAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
      }
      const wx = bx + localPt.x * arena.boardScale;
      const wz = localPt.z * arena.boardScale;
      const targetOffsetX = profile.isCompact || !this.sidePanelVisible ? 0.0 : 0.42;
      return {
        pos: new THREE.Vector3(
          wx + targetOffsetX * 0.65 - fwdDir.x * arena.presetBehindPull,
          by + arena.presetBehindHeight,
          wz - fwdDir.z * arena.presetBehindPull
        ),
        target: new THREE.Vector3(
          wx + targetOffsetX + fwdDir.x * 2.35,
          by + 0.34,
          wz + fwdDir.z * 2.35
        ),
      };
    }

    if (presetId === 4) {
      // Broadcast Side View: White throws left -> right cleanly in frame
      const sideTargetZ = profile.isCompact || !this.sidePanelVisible ? 0.0 : -0.78;
      return profile.isCompact
        ? {
            pos: new THREE.Vector3(bx + arena.presetSideDist, arena.presetSideHeight, 0.0),
            target: new THREE.Vector3(bx, by + 0.25, 0.0),
          }
        : {
            pos: new THREE.Vector3(bx + arena.presetSideDist, arena.presetSideHeight, 0.05),
            target: new THREE.Vector3(bx, by + 0.44, sideTargetZ),
          };
    }

    if (presetId === 5) {
      // Dynamic Action / Follow Ready Pose
      const [fx, fy, fz] = arena.presetFollowPos;
      return profile.isCompact
        ? {
            pos: new THREE.Vector3(bx + fx, fy, fz),
            target: new THREE.Vector3(bx, 0.08, -0.18),
          }
        : {
            pos: new THREE.Vector3(fx, fy, fz),
            target: new THREE.Vector3(-0.25, 0.22, -0.28),
          };
    }

    // Preset 1: Classic 3/4 Slingshot View (Default)
    return {
      pos: arena.camPos.clone(),
      target: arena.lookAt.clone(),
    };
  }

  _cancelCameraAnimations({ manualCamera = true } = {}) {
    clearTimeout(this.impactHoldTimer);
    if (this.camTween) {
      this.camTween.kill();
      this.camTween = null;
    }
    if (this.camera) gsap.killTweensOf(this.camera.position);
    if (this.controls) gsap.killTweensOf(this.controls.target);
    if (manualCamera) {
      this.manualCameraOverride = true;
    }
    if (
      this.cameraState === CAMERA_STATES.FOLLOW_FLIGHT ||
      this.cameraState === CAMERA_STATES.CAPTURE_IMPACT ||
      this.cameraState === CAMERA_STATES.RETURN_TO_AIM
    ) {
      this.cameraState = this.arenaActive ? CAMERA_STATES.AIM_READY : this.cameraState;
      this.callbacks.onCameraStateChange?.(this.cameraState);
    }
  }

  _clampCameraTarget() {
    if (!this.controls?.target) return;
    const [minX, minY, minZ] = BLENDER_CAMERA_LIMITS.panBoundsMin;
    const [maxX, maxY, maxZ] = BLENDER_CAMERA_LIMITS.panBoundsMax;
    const oldTarget = this.controls.target.clone();
    this.controls.target.x = THREE.MathUtils.clamp(this.controls.target.x, minX, maxX);
    this.controls.target.y = THREE.MathUtils.clamp(this.controls.target.y, minY, maxY);
    this.controls.target.z = THREE.MathUtils.clamp(this.controls.target.z, minZ, maxZ);
    const delta = this.controls.target.clone().sub(oldTarget);
    if (delta.lengthSq() > 1e-8) {
      this.camera.position.add(delta);
    }
  }

  _orbitCameraByAngles(dTheta, dPhi) {
    if (!this.controls || !this.camera) return;
    const offset = this.camera.position.clone().sub(this.controls.target);
    const sph = new THREE.Spherical().setFromVector3(offset);
    sph.theta += dTheta;
    sph.phi = THREE.MathUtils.clamp(
      sph.phi + dPhi,
      this.controls.minPolarAngle,
      this.controls.maxPolarAngle
    );
    sph.makeSafe();
    this.camera.position.copy(this.controls.target).add(new THREE.Vector3().setFromSpherical(sph));
    this.controls.update();
  }

  _panCameraByScreenPixels(dxPx, dyPx) {
    if (!this.controls || !this.camera || !this.controls.enablePan) return;
    const elH = Math.max(this.renderer?.domElement?.clientHeight || window.innerHeight, 1);
    const offset = this.camera.position.clone().sub(this.controls.target);
    const targetDist = offset.length() * Math.tan(((this.camera.fov / 2) * Math.PI) / 180);
    const scale = (2 * targetDist) / elH;

    const panOffset = new THREE.Vector3();
    const m = this.camera.matrix;
    const vRight = new THREE.Vector3().setFromMatrixColumn(m, 0);
    const vUp = new THREE.Vector3().setFromMatrixColumn(m, 1);

    panOffset.addScaledVector(vRight, -dxPx * scale);
    panOffset.addScaledVector(vUp, dyPx * scale);

    this.camera.position.add(panOffset);
    this.controls.target.add(panOffset);
    this._clampCameraTarget();
    this.controls.update();
  }

  focusPieceEntry(entry) {
    if (!entry?.mesh || !this.controls || !this.camera) return;
    this._cancelCameraAnimations();
    this.manualCameraOverride = true;
    const inHero = !this.arenaActive && this.scrollProgress <= this.heroThreshold;
    if (inHero) this._pauseHeroAutoRotateAndScheduleResume(3500);

    const box = new THREE.Box3().setFromObject(entry.mesh);
    const center = new THREE.Vector3();
    if (!box.isEmpty()) {
      box.getCenter(center);
      center.y += (box.max.y - box.min.y) * 0.08;
    } else {
      entry.mesh.getWorldPosition(center);
      center.y += 0.25;
    }

    const curOffset = this.camera.position.clone().sub(this.controls.target);
    const curDist = Math.max(curOffset.length(), this.controls.minDistance);
    const focusDist = THREE.MathUtils.clamp(
      curDist * 0.55,
      Math.max(this.controls.minDistance, 1.35),
      2.65
    );
    const viewDir = curDist > 1e-4 ? curOffset.normalize() : new THREE.Vector3(0.4, 0.5, 0.75).normalize();
    const destPos = center.clone().addScaledVector(viewDir, focusDist);
    const dur = this.reducedMotion ? 0.14 : 0.56;

    this.controls.enabled = true;
    this.camTween = gsap.timeline({
      onUpdate: () => this.controls.update(),
      onComplete: () => {
        this.camTween = null;
      },
    });
    this.camTween
      .to(this.camera.position, {
        x: destPos.x,
        y: destPos.y,
        z: destPos.z,
        duration: dur,
        ease: 'power3.out',
      }, 0)
      .to(this.controls.target, {
        x: center.x,
        y: center.y,
        z: center.z,
        duration: dur,
        ease: 'power3.out',
      }, 0);

    const side = entry.color === 'w' ? 'White' : 'Black';
    const label = PIECE_NAMES[entry.type] || 'Piece';
    const sqText = entry.square ? ` (${entry.square})` : '';
    this.callbacks.onToast?.({
      type: 'info',
      text: `Focused ${side} ${label}${sqText} · Orbit freely or dbl-click space to reset`,
    });
  }

  focusHoveredOrSelectedPiece() {
    if (!this.ready) return;
    const sq = this.dragOriginSquare || this.hoveredSquare || this.focusSquare || this._resolveFocusSquare();
    const entry = sq ? this.pieceMeshesBySquare.get(sq) : null;
    if (entry?.mesh?.visible) {
      this.focusPieceEntry(entry);
    } else if (this.arenaActive) {
      this.resetCamera();
    } else {
      this.resetHeroView();
    }
  }

  _tweenToPresetPose(presetId, { duration = 0.85 } = {}) {
    if (!this.controls || !this.arenaActive) return;
    if (this.camTween) {
      this.camTween.kill();
      this.camTween = null;
    }
    gsap.killTweensOf(this.camera.position);
    gsap.killTweensOf(this.controls.target);

    const { pos, target } = this._getPresetPose(presetId);
    const tweenDur = this.reducedMotion ? 0.16 : duration;

    this.camTween = gsap.timeline({
      onUpdate: () => this.controls.update(),
      onComplete: () => {
        this.camTween = null;
      },
    });
    this.camTween
      .to(this.camera.position, {
        x: pos.x,
        y: pos.y,
        z: pos.z,
        duration: tweenDur,
        ease: 'power3.inOut',
      }, 0)
      .to(this.controls.target, {
        x: target.x,
        y: target.y,
        z: target.z,
        duration: tweenDur,
        ease: 'power3.inOut',
      }, 0);
  }

  setCameraPreset(presetId) {
    const id = Math.max(1, Math.min(5, Number(presetId) || 1));
    this.cameraPreset = id;
    this.manualCameraOverride = false;
    clearTimeout(this.impactHoldTimer);
    if (this.arenaActive) {
      this.controls.enabled = !this.isDragging;
      this._tweenToPresetPose(id, { duration: 0.85 });
    }
    this.callbacks.onCameraPresetChange?.(id);
    this._emitHUD();
  }

  resetCamera() {
    if (!this.arenaActive) return;
    this.manualCameraOverride = false;
    clearTimeout(this.impactHoldTimer);
    this.cameraState = CAMERA_STATES.AIM_READY;
    this.controls.enabled = true;
    this._tweenToPresetPose(this.cameraPreset, { duration: 0.78 });
    this.callbacks.onCameraStateChange?.(this.cameraState);
  }

  _getHeroDefaultPose() {
    const { hero } = this._getViewportProfile();
    return {
      pos: new THREE.Vector3(hero.pos[0], hero.pos[1], hero.pos[2]),
      target: new THREE.Vector3(hero.target[0], hero.target[1], hero.target[2]),
      boardScale: hero.boardScale,
      viewOffsetXFrac: hero.viewOffsetXFrac,
      viewOffsetYFrac: hero.viewOffsetYFrac,
      minDistance: hero.minDistance,
      maxDistance: hero.maxDistance,
    };
  }

  _applyCameraViewOffset(xFrac = 0, yFrac = 0, force = false) {
    if (!this.camera) return;
    if (
      !force &&
      Math.abs(xFrac - this.appliedOffsetXFrac) < 1e-4 &&
      Math.abs(yFrac - this.appliedOffsetYFrac) < 1e-4
    ) {
      return;
    }
    this.appliedOffsetXFrac = xFrac;
    this.appliedOffsetYFrac = yFrac;
    const w = Math.max(this.container.clientWidth || window.innerWidth, 1);
    const h = Math.max(this.container.clientHeight || window.innerHeight, 1);
    if (Math.abs(xFrac) < 1e-4 && Math.abs(yFrac) < 1e-4) {
      this.camera.clearViewOffset();
    } else {
      this.camera.setViewOffset(w, h, xFrac * w, yFrac * h, w, h);
    }
  }

  _applyControlsProfile(mode) {
    if (!this.controls) return;
    const profile = this._getViewportProfile();
    this.controls.enableDamping = true;
    this.controls.dampingFactor = BLENDER_CAMERA_LIMITS.dampingFactor;
    this.controls.enablePan = true;
    this.controls.screenSpacePanning = true;
    this.controls.minPolarAngle = BLENDER_CAMERA_LIMITS.minPolarAngle;
    this.controls.maxPolarAngle = BLENDER_CAMERA_LIMITS.maxPolarAngle;

    if (mode === 'hero') {
      this.controls.minDistance = profile.hero.minDistance;
      this.controls.maxDistance = profile.hero.maxDistance;
      this.controls.autoRotateSpeed = 0.65;
    } else {
      this.controls.minDistance = profile.arena.minDistance;
      this.controls.maxDistance = profile.arena.maxDistance;
      this.controls.autoRotate = false;
    }
  }

  _scheduleHeroAutoRotateResume(delayMs = 3000) {
    clearTimeout(this.heroIdleTimer);
    if (!this.perf.enableIdleMotion || this.reducedMotion || this.scrollProgress > this.heroThreshold || this.arenaActive) return;
    this.heroIdleTimer = setTimeout(() => {
      if (
        !this.disposed &&
        this.controls &&
        this.controls.enabled &&
        !this.heroUserDragging &&
        !this.arenaActive &&
        this.scrollProgress <= this.heroThreshold &&
        !this.reducedMotion &&
        this.perf.enableIdleMotion
      ) {
        this.controls.autoRotate = true;
      }
    }, delayMs);
  }

  _pauseHeroAutoRotateAndScheduleResume(delayMs = 3000) {
    if (this.controls) this.controls.autoRotate = false;
    this._scheduleHeroAutoRotateResume(delayMs);
  }

  setReducedMotion(val) {
    this.reducedMotion = Boolean(val);
    if (this.reducedMotion && this.controls) {
      this.controls.autoRotate = false;
      clearTimeout(this.heroIdleTimer);
    } else if (!this.arenaActive && this.scrollProgress <= this.heroThreshold) {
      this._scheduleHeroAutoRotateResume(1200);
    }
  }

  resetHeroView() {
    if (!this.controls || this.arenaActive || this.scrollProgress > this.heroThreshold) return;
    this._pauseHeroAutoRotateAndScheduleResume(3000);
    if (this.camTween) {
      this.camTween.kill();
      this.camTween = null;
    }
    const def = this._getHeroDefaultPose();
    const dur = this.reducedMotion ? 0.16 : 0.82;
    this.camTween = gsap.timeline({
      onUpdate: () => this.controls.update(),
      onComplete: () => {
        this.camTween = null;
      },
    });
    this.camTween
      .to(
        this.camera.position,
        {
          x: def.pos.x,
          y: def.pos.y,
          z: def.pos.z,
          duration: dur,
          ease: 'power3.inOut',
        },
        0
      )
      .to(
        this.controls.target,
        {
          x: def.target.x,
          y: def.target.y,
          z: def.target.z,
          duration: dur,
          ease: 'power3.inOut',
        },
        0
      );
  }

  zoomView(factor = 0.85) {
    if (!this.controls) return;
    const inHero = !this.arenaActive && this.scrollProgress <= this.heroThreshold;
    if (!this.arenaActive && !inHero) return;
    if (inHero) this._pauseHeroAutoRotateAndScheduleResume(3000);

    if (this.camTween) {
      this.camTween.kill();
      this.camTween = null;
    }
    const offset = this.camera.position.clone().sub(this.controls.target);
    const nextDist = THREE.MathUtils.clamp(
      offset.length() * factor,
      this.controls.minDistance,
      this.controls.maxDistance
    );
    offset.setLength(nextDist);
    const destPos = this.controls.target.clone().add(offset);

    this.camTween = gsap.to(this.camera.position, {
      x: destPos.x,
      y: destPos.y,
      z: destPos.z,
      duration: this.reducedMotion ? 0.12 : 0.35,
      ease: 'power2.out',
      onUpdate: () => this.controls.update(),
      onComplete: () => {
        this.camTween = null;
      },
    });
  }

  _computeCapturesAndAdvantage() {
    const startCounts = { p: 8, n: 2, b: 2, r: 2, q: 1, k: 1 };
    const current = {
      w: { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 },
      b: { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 },
    };
    const grid = this.chess.board();
    for (let r = 0; r < 8; r += 1) {
      for (let f = 0; f < 8; f += 1) {
        const cell = grid[r][f];
        if (cell) current[cell.color][cell.type] += 1;
      }
    }

    const order = ['q', 'r', 'b', 'n', 'p'];
    const capturedByWhite = [];
    const capturedByBlack = [];
    let whiteMat = 0;
    let blackMat = 0;

    for (const t of order) {
      const lostBlack = Math.max(0, startCounts[t] - current.b[t]);
      for (let i = 0; i < lostBlack; i += 1) capturedByWhite.push(t);
      const lostWhite = Math.max(0, startCounts[t] - current.w[t]);
      for (let i = 0; i < lostWhite; i += 1) capturedByBlack.push(t);
      whiteMat += current.w[t] * PIECE_VALUES[t];
      blackMat += current.b[t] * PIECE_VALUES[t];
    }

    return {
      capturedByWhite,
      capturedByBlack,
      materialAdvantage: whiteMat - blackMat,
    };
  }

  _emitHUD() {
    const hist = this.chess.history({ verbose: true });
    let status = 'In Play';
    if (this.chess.isCheckmate()) status = 'CHECKMATE';
    else if (this.chess.isStalemate()) status = 'STALEMATE';
    else if (this.chess.isDraw()) status = 'DRAW';
    else if (this.chess.inCheck()) status = 'CHECK!';

    const caps = this._computeCapturesAndAdvantage();

    this.callbacks.onMatchUpdate?.({
      turn: this.chess.turn(),
      status,
      inCheck: this.chess.inCheck(),
      gameOver: this.chess.isGameOver(),
      history: hist.map((m) => m.san),
      gameMode: this.gameMode,
      isTotalAngry: this.gameMode === 'TOTAL_ANGRY',
      chaosKnockdowns: this.chaosKnockdowns,
      chaosShotCount: this.chaosShotCount,
      botDifficulty: this.botDifficulty,
      aimDifficulty: this.aimDifficulty,
      invalidMoveCounts: { ...this.invalidMoveCounts },
      invalidMoveCount: this.invalidMoveCounts[this.chess.turn()] || 0,
      botThinking: this.botThinking,
      aiEngineLabel: this.aiEngineLabel,
      cameraPreset: this.cameraPreset,
      strictMode: this.strictMode,
      autoFlip: this.autoFlip,
      boardFlipped: this.boardFlipped,
      ...caps,
    });
  }

  setScrollProgress(progress) {
    const p = THREE.MathUtils.clamp(progress, 0, 1);
    this.scrollProgress = p;
    const nowArena = p >= 0.92;
    const nowHero = p <= this.heroThreshold;

    if (nowHero !== this.heroModeActive) {
      this.heroModeActive = nowHero;
      if (nowHero) {
        clearTimeout(this.heroIdleTimer);
        this._applyControlsProfile('hero');
        this.controls.enabled = true;
        // Clear any leftover damping momentum before handing back to Hero OrbitControls
        this.controls.enableDamping = false;
        this.controls.update();
        this.controls.enableDamping = true;
        if (this.renderer?.domElement) this.renderer.domElement.style.cursor = 'grab';
        this._scheduleHeroAutoRotateResume(1400);
      } else {
        // Freeze Hero departure pose cleanly and disable Hero OrbitControls for ScrollTrigger flip!
        clearTimeout(this.heroIdleTimer);
        if (this.camTween) {
          this.camTween.kill();
          this.camTween = null;
        }
        this.heroUserDragging = false;
        this.controls.autoRotate = false;
        this.controls.enabled = false;
        if (this.renderer?.domElement && !nowArena) {
          this.renderer.domElement.style.cursor = 'default';
        }
      }
    }

    if (nowArena !== this.arenaActive) {
      this.arenaActive = nowArena;
      if (nowArena) {
        this.cameraState = CAMERA_STATES.AIM_READY;
        this.manualCameraOverride = false;
        const arena = this._getArenaLayoutOffsets();
        if (this.layoutTween) {
          this.layoutTween.kill();
          this.layoutTween = null;
        }
        this.arenaLiveLayout = {
          boardX: arena.boardX,
          boardY: arena.boardY,
          boardScale: arena.boardScale,
          viewOffsetXFrac: arena.viewOffsetXFrac,
          viewOffsetYFrac: arena.viewOffsetYFrac,
        };
        this._applyControlsProfile('arena');
        this._applyCameraViewOffset(arena.viewOffsetXFrac, arena.viewOffsetYFrac);
        this.controls.target.copy(arena.lookAt);
        this.controls.enabled = true;
        this.controls.update();
        if (this.cameraPreset !== 1) {
          this._tweenToPresetPose(this.cameraPreset, { duration: 0.72 });
        }
        if (this.gameMode === 'ai' && this.chess.turn() === 'b' && !this.flightState) {
          this._scheduleAIMove();
        }
      } else {
        this.cameraState = nowHero ? CAMERA_STATES.HERO_IDLE : CAMERA_STATES.SCROLL_MORPH;
        this.isDragging = false;
        if (this.camTween && !nowHero) {
          this.camTween.kill();
          this.camTween = null;
        }
        clearTimeout(this.impactHoldTimer);
        if (!nowHero) {
          this.controls.enabled = false;
          if (this.renderer?.domElement) this.renderer.domElement.style.cursor = 'default';
        }
        this._cancelAITurn();
        this._clearHover();
        this._clearAimVisuals();
      }
      this.callbacks.onArenaActiveChange?.(nowArena);
      this.callbacks.onCameraStateChange?.(this.cameraState);
    } else if (!nowArena) {
      this.cameraState = nowHero ? CAMERA_STATES.HERO_IDLE : CAMERA_STATES.SCROLL_MORPH;
      this.callbacks.onCameraStateChange?.(this.cameraState);
    }
  }

  setSidePanelVisible(visible) {
    const next = Boolean(visible);
    if (this.sidePanelVisible === next) return;

    const prevArena = this._getArenaLayoutOffsets();
    this.sidePanelVisible = next;
    const nextArena = this._getArenaLayoutOffsets();

    if (this.layoutTween) {
      this.layoutTween.kill();
      this.layoutTween = null;
    }

    if (!this.arenaLiveLayout) {
      this.arenaLiveLayout = {
        boardX: prevArena.boardX,
        boardY: prevArena.boardY,
        boardScale: prevArena.boardScale,
        viewOffsetXFrac: prevArena.viewOffsetXFrac,
        viewOffsetYFrac: prevArena.viewOffsetYFrac,
      };
    }

    if (!this.arenaActive) {
      this.arenaLiveLayout = {
        boardX: nextArena.boardX,
        boardY: nextArena.boardY,
        boardScale: nextArena.boardScale,
        viewOffsetXFrac: nextArena.viewOffsetXFrac,
        viewOffsetYFrac: nextArena.viewOffsetYFrac,
      };
      return;
    }

    const dur = this.reducedMotion ? 0.16 : 0.58;
    this.layoutTween = gsap.to(this.arenaLiveLayout, {
      boardX: nextArena.boardX,
      boardY: nextArena.boardY,
      boardScale: nextArena.boardScale,
      viewOffsetXFrac: nextArena.viewOffsetXFrac,
      viewOffsetYFrac: nextArena.viewOffsetYFrac,
      duration: dur,
      ease: 'power3.inOut',
      onComplete: () => {
        this.layoutTween = null;
      },
    });

    if (!this.manualCameraOverride) {
      this._tweenToPresetPose(this.cameraPreset, { duration: dur });
    } else if (this.controls && this.camera) {
      const targetX = nextArena.lookAt.x;
      const targetZ = next ? this.controls.target.z : nextArena.lookAt.z;
      const dxTarget = targetX - this.controls.target.x;
      const dzTarget = targetZ - this.controls.target.z;
      if (Math.abs(dxTarget) > 1e-4 || Math.abs(dzTarget) > 1e-4) {
        if (this.camTween) {
          this.camTween.kill();
          this.camTween = null;
        }
        gsap.killTweensOf(this.camera.position);
        gsap.killTweensOf(this.controls.target);
        this.camTween = gsap.timeline({
          onUpdate: () => this.controls.update(),
          onComplete: () => {
            this.camTween = null;
          },
        });
        this.camTween
          .to(
            this.camera.position,
            { x: `+=${dxTarget}`, z: `+=${dzTarget}`, duration: dur, ease: 'power3.inOut' },
            0
          )
          .to(
            this.controls.target,
            { x: targetX, z: targetZ, duration: dur, ease: 'power3.inOut' },
            0
          );
      }
    }
  }

  _getArenaLayoutOffsets() {
    const { arena } = this._getViewportProfile();
    return {
      ...arena,
      camPos: new THREE.Vector3(arena.camPos[0], arena.camPos[1], arena.camPos[2]),
      lookAt: new THREE.Vector3(arena.lookAt[0], arena.lookAt[1], arena.lookAt[2]),
    };
  }

  getChoreographyEndpoints() {
    const arena = this._getArenaLayoutOffsets();
    const heroDef = this._getHeroDefaultPose();
    return {
      hero: {
        boardX: 0,
        boardY: -0.06,
        boardZ: 0,
        rotX: 0,
        rotY: 0,
        rotZ: 0,
        boardScale: heroDef.boardScale,
        camX: heroDef.pos.x,
        camY: heroDef.pos.y,
        camZ: heroDef.pos.z,
        lookX: heroDef.target.x,
        lookY: heroDef.target.y,
        lookZ: heroDef.target.z,
        viewOffsetXFrac: heroDef.viewOffsetXFrac,
        viewOffsetYFrac: heroDef.viewOffsetYFrac,
        keyIntensity: 2.65,
        rimIntensity: 2.25,
      },
      arena: {
        boardX: arena.boardX,
        boardY: arena.boardY,
        boardZ: 0,
        rotX: 0,
        rotY: Math.PI * 2,
        rotZ: 0,
        boardScale: arena.boardScale,
        camX: arena.camPos.x,
        camY: arena.camPos.y,
        camZ: arena.camPos.z,
        lookX: arena.lookAt.x,
        lookY: arena.lookAt.y,
        lookZ: arena.lookAt.z,
        viewOffsetXFrac: arena.viewOffsetXFrac,
        viewOffsetYFrac: arena.viewOffsetYFrac,
        keyIntensity: 2.85,
        rimIntensity: 2.45,
      },
    };
  }

  _updateBoardTransformFromScroll(dt) {
    const p = this.scrollProgress;
    const arena = this._getArenaLayoutOffsets();

    if (p <= this.heroThreshold) {
      // Hero 360 Showcase: board sits upright at center, framed on Right via viewOffset
      const heroDef = this._getHeroDefaultPose();
      this._applyCameraViewOffset(heroDef.viewOffsetXFrac, heroDef.viewOffsetYFrac);

      const idleBreath =
        !this.perf.enableIdleMotion || this.reducedMotion || this.heroUserDragging
          ? 0
          : Math.sin(this.elapsedTime * 1.35) * 0.04;

      this.boardStageGroup.position.set(0, -0.06 + idleBreath, 0);
      this.boardStageGroup.rotation.set(0, 0, 0);
      this.boardStageGroup.scale.setScalar(heroDef.boardScale);

      const lightScale = this.perf.useStudioEnvMap ? 1.0 : 1.15;
      this.keyLight.intensity = 2.65 * lightScale;
      this.rimLight.intensity = 2.25 * lightScale;

      if (this.controls.enabled) {
        this.controls.update();
      }
      this.heroDeparturePos.copy(this.camera.position);
      this.heroDepartureTarget.copy(this.controls.target);
      return;
    }

    if (p < 0.92) {
      // Smooth ScrollTrigger 3D Flip + Right->Left Glide + Spherical camera handoff
      this._applyCameraViewOffset(this.choreo.viewOffsetXFrac, this.choreo.viewOffsetYFrac);

      this.boardStageGroup.position.set(this.choreo.boardX, this.choreo.boardY, this.choreo.boardZ);
      this.boardStageGroup.rotation.set(this.choreo.rotX, this.choreo.rotY, this.choreo.rotZ);
      this.boardStageGroup.scale.setScalar(this.choreo.boardScale);

      const lightScale = this.perf.useStudioEnvMap ? 1.0 : 1.14;
      this.keyLight.intensity = this.choreo.keyIntensity * lightScale;
      this.rimLight.intensity = this.choreo.rimIntensity * lightScale;

      const departBlend = THREE.MathUtils.smoothstep(p, this.heroThreshold, 0.28);
      const endTarget = new THREE.Vector3(this.choreo.lookX, this.choreo.lookY, this.choreo.lookZ);
      const endCam = new THREE.Vector3(this.choreo.camX, this.choreo.camY, this.choreo.camZ);

      // Blend from Hero 360 orbited departure at the start AND from any Arena preset at the end
      const arenaExitBlend = THREE.MathUtils.smoothstep(p, 0.72, 0.92);
      endTarget.lerp(this.arenaDepartureTarget, arenaExitBlend);
      endCam.lerp(this.arenaDeparturePos, arenaExitBlend);

      const curTarget = this.cameraCurrLook.lerpVectors(
        this.heroDepartureTarget,
        endTarget,
        departBlend
      );

      // Spherical shortest-arc orbit handoff so camera never cuts across pieces from back angles!
      const offA = this.heroDeparturePos.clone().sub(this.heroDepartureTarget);
      const offB = endCam.clone().sub(endTarget);
      const sphA = new THREE.Spherical().setFromVector3(offA);
      const sphB = new THREE.Spherical().setFromVector3(offB);
      let dTheta = sphB.theta - sphA.theta;
      while (dTheta > Math.PI) dTheta -= Math.PI * 2;
      while (dTheta < -Math.PI) dTheta += Math.PI * 2;
      const sphCur = new THREE.Spherical(
        THREE.MathUtils.lerp(sphA.radius, sphB.radius, departBlend),
        THREE.MathUtils.lerp(sphA.phi, sphB.phi, departBlend),
        sphA.theta + dTheta * departBlend
      );

      this.camera.position.copy(curTarget).add(new THREE.Vector3().setFromSpherical(sphCur));
      this.controls.target.copy(curTarget);
      this.camera.lookAt(curTarget);
      return;
    }

    const layout = this.arenaLiveLayout || arena;
    this._applyCameraViewOffset(layout.viewOffsetXFrac, layout.viewOffsetYFrac);
    this.boardStageGroup.position.set(layout.boardX, layout.boardY, 0);
    this.boardStageGroup.rotation.set(0, 0, 0);
    this.boardStageGroup.scale.setScalar(layout.boardScale);

    // Preset 5 (Dynamic Follow View) tracks flight & holds capture impact unless user manually overrode
    const followActive =
      this.cameraPreset === 5 &&
      !this.manualCameraOverride &&
      ((this.cameraState === CAMERA_STATES.FOLLOW_FLIGHT && this.flightState) ||
        this.cameraState === CAMERA_STATES.CAPTURE_IMPACT);

    if (followActive && this.flightState) {
      this.controls.enabled = false;
      const mPos = this.flightState.entry.mesh.position.clone().applyMatrix4(
        this.boardRotatorGroup.matrixWorld
      );
      const pose5 = this._getPresetPose(5);
      this.cameraGoalPos.set(
        pose5.pos.x + (mPos.x - layout.boardX) * 0.34,
        pose5.pos.y + Math.max(-0.2, mPos.y * 0.45) - (this.cameraState === CAMERA_STATES.CAPTURE_IMPACT ? 0.35 : 0),
        pose5.pos.z + mPos.z * 0.25 - (this.cameraState === CAMERA_STATES.CAPTURE_IMPACT ? 0.45 : 0)
      );
      this.cameraGoalLook.set(
        pose5.target.x + (mPos.x - layout.boardX) * 0.45,
        Math.max(0.15, mPos.y * 0.45),
        mPos.z * 0.45
      );
      const camSmooth = 1 - Math.exp(-dt * 6.5);
      this.camera.position.lerp(this.cameraGoalPos, camSmooth);
      this.controls.target.lerp(this.cameraGoalLook, camSmooth);
      this.controls.update();
    } else if (this.controls.enabled || this.camTween) {
      this.controls.update();
    }
    this.arenaDeparturePos.copy(this.camera.position);
    this.arenaDepartureTarget.copy(this.controls.target);
  }

  _updateFlight(dt) {
    const fs = this.flightState;
    if (!fs) return;

    fs.elapsed = Math.min(fs.elapsed + dt, fs.duration);
    const elapsed = fs.elapsed;
    const t = elapsed / fs.duration;

    // Exact projectile kinematics matching dotted trajectory preview: p0 + v0*t + 0.5*g*t^2
    const x = fs.startPos.x + fs.vx * elapsed;
    const y = Math.max(
      BOARD_SURFACE_Y,
      fs.startPos.y + fs.vy * elapsed + 0.5 * GRAVITY_Y * elapsed * elapsed
    );
    const z = fs.startPos.z + fs.vz * elapsed;
    fs.entry.mesh.position.set(x, y, z);

    // Subtle athletic flight tilt
    const cfg = PIECE_PHYSICS_CONFIG[fs.entry.type] || PIECE_PHYSICS_CONFIG.p;
    const forwardDirX = fs.destPos.x - fs.startPos.x;
    const forwardDirZ = fs.destPos.z - fs.startPos.z;
    const len = Math.max(Math.hypot(forwardDirX, forwardDirZ), 0.001);
    const envTilt = Math.sin(t * Math.PI);
    fs.entry.mesh.rotation.x = (-forwardDirZ / len) * 0.14 * cfg.spinRate * 0.25 * envTilt;
    fs.entry.mesh.rotation.z = (forwardDirX / len) * 0.14 * cfg.spinRate * 0.25 * envTilt;

    // Trigger capture physics right as thrown piece enters target square (~86% arc)
    if (fs.isLegal && !fs.captureTriggered && t >= 0.85) {
      const m = fs.matchedMoves[0];
      if (m && (m.flags.includes('c') || m.flags.includes('e'))) {
        let capSq = m.to;
        if (m.flags.includes('e')) {
          capSq = `${m.to[0]}${m.from[1]}`;
        }
        const victim = this.pieceMeshesBySquare.get(capSq);
        if (victim) {
          this._triggerCaptureKnockback(victim, { x: forwardDirX, z: forwardDirZ });
        }
        fs.captureTriggered = true;
      }
    }

    if (t >= 1) {
      this._finalizeFlightLanding(fs);
    }
  }

  _stepChaosPhysics(dt) {
    if (
      !this.arenaActive ||
      this.gameMode !== 'TOTAL_ANGRY' ||
      !this.rapierWorld ||
      this.chaosEntries.length === 0
    ) {
      return;
    }

    if (this.hitstopRemaining > 0) {
      this.hitstopRemaining = Math.max(0, this.hitstopRemaining - dt);
      return;
    }

    this.physicsAccumulator = Math.min(this.physicsAccumulator + dt, this.perf.physicsTimeStep * this.perf.maxPhysicsSubsteps);
    let knockedChanged = false;
    const tiltLimitCos = Math.cos((45 * Math.PI) / 180);
    const q = this._chaosQ;
    const up = this._chaosUp;
    const stepDt = this.perf.physicsTimeStep;
    let subSteps = 0;

    while (this.physicsAccumulator >= stepDt && subSteps < this.perf.maxPhysicsSubsteps) {
      this.rapierWorld.timestep = stepDt;
      this.rapierWorld.step(this.eventQueue);
      this.physicsAccumulator -= stepDt;
      subSteps += 1;

      this.eventQueue?.drainCollisionEvents((h1, h2, started) => {
        if (!started) return;
        const e1 = this.chaosColliderToEntry.get(h1);
        const e2 = this.chaosColliderToEntry.get(h2);
        const b1 = e1?.body;
        const b2 = e2?.body;
        if (!b1 && !b2) return;

        const v1 = b1 ? b1.linvel() : { x: 0, y: 0, z: 0 };
        const v2 = b2 ? b2.linvel() : { x: 0, y: 0, z: 0 };
        const relSpeed = Math.hypot(v1.x - v2.x, v1.y - v2.y, v1.z - v2.z);

        if (e1 && e2 && relSpeed > 1.75) {
          const intensity = Math.min(1, relSpeed / 9.2);
          this.soundEngine?.playRageImpact(intensity);
          this.shakeTrauma = Math.max(this.shakeTrauma, intensity * (this.isMobile ? 0.45 : 0.78));
          const p1 = b1.translation();
          const p2 = b2.translation();
          this._spawnImpactSparks(
            new THREE.Vector3((p1.x + p2.x) * 0.5, Math.max(0.15, (p1.y + p2.y) * 0.5 + 0.2), (p1.z + p2.z) * 0.5),
            12,
            true
          );
          if (this.perf.enableHitstop && intensity > 0.55 && !this.reducedMotion) {
            this.hitstopRemaining = Math.max(this.hitstopRemaining, 0.032);
          }
        } else if ((!e1 || !e2) && relSpeed > 2.8) {
          const intensity = Math.min(0.75, relSpeed / 11.5);
          this.soundEngine?.playRageImpact(intensity * 0.75);
          const refBody = b1 || b2;
          const pr = refBody.translation();
          this._spawnImpactSparks(new THREE.Vector3(pr.x, Math.max(0.06, pr.y + 0.08), pr.z), 7, false);
        }
      });

      for (const c of this.chaosEntries) {
        const pos = c.body.translation();
        const rot = c.body.rotation();
        c.mesh.position.set(pos.x, pos.y, pos.z);
        c.mesh.quaternion.set(rot.x, rot.y, rot.z, rot.w);

        // Increase damping naturally once a fast airborne piece lands onto the board surface
        if (c !== this.dragChaosEntry && pos.y < 0.14 && pos.y > -0.2) {
          const v = c.body.linvel();
          if (Math.hypot(v.x, v.y, v.z) < 5.0) {
            c.body.setLinearDamping(0.35);
            c.body.setAngularDamping(0.55);
          }
        }

        if (!c.knocked) {
          q.set(rot.x, rot.y, rot.z, rot.w);
          up.set(0, 1, 0).applyQuaternion(q);
          if (up.y < tiltLimitCos || pos.y < -0.5) {
            c.knocked = true;
            this.chaosKnockdowns += 1;
            knockedChanged = true;
          }
        }

        if (pos.y < -7.5 && c.mesh.visible) {
          c.mesh.visible = false;
          c.body.sleep();
        }
      }
    }

    if (knockedChanged) {
      this._emitHUD();
    }
  }

  _updateRapierKnockbacks(dt) {
    if (!this.rapierWorld || this.knockbackBodies.length === 0) return;

    const stepDt = this.perf.physicsTimeStep;
    this.physicsAccumulator = Math.min(this.physicsAccumulator + dt, stepDt * this.perf.maxPhysicsSubsteps);
    let subSteps = 0;
    while (this.physicsAccumulator >= stepDt && subSteps < this.perf.maxPhysicsSubsteps) {
      this.rapierWorld.timestep = stepDt;
      this.rapierWorld.step();
      this.physicsAccumulator -= stepDt;
      subSteps += 1;
    }

    for (let i = this.knockbackBodies.length - 1; i >= 0; i -= 1) {
      const kb = this.knockbackBodies[i];
      kb.life += dt;
      const pos = kb.body.translation();
      const rot = kb.body.rotation();
      kb.mesh.position.set(pos.x, pos.y, pos.z);
      kb.mesh.quaternion.set(rot.x, rot.y, rot.z, rot.w);

      if (kb.life >= kb.maxLife || pos.y < -4.5) {
        this.knockbackGroup.remove(kb.mesh);
        this.rapierWorld.removeRigidBody(kb.body);
        this.knockbackBodies.splice(i, 1);
      }
    }
  }

  _updateParticles(dt) {
    for (let i = this.particles.length - 1; i >= 0; i -= 1) {
      const pt = this.particles[i];
      pt.life += dt;
      if (pt.life >= pt.maxLife) {
        this.particlesGroup.remove(pt.mesh);
        pt.mesh.material.dispose();
        this.particles.splice(i, 1);
        continue;
      }
      pt.vel.y += GRAVITY_Y * 0.4 * dt;
      pt.mesh.position.addScaledVector(pt.vel, dt);
      pt.mesh.rotation.x += dt * 7;
      pt.mesh.rotation.y += dt * 6;
      const t = pt.life / pt.maxLife;
      pt.mesh.material.opacity = 1 - t;
      pt.mesh.scale.setScalar(1 - t * 0.55);
    }
  }

  _startLoop() {
    const tick = (now) => {
      if (this.disposed) return;
      this.rafId = requestAnimationFrame(tick);

      const rawDt = (now - this.lastFrameTime) / 1000;
      this.lastFrameTime = now;
      const dt = Math.min(Math.max(rawDt, 0.001), 0.05);
      this.elapsedTime += dt;

      if (this.checkKingRing.visible) {
        const pulse =
          !this.perf.enableIdleMotion || this.reducedMotion
            ? 0.72
            : 0.5 + 0.35 * Math.sin(this.elapsedTime * 5.2);
        this.checkKingRing.children.forEach((c) => {
          c.material.opacity = pulse;
        });
      }

      this._updateBoardTransformFromScroll(dt);
      if (this.gameMode === 'TOTAL_ANGRY') {
        this._stepChaosPhysics(dt);
      } else {
        this._updateFlight(dt);
        this._updateRapierKnockbacks(dt);
      }
      this._updateParticles(dt);

      // Zero-sum camera shake offset around render so OrbitControls / GSAP poses never drift
      let shakeX = 0;
      let shakeY = 0;
      if (this.shakeTrauma > 0.001 && !this.reducedMotion) {
        const mag = this.shakeTrauma * this.shakeTrauma * 0.14;
        shakeX = (Math.random() - 0.5) * mag;
        shakeY = (Math.random() - 0.5) * mag;
        this.camera.position.x += shakeX;
        this.camera.position.y += shakeY;
        this.shakeTrauma = Math.max(0, this.shakeTrauma - dt * 2.1);
      }
      this.renderer.render(this.scene, this.camera);
      if (shakeX !== 0 || shakeY !== 0) {
        this.camera.position.x -= shakeX;
        this.camera.position.y -= shakeY;
      }
    };

    this.lastFrameTime = performance.now();
    this.rafId = requestAnimationFrame(tick);
  }

  dispose() {
    this.disposed = true;
    clearTimeout(this.impactHoldTimer);
    clearTimeout(this.heroIdleTimer);
    clearTimeout(this.orientationTimer);
    if (this.camTween) this.camTween.kill();
    if (this.layoutTween) {
      this.layoutTween.kill();
      this.layoutTween = null;
    }
    if (this.settleTimeline) {
      this.settleTimeline.kill();
      this.settleTimeline = null;
    }
    this._clearChaosBodies();
    this._cancelAITurn();
    this.botEngine?.dispose();
    if (this.rafId) cancelAnimationFrame(this.rafId);

    this.controls?.dispose();
    window.removeEventListener('resize', this._onResize);
    window.removeEventListener('orientationchange', this._onOrientationChange);
    document.removeEventListener('fullscreenchange', this._onOrientationChange);
    window.removeEventListener('pointermove', this._onPointerMove);
    this.renderer?.domElement?.removeEventListener('touchmove', this._onTouchMove);
    this.renderer?.domElement?.removeEventListener('pointerdown', this._onPointerDown, { capture: true });
    this.renderer?.domElement?.removeEventListener('wheel', this._onWheelCapture, { capture: true });
    this.renderer?.domElement?.removeEventListener('contextmenu', this._onContextMenu);
    this.renderer?.domElement?.removeEventListener('dblclick', this._onDblClick);
    window.removeEventListener('pointerup', this._onPointerUp);
    window.removeEventListener('pointercancel', this._onPointerUp);

    this._sparkGeomIntense?.dispose();
    this._sparkGeomSoft?.dispose();
    this.envRT?.dispose();
    this.renderer?.dispose();
    if (this.renderer?.domElement?.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
