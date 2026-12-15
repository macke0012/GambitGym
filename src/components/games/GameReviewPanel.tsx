import { useState } from 'react';
import type { GameReviewResult, MoveTier, ReviewedMove } from '../../types';
import type { RecentGame } from '../../lib/recent-games';
import { formatEval } from '../../lib/engine';
import { DEEP_MOVE_DEPTH, DEFAULT_REVIEW_DEPTH, TIER_META, formatVariation } from '../../lib/game-review';
import { EvalGraph } from './EvalGraph';
import StepIcon from '../StepIcon';

const SUMMARY_TIERS: readonly MoveTier[] = [
  'brilliant',
  'great',
  'best',
  'inaccuracy',
  'mistake',
  'miss',
  'blunder',
];

/**
 * Accuracy for both sides on one scoreboard: White on the bone panel, Black on the housing, the
 * player's own side marked "· you".
 */
function AccuracyBoard(props: { white: number; black: number; userColor: 'white' | 'black' }) {
  const { white, black, userColor } = props;
  const fmt = (n: number) => `${Math.max(0, Math.min(100, n)).toFixed(1)}%`;
  const you = (c: 'white' | 'black') => (userColor === c ? ' · you' : '');
  return (
    <div
      className="gr-score"
      role="group"
      aria-label={`Accuracy: White ${fmt(white)}, Black ${fmt(black)}; you played ${userColor === 'white' ? 'White' : 'Black'}`}
    >
      <div className={userColor === 'white' ? 'gr-score-side is-white is-you' : 'gr-score-side is-white'} aria-hidden>
        <span className="cond">White{you('white')}</span>
        <span key={fmt(white)} className="led led-on">
          {fmt(white)}
        </span>
      </div>
      <div className="gr-score-mid cond" aria-hidden>
        Accuracy
      </div>
      <div className={userColor === 'black' ? 'gr-score-side is-black is-you' : 'gr-score-side is-black'} aria-hidden>
        <span key={fmt(black)} className="led led-on">
          {fmt(black)}
        </span>
        <span className="cond">Black{you('black')}</span>
      </div>
    </div>
  );
}

export interface LinePreviewState {
  label: string;
  baseFen: string;
  sans: string[];
  step: number;
}

export interface RetryMoveState {
  ply: number;
  status: 'trying' | 'solved' | 'try-again';
  feedback: string;
}

export interface GameReviewPanelProps {
  game: RecentGame;
  ply: number;
  review: GameReviewResult | null;
  analyzing: boolean;
  progress: { done: number; total: number; moves: ReviewedMove[] } | null;
  error: string | null;
  deepeningPly: number | null;
  linePreview: LinePreviewState | null;
  retryState: RetryMoveState | null;
  onStartReview: (depth: number) => void;
  onCancelReview: () => void;
  onDeepenMove: (ply: number) => void;
  onJumpToPly: (ply: number) => void;
  onStartPreview: (label: string, baseFen: string, sans: string[]) => void;
  onStepPreview: (delta: number) => void;
  onStopPreview: () => void;
  onToggleRetry: (move: ReviewedMove) => void;
  onPlayFromHere?: (moves: string[]) => void;
}

