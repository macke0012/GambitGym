import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  exportLocalBackup,
  importLocalBackup,
  isCloudConfigured,
  signInWithEmail,
  signOutCloud,
  signUpWithEmail,
  syncWithCloud,
  useCloudSession,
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
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [summary, setSummary] = useState(() => countLocalSummary());

  const rootRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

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
              <span className="muted">
                {summary.studies} {summary.studies === 1 ? 'study' : 'studies'} · {summary.mastered} mastered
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
            )}

            {statusMsg && <div className="acm-msg ok">{statusMsg}</div>}
            {errorMsg && <div className="acm-msg err">{errorMsg}</div>}
          </div>
        </div>
      )}
    </div>
  );
}
