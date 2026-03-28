import { Zone, CardStatus } from '../types/enums.js';
import type { ResolverAction } from './board-types.js';
import type {
  StructuredEffect,
  DamageEffect, BuffMightEffect, DebuffMightEffect, DoubleMightEffect,
  HealEffect, KillEffect, StunEffect, ExhaustEffect, ReadyEffect,
  BounceHandEffect, RecallBaseEffect, MoveEffect,
  DrawEffect, DiscardEffect, CounterEffect, BanishEffect,
  PredictEffect, VisionEffect, LookTopEffect, CostModifierEffect,
  GrantKeywordEffect, RemoveKeywordEffect, AddStatusEffect, RemoveStatusEffect,
  AddBuffEffect, SpendBuffEffect,
  ChannelRuneEffect, ReadyRuneEffect, RecycleRuneEffect, GainXpEffect, ScoreEffect,
  CreateUnitTokenEffect, CreateGearTokenEffect,
  SequenceEffect, ConditionalEffect, RepeatEffect, ChooseEffect,
  FightEffect, RevealTopEffect, ReadyOrExhaustEffect, ReturnChampionEffect,
  CombatDamageLastEffect, PlayFromZoneEffect,
} from './types.js';
import type { EffectContext } from './context.js';
import type { EffectResult } from './result.js';
import { actionsResult, emptyResult, mergeResults } from './result.js';
import { resolveTargets } from './targeting.js';
import { resolveAmount, evaluateScaling } from './scaling.js';
import { evaluateCondition } from './conditions.js';

// ════════════════════════════════════════════════════════════════════
// Main resolver dispatch
// ════════════════════════════════════════════════════════════════════

