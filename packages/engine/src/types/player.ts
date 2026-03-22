import { CardStatus, Domain, Zone } from './enums.js';

/**
 * A specific card instance in the game — wraps a CardDefinition with runtime state.
 */
export interface CardInstance {
  readonly instanceId: string;
  readonly definitionId: string;
  readonly ownerId: string;
  readonly zone: Zone;
  readonly status: CardStatus;
  readonly damage: number;
  readonly attachedTo: string | null;       // instanceId of card this is attached to
  readonly attachments: readonly string[];  // instanceIds of attached cards (gear)
  readonly battlefieldId: string | null;    // which battlefield the unit is on
  readonly turnPlayed: number | null;       // turn this card entered play
}

/**
 * A player's resource pool for the current turn.
 */
export interface ResourcePool {
  readonly energy: number;
  readonly power: Readonly<Record<Domain, number>>;
}

/**
 * Per-player game state.
 */
export interface PlayerState {
  readonly id: string;
  readonly name: string;
  readonly score: number;

  // Legend (always in play)
  readonly legendDefinitionId: string;
  readonly chosenChampionDefinitionId: string;
  readonly domains: readonly [Domain, Domain];

  // Zones — arrays of CardInstance instanceIds
  readonly deck: readonly string[];
  readonly hand: readonly string[];
  readonly runeDeck: readonly string[];
  readonly runePool: readonly string[];
  readonly field: readonly string[];
  readonly base: readonly string[];
  readonly graveyard: readonly string[];

  // Resources
  readonly resources: ResourcePool;

  // Turn tracking
  readonly mainDeckCardsPlayedThisTurn: number;
  readonly hasChanneled: boolean;
  readonly hasDrawn: boolean;

  // First turn flag (second player channels 3 runes on turn 1)
  readonly isGoingSecond: boolean;
}

/**
 * Create an empty resource pool.
 */
export function emptyResourcePool(): ResourcePool {
  return {
    energy: 0,
    power: {
      [Domain.FURY]: 0,
      [Domain.CALM]: 0,
      [Domain.MIND]: 0,
      [Domain.BODY]: 0,
      [Domain.CHAOS]: 0,
      [Domain.ORDER]: 0,
    },
  };
}
