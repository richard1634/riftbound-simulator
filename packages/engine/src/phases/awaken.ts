import type { GameState } from '../state.js';
import { CardStatus, Phase } from '../types/enums.js';
import { getActivePlayer, updateCard, addLogEntry } from '../state-helpers.js';

/**
 * Phase A: Awaken
 * Ready (untap) all exhausted cards owned by the active player.
 */
export function executeAwaken(state: GameState): GameState {
  const activePlayer = getActivePlayer(state);

  // Ready all cards in rune pool, field, and base
  const playerCardIds = [
    ...activePlayer.runePool,
    ...activePlayer.field,
    ...activePlayer.base,
  ];

  let newState = state;
  for (const instanceId of playerCardIds) {
    const card = newState.cards[instanceId];
    if (card && card.status === CardStatus.EXHAUSTED) {
      newState = updateCard(newState, instanceId, { status: CardStatus.READY });
    }
  }

  newState = addLogEntry(newState, `${activePlayer.name} readies all cards.`);

  // Auto-advance to Beginning phase
  return { ...newState, phase: Phase.BEGINNING };
}
