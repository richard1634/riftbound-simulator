/**
 * Re-export legal moves from @riftbound/shared.
 * Client-specific wrapper that provides cardsPlayedThisTurn from the Zustand store.
 */
import type { BoardState } from '@riftbound/shared';
import type { CardDefinition } from '@riftbound/engine';
import { useGameStore } from '../state/gameStore';
import {
  getLegalMoves as getLegalMovesCore,
  getCostReduction as getCostReductionCore,
} from '@riftbound/shared';

// Re-export types and pure functions directly
export type { LegalMove, LegalMoveContext } from '@riftbound/shared';
export { getEffectiveMight, getBattlefieldMight } from '@riftbound/shared';

/**
 * Client wrapper for getLegalMoves that auto-injects cardsPlayedThisTurn from Zustand store.
 */
export function getLegalMoves(
  boardState: BoardState,
  playerId: string,
  cardDefs: Map<string, CardDefinition>,
  inChain: boolean = false,
  hasPriority: boolean = true,
): ReturnType<typeof getLegalMovesCore> {
  const { cardsPlayedThisTurn, holdingScoreThisTurn, enemyDiedThisTurn } = useGameStore.getState();
  return getLegalMovesCore(boardState, playerId, cardDefs, inChain, hasPriority, { cardsPlayedThisTurn, holdingScoreThisTurn, enemyDiedThisTurn });
}

/**
 * Client wrapper for getCostReduction that auto-injects turn context from Zustand store.
 */
export function getCostReduction(
  def: CardDefinition,
  boardState: BoardState,
  playerId: string,
  cardDefs: Map<string, CardDefinition>,
): number {
  const { cardsPlayedThisTurn, holdingScoreThisTurn, enemyDiedThisTurn } = useGameStore.getState();
  return getCostReductionCore(def, boardState, playerId, cardDefs, { cardsPlayedThisTurn, holdingScoreThisTurn, enemyDiedThisTurn });
}
