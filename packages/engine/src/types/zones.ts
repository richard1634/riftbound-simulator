/**
 * Represents a battlefield location in the game.
 */
export interface BattlefieldState {
  readonly id: string;
  readonly definitionId: string;
  readonly controlledBy: string | null;  // player ID or null if uncontrolled
  readonly units: readonly string[];     // CardInstance instanceIds on this battlefield
}

/**
 * An entry in the chain (stack). Resolves LIFO.
 */
export interface ChainEntry {
  readonly id: string;
  readonly sourceCardInstanceId: string | null;  // null for triggered abilities
  readonly sourcePlayerId: string;
  readonly abilityId: string | null;
  readonly targets: readonly string[];
  readonly type: 'SPELL' | 'ABILITY';
}

/**
 * A log entry for replay/UI purposes.
 */
export interface LogEntry {
  readonly turn: number;
  readonly playerIndex: number;
  readonly message: string;
  readonly timestamp: number;
}
