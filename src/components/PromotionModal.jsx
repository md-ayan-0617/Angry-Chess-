import React, { useEffect, useRef } from 'react';
import gsap from 'gsap';
import { PIECE_GLYPHS } from '../game/constants';

const OPTIONS = [
  { type: 'q', name: 'Queen' },
  { type: 'r', name: 'Rook' },
  { type: 'b', name: 'Bishop' },
  { type: 'n', name: 'Knight' },
];

export function PromotionModal({ pending, onChoose }) {
  const modalRef = useRef(null);

  useEffect(() => {
    if (!pending || !modalRef.current) return undefined;
    const ctx = gsap.context(() => {
      gsap.fromTo(
        modalRef.current,
        { y: 20, scale: 0.94, opacity: 0 },
        { y: 0, scale: 1, opacity: 1, duration: 0.28, ease: 'power3.out' }
      );
    }, modalRef);
    return () => ctx.revert();
  }, [pending]);

  if (!pending) return null;
  const colorKey = pending.color === 'b' ? 'b' : 'w';

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="promo-title">
      <div ref={modalRef} className="royal-modal" style={{ width: 'min(420px, 92vw)' }}>
        <div className="modal-header">
          <div>
            <div className="level-kicker">Pawn Promotion ({pending.to.toUpperCase()})</div>
            <h2 id="promo-title" className="modal-title">
              Select Royal Heir
            </h2>
          </div>
        </div>

        <div className="promotion-grid">
          {OPTIONS.map((opt) => (
            <button
              key={opt.type}
              type="button"
              className="promo-choice-btn"
              onClick={() => onChoose(opt.type)}
            >
              <span className="promo-glyph">{PIECE_GLYPHS[colorKey][opt.type]}</span>
              <span className="promo-name">{opt.name}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
