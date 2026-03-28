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
  /** If the effect needs the player to discard cards. */
  pendingDiscard: { playerId: string; count: number } | null;
  /** If the effect triggers a PREDICT (pick 1 from top N). */
  pendingPredict: { playerId: string; peekCount: number } | null;
  /** If the effect triggers a VISION (peek at top card). */
  pendingVision: { playerId: string; peekCount: number } | null;
  /** If the effect sets a cost modifier. */
  pendingCostModifier: { playerId: string; amount: number; appliesTo: string; temporary: boolean } | null;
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
  let pendingDiscard: ResolveEffectResult['pendingDiscard'] = null;
  let pendingPredict: ResolveEffectResult['pendingPredict'] = null;
  let pendingVision: ResolveEffectResult['pendingVision'] = null;
  let pendingCostModifier: ResolveEffectResult['pendingCostModifier'] = null;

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

    // Parse structured log markers from the resolver
    for (const entry of result.log) {
      if (entry.startsWith('DISCARD:')) {
        const parts = entry.split(':');
        pendingDiscard = { playerId: parts[1]!, count: parseInt(parts[2]!, 10) };
        allLog.push(`Discard ${parts[2]} card(s)`);
      } else if (entry.startsWith('PREDICT:')) {
        const parts = entry.split(':');
        pendingPredict = { playerId: parts[1]!, peekCount: parseInt(parts[2]!, 10) };
        allLog.push('Predict — pick 1 from top 3');
      } else if (entry.startsWith('LOOK_TOP:')) {
        const parts = entry.split(':');
        pendingPredict = { playerId: parts[1]!, peekCount: parseInt(parts[2]!, 10) };
        allLog.push(`Look at top ${parts[2]} — pick 1, recycle rest`);
      } else if (entry.startsWith('VISION:')) {
        const parts = entry.split(':');
        pendingVision = { playerId: parts[1]!, peekCount: parseInt(parts[2]!, 10) };
        allLog.push('Vision — peek at top card');
      } else if (entry.startsWith('COST_MODIFIER:')) {
        const parts = entry.split(':');
        pendingCostModifier = {
          playerId: parts[1]!,
          amount: parseInt(parts[2]!, 10),
          appliesTo: parts[3]!,
          temporary: parts[4] === 'temp',
        };
        const dir = parseInt(parts[2]!, 10) < 0 ? 'less' : 'more';
        allLog.push(`Cost modifier: ${Math.abs(parseInt(parts[2]!, 10))} ${dir} for ${parts[3]!.replace(/_/g, ' ').toLowerCase()}`);
      } else {
        allLog.push(entry);
      }
    }

    // Check for pending targets (including discard targets)
    if (result.pendingTargets) {
      // If the target spec is for HAND zone, this is a discard request
      if (result.pendingTargets.targetSpec.location === 'HAND' && pendingDiscard) {
        needsTargets = true;
        validTargetIds = [...result.pendingTargets.validTargetIds];
        remainingTargets = result.pendingTargets.remainingCount;
      } else {
        needsTargets = true;
        validTargetIds = [...result.pendingTargets.validTargetIds];
        remainingTargets = result.pendingTargets.remainingCount;
      }
    }
  }

  return {
    actions: allActions,
    log: allLog,
    needsTargets,
    validTargetIds,
    remainingTargets,
    resolvedAbilities: [...abilities],
    pendingDiscard,
    pendingPredict,
    pendingVision,
    pendingCostModifier,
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
    pendingDiscard: null,
    pendingPredict: null,
    pendingVision: null,
    pendingCostModifier: null,
  };
}
