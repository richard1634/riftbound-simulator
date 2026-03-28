import { Zone } from '../types/enums.js';
import type { TargetSpec, AoeScope, TargetFilter } from './types.js';
import type { EffectContext } from './context.js';

/**
 * Resolve targets for an effect based on its TargetSpec.
 * For AoE effects (scope is set), computes targets automatically.
 * For targeted effects (scope is null), uses context.selectedTargets.
 */
export function resolveTargets(spec: TargetSpec, ctx: EffectContext): readonly string[] {
  // Self-targeting
  if (spec.scope === 'SELF' || spec.targetType === 'SELF') {
    return [ctx.sourceCardId];
  }

  // AoE — compute targets automatically
  if (spec.scope) {
    return expandAoeTargets(spec.scope, spec, ctx);
  }

  // Player targeting
  if (spec.targetType === 'CONTROLLER') return [];
  if (spec.targetType === 'OPPONENT') return [];
  if (spec.targetType === 'PLAYER') return [];

  // Manual targeting — use selected targets from context
  const targets = ctx.selectedTargets.slice(0, spec.count);
  return targets;
}

/**
 * Expand AoE scope into matching card instance IDs.
 */
export function expandAoeTargets(
  scope: AoeScope,
  spec: TargetSpec,
  ctx: EffectContext,
): readonly string[] {
  const { boardState, sourceOwnerId } = ctx;
  const results: string[] = [];

  for (const [id, card] of Object.entries(boardState.cards)) {
    // Zone filtering: allow graveyard/hand/deck when location specifies it
    if (!matchesZone(spec.location, card.zone)) continue;

    // Check ownership
    const isOwn = card.ownerId === sourceOwnerId;

    // Check location filters
    if (!matchesLocation(spec.location, card.battlefieldId, ctx.battlefieldId)) continue;

    // Check scope
    let matches = false;
    switch (scope) {
      case 'SELF':
        matches = id === ctx.sourceCardId;
        break;
      case 'ALL_FRIENDLY':
        matches = isOwn;
        break;
      case 'ALL_ENEMY':
        matches = !isOwn;
        break;
      case 'ALL_UNITS':
        matches = true;
        break;
      case 'ALL_FRIENDLY_HERE':
        matches = isOwn && card.battlefieldId === ctx.battlefieldId && ctx.battlefieldId !== null;
        break;
      case 'ALL_ENEMY_HERE':
        matches = !isOwn && card.battlefieldId === ctx.battlefieldId && ctx.battlefieldId !== null;
        break;
      case 'ALL_UNITS_HERE':
        matches = card.battlefieldId === ctx.battlefieldId && ctx.battlefieldId !== null;
        break;
      case 'ALL_FRIENDLY_AT_BF':
        matches = isOwn && card.battlefieldId !== null;
        break;
      case 'ALL_ENEMY_AT_BF':
        matches = !isOwn && card.battlefieldId !== null;
        break;
      case 'ALL_UNITS_AT_BF':
        matches = card.battlefieldId !== null;
        break;
    }

    if (!matches) continue;

    // Check card type filter
    if (spec.targetType !== 'ANY' && spec.targetType !== 'SELF') {
      const def = ctx.cardDefs.get(card.definitionId);
      if (!def) continue;

      if (spec.targetType === 'UNIT' || spec.targetType === 'FRIENDLY_UNIT' || spec.targetType === 'ENEMY_UNIT') {
        if (def.cardType !== 'UNIT') continue;
      }
      if (spec.targetType === 'GEAR' || spec.targetType === 'FRIENDLY_GEAR' || spec.targetType === 'ENEMY_GEAR') {
        if (def.cardType !== 'GEAR') continue;
      }
      if (spec.targetType === 'SPELL') {
        if (def.cardType !== 'SPELL') continue;
      }
    }

    // Check additional filters
    if (!matchesFilters(id, spec.filters, ctx)) continue;

    results.push(id);
  }

  return results;
}

/**
 * Get all valid targets for a targeted (non-AoE) effect.
 * Used by the UI to show which cards can be selected.
 */
