import React, { useEffect, useRef } from 'react';
import gsap from 'gsap';

export function VictoryModal({ result, match, onPlayAgain, onClose }) {
  const modalRef = useRef(null);

  useEffect(() => {
    if (!result || !modalRef.current) return undefined;
    const ctx = gsap.context(() => {
      gsap.fromTo(
        modalRef.current,
        { y: 28, scale: 0.92, opacity: 0 },
        { y: 0, scale: 1, opacity: 1, duration: 0.36, ease: 'power3.out' }
      );
    }, modalRef);
    return () => ctx.revert();
  }, [result]);

  if (!result) return null;

  const isMate = result.status === 'checkmate';

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="endgame-modal-title"
    >
      <div ref={modalRef} className="royal-modal">
        <div className="modal-header">
          <div>
            <div className="level-kicker">Match Concluded</div>
            <h2 id="endgame-modal-title" className="modal-title">
              {isMate ? `Checkmate — ${result.winner} Wins` : result.winner}
            </h2>
          </div>
          <button type="button" className="modal-close" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>

        <div className="modal-body">
          <div className="endgame-crown" aria-hidden="true">
            {isMate ? (result.winner === 'White' ? '♔' : '♚') : '⚖'}
          </div>

          <div className="breakdown-list">
            <div className="breakdown-row">
              <span>Outcome</span>
              <strong>{isMate ? `${result.winner} Victorious` : result.winner}</strong>
            </div>
            <div className="breakdown-row">
              <span>Total Plies Played</span>
              <strong>{result.moveCount} Moves</strong>
            </div>
            <div className="breakdown-row">
              <span>White Captures</span>
              <strong>{match.capturedByWhite.length} Pieces</strong>
            </div>
            <div className="breakdown-row">
              <span>Black Captures</span>
              <strong>{match.capturedByBlack.length} Pieces</strong>
            </div>
          </div>

          <div className="modal-footer-actions">
            <button type="button" className="action-btn" onClick={onClose}>
              Inspect Board
            </button>
            <button type="button" className="cta-primary" onClick={onPlayAgain}>
              Play Again
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
