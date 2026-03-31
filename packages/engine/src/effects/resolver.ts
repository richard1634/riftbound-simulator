import type { StructuredAbility, StructuredEffect } from './types.js';
import type { EffectContext } from './context.js';
import type { EffectResult } from './result.js';
import { emptyResult, mergeResults } from './result.js';
import { resolveEffect } from './handlers.js';
import { evaluateCondition } from './conditions.js';

/**
 * Resolve a structured ability (trigger + condition + effects).
 * Returns the board actions to dispatch.
 */
export function resolveAbility(
  ability: StructuredAbility,
  ctx: EffectContext,
): EffectResult {
  // Check condition
  if (ability.condition && !evaluateCondition(ability.condition, ctx)) {
    return emptyResult();
  }

  const result = resolveEffectList(ability.effects, ctx);

  // If this ability uses FIRST_TIME_EACH_TURN trigger, mark the card as triggered
  if (ability.trigger.kind === 'FIRST_TIME_EACH_TURN') {
    return {
      ...result,
      triggeredCardIds: [...result.triggeredCardIds, ctx.sourceCardId],
    };
  }

  return result;
}

/**
 * Resolve a list of effects in sequence.
 */
export function resolveEffectList(
  effects: readonly StructuredEffect[],
  ctx: EffectContext,
): EffectResult {
  const results: EffectResult[] = [];

  for (const effect of effects) {
    const result = resolveEffect(effect, ctx);
    results.push(result);

    // If a step needs a choice (CHOOSE), stop — can't resolve further without the choice.
    // But for pendingTargets (DISCARD), continue — the UI defers remaining actions.
    if (result.pendingChoice) {
      return mergeResults(...results);
    }
  }

  return mergeResults(...results);
}

/**
 * Find all abilities on a card that match a given trigger.
 */
export function findAbilitiesForTrigger(
  abilities: readonly StructuredAbility[],
  triggerKind: string,
): readonly StructuredAbility[] {
  return abilities.filter(a => {
    if (a.trigger.kind === triggerKind) return true;
    // Handle combo triggers
    if (a.trigger.kind === 'ON_ETB_OR_HOLD' && (triggerKind === 'ETB' || triggerKind === 'ON_HOLD')) return true;
    if (a.trigger.kind === 'ON_ETB_OR_CONQUER' && (triggerKind === 'ETB' || triggerKind === 'ON_CONQUER')) return true;
    if (a.trigger.kind === 'ON_ATTACK_OR_DEFEND' && (triggerKind === 'ON_ATTACK' || triggerKind === 'ON_DEFEND')) return true;
    if (a.trigger.kind === 'ON_CONQUER_OR_HOLD' && (triggerKind === 'ON_CONQUER' || triggerKind === 'ON_HOLD')) return true;
    if (a.trigger.kind === 'FIRST_TIME_EACH_TURN' && a.trigger.innerTrigger.kind === triggerKind) return true;
    return false;
  });
}
