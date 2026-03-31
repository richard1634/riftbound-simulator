/**
 * Parse a card's effects from structured data (def.keywords, def.structuredAbilities).
 * Falls back to text-based parsing only when structured data is absent.
 */

import type { CardDefinition } from '@riftbound/engine';
import type { StructuredAbility } from '@riftbound/engine';

export type AoeScope =
  | 'ALL_FRIENDLY'
  | 'ALL_ENEMY'
  | 'ALL_UNITS'
  | 'ALL_ENEMY_AT_BF'
  | 'ALL_FRIENDLY_AT_BF'
  | 'ALL_UNITS_AT_BF';

export interface SpellEffect {
  type: 'DAMAGE' | 'BUFF_MIGHT' | 'DEBUFF_MIGHT' | 'ASSAULT' | 'SHIELD' |
        'COUNTER' | 'KILL' | 'DRAW' | 'MOVE' | 'STUN' | 'GANKING' |
        'TANK' | 'DEFLECT' | 'ACCELERATE' | 'TEMPORARY' | 'DOUBLE_MIGHT' |
        'BUFF' | 'BOUNCE_HAND' | 'RECALL_BASE' | 'OTHER';
  amount: number;
  targets: number;
  targetType: 'UNIT' | 'FRIENDLY_UNIT' | 'ENEMY_UNIT' | 'SPELL' | 'GEAR' | 'ANY';
  temporary: boolean; // "this turn" — cleared at end of turn
  description: string;
  minimumMight: number | null;  // e.g., 1 for "to a minimum of 1 Might"
  aoeScope: AoeScope | null;    // non-null = auto-resolve against all matching units
  targetLocation: 'BATTLEFIELD' | 'BASE' | 'ANY'; // where the target must be
}

// ── Helpers for reading def.keywords ──

/**
 * Extract innate keywords from a card definition's keywords array.
 * Returns strings like 'TANK', 'SHIELD 2', 'ASSAULT 1'.
 */
export function parseInnateKeywords(def: CardDefinition): string[] {
  if (!def.keywords) return [];
  const keywords: string[] = [];
  for (const kw of def.keywords as readonly any[]) {
    const keyword = typeof kw === 'string' ? kw : kw.keyword;
    const value = typeof kw === 'string' ? null : kw.value;
    if (['TANK', 'DEFLECT', 'GANKING', 'ACCELERATE', 'BACKLINE'].includes(keyword)) {
      keywords.push(keyword);
    } else if (keyword === 'SHIELD') {
      keywords.push(value != null ? `SHIELD ${value}` : 'SHIELD');
    } else if (keyword === 'ASSAULT') {
      keywords.push(value != null ? `ASSAULT ${value}` : 'ASSAULT');
    }
  }
  return keywords;
}

// ── Mapping from StructuredEffect target fields to SpellEffect fields ──

function mapTargetType(targetType?: string): SpellEffect['targetType'] {
  switch (targetType) {
    case 'FRIENDLY_UNIT': return 'FRIENDLY_UNIT';
    case 'ENEMY_UNIT': return 'ENEMY_UNIT';
    case 'SPELL': return 'SPELL';
    case 'GEAR': case 'FRIENDLY_GEAR': case 'ENEMY_GEAR': return 'GEAR';
    case 'UNIT': return 'UNIT';
    default: return 'ANY';
  }
}

function mapAoeScope(scope?: string | null): AoeScope | null {
  if (!scope) return null;
  const valid: AoeScope[] = ['ALL_FRIENDLY', 'ALL_ENEMY', 'ALL_UNITS', 'ALL_ENEMY_AT_BF', 'ALL_FRIENDLY_AT_BF', 'ALL_UNITS_AT_BF'];
  // Map engine scopes to spellParser scopes
  if (scope === 'ALL_FRIENDLY_HERE') return 'ALL_FRIENDLY_AT_BF';
  if (scope === 'ALL_ENEMY_HERE') return 'ALL_ENEMY_AT_BF';
  if (scope === 'ALL_UNITS_HERE') return 'ALL_UNITS_AT_BF';
  if (valid.includes(scope as AoeScope)) return scope as AoeScope;
  return null;
}

function mapTargetLocation(location?: string): SpellEffect['targetLocation'] {
  if (location === 'BATTLEFIELD' || location === 'HERE' || location === 'THERE') return 'BATTLEFIELD';
  if (location === 'BASE') return 'BASE';
  return 'ANY';
}

/**
 * Convert a single StructuredEffect to a SpellEffect.
 * Returns null for effects that don't map to SpellEffect types.
 */
