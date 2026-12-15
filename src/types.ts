// Shared types. Owned by the integrator — agents read these, do not change them.

export type Color = 'white' | 'black';

/** One named opening line from the Lichess chess-openings dataset. */
export interface Opening {
  /** Stable unique id, e.g. "C50-italian-game-giuoco-piano" (deduplicate with a numeric suffix if needed). */
  id: string;
  /** ECO code, e.g. "C50". */
  eco: string;
  /** Full name, e.g. "Italian Game: Giuoco Piano". */
  name: string;
  /** Part of the name before ":" — e.g. "Italian Game". */
  family: string;
  /** Part after ":" — e.g. "Giuoco Piano" (undefined for the family root line). */
  variation?: string;
  /** Moves in SAN, e.g. ["e4","e5","Nf3","Nc6","Bc4","Bc5"]. */
  moves: string[];
  /** Position after the last move, as EPD (FEN without halfmove/fullmove counters). See toEpd(). */
  epd: string;
}

/** A known continuation from a position, derived from every named line passing through it. */
export interface Continuation {
  /** Move in SAN. */
  san: string;
  /** Position after the move, as EPD. */
  resultEpd: string;
  /**
   * Popularity proxy: number of named lines that continue with this move from this position.
   * (Phase 2 will replace this with real game statistics from the Lichess explorer.)
   */
  weight: number;
}

export interface OpeningIndex {
  /** All openings, sorted by ECO then by move count. */
  openings: Opening[];
  byId: Map<string, Opening>;
  /** Named openings whose final position is this EPD (transpositions give several). */
  byEpd: Map<string, Opening[]>;
  /** Case-insensitive search over name, family, variation, ECO code and move text ("e4 e5 Nf3"). Best matches first. */
  search(query: string, limit?: number): Opening[];
  /** All known book continuations from a position, highest weight first. Empty array when out of book. */
  continuations(epd: string): Continuation[];
  /** The most specific named opening reached along a move sequence (the last position in it that has a name). */
  nameFor(moves: string[]): Opening | undefined;
}

/**
 * How a drill runs.
 * - 'line':    play exactly opening.moves; the trainee must find each of their moves; ends at the end of the line.
 * - 'explore': play opening.moves first, then keep going. Beyond the line, each position's candidate moves come
 *              from PositionStats (real games from the Lichess explorer, or the named-line book as a fallback):
 *              - the opponent picks among moves with share >= settings.minShare, weighted by games;
 *              - the trainee may play any such move, or any named-book continuation;
 *              - ends when there are no candidates, the position has fewer than settings.minGames games
 *                (and no book continuation), or after settings.maxPlies plies in total.
 */
export type DrillMode = 'line' | 'explore';

export interface DrillConfig {
  opening: Opening;
  /** The side the trainee plays. */
  color: Color;
  mode: DrillMode;
}

// ---------------------------------------------------------------------------------------------
// Phase 2: opening explorer (real game statistics)
// ---------------------------------------------------------------------------------------------

/** 'masters' = OTB master games; 'lichess' = Lichess player games (needs a Lichess token; supports rating/speed filters). */
export type ExplorerSource = 'masters' | 'lichess';

/** Lichess explorer rating bands (each band = that rating up to the next one). */
export type RatingBand = 0 | 1000 | 1200 | 1400 | 1600 | 1800 | 2000 | 2200 | 2500;
export const RATING_BANDS: readonly RatingBand[] = [0, 1000, 1200, 1400, 1600, 1800, 2000, 2200, 2500];

export type Speed = 'ultraBullet' | 'bullet' | 'blitz' | 'rapid' | 'classical' | 'correspondence';
export const SPEEDS: readonly Speed[] = ['ultraBullet', 'bullet', 'blitz', 'rapid', 'classical', 'correspondence'];

export interface ExplorerSettings {
  source: ExplorerSource;
  /** Lichess source only. Never empty. */
  ratings: RatingBand[];
  /** Lichess source only. Never empty. */
  speeds: Speed[];
  /** Moves below this share of a position's games (0..1) are ignored by the drill: the opponent never plays them and they don't count as correct for the trainee. */
  minShare: number;
  /** In explore drills, stop once a position (outside the named book) has fewer games than this. */
  minGames: number;
  /** Explore drills stop after this many plies in total. */
  maxPlies: number;
}

