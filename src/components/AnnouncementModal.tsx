import { useEffect } from 'react';
import type { Announcement, AnnouncementCtaView } from '../types';
import './AnnouncementModal.css';
import { ArrowRightIcon, CloseIcon } from './Icons';

export interface AnnouncementModalProps {
  announcement: Announcement | null;
  onDismiss: (id: string) => void;
  onAction: (id: string, view: AnnouncementCtaView) => void;
}

const TONE_LABEL: Record<Announcement['tone'], string> = {
  feature: 'New Update',
  info: 'Announcement',
  warning: 'Notice',
};

export function AnnouncementModal({ announcement, onDismiss, onAction }: AnnouncementModalProps) {
  useEffect(() => {
    if (!announcement) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onDismiss(announcement.id);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [announcement, onDismiss]);

  if (!announcement) return null;

  return (
    <div
      className="am-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="am-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onDismiss(announcement.id);
      }}
    >
      <div className={`am-card is-${announcement.tone}`}>
        <div className="am-top">
          <span className={`am-pill is-${announcement.tone}`}>{TONE_LABEL[announcement.tone]}</span>
          <button
            type="button"
            className="am-close"
            onClick={() => onDismiss(announcement.id)}
            aria-label="Close message"
          >
            <CloseIcon />
          </button>
        </div>

        <h2 id="am-title">{announcement.title}</h2>
        <p className="am-body">{announcement.body}</p>

        <div className="am-actions">
          {announcement.cta_view && (
            <button
              type="button"
              className="primary"
              onClick={() => onAction(announcement.id, announcement.cta_view!)}
            >
              {announcement.cta_label || 'Check it out'} <ArrowRightIcon />
            </button>
          )}
          <button
            type="button"
            className={announcement.cta_view ? '' : 'primary'}
            onClick={() => onDismiss(announcement.id)}
          >
            Got it
          </button>
        </div>
      </div>
    </div>
  );
}
