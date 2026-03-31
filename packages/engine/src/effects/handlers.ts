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
  MoveUnitEffect, EnterReadyEffect, ReturnFromTrashEffect, PlayFromTrashEffect,
  BanishAndReplayEffect, SwapPositionsEffect, MillEffect,
  RecycleFromTrashEffect, RecycleSelfEffect, MassDiscardAndDrawEffect,
  TuckToDeckEffect, SwapMightEffect, EachPlayerChannelEffect,
  EachPlayerKillsEffect, BanishSelfEffect, ChangeOwnerEffect, ExtraTurnEffect,
  VariableDamageEffect, HandDisruptionEffect,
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

    // ── Extended effect types (real resolution) ──
    case 'FIGHT': return resolveFight(effect, ctx);
    case 'REVEAL_TOP': return resolveRevealTop(effect, ctx);
    case 'READY_OR_EXHAUST': return resolveReadyOrExhaust(effect, ctx);
    case 'RETURN_CHAMPION': return resolveReturnChampion(effect, ctx);
    case 'COMBAT_DAMAGE_LAST': return resolveCombatDamageLast(effect, ctx);
    case 'PLAY_FROM_ZONE': return resolvePlayFromZone(effect, ctx);

    // ── New action-producing handlers ──
    case 'MOVE_UNIT': return resolveMoveUnit(effect, ctx);
    case 'ENTER_READY': return resolveEnterReady(effect, ctx);
    case 'RETURN_FROM_TRASH': return resolveReturnFromTrash(effect, ctx);
    case 'PLAY_FROM_TRASH': return resolvePlayFromTrash(effect, ctx);
    case 'BANISH_AND_REPLAY': return resolveBanishAndReplay(effect, ctx);
    case 'SWAP_POSITIONS': return resolveSwapPositions(effect, ctx);
    case 'MILL': return resolveMill(effect, ctx);
    case 'RECYCLE_FROM_TRASH': return resolveRecycleFromTrash(effect, ctx);
    case 'RECYCLE_SELF': return resolveRecycleSelf(effect, ctx);
    case 'MASS_DISCARD_AND_DRAW': return resolveMassDiscardAndDraw(effect, ctx);
    case 'TUCK_TO_DECK': return resolveTuckToDeck(effect, ctx);
    case 'SWAP_MIGHT': return resolveSwapMight(effect, ctx);
    case 'EACH_PLAYER_CHANNEL': return resolveEachPlayerChannel(effect, ctx);
    case 'EACH_PLAYER_KILLS': return resolveEachPlayerKills(effect, ctx);
    case 'BANISH_SELF': return resolveBanishSelf(effect, ctx);
    case 'CHANGE_OWNER': return resolveChangeOwner(effect, ctx);
    case 'EXTRA_TURN': return resolveExtraTurn(effect, ctx);
    case 'VARIABLE_DAMAGE': return resolveVariableDamage(effect, ctx);
    case 'HAND_DISRUPTION': return resolveHandDisruption(effect, ctx);
    case 'DETACH_EQUIPMENT': return actionsResult([], ['Detach equipment from unit']);

    // ── Log-only (declarative / passive — handled by UI or state) ──
    case 'RE_TRIGGER_CONQUER': return actionsResult([], [`Manual: PLAYER: Re-trigger the conquer effect on this battlefield (fire ON_CONQUER for your surviving units again).`]);
    case 'MOVE_UNITS_TO_BF': return actionsResult([], [`Manual: PLAYER: Move any number of your units from base to a battlefield.`]);
    case 'WIN_CONDITION': return actionsResult([], [`Manual: PLAYER: Check if the win condition on this card is met. If so, you win the game.`]);
    case 'SAVE_ALLY': return actionsResult([], [`SAVE_ALLY:${ctx.sourceOwnerId}:${ctx.sourceCardId}:${(effect as any).sacrificeSelf ? 'SACRIFICE' : 'KEEP'}:${(effect as any).description ?? ''}`]);
    case 'SET_BOARD_FLAG': return actionsResult([], [`SET_BOARD_FLAG:${ctx.sourceOwnerId}:${(effect as any).flag ?? 'UNKNOWN'}:${(effect as any).duration ?? 'THIS_TURN'}:${(effect as any).amount ?? 1}`]);
    case 'RESTRICTION': return actionsResult([], [`Manual: PLAYER: Restriction active — ${(effect as any).restriction ?? 'see card text'}.`]);
    case 'EXTRA_HIDDEN_SLOT': return actionsResult([], [`Manual: PLAYER: You gain an additional hidden zone slot this turn.`]);
    case 'MASS_CHOOSE_AND_RECYCLE': return actionsResult([], [`Manual: PLAYER: Look at the revealed cards, choose which to keep (draw), recycle the rest to the bottom of your deck.`]);
    case 'SCORING_RESTRICTION': return actionsResult([], [`Manual: PLAYER: Scoring restriction — ${(effect as any).description ?? 'see card text'}.`]);
    case 'CONDITIONAL_SACRIFICE_GEAR': return actionsResult([], [`Manual: PLAYER: You may sacrifice (kill) a gear you control to activate this effect. Drag the gear to graveyard if you choose to.`]);
    case 'OPPONENT_CHOOSE_KILL': return actionsResult([], [`Manual: OPPONENT: Choose one of your units and move it to the graveyard (kill it).`]);
    case 'MARK_FOR_DEATH': return actionsResult([], [`Manual: PLAYER: Mark the target unit — if the condition on this card is met before end of turn, kill that unit (move to graveyard).`]);
    case 'PLAY_RESTRICTION': return actionsResult([], [`Manual: PLAYER: Play restriction active — ${(effect as any).restriction ?? 'see card text'}.`]);
    case 'MASS_REVEAL_BANISH_PLAY': return actionsResult([], [`Manual: PLAYER: Reveal cards from top of deck, banish the ones that don't match, and play one that does (ignoring its cost).`]);
    case 'MOVE_SELF_WITH': return actionsResult([], [`Manual: PLAYER: When this unit moves, move it together with the attached/paired unit to the same location.`]);
    case 'COST_MODIFIER_AURA': return actionsResult([], [`COST_MODIFIER_AURA:${ctx.sourceOwnerId}`]);
    case 'VICTORY_SCORE_MODIFIER': return actionsResult([], [`Manual: PLAYER: This card modifies how many points you need to win (or grants bonus points). Adjust score by ${(effect as any).amount ?? 0}.`]);

    // ── Declarative / passive types (handled by UI, card text, or game state) ──
    case 'ATTACH_TO_UNIT': return actionsResult([], ['Manual: PLAYER: Drag this gear onto a friendly unit to equip it.']);
    case 'ADD_RESOURCE': return actionsResult([], [`Manual: PLAYER: Add resource — ${(effect as any).description ?? 'channel a rune or gain a resource per card text'}.`]);
    case 'ADDITIONAL_PLAY_COST': return actionsResult([], [`Manual: PLAYER: Additional play cost required — ${(effect as any).description ?? 'see card text'}.`]);
    case 'COST_REDUCTION': return actionsResult([], [`Manual: PLAYER: Cost reduction active — ${(effect as any).description ?? 'see card text'}.`]);
    case 'PLAY_RESTRICTION_OVERRIDE': return actionsResult([], [`Manual: PLAYER: Play restriction override — ${(effect as any).restriction ?? 'you may play this card despite normal restrictions'}.`]);
    case 'OPTIONAL_ADDITIONAL_COST': return actionsResult([], [`Manual: PLAYER: You may pay an additional cost — ${(effect as any).costDescription ?? 'see card text'} — for a bonus effect.`]);
    case 'DYNAMIC_MIGHT': return actionsResult([], [`Manual: PLAYER: This unit's Might changes dynamically — ${(effect as any).description ?? 'adjust Might based on card text conditions'}.`]);
    case 'OPTIONAL_PAY_TO_SCORE': return actionsResult([], [`OPTIONAL_PAY_TO_SCORE:${ctx.sourceOwnerId}:${(effect as any).amount ?? 1}`]);
    case 'COPY_ALL_ABILITIES': return actionsResult([], [`Manual: PLAYER: This unit copies all abilities from ${(effect as any).source ?? 'friendly cards'}. Apply their ETB/triggers as if this card had them.`]);
    case 'DEATHKNELL_EXTRA_TRIGGER': return actionsResult([], [`Manual: PLAYER: When a friendly unit with [Deathknell] dies, trigger its Deathknell ${(effect as any).count ?? 1} extra time(s).`]);
    case 'OPTIONAL_SELF_SACRIFICE': return actionsResult([], [`Manual: PLAYER: You may kill this unit (move to graveyard) to activate its sacrifice effect. See card text.`]);
    case 'BONUS_DAMAGE_ZONE': return actionsResult([], [`Manual: PLAYER: Your units at this battlefield deal +${(effect as any).amount ?? 1} bonus damage in combat.`]);
    case 'REPLACE_BATTLEFIELD': return actionsResult([], [`Manual: PLAYER: Replace the current battlefield with ${(effect as any).tokenName ?? 'a new battlefield token'}. Remove the old one and place the new one.`]);
    case 'PLAY_FROM_HAND': return actionsResult([], [`PLAY_FROM_HAND:${ctx.sourceOwnerId}:${(effect as any).cardFilter ?? 'ANY'}`]);
    case 'OPPONENT_REVEAL_AND_BANISH': return actionsResult([], [`Manual: PLAYER: Opponent reveals cards from top of deck. Choose one to banish and play for free.`]);
    case 'REVEAL_UNTIL': return actionsResult([], [`Manual: PLAYER: Reveal cards from top of deck until you find a ${(effect as any).cardFilter ?? 'card'}. Draw it, recycle the rest.`]);
    case 'PLAY_BANISHED_UNITS': return actionsResult([], [`Manual: PLAYER: Play all units that were banished with this card back onto the field (ignoring costs). Fire their ETB effects.`]);

    // ── New structured types (from parser, handled by getLegalMoves or UI) ──
    case 'PLAY_LOCATION_OVERRIDE': return emptyResult(); // Handled by getLegalMoves.getPlayLocationOverrides()
    case 'PLAY_RESTRICTION_OVERRIDE': return emptyResult(); // Handled by getLegalMoves
    case 'PLAY_UNIT_TO_BATTLEFIELD': return actionsResult([], [`Manual: PLAYER: Play a unit from hand directly to a battlefield you control, reducing its cost by ${(effect as any).costReduction ?? 0}.`]);
    case 'PLAY_AND_ATTACH_EQUIPMENT': return actionsResult([], [`Manual: PLAYER: Play an Equipment${(effect as any).maxEnergyCost != null ? ` (cost ≤ ${(effect as any).maxEnergyCost})` : ''}${(effect as any).ignoreEnergyCost ? ', ignoring its cost' : ''}, and attach it to this unit.`]);
    case 'RECYCLE_UNIT_TO_PLAY_FROM_TRASH': return actionsResult([], [`Manual: PLAYER: Recycle a friendly unit to play a ${(effect as any).cardFilter ?? 'unit'} from your trash. Reduce its cost by the recycled unit's Might.`]);
    case 'COPY_STATS_TO_ALLY': return actionsResult([], [`Manual: PLAYER: Give another friendly unit this unit's keywords and +Might equal to this unit's Might this turn.`]);
    case 'EXCESS_DAMAGE_TO_TARGET': return actionsResult([], [`Manual: PLAYER: If you assigned ${(effect as any).threshold ?? 5}+ excess damage to enemies, deal that much to another enemy unit.`]);
    case 'PLAY_FROM_DECK_TOP': return actionsResult([], [`Manual: PLAYER: ${(effect as any).description ?? 'Play a card from the revealed top cards, ignoring its cost. Recycle the rest.'}`]);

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
  const actionType = effect.temporary ? 'SET_MIGHT_MODIFIER' as const : 'SET_PERMANENT_MIGHT_MODIFIER' as const;

  for (const targetId of targets) {
    const card = ctx.boardState.cards[targetId];
    if (!card) continue;
    const currentMod = effect.temporary ? card.mightModifier : (card.permanentMightModifier ?? 0);
    actions.push({
      type: actionType, playerId: ctx.sourceOwnerId,
      cardInstanceId: targetId, modifier: currentMod + amount,
    });
  }

  return actionsResult(actions, [`+${amount} ${effect.temporary ? 'temporary ' : ''}Might to ${targets.length} target(s)`]);
}