/** One move's statistics in a position. */
export interface MoveStat {
  uci: string;
  san: string;
  /** Games with this move (for 'book' stats: the named-line weight). */
  games: number;
  /** Results of those games (all 0 for 'book' stats). */
  white: number;
  draws: number;
  black: number;
  /** games / PositionStats.total, 0..1. */
  share: number;
  averageRating?: number;
  /** Named opening the move leads to, if the explorer or the book knows one. */
  opening?: { eco: string; name: string };
}

export interface PositionStats {
  /** Where the numbers came from. 'book' = Phase 1 named-line weights (offline fallback). */
  source: ExplorerSource | 'book';
  /** Set when a lesser source was used than the one asked for, or something needs the user's attention. Human-readable. */
  notice?: string;
  /** Total games in the position (explorer: white + draws + black of the position; book: sum of weights). */
  total: number;
  white: number;
  draws: number;
  black: number;
  /** Sorted by games, most first. */
  moves: MoveStat[];
  /** Named opening of this position, if known. */
  opening?: { eco: string; name: string };
}

/** A connected Lichess account (OAuth PKCE or a pasted personal token). */
export interface LichessAuth {
  token: string;
  username?: string;
  method: 'oauth' | 'manual';
  connectedAt: number;
}

// ---------------------------------------------------------------------------------------------
// Phase 3: repertoire builder
// ---------------------------------------------------------------------------------------------

/** One move saved in a repertoire from a position. */
export interface RepertoireMove {
  san: string;
  uci: string;
  /** EPD of the position after this move. */
  resultEpd: string;
  /** True when added automatically as a popular opponent reply. */
  auto?: boolean;
  addedAt: number;
}

/** One position in a repertoire, keyed by EPD. */
export interface RepertoireNode {
  moves: RepertoireMove[];
  note?: string;
}

/** A user's opening repertoire for one colour, keyed by EPD so transpositions merge. */
export interface Repertoire {
  id: string;
  name: string;
  color: Color;
  /** Nodes keyed by EPD (from toEpd). */
  nodes: Record<string, RepertoireNode>;
  createdAt: number;
  updatedAt: number;
}

/** An unanswered position in a repertoire where it is the user's turn to move. */
export interface RepertoireGap {
  epd: string;
  /** Move sequence in SAN from the starting position to reach this gap. */
  moves: string[];
  /** Most specific named opening along the path, if any. */
  opening?: { eco: string; name: string };
}

/** Summary returned after importing a PGN into a repertoire. */
export interface PgnImportResult {
  addedMoves: number;
  addedNotes: number;
  errors: string[];
}

// ---------------------------------------------------------------------------------------------
// Phase 4: spaced repetition (FSRS)
// ---------------------------------------------------------------------------------------------

/** A single FSRS flashcard representing (repertoire position -> user move). */
export interface SrsCardRecord {
  /** Composite key: `${repertoireId}:${epd}:${san}` */
  id: string;
  repertoireId: string;
  repertoireName: string;
  color: Color;
  epd: string;
  /** Expected SAN move for the user to play in this position. */
  san: string;
  /** Move sequence from START_FEN to reach `epd`. */
  setupMoves: string[];
  /** Serialized ts-fsrs Card fields (Dates stored as epoch ms). */
  due: number;
  stability: number;
  difficulty: number;
  elapsedDays: number;
  scheduledDays: number;
  reps: number;
  lapses: number;
  state: number;
  lastReview?: number;
}

// ---------------------------------------------------------------------------------------------
// Phase 5: Stockfish engine evaluation
// ---------------------------------------------------------------------------------------------

export interface EngineEvalLine {
  cp: number | null;
  mate: number | null;
  depth: number;
  bestMoveUci: string;
  pvUci: string[];
}

