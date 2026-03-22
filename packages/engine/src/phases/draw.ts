import type { GameState } from '../state.js';
import { Phase, Zone } from '../types/enums.js';
import { getActivePlayer, updatePlayer, updateCard, addLogEntry } from '../state-helpers.js';
import { emptyResourcePool } from '../types/player.js';

/**
 * Phase D: Draw
 * Draw 1 card from main deck.
 * Clear resource pool (energy/power reset).
 */
export function executeDraw(state: GameState): GameState {
  const activePlayer = getActivePlayer(state);
  const playerIndex = state.activePlayerIndex;

  let newState = state;
  const cardsToDraw = state.config.cardsPerTurn;

  // Special: first player doesn't draw on turn 1 in 4-player
  const skipDraw = state.config.playerCount === 4 && state.turn === 1 && playerIndex === 0;

  if (!skipDraw) {
    const newDeck = [...activePlayer.deck];
    const newHand = [...activePlayer.hand];

    for (let i = 0; i < cardsToDraw && newDeck.length > 0; i++) {
      const cardId = newDeck.shift();
      if (cardId) {
        newHand.push(cardId);
        newState = updateCard(newState, cardId, { zone: Zone.HAND });
      }
    }

    newState = updatePlayer(newState, playerIndex, {
      deck: newDeck,
      hand: newHand,
      hasDrawn: true,
    });

    newState = addLogEntry(
      newState,
      `${activePlayer.name} draws ${cardsToDraw} card(s). (${newDeck.length} remaining in deck)`,
    );
  }

  // Clear resource pools at draw phase
  newState = updatePlayer(newState, playerIndex, {
    resources: emptyResourcePool(),
  });

  // Advance to Action phase
  return {
    ...newState,
    phase: Phase.ACTION,
  };
}