function convertStructuredEffect(effect: any): SpellEffect | null {
  const target = effect.target;
  const targetType = mapTargetType(target?.targetType);
  const aoeScope = mapAoeScope(target?.scope);
  const targetLocation = mapTargetLocation(target?.location);
  const targets = aoeScope ? 0 : (target?.count ?? 0);

  switch (effect.type) {
    case 'DAMAGE': {
      const amount = typeof effect.amount === 'number' ? effect.amount
        : typeof effect.amount === 'object' && effect.amount?.kind === 'FIXED' ? effect.amount.value : 0;
      return {
        type: 'DAMAGE', amount, targets, targetType,
        temporary: false,
        description: `Deal ${amount} damage${aoeScope ? ' (AoE)' : ''}`,
        minimumMight: null, aoeScope, targetLocation,
      };
    }
    case 'BUFF_MIGHT': {
      const amount = typeof effect.amount === 'number' ? effect.amount
        : typeof effect.amount === 'object' && effect.amount?.kind === 'FIXED' ? effect.amount.value : 0;
      return {
        type: 'BUFF_MIGHT', amount, targets, targetType,
        temporary: effect.temporary ?? false,
        description: `+${amount} Might${effect.temporary ? ' (this turn)' : ''}${aoeScope ? ' (AoE)' : ''}`,
        minimumMight: null, aoeScope, targetLocation,
      };
    }
    case 'DEBUFF_MIGHT': {
      const amount = typeof effect.amount === 'number' ? effect.amount
        : typeof effect.amount === 'object' && effect.amount?.kind === 'FIXED' ? effect.amount.value : 0;
      return {
        type: 'DEBUFF_MIGHT', amount, targets, targetType,
        temporary: effect.temporary ?? false,
        description: `-${amount} Might${effect.temporary ? ' (this turn)' : ''}${effect.minimumMight != null ? ` (min ${effect.minimumMight})` : ''}${aoeScope ? ' (AoE)' : ''}`,
        minimumMight: effect.minimumMight ?? null, aoeScope, targetLocation,
      };
    }
    case 'DOUBLE_MIGHT':
      return {
        type: 'DOUBLE_MIGHT', amount: 0, targets, targetType: targetType === 'ANY' ? 'FRIENDLY_UNIT' : targetType,
        temporary: effect.temporary ?? false,
        description: 'Double Might', minimumMight: null, aoeScope: null, targetLocation: 'ANY',
      };
    case 'KILL':
      return {
        type: 'KILL', amount: 0, targets: targets || 1, targetType,
        temporary: false, description: 'Kill a unit',
        minimumMight: null, aoeScope: null, targetLocation,
      };
    case 'STUN':
      return {
        type: 'STUN', amount: 0, targets: targets || 1, targetType: targetType === 'ANY' ? 'ENEMY_UNIT' : targetType,
        temporary: true, description: 'Stun (no combat damage this turn)',
        minimumMight: null, aoeScope: null, targetLocation,
      };
    case 'COUNTER':
      return {
        type: 'COUNTER', amount: 0, targets: 1, targetType: 'SPELL',
        temporary: false, description: 'Counter a spell',
        minimumMight: null, aoeScope: null, targetLocation: 'ANY',
      };
    case 'DRAW': {
      const count = typeof effect.count === 'number' ? effect.count
        : typeof effect.count === 'object' && effect.count?.kind === 'FIXED' ? effect.count.value : 1;
      return {
        type: 'DRAW', amount: count, targets: 0, targetType: 'ANY',
        temporary: false, description: `Draw ${count}`,
        minimumMight: null, aoeScope: null, targetLocation: 'ANY',
      };
    }
    case 'BOUNCE_HAND':
      return {
        type: 'BOUNCE_HAND', amount: 0, targets: targets || 1, targetType,
        temporary: false, description: 'Return unit to hand',
        minimumMight: null, aoeScope: null, targetLocation,
      };
    case 'RECALL_BASE':
      return {
        type: 'RECALL_BASE', amount: 0, targets: targets || 1, targetType: targetType === 'ANY' ? 'UNIT' : targetType,
        temporary: false, description: targets > 1 ? `Recall ${targets} units to base` : 'Recall unit to base',
        minimumMight: null, aoeScope: null, targetLocation: 'BATTLEFIELD',
      };
    case 'GRANT_KEYWORD': {
      const kw = effect.keyword;
      const val = effect.value;
      const temp = effect.temporary ?? false;
      if (kw === 'ASSAULT') return { type: 'ASSAULT', amount: val ?? 1, targets: targets || 1, targetType, temporary: temp, description: `Assault ${val ?? 1}${temp ? ' (this turn)' : ''}`, minimumMight: null, aoeScope: null, targetLocation };
      if (kw === 'SHIELD') return { type: 'SHIELD', amount: val ?? 1, targets: targets || 1, targetType, temporary: temp, description: `Shield ${val ?? 1}${temp ? ' (this turn)' : ''}`, minimumMight: null, aoeScope: null, targetLocation };
      if (kw === 'TANK') return { type: 'TANK', amount: 0, targets: targets || 1, targetType, temporary: temp, description: `Tank${temp ? ' (this turn)' : ''}`, minimumMight: null, aoeScope: null, targetLocation };
      if (kw === 'DEFLECT') return { type: 'DEFLECT', amount: 0, targets: targets || 1, targetType, temporary: temp, description: `Deflect${temp ? ' (this turn)' : ''}`, minimumMight: null, aoeScope: null, targetLocation };
      if (kw === 'GANKING') return { type: 'GANKING', amount: 0, targets: targets || 1, targetType, temporary: temp, description: `Ganking${temp ? ' (this turn)' : ''}`, minimumMight: null, aoeScope: null, targetLocation };
      if (kw === 'ACCELERATE') return { type: 'ACCELERATE', amount: 0, targets: targets || 1, targetType, temporary: temp, description: `Accelerate${temp ? ' (this turn)' : ''}`, minimumMight: null, aoeScope: null, targetLocation };
      return null;
    }
    case 'ADD_STATUS':
      if (effect.marker === 'TEMPORARY') return { type: 'TEMPORARY', amount: 0, targets: targets || 1, targetType: 'UNIT', temporary: false, description: 'Temporary (dies at start of next turn)', minimumMight: null, aoeScope: null, targetLocation };
      return null;
    case 'FIGHT':
      return { type: 'DAMAGE', amount: -1, targets: 2, targetType: 'UNIT', temporary: false, description: 'Units fight', minimumMight: null, aoeScope: null, targetLocation: 'ANY' };
    case 'MOVE': case 'MOVE_UNIT':
      return { type: 'MOVE', amount: 0, targets: targets || 1, targetType, temporary: false, description: 'Move unit', minimumMight: null, aoeScope: null, targetLocation };
    default:
      return null;
  }
}

