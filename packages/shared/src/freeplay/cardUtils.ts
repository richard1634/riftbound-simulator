import type { FreePlayCardInstance, BoardState } from './boardState.js';
import type { CardDefinition } from '@riftbound/engine';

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
  /** Temporary buff/debuff modifier (cleared at end of turn). */
  mightModifier: number;
  /** Permanent buff/debuff modifier (persists across turns). */
  permanentMightModifier: number;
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
  boardState?: BoardState,
  cardDefs?: Map<string, CardDefinition>,
): EffectiveCardStats {
  const baseMight = baseStats.might;
  // Compute aura might bonus from friendly units AND battlefield STATIC effects
  let auraMightBonus = 0;
  if (baseMight !== null && boardState && cardDefs) {
    auraMightBonus = getAuraMightBonusForDisplay(card, boardState, cardDefs);
  }
  const effectiveMight = baseMight !== null
    ? baseMight + card.mightModifier + (card.permanentMightModifier ?? 0) + card.gearMightBonus + auraMightBonus
    : null;

  // Combine all keywords: from definition + manually added + from gear (deduplicated)
  const definitionKeywords = baseStats.keywords.map(k =>
    k.value !== null ? `${k.keyword} ${k.value}` : k.keyword,
  );
  const auraKeywords = boardState && cardDefs
    ? getAuraKeywordGrants(card, boardState, cardDefs)
    : [];
  const allKeywords = [...new Set([
    ...definitionKeywords,
    ...card.keywords,
    ...card.gearKeywords,
    ...auraKeywords,
  ])];

  // Combat-only keyword bonuses — these are contextual:
  // Assault adds damage when attacking, Shield adds HP when defending.
  // Neither should inflate the card's displayed might; combat.ts applies them.
  const keywordMightBonus = 0;

  const remainingHealth = effectiveMight !== null
    ? effectiveMight - card.damage
    : null;

  const isLethal = remainingHealth !== null && remainingHealth <= 0;

  return {
    baseMight,
    mightModifier: card.mightModifier,
    permanentMightModifier: card.permanentMightModifier ?? 0,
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

/**
 * Scan nearby units for AURA effects that grant keywords.
 * Returns keyword strings like "SHIELD", "ASSAULT 1", "GANKING", "VISION".
 */
function getAuraKeywordGrants(
  card: FreePlayCardInstance,
  boardState: BoardState,
  cardDefs: Map<string, CardDefinition>,
): string[] {
  const granted: string[] = [];

  for (const player of boardState.players) {
    for (const unitId of [...player.field, ...player.base]) {
      if (unitId === card.instanceId) continue;
      const auraCard = boardState.cards[unitId];
      if (!auraCard) continue;
      const auraDef = cardDefs.get(auraCard.definitionId);
      if (!auraDef) continue;

      for (const ability of (auraDef as any).structuredAbilities ?? []) {
        for (const effect of ability.effects ?? []) {
          if (effect.type !== 'AURA' || !effect.grantedEffects) continue;

          for (const ge of effect.grantedEffects) {
            if (ge.type !== 'GRANT_KEYWORD') continue;

            const scope = effect.target?.scope;
            const isFriendly = auraCard.ownerId === card.ownerId;
            const sameLocation = auraCard.battlefieldId && auraCard.battlefieldId === card.battlefieldId;

            let applies = false;
            if (scope === 'ALL_FRIENDLY' && isFriendly) applies = true;
            if (scope === 'ALL_FRIENDLY_AT_BF' && isFriendly && sameLocation) applies = true;
            if (scope === 'ALL_UNITS_AT_BF' && sameLocation) applies = true;
            if (scope === 'ALL_UNITS_HERE' && sameLocation) applies = true;

            if (applies) {
              const kw = ge.value != null ? `${ge.keyword} ${ge.value}` : ge.keyword;
              if (!granted.includes(kw)) granted.push(kw);
            }
          }
        }
      }
    }
  }

  return granted;
}

/**
 * Calculate might bonus from unit AURA effects AND battlefield STATIC BUFF_MIGHT effects.
 * Used by getEffectiveStats for UI display.
 */
function getAuraMightBonusForDisplay(
  card: FreePlayCardInstance,
  boardState: BoardState,
  cardDefs: Map<string, CardDefinition>,
): number {
  let bonus = 0;

  // 1. Unit-to-unit AURA might bonuses (same logic as legalMoves.getAuraMightBonus)
  for (const player of boardState.players) {
    for (const unitId of [...player.field, ...player.base]) {
      if (unitId === card.instanceId) continue;
      const auraCard = boardState.cards[unitId];
      if (!auraCard) continue;
      const auraDef = cardDefs.get(auraCard.definitionId);
      if (!auraDef) continue;

      for (const ability of (auraDef as any).structuredAbilities ?? []) {
        for (const effect of ability.effects ?? []) {
          if (effect.type !== 'AURA' || !effect.grantedEffects) continue;
          for (const granted of effect.grantedEffects) {
            if (granted.type !== 'BUFF_MIGHT' && granted.type !== 'DEBUFF_MIGHT') continue;
            const amount = granted.amount ?? 1;
            const scope = effect.target?.scope;
            const isFriendly = auraCard.ownerId === card.ownerId;
            const isEnemy = auraCard.ownerId !== card.ownerId;
            const sameLocation = auraCard.battlefieldId && auraCard.battlefieldId === card.battlefieldId;
            let applies = false;
            if (scope === 'ALL_FRIENDLY' && isFriendly) applies = true;
            if (scope === 'ALL_ENEMY' && isEnemy) applies = true;
            if (scope === 'ALL_FRIENDLY_AT_BF' && isFriendly && sameLocation) applies = true;
            if (scope === 'ALL_ENEMY_HERE' && isEnemy && sameLocation) applies = true;
            if (scope === 'ALL_UNITS_AT_BF' && sameLocation) applies = true;
            if (applies) {
              bonus += granted.type === 'DEBUFF_MIGHT' ? -amount : amount;
            }
          }
        }
      }
    }
  }

  // 2. Battlefield STATIC BUFF_MIGHT effects (e.g. Trifarian War Camp: "Units here have +1 Might")
  if (card.battlefieldId) {
    const bf = boardState.battlefields.find(b => b.id === card.battlefieldId);
    if (bf) {
      const bfDef = cardDefs.get(bf.definitionId);
      if (bfDef) {
        for (const ability of (bfDef as any).structuredAbilities ?? []) {
          if (ability.trigger?.kind !== 'STATIC') continue;
          for (const effect of ability.effects ?? []) {
            if (effect.type === 'BUFF_MIGHT') {
              const amount = effect.amount ?? 1;
              const loc = effect.target?.location;
              if (loc === 'HERE' || loc === 'BATTLEFIELD' || loc === 'ANY') {
                bonus += amount;
              }
            }
            if (effect.type === 'DEBUFF_MIGHT') {
              const amount = effect.amount ?? 1;
              const loc = effect.target?.location;
              if (loc === 'HERE' || loc === 'BATTLEFIELD' || loc === 'ANY') {
                bonus -= amount;
              }
            }
          }
        }
      }
    }
  }

  return bonus;
}
