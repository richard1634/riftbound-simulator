import type { FreePlayCardInstance } from './boardState.js';

/**
 * Card definition stats needed for display calculations.
 */
export interface CardStats {
  might: number | null;
  energyCost: number;
  keywords: readonly { keyword: string; value: number | null }[];
}

/**
 * Computed effective stats for a card, combining base stats + modifiers + gear bonuses.
 * This is what the UI should display.
 */
export interface EffectiveCardStats {
  /** Base might from card definition. Null for non-units. */
  baseMight: number | null;
  /** Manual buff/debuff modifier (from spells, abilities). */
  mightModifier: number;
  /** Automatic bonus from attached gear. */
  gearMightBonus: number;
  /** Total effective might = base + modifier + gearBonus. Null for non-units. */
  effectiveMight: number | null;
  /** Bonus from ASSAULT/SHIELD keywords (combat-only, not in effectiveMight). */
  keywordMightBonus: number;
  /** Current damage on this card. */
  damage: number;
  /** Remaining health = effectiveMight - damage. Null for non-units. */
  remainingHealth: number | null;
  /** All active keywords: from card definition + manually added + from gear. */
  allKeywords: string[];
  /** All status markers. */
  statusMarkers: readonly string[];
  /** Whether the card should be considered "dead" (damage >= effectiveMight). */
  isLethal: boolean;
}

/**
 * Compute the effective stats for a card instance.
 * Call this in the UI to get the displayed values.
 *
 * @param card - The card instance from board state
 * @param baseStats - The card's base stats from its CardDefinition
 */
export function getEffectiveStats(
  card: FreePlayCardInstance,
  baseStats: CardStats,
): EffectiveCardStats {
  const baseMight = baseStats.might;
  const effectiveMight = baseMight !== null
    ? baseMight + card.mightModifier + card.gearMightBonus
    : null;

  // Combine all keywords: from definition + manually added + from gear (deduplicated)
  const definitionKeywords = baseStats.keywords.map(k =>
    k.value !== null ? `${k.keyword} ${k.value}` : k.keyword,
  );
  const allKeywords = [...new Set([
    ...definitionKeywords,
    ...card.keywords,
    ...card.gearKeywords,
  ])];

  // Combat-only keyword bonuses (Assault/Shield)
  let keywordMightBonus = 0;
  for (const kw of allKeywords) {
    if (kw.startsWith('ASSAULT')) {
      keywordMightBonus += parseInt(kw.split(' ')[1] ?? '1', 10);
    } else if (kw.startsWith('SHIELD')) {
      keywordMightBonus += parseInt(kw.split(' ')[1] ?? '1', 10);
    }
  }

  const remainingHealth = effectiveMight !== null
    ? effectiveMight - card.damage
    : null;

  const isLethal = remainingHealth !== null && remainingHealth <= 0;

  return {
    baseMight,
    mightModifier: card.mightModifier,
    gearMightBonus: card.gearMightBonus,
    effectiveMight,
    keywordMightBonus,
    damage: card.damage,
    remainingHealth,
    allKeywords,
    statusMarkers: card.statusMarkers,
    isLethal,
  };
}
