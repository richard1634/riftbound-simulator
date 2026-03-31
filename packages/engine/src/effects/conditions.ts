import type { EffectCondition } from './types.js';
import type { EffectContext } from './context.js';
import { evaluateScaling } from './scaling.js';
import { expandAoeTargets } from './targeting.js';
import type { AoeScope } from './types.js';

/**
 * Evaluate whether a condition is met.
 */
export function evaluateCondition(condition: EffectCondition, ctx: EffectContext): boolean {
  switch (condition.kind) {
    case 'PAID_ADDITIONAL_COST':
      return ctx.additionalCostPaid;

    case 'TARGET_WOULD_DIE': {
      const targetId = ctx.selectedTargets[0];
      if (!targetId) return false;
      const card = ctx.boardState.cards[targetId];
      if (!card) return false;
      const def = ctx.cardDefs.get(card.definitionId);
      if (!def) return false;
      const effectiveMight = (def.might ?? 0) + card.mightModifier + (card.permanentMightModifier ?? 0) + card.gearMightBonus;
      return card.damage >= effectiveMight;
    }

    case 'IS_MIGHTY': {
      const card = ctx.boardState.cards[ctx.sourceCardId];
      if (!card) return false;
      const def = ctx.cardDefs.get(card.definitionId);
      if (!def) return false;
      return (def.might ?? 0) + card.mightModifier + (card.permanentMightModifier ?? 0) + card.gearMightBonus >= 5;
    }

    case 'IS_ALONE': {
      const card = ctx.boardState.cards[ctx.sourceCardId];
      if (!card || !card.battlefieldId) return false;
      const bf = ctx.boardState.battlefields.find(b => b.id === card.battlefieldId);
      if (!bf) return false;
      const friendlyUnits = bf.units.filter(id => ctx.boardState.cards[id]?.ownerId === ctx.sourceOwnerId);
      return friendlyUnits.length <= 1;
    }

    case 'IS_BUFFED': {
      const card = ctx.boardState.cards[ctx.sourceCardId];
      return card ? (card.mightModifier > 0 || (card.permanentMightModifier ?? 0) > 0) : false;
    }

    case 'IS_STUNNED': {
      const card = ctx.boardState.cards[ctx.sourceCardId];
      return card ? card.statusMarkers.includes('STUNNED') : false;
    }

    case 'XP_GTE':
      return ctx.xp >= condition.threshold;

    case 'COUNT_GTE': {
      const scope = condition.scope;
      // Handle special non-AoE scopes
      if (scope === 'CARDS_PLAYED_THIS_TURN') {
        return ctx.cardsPlayedThisTurn >= condition.count;
      }
      const dummySpec = {
        targetType: 'UNIT' as const,
        location: 'ANY' as const,
        count: 0,
        upTo: false,
        scope: scope as AoeScope,
        filters: [],
      };
      const count = expandAoeTargets(scope as AoeScope, dummySpec, ctx).length;
      return count >= condition.count;
    }

    case 'PLAYED_CARD_THIS_TURN':
      return ctx.cardsPlayedThisTurn > 0;

    case 'FIRST_TIME_THIS_TURN':
      // Check if this card has already triggered this turn
      return !ctx.triggeredThisTurn.has(ctx.sourceCardId);

    case 'SCORE_WITHIN_MARGIN': {
      const opponent = ctx.boardState.players.find(p => p.id !== ctx.sourceOwnerId);
      if (!opponent) return false;
      // Victory score is 8 by default
      return opponent.score >= 8 - condition.margin;
    }

    case 'CONTROLS_BATTLEFIELD':
      return ctx.boardState.battlefields.some(bf => bf.controlledBy === ctx.sourceOwnerId);

    case 'HAS_EQUIPMENT_ATTACHED': {
      const card = ctx.boardState.cards[ctx.sourceCardId];
      return card ? card.attachments.length > 0 : false;
    }

    case 'UNIT_HAS_TAG': {
      // Tags are derived from card name or text — check if the tag string appears
      const tagCard = ctx.boardState.cards[ctx.sourceCardId];
      if (!tagCard) return false;
      const tagDef = ctx.cardDefs.get(tagCard.definitionId);
      if (!tagDef) return false;
      const tagLower = condition.tag.toLowerCase();
      const nameMatch = tagDef.name.toLowerCase().includes(tagLower);
      const textMatch = (tagDef.text ?? '').toLowerCase().includes(tagLower);
      return nameMatch || textMatch;
    }

    case 'HAS_KEYWORD': {
      const card = ctx.boardState.cards[ctx.sourceCardId];
      if (!card) return false;
      return card.keywords.includes(condition.keyword) || card.gearKeywords.includes(condition.keyword);
    }

    case 'CARD_IN_ZONE': {
      const player = ctx.boardState.players.find(p => p.id === ctx.sourceOwnerId);
      if (!player) return false;
      const zoneMap: Record<string, readonly string[]> = {
        HAND: player.hand,
        DECK: player.deck,
        GRAVEYARD: player.graveyard,
        FIELD: player.field,
        BASE: player.base,
        RUNE_POOL: player.runePool,
      };
      const zone = zoneMap[condition.zone];
      return zone ? zone.length >= condition.count : false;
    }

    case 'NOT':
      return !evaluateCondition(condition.inner, ctx);

    case 'AND':
      return condition.conditions.every(c => evaluateCondition(c, ctx));

    case 'OR':
      return condition.conditions.some(c => evaluateCondition(c, ctx));

    case 'COMPARE': {
      const left = evaluateScaling(condition.left, ctx);
      const right = evaluateScaling(condition.right, ctx);
      switch (condition.op) {
        case 'LT': return left < right;
        case 'LTE': return left <= right;
        case 'GT': return left > right;
        case 'GTE': return left >= right;
        case 'EQ': return left === right;
      }
      return false;
    }

    case 'FRIENDLY_UNIT_COUNT_HERE': {
      const card = ctx.boardState.cards[ctx.sourceCardId];
      if (!card || !card.battlefieldId) return false;
      const bf = ctx.boardState.battlefields.find(b => b.id === card.battlefieldId);
      if (!bf) return false;
      const friendlyUnits = bf.units.filter(id =>
        id !== ctx.sourceCardId && ctx.boardState.cards[id]?.ownerId === ctx.sourceOwnerId
      );
      const minimum = (condition as any).minimum ?? 2;
      const includeSelf = (condition as any).includeSelf ?? true;
      // If includeSelf, the minimum counts self too, so we check friendlyUnits + 1 >= minimum
      // Otherwise just friendlyUnits >= minimum
      const total = includeSelf ? friendlyUnits.length + 1 : friendlyUnits.length;
      return total >= minimum;
    }

    case 'IS_ALONE_IN_COMBAT': {
      const card = ctx.boardState.cards[ctx.sourceCardId];
      if (!card || !card.battlefieldId) return false;
      const bf = ctx.boardState.battlefields.find(b => b.id === card.battlefieldId);
      if (!bf) return false;
      const friendlyUnits = bf.units.filter(id => ctx.boardState.cards[id]?.ownerId === ctx.sourceOwnerId);
      return friendlyUnits.length === 1;
    }

    case 'CUSTOM':
      // Custom conditions need manual resolution
      return true;

    default:
      return true;
  }
}