export function getValidTargets(spec: TargetSpec, ctx: EffectContext): readonly string[] {
  if (spec.scope) {
    return expandAoeTargets(spec.scope, spec, ctx);
  }

  const { boardState, sourceOwnerId } = ctx;
  const results: string[] = [];

  for (const [id, card] of Object.entries(boardState.cards)) {
    // Zone filtering: allow graveyard/hand/deck when location specifies it
    if (!matchesZone(spec.location, card.zone)) continue;

    // Check ownership based on target type
    const isOwn = card.ownerId === sourceOwnerId;
    if (spec.targetType === 'FRIENDLY_UNIT' && !isOwn) continue;
    if (spec.targetType === 'ENEMY_UNIT' && isOwn) continue;
    if (spec.targetType === 'FRIENDLY_GEAR' && !isOwn) continue;
    if (spec.targetType === 'ENEMY_GEAR' && isOwn) continue;

    // Check location
    if (!matchesLocation(spec.location, card.battlefieldId, ctx.battlefieldId)) continue;

    // Check card type
    const def = ctx.cardDefs.get(card.definitionId);
    if (!def) continue;
    if ((spec.targetType === 'UNIT' || spec.targetType === 'FRIENDLY_UNIT' || spec.targetType === 'ENEMY_UNIT') && def.cardType !== 'UNIT') continue;
    if ((spec.targetType === 'GEAR' || spec.targetType === 'FRIENDLY_GEAR' || spec.targetType === 'ENEMY_GEAR') && def.cardType !== 'GEAR') continue;

    // Check additional filters
    if (!matchesFilters(id, spec.filters, ctx)) continue;

    results.push(id);
  }

  return results;
}

/**
 * Check if a card's zone is valid for the given location spec.
 * This determines which zones are included in targeting.
 */
function matchesZone(location: string, cardZone: Zone): boolean {
  switch (location) {
    case 'GRAVEYARD':
      return cardZone === Zone.GRAVEYARD;
    case 'HAND':
      return cardZone === Zone.HAND;
    case 'DECK':
      return cardZone === Zone.DECK;
    case 'RUNE_POOL':
      return cardZone === Zone.RUNE_POOL;
    case 'BASE':
      return cardZone === Zone.BASE;
    case 'BATTLEFIELD':
    case 'HERE':
    case 'THERE':
      return cardZone === Zone.FIELD || cardZone === Zone.BASE;
    case 'FIELD':
      return cardZone === Zone.FIELD || cardZone === Zone.BASE;
    case 'ANY':
      return cardZone === Zone.FIELD || cardZone === Zone.BASE
        || cardZone === Zone.GRAVEYARD || cardZone === Zone.HAND;
    default:
      return cardZone === Zone.FIELD || cardZone === Zone.BASE;
  }
}

/**
 * Check if a card matches a location requirement.
 */
function matchesLocation(
  required: string,
  cardBattlefieldId: string | null,
  sourceBattlefieldId: string | null,
): boolean {
  switch (required) {
    case 'BATTLEFIELD':
      return cardBattlefieldId !== null;
    case 'BASE':
      return cardBattlefieldId === null;
    case 'HERE':
      return cardBattlefieldId !== null && cardBattlefieldId === sourceBattlefieldId;
    case 'THERE':
      return cardBattlefieldId !== null;
    case 'GRAVEYARD':
    case 'HAND':
    case 'DECK':
    case 'RUNE_POOL':
      // Cards in these zones don't use battlefield location — always match
      return true;
    case 'FIELD':
    case 'ANY':
      return true;
    default:
      return true;
  }
}

/**
 * Check if a card passes all target filters.
 */
function matchesFilters(
  cardId: string,
  filters: readonly TargetFilter[],
  ctx: EffectContext,
): boolean {
  if (filters.length === 0) return true;

  const card = ctx.boardState.cards[cardId];
  if (!card) return false;
  const def = ctx.cardDefs.get(card.definitionId);
  if (!def) return false;

  for (const filter of filters) {
    const value = getFieldValue(card, def, filter.field);
    if (!matchesOp(value, filter.op, filter.value)) return false;
  }

  return true;
}

function getFieldValue(card: any, def: any, field: string): any {
  switch (field) {
    case 'might': return (def.might ?? 0) + card.mightModifier + card.gearMightBonus;
    case 'baseMight': return def.might ?? 0;
    case 'cardType': return def.cardType;
    case 'status': return card.status;
    case 'zone': return card.zone;
    case 'keyword': return [...(card.keywords ?? []), ...(card.gearKeywords ?? [])];
    case 'statusMarker': return card.statusMarkers ?? [];
    case 'damage': return card.damage ?? 0;
    case 'ownerId': return card.ownerId;
    case 'battlefieldId': return card.battlefieldId;
    default: return undefined;
  }
}

function matchesOp(actual: any, op: string, expected: any): boolean {
  if (Array.isArray(actual)) {
    switch (op) {
      case 'HAS': return actual.some((v: string) => v.includes(String(expected)));
      case 'NOT_HAS': return !actual.some((v: string) => v.includes(String(expected)));
      default: return false;
    }
  }
  switch (op) {
    case 'EQ': return actual === expected;
    case 'NEQ': return actual !== expected;
    case 'LT': return actual < expected;
    case 'LTE': return actual <= expected;
    case 'GT': return actual > expected;
    case 'GTE': return actual >= expected;
    case 'HAS': return actual === expected;
    case 'NOT_HAS': return actual !== expected;
    default: return false;
  }
}
