import type { GameState } from '../state.js';
import { Phase } from '../types/enums.js';
import { getActivePlayer, updatePlayer, addLogEntry } from '../state-helpers.js';

/**
 * Phase B: Beginning
 * Score 1 point for each battlefield the active player controls.
 * Resolve start-of-turn effects (TODO: trigger system).
 */
export function executeBeginning(state: GameState): GameState {
  const activePlayer = getActivePlayer(state);
  const playerIndex = state.activePlayerIndex;

  // Count controlled battlefields
  const controlledBattlefields = state.battlefields.filter(
    bf => bf.controlledBy === activePlayer.id,
  );
  const pointsScored = controlledBattlefields.length;

  let newState = state;

  if (pointsScored > 0) {
    const newScore = activePlayer.score + pointsScored;
    newState = updatePlayer(newState, playerIndex, { score: newScore });
    newState = addLogEntry(
      newState,
      `${activePlayer.name} scores ${pointsScored} point(s) from held battlefields. (Total: ${newScore})`,
    );

    // Check win condition (scoring from holding)
    if (newScore >= newState.config.winScore) {
      return {
        ...newState,
        phase: Phase.GAME_OVER,
        winner: activePlayer.id,
      };
    }
  }

  // Auto-advance to Channel phase
  return { ...newState, phase: Phase.CHANNEL };
}
