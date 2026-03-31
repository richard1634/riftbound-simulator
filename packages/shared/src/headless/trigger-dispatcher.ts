/**
 * Trigger dispatch — pure functions to fire card ability triggers.
 *
 * Extracted from GameBoard.tsx's fireTrigger() / fireGlobalTrigger().
 * Uses the engine's effect resolver to resolve structured abilities,
 * then converts results to BoardActions.
 */

import type { BoardState } from '../freeplay/boardState.js';
import type { BoardAction } from '../freeplay/boardAction.js';
import type { CardDefinition } from '@riftbound/engine';
import {
  resolveAbility,
  findAbilitiesForTrigger,
  createEffectContext,
  toResolverState,
  Zone,
} from '@riftbound/engine';
import { applyActions } from './turn-orchestrator.js';

/**
 * Fire a trigger for a specific card's abilities.
 * Returns BoardActions to dispatch (empty if no abilities match or card doesn't exist).
 */
export function fireTrigger(
  boardState: BoardState,
  triggerKind: string,
  sourceCardId: string,
  sourceOwnerId: string,
  cardDefs: Map<string, CardDefinition>,
  battlefieldId?: string | null,
): { actions: BoardAction[]; log: string[]; pendingDiscard: { playerId: string; count: number } | null } {
  const card = boardState.cards[sourceCardId];
  if (!card) return { actions: [], log: [], pendingDiscard: null };

  const def = cardDefs.get(card.definitionId);
  if (!def?.structuredAbilities?.length) return { actions: [], log: [], pendingDiscard: null };

  const abilities = findAbilitiesForTrigger(def.structuredAbilities, triggerKind);
  if (abilities.length === 0) return { actions: [], log: [], pendingDiscard: null };

  const resolverState = toResolverState(boardState);
  const allActions: BoardAction[] = [];
  const allLog: string[] = [];
  let pendingDiscard: { playerId: string; count: number } | null = null;

  for (const ability of abilities) {
    const ctx = createEffectContext(
      resolverState,
      cardDefs,
      sourceCardId,
      sourceOwnerId,
      {
        battlefieldId: battlefieldId ?? card.battlefieldId ?? null,
        selectedTargets: [],
      },
    );

    const result = resolveAbility(ability, ctx);

    for (const action of result.actions) {
      allActions.push(action as unknown as BoardAction);
    }

    for (const entry of result.log) {
      if (entry.startsWith('DISCARD:')) {
        const parts = entry.split(':');
        pendingDiscard = { playerId: parts[1]!, count: parseInt(parts[2]!, 10) };
        allLog.push(`Discard ${parts[2]} card(s)`);
      } else {
        allLog.push(entry);
      }
    }
  }

  return { actions: allActions, log: allLog, pendingDiscard };
}

/**
 * Fire a global trigger — checks ALL cards on field/base for matching abilities.
 * Used for triggers like ON_DISCARD, ON_FRIENDLY_DEATH, ON_PLAY_UNIT, etc.
 */
export function fireGlobalTrigger(
  boardState: BoardState,
  triggerKind: string,
  cardDefs: Map<string, CardDefinition>,
  playerId?: string,
  battlefieldId?: string,
): { actions: BoardAction[]; log: string[] } {
  const allActions: BoardAction[] = [];
  const allLog: string[] = [];
  // Use progressive state so each card's trigger sees the results of previous triggers
  let workingState = boardState;

  for (const [id, card] of Object.entries(boardState.cards)) {
    if (card.zone !== Zone.FIELD && card.zone !== Zone.BASE) continue;
    if (playerId && card.ownerId !== playerId) continue;
    if (battlefieldId && card.battlefieldId !== battlefieldId) continue;

    const def = cardDefs.get(card.definitionId);
    if (!def?.structuredAbilities?.length) continue;

    const abilities = findAbilitiesForTrigger(def.structuredAbilities, triggerKind);
    if (abilities.length === 0) continue;

    const resolverState = toResolverState(workingState);
    for (const ability of abilities) {
      const ctx = createEffectContext(
        resolverState,
        cardDefs,
        id,
        card.ownerId,
        {
          battlefieldId: battlefieldId ?? card.battlefieldId ?? null,
          selectedTargets: [],
        },
      );

      const result = resolveAbility(ability, ctx);
      const batchActions: BoardAction[] = [];
      for (const action of result.actions) {
        const boardAction = action as unknown as BoardAction;
        allActions.push(boardAction);
        batchActions.push(boardAction);
      }
      if (result.log.length > 0) {
        allLog.push(...result.log);
      }
      // Apply actions to working state so next trigger sees updated values
      if (batchActions.length > 0) {
        workingState = applyActions(workingState, batchActions);
      }
    }
  }

  return { actions: allActions, log: allLog };
}
