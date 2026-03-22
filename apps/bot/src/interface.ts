import type { GameState, GameAction } from '@riftbound/engine';

/**
 * Interface for AI bot players.
 * A bot observes the visible game state and legal actions, then picks one.
 */
export interface BotPlayer {
  /** Human-readable name for this bot implementation. */
  readonly name: string;

  /**
   * Given the visible game state and list of legal actions,
   * choose an action to take.
   *
   * @param visibleState - Game state filtered for fog of war (opponent hand hidden)
   * @param legalActions - All actions the bot is allowed to take right now
   * @returns The chosen action
   */
  chooseAction(
    visibleState: GameState,
    legalActions: GameAction[],
  ): Promise<GameAction>;
}
