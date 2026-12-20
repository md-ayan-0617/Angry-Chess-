import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { Flip } from 'gsap/Flip';
import { ChessEngine } from './game/ChessEngine';
import { CAMERA_STATES, computeResponsiveViewportProfile } from './game/constants';
import { SoundEngine } from './audio/SoundEngine';
import { Navbar } from './components/Navbar';
import { HeroSection } from './components/HeroSection';
import { AnalyticsPanel } from './components/AnalyticsPanel';
import { FloatingPopups } from './components/FloatingPopups';
import { InfoModal } from './components/InfoModal';
import { PromotionModal } from './components/PromotionModal';
import { VictoryModal } from './components/VictoryModal';

gsap.registerPlugin(ScrollTrigger, Flip);

export default function App() {
  const rootRef = useRef(null);
  const canvasHostRef = useRef(null);
  const engineRef = useRef(null);
  const scrollTriggerRef = useRef(null);
  const toastTimerRef = useRef(null);
  const savedMatchRef = useRef(null);

  const soundEngine = useMemo(() => new SoundEngine(), []);

  const [reducedMotion, setReducedMotion] = useState(() =>
    typeof window !== 'undefined'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false
  );
  const [viewportProfile, setViewportProfile] = useState(() =>
    typeof window !== 'undefined'
      ? computeResponsiveViewportProfile(window.innerWidth, window.innerHeight)
      : computeResponsiveViewportProfile(1440, 900)
  );
  const compactLayout = viewportProfile.isCompact;
  const layoutModeKey = !viewportProfile.isCompact
    ? 'desktop'
    : viewportProfile.isLandscapeShort
      ? 'landscapeShort'
      : viewportProfile.isPhonePortrait
        ? 'phonePortrait'
        : 'tabletCompact';

  const [assetsReady, setAssetsReady] = useState(false);
  const [loadError, setLoadError] = useState(null);
  const [arenaActive, setArenaActive] = useState(false);
  const [navScrolled, setNavScrolled] = useState(false);
  const [cameraState, setCameraState] = useState(CAMERA_STATES.HERO_IDLE);
  const [isDraggingPiece, setIsDraggingPiece] = useState(false);
  const [hasMovedOnce, setHasMovedOnce] = useState(false);
  const [muted, setMuted] = useState(false);

  const [infoModal, setInfoModal] = useState(null);
  const [promotionPending, setPromotionPending] = useState(null);
  const [gameOverResult, setGameOverResult] = useState(null);
  const [popups, setPopups] = useState([]);
  const [toast, setToast] = useState(null);

  const [telemetry, setTelemetry] = useState({
    selectedLabel: 'Drag any active piece',
    powerPct: 0,
    distanceSquares: 0,
    landingSquare: '—',
    status: 'idle',
    reason: '',
  });

  const [aimDifficulty, setAimDifficulty] = useState(() => {
    if (typeof window === 'undefined') return 'EASY';
    try {
      return window.localStorage.getItem('angry_chess_aim_difficulty') === 'HARD' ? 'HARD' : 'EASY';
    } catch {
      return 'EASY';
    }
  });
  const initialAimDifficultyRef = useRef(aimDifficulty);
  const [sidePanelVisible, setSidePanelVisible] = useState(true);

  const [match, setMatch] = useState({
    turn: 'w',
    status: 'In Play',
    inCheck: false,
    gameOver: false,
    history: [],
    gameMode: '2p',
    isTotalAngry: false,
    chaosKnockdowns: 0,
    chaosShotCount: 0,
    botDifficulty: 'medium',
    aimDifficulty,
    invalidMoveCounts: { w: 0, b: 0 },
    invalidMoveCount: 0,
    botThinking: false,
    aiEngineLabel: 'Stockfish 19 WASM',
    cameraPreset: 1,
    strictMode: false,
    autoFlip: false,
    boardFlipped: false,
    capturedByWhite: [],
    capturedByBlack: [],
    materialAdvantage: 0,
  });

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onMqChange = (e) => setReducedMotion(e.matches);
    let refreshTimer = null;

    const syncViewport = (refreshTrigger = false) => {
      const next = computeResponsiveViewportProfile(window.innerWidth, window.innerHeight);
      setViewportProfile(next);
      if (refreshTrigger) {
        clearTimeout(refreshTimer);
        refreshTimer = setTimeout(() => {
          ScrollTrigger.refresh();
          if (engineRef.current && scrollTriggerRef.current) {
            engineRef.current.setScrollProgress(scrollTriggerRef.current.progress);
          }
        }, 160);
      }
    };

    const onResize = () => syncViewport(false);
    const onOrientationChange = () => syncViewport(true);

    mq.addEventListener('change', onMqChange);
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onOrientationChange);
    return () => {
      clearTimeout(refreshTimer);
      mq.removeEventListener('change', onMqChange);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onOrientationChange);
    };
  }, []);

  useEffect(() => {
    if (!canvasHostRef.current) return undefined;

    const engine = new ChessEngine(canvasHostRef.current, {
      soundEngine,
      reducedMotion,
      initialAimDifficulty: initialAimDifficultyRef.current,
      callbacks: {
        onReady: () => setAssetsReady(true),
        onArenaActiveChange: (active) => setArenaActive(active),
        onCameraStateChange: (st) => setCameraState(st),
        onDragChange: (dragging) => {
          setIsDraggingPiece(dragging);
          if (dragging) setHasMovedOnce(true);
        },
        onTelemetry: (t) => setTelemetry(t),
        onMatchUpdate: (next) => setMatch(next),
        onPromotionRequired: (pending) => setPromotionPending(pending),
        onGameOver: (res) => setGameOverResult(res),
        onFloatingPopup: (popup) => {
          setPopups((prev) => [...prev.slice(-6), popup]);
        },
        onToast: (msg) => {
          clearTimeout(toastTimerRef.current);
          setToast(msg);
          toastTimerRef.current = setTimeout(() => setToast(null), 2600);
        },
      },
    });

    engineRef.current = engine;
    engine.init().catch((err) => {
      console.error('Failed to initialize Slingshot ChessEngine:', err);
      setLoadError(err.message || 'Failed to load 3D chess assets');
    });

    return () => {
      clearTimeout(toastTimerRef.current);
      engine.dispose();
      engineRef.current = null;
    };
  }, [soundEngine]);

  useEffect(() => {
    if (engineRef.current) {
      engineRef.current.setReducedMotion(reducedMotion);
    }
  }, [reducedMotion]);

  useEffect(() => {
    try {
      window.localStorage.setItem('angry_chess_aim_difficulty', aimDifficulty);
    } catch {
      // Ignore storage access restrictions
    }
    engineRef.current?.setAimDifficulty(aimDifficulty);
  }, [aimDifficulty]);

  const handleSetAimDifficulty = useCallback((mode) => {
    setAimDifficulty(mode === 'HARD' ? 'HARD' : 'EASY');
  }, []);

  useEffect(() => {
    engineRef.current?.setSidePanelVisible(sidePanelVisible);
  }, [sidePanelVisible]);

  const handleToggleSidePanel = useCallback(() => {
    setSidePanelVisible((v) => !v);
  }, []);

  // Keyboard shortcuts 1-5 switch camera presets cleanly when Arena is active
  useEffect(() => {
    const onKeyDown = (e) => {
      if (!arenaActive || infoModal || promotionPending || gameOverResult) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key >= '1' && e.key <= '5') {
        engineRef.current?.setCameraPreset(Number(e.key));
      } else if (e.key === '.' || e.code === 'NumpadDecimal') {
        engineRef.current?.focusHoveredOrSelectedPiece();
      } else if (e.key === 'h' || e.key === 'H') {
        setSidePanelVisible((v) => !v);
      } else if (e.key === 'Home') {
        engineRef.current?.resetCamera();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [arenaActive, infoModal, promotionPending, gameOverResult]);

  // Hero Entrance Timeline (gsap.context cleanup)
  useEffect(() => {
    if (!rootRef.current) return undefined;
    const ctx = gsap.context(() => {
      if (reducedMotion) {
        gsap.set(['.hero-line-inner', '.hero-stagger', '.top-nav'], {
          clearProps: 'all',
          opacity: 1,
          y: 0,
        });
        return;
      }

      const introTl = gsap.timeline({ delay: 0.1 });
      introTl
        .from('.top-nav', { y: -18, opacity: 0, duration: 0.58, ease: 'power3.out' })
        .from(
          '.hero-line-inner',
          {
            yPercent: 110,
            duration: 0.82,
            stagger: 0.12,
            ease: 'power3.out',
          },
          '-=0.34'
        )
        .from(
          '.hero-stagger',
          {
            y: 20,
            opacity: 0,
            duration: 0.62,
            stagger: 0.08,
            ease: 'power2.out',
          },
          '-=0.45'
        )
        .from('.scroll-indicator', { opacity: 0, y: 12, duration: 0.5 }, '-=0.22');

      if (!viewportProfile.isMobilePhone) {
        gsap.to('.scroll-arrow-bob', {
          y: 7,
          duration: 0.9,
          repeat: -1,
          yoyo: true,
          ease: 'sine.inOut',
        });
      }
    }, rootRef);

    return () => ctx.revert();
  }, [reducedMotion, viewportProfile.isMobilePhone]);

  // Pinned ScrollTrigger Scrubbed Choreography (0% Hero Right -> 100% Chess Arena Left + Panel Right)
  useEffect(() => {
    const engine = engineRef.current;
    if (!rootRef.current || !engine) return undefined;

    const ctx = gsap.context(() => {
      const { hero, arena } = engine.getChoreographyEndpoints();
      gsap.set(engine.choreo, hero);

      const midBoardX = (hero.boardX + arena.boardX) * 0.5;
      const midBoardScale = (hero.boardScale + arena.boardScale) * 0.5;

      const tl = gsap.timeline({
        scrollTrigger: {
          trigger: '.scroll-story-track',
          pin: '.pinned-stage',
          start: 'top top',
          end: 'bottom bottom',
          scrub: reducedMotion ? true : 1,
          invalidateOnRefresh: true,
          onUpdate: (self) => {
            setNavScrolled(self.progress > 0.05);
            engine.setScrollProgress(self.progress);
          },
        },
      });

      scrollTriggerRef.current = tl.scrollTrigger;

      // 0% -> 25%: Left Hero copy fades & drifts out; orbit hint fades out cleanly
      tl.to(
        '.hero-content',
        { y: -40, x: -24, opacity: 0, duration: 0.25, ease: 'power2.in' },
        0.0
      ).to(
        ['.scroll-indicator', '.hero-orbit-hud'],
        { opacity: 0, y: 12, duration: 0.14, ease: 'power1.in' },
        0.0
      );

      // 15% -> 85%: Weighted 3D Flip + Right -> Left Glide + Scale
      tl.to(
        engine.choreo,
        {
          boardX: midBoardX,
          boardY: hero.boardY + 0.94,
          rotX: -0.56,
          rotY: hero.rotY + Math.PI * 1.18,
          rotZ: 0.14,
          boardScale: midBoardScale,
          keyIntensity: 3.1,
          rimIntensity: 2.6,
          duration: 0.35,
          ease: 'power2.in',
        },
        0.15
      ).to(
        engine.choreo,
        {
          boardX: arena.boardX,
          boardY: arena.boardY,
          rotX: arena.rotX,
          rotY: arena.rotY,
          rotZ: arena.rotZ,
          boardScale: arena.boardScale,
          keyIntensity: arena.keyIntensity,
          rimIntensity: arena.rimIntensity,
          duration: 0.35,
          ease: 'power2.out',
        },
        0.5
      );

      // Camera & frustum viewOffset transition across 10% -> 90%
      tl.to(
        engine.choreo,
        {
          camX: arena.camX,
          camY: arena.camY,
          camZ: arena.camZ,
          lookX: arena.lookX,
          lookY: arena.lookY,
          lookZ: arena.lookZ,
          duration: 0.8,
          ease: 'power2.inOut',
        },
        0.1
      ).to(
        engine.choreo,
        {
          viewOffsetXFrac: arena.viewOffsetXFrac,
          viewOffsetYFrac: arena.viewOffsetYFrac,
          duration: 0.56,
          ease: 'power2.inOut',
        },
        0.1
      );

      // 60% -> 100%: Glassmorphic Chess & Force Analytics Panel slides in
      const slideHorizontal = !compactLayout || viewportProfile.isLandscapeShort;
      tl.fromTo(
        '.analytics-panel',
        { x: slideHorizontal ? 64 : 0, y: slideHorizontal ? 0 : 48, opacity: 0 },
        { x: 0, y: 0, opacity: 1, duration: 0.38, ease: 'power3.out' },
        0.6
      ).fromTo(
        '.panel-stagger',
        { y: 14, opacity: 0 },
        { y: 0, opacity: 1, stagger: 0.032, duration: 0.25, ease: 'power2.out' },
        0.68
      );

      // 90% -> 100%: Slingshot prompt pill fades in
      tl.fromTo(
        '.arena-cue-bar',
        { y: 14, opacity: 0 },
        { y: 0, opacity: 1, duration: 0.1 },
        0.9
      );
    }, rootRef);

    return () => ctx.revert();
  }, [compactLayout, layoutModeKey, reducedMotion, viewportProfile.isLandscapeShort]);

  const smoothScrollToProgress = useCallback(
    (targetProgress) => {
      const track = document.querySelector('.scroll-story-track');
      if (!track) return;
      const st = scrollTriggerRef.current;
      const maxScroll = st ? st.end : Math.max(track.scrollHeight - window.innerHeight, 0);
      const startScroll = st ? st.start : 0;
      const destY = Math.round(startScroll + (maxScroll - startScroll) * targetProgress);

      const proxy = { y: window.scrollY };
      gsap.to(proxy, {
        y: destY,
        duration: reducedMotion ? 0.25 : 1.35,
        ease: 'power3.inOut',
        onUpdate: () => window.scrollTo(0, proxy.y),
      });
    },
    [reducedMotion]
  );

  const handleEnterArena = useCallback(() => {
    soundEngine.ensureContext();
    smoothScrollToProgress(1);
  }, [soundEngine, smoothScrollToProgress]);

  const handleJumpTo = useCallback(
    (dest) => {
      smoothScrollToProgress(dest === 'hero' ? 0 : 1);
    },
    [smoothScrollToProgress]
  );

  const handleToggleMute = useCallback(() => {
    setMuted(soundEngine.toggleMute());
  }, [soundEngine]);

  const handleRemovePopup = useCallback((id) => {
    setPopups((prev) => prev.filter((p) => p.id !== id));
  }, []);

  const handleToggleTotalAngry = useCallback(() => {
    const engine = engineRef.current;
    if (!engine || engine.isRestoring || promotionPending) return;

    if (engine.gameMode !== 'TOTAL_ANGRY') {
      savedMatchRef.current = engine.captureMatchSnapshot();
      engine.enterTotalAngry(savedMatchRef.current);
    } else {
      const snap = savedMatchRef.current;
      engine.exitTotalAngry(snap);
      savedMatchRef.current = null;
    }
  }, [promotionPending]);

  const handleResetChaos = useCallback(() => {
    const engine = engineRef.current;
    if (!engine || engine.gameMode !== 'TOTAL_ANGRY') return;
    engine.resetChaos(savedMatchRef.current);
  }, []);

  return (
    <div ref={rootRef}>
      <Navbar
        scrolled={navScrolled}
        arenaActive={arenaActive}
        sidePanelVisible={sidePanelVisible}
        muted={muted}
        onToggleMute={handleToggleMute}
        onToggleSidePanel={handleToggleSidePanel}
        onOpenInfo={setInfoModal}
        onJumpTo={handleJumpTo}
      />

      <main className="scroll-story-track">
        <div className="pinned-stage">
          <div
            ref={canvasHostRef}
            className={`webgl-stage ${arenaActive ? 'arena-interactive' : ''}`}
            aria-label="Interactive 32-Piece 3D Slingshot Chessboard"
          />

          <div className="studio-vignette" aria-hidden="true" />

          <HeroSection
            onEnterArena={handleEnterArena}
            onHeroZoomIn={() => engineRef.current?.zoomView(0.84)}
            onHeroZoomOut={() => engineRef.current?.zoomView(1.18)}
            onHeroReset={() => engineRef.current?.resetHeroView()}
            arenaActive={arenaActive}
            reducedMotion={reducedMotion}
          />

          <div
            className="arena-cue-bar"
            style={{ visibility: arenaActive ? 'visible' : 'hidden' }}
          >
            {match.isTotalAngry ? (
              <div className="arena-hint-pill angry-pill">
                <span className="angry-flame-dot" />
                <span>TOTAL ANGRY ACTIVE — MATCH PAUSED</span>
              </div>
            ) : (
              !hasMovedOnce && (
                <div className="arena-hint-pill">
                  <span className="arena-hint-dot" />
                  <span>
                    {isDraggingPiece
                      ? 'Aim & Release on Legal Square'
                      : 'Pull Any White Piece Backward to Move'}
                  </span>
                </div>
              )
            )}
            <div className="camera-state-badge">{cameraState.replace(/_/g, ' ')}</div>
          </div>

          <div
            className={`analytics-dock-shell ${
              compactLayout && !viewportProfile.isLandscapeShort ? 'bottom-dock' : 'side-dock'
            } ${arenaActive && !sidePanelVisible ? 'hud-hidden' : ''}`}
            style={{ pointerEvents: arenaActive && sidePanelVisible ? 'auto' : 'none' }}
          >
            <AnalyticsPanel
              match={match}
              telemetry={telemetry}
              muted={muted}
              reducedMotion={reducedMotion}
              aimDifficulty={aimDifficulty}
              compactLayout={compactLayout}
              isLandscapeShort={viewportProfile.isLandscapeShort}
              onToggleSidePanel={handleToggleSidePanel}
              onSetGameMode={(m) => engineRef.current?.setGameMode(m)}
              onSetBotDifficulty={(d) => engineRef.current?.setBotDifficulty(d)}
              onSetAimDifficulty={handleSetAimDifficulty}
              onToggleTotalAngry={handleToggleTotalAngry}
              onResetChaos={handleResetChaos}
              onSetCameraPreset={(id) => engineRef.current?.setCameraPreset(id)}
              onToggleStrictMode={(v) => engineRef.current?.setStrictMode(v)}
              onToggleAutoFlip={(v) => engineRef.current?.setAutoFlip(v)}
              onUndoMove={() => engineRef.current?.undoMove()}
              onFlipBoard={() => engineRef.current?.toggleFlipBoard()}
              onResetGame={() => engineRef.current?.resetGame()}
              onToggleMute={handleToggleMute}
              onResetCamera={() => engineRef.current?.resetCamera()}
              onZoomView={(factor) => engineRef.current?.zoomView(factor)}
            />
          </div>

          {arenaActive && !sidePanelVisible && (
            <button
              type="button"
              className="restore-hud-btn"
              onClick={handleToggleSidePanel}
              title="Bring back controls panel (Key H)"
              aria-label="Show side controls panel"
            >
              <span aria-hidden="true">◨</span>
              <span>Show Controls</span>
            </button>
          )}
        </div>
      </main>

      {toast && (
        <div className="toast-banner" role="status">
          {toast.text}
        </div>
      )}

      {!assetsReady && !loadError && (
        <div className="asset-loader-badge" role="status">
          <span className="loader-dot" />
          <span>Preparing Angry Chess 3D Models…</span>
        </div>
      )}

      {loadError && (
        <div className="asset-loader-badge" role="alert">
          <span>3D Initialization Error: {loadError}</span>
        </div>
      )}

      <FloatingPopups popups={popups} onRemove={handleRemovePopup} />

      <InfoModal mode={infoModal} onClose={() => setInfoModal(null)} />

      <PromotionModal
        pending={promotionPending}
        onChoose={(pieceType) => engineRef.current?.completePromotion(pieceType)}
      />

      <VictoryModal
        result={gameOverResult}
        match={match}
        onPlayAgain={() => engineRef.current?.resetGame()}
        onClose={() => setGameOverResult(null)}
      />
    </div>
  );
}
