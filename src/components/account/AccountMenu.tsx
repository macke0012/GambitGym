import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  exportLocalBackup,
  fetchEnabledOAuthProviders,
  importLocalBackup,
  isCloudConfigured,
  signInWithEmail,
  signOutCloud,
  signUpWithEmail,
  startOAuthSignIn,
  syncWithCloud,
  useCloudSession,
  type CloudOAuthProvider,
} from '../../lib/cloud-sync';
import { loadRepertoires, subscribeRepertoires } from '../../lib/repertoire';
import { loadStudyProgress, subscribeStudyProgress } from '../../lib/study-progress';
import './AccountMenu.css';

function countLocalSummary() {
  const reps = loadRepertoires();
  const progress = loadStudyProgress();
  const mastered = Object.values(progress).reduce((sum, p) => sum + p.masteredLineIds.length, 0);
  return { studies: reps.length, mastered };
}

export default function AccountMenu() {
  const session = useCloudSession();
  const cloudEnabled = isCloudConfigured();

  const [open, setOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signup');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [oauthProviders, setOauthProviders] = useState<CloudOAuthProvider[]>([]);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [summary, setSummary] = useState(() => countLocalSummary());

  const rootRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open || !cloudEnabled || session) return;
    let cancelled = false;
    fetchEnabledOAuthProviders().then((providers) => {
      if (!cancelled) setOauthProviders(providers);
    });
    return () => {
      cancelled = true;
    };
  }, [open, cloudEnabled, session]);

  useEffect(() => {
    const refresh = () => setSummary(countLocalSummary());
    const unsubRep = subscribeRepertoires(refresh);
    const unsubProg = subscribeStudyProgress(refresh);
    return () => {
      unsubRep();
      unsubProg();
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  async function handleAuthSubmit(e: FormEvent) {
    e.preventDefault();
    if (!email.trim() || !password) return;
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      if (authMode === 'signup') {
        const res = await signUpWithEmail(email, password);
        if (res.needsEmailConfirmation) {
          setStatusMsg('Account created! Check your email to confirm, then sign in.');
          setAuthMode('signin');
        } else {
          setStatusMsg('Account created and studies synced to the cloud.');
          setPassword('');
        }
      } else {
        await signInWithEmail(email, password);
        setStatusMsg('Signed in and synced.');
        setPassword('');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleSyncNow() {
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await syncWithCloud();
      setStatusMsg('Synced with cloud.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleSignOut() {
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await signOutCloud();
      setStatusMsg('Signed out. Your studies remain saved locally.');
    } finally {
      setBusy(false);
    }
  }

  function handleExportBackup() {
    const payload = exportLocalBackup();
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `opening-trainer-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setStatusMsg('Backup downloaded.');
    setErrorMsg(null);
  }

  function handleImportFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        if (typeof reader.result !== 'string') return;
        const res = importLocalBackup(reader.result);
        setStatusMsg(`Imported & merged (${res.repertoiresCount} studies, ${res.masteredLinesCount} mastered).`);
        setErrorMsg(null);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  }

  const shortLabel = session ? session.user.email.split('@')[0] : 'Save / Sync';

  return (
    <div className="acm" ref={rootRef}>
      <button
        type="button"
        className="acm-trigger"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        title={session ? `Signed in as ${session.user.email}` : 'Local backup & optional cloud account'}
      >
        <span className={`acm-dot ${session ? 'is-cloud' : 'is-local'}`} aria-hidden />
        <span className="acm-trigger-label">{shortLabel}</span>
        <span className="acm-caret" aria-hidden>
          ▾
        </span>
      </button>

      {open && (
        <div className="acm-popover" role="dialog" aria-label="Account and backup">
          <div className="acm-section">
            <div className="acm-head">
              <strong>Saved locally</strong>
              <span
                className="acm-counts"
                aria-label={`${summary.studies} ${summary.studies === 1 ? 'study' : 'studies'}, ${summary.mastered} mastered`}
              >
                <span aria-hidden>
                  <span className="led">{summary.studies}</span> {summary.studies === 1 ? 'study' : 'studies'}
                </span>
                <span aria-hidden>
                  <span className="led is-good">{summary.mastered}</span> mastered
                </span>
              </span>
            </div>
            <p className="muted acm-note">
              Your repertoires, notes, and variation mastery are always saved automatically in this browser.
            </p>
            <div className="acm-backup-row">
              <button type="button" onClick={handleExportBackup}>
                Export backup
              </button>
              <button type="button" onClick={() => fileRef.current?.click()}>
                Import backup
              </button>
              <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={handleImportFile} />
            </div>
          </div>

          <div className="acm-section acm-cloud">
            <div className="acm-head">
              <strong>Cloud account (optional)</strong>
            </div>

            {!cloudEnabled ? (
              <p className="muted acm-note">
                Cloud sync is not configured on this host yet. Set <code>VITE_SUPABASE_URL</code> and{' '}
                <code>VITE_SUPABASE_ANON_KEY</code> (with <code>supabase/schema.sql</code>) to enable optional email
                accounts and cross-device sync.
              </p>
            ) : session ? (
              <div className="acm-signed-in">
                <div className="acm-user-row">
                  <span>Signed in as</span>
                  <strong>{session.user.email}</strong>
                </div>
                {session.lastSyncedAt && (
                  <div className="muted acm-sync-time">
                    Last synced: {new Date(session.lastSyncedAt).toLocaleTimeString()}
                  </div>
                )}
                <div className="acm-cloud-actions">
                  <button type="button" className="primary" onClick={handleSyncNow} disabled={busy}>
                    {busy ? 'Syncing…' : 'Sync now'}
                  </button>
                  <button type="button" onClick={handleSignOut} disabled={busy}>
                    Sign out
                  </button>
                </div>
              </div>
            ) : (
              <div className="acm-form">
                {oauthProviders.includes('google') && (
                  <>
                    <button
                      type="button"
                      className="acm-oauth-btn"
                      onClick={() => startOAuthSignIn('google')}
                      disabled={busy}
                    >
                      <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
                        <path
                          fill="#4285F4"
                          d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                        />
                        <path
                          fill="#34A853"
                          d="M12 24c3.3 0 6.08-1.09 8.1-2.96l-3.88-3.05c-1.09.73-2.48 1.16-4.22 1.16-3.24 0-5.99-2.19-6.97-5.13H1.03v3.14C3.04 21.15 7.23 24 12 24Z"
                        />
                        <path
                          fill="#FBBC05"
                          d="M5.03 14.02A7.18 7.18 0 0 1 4.65 12c0-.7.13-1.38.38-2.02V6.84H1.03A11.98 11.98 0 0 0 0 12c0 1.94.46 3.77 1.03 5.16l4-3.14Z"
                        />
                        <path
                          fill="#EA4335"
                          d="M12 4.75c1.8 0 3.41.62 4.68 1.83l3.51-3.51C18.07 1.19 15.3 0 12 0 7.23 0 3.04 2.85 1.03 6.84l4 3.14C6.01 6.94 8.76 4.75 12 4.75Z"
                        />
                      </svg>
                      Continue with Google
                    </button>
                    <div className="acm-divider muted">
                      <span>or with email</span>
                    </div>
                  </>
                )}
                <form className="acm-form" onSubmit={handleAuthSubmit}>
                  <div className="acm-tabs" role="tablist">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={authMode === 'signup'}
                      className={authMode === 'signup' ? 'active' : ''}
                      onClick={() => {
                        setAuthMode('signup');
                        setErrorMsg(null);
                      }}
                    >
                      Create account
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={authMode === 'signin'}
                      className={authMode === 'signin' ? 'active' : ''}
                      onClick={() => {
                        setAuthMode('signin');
                        setErrorMsg(null);
                      }}
                    >
                      Sign in
                    </button>
                  </div>

                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="Email address"
                    aria-label="Email address"
                  />
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Password (min 6 chars)"
                    aria-label="Password"
                  />
                  <button type="submit" className="primary" disabled={busy}>
                    {busy
                      ? 'Please wait…'
                      : authMode === 'signup'
                        ? 'Create account & sync'
                        : 'Sign in & sync'}
                  </button>
                  <p className="muted acm-note">
                    Existing local studies &amp; progress are merged automatically — nothing is lost.
                  </p>
                </form>
              </div>
            )}

            {statusMsg && <div className="acm-msg ok">{statusMsg}</div>}
            {errorMsg && <div className="acm-msg err">{errorMsg}</div>}
          </div>
        </div>
      )}
    </div>
  );
}