export function resolveEffect(effect: StructuredEffect, ctx: EffectContext): EffectResult {
  switch (effect.type) {
    // Combat
    case 'DAMAGE': return resolveDamage(effect, ctx);
    case 'BUFF_MIGHT': return resolveBuffMight(effect, ctx);
    case 'DEBUFF_MIGHT': return resolveDebuffMight(effect, ctx);
    case 'DOUBLE_MIGHT': return resolveDoubleMight(effect, ctx);
    case 'HEAL': return resolveHeal(effect, ctx);
    case 'KILL': return resolveKill(effect, ctx);
    case 'STUN': return resolveStun(effect, ctx);
    case 'EXHAUST': return resolveExhaust(effect, ctx);
    case 'READY': return resolveReady(effect, ctx);
    case 'BONUS_DAMAGE': return emptyResult(); // Tracked as state, not action

    // Movement
    case 'BOUNCE_HAND': return resolveBounceHand(effect, ctx);
    case 'RECALL_BASE': return resolveRecallBase(effect, ctx);
    case 'MOVE': return resolveMove(effect, ctx);

    // Card flow
    case 'DRAW': return resolveDraw(effect, ctx);
    case 'DISCARD': return resolveDiscard(effect, ctx);
    case 'COUNTER': return resolveCounter(effect, ctx);
    case 'BANISH': return resolveBanish(effect, ctx);
    case 'PREDICT': return resolvePredict(effect, ctx);
    case 'VISION': return resolveVision(effect, ctx);
    case 'LOOK_TOP': return resolveLookTop(effect, ctx);
    case 'REVEAL': return emptyResult(); // UI-driven

    // Keywords & status
    case 'GRANT_KEYWORD': return resolveGrantKeyword(effect, ctx);
    case 'REMOVE_KEYWORD': return resolveRemoveKeyword(effect, ctx);
    case 'ADD_STATUS': return resolveAddStatus(effect, ctx);
    case 'REMOVE_STATUS': return resolveRemoveStatus(effect, ctx);
    case 'ADD_BUFF': return resolveAddBuff(effect, ctx);
    case 'SPEND_BUFF': return resolveSpendBuff(effect, ctx);

    // Resources
    case 'CHANNEL_RUNE': return resolveChannelRune(effect, ctx);
    case 'READY_RUNE': return resolveReadyRune(effect, ctx);
    case 'RECYCLE_RUNE': return resolveRecycleRune(effect, ctx);
    case 'GAIN_XP': return resolveGainXp(effect, ctx);
    case 'SCORE': return resolveScore(effect, ctx);
    case 'COST_MODIFIER': return resolveCostModifier(effect, ctx);

    // Creation
    case 'CREATE_UNIT_TOKEN': return resolveCreateUnitToken(effect, ctx);
    case 'CREATE_GEAR_TOKEN': return resolveCreateGearToken(effect, ctx);
    case 'CREATE_BATTLEFIELD_TOKEN': return emptyResult(); // Special handling needed
    case 'ATTACH_EQUIPMENT': return emptyResult(); // UI-driven

    // Persistent
    case 'AURA': return emptyResult(); // Computed as derived state
    case 'TRANSFORM': return emptyResult(); // Complex state change

    // Composite
    case 'SEQUENCE': return resolveSequence(effect, ctx);
    case 'CONDITIONAL': return resolveConditional(effect, ctx);
    case 'REPEAT': return resolveRepeat(effect, ctx);
    case 'CHOOSE': return resolveChoose(effect, ctx);
    case 'REPLACEMENT': return emptyResult(); // Registered as state-based check

    // Fallback
    case 'MANUAL': return actionsResult([], [`Manual: ${effect.description}`]);

    // ── Extended effect types (log-only or simple resolution) ──
    case 'FIGHT': return resolveFight(effect, ctx);
    case 'REVEAL_TOP': return resolveRevealTop(effect, ctx);
    case 'READY_OR_EXHAUST': return resolveReadyOrExhaust(effect, ctx);
    case 'RETURN_CHAMPION': return resolveReturnChampion(effect, ctx);
    case 'COMBAT_DAMAGE_LAST': return resolveCombatDamageLast(effect, ctx);
    case 'PLAY_FROM_ZONE': return resolvePlayFromZone(effect, ctx);
    case 'RE_TRIGGER_CONQUER': return actionsResult([], ['Re-trigger conquer: resolve the conquer effect again']);
    case 'MOVE_UNITS_TO_BF': return actionsResult([], ['Move units to this battlefield']);
    case 'WIN_CONDITION': return actionsResult([], ['Win condition: check if victory condition is met']);
    case 'SAVE_ALLY': return actionsResult([], ['Save ally: prevent an ally from dying']);
    case 'SET_BOARD_FLAG': return actionsResult([], ['Set board flag: modify board-wide state']);
    case 'RESTRICTION': return actionsResult([], ['Restriction: limit what actions can be taken']);
    case 'EXTRA_TURN': return actionsResult([], ['Extra turn: take an additional turn after this one']);
    case 'BANISH_SELF': return actionsResult([], ['Banish self: remove this card from the game']);
    case 'CHANGE_OWNER': return actionsResult([], ['Change owner: take control of target']);
    case 'EXTRA_HIDDEN_SLOT': return actionsResult([], ['Extra hidden slot: gain an additional hidden zone slot']);
    case 'VARIABLE_DAMAGE': return actionsResult([], ['Variable damage: deal damage based on game state']);
    case 'MASS_CHOOSE_AND_RECYCLE': return actionsResult([], ['Mass choose and recycle: look at cards, keep some, recycle rest']);
    case 'SCORING_RESTRICTION': return actionsResult([], ['Scoring restriction: modify how scoring works']);
    case 'CONDITIONAL_SACRIFICE_GEAR': return actionsResult([], ['Conditional sacrifice gear: you may sacrifice a gear for an effect']);
    case 'OPPONENT_CHOOSE_KILL': return actionsResult([], ['Opponent chooses a unit to kill']);
    case 'MARK_FOR_DEATH': return actionsResult([], ['Mark for death: target is killed if condition met']);
    case 'PLAY_RESTRICTION': return actionsResult([], ['Play restriction: limit what can be played']);
    case 'MASS_REVEAL_BANISH_PLAY': return actionsResult([], ['Mass reveal, banish, and play: reveal cards and resolve']);
    case 'HAND_DISRUPTION': return actionsResult([], ['Hand disruption: interfere with opponent hand']);
    case 'MOVE_SELF_WITH': return actionsResult([], ['Move self with: move together with another unit']);
    case 'COST_MODIFIER_AURA': return actionsResult([], ['Cost modifier aura: reduce costs for certain cards']);
    case 'VICTORY_SCORE_MODIFIER': return actionsResult([], ['Victory score modifier: change the victory score threshold']);

    default:
      return emptyResult();
  }
}

// ════════════════════════════════════════════════════════════════════
// Combat handlers
// ════════════════════════════════════════════════════════════════════

