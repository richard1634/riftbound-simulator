/**
 * Post-processing normalization for LLM-generated structured abilities.
 *
 * The LLM understands card text well but doesn't know the engine's internal
 * distinctions between similar effect types. This module applies deterministic
 * transformations to fix known mismatches.
 */

interface CardDef {
  id: string;
  name: string;
  cardType: string;
  text: string;
  keywords: { keyword: string; value: number | null }[];
  structuredAbilities?: any[];
  [key: string]: any;
}

interface NormalizationLog {
  cardId: string;
  cardName: string;
  rule: string;
  details: string;
}

/**
 * Normalize structured abilities on a card to match engine expectations.
 * Returns the normalized abilities and a log of changes made.
 */
export function normalizeStructuredAbilities(card: CardDef): { abilities: any[]; log: NormalizationLog[] } {
  const abilities = JSON.parse(JSON.stringify(card.structuredAbilities ?? []));
  const log: NormalizationLog[] = [];

  for (const ability of abilities) {
    // Rule 1: COST_MODIFIER → COST_REDUCTION for self-cost-reduction cards
    normalizeCostModifierToReduction(card, ability, log);

    // Rule 2: Condition kind normalization
    normalizeConditionKinds(card, ability, log);

    // Rule 3: Validate temporary flags on BUFF_MIGHT
    validateTemporaryFlags(card, ability, log);

    // Rule 4: ADD_RESOURCE → READY_RUNE for Seal cards with [Add]
    normalizeSealAddResource(card, ability, log);

    // Rule 5: Normalize Equip costs for gear cards
    normalizeEquipCost(card, ability, log);
  }

  return { abilities, log };
}

/**
 * Rule 1: Convert COST_MODIFIER with negative amount to COST_REDUCTION
 * when it's a self-cost-reduction (the card reducing its own cost).
 */
function normalizeCostModifierToReduction(card: CardDef, ability: any, log: NormalizationLog[]) {
  if (!ability.effects) return;

  for (let i = 0; i < ability.effects.length; i++) {
    const effect = ability.effects[i];
    if (effect.type !== 'COST_MODIFIER') continue;
    if (typeof effect.amount !== 'number' || effect.amount >= 0) continue;

    // Only convert self-cost-reduction (STATIC trigger, applies to self)
    // Cards that modify OTHER cards' costs (e.g., "your next spell costs 2 less") should stay as COST_MODIFIER
    const isSelfCostReduction =
      ability.trigger?.kind === 'STATIC' ||
      ability.trigger?.kind === 'ALWAYS' ||
      (effect.appliesTo === 'ALL_CARDS' && !effect.temporary);

    if (!isSelfCostReduction) continue;

    const reductionAmount = Math.abs(effect.amount);
    const reductionSource = inferReductionSource(card, ability, effect);

    ability.effects[i] = {
      type: 'COST_REDUCTION',
      reductionSource,
      amount: reductionAmount,
      ...(effect.minimumCost != null ? { minimumCost: effect.minimumCost } : {}),
      description: effect.description ?? ability.text,
    };

    log.push({
      cardId: card.id,
      cardName: card.name,
      rule: 'COST_MODIFIER→COST_REDUCTION',
      details: `amount: ${reductionAmount}, source: ${reductionSource.kind}`,
    });
  }
}

/**
 * Infer the reductionSource.kind from card context.
 */
function inferReductionSource(card: CardDef, ability: any, effect: any): { kind: string; description?: string; [key: string]: any } {
  const hasLegion = card.keywords?.some(k => k.keyword === 'LEGION');
  const conditionKind = ability.condition?.kind;
  const text = (card.text ?? '').toLowerCase();

  // LEGION keyword cards with PLAYED_CARD_THIS_TURN condition
  if (hasLegion || conditionKind === 'PLAYED_CARD_THIS_TURN' || conditionKind === 'LEGION') {
    return { kind: 'LEGION' };
  }

  // Text-based inference
  if (text.includes('trash') || text.includes('graveyard')) {
    return { kind: 'CARDS_IN_TRASH' };
  }
  if (text.includes('mighty') && text.includes('unit')) {
    return { kind: 'MIGHTY_UNITS' };
  }
  if (text.includes('holding') || text.includes('scored from holding')) {
    return { kind: 'HOLDING_SCORE_THIS_TURN' };
  }
  if (text.includes('card') && text.includes('played')) {
    return { kind: 'CARDS_PLAYED_THIS_TURN' };
  }
  if (conditionKind === 'SCORE_WITHIN_MARGIN') {
    return { kind: 'OPPONENT_SCORE_WITHIN', points: ability.condition?.margin ?? 3 };
  }
  if (conditionKind === 'CONTROLS_BATTLEFIELD') {
    return { kind: 'CONDITIONAL', description: 'Controls a battlefield' };
  }
  if (conditionKind === 'UNIT_HAS_TAG') {
    return { kind: 'CONTROLS_UNIT_TYPE', unitType: ability.condition?.tag ?? '' };
  }

  // Fallback
  return { kind: 'CONDITIONAL', description: ability.text ?? 'Conditional cost reduction' };
}

