import type { ScalingExpr, TargetType, TargetFilter } from './types.js';
import type { EffectContext } from './context.js';
import { expandAoeTargets } from './targeting.js';
import type { AoeScope } from './types.js';

// Standard AoeScope values for quick checking
const AOE_SCOPES = new Set([
  'ALL_FRIENDLY', 'ALL_ENEMY', 'ALL_UNITS',
  'ALL_FRIENDLY_HERE', 'ALL_ENEMY_HERE', 'ALL_UNITS_HERE',
  'ALL_FRIENDLY_AT_BF', 'ALL_ENEMY_AT_BF', 'ALL_UNITS_AT_BF',
  'SELF',
]);

/**
 * Evaluate a scaling expression to get a numeric value.
 */
export function evaluateScaling(expr: ScalingExpr, ctx: EffectContext): number {
  switch (expr.kind) {
    case 'FIXED':
      return expr.value;

    case 'COUNT': {
      // Determine target type and scope from the scope string
      let targetType: TargetType = 'ANY';
      let aoeScope: AoeScope = 'ALL_FRIENDLY';
      const filters: TargetFilter[] = expr.filter ? [expr.filter] : [];

      if (AOE_SCOPES.has(expr.scope)) {
        // Standard AoeScope
        aoeScope = expr.scope as AoeScope;
      } else {
        // Extended scope strings for for-each counting
        const scopeStr = expr.scope as string;

        // "for each Equipment/Gear you control"
        if (/friendly.?gear/i.test(scopeStr) || /equipment.*control/i.test(scopeStr)) {
          aoeScope = 'ALL_FRIENDLY';
          targetType = 'GEAR';
        }
        // "for each friendly unit"
        else if (/friendly.?unit/i.test(scopeStr)) {
          aoeScope = 'ALL_FRIENDLY';
          targetType = 'UNIT';
        }
        // "for each enemy unit here"
        else if (/enemy.?unit.?here/i.test(scopeStr)) {
          aoeScope = 'ALL_ENEMY_HERE';
          targetType = 'UNIT';
        }
        // "for each enemy unit"
        else if (/enemy.?unit/i.test(scopeStr)) {
          aoeScope = 'ALL_ENEMY';
          targetType = 'UNIT';
        }
        // "for each unit here"
        else if (/unit.?here/i.test(scopeStr)) {
          aoeScope = 'ALL_UNITS_HERE';
          targetType = 'UNIT';
        }
        // "for each card in hand"
        else if (/card.?in.?hand/i.test(scopeStr)) {
          const player = ctx.boardState.players.find(p => p.id === ctx.sourceOwnerId);
          return player ? player.hand.length : 0;
        }
        // "for each card in graveyard"
        else if (/card.?in.?graveyard/i.test(scopeStr)) {
          const player = ctx.boardState.players.find(p => p.id === ctx.sourceOwnerId);
          return player ? player.graveyard.length : 0;
        }
        // Fallback: treat as friendly units
        else {
          aoeScope = 'ALL_FRIENDLY';
          targetType = 'UNIT';
        }
      }

      // If we have a cardType filter, derive target type from it
      const cardTypeFilter = filters.find(f => f.field === 'cardType');
      if (cardTypeFilter && cardTypeFilter.op === 'EQ') {
        const val = String(cardTypeFilter.value);
        if (val === 'GEAR') targetType = 'GEAR';
        else if (val === 'SPELL') targetType = 'SPELL';
        else if (val === 'UNIT') targetType = 'UNIT';
      }

      const dummySpec = {
        targetType,
        location: 'ANY' as const,
        count: 0,
        upTo: false,
        scope: aoeScope,
        filters,
      };
      return expandAoeTargets(aoeScope, dummySpec, ctx).length;
    }

    case 'STAT': {
      const cardId = expr.source === 'SELF' ? ctx.sourceCardId
        : expr.source === 'TARGET' ? ctx.selectedTargets[0]
        : undefined;

      if (expr.source === 'CONTROLLER' || expr.source === 'OPPONENT') {
        const playerId = expr.source === 'CONTROLLER' ? ctx.sourceOwnerId
          : ctx.boardState.players.find(p => p.id !== ctx.sourceOwnerId)?.id;
        const player = ctx.boardState.players.find(p => p.id === playerId);
        if (!player) return 0;
        if (expr.stat === 'SCORE') return player.score;
        return 0;
      }

      if (!cardId) return 0;
      const card = ctx.boardState.cards[cardId];
      if (!card) return 0;
      const def = ctx.cardDefs.get(card.definitionId);

      switch (expr.stat) {
        case 'MIGHT': return (def?.might ?? 0) + card.mightModifier + card.gearMightBonus;
        case 'DAMAGE': return card.damage;
        case 'BUFFS': return card.mightModifier > 0 ? 1 : 0; // simplified
        case 'XP': return ctx.xp;
        case 'SCORE': return 0;
        default: return 0;
      }
    }

    case 'COST': {
      const card = ctx.boardState.cards[ctx.sourceCardId];
      if (!card) return 0;
      const def = ctx.cardDefs.get(card.definitionId);
      if (!def) return 0;
      return expr.costType === 'ENERGY' ? def.energyCost : def.powerCost;
    }

    case 'MULTIPLY':
      return evaluateScaling(expr.base, ctx) * expr.multiplier;

    case 'ADD':
      return evaluateScaling(expr.left, ctx) + evaluateScaling(expr.right, ctx);

    default:
      return 0;
  }
}

/**
 * Resolve an amount that can be either a fixed number or a scaling expression.
 */
export function resolveAmount(amount: number | ScalingExpr, ctx: EffectContext): number {
  if (typeof amount === 'number') return amount;
  return evaluateScaling(amount, ctx);
}
