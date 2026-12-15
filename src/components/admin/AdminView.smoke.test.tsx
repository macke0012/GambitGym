import { describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { AnnouncementModal } from '../AnnouncementModal';
import AdminView from './AdminView';

vi.mock('../../lib/cloud-sync', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/cloud-sync')>();
  return {
    ...actual,
    isCloudConfigured: () => true,
    useCloudSession: () => null,
  };
});

describe('AdminView & AnnouncementModal smoke tests', () => {
  it('renders sign-in gate in AdminView when signed out', () => {
    const html = renderToString(
      <AdminView onNavigate={() => {}} onPreviewAnnouncement={() => {}} />,
    );
    expect(html).toContain('Admin Sign-In Required');
  });

  it('renders announcement modal with title, body, and CTA button', () => {
    const html = renderToString(
      <AnnouncementModal
        announcement={{
          id: 'a1',
          title: 'Welcome to GambitGym',
          body: 'Game Review is now live!',
          tone: 'feature',
          cta_label: 'Try Game Review',
          cta_view: 'games',
          active: true,
          created_at: '2026-12-15T00:00:00Z',
        }}
        onDismiss={() => {}}
        onAction={() => {}}
      />,
    );
    expect(html).toContain('Welcome to GambitGym');
    expect(html).toContain('Game Review is now live!');
    expect(html).toContain('Try Game Review');
  });
});
