import type { Domain } from '@riftbound/engine';

/**
 * A player's deck list for starting a game.
 */
export interface DeckList {
  legendDefinitionId: string;
  championDefinitionId: string;
  domains: [Domain, Domain];
  mainDeck: string[];       // card definitionIds (40 cards)
  runeDeck: string[];       // card definitionIds (12 runes)
  battlefields: string[];   // card definitionIds (3 battlefields, 2 used in 2p)
}
