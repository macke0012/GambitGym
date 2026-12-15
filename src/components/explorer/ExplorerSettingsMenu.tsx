import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { RATING_BANDS, SPEEDS } from '../../types';
import type { ExplorerSettings, LichessAuth } from '../../types';
import { useExplorerSettings } from '../../lib/settings';
import { logout, setManualToken, startLogin, useLichessAuth, wasTokenRejected } from '../../lib/lichess-auth';
import {
  MIN_GAMES_OPTIONS,
  MIN_SHARE_OPTIONS,
  compactSourceLabel,
  isLastSelected,
  ratingBandLabel,
  speedLabel,
  toggleChip,
} from './format';
import './ExplorerSettingsMenu.css';

const TOKEN_URL = 'https://lichess.org/account/oauth/token/create?description=Opening+Trainer';

export interface ExplorerSettingsMenuProps {
  /** Set by the app after a failed "Connect Lichess" round trip; the menu shows it near the connect button. */
  authError?: string | null;
}

/** Header button showing the explorer source; opens a popover with the explorer and drill settings. */
export default function ExplorerSettingsMenu({ authError = null }: ExplorerSettingsMenuProps) {
  const [settings, update] = useExplorerSettings();
  const auth = useLichessAuth();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const focusOnOpen = useRef(false);
  const dialogId = useId();

  // A failed "Connect Lichess" round trip opens the menu, so the error is seen where it can be fixed.
  const [seenError, setSeenError] = useState<string | null>(null);
  if (authError !== seenError) {
    setSeenError(authError);
    if (authError) setOpen(true);
  }

  const close = useCallback((restoreFocus: boolean) => {
    setOpen(false);
    if (restoreFocus) buttonRef.current?.focus();
  }, []);

  // Outside click and Esc close the popover (Esc hands focus back to the button).
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (e.target instanceof Node && !wrapRef.current?.contains(e.target)) close(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      close(true);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, close]);

  // Opened from the button: move focus into the popover (to the current source).
  useEffect(() => {
    if (!open || !focusOnOpen.current) return;
    focusOnOpen.current = false;
    const dialog = dialogRef.current;
    const target =
      dialog?.querySelector<HTMLElement>('button[aria-pressed="true"]:not(:disabled)') ??
      dialog?.querySelector<HTMLElement>('button:not(:disabled), input, a[href]');
    (target ?? dialog)?.focus();
  }, [open]);

  const toggle = () => {
    if (open) {
      close(true);
    } else {
      focusOnOpen.current = true;
      setOpen(true);
    }
  };

  const label = compactSourceLabel(settings);
  return (
    <div
      className="exm"
      ref={wrapRef}
      onBlur={(e) => {
        // Tabbing out of the menu closes it.
        if (open && e.relatedTarget instanceof Node && !e.currentTarget.contains(e.relatedTarget)) close(false);
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        className="exm-trigger"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? dialogId : undefined}
        aria-label={`Explorer settings: ${label}${auth ? ', Lichess account connected' : ''}`}
        title="Where move statistics come from, and drill settings"
        onClick={toggle}
      >
        <StatsIcon />
        <span className="exm-trigger-label">{label}</span>
        {auth && <span className="exm-dot" aria-hidden="true" />}
        <span className="exm-caret" aria-hidden="true">
          ▾
        </span>
      </button>
      {open && (
        <div className="exm-popover" id={dialogId} ref={dialogRef} role="dialog" aria-label="Explorer settings" tabIndex={-1}>
          <ExplorerSettingsPanel settings={settings} onChange={update} auth={auth} authError={authError} />
        </div>
      )}
    </div>
  );
}

export interface ExplorerSettingsPanelProps {
  settings: ExplorerSettings;
  onChange: (patch: Partial<ExplorerSettings>) => void;
  auth: LichessAuth | null;
  authError?: string | null;
}

