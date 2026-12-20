import React, { useRef } from 'react';
import { useMagneticButton } from '../hooks/useMagneticButton';

export function HeroSection({
  onEnterArena,
  onHeroZoomIn,
  onHeroZoomOut,
  onHeroReset,
  arenaActive,
  reducedMotion,
}) {
  const ctaRef = useRef(null);
  useMagneticButton(ctaRef, reducedMotion, 0.28);

  return (
    <section
      className="hero-layer"
      aria-label="Hero showcase"
      style={{ visibility: arenaActive ? 'hidden' : 'visible' }}
    >
      <div
        className="hero-content"
        style={{ pointerEvents: arenaActive ? 'none' : 'auto' }}
      >
        <div className="hero-eyebrow hero-stagger">Royal Slingshot Edition</div>

        <h1 className="hero-headline">
          <span className="hero-line-mask">
            <span className="hero-line-inner">Angry Chess</span>
          </span>
          <span className="hero-line-mask">
            <span className="hero-line-inner">
              <span className="accent-word">AAo goti feke</span>
            </span>
          </span>
        </h1>

        <p className="hero-tagline hero-stagger">
          Full legal chess rules with a tactile kinetic twist — grab any piece, draw it
          back like a slingshot, judge distance by pull strength, and launch across the
          hand-finished walnut court.
        </p>

        <div className="hero-cta-row hero-stagger">
          <button
            ref={ctaRef}
            type="button"
            className="cta-primary"
            onClick={onEnterArena}
          >
            <span>PLAY CHESS</span>
            <span className="cta-arrow" aria-hidden="true">
              ↓
            </span>
          </button>
        </div>

        <div className="hero-meta-stats hero-stagger">
          <div className="hero-stat">
            <strong>32 Pieces</strong>
            <span>Authentic Blender GLBs</span>
          </div>
          <div className="hero-stat">
            <strong>Full Rules</strong>
            <span>Castles · En Passant · Mate</span>
          </div>
          <div className="hero-stat">
            <strong>2P &amp; AI</strong>
            <span>True Ballistic Aim</span>
          </div>
        </div>
      </div>

      <div className="scroll-indicator" aria-hidden="true">
        <span>SCROLL TO PLAY</span>
        <span className="scroll-arrow-bob">↓</span>
      </div>

      {/* Subtle Bottom-Right Hero 3D Showcase Orbit/Zoom HUD */}
      <div
        className="hero-orbit-hud"
        style={{ pointerEvents: arenaActive ? 'none' : 'auto' }}
      >
        <div className="hero-orbit-hint">
          Drag to orbit · Right/Shift+Drag to pan · Pinch or +/− to zoom
        </div>
        <div className="hero-orbit-controls" role="group" aria-label="Hero 3D view controls">
          <button
            type="button"
            className="hero-zoom-btn"
            onClick={onHeroZoomOut}
            aria-label="Zoom out 3D chessboard"
            title="Zoom Out (or Pinch / Ctrl+Scroll)"
          >
            −
          </button>
          <button
            type="button"
            className="hero-zoom-btn"
            onClick={onHeroZoomIn}
            aria-label="Zoom in 3D chessboard"
            title="Zoom In (or Pinch / Ctrl+Scroll)"
          >
            +
          </button>
          <button
            type="button"
            className="hero-zoom-reset-btn"
            onClick={onHeroReset}
            aria-label="Reset Hero 3D view"
            title="Reset Hero 360° Showcase View"
          >
            Reset
          </button>
        </div>
      </div>
    </section>
  );
}