function resolveDamage(effect: DamageEffect, ctx: EffectContext): EffectResult {
  const targets = resolveTargets(effect.target, ctx);
  const totalAmount = resolveAmount(effect.amount, ctx);
  const actions: ResolverAction[] = [];
  const log: string[] = [];

  if (effect.splitAmong && targets.length > 0) {
    const perTarget = Math.floor(totalAmount / targets.length);
    for (const targetId of targets) {
      const card = ctx.boardState.cards[targetId];
      if (!card) continue;
      actions.push({
        type: 'SET_DAMAGE', playerId: ctx.sourceOwnerId,
        cardInstanceId: targetId, damage: card.damage + perTarget,
      });
    }
    log.push(`Deal ${totalAmount} damage split among ${targets.length} targets`);
  } else {
    for (const targetId of targets) {
      const card = ctx.boardState.cards[targetId];
      if (!card) continue;
      actions.push({
        type: 'SET_DAMAGE', playerId: ctx.sourceOwnerId,
        cardInstanceId: targetId, damage: card.damage + totalAmount,
      });
    }
    log.push(`Deal ${totalAmount} damage to ${targets.length} target(s)`);
  }

  return actionsResult(actions, log);
}

function resolveBuffMight(effect: BuffMightEffect, ctx: EffectContext): EffectResult {
  const targets = resolveTargets(effect.target, ctx);
  const amount = resolveAmount(effect.amount, ctx);
  const actions: ResolverAction[] = [];

  for (const targetId of targets) {
    const card = ctx.boardState.cards[targetId];
    if (!card) continue;
    actions.push({
      type: 'SET_MIGHT_MODIFIER', playerId: ctx.sourceOwnerId,
      cardInstanceId: targetId, modifier: card.mightModifier + amount,
    });
  }

  return actionsResult(actions, [`+${amount} Might to ${targets.length} target(s)`]);
}

function resolveDebuffMight(effect: DebuffMightEffect, ctx: EffectContext): EffectResult {
  const targets = resolveTargets(effect.target, ctx);
  const amount = resolveAmount(effect.amount, ctx);
  const actions: ResolverAction[] = [];

  for (const targetId of targets) {
    const card = ctx.boardState.cards[targetId];
    if (!card) continue;
    const def = ctx.cardDefs.get(card.definitionId);

    let newModifier = card.mightModifier - amount;
    if (effect.minimumMight != null && def) {
      const baseMight = def.might ?? 0;
      const effectiveAfter = baseMight + newModifier + card.gearMightBonus;
      if (effectiveAfter < effect.minimumMight) {
        newModifier = effect.minimumMight - baseMight - card.gearMightBonus;
      }
    }

    actions.push({
      type: 'SET_MIGHT_MODIFIER', playerId: ctx.sourceOwnerId,
      cardInstanceId: targetId, modifier: newModifier,
    });
  }

  return actionsResult(actions, [`-${amount} Might to ${targets.length} target(s)`]);
}

function resolveDoubleMight(effect: DoubleMightEffect, ctx: EffectContext): EffectResult {
  const targets = resolveTargets(effect.target, ctx);
  const actions: ResolverAction[] = [];

  for (const targetId of targets) {
    const card = ctx.boardState.cards[targetId];
    if (!card) continue;
    const def = ctx.cardDefs.get(card.definitionId);
    const currentMight = (def?.might ?? 0) + card.mightModifier + card.gearMightBonus;
    actions.push({
      type: 'SET_MIGHT_MODIFIER', playerId: ctx.sourceOwnerId,
      cardInstanceId: targetId, modifier: card.mightModifier + currentMight,
    });
  }

  return actionsResult(actions, [`Double Might`]);
}

function resolveHeal(effect: HealEffect, ctx: EffectContext): EffectResult {
  const targets = resolveTargets(effect.target, ctx);
  const actions: ResolverAction[] = [];

  for (const targetId of targets) {
    const card = ctx.boardState.cards[targetId];
    if (!card) continue;
    if (effect.amount === 0) {
      // Full heal — always produce action (set damage to 0)
      actions.push({
        type: 'SET_DAMAGE', playerId: ctx.sourceOwnerId,
        cardInstanceId: targetId, damage: 0,
      });
    } else if (card.damage > 0) {
      const newDamage = Math.max(0, card.damage - effect.amount);
      actions.push({
        type: 'SET_DAMAGE', playerId: ctx.sourceOwnerId,
        cardInstanceId: targetId, damage: newDamage,
      });
    }
  }

  return actionsResult(actions, [`Heal ${targets.length} target(s)`]);
}

function resolveKill(effect: KillEffect, ctx: EffectContext): EffectResult {
  const targets = resolveTargets(effect.target, ctx);
  const actions: ResolverAction[] = [];

  for (const targetId of targets) {
    const card = ctx.boardState.cards[targetId];
    if (!card) continue;
    actions.push({
      type: 'MOVE_CARD', playerId: card.ownerId,
      cardInstanceId: targetId,
      toZone: { playerId: card.ownerId, zone: Zone.GRAVEYARD },
    });
  }

  return actionsResult(actions, [`Kill ${targets.length} target(s)`]);
}

