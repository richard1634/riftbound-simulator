import type { CardDefinition } from './types.js';

/**
 * Card definition registry.
 * Stores all known card definitions for lookup during gameplay.
 */
export class CardRegistry {
  private readonly definitions = new Map<string, CardDefinition>();

  /** Register a card definition. */
  register(card: CardDefinition): void {
    this.definitions.set(card.id, card);
  }

  /** Register multiple card definitions. */
  registerAll(cards: CardDefinition[]): void {
    for (const card of cards) {
      this.register(card);
    }
  }

  /** Get a card definition by ID. */
  get(id: string): CardDefinition | undefined {
    return this.definitions.get(id);
  }

  /** Get all registered definitions. */
  getAll(): CardDefinition[] {
    return [...this.definitions.values()];
  }

  /** Get the internal map (for passing to reducer). */
  getMap(): ReadonlyMap<string, CardDefinition> {
    return this.definitions;
  }

  /** Get count of registered definitions. */
  get size(): number {
    return this.definitions.size;
  }
}