function resolveDebuffMight(effect: DebuffMightEffect, ctx: EffectContext): EffectResult {
  const targets = resolveTargets(effect.target, ctx);
  const amount = resolveAmount(effect.amount, ctx);
  const actions: ResolverAction[] = [];
  const actionType = effect.temporary ? 'SET_MIGHT_MODIFIER' as const : 'SET_PERMANENT_MIGHT_MODIFIER' as const;

  for (const targetId of targets) {
    const card = ctx.boardState.cards[targetId];
    if (!card) continue;
    const def = ctx.cardDefs.get(card.definitionId);
    const currentMod = effect.temporary ? card.mightModifier : (card.permanentMightModifier ?? 0);

    let newModifier = currentMod - amount;
    if (effect.minimumMight != null && def) {
      const baseMight = def.might ?? 0;
      const totalOtherMod = (effect.temporary ? (card.permanentMightModifier ?? 0) : card.mightModifier) + card.gearMightBonus;
      const effectiveAfter = baseMight + newModifier + totalOtherMod;
      if (effectiveAfter < effect.minimumMight) {
        newModifier = effect.minimumMight - baseMight - totalOtherMod;
      }
    }

    actions.push({
      type: actionType, playerId: ctx.sourceOwnerId,
      cardInstanceId: targetId, modifier: newModifier,
    });
  }

  return actionsResult(actions, [`-${amount} ${effect.temporary ? 'temporary ' : ''}Might to ${targets.length} target(s)`]);
}

