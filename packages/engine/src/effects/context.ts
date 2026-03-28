import type { ResolverBoardState } from './board-types.js';
import type { CardDefinition } from '../cards/types.js';

/**
 * Context provided to the effect resolver.
 * Contains everything needed to resolve effects without side effects.
 */
export interface EffectContext {
  /** Current board state. */
  readonly boardState: ResolverBoardState;
  /** Card definitions lookup. */
  readonly cardDefs: ReadonlyMap<string, CardDefinition>;
  /** The card that is the source of this effect. */
  readonly sourceCardId: string;
  /** The player who controls the source card. */
  readonly sourceOwnerId: string;
  /** The battlefield the source card is at (for "here" scoping). Null if not at a battlefield. */
  readonly battlefieldId: string | null;
  /** Targets selected by the UI (for targeted effects). */
  readonly selectedTargets: readonly string[];
  /** Whether an additional cost was paid (for conditional effects). */
  readonly additionalCostPaid: boolean;
  /** The controller's current XP (for Level checks). */
  readonly xp: number;
  /** Cards played this turn by the controller (for Legion checks). */
  readonly cardsPlayedThisTurn: number;
  /** Track which CHOOSE options have been used this turn. */
  readonly chosenThisTurn: readonly string[];
  /** Track which card IDs have already triggered (for FIRST_TIME_THIS_TURN). */
  readonly triggeredThisTurn: ReadonlySet<string>;
}

/**
 * Create a default context for resolving effects.
 */
export function createEffectContext(
  boardState: ResolverBoardState,
  cardDefs: ReadonlyMap<string, CardDefinition>,
  sourceCardId: string,
  sourceOwnerId: string,
  overrides?: Partial<EffectContext>,
): EffectContext {
  const card = boardState.cards[sourceCardId] as ResolverBoardState['cards'][string] | undefined;
  return {
    boardState,
    cardDefs,
    sourceCardId,
    sourceOwnerId,
    battlefieldId: card?.battlefieldId ?? null,
    selectedTargets: [],
    additionalCostPaid: false,
    xp: card?.counters?.['XP'] ?? 0,
    cardsPlayedThisTurn: 0,
    chosenThisTurn: [],
    triggeredThisTurn: new Set<string>(),
    ...overrides,
  };
}