/** The popover's content (separate so it can be rendered on its own in tests). */
export function ExplorerSettingsPanel({ settings, onChange, auth, authError = null }: ExplorerSettingsPanelProps) {
  const lichess = settings.source === 'lichess';
  const filterHint = lichess ? undefined : 'Lichess players only';
  return (
    <div className="exm-panel">
      <Section title="Source">
        <Segmented
          label="Source"
          options={[
            { value: 'masters', label: 'Masters' },
            { value: 'lichess', label: 'Lichess players' },
          ]}
          value={settings.source}
          onChange={(source) => onChange({ source })}
        />
        <p className="exm-hint">
          {lichess
            ? 'Rated games played on lichess.org, filtered by rating and speed below.'
            : 'Over-the-board games between players rated 2200 and up.'}
        </p>
      </Section>

      <Section title="Lichess account">
        <AccountSection auth={auth} authError={authError} />
      </Section>

      <Section title="Ratings" aside={filterHint}>
        <Chips
          label="Ratings"
          options={RATING_BANDS.map((band) => ({ value: band, label: ratingBandLabel(band) }))}
          selected={settings.ratings}
          disabled={!lichess}
          lastTitle="Keep at least one rating band"
          onChange={(band) => onChange({ ratings: toggleChip(settings.ratings, band, RATING_BANDS) })}
        />
      </Section>

      <Section title="Speeds" aside={filterHint}>
        <Chips
          label="Speeds"
          options={SPEEDS.map((speed) => ({ value: speed, label: speedLabel(speed) }))}
          selected={settings.speeds}
          disabled={!lichess}
          lastTitle="Keep at least one speed"
          onChange={(speed) => onChange({ speeds: toggleChip(settings.speeds, speed, SPEEDS) })}
        />
      </Section>

      <Section title="Drill">
        <div className="exm-field">
          <span
            className="exm-field-label"
            title="In drills, moves played in fewer than this share of a position's games are left out: the opponent never plays them and they don't count as correct for you."
          >
            Opponent ignores moves under
          </span>
          <Segmented
            label="Opponent ignores moves under"
            options={MIN_SHARE_OPTIONS}
            value={MIN_SHARE_OPTIONS.find((o) => near(o.value, settings.minShare))?.value}
            onChange={(minShare) => onChange({ minShare })}
          />
        </div>
        <div className="exm-field">
          <span
            className="exm-field-label"
            title="Explore drills end once a position outside the named lines has fewer games than this."
          >
            Explore stops below
          </span>
          <div className="exm-with-unit">
            <Segmented
              label="Explore stops below, in games"
              options={MIN_GAMES_OPTIONS}
              value={MIN_GAMES_OPTIONS.find((o) => o.value === settings.minGames)?.value}
              onChange={(minGames) => onChange({ minGames })}
            />
            <span className="exm-unit">games</span>
          </div>
        </div>
      </Section>
    </div>
  );
}

