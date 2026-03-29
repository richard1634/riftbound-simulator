/**
 * Core Set Filter — returns only cards whose effects are fully automated.
 *
 * Cards with MANUAL, DYNAMIC_MIGHT, COST_REDUCTION, COST_MODIFIER_AURA, or
 * other log-only / UI-dependent effect types are excluded. The resulting set
 * is safe for headless AI play: every effect resolves deterministically into
 * board actions without human interpretation.
 */

import type { CardDefinition } from '../cards/types.js';
import type { StructuredAbility, StructuredEffect } from '../effects/types.js';

// ── Effect types that require human interpretation or produce no actions ──

const UNSAFE_EFFECT_TYPES: ReadonlySet<string> = new Set([
  // Catch-all manual
  'MANUAL',

  // Passive / declarative — computed as derived state, no board action produced
  'DYNAMIC_MIGHT',
  'COST_REDUCTION',
  'COST_MODIFIER_AURA',
  'AURA',
  'TRANSFORM',
  'REPLACEMENT',
  'BONUS_DAMAGE',

  // UI-driven — require player interaction the headless loop can't handle
  'REVEAL',
  'CREATE_BATTLEFIELD_TOKEN',
  'ATTACH_EQUIPMENT',
  'ATTACH_TO_UNIT',

  // Log-only manual actions
  'RE_TRIGGER_CONQUER',
  'MOVE_UNITS_TO_BF',
  'WIN_CONDITION',
  'RESTRICTION',
  'EXTRA_HIDDEN_SLOT',
  'MASS_CHOOSE_AND_RECYCLE',
  'SCORING_RESTRICTION',
  'CONDITIONAL_SACRIFICE_GEAR',
  'OPPONENT_CHOOSE_KILL',
  'MARK_FOR_DEATH',
  'PLAY_RESTRICTION',
  'MASS_REVEAL_BANISH_PLAY',
  'MOVE_SELF_WITH',
  'VICTORY_SCORE_MODIFIER',
  'ADD_RESOURCE',
  'ADDITIONAL_PLAY_COST',
  'PLAY_RESTRICTION_OVERRIDE',
  'OPTIONAL_ADDITIONAL_COST',
  'COPY_ALL_ABILITIES',
  'DEATHKNELL_EXTRA_TRIGGER',
  'OPTIONAL_SELF_SACRIFICE',
  'BONUS_DAMAGE_ZONE',
  'REPLACE_BATTLEFIELD',
  'OPPONENT_REVEAL_AND_BANISH',
  'REVEAL_UNTIL',
  'PLAY_BANISHED_UNITS',

  // Semi-automated — produce special log strings that need UI handling
  'SET_BOARD_FLAG',
  'OPTIONAL_PAY_TO_SCORE',
  'PLAY_FROM_HAND',
]);

/**
 * Check if a single effect is safe for headless play.
 */
function isEffectSafe(effect: StructuredEffect): boolean {
  return !UNSAFE_EFFECT_TYPES.has(effect.type);
}

/**
 * Check if all effects in an ability are safe for headless play.
 */
function isAbilitySafe(ability: StructuredAbility): boolean {
  return ability.effects.every(isEffectSafe);
}

/**
 * Check if a card is safe for headless AI play.
 * A card is safe if it has no structuredAbilities (vanilla card),
 * or if ALL of its structured abilities use only automated effect types.
 */
export function isCoreSetCard(card: CardDefinition): boolean {
  if (!card.structuredAbilities || card.structuredAbilities.length === 0) {
    return true; // Vanilla card — no effects to worry about
  }
  return card.structuredAbilities.every(isAbilitySafe);
}

/**
 * Filter a card list to only core set cards (fully automated effects).
 */
export function filterCoreSet(allCards: readonly CardDefinition[]): CardDefinition[] {
  return allCards.filter(isCoreSetCard);
}

/**
 * Build a lookup set of core set card IDs for fast membership testing.
 */
export function buildCoreSetIndex(allCards: readonly CardDefinition[]): ReadonlySet<string> {
  const index = new Set<string>();
  for (const card of allCards) {
    if (isCoreSetCard(card)) {
      index.add(card.id);
    }
  }
  return index;
}

/**
 * Validate that a deck only contains core set cards.
 * Returns an array of card IDs that are NOT in the core set (empty = valid).
 */
export function validateDeckCoreSet(
  deckCardIds: readonly string[],
  coreSetIndex: ReadonlySet<string>,
): string[] {
  return deckCardIds.filter(id => !coreSetIndex.has(id));
}

export { UNSAFE_EFFECT_TYPES };
