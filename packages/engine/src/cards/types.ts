import { CardType, Domain, Keyword, Rarity, SpellSpeed } from '../types/enums.js';
import type { StructuredAbility } from '../effects/types.js';

/**
 * Static card definition — describes a card template from the card database.
 * Immutable. Shared across all instances of the same card.
 */
export interface CardDefinition {
  readonly id: string;
  readonly name: string;
  readonly set: string;
  readonly collectorNumber: string;
  readonly cardType: CardType;
  readonly domains: readonly Domain[];
  readonly rarity: Rarity;

  // Costs
  readonly energyCost: number;
  readonly powerCost: number;

  // Stats (units only)
  readonly might: number | null;

  // Keywords and abilities
  readonly keywords: readonly KeywordInstance[];
  readonly abilities: readonly AbilityDefinition[];

  // Text
  readonly text: string;
  readonly flavorText: string;

  // Spell speed (spells only)
  readonly spellSpeed: SpellSpeed | null;

  // Art
  readonly imageUrl: string;
  readonly thumbnailUrl: string;
  readonly artist: string;

  // Champion-specific
  readonly championName: string | null;
  readonly isSignature: boolean;

  // Structured effects (replaces text-based parsing)
  readonly structuredAbilities?: readonly StructuredAbility[];
}

/**
 * A keyword with optional numeric value (e.g., SHIELD 2, ASSAULT 1).
 */
export interface KeywordInstance {
  readonly keyword: Keyword;
  readonly value: number | null;
}

/**
 * An ability on a card (triggered, activated, or static).
 */
export interface AbilityDefinition {
  readonly id: string;
  readonly type: 'TRIGGERED' | 'ACTIVATED' | 'STATIC';
  readonly text: string;
  readonly cost: AbilityCost | null;
  readonly effect: EffectDefinition;
}

/**
 * Cost to activate an ability.
 */
export interface AbilityCost {
  readonly energy: number;
  readonly power: number;
  readonly exhaust: boolean;
}

/**
 * An effect produced by an ability or spell.
 * Uses a type discriminator for extensibility.
 */
export interface EffectDefinition {
  readonly type: string;
  readonly params: Record<string, unknown>;
}