export function GameReviewPanel(props: GameReviewPanelProps) {
  const {
    game,
    ply,
    review,
    analyzing,
    progress,
    error,
    deepeningPly,
    linePreview,
    retryState,
    onStartReview,
    onCancelReview,
    onDeepenMove,
    onJumpToPly,
    onStartPreview,
    onStepPreview,
    onStopPreview,
    onToggleRetry,
    onPlayFromHere,
  } = props;

  const [tierCursor, setTierCursor] = useState<{ tier: MoveTier; idx: number } | null>(null);

  const displayMoves = review?.moves ?? progress?.moves ?? [];
  const activeMove = displayMoves.find((m) => m.ply === ply) ?? null;

  const criticalPlies = displayMoves
    .filter((m) => m.tier === 'mistake' || m.tier === 'blunder' || m.tier === 'miss')
    .map((m) => m.ply);

  const prevCriticalPly = [...criticalPlies].reverse().find((p) => p < ply);
  const nextCriticalPly = criticalPlies.find((p) => p > ply);

  function jumpToTier(tier: MoveTier) {
    const matches = displayMoves.filter((m) => m.tier === tier).map((m) => m.ply);
    if (matches.length === 0) return;
    const nextIdx = tierCursor?.tier === tier ? (tierCursor.idx + 1) % matches.length : 0;
    setTierCursor({ tier, idx: nextIdx });
    onJumpToPly(matches[nextIdx]);
  }

  return (
    <div className="gr-card">
      <div className="gr-head">
        <div>
          <h3>Game Review</h3>
          <span className="muted gr-sub">
            {review
              ? `Stockfish depth ${review.depth} · ←/→ keys step through moves`
              : analyzing
                ? `Evaluating position ${progress?.done ?? 0} of ${progress?.total ?? game.moves.length}…`
                : 'Move tiers, accuracy & concrete explanations for every turn'}
          </span>
        </div>

        <div className="gr-head-actions">
          {analyzing ? (
            <button type="button" onClick={onCancelReview}>
              Cancel
            </button>
          ) : (
            <>
              <button
                type="button"
                className={review ? '' : 'primary'}
                onClick={() => onStartReview(DEFAULT_REVIEW_DEPTH)}
                disabled={game.moves.length === 0}
              >
                {review ? 'Re-run review' : 'Review game'}
              </button>
              {!review && (
                <button
                  type="button"
                  onClick={() => onStartReview(14)}
                  disabled={game.moves.length === 0}
                  title="Higher engine depth (takes longer)"
                >
                  Deep (d14)
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {error && <div className="gr-error">{error}</div>}

      {analyzing && progress && (
        <div className="gr-progress-track" aria-label="Analysis progress">
          <div
            className="gr-progress-fill"
            style={{
              width: `${progress.total > 0 ? Math.min(100, Math.round((progress.done / progress.total) * 100)) : 0}%`,
            }}
          />
        </div>
      )}

      {displayMoves.length > 0 && (
        <>
          {review && (
            <AccuracyBoard white={review.whiteAccuracy} black={review.blackAccuracy} userColor={game.userColor} />
          )}

          <EvalGraph
            moves={displayMoves}
            currentPly={ply}
            userColor={game.userColor}
            onSelectPly={onJumpToPly}
          />

          {review && (
            <div className="gr-tier-pills" aria-label="Jump by move tier">
              {SUMMARY_TIERS.map((tier) => {
                const count =
                  game.userColor === 'white' ? review.whiteCounts[tier] : review.blackCounts[tier];
                const totalBoth = review.whiteCounts[tier] + review.blackCounts[tier];
                if (totalBoth === 0) return null;
                const meta = TIER_META[tier];
                const isSelectedTier = activeMove?.tier === tier;
                return (
                  <button
                    key={tier}
                    type="button"
                    className={`gr-tier-pill is-${tier} ${isSelectedTier ? 'is-active' : ''}`}
                    onClick={() => jumpToTier(tier)}
                    title={`Jump to ${meta.label} move (${count} yours, ${totalBoth} total)`}
                  >
                    <span className="gr-sym">{meta.symbol}</span>
                    <span>{meta.shortLabel}</span>
                    <strong>{totalBoth}</strong>
                  </button>
                );
              })}
            </div>
          )}

          {criticalPlies.length > 0 && (
            <div className="gr-key-nav">
              <button
                type="button"
                disabled={prevCriticalPly === undefined}
                onClick={() => prevCriticalPly !== undefined && onJumpToPly(prevCriticalPly)}
              >
                <StepIcon kind="prev" />
                Prev mistake
              </button>
              <span className="muted">{criticalPlies.length} critical moments</span>
              <button
                type="button"
                disabled={nextCriticalPly === undefined}
                onClick={() => nextCriticalPly !== undefined && onJumpToPly(nextCriticalPly)}
              >
                Next mistake
                <StepIcon kind="next" />
              </button>
            </div>
          )}

          {linePreview && (
            <div className="gr-preview-bar">
              <div className="gr-preview-head">
                <strong>{linePreview.label}</strong>
                <span className="mono muted">
                  {formatVariation(linePreview.baseFen, linePreview.sans.slice(0, 5))}
                </span>
              </div>
              <div className="gr-preview-btns">
                <button
                  type="button"
                  disabled={linePreview.step <= 0}
                  onClick={() => onStepPreview(-1)}
                  aria-label="Previous move of the line"
                >
                  <StepIcon kind="prev" />
                </button>
                <span className="muted">
                  {linePreview.step}/{linePreview.sans.length}
                </span>
                <button
                  type="button"
                  disabled={linePreview.step >= linePreview.sans.length}
                  onClick={() => onStepPreview(1)}
                  aria-label="Next move of the line"
                >
                  <StepIcon kind="next" />
                </button>
                <button type="button" onClick={onStopPreview}>
                  Back to game
                </button>
              </div>
            </div>
          )}

          {activeMove ? (
            <div key={activeMove.ply} className={`gr-move-detail is-${activeMove.tier}`}>
              <div className="gr-move-top">
                <span className={`gr-tier-badge is-${activeMove.tier}`}>
                  {TIER_META[activeMove.tier].symbol} {TIER_META[activeMove.tier].label}
                </span>
                <strong className="mono">
                  {activeMove.moveNumber}
                  {activeMove.color === 'white' ? '. ' : '...'}
                  {activeMove.san}
                </strong>
                {activeMove.tier !== 'book' && (
                  <span className="gr-eval-shift mono muted">
                    {formatEval(activeMove.evalBefore)} → {formatEval(activeMove.evalAfter)}
                    {activeMove.winLoss >= 2 ? ` (−${Math.round(activeMove.winLoss)}% win)` : ''}
                  </span>
                )}
              </div>

              <div className="gr-headline">{activeMove.headline}</div>
              <p className="gr-why">{activeMove.explanation}</p>

              {activeMove.tacticalTags.length > 0 && (
                <div className="gr-tags">
                  {activeMove.tacticalTags.map((tag) => (
                    <span key={tag} className="gr-tag">
                      {tag}
                    </span>
                  ))}
                </div>
              )}

              {activeMove.tier !== 'book' && (
                <div className="gr-move-actions">
                  {activeMove.bestMoveSan &&
                    activeMove.bestMoveSan !== activeMove.san &&
                    activeMove.bestPvSan.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          onStartPreview(
                            `Best was ${activeMove.bestMoveSan}`,
                            activeMove.fenBefore,
                            activeMove.bestPvSan,
                          )
                        }
                      >
                        Show best line
                      </button>
                    )}

                  {(activeMove.tier === 'inaccuracy' ||
                    activeMove.tier === 'mistake' ||
                    activeMove.tier === 'blunder' ||
                    activeMove.tier === 'miss') && (
                    <>
                      {activeMove.refutationPvSan.length > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            onStartPreview(
                              `Refutation to ${activeMove.san}`,
                              activeMove.fenAfter,
                              activeMove.refutationPvSan,
                            )
                          }
                        >
                          Show refutation
                        </button>
                      )}
                      <button
                        type="button"
                        className={retryState?.ply === activeMove.ply ? 'primary' : ''}
                        onClick={() => onToggleRetry(activeMove)}
                      >
                        {retryState?.ply === activeMove.ply ? 'Exit retry' : 'Retry move on board'}
                      </button>
                    </>
                  )}

                  {activeMove.evalAfter.depth < DEEP_MOVE_DEPTH && (
                    <button
                      type="button"
                      disabled={deepeningPly === activeMove.ply}
                      onClick={() => onDeepenMove(activeMove.ply)}
                    >
                      {deepeningPly === activeMove.ply ? 'Deepening…' : `Deepen (d${DEEP_MOVE_DEPTH})`}
                    </button>
                  )}

                  {onPlayFromHere && (
                    <button
                      type="button"
                      onClick={() => onPlayFromHere(game.moves.slice(0, activeMove.ply - 1))}
                    >
                      Play from before move
                    </button>
                  )}
                </div>
              )}

              {retryState && retryState.ply === activeMove.ply && (
                <div className={`gr-retry-banner is-${retryState.status}`}>
                  {retryState.feedback}
                </div>
              )}
            </div>
          ) : (
            <p className="muted gr-start-note">
              Starting position — click any move on the chart or use ← / → keys to step through the game.
            </p>
          )}
        </>
      )}
    </div>
  );
}
