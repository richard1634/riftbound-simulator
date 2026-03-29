// Core
export { Game } from './game.js';
export type { CreateGameOptions, PlayerSetup } from './game.js';
export { applyAction, advancePhases } from './reducer.js';
export { getLegalActions } from './validator.js';
export { SeededRNG } from './rng.js';

// State
export type { GameState, GameConfig } from './state.js';
export { defaultGameConfig } from './state.js';

// Actions
export type {
  GameAction,
  PlayCardAction,
  MoveUnitAction,
  ActivateAbilityAction,
  ExhaustRuneAction,
  RecycleRuneAction,
  PassPriorityAction,
  DeclareCombatAction,
  AssignDamageAction,
  EndTurnAction,
  ConcedeAction,
  MulliganAction,
  SelectBattlefieldAction,
} from './action.js';

// Types
export {
  Domain,
  CardType,
  Rarity,
  Phase,
  TimingState,
  CardStatus,
  Zone,
  Keyword,
  SpellSpeed,
} from './types/enums.js';
export type {
  CardInstance,
  PlayerState,
  ResourcePool,
} from './types/player.js';
export { emptyResourcePool } from './types/player.js';
export type {
  BattlefieldState,
  ChainEntry,
  LogEntry,
} from './types/zones.js';

// Cards
export type {
  CardDefinition,
  KeywordInstance,
  AbilityDefinition,
  AbilityCost as LegacyAbilityCost,
  EffectDefinition,
} from './cards/types.js';
export { CardRegistry } from './cards/registry.js';

// Effects (structured effect resolution engine)
export {
  RIFTBOUND_KEYWORDS,
  SELF_TARGET,
  NO_TARGET,
  singleTarget,
  aoeTarget,
  upToTarget,
} from './effects/index.js';

export type {
  StructuredAbility, StructuredEffect, TriggerType, TargetSpec,
  TargetType, TargetLocation, AoeScope, TargetFilter,
  EffectCondition, ScalingExpr, AdditionalCost, RiftboundKeyword,
  DamageEffect, BuffMightEffect, DebuffMightEffect, DoubleMightEffect,
  HealEffect, KillEffect, StunEffect, ExhaustEffect, ReadyEffect, BonusDamageEffect,
  BounceHandEffect, RecallBaseEffect, MoveEffect,
  DrawEffect, DiscardEffect, CounterEffect, BanishEffect,
  PredictEffect, VisionEffect, RevealEffect,
  GrantKeywordEffect, RemoveKeywordEffect, AddStatusEffect, RemoveStatusEffect,
  AddBuffEffect, SpendBuffEffect,
  ChannelRuneEffect, ReadyRuneEffect, RecycleRuneEffect, GainXpEffect, ScoreEffect, CostModifierEffect,
  CreateUnitTokenEffect, CreateGearTokenEffect, CreateBattlefieldTokenEffect, AttachEquipmentEffect,
  AuraEffect, TransformEffect,
  SequenceEffect, ConditionalEffect, RepeatEffect, ChooseEffect, ChooseOption, ReplacementEffect,
  ManualEffect,
  AbilityCost as EffectAbilityCost,
} from './effects/index.js';

export type { EffectContext } from './effects/index.js';
export { createEffectContext } from './effects/index.js';

export type { EffectResult, PendingTargetRequest, PendingChoiceRequest } from './effects/index.js';
export { emptyResult, actionsResult, mergeResults } from './effects/index.js';

export { resolveAbility, resolveEffectList, findAbilitiesForTrigger, resolveEffect } from './effects/index.js';
export { resolveTargets, expandAoeTargets, getValidTargets } from './effects/index.js';
export { evaluateScaling, resolveAmount } from './effects/index.js';
export { evaluateCondition } from './effects/index.js';

export type { ResolverBoardState, ResolverPlayerState, ResolverCardInstance, ResolverBattlefieldState, ResolverAction } from './effects/board-types.js';

// State helpers
export {
  updatePlayer,
  updatePlayerById,
  updateCard,
  updateBattlefield,
  getPlayerIndex,
  getActivePlayer,
  getCard,
  getPlayerCards,
  addLogEntry,
  moveCardBetweenZones,
} from './state-helpers.js';

// Effects bridge (BoardState → ResolverBoardState conversion)
export { toResolverState } from './effects/bridge.js';
export type { BoardStateLike } from './effects/bridge.js';

// Headless (AI training)
export {
  isCoreSetCard,
  filterCoreSet,
  buildCoreSetIndex,
  validateDeckCoreSet,
  UNSAFE_EFFECT_TYPES,
} from './headless/core-set.js';
