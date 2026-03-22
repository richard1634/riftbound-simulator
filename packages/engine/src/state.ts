import { Phase, TimingState } from './types/enums.js';
import type { PlayerState, CardInstance } from './types/player.js';
import type { BattlefieldState, ChainEntry, LogEntry } from './types/zones.js';
import type { GameAction } from './action.js';

/**
 * The complete, serializable game state.
 * This is the single source of truth for the entire game.
 */
export interface GameState {
  /** Unique game identifier. */
  readonly id: string;

  /** Seed used for deterministic RNG. */
  readonly seed: number;

  /** Current RNG state (for serialization/resumption). */
  readonly rngState: number;

  /** Current turn number (1-indexed). */
  readonly turn: number;

  /** Current phase within the turn. */
  readonly phase: Phase;

  /** Timing sub-state within the Action phase. */
  readonly timingState: TimingState;

  /** Index of the player whose turn it is. */
  readonly activePlayerIndex: number;

  /** Index of the player who currently has priority (can act). */
  readonly priorityPlayerIndex: number;

  /** Number of consecutive passes (for chain resolution). */
  readonly consecutivePasses: number;

  /** Player states. Length 2 for standard, 3-4 for multiplayer. */
  readonly players: readonly PlayerState[];

  /** All card instances in the game, keyed by instanceId. */
  readonly cards: Readonly<Record<string, CardInstance>>;

  /** Active battlefields. */
  readonly battlefields: readonly BattlefieldState[];

  /** The chain (stack) of pending spells/abilities. */
  readonly chain: readonly ChainEntry[];

  /** Showdown battlefield (during combat). */
  readonly showdownBattlefieldId: string | null;

  /** Action log for replay. */
  readonly log: readonly LogEntry[];

  /** Full action history for deterministic replay. */
  readonly actionHistory: readonly GameAction[];

  /** Configuration for this game. */
  readonly config: GameConfig;

  /** Winner player ID, set when game ends. */
  readonly winner: string | null;

  /** Mulligan tracking. */
  readonly mulligansComplete: readonly boolean[];
}

/**
 * Configuration for a game instance.
 */
export interface GameConfig {
  /** Number of points needed to win (8 for standard, 11 for 2v2). */
  readonly winScore: number;

  /** Player count. */
  readonly playerCount: 2 | 3 | 4;

  /** Team assignments for 2v2. null for FFA. */
  readonly teams: readonly (readonly [string, string])[] | null;

  /** Number of runes channeled per turn (default 2). */
  readonly runesPerTurn: number;

  /** Number of cards drawn per turn (default 1). */
  readonly cardsPerTurn: number;

  /** Starting hand size (default 4). */
  readonly startingHandSize: number;

  /** Max mulligan cards (default 2). */
  readonly maxMulliganCards: number;
}

/**
 * Default game configuration for 2-player standard.
 */
export function defaultGameConfig(): GameConfig {
  return {
    winScore: 8,
    playerCount: 2,
    teams: null,
    runesPerTurn: 2,
    cardsPerTurn: 1,
    startingHandSize: 4,
    maxMulliganCards: 2,
  };
}
