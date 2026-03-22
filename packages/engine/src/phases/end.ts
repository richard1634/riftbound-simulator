import type { GameState } from '../state.js';
import { Phase } from '../types/enums.js';
import { updatePlayer, addLogEntry } from '../state-helpers.js';
import { emptyResourcePool } from '../types/player.js';

/**
 * End Phase
 * Heal all unit damage, reset per-turn trackers, advance to next player.
 */
export function executeEnd(state: GameState): GameState {
  const playerIndex = state.activePlayerIndex;
  const player = state.players[playerIndex]!;

  let newState = state;

  // Reset per-turn state for the active player
  newState = updatePlayer(newState, playerIndex, {
    mainDeckCardsPlayedThisTurn: 0,
    hasChanneled: false,
    hasDrawn: false,
    resources: emptyResourcePool(),
  });

  // Heal all units (damage resets at end of turn)
  const newCards = { ...newState.cards };
  for (const instanceId of player.field) {
    const card = newCards[instanceId];
    if (card && card.damage > 0) {
      newCards[instanceId] = { ...card, damage: 0 };
    }
  }
  newState = { ...newState, cards: newCards };

  newState = addLogEntry(newState, `${player.name}'s turn ends.`);

  // Advance to next player
  const nextPlayerIndex = (playerIndex + 1) % state.players.length;
  const isNewRound = nextPlayerIndex === 0;
  const nextTurn = isNewRound ? state.turn + 1 : state.turn;

  return {
    ...newState,
    activePlayerIndex: nextPlayerIndex,
    priorityPlayerIndex: nextPlayerIndex,
    consecutivePasses: 0,
    turn: nextTurn,
    phase: Phase.AWAKEN,
  };
}