/** Evaluation score from White's perspective. */
export interface EngineEval {
  /** Centipawns from White's perspective (null when mate is forced). */
  cp: number | null;
  /** Moves to mate from White's perspective (+N = White mates, -N = Black mates, null otherwise). */
  mate: number | null;
  depth: number;
  bestMoveUci: string;
  pvUci: string[];
  /** Additional MultiPV lines when requested with `multiPv > 1` (index 0 = best move). */
  topLines?: EngineEvalLine[];
}

// ---------------------------------------------------------------------------------------------
// Phase 6: repertoire game audit & full game review
// ---------------------------------------------------------------------------------------------

export type MoveTier =
  | 'book'
  | 'brilliant'
  | 'great'
  | 'best'
  | 'excellent'
  | 'good'
  | 'inaccuracy'
  | 'mistake'
  | 'blunder'
  | 'miss';

export interface ReviewedMove {
  /** 1-based ply index matching the board position right after this move. */
  ply: number;
  moveNumber: number;
  color: Color;
  san: string;
  uci: string;
  from: string;
  to: string;
  fenBefore: string;
  fenAfter: string;
  tier: MoveTier;
  evalBefore: EngineEval;
  evalAfter: EngineEval;
  /** Mover's expected win% (0..100) before the move. */
  winBefore: number;
  /** Mover's expected win% (0..100) after the move. */
  winAfter: number;
  /** Non-negative expected win% drop caused by this move. */
  winLoss: number;
  bestMoveUci: string;
  bestMoveSan: string;
  bestPvSan: string[];
  refutationPvSan: string[];
  headline: string;
  explanation: string;
  tacticalTags: string[];
}

export interface GameReviewResult {
  gameId: string;
  depth: number;
  whiteAccuracy: number;
  blackAccuracy: number;
  whiteCounts: Record<MoveTier, number>;
  blackCounts: Record<MoveTier, number>;
  moves: ReviewedMove[];
  completedAt: number;
}

// ---------------------------------------------------------------------------------------------
// Broadcast modal announcements & anonymous admin statistics
// ---------------------------------------------------------------------------------------------

export type AnnouncementTone = 'info' | 'feature' | 'warning';
export type AnnouncementCtaView =
  | 'home'
  | 'openings'
  | 'repertoire'
  | 'review'
  | 'engine'
  | 'games'
  | 'about';

export interface Announcement {
  id: string;
  title: string;
  body: string;
  tone: AnnouncementTone;
  cta_label: string | null;
  cta_view: AnnouncementCtaView | null;
  active: boolean;
  created_at: string;
}

export interface TopOpeningStat {
  eco: string;
  openingName: string;
  openingId: string;
  count: number;
  whiteCount: number;
  blackCount: number;
}

export interface AdminStats {
  windowDays: number;
  uniqueVisitorsTotal: number;
  uniqueVisitorsToday: number;
  uniqueVisitors7d: number;
  uniqueVisitors30d: number;
  totalVisits: number;
  totalPracticeSessions: number;
  totalGameReviews: number;
  totalCloudAccounts: number;
  activeSyncedAccounts7d: number;
  totalSyncedRepertoires: number;
  totalSyncedSrsCards: number;
  colorSplit: { white: number; black: number };
  topOpenings: TopOpeningStat[];
  featureCounts: Array<{ feature: string; count: number }>;
  dailyActivity: Array<{ day: string; uniqueVisitors: number; practiceSessions: number }>;
}

export type GameAuditStatus = 'on-book' | 'user-deviated' | 'opponent-novelty' | 'no-repertoire';

export interface GameAuditDeviation {
  /** 0-based ply where the game left the repertoire. */
  ply: number;
  /** Full SAN sequence leading up to (not including) the deviation. */
  movesBefore: string[];
  epdBefore: string;
  /** SAN played in the game. */
  playedSan: string;
  /** Repertoire moves that were expected at this position. */
  expectedSans: string[];
  by: 'user' | 'opponent';
}

export interface GameAuditResult {
  status: GameAuditStatus;
  repertoireId?: string;
  repertoireName?: string;
  /** Total plies matching the repertoire before leaving prep. */
  inPrepPlies: number;
  deviation?: GameAuditDeviation;
}
