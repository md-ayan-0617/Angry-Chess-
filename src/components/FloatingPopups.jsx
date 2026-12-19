import React, { useEffect, useRef } from 'react';
import gsap from 'gsap';

function PopupItem({ popup, onDone }) {
  const elRef = useRef(null);

  useEffect(() => {
    const el = elRef.current;
    if (!el) return undefined;

    const ctx = gsap.context(() => {
      gsap.fromTo(
        el,
        { y: 8, scale: 0.72, opacity: 0 },
        {
          y: -58,
          scale: 1,
          opacity: 1,
          duration: 0.44,
          ease: 'back.out(1.7)',
          onComplete: () => {
            gsap.to(el, {
              y: -88,
              opacity: 0,
              duration: 0.52,
              delay: 0.4,
              ease: 'power2.in',
              onComplete: () => onDone(popup.id),
            });
          },
        }
      );
    }, el);

    return () => ctx.revert();
  }, [popup.id, onDone]);

  return (
    <div
      ref={elRef}
      className="floating-score-popup"
      style={{ left: `${popup.x}px`, top: `${popup.y}px` }}
    >
      <div className="floating-score-pts">{popup.title}</div>
      {popup.subtitle && <div className="floating-score-label">{popup.subtitle}</div>}
    </div>
  );
}

export function FloatingPopups({ popups, onRemove }) {
  return (
    <div className="floating-popups-layer" aria-live="polite">
      {popups.map((p) => (
        <PopupItem key={p.id} popup={p} onDone={onRemove} />
      ))}
    </div>
  );
}