function resolveStun(effect: StunEffect, ctx: EffectContext): EffectResult {
  const targets = resolveTargets(effect.target, ctx);
  const actions: ResolverAction[] = [];

  for (const targetId of targets) {
    actions.push({
      type: 'ADD_STATUS_MARKER', playerId: ctx.sourceOwnerId,
      cardInstanceId: targetId, marker: 'STUNNED',
    });
    actions.push({
      type: 'TAP_CARD', playerId: ctx.sourceOwnerId,
      cardInstanceId: targetId,
    });
  }

  return actionsResult(actions, [`Stun ${targets.length} target(s)`]);
}

function resolveExhaust(effect: ExhaustEffect, ctx: EffectContext): EffectResult {
  const targets = resolveTargets(effect.target, ctx);
  const actions: ResolverAction[] = targets.map(targetId => ({
    type: 'TAP_CARD' as const, playerId: ctx.sourceOwnerId, cardInstanceId: targetId,
  }));
  return actionsResult(actions);
}

function resolveReady(effect: ReadyEffect, ctx: EffectContext): EffectResult {
  const targets = resolveTargets(effect.target, ctx);
  const actions: ResolverAction[] = targets.map(targetId => ({
    type: 'UNTAP_CARD' as const, playerId: ctx.sourceOwnerId, cardInstanceId: targetId,
  }));
  return actionsResult(actions);
}

// ════════════════════════════════════════════════════════════════════
// Movement handlers
// ════════════════════════════════════════════════════════════════════

function resolveBounceHand(effect: BounceHandEffect, ctx: EffectContext): EffectResult {
  const targets = resolveTargets(effect.target, ctx);
  const actions: ResolverAction[] = [];

  for (const targetId of targets) {
    const card = ctx.boardState.cards[targetId];
    if (!card) continue;
    actions.push({
      type: 'MOVE_CARD', playerId: card.ownerId,
      cardInstanceId: targetId,
      toZone: { playerId: card.ownerId, zone: Zone.HAND },
    });
  }

  return actionsResult(actions, [`Return ${targets.length} to hand`]);
}

function resolveRecallBase(effect: RecallBaseEffect, ctx: EffectContext): EffectResult {
  const targets = resolveTargets(effect.target, ctx);
  const actions: ResolverAction[] = [];

  for (const targetId of targets) {
    const card = ctx.boardState.cards[targetId];
    if (!card) continue;
    actions.push({
      type: 'MOVE_CARD', playerId: card.ownerId,
      cardInstanceId: targetId,
      toZone: { playerId: card.ownerId, zone: Zone.FIELD },
    });
  }

  return actionsResult(actions, [`Recall ${targets.length} to base`]);
}

function resolveMove(effect: MoveEffect, ctx: EffectContext): EffectResult {
  const targets = resolveTargets(effect.target, ctx);
  const actions: ResolverAction[] = [];

  for (const targetId of targets) {
    const card = ctx.boardState.cards[targetId];
    if (!card) continue;
    const zone = effect.destination === 'BASE' ? Zone.FIELD
      : effect.destination === 'HAND' ? Zone.HAND
      : effect.destination === 'GRAVEYARD' ? Zone.GRAVEYARD
      : effect.destination === 'DECK' ? Zone.DECK
      : effect.destination === 'FIELD' ? Zone.FIELD
      : effect.destination === 'BATTLEFIELD' ? Zone.FIELD
      : Zone.FIELD;

    actions.push({
      type: 'MOVE_CARD', playerId: card.ownerId,
      cardInstanceId: targetId,
      toZone: {
        playerId: card.ownerId,
        zone,
        battlefieldId: effect.destinationBattlefieldId ?? undefined,
      },
    });
  }

  return actionsResult(actions);
}

// ════════════════════════════════════════════════════════════════════
// Card flow handlers
// ════════════════════════════════════════════════════════════════════

function resolveDraw(effect: DrawEffect, ctx: EffectContext): EffectResult {
  const count = resolveAmount(effect.count, ctx);
  const actions: ResolverAction[] = [];

  if (effect.player === 'CONTROLLER' || effect.player === 'BOTH') {
    actions.push({ type: 'DRAW_CARD', playerId: ctx.sourceOwnerId, count });
  }
  if (effect.player === 'OPPONENT' || effect.player === 'BOTH') {
    const oppId = ctx.boardState.players.find(p => p.id !== ctx.sourceOwnerId)?.id;
    if (oppId) actions.push({ type: 'DRAW_CARD', playerId: oppId, count });
  }

  return actionsResult(actions, [`Draw ${count}`]);
}

