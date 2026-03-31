/**
 * Bridge between the effect resolution engine and the game UI.
 *
 * Converts BoardState → ResolverBoardState, runs the resolver,
 * and dispatches the resulting actions.
 */

import type { BoardState, BoardAction } from '@riftbound/shared';
import type { CardDefinition, StructuredAbility, ResolverAction } from '@riftbound/engine';
import { resolveAbility, findAbilitiesForTrigger, createEffectContext, toResolverState, getValidTargets } from '@riftbound/engine';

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
  /** If the effect triggers a PLAY_FROM_TRASH flow. */
  pendingPlayFromTrash: { playerId: string; cardFilter: string; maxEnergyCost: number } | null;
  /** If the effect triggers a RETURN_FROM_TRASH flow. */
  pendingReturnFromTrash: { playerId: string; cardFilter: string; count: number; to: string } | null;
  /** If the effect sets a board flag. */
  pendingBoardFlag: { playerId: string; flag: string; duration: string; amount: number } | null;
  /** If the effect grants an extra turn. */
  pendingExtraTurn: { playerId: string } | null;
  /** If the effect triggers hand disruption. */
  pendingHandDisruption: { sourcePlayerId: string; targetPlayerId: string; count: number; mode: 'DISCARD' | 'RECYCLE' } | null;
  /** If the effect triggers a SAVE_ALLY registration. */
  pendingSaveAlly: { playerId: string; sourceCardId: string; mode: 'SACRIFICE' | 'KEEP'; description: string } | null;
  /** If the effect triggers BANISH_AND_REPLAY (re-play ETB). */
  pendingBanishReplay: { playerId: string; replayedCardIds: string[] } | null;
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
  let pendingPlayFromTrash: ResolveEffectResult['pendingPlayFromTrash'] = null;
  let pendingReturnFromTrash: ResolveEffectResult['pendingReturnFromTrash'] = null;
  let pendingBoardFlag: ResolveEffectResult['pendingBoardFlag'] = null;
  let pendingExtraTurn: ResolveEffectResult['pendingExtraTurn'] = null;
  let pendingHandDisruption: ResolveEffectResult['pendingHandDisruption'] = null;
  let pendingSaveAlly: ResolveEffectResult['pendingSaveAlly'] = null;
  let pendingBanishReplay: ResolveEffectResult['pendingBanishReplay'] = null;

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
      } else if (entry.startsWith('PLAY_FROM_TRASH:')) {
        const parts = entry.split(':');
        pendingPlayFromTrash = {
          playerId: parts[1]!,
          cardFilter: parts[2]!,
          maxEnergyCost: parseInt(parts[3]!, 10),
        };
        allLog.push(`Play a ${parts[2]!.toLowerCase()} from trash`);
      } else if (entry.startsWith('RETURN_FROM_TRASH:')) {
        const parts = entry.split(':');
        pendingReturnFromTrash = {
          playerId: parts[1]!,
          cardFilter: parts[2]!,
          count: parseInt(parts[3]!, 10),
          to: parts[4]!,
        };
        allLog.push(`Return a ${parts[2]!.toLowerCase()} from trash to ${parts[4]!.toLowerCase()}`);
      } else if (entry.startsWith('SET_BOARD_FLAG:')) {
        const parts = entry.split(':');
        pendingBoardFlag = {
          playerId: parts[1]!,
          flag: parts[2]!,
          duration: parts[3]!,
          amount: parts[4] ? parseInt(parts[4], 10) : 1,
        };
        allLog.push(`Board flag: ${parts[2]!.replace(/_/g, ' ').toLowerCase()}`);
      } else if (entry.startsWith('EXTRA_TURN:')) {
        const parts = entry.split(':');
        pendingExtraTurn = { playerId: parts[1]! };
        allLog.push(`Extra turn for ${parts[1]}`);
      } else if (entry.startsWith('REVEAL_TOP:')) {
        const parts = entry.split(':');
        pendingPredict = { playerId: parts[1]!, peekCount: parseInt(parts[2]!, 10) };
        allLog.push(`Reveal top ${parts[2]} — pick 1, recycle rest`);
      } else if (entry.startsWith('HAND_DISRUPTION:')) {
        const parts = entry.split(':');
        pendingHandDisruption = {
          sourcePlayerId: parts[1]!,
          targetPlayerId: parts[2]!,
          count: parseInt(parts[3]!, 10),
          mode: (parts[4] as 'DISCARD' | 'RECYCLE') ?? 'DISCARD',
        };
        allLog.push(`Hand disruption — opponent reveals hand`);
      } else if (entry.startsWith('SAVE_ALLY:')) {
        const parts = entry.split(':');
        pendingSaveAlly = {
          playerId: parts[1]!,
          sourceCardId: parts[2]!,
          mode: parts[3] as 'SACRIFICE' | 'KEEP',
          description: parts[4] ?? '',
        };
        allLog.push(`Save ally registered — ${parts[4] ?? 'see card text'}`);
      } else if (entry.startsWith('BANISH_AND_REPLAY:')) {
        const parts = entry.split(':');
        const replayedIds = parts[2] ? parts[2].split(',').filter(Boolean) : [];
        pendingBanishReplay = {
          playerId: parts[1]!,
          replayedCardIds: replayedIds,
        };
        allLog.push(`Banish and replay ${replayedIds.length} unit(s)`);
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

  // If no targets were provided and effects have targeted (non-AoE) specs,
  // detect that we need UI target selection. This handles spells like DAMAGE,
  // BOUNCE_HAND, STUN, etc. that use resolveTargets() with selectedTargets.
  if (!needsTargets && (!opts.selectedTargets || opts.selectedTargets.length === 0)) {
    for (const ability of abilities) {
      for (const effect of ability.effects) {
        const target = (effect as any).target;
        if (!target || target.scope || target.targetType === 'SELF' || target.targetType === 'CONTROLLER' || target.targetType === 'OPPONENT' || target.targetType === 'PLAYER') continue;
        if (target.count > 0) {
          const ctx = createEffectContext(resolverState, cardDefs, sourceCardId, sourceOwnerId, {
            battlefieldId: opts.battlefieldId ?? boardState.cards[sourceCardId]?.battlefieldId ?? null,
            selectedTargets: [],
          });
          const valid = getValidTargets(target, ctx);
          if (valid.length > 0) {
            needsTargets = true;
            validTargetIds = [...valid];
            remainingTargets = target.count;
            break;
          }
        }
      }
      if (needsTargets) break;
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
    pendingPlayFromTrash,
    pendingReturnFromTrash,
    pendingBoardFlag,
    pendingExtraTurn,
    pendingHandDisruption,
    pendingSaveAlly,
    pendingBanishReplay,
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
    pendingPlayFromTrash: null,
    pendingReturnFromTrash: null,
    pendingBoardFlag: null,
    pendingExtraTurn: null,
    pendingHandDisruption: null,
    pendingSaveAlly: null,
    pendingBanishReplay: null,
  };
}
