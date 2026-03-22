import type { GameState, GameAction } from '@riftbound/engine';
import type { BotPlayer } from './interface.js';

/**
 * A bot that picks a random legal action.
 * Useful as a baseline and for testing.
 */
export class RandomBot implements BotPlayer {
  readonly name = 'RandomBot';

  async chooseAction(
    _visibleState: GameState,
    legalActions: GameAction[],
  ): Promise<GameAction> {
    if (legalActions.length === 0) {
      throw new Error('No legal actions available');
    }
    const index = Math.floor(Math.random() * legalActions.length);
    return legalActions[index]!;
  }
}