function resolveDiscard(effect: DiscardEffect, ctx: EffectContext): EffectResult {
  // Discard requires player choice — signal the UI with a pendingTargets request
  // pointing at the HAND zone so the player can pick which cards to discard.
  const discardPlayerId = effect.player === 'CONTROLLER'
    ? ctx.sourceOwnerId
    : ctx.boardState.players.find(p => p.id !== ctx.sourceOwnerId)?.id ?? ctx.sourceOwnerId;

  const player = ctx.boardState.players.find(p => p.id === discardPlayerId);
  if (!player || player.hand.length === 0) {
    return actionsResult([], [`Discard ${effect.count} — no cards in hand`]);
  }

  const count = Math.min(effect.count, player.hand.length);

  return {
    actions: [],
    pendingTargets: {
      targetSpec: {
        targetType: 'CARD',
        location: 'HAND',
        count,
        upTo: false,
        scope: null,
        filters: [],
      },
      effectIndex: 0,
      remainingCount: count,
      validTargetIds: [...player.hand],
    },
    pendingChoice: null,
    log: [`DISCARD:${discardPlayerId}:${count}`],
    triggeredCardIds: [],
  };
}

function resolveCounter(_effect: CounterEffect, _ctx: EffectContext): EffectResult {
  // Counter is handled by the chain system, not the effect resolver
  return actionsResult([], ['Counter a spell']);
}

function resolveBanish(effect: BanishEffect, ctx: EffectContext): EffectResult {
  const targets = resolveTargets(effect.target, ctx);
  const actions: ResolverAction[] = [];

  for (const targetId of targets) {
    actions.push({
      type: 'REMOVE_CARD', playerId: ctx.sourceOwnerId,
      cardInstanceId: targetId,
    });
  }

  return actionsResult(actions, [`Banish ${targets.length} target(s)`]);
}

function resolvePredict(_effect: PredictEffect, ctx: EffectContext): EffectResult {
  // PREDICT: look at top 3 cards, pick 1 to draw, recycle the rest.
  // Signal the UI via a log marker that effectBridge/GameBoard can detect.
  return actionsResult([], [`PREDICT:${ctx.sourceOwnerId}:3`]);
}

function resolveVision(_effect: VisionEffect, ctx: EffectContext): EffectResult {
  // VISION: look at top 1 card of deck, may recycle it.
  // Signal the UI via a log marker that effectBridge/GameBoard can detect.
  return actionsResult([], [`VISION:${ctx.sourceOwnerId}:1`]);
}

function resolveLookTop(effect: LookTopEffect, ctx: EffectContext): EffectResult {
  // LOOK_TOP: look at top N cards of deck, pick 1, recycle rest.
  // Signal the UI via a log marker — same as PREDICT but with variable count.
  const count = effect.count ?? 3;
  return actionsResult([], [`LOOK_TOP:${ctx.sourceOwnerId}:${count}`]);
}

function resolveCostModifier(effect: CostModifierEffect, ctx: EffectContext): EffectResult {
  // Cost modifiers are tracked as game state — log for the UI to interpret.
  // Dynamic cost reduction from card text already handles most cases.
  return actionsResult([], [`COST_MODIFIER:${ctx.sourceOwnerId}:${effect.amount}:${effect.appliesTo}:${effect.temporary ? 'temp' : 'perm'}`]);
}

// ════════════════════════════════════════════════════════════════════
// Keyword & status handlers
// ════════════════════════════════════════════════════════════════════

function resolveGrantKeyword(effect: GrantKeywordEffect, ctx: EffectContext): EffectResult {
  const targets = resolveTargets(effect.target, ctx);
  const keyword = effect.value != null ? `${effect.keyword} ${effect.value}` : effect.keyword;
  const actions: ResolverAction[] = targets.map(targetId => ({
    type: 'ADD_KEYWORD' as const,
    playerId: ctx.sourceOwnerId,
    cardInstanceId: targetId,
    keyword,
  }));
  return actionsResult(actions, [`Grant ${keyword}`]);
}

function resolveRemoveKeyword(effect: RemoveKeywordEffect, ctx: EffectContext): EffectResult {
  const targets = resolveTargets(effect.target, ctx);
  const actions: ResolverAction[] = targets.map(targetId => ({
    type: 'REMOVE_KEYWORD' as const,
    playerId: ctx.sourceOwnerId,
    cardInstanceId: targetId,
    keyword: effect.keyword,
  }));
  return actionsResult(actions);
}

