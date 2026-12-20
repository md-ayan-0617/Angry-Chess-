import React from 'react';

export function Navbar({
  scrolled,
  arenaActive,
  sidePanelVisible = true,
  muted,
  onToggleMute,
  onToggleSidePanel,
  onOpenInfo,
  onJumpTo,
}) {
  return (
    <header className={`top-nav ${scrolled ? 'scrolled' : ''}`}>
      <button
        type="button"
        className="nav-brand"
        onClick={() => onJumpTo('hero')}
        aria-label="Scroll to top showcase"
      >
        <div className="brand-crest" aria-hidden="true">
          ♔
        </div>
        <div className="brand-title">
          <span>ANGRY CHESS</span>
          <span>AAo goti feke</span>
        </div>
      </button>

      <nav className="nav-actions" aria-label="Primary navigation">
        <button type="button" className="nav-link" onClick={() => onOpenInfo('about')}>
          ABOUT
        </button>
        <button type="button" className="nav-link" onClick={() => onOpenInfo('rules')}>
          RULES
        </button>
        <button type="button" className="nav-link" onClick={() => onOpenInfo('controls')}>
          CONTROLS
        </button>
        <button
          type="button"
          className="nav-pill-btn"
          onClick={onToggleMute}
          aria-pressed={!muted}
        >
          {muted ? 'Audio Off' : 'Audio On'}
        </button>
        {arenaActive && (
          <>
            <button
              type="button"
              className={`nav-pill-btn nav-hud-btn ${!sidePanelVisible ? 'active' : ''}`}
              onClick={onToggleSidePanel}
              aria-pressed={!sidePanelVisible}
              title={sidePanelVisible ? 'Hide controls & center chessboard (H)' : 'Show controls panel (H)'}
            >
              {sidePanelVisible ? 'Full View' : 'Show HUD'}
            </button>
            <button type="button" className="nav-pill-btn" onClick={() => onJumpTo('hero')}>
              Showcase ↑
            </button>
          </>
        )}
      </nav>
    </header>
  );
}