/**
 * Rule 2: Normalize condition kinds to match engine expectations.
 */
function normalizeConditionKinds(card: CardDef, ability: any, log: NormalizationLog[]) {
  if (!ability.condition) return;

  const hasLegion = card.keywords?.some(k => k.keyword === 'LEGION');

  // PLAYED_CARD_THIS_TURN on LEGION cards → LEGION
  if (ability.condition.kind === 'PLAYED_CARD_THIS_TURN' && hasLegion) {
    // Only normalize for cost-reduction abilities, not for triggered effects
    const hasCostEffect = ability.effects?.some((e: any) =>
      e.type === 'COST_REDUCTION' || e.type === 'COST_MODIFIER'
    );
    if (hasCostEffect) {
      const oldKind = ability.condition.kind;
      ability.condition.kind = 'LEGION';
      log.push({
        cardId: card.id,
        cardName: card.name,
        rule: 'CONDITION_NORMALIZE',
        details: `${oldKind} → LEGION (card has LEGION keyword)`,
      });
    }
  }
}

/**
 * Rule 3: Ensure BUFF_MIGHT effects have correct temporary flag.
 */
function validateTemporaryFlags(card: CardDef, ability: any, log: NormalizationLog[]) {
  if (!ability.effects) return;

  const abilityText = (ability.text ?? '').toLowerCase();
  const isThisTurn = abilityText.includes('this turn');

  for (const effect of ability.effects) {
    if (effect.type !== 'BUFF_MIGHT' && effect.type !== 'DEBUFF_MIGHT') continue;

    if (isThisTurn && effect.temporary !== true) {
      effect.temporary = true;
      log.push({
        cardId: card.id,
        cardName: card.name,
        rule: 'TEMPORARY_FLAG_FIX',
        details: `${effect.type}: set temporary=true (text says "this turn")`,
      });
    }
  }
}

/**
 * Rule 5: Normalize Equip costs for gear cards.
 * The LLM uses AbilityCost format but the UI reads old-style fields.
 * Also: cards with "[Equip] —" have an implicit 1 power cost (symbol stripped during import).
 * And "Recycle 2 cards from your trash" should be additional cost kind 'DISCARD' not 'RECYCLE_RUNE'.
 */
function normalizeEquipCost(card: CardDef, ability: any, log: NormalizationLog[]) {
  if (ability.trigger?.kind !== 'ACTIVATED') return;
  if (!ability.effects?.some((e: any) => e.type === 'ATTACH_TO_UNIT' || e.type === 'ATTACH_EQUIPMENT')) return;

  const text = card.text ?? '';
  const hasEquipDash = /\[Equip\]\s*—/.test(text);

  // If the card has "[Equip] —" pattern (with dash), the equip has a power cost of 1
  // (the power symbol was stripped during card import)
  if (hasEquipDash && ability.cost && ability.cost.power === 0) {
    ability.cost.power = 1;
    log.push({
      cardId: card.id,
      cardName: card.name,
      rule: 'EQUIP_POWER_COST',
      details: 'Set equip power cost to 1 (stripped symbol in [Equip] — pattern)',
    });
  }

  // Fix additional cost: "Recycle N cards from your trash" is not RECYCLE_RUNE
  // RECYCLE_RUNE means recycle runes from rune pool. The card means recycle cards from graveyard.
  if (ability.cost?.additional) {
    for (const addCost of ability.cost.additional) {
      if (addCost.kind === 'RECYCLE_RUNE' && /recycle.*cards.*trash/i.test(text)) {
        addCost.kind = 'RECYCLE_FROM_TRASH';
        log.push({
          cardId: card.id,
          cardName: card.name,
          rule: 'EQUIP_RECYCLE_FIX',
          details: `Additional cost: RECYCLE_RUNE → RECYCLE_FROM_TRASH (card says "recycle cards from trash")`,
        });
      }
    }
  }
}

/**
 * Rule 4: Convert ADD_RESOURCE to READY_RUNE for Seal/Gear cards with [Add].
 * The UI detects Seal abilities by looking for ACTIVATED + READY_RUNE.
 * The [Add] keyword means "exhaust to ready a rune of this domain."
 */
function normalizeSealAddResource(card: CardDef, ability: any, log: NormalizationLog[]) {
  if (!ability.effects) return;
  if (ability.trigger?.kind !== 'ACTIVATED') return;

  const cardText = (card.text ?? '').toLowerCase();
  const isAddCard = cardText.includes('[add]') || card.keywords?.some(k => k.keyword === 'ADD');

  if (!isAddCard) return;

  for (let i = 0; i < ability.effects.length; i++) {
    const effect = ability.effects[i];
    if (effect.type !== 'ADD_RESOURCE') continue;

    ability.effects[i] = {
      type: 'READY_RUNE',
      count: 1,
      upTo: false,
    };

    log.push({
      cardId: card.id,
      cardName: card.name,
      rule: 'ADD_RESOURCE→READY_RUNE',
      details: 'Seal [Add] ability: ADD_RESOURCE converted to READY_RUNE',
    });
  }
}
