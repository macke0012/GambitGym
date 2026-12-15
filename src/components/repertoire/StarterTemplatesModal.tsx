import { useEffect, type CSSProperties } from 'react';
import type { Color, Repertoire } from '../../types';
import { STARTER_TEMPLATES, instantiateStarterRepertoire } from '../../lib/starter-repertoires';
import './RepertoireView.css';
import { CloseIcon } from '../Icons';

export interface StarterTemplatesModalProps {
  onSelectTemplate: (rep: Repertoire) => void;
  onClose: () => void;
}

const MODAL_BODY_STYLE: CSSProperties = {
  maxHeight: '78vh',
  overflowY: 'auto',
  gap: 12,
};

const LIST_STYLE: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 10,
};

const CARD_STYLE: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 8,
  padding: '12px 14px',
  background: 'var(--surface-2)',
  border: '1px solid var(--border)',
  borderRadius: 'var(--radius)',
};

const CARD_HEADER_STYLE: CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 8,
};

const BADGES_STYLE: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 6,
  flexShrink: 0,
};

// ECO ranges sit on the scoreboard housing, like every code in the app.
const ECO_BADGE_STYLE: CSSProperties = {
  fontFamily: 'var(--cond)',
  fontSize: 13,
  fontWeight: 700,
  letterSpacing: '0.05em',
  padding: '3px 7px 2px',
  borderRadius: 3,
  background: 'var(--house)',
  color: 'var(--led)',
};

const CARD_FOOTER_STYLE: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 12,
  flexWrap: 'wrap',
};

function colorBadgeStyle(color: Color): CSSProperties {
  const isWhite = color === 'white';
  return {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 5,
    fontFamily: 'var(--cond)',
    fontSize: 13,
    fontWeight: 700,
    letterSpacing: '0.05em',
    textTransform: 'uppercase',
    padding: '3px 8px 2px',
    borderRadius: 3,
    border: '1px solid var(--house-line)',
    background: isWhite ? 'var(--bone)' : 'var(--house)',
    color: isWhite ? '#1c1a16' : 'var(--house-text)',
  };
}

export function StarterTemplatesModal({ onSelectTemplate, onClose }: StarterTemplatesModalProps) {
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        onClose();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  function handleAdd(templateId: string) {
    const rep = instantiateStarterRepertoire(templateId);
    if (!rep) return;
    onSelectTemplate(rep);
    onClose();
  }

  return (
    <div
      className="rep-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="starter-templates-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="rep-modal">
        <div className="rep-modal-head">
          <h2 id="starter-templates-title" className="rep-modal-title">
            Starter Repertoires
          </h2>
          <button type="button" className="rep-modal-close" onClick={onClose} aria-label="Close">
            <CloseIcon />
          </button>
        </div>

        <div className="rep-modal-body" style={MODAL_BODY_STYLE}>
          <p className="muted rep-modal-hint">
            Pick a curated opening repertoire with key variations and move notes to start training right away.
          </p>

          <div style={LIST_STYLE}>
            {STARTER_TEMPLATES.map((tpl) => (
              <div key={tpl.id} style={CARD_STYLE}>
                <div style={CARD_HEADER_STYLE}>
                  <strong style={{ fontSize: 14 }}>{tpl.name}</strong>
                  <div style={BADGES_STYLE}>
                    <span style={colorBadgeStyle(tpl.color)}>
                      {tpl.color === 'white' ? 'White' : 'Black'}
                    </span>
                    <span style={ECO_BADGE_STYLE}>
                      {tpl.ecoRange}
                    </span>
                  </div>
                </div>

                <div style={CARD_FOOTER_STYLE}>
                  <p className="muted" style={{ margin: 0, fontSize: 13, flex: '1 1 240px' }}>
                    {tpl.tagline}
                  </p>
                  <button
                    type="button"
                    className="primary rep-mini-btn"
                    onClick={() => handleAdd(tpl.id)}
                  >
                    Add repertoire
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="rep-modal-actions">
            <button type="button" onClick={onClose}>
              Cancel
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default StarterTemplatesModal;
