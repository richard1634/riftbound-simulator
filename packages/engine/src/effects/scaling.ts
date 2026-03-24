import type { ScalingExpr } from './types.js';
import type { EffectContext } from './context.js';
import { expandAoeTargets } from './targeting.js';
import type { AoeScope } from './types.js';

/**
 * Evaluate a scaling expression to get a numeric value.
 */
export function evaluateScaling(expr: ScalingExpr, ctx: EffectContext): number {
  switch (expr.kind) {
    case 'FIXED':
      return expr.value;

    case 'COUNT': {
      const scope = expr.scope as AoeScope;
      const dummySpec = {
        targetType: 'UNIT' as const,
        location: 'ANY' as const,
        count: 0,
        upTo: false,
        scope,
        filters: expr.filter ? [expr.filter] : [],
      };
      return expandAoeTargets(scope, dummySpec, ctx).length;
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