function resolveAddStatus(effect: AddStatusEffect, ctx: EffectContext): EffectResult {
  const targets = resolveTargets(effect.target, ctx);
  const actions: ResolverAction[] = targets.map(targetId => ({
    type: 'ADD_STATUS_MARKER' as const,
    playerId: ctx.sourceOwnerId,
    cardInstanceId: targetId,
    marker: effect.marker,
  }));
  return actionsResult(actions);
}

function resolveRemoveStatus(effect: RemoveStatusEffect, ctx: EffectContext): EffectResult {
  const targets = resolveTargets(effect.target, ctx);
  const actions: ResolverAction[] = targets.map(targetId => ({
    type: 'REMOVE_STATUS_MARKER' as const,
    playerId: ctx.sourceOwnerId,
    cardInstanceId: targetId,
    marker: effect.marker,
  }));
  return actionsResult(actions);
}

function resolveAddBuff(effect: AddBuffEffect, ctx: EffectContext): EffectResult {
  const targets = resolveTargets(effect.target, ctx);
  const actions: ResolverAction[] = [];
  for (const targetId of targets) {
    const card = ctx.boardState.cards[targetId];
    if (!card) continue;
    // Only add buff if not already buffed
    if (card.mightModifier <= 0) {
      actions.push({
        type: 'SET_MIGHT_MODIFIER', playerId: ctx.sourceOwnerId,
        cardInstanceId: targetId, modifier: card.mightModifier + 1,
      });
    }
  }
  return actionsResult(actions, ['Add buff']);
}

function resolveSpendBuff(effect: SpendBuffEffect, ctx: EffectContext): EffectResult {
  const targets = resolveTargets(effect.target, ctx);
  const actions: ResolverAction[] = [];
  for (const targetId of targets) {
    const card = ctx.boardState.cards[targetId];
    if (!card || card.mightModifier <= 0) continue;
    const spent = effect.count === 'ALL' ? card.mightModifier : Math.min(effect.count, card.mightModifier);
    actions.push({
      type: 'SET_MIGHT_MODIFIER', playerId: ctx.sourceOwnerId,
      cardInstanceId: targetId, modifier: card.mightModifier - spent,
    });
  }
  return actionsResult(actions, ['Spend buff']);
}

// ════════════════════════════════════════════════════════════════════
// Resource handlers
// ════════════════════════════════════════════════════════════════════

function resolveChannelRune(effect: ChannelRuneEffect, ctx: EffectContext): EffectResult {
  const actions: ResolverAction[] = [{
    type: 'DRAW_RUNE', playerId: ctx.sourceOwnerId, count: effect.count,
  }];
  // If exhausted, tap the channeled runes after drawing
  // (this is handled by the game flow, not individual actions)
  return actionsResult(actions, [`Channel ${effect.count} rune(s)`]);
}

function resolveReadyRune(effect: ReadyRuneEffect, ctx: EffectContext): EffectResult {
  const player = ctx.boardState.players.find(p => p.id === ctx.sourceOwnerId);
  if (!player) return emptyResult();

  const exhaustedRunes = player.runePool.filter(id => {
    const card = ctx.boardState.cards[id];
    return card && card.status === CardStatus.EXHAUSTED;
  });

  const count = Math.min(effect.count, exhaustedRunes.length);
  const actions: ResolverAction[] = exhaustedRunes.slice(0, count).map(id => ({
    type: 'UNTAP_CARD' as const, playerId: ctx.sourceOwnerId, cardInstanceId: id,
  }));

  return actionsResult(actions, [`Ready ${count} rune(s)`]);
}

function resolveGainXp(effect: GainXpEffect, ctx: EffectContext): EffectResult {
  const card = ctx.boardState.cards[ctx.sourceCardId];
  if (!card) return emptyResult();
  const currentXp = card.counters['XP'] ?? 0;
  const newXp = currentXp + effect.amount;
  const actions: ResolverAction[] = [{
    type: 'SET_COUNTER', playerId: ctx.sourceOwnerId,
    cardInstanceId: ctx.sourceCardId, counterName: 'XP', value: newXp,
  }];
  return actionsResult(actions, [`Gain ${effect.amount} XP (now ${newXp})`]);
}