function near(a: number, b: number): boolean {
  return Math.abs(a - b) < 1e-9;
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function AccountSection({ auth, authError }: { auth: LichessAuth | null; authError: string | null }) {
  const [busy, setBusy] = useState<'connect' | 'token' | 'logout' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tokenOpen, setTokenOpen] = useState(false);
  const [token, setToken] = useState('');
  const tokenFormId = useId();

  const run = async (kind: 'connect' | 'token' | 'logout', action: () => Promise<unknown>) => {
    setBusy(kind);
    setError(null);
    try {
      await action();
      return true;
    } catch (e) {
      setError(errorMessage(e));
      return false;
    } finally {
      setBusy(null);
    }
  };

  if (auth) {
    return (
      <>
        <div className="exm-account">
          <span className="exm-dot" aria-hidden="true" />
          <span className="exm-account-name">
            {auth.username ? (
              <>
                Connected as <strong>{auth.username}</strong>
              </>
            ) : (
              'Connected'
            )}
            {auth.method === 'manual' && <span className="exm-muted"> · personal token</span>}
          </span>
          <button type="button" className="exm-small" disabled={busy !== null} onClick={() => run('logout', logout)}>
            {busy === 'logout' ? 'Disconnecting…' : 'Disconnect'}
          </button>
        </div>
        {error && (
          <p className="exm-error" role="alert">
            {error}
          </p>
        )}
      </>
    );
  }

  const saveToken = async (e: FormEvent) => {
    e.preventDefault();
    const value = token.trim();
    if (!value) {
      setError('Paste a token first.');
      return;
    }
    if (await run('token', () => setManualToken(value))) {
      setToken('');
      setTokenOpen(false);
    }
  };

  const shownError = error ?? authError;
  return (
    <>
      <p className="exm-hint exm-hint-top">
        {wasTokenRejected()
          ? 'Lichess no longer accepts the saved token. Connect again to use the players database.'
          : 'Lichess requires a free account for the players database.'}
      </p>
      <button
        type="button"
        className="primary exm-connect"
        disabled={busy !== null}
        onClick={() => run('connect', startLogin)}
      >
        {busy === 'connect' ? 'Opening lichess.org…' : 'Connect Lichess account'}
      </button>
      {shownError && (
        <p className="exm-error" role="alert">
          {shownError}
        </p>
      )}
      <button
        type="button"
        className="exm-disclosure"
        aria-expanded={tokenOpen}
        aria-controls={tokenOpen ? tokenFormId : undefined}
        onClick={() => setTokenOpen((v) => !v)}
      >
        <span className="exm-disclosure-caret" aria-hidden="true">
          ›
        </span>
        Use a personal token instead
      </button>
      {tokenOpen && (
        <form id={tokenFormId} className="exm-token" onSubmit={saveToken}>
          <div className="exm-token-row">
            <input
              type="password"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="Personal API token"
              aria-label="Lichess personal API token"
              autoComplete="off"
              spellCheck={false}
              autoFocus
            />
            <button type="submit" disabled={busy !== null}>
              {busy === 'token' ? 'Checking…' : 'Save'}
            </button>
          </div>
          <p className="exm-hint">
            Create one on{' '}
            <a href={TOKEN_URL} target="_blank" rel="noreferrer">
              lichess.org
            </a>
            ; no scopes are needed. It stays in this browser.
          </p>
        </form>
      )}
    </>
  );
}

function Section({ title, aside, children }: { title: string; aside?: string; children: ReactNode }) {
  return (
    <section className="exm-section">
      <h3 className="exm-label">
        {title}
        {aside && <span className="exm-label-aside">{aside}</span>}
      </h3>
      {children}
    </section>
  );
}

function Segmented<T extends string | number>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T | undefined;
  onChange: (value: T) => void;
}) {
  return (
    <div className="exm-segmented" role="group" aria-label={label} style={{ gridTemplateColumns: `repeat(${options.length}, 1fr)` }}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Chips<T extends string | number>({
  label,
  options,
  selected,
  disabled,
  lastTitle,
  onChange,
}: {
  label: string;
  options: readonly { value: T; label: string }[];
  selected: readonly T[];
  disabled: boolean;
  lastTitle: string;
  onChange: (value: T) => void;
}) {
  return (
    <div className="exm-chips" role="group" aria-label={label}>
      {options.map((o) => {
        const on = selected.includes(o.value);
        const locked = on && isLastSelected(selected, o.value);
        return (
          <button
            key={o.value}
            type="button"
            className="exm-chip"
            aria-pressed={on}
            aria-disabled={locked || undefined}
            disabled={disabled}
            title={locked && !disabled ? lastTitle : undefined}
            onClick={() => {
              if (!locked) onChange(o.value);
            }}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

function StatsIcon() {
  return (
    <svg className="exm-icon" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" focusable="false">
      <rect x="1" y="7" width="3" height="6" rx="1" />
      <rect x="5.5" y="2" width="3" height="11" rx="1" />
      <rect x="10" y="5" width="3" height="8" rx="1" />
    </svg>
  );
}
