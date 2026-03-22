import type { GameState } from '../state.js';
import { Phase, Zone, CardStatus } from '../types/enums.js';
import { getActivePlayer, updatePlayer, updateCard, addLogEntry } from '../state-helpers.js';

/**
 * Phase C: Channel
 * Draw runes from rune deck into rune pool.
 * Standard: 2 runes per turn.
 * Special: Second player channels 3 on their first turn.
 */
export function executeChannel(state: GameState): GameState {
  const activePlayer = getActivePlayer(state);
  const playerIndex = state.activePlayerIndex;

  // Determine how many runes to channel
  let runeCount = state.config.runesPerTurn;
  if (state.turn === 1 && activePlayer.isGoingSecond) {
    runeCount = 3;
  }

  // Can't channel more runes than available in rune deck
  runeCount = Math.min(runeCount, activePlayer.runeDeck.length);

  let newState = state;
  const newRuneDeck = [...activePlayer.runeDeck];
  const newRunePool = [...activePlayer.runePool];

  for (let i = 0; i < runeCount; i++) {
    const runeId = newRuneDeck.shift();
    if (runeId) {
      newRunePool.push(runeId);
      newState = updateCard(newState, runeId, {
        zone: Zone.RUNE_POOL,
        status: CardStatus.READY,
      });
    }
  }

  newState = updatePlayer(newState, playerIndex, {
    runeDeck: newRuneDeck,
    runePool: newRunePool,
    hasChanneled: true,
  });

  newState = addLogEntry(
    newState,
    `${activePlayer.name} channels ${runeCount} rune(s). (${newRunePool.length} runes in pool)`,
  );

  // Auto-advance to Draw phase
  return { ...newState, phase: Phase.DRAW };
}