function resolveDoubleMight(effect: DoubleMightEffect, ctx: EffectContext): EffectResult {
  const targets = resolveTargets(effect.target, ctx);
  const actions: ResolverAction[] = [];
  const actionType = effect.temporary ? 'SET_MIGHT_MODIFIER' as const : 'SET_PERMANENT_MIGHT_MODIFIER' as const;

  for (const targetId of targets) {
    const card = ctx.boardState.cards[targetId];
    if (!card) continue;
    const def = ctx.cardDefs.get(card.definitionId);
    const currentMight = (def?.might ?? 0) + card.mightModifier + (card.permanentMightModifier ?? 0) + card.gearMightBonus;
    const currentMod = effect.temporary ? card.mightModifier : (card.permanentMightModifier ?? 0);
    actions.push({
      type: actionType, playerId: ctx.sourceOwnerId,
      cardInstanceId: targetId, modifier: currentMod + currentMight,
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

function resolveCounter(effect: CounterEffect, _ctx: EffectContext): EffectResult {
  // Counter is handled by the chain system, not the effect resolver
  const parts = ['Counter a spell'];
  if (effect.maxEnergyCost != null) parts.push(`maxEnergy:${effect.maxEnergyCost}`);
  if (effect.maxPowerCost != null) parts.push(`maxPower:${effect.maxPowerCost}`);
  if (effect.unlessPayAmount != null) parts.push(`unlessPay:${effect.unlessPayAmount}`);
  return actionsResult([], [parts.join(' ')]);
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
    // Buffs are permanent +1 Might; only add if not already buffed
    const permMod = card.permanentMightModifier ?? 0;
    if (permMod <= 0) {
      actions.push({
        type: 'SET_PERMANENT_MIGHT_MODIFIER', playerId: ctx.sourceOwnerId,
        cardInstanceId: targetId, modifier: permMod + 1,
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
    if (!card) continue;
    const permMod = card.permanentMightModifier ?? 0;
    if (permMod <= 0) continue;
    const spent = effect.count === 'ALL' ? permMod : Math.min(effect.count, permMod);
    actions.push({
      type: 'SET_PERMANENT_MIGHT_MODIFIER', playerId: ctx.sourceOwnerId,
      cardInstanceId: targetId, modifier: permMod - spent,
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
    // If a step needs a choice, stop — can't continue without the choice.
    // But for pendingTargets (DISCARD), continue — remaining actions are deferred by the UI.
    if (result.pendingChoice) {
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
    return (def?.might ?? 0) + card.mightModifier + (card.permanentMightModifier ?? 0) + card.gearMightBonus;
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

// ════════════════════════════════════════════════════════════════════
// New action-producing handlers
// ════════════════════════════════════════════════════════════════════

function resolveMoveUnit(effect: MoveUnitEffect, ctx: EffectContext): EffectResult {
  const targets = resolveTargets(effect.target, ctx);
  const actions: ResolverAction[] = [];

  for (const targetId of targets) {
    const card = ctx.boardState.cards[targetId];
    if (!card) continue;

    // Determine destination: move to source's battlefield if available, otherwise base
    const destBattlefieldId = ctx.battlefieldId ?? undefined;
    actions.push({
      type: 'MOVE_CARD', playerId: card.ownerId,
      cardInstanceId: targetId,
      toZone: {
        playerId: card.ownerId,
        zone: Zone.FIELD,
        battlefieldId: destBattlefieldId,
      },
    });
  }

  return actionsResult(actions, [`Move ${targets.length} unit(s)`]);
}

function resolveEnterReady(effect: EnterReadyEffect, ctx: EffectContext): EffectResult {
  const targets = resolveTargets(effect.target, ctx);
  const actions: ResolverAction[] = targets.map(targetId => ({
    type: 'UNTAP_CARD' as const, playerId: ctx.sourceOwnerId, cardInstanceId: targetId,
  }));
  return actionsResult(actions, [`Enter ready: ${targets.length} unit(s)`]);
}

function resolveReturnFromTrash(effect: ReturnFromTrashEffect, ctx: EffectContext): EffectResult {
  const player = ctx.boardState.players.find(p => p.id === ctx.sourceOwnerId);
  if (!player) return emptyResult();

  // Find matching cards in graveyard
  const matchingCards = player.graveyard.filter(id => {
    const card = ctx.boardState.cards[id];
    if (!card) return false;
    const def = ctx.cardDefs.get(card.definitionId);
    if (!def) return false;
    if (effect.cardFilter === 'SPELL' && def.cardType !== 'SPELL') return false;
    if (effect.cardFilter === 'UNIT' && def.cardType !== 'UNIT') return false;
    if (effect.cardFilter === 'GEAR' && def.cardType !== 'GEAR') return false;
    return true;
  });

  // Signal the UI to open graveyard picker
  return actionsResult([], [`RETURN_FROM_TRASH:${ctx.sourceOwnerId}:${effect.cardFilter}:${effect.count}:${effect.to}:${matchingCards.length}`]);
}

function resolvePlayFromTrash(effect: PlayFromTrashEffect, ctx: EffectContext): EffectResult {
  // Signal the UI to open graveyard picker for play-from-trash
  const maxCost = effect.maxEnergyCost ?? (effect.ignoreEnergyCost ? 999 : 999);
  return actionsResult([], [`PLAY_FROM_TRASH:${ctx.sourceOwnerId}:${effect.cardFilter}:${maxCost}`]);
}

function resolveBanishAndReplay(effect: BanishAndReplayEffect, ctx: EffectContext): EffectResult {
  const targets = resolveTargets(effect.target, ctx);
  const actions: ResolverAction[] = [];

  for (const targetId of targets) {
    const card = ctx.boardState.cards[targetId];
    if (!card) continue;
    // Step 1: Remove the card (banish)
    actions.push({ type: 'REMOVE_CARD', playerId: ctx.sourceOwnerId, cardInstanceId: targetId });
    // Step 2: Re-play the card to the field (ignoring cost) — move from removed back to field
    // The card gets a fresh ETB trigger since it's re-entering
    actions.push({
      type: 'MOVE_CARD', playerId: card.ownerId,
      cardInstanceId: targetId,
      toZone: {
        playerId: card.ownerId,
        zone: Zone.FIELD,
        battlefieldId: card.battlefieldId ?? undefined,
      },
    });
  }

  return actionsResult(actions, [`BANISH_AND_REPLAY:${ctx.sourceOwnerId}:${targets.join(',')}`]);
}

function resolveSwapPositions(effect: SwapPositionsEffect, ctx: EffectContext): EffectResult {
  const targets = resolveTargets(effect.target, ctx);
  if (targets.length === 0) return emptyResult();

  const sourceCard = ctx.boardState.cards[ctx.sourceCardId];
  const targetCard = ctx.boardState.cards[targets[0]!];
  if (!sourceCard || !targetCard) return emptyResult();

  const actions: ResolverAction[] = [];

  // Move source to target's location
  actions.push({
    type: 'MOVE_CARD', playerId: sourceCard.ownerId,
    cardInstanceId: ctx.sourceCardId,
    toZone: {
      playerId: sourceCard.ownerId,
      zone: targetCard.zone,
      battlefieldId: targetCard.battlefieldId ?? undefined,
    },
  });

  // Move target to source's location
  actions.push({
    type: 'MOVE_CARD', playerId: targetCard.ownerId,
    cardInstanceId: targets[0]!,
    toZone: {
      playerId: targetCard.ownerId,
      zone: sourceCard.zone,
      battlefieldId: sourceCard.battlefieldId ?? undefined,
    },
  });

  return actionsResult(actions, ['Swap positions']);
}

function resolveMill(effect: MillEffect, ctx: EffectContext): EffectResult {
  const actions: ResolverAction[] = [];
  const log: string[] = [];

  const millPlayer = (playerId: string) => {
    const player = ctx.boardState.players.find(p => p.id === playerId);
    if (!player) return;
    const count = Math.min(effect.count, player.deck.length);
    for (let i = 0; i < count; i++) {
      const cardId = player.deck[i];
      if (!cardId) continue;
      actions.push({
        type: 'MOVE_CARD', playerId,
        cardInstanceId: cardId,
        toZone: { playerId, zone: Zone.GRAVEYARD },
      });
    }
    log.push(`Mill ${count} from ${playerId}'s deck`);
  };

  if (effect.player === 'CONTROLLER' || effect.player === 'BOTH') {
    millPlayer(ctx.sourceOwnerId);
  }
  if (effect.player === 'OPPONENT' || effect.player === 'BOTH') {
    const oppId = ctx.boardState.players.find(p => p.id !== ctx.sourceOwnerId)?.id;
    if (oppId) millPlayer(oppId);
  }

  return actionsResult(actions, log);
}

function resolveRecycleFromTrash(effect: RecycleFromTrashEffect, ctx: EffectContext): EffectResult {
  const playerId = effect.player === 'CONTROLLER' ? ctx.sourceOwnerId
    : ctx.boardState.players.find(p => p.id !== ctx.sourceOwnerId)?.id ?? ctx.sourceOwnerId;

  const player = ctx.boardState.players.find(p => p.id === playerId);
  if (!player) return emptyResult();

  const count = Math.min(effect.count, player.graveyard.length);
  const actions: ResolverAction[] = [];

  for (let i = 0; i < count; i++) {
    const cardId = player.graveyard[i];
    if (!cardId) continue;
    actions.push({
      type: 'MOVE_CARD', playerId,
      cardInstanceId: cardId,
      toZone: { playerId, zone: Zone.DECK },
    });
  }

  return actionsResult(actions, [`Recycle ${count} card(s) from trash to deck`]);
}

function resolveRecycleSelf(_effect: RecycleSelfEffect, ctx: EffectContext): EffectResult {
  const card = ctx.boardState.cards[ctx.sourceCardId];
  if (!card) return emptyResult();

  return actionsResult([{
    type: 'MOVE_CARD', playerId: card.ownerId,
    cardInstanceId: ctx.sourceCardId,
    toZone: { playerId: card.ownerId, zone: Zone.DECK },
  }], ['Recycle self to deck']);
}

function resolveMassDiscardAndDraw(effect: MassDiscardAndDrawEffect, ctx: EffectContext): EffectResult {
  const actions: ResolverAction[] = [];

  for (const player of ctx.boardState.players) {
    // Discard entire hand
    for (const cardId of player.hand) {
      actions.push({
        type: 'MOVE_CARD', playerId: player.id,
        cardInstanceId: cardId,
        toZone: { playerId: player.id, zone: Zone.GRAVEYARD },
      });
    }
    // Draw new cards
    actions.push({ type: 'DRAW_CARD', playerId: player.id, count: effect.drawCount });
  }

  return actionsResult(actions, [`Each player discards hand, draws ${effect.drawCount}`]);
}

function resolveTuckToDeck(effect: TuckToDeckEffect, ctx: EffectContext): EffectResult {
  const targets = resolveTargets(effect.target, ctx);
  const actions: ResolverAction[] = [];

  for (const targetId of targets) {
    const card = ctx.boardState.cards[targetId];
    if (!card) continue;
    // Move to deck (top or bottom — the deck position is handled by the UI/reducer)
    actions.push({
      type: 'MOVE_CARD', playerId: card.ownerId,
      cardInstanceId: targetId,
      toZone: { playerId: card.ownerId, zone: Zone.DECK },
    });
  }

  return actionsResult(actions, [`Tuck ${targets.length} unit(s) to deck`]);
}

function resolveSwapMight(effect: SwapMightEffect, ctx: EffectContext): EffectResult {
  const targets1 = resolveTargets(effect.target1, ctx);
  const targets2 = resolveTargets(effect.target2, ctx);
  if (targets1.length === 0 || targets2.length === 0) return emptyResult();

  const id1 = targets1[0]!;
  const id2 = targets2[0]!;
  const card1 = ctx.boardState.cards[id1];
  const card2 = ctx.boardState.cards[id2];
  if (!card1 || !card2) return emptyResult();

  const def1 = ctx.cardDefs.get(card1.definitionId);
  const def2 = ctx.cardDefs.get(card2.definitionId);
  const baseMight1 = (def1?.might ?? 0);
  const baseMight2 = (def2?.might ?? 0);
  const effectiveMight1 = baseMight1 + card1.mightModifier + (card1.permanentMightModifier ?? 0) + card1.gearMightBonus;
  const effectiveMight2 = baseMight2 + card2.mightModifier + (card2.permanentMightModifier ?? 0) + card2.gearMightBonus;

  // To swap effective mights: set temporary modifier so that base + permMod + newTempMod + gear = other's effective
  const newMod1 = effectiveMight2 - baseMight1 - (card1.permanentMightModifier ?? 0) - card1.gearMightBonus;
  const newMod2 = effectiveMight1 - baseMight2 - (card2.permanentMightModifier ?? 0) - card2.gearMightBonus;

  return actionsResult([
    { type: 'SET_MIGHT_MODIFIER', playerId: ctx.sourceOwnerId, cardInstanceId: id1, modifier: newMod1 },
    { type: 'SET_MIGHT_MODIFIER', playerId: ctx.sourceOwnerId, cardInstanceId: id2, modifier: newMod2 },
  ], ['Swap might between two units']);
}

function resolveEachPlayerChannel(effect: EachPlayerChannelEffect, ctx: EffectContext): EffectResult {
  const actions: ResolverAction[] = [];
  for (const player of ctx.boardState.players) {
    actions.push({ type: 'DRAW_RUNE', playerId: player.id, count: effect.count });
  }
  return actionsResult(actions, [`Each player channels ${effect.count} rune(s)`]);
}

function resolveEachPlayerKills(effect: EachPlayerKillsEffect, ctx: EffectContext): EffectResult {
  const actions: ResolverAction[] = [];
  const targetType = effect.target?.toUpperCase() ?? 'UNIT';

  for (const player of ctx.boardState.players) {
    // Find a matching card on the player's field
    const candidates = player.field.filter(id => {
      const card = ctx.boardState.cards[id];
      if (!card || card.ownerId !== player.id) return false;
      const def = ctx.cardDefs.get(card.definitionId);
      if (!def) return false;
      if (targetType === 'GEAR' && def.cardType !== 'GEAR') return false;
      if (targetType === 'UNIT' && def.cardType !== 'UNIT') return false;
      return true;
    });

    // Auto-pick the first candidate (ideally UI would let player choose)
    const count = Math.min(effect.count, candidates.length);
    for (let i = 0; i < count; i++) {
      const cardId = candidates[i]!;
      const card = ctx.boardState.cards[cardId];
      if (!card) continue;
      actions.push({
        type: 'MOVE_CARD', playerId: card.ownerId,
        cardInstanceId: cardId,
        toZone: { playerId: card.ownerId, zone: Zone.GRAVEYARD },
      });
    }
  }

  return actionsResult(actions, [`Each player kills ${effect.count} ${effect.target ?? 'unit'}(s)`]);
}

function resolveBanishSelf(_effect: BanishSelfEffect, ctx: EffectContext): EffectResult {
  return actionsResult([{
    type: 'REMOVE_CARD', playerId: ctx.sourceOwnerId, cardInstanceId: ctx.sourceCardId,
  }], ['Banish self']);
}

function resolveChangeOwner(effect: ChangeOwnerEffect, ctx: EffectContext): EffectResult {
  const targets = resolveTargets(effect.target, ctx);
  const actions: ResolverAction[] = [];

  const newOwnerId = effect.newOwner === 'CONTROLLER' ? ctx.sourceOwnerId
    : ctx.boardState.players.find(p => p.id !== ctx.sourceOwnerId)?.id ?? ctx.sourceOwnerId;

  for (const targetId of targets) {
    const card = ctx.boardState.cards[targetId];
    if (!card) continue;
    // Move the card to the new owner's field
    actions.push({
      type: 'MOVE_CARD', playerId: card.ownerId,
      cardInstanceId: targetId,
      toZone: {
        playerId: newOwnerId,
        zone: Zone.FIELD,
        battlefieldId: card.battlefieldId ?? undefined,
      },
    });
  }

  return actionsResult(actions, [`Change owner of ${targets.length} unit(s) to ${newOwnerId}`]);
}

function resolveExtraTurn(effect: ExtraTurnEffect, ctx: EffectContext): EffectResult {
  const playerId = effect.player === 'CONTROLLER' ? ctx.sourceOwnerId
    : ctx.boardState.players.find(p => p.id !== ctx.sourceOwnerId)?.id ?? ctx.sourceOwnerId;
  return actionsResult([], [`EXTRA_TURN:${playerId}`]);
}

function resolveVariableDamage(effect: VariableDamageEffect, ctx: EffectContext): EffectResult {
  // Variable damage based on paid energy or other game state
  // For now, resolve against targets with 0 damage (UI should prompt for amount)
  const targets = resolveTargets(effect.target, ctx);
  return actionsResult([], [`VARIABLE_DAMAGE:${ctx.sourceOwnerId}:${targets.join(',')}:${effect.amountSource}`]);
}

function resolveHandDisruption(effect: HandDisruptionEffect, ctx: EffectContext): EffectResult {
  const targetPlayerId = effect.targetPlayer === 'OPPONENT'
    ? ctx.boardState.players.find(p => p.id !== ctx.sourceOwnerId)?.id ?? ctx.sourceOwnerId
    : ctx.sourceOwnerId;

  // Support both chooseAndDiscard and chooseAndRecycle (Sabotage uses recycle)
  const count = effect.chooseAndDiscard?.count ?? (effect as any).chooseAndRecycle?.count ?? 1;
  const mode = effect.chooseAndDiscard ? 'DISCARD' : 'RECYCLE';
  return actionsResult([], [`HAND_DISRUPTION:${ctx.sourceOwnerId}:${targetPlayerId}:${count}:${mode}`]);
}
