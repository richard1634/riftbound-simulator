/**
 * Bridge utilities for converting free-play BoardState to the engine's ResolverBoardState.
 * This allows the effect resolver to work with the shared BoardState type used by
 * both the client UI and the headless game loop.
 */

import type { ResolverBoardState } from './board-types.js';

/**
 * Minimal BoardState interface — matches the shape from @riftbound/shared
 * without creating a circular dependency.
 */
export interface BoardStateLike {
  players: ReadonlyArray<{
    id: string;
    name: string;
    score: number;
    hand: readonly string[];
    deck: readonly string[];
    field: readonly string[];
    base: readonly string[];
    graveyard: readonly string[];
    runePool: readonly string[];
    runeDeck: readonly string[];
  }>;
  cards: Readonly<Record<string, any>>;
  battlefields: ReadonlyArray<{ id: string; definitionId: string; controlledBy: string | null; units: readonly string[] }>;
  showdown: { battlefieldId: string } | null;
}

/**
 * Convert a BoardState (or compatible shape) to the lightweight ResolverBoardState
 * used by the effect resolver.
 */
export function toResolverState(boardState: BoardStateLike): ResolverBoardState {
  return {
    players: boardState.players.map(p => ({
      id: p.id,
      name: p.name,
      score: p.score,
      hand: [...p.hand],
      deck: [...p.deck],
      field: [...p.field],
      base: [...p.base],
      graveyard: [...p.graveyard],
      runePool: [...p.runePool],
      runeDeck: [...p.runeDeck],
    })) as [any, any],
    cards: boardState.cards as any,
    battlefields: boardState.battlefields as any,
    showdown: boardState.showdown ? { battlefieldId: boardState.showdown.battlefieldId } : null,
  };
}
