import type { ResolverAction } from './board-types.js';
import type { TargetSpec, ChooseOption } from './types.js';

/**
 * Result of resolving an effect or ability.
 */
export interface EffectResult {
  /** Board actions to dispatch. */
  readonly actions: readonly ResolverAction[];
  /** If the effect needs more targets from the UI. */
  readonly pendingTargets: PendingTargetRequest | null;
  /** If the effect presents a choice to the player. */
  readonly pendingChoice: PendingChoiceRequest | null;
  /** Log messages for the game log. */
  readonly log: readonly string[];
}

/**
 * Request for the UI to select targets.
 */
export interface PendingTargetRequest {
  readonly targetSpec: TargetSpec;
  readonly effectIndex: number;
  readonly remainingCount: number;
  readonly validTargetIds: readonly string[];
}

/**
 * Request for the UI to make a choice.
 */
export interface PendingChoiceRequest {
  readonly options: readonly ChooseOption[];
  readonly uniquePerTurn: boolean;
  readonly alreadyChosen: readonly string[];
}

/** Create an empty result. */
export function emptyResult(): EffectResult {
  return { actions: [], pendingTargets: null, pendingChoice: null, log: [] };
}

/** Create a result with actions. */
export function actionsResult(actions: readonly ResolverAction[], log: readonly string[] = []): EffectResult {
  return { actions, pendingTargets: null, pendingChoice: null, log };
}

/** Merge multiple results into one. */
export function mergeResults(...results: readonly EffectResult[]): EffectResult {
  const actions: ResolverAction[] = [];
  const log: string[] = [];
  let pendingTargets: PendingTargetRequest | null = null;
  let pendingChoice: PendingChoiceRequest | null = null;

  for (const r of results) {
    actions.push(...r.actions);
    log.push(...r.log);
    if (r.pendingTargets && !pendingTargets) pendingTargets = r.pendingTargets;
    if (r.pendingChoice && !pendingChoice) pendingChoice = r.pendingChoice;
  }

  return { actions, pendingTargets, pendingChoice, log };
}
