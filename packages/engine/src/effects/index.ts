// Types
export type {
  StructuredAbility, StructuredEffect, TriggerType, TargetSpec,
  TargetType, TargetLocation, AoeScope, TargetFilter,
  EffectCondition, ScalingExpr, AbilityCost, AdditionalCost,
  RiftboundKeyword,
  // Individual effects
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
  FightEffect, RevealTopEffect, ReadyOrExhaustEffect, ReturnChampionEffect,
  CombatDamageLastEffect, PlayFromZoneEffect, LogOnlyEffect,
  ManualEffect,
  // Extended action types
  MoveUnitEffect, EnterReadyEffect, ReturnFromTrashEffect, PlayFromTrashEffect,
  BanishAndReplayEffect, SwapPositionsEffect, MillEffect,
  RecycleFromTrashEffect, RecycleSelfEffect, MassDiscardAndDrawEffect,
  TuckToDeckEffect, DetachEquipmentEffect, SwapMightEffect,
  EachPlayerChannelEffect, EachPlayerKillsEffect, BanishSelfEffect,
  ChangeOwnerEffect, ExtraTurnEffect, VariableDamageEffect, HandDisruptionEffect,
  // Declarative / passive types
  AttachToUnitEffect, AddResourceEffect, AdditionalPlayCostEffect,
  CostReductionEffect, PlayRestrictionOverrideEffect, OptionalAdditionalCostEffect,
  DynamicMightEffect, OptionalPayToScoreEffect, CopyAllAbilitiesEffect,
  DeathknellExtraTriggerEffect, OptionalSelfSacrificeEffect, BonusDamageZoneEffect,
  ReplaceBattlefieldEffect, PlayFromHandEffect, OpponentRevealAndBanishEffect,
  RevealUntilEffect, PlayBanishedUnitsEffect,
} from './types.js';

export { RIFTBOUND_KEYWORDS, SELF_TARGET, NO_TARGET, singleTarget, aoeTarget, upToTarget } from './types.js';

// Context
export type { EffectContext } from './context.js';
export { createEffectContext } from './context.js';

// Result
export type { EffectResult, PendingTargetRequest, PendingChoiceRequest } from './result.js';
export { emptyResult, actionsResult, mergeResults } from './result.js';

// Resolver
export { resolveAbility, resolveEffectList, findAbilitiesForTrigger } from './resolver.js';
export { resolveEffect } from './handlers.js';

// Targeting
export { resolveTargets, expandAoeTargets, getValidTargets } from './targeting.js';

// Scaling
export { evaluateScaling, resolveAmount } from './scaling.js';

// Conditions
export { evaluateCondition } from './conditions.js';