function resolveRecycleRune(effect: RecycleRuneEffect, ctx: EffectContext): EffectResult {
  const player = ctx.boardState.players.find(p => p.id === ctx.sourceOwnerId);
  if (!player) return emptyResult();
  const poolRunes = player.runePool;
  const count = Math.min(effect.count, poolRunes.length);
  if (count <= 0) return emptyResult();
  const actions: ResolverAction[] = poolRunes.slice(0, count).map(id => ({
    type: 'RECYCLE_RUNE' as const, playerId: ctx.sourceOwnerId, runeInstanceId: id,
  }));
  return actionsResult(actions, [`Recycle ${count} rune(s)`]);
}

function resolveScore(effect: ScoreEffect, ctx: EffectContext): EffectResult {
  const amount = resolveAmount(effect.amount, ctx);
  const targetPlayerId = effect.player === 'CONTROLLER' ? ctx.sourceOwnerId
    : ctx.boardState.players.find(p => p.id !== ctx.sourceOwnerId)?.id;
  if (!targetPlayerId) return emptyResult();

  const player = ctx.boardState.players.find(p => p.id === targetPlayerId);
  if (!player) return emptyResult();

  const actions: ResolverAction[] = [{
    type: 'SET_SCORE',
    playerId: ctx.sourceOwnerId,
    targetPlayerId,
    score: player.score + amount,
  }];

  return actionsResult(actions, [`Score ${amount} point(s)`]);
}

// ════════════════════════════════════════════════════════════════════
// Creation handlers
// ════════════════════════════════════════════════════════════════════

function resolveCreateUnitToken(effect: CreateUnitTokenEffect, ctx: EffectContext): EffectResult {
  const count = resolveAmount(effect.count, ctx);
  const actions: ResolverAction[] = [];

  const zone = effect.destination === 'BASE' ? Zone.FIELD : Zone.FIELD;
  const battlefieldId = effect.destination === 'HERE' ? (ctx.battlefieldId ?? undefined) : undefined;

  for (let i = 0; i < count; i++) {
    // We need a token definition ID — use a convention like "token-{name}-{might}"
    const tokenDefId = `token-${effect.tokenName.toLowerCase().replace(/\s+/g, '-')}-${effect.might}`;
    actions.push({
      type: 'CREATE_TOKEN',
      playerId: ctx.sourceOwnerId,
      definitionId: tokenDefId,
      toZone: { playerId: ctx.sourceOwnerId, zone, battlefieldId },
    });
  }

  return actionsResult(actions, [`Create ${count} ${effect.tokenName} token(s)`]);
}

function resolveCreateGearToken(effect: CreateGearTokenEffect, ctx: EffectContext): EffectResult {
  const actions: ResolverAction[] = [];

  for (let i = 0; i < effect.count; i++) {
    const tokenDefId = `token-${effect.tokenName.toLowerCase().replace(/\s+/g, '-')}`;
    actions.push({
      type: 'CREATE_TOKEN',
      playerId: ctx.sourceOwnerId,
      definitionId: tokenDefId,
      toZone: { playerId: ctx.sourceOwnerId, zone: Zone.FIELD },
    });
  }

  return actionsResult(actions, [`Create ${effect.count} ${effect.tokenName} token(s)`]);
}

// ════════════════════════════════════════════════════════════════════
// Composite handlers
// ════════════════════════════════════════════════════════════════════

function resolveSequence(effect: SequenceEffect, ctx: EffectContext): EffectResult {
  const results: EffectResult[] = [];
  for (const step of effect.steps) {
    const result = resolveEffect(step, ctx);
    results.push(result);
    // If a step needs targets, stop and return the pending request
    if (result.pendingTargets || result.pendingChoice) {
      return mergeResults(...results);
    }
  }
  return mergeResults(...results);
}

function resolveConditional(effect: ConditionalEffect, ctx: EffectContext): EffectResult {
  const conditionMet = evaluateCondition(effect.condition, ctx);
  const branch = conditionMet ? effect.then : effect.else;
  if (!branch) return emptyResult();

  const results: EffectResult[] = [];
  for (const step of branch) {
    results.push(resolveEffect(step, ctx));
  }
  return mergeResults(...results);
}

function resolveRepeat(effect: RepeatEffect, ctx: EffectContext): EffectResult {
  const count = evaluateScaling(effect.count, ctx);
  const results: EffectResult[] = [];

  for (let i = 0; i < count; i++) {
    for (const step of effect.effects) {
      results.push(resolveEffect(step, ctx));
    }
  }

  return mergeResults(...results);
}

