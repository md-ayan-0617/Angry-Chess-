import React, { useEffect, useMemo, useRef, useState } from 'react';
import gsap from 'gsap';
import { Flip } from 'gsap/Flip';
import { CAMERA_PRESETS, PIECE_GLYPHS } from '../game/constants';
import { DIFFICULTY_PRESETS } from '../game/chessAI';

const DIFFICULTIES = [
  DIFFICULTY_PRESETS.easy,
  DIFFICULTY_PRESETS.medium,
  DIFFICULTY_PRESETS.hard,
];

export function AnalyticsPanel({
  match,
  telemetry,
  muted,
  reducedMotion,
  aimDifficulty = 'EASY',
  compactLayout = false,
  isLandscapeShort = false,
  onToggleSidePanel,
  onSetGameMode,
  onSetBotDifficulty,
  onSetAimDifficulty,
  onToggleTotalAngry,
  onResetChaos,
  onSetCameraPreset,
  onToggleStrictMode,
  onToggleAutoFlip,
  onUndoMove,
  onFlipBoard,
  onResetGame,
  onToggleMute,
  onResetCamera,
  onZoomView,
}) {
  const panelRef = useRef(null);
  const angryBtnRef = useRef(null);
  const powerDisplayRef = useRef(null);
  const powerTweenObj = useRef({ val: 0 });
  const historyListRef = useRef(null);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const isWhiteTurn = match.turn === 'w';
  const isAngry = Boolean(match.isTotalAngry);

  const movePairs = useMemo(() => {
    const pairs = [];
    for (let i = 0; i < match.history.length; i += 2) {
      pairs.push({
        num: Math.floor(i / 2) + 1,
        white: match.history[i],
        black: match.history[i + 1] || '',
      });
    }
    return pairs;
  }, [match.history]);

  // Subtle GSAP rage-shake micro-interaction when turning TOTAL ANGRY ON
  useEffect(() => {
    if (!isAngry || reducedMotion || !angryBtnRef.current) return undefined;
    const ctx = gsap.context(() => {
      gsap.fromTo(
        angryBtnRef.current,
        { x: -4, rotation: -1.6, scale: 1.04 },
        {
          x: 0,
          rotation: 0,
          scale: 1,
          duration: 0.42,
          ease: 'elastic.out(1.2, 0.35)',
        }
      );
    }, angryBtnRef);
    return () => ctx.revert();
  }, [isAngry, reducedMotion]);

  // Animated numeric tween for Pull Force percentage
  useEffect(() => {
    if (!powerDisplayRef.current) return undefined;
    const ctx = gsap.context(() => {
      gsap.to(powerTweenObj.current, {
        val: telemetry.powerPct,
        duration: 0.14,
        ease: 'power2.out',
        onUpdate: () => {
          if (powerDisplayRef.current) {
            powerDisplayRef.current.textContent = `${Math.round(powerTweenObj.current.val)}%`;
          }
        },
      });
    }, panelRef);
    return () => ctx.revert();
  }, [telemetry.powerPct]);

  useEffect(() => {
    if (historyListRef.current) {
      historyListRef.current.scrollTop = historyListRef.current.scrollHeight;
    }
  }, [movePairs.length, match.history.length]);

  const statusClass =
    telemetry.status === 'legal'
      ? 'status-legal'
      : telemetry.status === 'capture'
        ? 'status-capture'
        : telemetry.status === 'rage'
          ? 'status-rage'
          : telemetry.status === 'hard'
            ? 'status-hard'
            : telemetry.status === 'illegal'
              ? 'status-illegal'
              : '';

  const currentAimDifficulty = (match.aimDifficulty || aimDifficulty) === 'HARD' ? 'HARD' : 'EASY';

  const advText =
    match.materialAdvantage > 0
      ? `White +${match.materialAdvantage}`
      : match.materialAdvantage < 0
        ? `Black +${Math.abs(match.materialAdvantage)}`
        : 'Even';

  const handleModeSwitch = (mode) => {
    if (isAngry) return;
    const state = Flip.getState('.mode-seg-btn');
    onSetGameMode(mode);
    requestAnimationFrame(() => {
      Flip.from(state, { duration: 0.22, ease: 'power2.out' });
    });
  };

  const sheetClass = compactLayout
    ? `mobile-sheet ${drawerOpen ? 'sheet-open' : 'sheet-collapsed'} ${
        isLandscapeShort ? 'landscape-sheet' : ''
      }`
    : '';

  return (
    <aside
      ref={panelRef}
      className={`analytics-panel ${isAngry ? 'angry-mode' : ''} ${sheetClass}`}
      aria-label="Live Chess and Slingshot Telemetry"
    >
      {/* Top Visibility Bar to hide side HUD for full-screen centered chess */}
      <div className="panel-visibility-bar panel-stagger">
        <span className="panel-hud-label">
          {compactLayout ? 'Controls' : 'Arena HUD'}
        </span>
        <button
          type="button"
          className="hide-hud-btn"
          onClick={onToggleSidePanel}
          title="Hide panel & center chessboard for full view (H)"
        >
          <span>Full View</span>
          <span aria-hidden="true">⇥</span>
        </button>
      </div>

      {/* Prominent TOTAL ANGRY Rage Toggle + Aim Difficulty Toggle + Mobile Drawer Bar */}
      <div className="angry-toggle-wrap panel-stagger">
        <div className="angry-dock-row">
          <button
            ref={angryBtnRef}
            type="button"
            className={`total-angry-btn ${isAngry ? 'active' : ''}`}
            onClick={onToggleTotalAngry}
            aria-pressed={isAngry}
            title={isAngry ? 'Turn OFF TOTAL ANGRY and restore saved match' : 'Turn ON TOTAL ANGRY free-throw chaos mode'}
          >
            <span className="angry-btn-left">
              <span className="angry-flame-dot" aria-hidden="true" />
              <span>TOTAL ANGRY</span>
            </span>
            <span className="angry-state-pill">{isAngry ? 'ON' : 'OFF'}</span>
          </button>

          <div className="aim-diff-segmented" role="group" aria-label="Aim Difficulty">
            <button
              type="button"
              className={`aim-diff-btn ${currentAimDifficulty === 'EASY' ? 'active easy' : ''}`}
              onClick={() => onSetAimDifficulty?.('EASY')}
              aria-pressed={currentAimDifficulty === 'EASY'}
              title="EASY: Show predicted trajectory arc and landing square"
            >
              EASY
            </button>
            <button
              type="button"
              className={`aim-diff-btn ${currentAimDifficulty === 'HARD' ? 'active hard' : ''}`}
              onClick={() => onSetAimDifficulty?.('HARD')}
              aria-pressed={currentAimDifficulty === 'HARD'}
              title="HARD: Hide trajectory and landing preview — rely on pull feel"
            >
              HARD
            </button>
          </div>

          {compactLayout && (
            <button
              type="button"
              className={`drawer-toggle-btn ${drawerOpen ? 'open' : ''}`}
              onClick={() => setDrawerOpen((v) => !v)}
              aria-expanded={drawerOpen}
            >
              <span className="drawer-turn-badge">
                {isAngry
                  ? 'PAUSED'
                  : match.gameOver
                    ? 'END'
                    : `${isWhiteTurn ? '♔ W' : '♚ B'}${
                        (match.invalidMoveCount || 0) > 0
                          ? ` · S${match.invalidMoveCount >= 2 ? '2+' : '1'}`
                          : ''
                      }`}
              </span>
              <span className="drawer-arrow-label">
                {drawerOpen ? 'Hide ▾' : 'Panel ▴'}
              </span>
            </button>
          )}
        </div>

        {isAngry && (
          <div className="total-angry-paused-banner" role="status">
            <span>TOTAL ANGRY ACTIVE — MATCH PAUSED</span>
            <button type="button" className="reset-chaos-btn" onClick={onResetChaos}>
              RESET CHAOS
            </button>
          </div>
        )}
      </div>

      <div className="analytics-panel-body">

      {/* Turn Indicator (shows Paused/Chaos when Total Angry is active) */}
      <div className="turn-header-card panel-stagger">
        <div className="turn-identity">
          <div className={`turn-crest ${isAngry ? 'rage' : isWhiteTurn ? 'white' : 'black'}`} aria-hidden="true">
            {isAngry ? '🔥' : isWhiteTurn ? '♔' : '♚'}
          </div>
          <div>
            <div className="metric-label">{isAngry ? 'Sandbox Physics' : 'Active Turn'}</div>
            <div className="turn-title">
              {isAngry
                ? 'Free Throw Chaos'
                : match.gameOver
                  ? 'Game Over'
                  : isWhiteTurn
                    ? 'White to Move'
                    : match.gameMode === 'ai'
                      ? 'Black Bot Turn'
                      : 'Black to Move'}
            </div>
          </div>
        </div>
        <div className="turn-status-stack">
          <div
            className={`match-status-pill ${
              isAngry || match.inCheck || match.status === 'CHECKMATE' ? 'alert' : ''
            }`}
          >
            {isAngry ? 'NO RULES' : match.status}
          </div>
          {!isAngry && (
            <div
              className={`strike-count-pill ${
                (match.invalidMoveCount || 0) >= 2
                  ? 'auto'
                  : (match.invalidMoveCount || 0) === 1
                    ? 'warn'
                    : ''
              }`}
              title="1st invalid throw forgiven; from 2nd+ invalid throw onward piece clamps/auto-moves cleanly"
            >
              {(match.invalidMoveCount || 0) === 0
                ? 'Miss 0 · 1 Free'
                : match.invalidMoveCount === 1
                  ? 'Miss 1 · Grace Used'
                  : `Miss ${match.invalidMoveCount} · Auto-Move`}
            </div>
          )}
        </div>
      </div>

      {/* Chaos Counters while Total Angry is ON */}
      {isAngry && (
        <div className="chaos-stats-row">
          <div className="chaos-stat-box">
            <span className="metric-label">Rage Throws</span>
            <strong>{match.chaosShotCount || 0}</strong>
          </div>
          <div className="chaos-stat-box">
            <span className="metric-label">Toppled Pieces</span>
            <strong>{match.chaosKnockdowns || 0}</strong>
          </div>
        </div>
      )}

      {/* Standard Chess Mode Switcher & Toggles (locked smoothly while Total Angry pauses match) */}
      {!isAngry && (
        <div className="mode-bar panel-stagger">
          <div className="mode-segmented" role="group" aria-label="Game mode">
            <button
              type="button"
              className={`mode-seg-btn ${match.gameMode === '2p' ? 'active' : ''}`}
              onClick={() => handleModeSwitch('2p')}
            >
              2 Player Local
            </button>
            <button
              type="button"
              className={`mode-seg-btn ${match.gameMode === 'ai' ? 'active' : ''}`}
              onClick={() => handleModeSwitch('ai')}
            >
              Vs AI Bot
            </button>
          </div>
          <div className="toggle-chips">
            <button
              type="button"
              className={`toggle-chip ${match.strictMode ? 'active' : ''}`}
              onClick={() => onToggleStrictMode(!match.strictMode)}
              title="If enabled, illegal or overshot throws forfeit your turn"
            >
              Strict {match.strictMode ? 'On' : 'Off'}
            </button>
            {match.gameMode === '2p' && (
              <button
                type="button"
                className={`toggle-chip ${match.autoFlip ? 'active' : ''}`}
                onClick={() => onToggleAutoFlip(!match.autoFlip)}
                title="Automatically rotate board after each turn"
              >
                Auto-Flip
              </button>
            )}
          </div>
        </div>
      )}

      {/* Opponent AI Difficulty Selector + Thinking Indicator */}
      {!isAngry && match.gameMode === 'ai' && (
        <div className="ai-controls-card">
          <div className="stat-row-header">
            <span className="metric-label">AI Difficulty</span>
            <span className="engine-tag">{match.aiEngineLabel}</span>
          </div>
          <div className="difficulty-row" role="group" aria-label="AI Difficulty">
            {DIFFICULTIES.map((diff) => (
              <button
                key={diff.id}
                type="button"
                className={`diff-btn ${match.botDifficulty === diff.id ? 'active' : ''}`}
                onClick={() => onSetBotDifficulty(diff.id)}
              >
                <strong>{diff.label}</strong>
                <span>{diff.eloLabel}</span>
              </button>
            ))}
          </div>
          {match.botThinking && (
            <div className="bot-thinking-bar" role="status">
              <span className="loader-dot" />
              <span>Bot is thinking…</span>
            </div>
          )}
        </div>
      )}

      {/* Live Pull Telemetry Card */}
      <div className="stat-card telemetry-card panel-stagger">
        <div className="stat-row-header">
          <span className="metric-label">Selected Piece</span>
          <span className="selected-piece-val">{telemetry.selectedLabel}</span>
        </div>

        <div className="telemetry-grid three-col">
          <div className="telemetry-box">
            <div className="metric-label">Pull Force</div>
            <div ref={powerDisplayRef} className="telemetry-value">
              0%
            </div>
            <div className="telemetry-bar">
              <div className="telemetry-bar-fill" style={{ width: `${telemetry.powerPct}%` }} />
            </div>
          </div>

          <div className="telemetry-box">
            <div className="metric-label">Distance</div>
            <div className="telemetry-value">
              {telemetry.distanceSquares == null ? 'BLIND' : `${telemetry.distanceSquares} sq`}
            </div>
            <div className="telemetry-sub">
              {telemetry.distanceSquares == null ? 'Feel Tension' : 'Target Range'}
            </div>
          </div>

          <div className={`telemetry-box ${statusClass}`}>
            <div className="metric-label">Landing</div>
            <div className="telemetry-value">
              {telemetry.landingSquare ? String(telemetry.landingSquare).toUpperCase() : 'OUT'}
            </div>
            <div className="telemetry-sub">
              {telemetry.status === 'legal'
                ? 'Legal'
                : telemetry.status === 'capture'
                  ? 'Capture'
                  : telemetry.status === 'rage'
                    ? 'Smash'
                    : telemetry.status === 'hard'
                      ? 'Blind Aim'
                      : telemetry.status === 'illegal'
                        ? 'Illegal'
                        : 'Ready'}
            </div>
          </div>
        </div>

        {telemetry.reason && (
          <div className={`pull-feedback-line ${statusClass}`}>{telemetry.reason}</div>
        )}
      </div>

      {/* 5-View Camera Selector (Keys 1–5 + Zoom & Reset View) */}
      <div className="stat-card camera-card panel-stagger">
        <div className="stat-row-header">
          <span className="metric-label">Camera Views (Keys 1–5)</span>
          <div className="cam-mini-actions">
            <button
              type="button"
              className="mini-icon-btn"
              onClick={() => onZoomView(0.84)}
              title="Zoom In (or Pinch / Alt+Scroll)"
              aria-label="Zoom in camera"
            >
              +
            </button>
            <button
              type="button"
              className="mini-icon-btn"
              onClick={() => onZoomView(1.18)}
              title="Zoom Out (or Pinch / Alt+Scroll)"
              aria-label="Zoom out camera"
            >
              −
            </button>
            <button type="button" className="mini-reset-btn" onClick={onResetCamera}>
              Reset View
            </button>
          </div>
        </div>
        <div className="camera-presets-grid" role="group" aria-label="Camera views">
          {CAMERA_PRESETS.map((cam) => {
            const active = (match.cameraPreset || 1) === cam.id;
            return (
              <button
                key={cam.id}
                type="button"
                className={`cam-preset-btn ${active ? 'active' : ''}`}
                onClick={() => onSetCameraPreset(cam.id)}
                title={`${cam.name} — ${cam.desc} (Key ${cam.key})`}
              >
                <span className="cam-key">{cam.key}</span>
                <span className="cam-name">{cam.name}</span>
              </button>
            );
          })}
        </div>
        <div className="camera-desc-line">
          {CAMERA_PRESETS.find((c) => c.id === (match.cameraPreset || 1))?.desc}
        </div>
      </div>

      {/* Captured Pieces & Material Balance */}
      {!isAngry && (
        <div className="stat-card panel-stagger">
          <div className="stat-row-header">
            <span className="metric-label">Captured Tray</span>
            <span className="adv-badge">{advText}</span>
          </div>
          <div className="captures-rows">
            <div className="capture-row">
              <span className="capture-side">W</span>
              <span className="capture-glyphs">
                {match.capturedByWhite.length
                  ? match.capturedByWhite.map((t, i) => (
                      <span key={`wb_${i}`}>{PIECE_GLYPHS.b[t]}</span>
                    ))
                  : '—'}
              </span>
            </div>
            <div className="capture-row">
              <span className="capture-side">B</span>
              <span className="capture-glyphs">
                {match.capturedByBlack.length
                  ? match.capturedByBlack.map((t, i) => (
                      <span key={`bw_${i}`}>{PIECE_GLYPHS.w[t]}</span>
                    ))
                  : '—'}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Move History Log */}
      {!isAngry && (
        <div className="stat-card history-card panel-stagger">
          <div className="stat-row-header">
            <span className="metric-label">Move Log</span>
            <span className="telemetry-sub">{match.history.length} Plies</span>
          </div>
          <div ref={historyListRef} className="move-history-scroll">
            {movePairs.length === 0 ? (
              <div className="history-empty">Grab any White piece &amp; pull back to open…</div>
            ) : (
              movePairs.map((row) => (
                <div key={row.num} className="move-row">
                  <span className="move-num">{row.num}.</span>
                  <span className="move-san">{row.white}</span>
                  <span className="move-san">{row.black}</span>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Action Controls */}
      <div className="panel-actions-grid panel-stagger">
        <button
          type="button"
          className="action-btn"
          onClick={onUndoMove}
          disabled={isAngry || match.history.length === 0}
        >
          Undo Move
        </button>
        <button type="button" className="action-btn" onClick={onFlipBoard}>
          Flip Board
        </button>
        <button
          type="button"
          className="action-btn"
          onClick={onResetGame}
          disabled={isAngry}
        >
          Reset Game
        </button>
        <button type="button" className="action-btn" onClick={onResetCamera}>
          Reset View
        </button>
        <button type="button" className="action-btn wide" onClick={onToggleMute}>
          {muted ? 'Unmute Audio' : 'Mute Audio'}
        </button>
      </div>
      </div>
    </aside>
  );
}
