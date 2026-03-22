import type { GameState } from './state.js';
import type { GameAction } from './action.js';
import type { CardDefinition } from './cards/types.js';
import { Phase } from './types/enums.js';
import {
  executeAwaken,
  executeBeginning,
  executeChannel,
  executeDraw,
  processAction,
  executeEnd,
} from './phases/index.js';

/**
 * The core game reducer.
 * Pure function: (state, action, cardDefs) => newState
 *
 * This IS the game engine. Everything else is plumbing.
 */
export function applyAction(
  state: GameState,
  action: GameAction,
  cardDefs: ReadonlyMap<string, CardDefinition>,
): GameState {
  // Record action in history
  let newState: GameState = {
    ...state,
    actionHistory: [...state.actionHistory, action],
  };

  // Game over — no actions allowed
  if (newState.phase === Phase.GAME_OVER) {
    return newState;
  }

  // Handle action based on current phase
  switch (newState.phase) {
    case Phase.ACTION:
      newState = processAction(newState, action, cardDefs);
      break;

    case Phase.END:
      newState = executeEnd(newState);
      break;

    default:
      // For ABCD phases, auto-advance is handled by advancePhases
      break;
  }

  // Auto-advance through ABCD phases if applicable
  newState = advancePhases(newState);

  return newState;
}

/**
 * Auto-advance through the automatic ABCD phases.
 * Keeps advancing until we hit a phase that requires player input (ACTION)
 * or the game ends.
 */
export function advancePhases(state: GameState): GameState {
  let current = state;

  // Safety limit to prevent infinite loops
  let iterations = 0;
  const MAX_ITERATIONS = 10;

  while (iterations < MAX_ITERATIONS) {
    iterations++;

    switch (current.phase) {
      case Phase.AWAKEN:
        current = executeAwaken(current);
        break;
      case Phase.BEGINNING:
        current = executeBeginning(current);
        break;
      case Phase.CHANNEL:
        current = executeChannel(current);
        break;
      case Phase.DRAW:
        current = executeDraw(current);
        break;
      case Phase.END:
        current = executeEnd(current);
        break;
      case Phase.ACTION:
      case Phase.GAME_OVER:
      case Phase.SETUP:
        return current; // Stop — needs player input or game is over
      default:
        return current;
    }
  }

  return current;
}
