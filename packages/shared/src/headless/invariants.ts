/**
 * State invariant checks — run after every action to catch corruption.
 * Throws immediately on violation so bad state never propagates to training.
 */

import type { BoardState } from '../freeplay/boardState.js';

export class InvariantViolation extends Error {
  constructor(message: string, public readonly state: BoardState) {
    super(`INVARIANT VIOLATION: ${message}`);
  }
}

/**
 * Check all state invariants. Throws InvariantViolation on failure.
 */
export function checkInvariants(state: BoardState): void {
  // 1. All card IDs in player zones exist in the cards map
  for (const player of state.players) {
    for (const zone of ['hand', 'deck', 'field', 'base', 'graveyard', 'runePool', 'runeDeck'] as const) {
      for (const cardId of player[zone]) {
        if (!state.cards[cardId]) {
          throw new InvariantViolation(
            `Player ${player.id} zone "${zone}" references card "${cardId}" that doesn't exist in cards map`,
            state,
          );
        }
      }
    }
  }

  // 2. No card ID appears in multiple zones
  const seenIds = new Map<string, string>(); // cardId → "playerId:zone"
  for (const player of state.players) {
    for (const zone of ['hand', 'deck', 'field', 'base', 'graveyard', 'runePool', 'runeDeck'] as const) {
      for (const cardId of player[zone]) {
        const location = `${player.id}:${zone}`;
        const existing = seenIds.get(cardId);
        if (existing) {
          throw new InvariantViolation(
            `Card "${cardId}" appears in both "${existing}" and "${location}"`,
            state,
          );
        }
        seenIds.set(cardId, location);
      }
    }
  }

  // 3. Battlefield unit lists only contain cards that are in the cards map and on field
  for (const bf of state.battlefields) {
    for (const unitId of bf.units) {
      const card = state.cards[unitId];
      if (!card) {
        throw new InvariantViolation(
          `Battlefield "${bf.id}" references unit "${unitId}" that doesn't exist`,
          state,
        );
      }
      if (card.battlefieldId !== bf.id) {
        throw new InvariantViolation(
          `Battlefield "${bf.id}" lists unit "${unitId}" but card.battlefieldId is "${card.battlefieldId}"`,
          state,
        );
      }
    }
  }

  // 4. Cards with battlefieldId should be listed in that battlefield's units
  for (const [cardId, card] of Object.entries(state.cards)) {
    if (card.battlefieldId) {
      const bf = state.battlefields.find(b => b.id === card.battlefieldId);
      if (!bf) {
        throw new InvariantViolation(
          `Card "${cardId}" has battlefieldId "${card.battlefieldId}" but no such battlefield exists`,
          state,
        );
      }
      if (!bf.units.includes(cardId)) {
        throw new InvariantViolation(
          `Card "${cardId}" has battlefieldId "${card.battlefieldId}" but isn't in that battlefield's units list`,
          state,
        );
      }
    }
  }

  // 5. Scores are non-negative
  for (const player of state.players) {
    if (player.score < 0) {
      throw new InvariantViolation(
        `Player ${player.id} has negative score: ${player.score}`,
        state,
      );
    }
  }

  // 6. Active player index is valid
  if (state.activePlayerIndex < 0 || state.activePlayerIndex >= state.players.length) {
    throw new InvariantViolation(
      `Invalid activePlayerIndex: ${state.activePlayerIndex} (${state.players.length} players)`,
      state,
    );
  }
}
