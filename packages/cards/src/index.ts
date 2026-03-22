import cardsData from './data/cards.json' with { type: 'json' };
import type { CardDefinition } from '@riftbound/engine';
import { CardRegistry } from '@riftbound/engine';

/**
 * All imported card definitions.
 */
export const allCards: CardDefinition[] = cardsData as unknown as CardDefinition[];

/**
 * Create a CardRegistry pre-loaded with all imported cards.
 */
export function createCardRegistry(): CardRegistry {
  const registry = new CardRegistry();
  registry.registerAll(allCards);
  return registry;
}

/**
 * Get card definitions filtered by set.
 */
export function getCardsBySet(setCode: string): CardDefinition[] {
  return allCards.filter(c => c.set === setCode);
}

/**
 * Get card definitions filtered by type.
 */
export function getCardsByType(cardType: string): CardDefinition[] {
  return allCards.filter(c => c.cardType === cardType);
}
