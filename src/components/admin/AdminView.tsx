import { useEffect, useState, type FormEvent } from 'react';
import type {
  AdminStats,
  Announcement,
  AnnouncementCtaView,
  AnnouncementTone,
} from '../../types';
import {
  checkIsAdmin,
  createAnnouncement,
  deleteAnnouncement,
  fetchAdminStats,
  fetchAllAnnouncementsAdmin,
  updateAnnouncement,
} from '../../lib/admin';
import { isCloudConfigured, useCloudSession } from '../../lib/cloud-sync';
import './AdminView.css';

export interface AdminViewProps {
  onNavigate: (view: AnnouncementCtaView) => void;
  onPreviewAnnouncement: (announcement: Announcement) => void;
}

const FEATURE_LABELS: Record<string, string> = {
  game_review: 'Game Review runs',
  pgn_review: 'Pasted PGN games',
  my_games: 'My Games visits',
  review_srs: 'SRS Review visits',
  engine: 'Engine Lab visits',
  variations: 'Variation Trainer drills',
  repertoire_build: 'Repertoire auto-builds',
};

function ActivityChart({ data }: { data: AdminStats['dailyActivity'] }) {
  if (data.length === 0) return null;
  const maxVal = Math.max(
    1,
    ...data.map((d) => Math.max(d.uniqueVisitors, d.practiceSessions)),
  );
  const barWidth = 100 / data.length;

  return (
    <div className="adm-chart-wrap">
      <div className="adm-chart-legend">
        <span>
          <span className="adm-dot is-vis" /> Unique anonymous visitors
        </span>
        <span>
          <span className="adm-dot is-prac" /> Openings practiced
        </span>
      </div>
      <div className="adm-bars" role="img" aria-label="Daily anonymous activity chart">
        {data.map((d) => {
          const visPct = Math.round((d.uniqueVisitors / maxVal) * 100);
          const pracPct = Math.round((d.practiceSessions / maxVal) * 100);
          return (
            <div
              key={d.day}
              className="adm-bar-group"
              style={{ width: `${barWidth}%` }}
              title={`${d.day}: ${d.uniqueVisitors} unique visitors · ${d.practiceSessions} openings practiced`}
            >
              <div className="adm-bar-pair">
                <div className="adm-bar is-vis" style={{ height: `${visPct}%` }} />
                <div className="adm-bar is-prac" style={{ height: `${pracPct}%` }} />
              </div>
              <span className="adm-bar-day mono">{d.day.slice(5)}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default function AdminView({ onNavigate, onPreviewAnnouncement }: AdminViewProps) {
  const session = useCloudSession();
  const cloudEnabled = isCloudConfigured();

  const [days, setDays] = useState(30);
  const [refreshTick, setRefreshTick] = useState(0);
  const [verifiedAdmin, setVerifiedAdmin] = useState<boolean | null>(null);
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [tone, setTone] = useState<AnnouncementTone>('feature');
  const [ctaLabel, setCtaLabel] = useState('');
  const [ctaView, setCtaView] = useState<AnnouncementCtaView | ''>('');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!cloudEnabled || !session) return;
    let cancelled = false;
    (async () => {
      try {
        const isAdm = await checkIsAdmin();
        if (cancelled) return;
        setVerifiedAdmin(isAdm);
        if (!isAdm) {
          setLoading(false);
          return;
        }
        setLoading(true);
        setError(null);
        const [st, anns] = await Promise.all([
          fetchAdminStats(days),
          fetchAllAnnouncementsAdmin(),
        ]);
        if (cancelled) return;
        setStats(st);
        setAnnouncements(anns);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [cloudEnabled, session, days, refreshTick]);

  const triggerRefresh = () => setRefreshTick((n) => n + 1);

  async function handlePublish(e: FormEvent) {
    e.preventDefault();
    if (!title.trim() || !body.trim()) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const created = await createAnnouncement({
        title,
        body,
        tone,
        ctaLabel: ctaLabel.trim() || undefined,
        ctaView: ctaView || null,
        active: true,
      });
      setAnnouncements((prev) => [created, ...prev]);
      setTitle('');
      setBody('');
      setCtaLabel('');
      setCtaView('');
      setNotice('Announcement published — visitors will see the modal next time they enter.');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleActive(item: Announcement) {
    setError(null);
    try {
      const updated = await updateAnnouncement(item.id, { active: !item.active });
      setAnnouncements((prev) => prev.map((a) => (a.id === item.id ? updated : a)));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleDelete(item: Announcement) {
    setError(null);
    try {
      await deleteAnnouncement(item.id);
      setAnnouncements((prev) => prev.filter((a) => a.id !== item.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  if (!cloudEnabled) {
    return (
      <div className="adm">
        <div className="adm-gate">
          <h2>Admin unavailable</h2>
          <p className="muted">Configure Supabase env variables to enable Admin stats &amp; announcements.</p>
          <button type="button" onClick={() => onNavigate('home')}>
            Back to Home
          </button>
        </div>
      </div>
    );
  }

  if (!session) {
    return (
      <div className="adm">
        <div className="adm-gate">
          <h2>Admin Sign-In Required</h2>
          <p className="muted">
            Sign in via <strong>Save / Sync</strong> in the top-right header with your admin account to view anonymous aggregate stats and manage welcome modals.
          </p>
          <button type="button" onClick={() => onNavigate('home')}>
            Back to Home
          </button>
        </div>
      </div>
    );
  }

  if (verifiedAdmin === false) {
    return (
      <div className="adm">
        <div className="adm-gate">
          <h2>Admin Access Required</h2>
          <p className="muted">
            Your signed-in account isn’t listed in <code>public.admins</code> yet. Add your user ID once in the Supabase SQL Editor to grant yourself admin access:
          </p>
          <pre className="adm-sql mono">
            {`insert into public.admins (user_id)\nvalues ('${session.user.id}')\non conflict do nothing;`}
          </pre>
          <div className="adm-gate-actions">
            <button type="button" className="primary" onClick={triggerRefresh}>
              Re-check access
            </button>
            <button type="button" onClick={() => onNavigate('home')}>
              Back to Home
            </button>
          </div>
        </div>
      </div>
    );
  }

  const totalColor = stats ? stats.colorSplit.white + stats.colorSplit.black : 0;
  const whitePct = totalColor > 0 && stats ? Math.round((stats.colorSplit.white / totalColor) * 100) : 50;

  return (
    <div className="adm">
      <div className="adm-header">
        <div>
          <div className="adm-eyebrow">Admin Dashboard · Privacy-First Anonymous Stats</div>
          <h1>Usage Pulse &amp; Welcome Modals</h1>
          <p className="muted">
            All traffic &amp; opening counters are 100% anonymous (random browser UUID, zero emails, IPs, or personal data).
          </p>
        </div>
        <div className="adm-window" role="group" aria-label="Time window">
          {[7, 30, 90].map((d) => (
            <button
              key={d}
              type="button"
              className={days === d ? 'active' : ''}
              onClick={() => setDays(d)}
            >
              {d}d
            </button>
          ))}
          <button type="button" onClick={triggerRefresh} disabled={loading}>
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
      </div>

      {error && <div className="adm-error">{error}</div>}
      {notice && <div className="adm-notice">{notice}</div>}

      {stats && (
        <>
          <div className="adm-kpi-grid">
            <div className="adm-kpi">
              <span className="muted">Unique users ({days}d / total)</span>
              <strong>
                {stats.uniqueVisitors30d.toLocaleString()}
                <small className="muted"> / {stats.uniqueVisitorsTotal.toLocaleString()}</small>
              </strong>
              <span className="adm-kpi-sub muted">
                {stats.uniqueVisitorsToday} today · {stats.uniqueVisitors7d} last 7d
              </span>
            </div>

            <div className="adm-kpi">
              <span className="muted">Openings practiced ({days}d)</span>
              <strong>{stats.totalPracticeSessions.toLocaleString()}</strong>
              <span className="adm-kpi-sub muted">
                White {whitePct}% · Black {100 - whitePct}%
              </span>
            </div>

            <div className="adm-kpi">
              <span className="muted">Game Reviews run ({days}d)</span>
              <strong>{stats.totalGameReviews.toLocaleString()}</strong>
              <span className="adm-kpi-sub muted">
                {stats.totalVisits.toLocaleString()} visits recorded
              </span>
            </div>

            <div className="adm-kpi">
              <span className="muted">Optional Cloud Accounts</span>
              <strong>{stats.totalCloudAccounts.toLocaleString()}</strong>
              <span className="adm-kpi-sub muted">
                {stats.totalSyncedRepertoires} repertoires · {stats.totalSyncedSrsCards} SRS cards
              </span>
            </div>
          </div>

          <section className="adm-panel">
            <h2>Daily Anonymous Activity</h2>
            <ActivityChart data={stats.dailyActivity} />
          </section>

          <div className="adm-two-col">
            <section className="adm-panel">
              <h2>Most Practiced Openings</h2>
              {stats.topOpenings.length === 0 ? (
                <p className="muted">
                  No opening drills logged yet — start any drill or variation session to see rankings appear here.
                </p>
              ) : (
                <ul className="adm-top-list">
                  {stats.topOpenings.map((op, i) => {
                    const maxOp = stats.topOpenings[0]?.count || 1;
                    const barPct = Math.max(6, Math.round((op.count / maxOp) * 100));
                    return (
                      <li key={`${op.eco}-${op.openingId}-${i}`} className="adm-top-row">
                        <div className="adm-top-head">
                          <span className="adm-rank mono">#{i + 1}</span>
                          {op.eco && <span className="adm-eco mono">{op.eco}</span>}
                          <span className="adm-op-name">{op.openingName}</span>
                          <strong className="mono">{op.count}</strong>
                        </div>
                        <div className="adm-top-bar">
                          <div className="adm-top-fill" style={{ width: `${barPct}%` }} />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <section className="adm-panel">
              <h2>Feature Activity Breakdown</h2>
              {stats.featureCounts.length === 0 ? (
                <p className="muted">Feature usage counters will populate as visitors use each section.</p>
              ) : (
                <ul className="adm-feat-list">
                  {stats.featureCounts.map((f) => (
                    <li key={f.feature} className="adm-feat-row">
                      <span>{FEATURE_LABELS[f.feature] ?? f.feature}</span>
                      <strong className="mono">{f.count}</strong>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </>
      )}

      <div className="adm-two-col">
        <section className="adm-panel">
          <h2>Publish Welcome Modal Message</h2>
          <p className="muted adm-panel-sub">
            Shown as a dismissible modal when visitors open GambitGym. Each active message appears once per browser.
          </p>
          <form className="adm-form" onSubmit={handlePublish}>
            <label>
              <span>Title</span>
              <input
                type="text"
                required
                maxLength={120}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. New: Full Game Review in My Games!"
              />
            </label>
            <label>
              <span>Message</span>
              <textarea
                required
                rows={4}
                maxLength={1500}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder="Explain what is new or invite feedback..."
              />
            </label>
            <div className="adm-form-row">
              <label>
                <span>Tone</span>
                <select value={tone} onChange={(e) => setTone(e.target.value as AnnouncementTone)}>
                  <option value="feature">Feature update</option>
                  <option value="info">Announcement</option>
                  <option value="warning">Notice</option>
                </select>
              </label>
              <label>
                <span>Button target (optional)</span>
                <select
                  value={ctaView}
                  onChange={(e) => setCtaView(e.target.value as AnnouncementCtaView | '')}
                >
                  <option value="">None (Got it only)</option>
                  <option value="games">My Games &amp; Review</option>
                  <option value="openings">Openings Browser</option>
                  <option value="repertoire">Repertoire Builder</option>
                  <option value="review">FSRS Review</option>
                  <option value="engine">Engine Lab</option>
                  <option value="about">About</option>
                </select>
              </label>
            </div>
            {ctaView && (
              <label>
                <span>Button label</span>
                <input
                  type="text"
                  maxLength={48}
                  value={ctaLabel}
                  onChange={(e) => setCtaLabel(e.target.value)}
                  placeholder="Try Game Review →"
                />
              </label>
            )}
            <button type="submit" className="primary" disabled={saving || !title.trim() || !body.trim()}>
              {saving ? 'Publishing…' : 'Publish modal message'}
            </button>
          </form>
        </section>

        <section className="adm-panel">
          <h2>Active &amp; Past Messages</h2>
          {announcements.length === 0 ? (
            <p className="muted">No messages published yet.</p>
          ) : (
            <ul className="adm-msg-list">
              {announcements.map((a) => (
                <li key={a.id} className={`adm-msg-item ${a.active ? 'is-active' : 'is-paused'}`}>
                  <div className="adm-msg-top">
                    <span className={`am-pill is-${a.tone}`}>{a.tone}</span>
                    <strong>{a.title}</strong>
                    <span className="adm-msg-state muted">{a.active ? 'Live' : 'Paused'}</span>
                  </div>
                  <p className="muted adm-msg-body">{a.body}</p>
                  <div className="adm-msg-actions">
                    <button type="button" onClick={() => onPreviewAnnouncement(a)}>
                      Preview
                    </button>
                    <button type="button" onClick={() => void handleToggleActive(a)}>
                      {a.active ? 'Pause' : 'Activate'}
                    </button>
                    <button type="button" onClick={() => void handleDelete(a)}>
                      Delete
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
