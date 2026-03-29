/**
 * Turn orchestration — pure functions for the ABCD phase cycle.
 *
 * Each function takes a BoardState, applies the appropriate BoardActions
 * via boardReducer, and returns the new state. No UI, no React, no side effects.
 */

import type { BoardState } from '../freeplay/boardState.js';
import type { BoardAction } from '../freeplay/boardAction.js';
import { boardReducer } from '../freeplay/boardReducer.js';

/**
 * Apply a sequence of BoardActions to a BoardState, returning the final state.
 */
export function applyActions(state: BoardState, actions: readonly BoardAction[]): BoardState {
  let s = state;
  for (const action of actions) {
    s = boardReducer(s, action);
  }
  return s;
}

/**
 * A — Awaken phase: ready (untap) all cards for the active player.
 */
export function executeAwaken(state: BoardState): BoardState {
  const player = state.players[state.activePlayerIndex];
  if (!player) return state;
  return boardReducer(state, { type: 'UNTAP_ALL', playerId: player.id });
}

/**
 * B — Beginning phase: score 1 point per controlled battlefield.
 * Returns the new state and how many points were scored.
 */
export function executeBeginning(state: BoardState): { state: BoardState; pointsScored: number } {
  const player = state.players[state.activePlayerIndex];
  if (!player) return { state, pointsScored: 0 };

  let pointsScored = 0;
  for (const bf of state.battlefields) {
    if (bf.controlledBy === player.id) pointsScored++;
  }

  if (pointsScored > 0) {
    const newScore = player.score + pointsScored;
    const newState = boardReducer(state, {
      type: 'SET_SCORE', playerId: player.id, targetPlayerId: player.id, score: newScore,
    });
    return { state: newState, pointsScored };
  }

  return { state, pointsScored: 0 };
}

/**
 * C — Channel phase: draw runes from rune deck to rune pool.
 * Second player gets 3 runes on turn 1, everyone else gets 2.
 */
export function executeChannel(state: BoardState): BoardState {
  const player = state.players[state.activePlayerIndex];
  if (!player) return state;

  const isSecondPlayerFirstTurn = state.turnNumber === 1 && state.activePlayerIndex === 1;
  const runeCount = isSecondPlayerFirstTurn ? 3 : 2;

  return boardReducer(state, { type: 'DRAW_RUNE', playerId: player.id, count: runeCount });
}

/**
 * D — Draw phase: draw 1 card from deck.
 * First player skips draw on turn 1.
 */
export function executeDraw(state: BoardState): BoardState {
  const player = state.players[state.activePlayerIndex];
  if (!player) return state;

  const isFirstPlayerFirstTurn = state.turnNumber === 1 && state.activePlayerIndex === 0;
  if (isFirstPlayerFirstTurn) return state;

  return boardReducer(state, { type: 'DRAW_CARD', playerId: player.id, count: 1 });
}

/**
 * Run the full ABCD phase sequence for the start of a turn.
 * Returns the new state and whether the game was won (score >= 8).
 */
export function executeStartOfTurn(state: BoardState): { state: BoardState; winner: string | null } {
  // A — Awaken
  let s = executeAwaken(state);

  // B — Beginning (scoring)
  const { state: afterBeginning } = executeBeginning(s);
  s = afterBeginning;

  // Check win condition
  const player = s.players[s.activePlayerIndex];
  if (player && player.score >= 8) {
    return { state: s, winner: player.id };
  }

  // C — Channel runes
  s = executeChannel(s);

  // D — Draw card
  s = executeDraw(s);

  return { state: s, winner: null };
}

/**
 * End-of-turn cleanup (rule 317.2-317.3):
 * - Heal all units (set damage to 0)
 * - Expire "this turn" effects (clear temporary keywords, status markers, might modifiers)
 */
export function executeEndOfTurnCleanup(state: BoardState): BoardState {
  const actions: BoardAction[] = [];

  // Heal all units on the board (both players)
  for (const player of state.players) {
    for (const cardId of [...player.field, ...player.base]) {
      const card = state.cards[cardId];
      if (!card) continue;
      // Heal damage
      if (card.damage > 0) {
        actions.push({ type: 'SET_DAMAGE', playerId: card.ownerId, cardInstanceId: cardId, damage: 0 });
      }
      // Clear temporary might modifiers
      if (card.mightModifier !== 0) {
        actions.push({ type: 'SET_MIGHT_MODIFIER', playerId: card.ownerId, cardInstanceId: cardId, modifier: 0 });
      }
      // Clear STUNNED status (rule 410.1.d: stunned lost at beginning of next ending step)
      if (card.statusMarkers.includes('STUNNED')) {
        actions.push({ type: 'REMOVE_STATUS_MARKER', playerId: card.ownerId, cardInstanceId: cardId, marker: 'STUNNED' });
      }
      // Clear granted keywords (temporary ones from "this turn" effects)
      for (const kw of card.keywords) {
        actions.push({ type: 'REMOVE_KEYWORD', playerId: card.ownerId, cardInstanceId: cardId, keyword: kw });
      }
    }
  }

  return applyActions(state, actions);
}

/**
 * Special case: first turn of the game for player 1.
 * Only channels 2 runes, no draw, no scoring.
 */
export function executeFirstTurnSetup(state: BoardState): BoardState {
  const player = state.players[0];
  if (!player) return state;
  return boardReducer(state, { type: 'DRAW_RUNE', playerId: player.id, count: 2 });
}
