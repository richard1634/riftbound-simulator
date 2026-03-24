/**
 * Bridge between the effect resolution engine and the game UI.
 *
 * Converts BoardState → ResolverBoardState, runs the resolver,
 * and dispatches the resulting actions.
 */

import type { BoardState, BoardAction } from '@riftbound/shared';
import type { CardDefinition, StructuredAbility, ResolverBoardState, ResolverAction } from '@riftbound/engine';
import { resolveAbility, findAbilitiesForTrigger, createEffectContext } from '@riftbound/engine';

/**
 * Convert the full BoardState to the lightweight ResolverBoardState.
 */
function toResolverState(boardState: BoardState): ResolverBoardState {
  return {
    players: boardState.players.map(p => ({
      id: p.id,
      name: p.name,
      score: p.score,
      hand: [...p.hand],
      deck: [...p.deck],
      field: [...p.field],
      base: [...p.base],
      graveyard: [...p.graveyard],
      runePool: [...p.runePool],
      runeDeck: [...p.runeDeck],
    })) as [any, any],
    cards: boardState.cards as any,
    battlefields: boardState.battlefields as any,
    showdown: boardState.showdown ? { battlefieldId: boardState.showdown.battlefieldId } : null,
  };
}

/**
 * Convert a ResolverAction to a BoardAction (they're the same shape).
 */
function toBoardAction(action: ResolverAction): BoardAction {
  return action as unknown as BoardAction;
}

export interface ResolveEffectOptions {
  boardState: BoardState;
  cardDefs: Map<string, CardDefinition>;
  sourceCardId: string;
  sourceOwnerId: string;
  battlefieldId?: string | null;
  selectedTargets?: string[];
  triggerKind: string;
}

export interface ResolveEffectResult {
  /** Board actions to dispatch immediately. */
  actions: BoardAction[];
  /** Log messages. */
  log: string[];
  /** If the effect needs target selection from the UI. */
  needsTargets: boolean;
  /** Valid target IDs if targeting is needed. */
  validTargetIds: string[];
  /** How many targets still needed. */
  remainingTargets: number;
  /** The abilities that were resolved. */
  resolvedAbilities: StructuredAbility[];
}

/**
 * Resolve structured effects for a card trigger.
 * Returns actions to dispatch and any pending target requests.
 */
export function resolveCardEffects(opts: ResolveEffectOptions): ResolveEffectResult {
  const { boardState, cardDefs, sourceCardId, sourceOwnerId, triggerKind } = opts;

  const card = boardState.cards[sourceCardId];
  if (!card) return emptyResolveResult();

  const def = cardDefs.get(card.definitionId);
  if (!def?.structuredAbilities?.length) return emptyResolveResult();

  // Find abilities matching this trigger
  const abilities = findAbilitiesForTrigger(def.structuredAbilities, triggerKind);
  if (abilities.length === 0) return emptyResolveResult();

  const resolverState = toResolverState(boardState);
  const allActions: BoardAction[] = [];
  const allLog: string[] = [];
  let needsTargets = false;
  let validTargetIds: string[] = [];
  let remainingTargets = 0;

  for (const ability of abilities) {
    const ctx = createEffectContext(
      resolverState,
      cardDefs,
      sourceCardId,
      sourceOwnerId,
      {
        battlefieldId: opts.battlefieldId ?? card.battlefieldId ?? null,
        selectedTargets: opts.selectedTargets ?? [],
      },
    );

    const result = resolveAbility(ability, ctx);

    // Convert resolver actions to board actions
    for (const action of result.actions) {
      allActions.push(toBoardAction(action));
    }
    allLog.push(...result.log);

    // Check for pending targets
    if (result.pendingTargets) {
      needsTargets = true;
      validTargetIds = [...result.pendingTargets.validTargetIds];
      remainingTargets = result.pendingTargets.remainingCount;
    }
  }

  return {
    actions: allActions,
    log: allLog,
    needsTargets,
    validTargetIds,
    remainingTargets,
    resolvedAbilities: [...abilities],
  };
}

/**
 * Check if a card has structured abilities for a given trigger.
 */
export function hasStructuredAbilities(
  cardDefs: Map<string, CardDefinition>,
  definitionId: string,
  triggerKind: string,
): boolean {
  const def = cardDefs.get(definitionId);
  if (!def?.structuredAbilities?.length) return false;
  return findAbilitiesForTrigger(def.structuredAbilities, triggerKind).length > 0;
}

/**
 * Check if a card has any structured abilities at all.
 */
export function hasAnyStructuredAbilities(
  cardDefs: Map<string, CardDefinition>,
  definitionId: string,
): boolean {
  const def = cardDefs.get(definitionId);
  return !!(def?.structuredAbilities?.length);
}

function emptyResolveResult(): ResolveEffectResult {
  return {
    actions: [],
    log: [],
    needsTargets: false,
    validTargetIds: [],
    remainingTargets: 0,
    resolvedAbilities: [],
  };
}