/**
 * Convert structured abilities (for a given trigger) into SpellEffect[].
 * This is the primary way to get effects — replaces text regex parsing.
 */
export function structuredToSpellEffects(abilities: readonly StructuredAbility[], triggerKind?: string): SpellEffect[] {
  const filtered = triggerKind
    ? abilities.filter(a => a.trigger.kind === triggerKind)
    : abilities.filter(a => a.trigger.kind !== 'ALWAYS'); // Skip innate keyword grants

  const effects: SpellEffect[] = [];
  for (const ability of filtered) {
    for (const effect of ability.effects) {
      const converted = convertStructuredEffect(effect);
      if (converted) effects.push(converted);
    }
  }

  if (effects.length === 0) {
    // Check if there were abilities but none converted (complex/manual effects)
    if (filtered.length > 0) {
      effects.push({ type: 'OTHER', amount: 0, targets: 0, targetType: 'ANY', temporary: false, description: 'Manual resolution needed', minimumMight: null, aoeScope: null, targetLocation: 'ANY' });
    }
  }

  return effects;
}

/**
 * Parse spell effects from a card definition using structured data.
 * Falls back to text parsing if no structured abilities exist.
 */
export function parseSpellEffects(defOrText: CardDefinition | string, triggerKind?: string): SpellEffect[] {
  // If passed a CardDefinition with structured abilities, use them
  if (typeof defOrText !== 'string') {
    const def = defOrText;
    if (def.structuredAbilities?.length) {
      const trigger = triggerKind ?? 'CAST';
      const effects = structuredToSpellEffects(def.structuredAbilities, trigger);
      if (effects.length > 0) return effects;
    }
    // No structured data — return manual placeholder
    return [{ type: 'OTHER', amount: 0, targets: 0, targetType: 'ANY', temporary: false, description: 'Manual resolution needed', minimumMight: null, aoeScope: null, targetLocation: 'ANY' }];
  }

  // Legacy: text string passed directly — return manual placeholder
  return [{ type: 'OTHER', amount: 0, targets: 0, targetType: 'ANY', temporary: false, description: 'Manual resolution needed', minimumMight: null, aoeScope: null, targetLocation: 'ANY' }];
}

/**
 * Parse "When you play me, [effect]" ETB triggers from a card definition.
 * Uses structured abilities (ETB trigger) when available.
 */
export function parseUnitETBEffects(defOrText: CardDefinition | string): SpellEffect[] {
  if (typeof defOrText !== 'string') {
    const def = defOrText;
    if (def.structuredAbilities?.length) {
      // Look for ETB or combined ETB triggers
      const etbTriggers = ['ETB', 'ON_ETB_OR_HOLD', 'ON_ETB_OR_CONQUER'];
      const etbAbilities = def.structuredAbilities.filter(a => etbTriggers.includes(a.trigger.kind));
      if (etbAbilities.length > 0) {
        return structuredToSpellEffects(etbAbilities);
      }
    }
    return [];
  }
  return [];
}

export function totalTargetsNeeded(effects: SpellEffect[]): number {
  return effects.reduce((sum, e) => sum + e.targets, 0);
}

export function isCounterSpell(effects: SpellEffect[]): boolean {
  return effects.some(e => e.type === 'COUNTER');
}

/**
 * Check if a card definition represents a counter spell using structured data.
 */
export function isCounterSpellDef(def: CardDefinition): boolean {
  if (def.structuredAbilities?.some(a => a.effects.some((e: any) => e.type === 'COUNTER'))) return true;
  return false;
}