function resolveChoose(effect: ChooseEffect, ctx: EffectContext): EffectResult {
  // Return a pending choice for the UI to resolve
  return {
    actions: [],
    pendingTargets: null,
    pendingChoice: {
      options: effect.options,
      uniquePerTurn: effect.uniquePerTurn,
      alreadyChosen: ctx.chosenThisTurn,
    },
    log: ['Choose one'],
    triggeredCardIds: [],
  };
}

// ════════════════════════════════════════════════════════════════════
// Extended effect handlers (non-core types used by specific cards)
// ════════════════════════════════════════════════════════════════════

function resolveFight(effect: FightEffect, ctx: EffectContext): EffectResult {
  // Fight: two targeted units deal their might as damage to each other
  const units1 = resolveTargets(effect.target1, ctx);
  const units2 = resolveTargets(effect.target2, ctx);
  const actions: ResolverAction[] = [];

  const getMight = (cardId: string): number => {
    const card = ctx.boardState.cards[cardId];
    if (!card) return 0;
    const def = ctx.cardDefs.get(card.definitionId);
    return (def?.might ?? 0) + card.mightModifier + card.gearMightBonus;
  };

  for (const id1 of units1) {
    const card1 = ctx.boardState.cards[id1];
    if (!card1) continue;
    const might1 = getMight(id1);

    for (const id2 of units2) {
      const card2 = ctx.boardState.cards[id2];
      if (!card2) continue;
      const might2 = getMight(id2);

      actions.push({
        type: 'SET_DAMAGE', playerId: ctx.sourceOwnerId,
        cardInstanceId: id2, damage: card2.damage + might1,
      });
      actions.push({
        type: 'SET_DAMAGE', playerId: ctx.sourceOwnerId,
        cardInstanceId: id1, damage: card1.damage + might2,
      });
    }
  }

  return actionsResult(actions, [`Fight: units deal their might as damage to each other`]);
}

function resolveRevealTop(effect: RevealTopEffect, ctx: EffectContext): EffectResult {
  const count = effect.count ?? 1;
  return actionsResult([], [`LOOK_TOP:${ctx.sourceOwnerId}:${count}`]);
}

function resolveReadyOrExhaust(effect: ReadyOrExhaustEffect, ctx: EffectContext): EffectResult {
  const targets = resolveTargets(effect.target, ctx);
  const actions: ResolverAction[] = targets.map(targetId => ({
    type: 'UNTAP_CARD' as const, playerId: ctx.sourceOwnerId, cardInstanceId: targetId,
  }));
  return actionsResult(actions, [`Ready or exhaust ${targets.length} target(s)`]);
}

function resolveReturnChampion(effect: ReturnChampionEffect, ctx: EffectContext): EffectResult {
  // Return a champion from one zone (e.g., graveyard) to another (e.g., legend zone)
  const fromZone = effect.from === 'GRAVEYARD' ? Zone.GRAVEYARD : Zone.FIELD;
  const toZone = effect.to === 'LEGEND_ZONE' ? Zone.LEGEND_ZONE : Zone.FIELD;

  // Find a champion card in the source zone
  const player = ctx.boardState.players.find(p => p.id === ctx.sourceOwnerId);
  if (!player) return emptyResult();

  const championCards = Object.entries(ctx.boardState.cards).filter(([_id, card]) => {
    if (card.ownerId !== ctx.sourceOwnerId) return false;
    if (card.zone !== fromZone) return false;
    const def = ctx.cardDefs.get(card.definitionId);
    return def?.championName != null;
  });

  if (championCards.length === 0) {
    return actionsResult([], [`Return champion: no champion found in ${effect.from}`]);
  }

  const entry = championCards[0]!;
  const [cardId, card] = entry;
  return actionsResult([{
    type: 'MOVE_CARD', playerId: card.ownerId,
    cardInstanceId: cardId,
    toZone: { playerId: card.ownerId, zone: toZone },
  }], [`Return champion from ${effect.from} to ${effect.to}`]);
}

function resolveCombatDamageLast(effect: CombatDamageLastEffect, ctx: EffectContext): EffectResult {
  const targets = resolveTargets(effect.target, ctx);
  const actions: ResolverAction[] = targets.map(targetId => ({
    type: 'ADD_KEYWORD' as const,
    playerId: ctx.sourceOwnerId,
    cardInstanceId: targetId,
    keyword: 'BACKLINE',
  }));
  return actionsResult(actions, [`Grant BACKLINE (deal combat damage last)`]);
}

function resolvePlayFromZone(effect: PlayFromZoneEffect, _ctx: EffectContext): EffectResult {
  // Play a card from a non-standard zone (e.g., graveyard) to the field
  return actionsResult([], [`Play from ${effect.fromZone}: ${effect.description}`]);
}
