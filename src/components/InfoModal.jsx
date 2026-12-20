import React, { useEffect, useRef } from 'react';
import gsap from 'gsap';

const INFO_CONTENT = {
  about: {
    title: 'Angry Chess Craftsmanship',
    sections: [
      {
        heading: 'Blender-Authored Luxury Geometry',
        body: 'All 32 pieces and the 8×8 European walnut & maple board are loaded straight from our exported Blender GLBs with embedded PBR maps, lit in ACES Filmic studio reflections.',
      },
      {
        heading: 'Classic Court Aesthetics',
        body: 'Synthetic warm ivory paired with champagne gold inlays contrasts crisply against espresso walnut squares, ebonised dark lacquer pieces, and antique gold corner rosettes.',
      },
    ],
    specs: [
      { title: '608 × 608 mm', label: 'Calibrated Court (60 mm squares)' },
      { title: 'All 32 Pieces', label: 'Full Standard Opening Formation' },
      { title: 'chess.js Engine', label: '100% Legal Rules & Edge Cases' },
      { title: 'Rapier Knockback', label: 'Physical Captures Off the Board' },
    ],
  },
  rules: {
    title: 'Real Chess Rules & Capture Mechanics',
    sections: [
      {
        heading: 'Legal Moves Only',
        body: 'Every throw is validated against standard chess rules: pawns advance/capture diagonally, knights vault cleanly over blockers, bishops/rooks/queens require clear paths, and kings cannot remain in check.',
      },
      {
        heading: 'Special Moves & Strict Mode',
        body: 'Castling throws the King two squares while automatically arching the Rook across. Landing a pawn on the 8th/1st rank opens a royal promotion chooser. Enable Strict Mode if missed throws should forfeit your turn!',
      },
    ],
    specs: [
      { title: 'Green / Gold Ring', label: 'Legal Move Destination' },
      { title: 'Crimson Ring', label: 'Legal Capture (Knocks Enemy Off!)' },
      { title: 'Amber Warning', label: 'Overshoot, Short, or Illegal Move' },
      { title: 'King Pulse', label: 'Threatened King Highlight in Check' },
    ],
  },
  controls: {
    title: 'Slingshot Pull-to-Move Controls',
    sections: [
      {
        heading: 'Judge Force & Angle',
        body: 'Hover any legal piece on your side until its gold rim glows. Click or touch and drag backward opposite the square you want to reach — pulling farther adds throw distance across 1–10 squares. Drag empty space outside pieces to gently orbit and zoom.',
      },
      {
        heading: 'Blender-Style Camera Navigation',
        body: 'Drag empty space or middle-mouse drag to orbit 360° freely. Right-click drag or Shift+Drag (2-finger drag on touch) pans anywhere across the board. Pinch or scroll to zoom right up to fine piece carvings, and double-click a piece (or press .) to focus directly on it; double-click empty space to reset.',
      },
    ],
    specs: [
      { title: '~28% Pull', label: 'Roughly 3 Squares Forward' },
      { title: 'Orbit & Pan', label: 'Drag / Right-Drag / Shift+Drag' },
      { title: 'Dbl-Click / .', label: 'Focus Any Piece (Space Resets)' },
      { title: 'Pinch / Wheel', label: 'Smooth Macro Detail Zoom' },
    ],
  },
};

export function InfoModal({ mode, onClose }) {
  const cardRef = useRef(null);

  useEffect(() => {
    if (!mode || !cardRef.current) return undefined;
    const ctx = gsap.context(() => {
      gsap.fromTo(
        cardRef.current,
        { y: 24, scale: 0.96, opacity: 0 },
        { y: 0, scale: 1, opacity: 1, duration: 0.3, ease: 'power3.out' }
      );
    }, cardRef);
    return () => ctx.revert();
  }, [mode]);

  if (!mode || !INFO_CONTENT[mode]) return null;
  const content = INFO_CONTENT[mode];

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="info-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div ref={cardRef} className="royal-modal">
        <div className="modal-header">
          <h2 id="info-modal-title" className="modal-title">
            {content.title}
          </h2>
          <button type="button" className="modal-close" onClick={onClose} aria-label="Close modal">
            ✕
          </button>
        </div>

        <div className="modal-body">
          {content.sections.map((sec) => (
            <div key={sec.heading}>
              <h4>{sec.heading}</h4>
              <p>{sec.body}</p>
            </div>
          ))}

          <div className="spec-grid">
            {content.specs.map((sp) => (
              <div key={sp.title} className="spec-item">
                <strong>{sp.title}</strong>
                <span>{sp.label}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
