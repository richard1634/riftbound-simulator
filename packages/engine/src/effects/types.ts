/**
 * Riftbound Effect Resolution Engine — Type Definitions
 *
 * These types define the structured effect schema that replaces regex-based
 * card text parsing. Each card's abilities are described as a tree of typed
 * effect nodes that the resolver can walk to produce BoardActions.
 */

// ════════════════════════════════════════════════════════════════════
// Top-level: what goes on a CardDefinition
// ════════════════════════════════════════════════════════════════════

/** A structured ability on a card (replaces AbilityDefinition). */
export interface StructuredAbility {
  /** Unique id within the card (e.g., "etb", "attack-trigger", "activated-1"). */
  readonly id: string;
  /** What event fires this ability. */
  readonly trigger: TriggerType;
  /** Optional activation cost (for activated abilities). */
  readonly cost: AbilityCost | null;
  /** Optional condition that must be true for the ability to fire. */
  readonly condition: EffectCondition | null;
  /** The effects to resolve when this ability fires. */
  readonly effects: readonly StructuredEffect[];
  /** Raw text for display purposes. */
  readonly text: string;
}

/** Activation cost for activated abilities. */
export interface AbilityCost {
  readonly energy: number;
  readonly power: number;
  readonly exhaust: boolean;
  /** Additional costs like "kill a friendly unit", "spend a buff", etc. */
  readonly additional: readonly AdditionalCost[];
}

export type AdditionalCost =
  | { readonly kind: 'KILL_FRIENDLY_UNIT' }
  | { readonly kind: 'SPEND_BUFF'; readonly count: number }
  | { readonly kind: 'SPEND_XP'; readonly amount: number }
  | { readonly kind: 'DISCARD'; readonly count: number }
  | { readonly kind: 'RECYCLE_RUNE'; readonly count: number }
  | { readonly kind: 'PAY_ENERGY'; readonly amount: number }
  | { readonly kind: 'PAY_POWER'; readonly amount: number };

// ════════════════════════════════════════════════════════════════════
// Triggers — what event fires an ability
// ════════════════════════════════════════════════════════════════════

export type TriggerType =
  // Play triggers
  | { readonly kind: 'CAST' }                            // Spell being cast
  | { readonly kind: 'ETB' }                             // "When you play me"
  // Combat triggers
  | { readonly kind: 'ON_ATTACK' }
  | { readonly kind: 'ON_DEFEND' }
  | { readonly kind: 'ON_ATTACK_OR_DEFEND' }
  | { readonly kind: 'ON_WIN_COMBAT' }
  // Battlefield triggers
  | { readonly kind: 'ON_CONQUER' }
  | { readonly kind: 'ON_HOLD' }
  | { readonly kind: 'ON_CONQUER_OR_HOLD' }
  | { readonly kind: 'ON_CONQUER_HERE' }
  | { readonly kind: 'ON_HOLD_HERE' }
  | { readonly kind: 'ON_DEFEND_HERE' }
  // Lifecycle triggers
  | { readonly kind: 'ON_MOVE' }
  | { readonly kind: 'ON_MOVE_TO_BATTLEFIELD' }
  | { readonly kind: 'ON_DEATH' }                        // Deathknell
  | { readonly kind: 'ON_FRIENDLY_DEATH' }
  | { readonly kind: 'ON_ENEMY_DEATH' }
  // Resource/event triggers
  | { readonly kind: 'ON_PLAY_SPELL' }
  | { readonly kind: 'ON_PLAY_UNIT' }
  | { readonly kind: 'ON_RECYCLE' }
  | { readonly kind: 'ON_DISCARD' }
  | { readonly kind: 'ON_ATTACH_EQUIPMENT' }
  | { readonly kind: 'ON_STUN_ENEMY' }
  | { readonly kind: 'ON_BECOME_MIGHTY' }                // When a unit reaches 5+ Might
  | { readonly kind: 'ON_PLAYED_FROM_HIDDEN' }
  // Phase triggers
  | { readonly kind: 'AT_START_OF_BEGINNING_PHASE' }
  | { readonly kind: 'ON_SHOWDOWN_BEGIN' }
  | { readonly kind: 'ON_SHOWDOWN_BEGIN_HERE' }
  // Passive/static
  | { readonly kind: 'ACTIVATED' }                       // Manually activated (cost in ability.cost)
  | { readonly kind: 'STATIC' }                          // Auras, passives (always active while in play)
  | { readonly kind: 'ALWAYS' }                          // Innate keywords, equipment bonuses
  // Combo triggers
  | { readonly kind: 'ON_ETB_OR_HOLD' }                  // "When you play me or when I hold"
  | { readonly kind: 'ON_ETB_OR_CONQUER' }               // "When I'm played and when I conquer"
  | { readonly kind: 'FIRST_TIME_EACH_TURN'; readonly innerTrigger: TriggerType };

// ════════════════════════════════════════════════════════════════════
// Targeting — who/what an effect applies to
// ════════════════════════════════════════════════════════════════════

export interface TargetSpec {
  /** What kind of thing can be targeted. */
  readonly targetType: TargetType;
  /** Where the target must be. */
  readonly location: TargetLocation;
  /** How many targets (0 = self/none for auto-effects). */
  readonly count: number;
  /** If true, "up to N" — targeting is optional. */
  readonly upTo: boolean;
  /** If non-null, targets are computed automatically (AoE). */
  readonly scope: AoeScope | null;
  /** Additional filters on valid targets. */
  readonly filters: readonly TargetFilter[];
}

export type TargetType =
  | 'SELF'                                               // The card itself
  | 'UNIT'                                               // Any unit
  | 'FRIENDLY_UNIT'                                      // Unit you control
  | 'ENEMY_UNIT'                                         // Opponent's unit
  | 'SPELL'                                              // A spell (on the chain)
  | 'GEAR'                                               // Any gear/equipment
  | 'FRIENDLY_GEAR'
  | 'ENEMY_GEAR'
  | 'RUNE'                                               // A rune in pool
  | 'CARD'                                               // Any card
  | 'PLAYER'                                             // A player (for score, draw, etc.)
  | 'CONTROLLER'                                         // The card's controller
  | 'OPPONENT'                                           // The opponent
  | 'ANY';

export type TargetLocation =
  | 'BATTLEFIELD'                                        // At any battlefield
  | 'BASE'                                               // In base (off battlefield)
  | 'HERE'                                               // Same battlefield as source
  | 'THERE'                                              // A specified battlefield
  | 'HAND'
  | 'GRAVEYARD'
  | 'DECK'
  | 'RUNE_POOL'
  | 'FIELD'                                              // Field zone (base + battlefield)
  | 'ANY';

export type AoeScope =
  | 'ALL_FRIENDLY'
  | 'ALL_ENEMY'
  | 'ALL_UNITS'
  | 'ALL_FRIENDLY_HERE'
  | 'ALL_ENEMY_HERE'
  | 'ALL_UNITS_HERE'
  | 'ALL_FRIENDLY_AT_BF'
  | 'ALL_ENEMY_AT_BF'
  | 'ALL_UNITS_AT_BF'
  | 'SELF';

export interface TargetFilter {
  readonly field: string;                                // 'might', 'keyword', 'cardType', 'status', 'zone'
  readonly op: 'EQ' | 'NEQ' | 'LTE' | 'GTE' | 'LT' | 'GT' | 'HAS' | 'NOT_HAS';
  readonly value: string | number;
}

// ════════════════════════════════════════════════════════════════════
// Conditions — gates on whether an effect fires
// ════════════════════════════════════════════════════════════════════

export type EffectCondition =
  | { readonly kind: 'PAID_ADDITIONAL_COST' }
  | { readonly kind: 'TARGET_WOULD_DIE' }
  | { readonly kind: 'IS_MIGHTY' }                       // Source has 5+ Might
  | { readonly kind: 'IS_ALONE' }                        // No other friendly units at location
  | { readonly kind: 'IS_ALONE_IN_COMBAT' }              // Only unit on its side at battlefield
  | { readonly kind: 'FRIENDLY_UNIT_COUNT_HERE'; readonly minimum: number; readonly includeSelf: boolean }
  | { readonly kind: 'IS_BUFFED' }                       // Has a buff counter
  | { readonly kind: 'IS_STUNNED' }
  | { readonly kind: 'XP_GTE'; readonly threshold: number }
  | { readonly kind: 'COUNT_GTE'; readonly scope: AoeScope | string; readonly count: number }
  | { readonly kind: 'PLAYED_CARD_THIS_TURN' }           // Legion condition
  | { readonly kind: 'FIRST_TIME_THIS_TURN' }
  | { readonly kind: 'SCORE_WITHIN_MARGIN'; readonly margin: number }
  | { readonly kind: 'CONTROLS_BATTLEFIELD' }
  | { readonly kind: 'HAS_EQUIPMENT_ATTACHED' }
  | { readonly kind: 'UNIT_HAS_TAG'; readonly tag: string }  // Bird, Cat, Mech, Poro, etc.
  | { readonly kind: 'HAS_KEYWORD'; readonly keyword: string }
  | { readonly kind: 'CARD_IN_ZONE'; readonly zone: TargetLocation; readonly count: number }
  | { readonly kind: 'NOT'; readonly inner: EffectCondition }
  | { readonly kind: 'AND'; readonly conditions: readonly EffectCondition[] }
  | { readonly kind: 'OR'; readonly conditions: readonly EffectCondition[] }
  | { readonly kind: 'COMPARE'; readonly left: ScalingExpr; readonly op: 'LT' | 'LTE' | 'GT' | 'GTE' | 'EQ'; readonly right: ScalingExpr }
  | { readonly kind: 'CUSTOM'; readonly description: string };

// ════════════════════════════════════════════════════════════════════
// Scaling — dynamic values
// ════════════════════════════════════════════════════════════════════

export type ScalingExpr =
  | { readonly kind: 'FIXED'; readonly value: number }
  | { readonly kind: 'COUNT'; readonly scope: AoeScope | string; readonly filter?: TargetFilter }
  | { readonly kind: 'STAT'; readonly stat: 'MIGHT' | 'DAMAGE' | 'BUFFS' | 'XP' | 'SCORE'; readonly source: 'SELF' | 'TARGET' | 'CONTROLLER' | 'OPPONENT' }
  | { readonly kind: 'COST'; readonly costType: 'ENERGY' | 'POWER' }
  | { readonly kind: 'MULTIPLY'; readonly base: ScalingExpr; readonly multiplier: number }
  | { readonly kind: 'ADD'; readonly left: ScalingExpr; readonly right: ScalingExpr };

// ════════════════════════════════════════════════════════════════════
// Effect nodes — the core discriminated union
// ════════════════════════════════════════════════════════════════════

export type StructuredEffect =
  // ── Combat ──
  | DamageEffect
  | BuffMightEffect
  | DebuffMightEffect
  | DoubleMightEffect
  | HealEffect
  | KillEffect
  | StunEffect
  | ExhaustEffect
  | ReadyEffect
  | BonusDamageEffect
  // ── Movement ──
  | BounceHandEffect
  | RecallBaseEffect
  | MoveEffect
  // ── Card flow ──
  | DrawEffect
  | DiscardEffect
  | CounterEffect
  | BanishEffect
  | PredictEffect
  | VisionEffect
  | LookTopEffect
  | RevealEffect
  // ── Keywords & status ──
  | GrantKeywordEffect
  | RemoveKeywordEffect
  | AddStatusEffect
  | RemoveStatusEffect
  | AddBuffEffect
  | SpendBuffEffect
  // ── Resources ──
  | ChannelRuneEffect
  | ReadyRuneEffect
  | RecycleRuneEffect
  | GainXpEffect
  | ScoreEffect
  | CostModifierEffect
  // ── Creation ──
  | CreateUnitTokenEffect
  | CreateGearTokenEffect
  | CreateBattlefieldTokenEffect
  | AttachEquipmentEffect
  // ── Persistent ──
  | AuraEffect
  | TransformEffect
  // ── Composite / control flow ──
  | SequenceEffect
  | ConditionalEffect
  | RepeatEffect
  | ChooseEffect
  | ReplacementEffect
  // ── Extended (card-specific, resolved to log or simple actions) ──
  | FightEffect
  | RevealTopEffect
  | ReadyOrExhaustEffect
  | ReturnChampionEffect
  | CombatDamageLastEffect
  | PlayFromZoneEffect
  | LogOnlyEffect
  // ── Fallback ──
  | ManualEffect;

// ════════════════════════════════════════════════════════════════════
// Individual effect types
// ════════════════════════════════════════════════════════════════════

// ── Combat ──

export interface DamageEffect {
  readonly type: 'DAMAGE';
  readonly target: TargetSpec;
  readonly amount: number | ScalingExpr;
  readonly splitAmong: boolean;
}

export interface BuffMightEffect {
  readonly type: 'BUFF_MIGHT';
  readonly target: TargetSpec;
  readonly amount: number | ScalingExpr;
  readonly temporary: boolean;
}

export interface DebuffMightEffect {
  readonly type: 'DEBUFF_MIGHT';
  readonly target: TargetSpec;
  readonly amount: number | ScalingExpr;
  readonly temporary: boolean;
  readonly minimumMight: number | null;
}

export interface DoubleMightEffect {
  readonly type: 'DOUBLE_MIGHT';
  readonly target: TargetSpec;
  readonly temporary: boolean;
}

export interface HealEffect {
  readonly type: 'HEAL';
  readonly target: TargetSpec;
  /** 0 = full heal (clear all damage). */
  readonly amount: number;
}

export interface KillEffect {
  readonly type: 'KILL';
  readonly target: TargetSpec;
}

export interface StunEffect {
  readonly type: 'STUN';
  readonly target: TargetSpec;
}

export interface ExhaustEffect {
  readonly type: 'EXHAUST';
  readonly target: TargetSpec;
}

export interface ReadyEffect {
  readonly type: 'READY';
  readonly target: TargetSpec;
}

export interface BonusDamageEffect {
  readonly type: 'BONUS_DAMAGE';
  readonly amount: number;
  /** Scope of which damage instances get the bonus. */
  readonly scope: 'ALL' | 'SPELLS' | 'ABILITIES';
}

// ── Movement ──

export interface BounceHandEffect {
  readonly type: 'BOUNCE_HAND';
  readonly target: TargetSpec;
}

export interface RecallBaseEffect {
  readonly type: 'RECALL_BASE';
  readonly target: TargetSpec;
}

export interface MoveEffect {
  readonly type: 'MOVE';
  readonly target: TargetSpec;
  readonly destination: TargetLocation;
  /** Optional: specific battlefield to move to. */
  readonly destinationBattlefieldId: string | null;
}

// ── Card flow ──

export interface DrawEffect {
  readonly type: 'DRAW';
  readonly count: number | ScalingExpr;
  readonly player: 'CONTROLLER' | 'OPPONENT' | 'BOTH';
}

export interface DiscardEffect {
  readonly type: 'DISCARD';
  readonly count: number;
  readonly player: 'CONTROLLER' | 'OPPONENT';
  /** If true, controller chooses which to discard. If false, random. */
  readonly chooser: 'CONTROLLER' | 'OPPONENT';
}

export interface CounterEffect {
  readonly type: 'COUNTER';
  readonly target: TargetSpec;
}

export interface BanishEffect {
  readonly type: 'BANISH';
  readonly target: TargetSpec;
}

export interface PredictEffect {
  readonly type: 'PREDICT';
}

export interface VisionEffect {
  readonly type: 'VISION';
}

export interface LookTopEffect {
  readonly type: 'LOOK_TOP';
  /** How many cards to look at from the top of the deck. */
  readonly count: number;
  /** Whether the player may choose to recycle (optional peek). */
  readonly mayRecycle: boolean;
  /** Whether the player can reorder the remaining cards. */
  readonly reorder: boolean;
}

export interface RevealEffect {
  readonly type: 'REVEAL';
  readonly target: TargetSpec;
  /** What to reveal: top of deck, hand, specific card, etc. */
  readonly source: 'TOP_OF_DECK' | 'HAND' | 'TARGET';
}

// ── Keywords & status ──

export interface GrantKeywordEffect {
  readonly type: 'GRANT_KEYWORD';
  readonly target: TargetSpec;
  readonly keyword: string;
  readonly value: number | null;
  readonly temporary: boolean;
}

export interface RemoveKeywordEffect {
  readonly type: 'REMOVE_KEYWORD';
  readonly target: TargetSpec;
  readonly keyword: string;
}

export interface AddStatusEffect {
  readonly type: 'ADD_STATUS';
  readonly target: TargetSpec;
  readonly marker: string;
}

export interface RemoveStatusEffect {
  readonly type: 'REMOVE_STATUS';
  readonly target: TargetSpec;
  readonly marker: string;
}

export interface AddBuffEffect {
  readonly type: 'ADD_BUFF';
  readonly target: TargetSpec;
}

export interface SpendBuffEffect {
  readonly type: 'SPEND_BUFF';
  readonly target: TargetSpec;
  readonly count: number | 'ALL';
}

// ── Resources ──

export interface ChannelRuneEffect {
  readonly type: 'CHANNEL_RUNE';
  readonly count: number;
  readonly exhausted: boolean;
}

export interface ReadyRuneEffect {
  readonly type: 'READY_RUNE';
  readonly count: number;
  readonly upTo: boolean;
}

export interface RecycleRuneEffect {
  readonly type: 'RECYCLE_RUNE';
  readonly count: number;
}

export interface GainXpEffect {
  readonly type: 'GAIN_XP';
  readonly amount: number;
}

export interface ScoreEffect {
  readonly type: 'SCORE';
  readonly amount: number | ScalingExpr;
  readonly player: 'CONTROLLER' | 'OPPONENT';
}

export interface CostModifierEffect {
  readonly type: 'COST_MODIFIER';
  /** Negative = costs less, positive = costs more. */
  readonly amount: number;
  /** What the modifier applies to. */
  readonly appliesTo: 'NEXT_SPELL' | 'NEXT_UNIT' | 'ALL_SPELLS' | 'ALL_UNITS' | 'ALL_CARDS' | 'ADDITIONAL_COSTS';
  readonly temporary: boolean;
}

// ── Creation ──

export interface CreateUnitTokenEffect {
  readonly type: 'CREATE_UNIT_TOKEN';
  readonly tokenName: string;
  readonly might: number;
  readonly keywords: readonly string[];
  readonly destination: 'BASE' | 'HERE' | 'BATTLEFIELD';
  readonly count: number | ScalingExpr;
  readonly enterReady: boolean;
}

export interface CreateGearTokenEffect {
  readonly type: 'CREATE_GEAR_TOKEN';
  readonly tokenName: string;
  readonly mightBonus: number;
  readonly keywords: readonly string[];
  readonly destination: 'BASE' | 'HERE';
  readonly count: number;
}

export interface CreateBattlefieldTokenEffect {
  readonly type: 'CREATE_BATTLEFIELD_TOKEN';
  readonly battlefieldName: string;
}

export interface AttachEquipmentEffect {
  readonly type: 'ATTACH_EQUIPMENT';
  readonly equipmentTarget: TargetSpec;
  readonly unitTarget: TargetSpec;
  readonly costReduction: number;
}

// ── Persistent ──

export interface AuraEffect {
  readonly type: 'AURA';
  readonly target: TargetSpec;
  readonly grantedEffects: readonly (BuffMightEffect | GrantKeywordEffect)[];
  readonly excludeSelf: boolean;
}

export interface TransformEffect {
  readonly type: 'TRANSFORM';
  readonly target: TargetSpec;
  /** The card definition ID to become, or 'COPY_TARGET' to copy another unit. */
  readonly becomeDefinitionId: string | 'COPY_TARGET';
}

// ── Composite / control flow ──

export interface SequenceEffect {
  readonly type: 'SEQUENCE';
  readonly steps: readonly StructuredEffect[];
}

export interface ConditionalEffect {
  readonly type: 'CONDITIONAL';
  readonly condition: EffectCondition;
  readonly then: readonly StructuredEffect[];
  readonly else: readonly StructuredEffect[] | null;
}

export interface RepeatEffect {
  readonly type: 'REPEAT';
  readonly count: ScalingExpr;
  readonly effects: readonly StructuredEffect[];
  /** If true, this is a "pay to repeat" effect (e.g., [Repeat] keyword). */
  readonly payToRepeat: boolean;
  readonly repeatCost: AbilityCost | null;
}

export interface ChooseEffect {
  readonly type: 'CHOOSE';
  readonly options: readonly ChooseOption[];
  /** If true, track which options have been chosen this turn. */
  readonly uniquePerTurn: boolean;
}

export interface ChooseOption {
  readonly label: string;
  readonly effects: readonly StructuredEffect[];
}

export interface ReplacementEffect {
  readonly type: 'REPLACEMENT';
  /** The event being replaced. */
  readonly replaces: 'DEATH' | 'DAMAGE' | 'MOVE' | 'DISCARD';
  /** Condition for the replacement to apply (e.g., "if it has less Might than me"). */
  readonly condition: EffectCondition | null;
  /** What happens instead. */
  readonly instead: readonly StructuredEffect[];
}

// ── Extended (card-specific effect types) ──

export interface FightEffect {
  readonly type: 'FIGHT';
  readonly target1: TargetSpec;
  readonly target2: TargetSpec;
}

export interface RevealTopEffect {
  readonly type: 'REVEAL_TOP';
  readonly count: number;
}

export interface ReadyOrExhaustEffect {
  readonly type: 'READY_OR_EXHAUST';
  readonly target: TargetSpec;
}

export interface ReturnChampionEffect {
  readonly type: 'RETURN_CHAMPION';
  readonly from: string;
  readonly to: string;
  readonly condition: EffectCondition | null;
}

export interface CombatDamageLastEffect {
  readonly type: 'COMBAT_DAMAGE_LAST';
  readonly target: TargetSpec;
}

export interface PlayFromZoneEffect {
  readonly type: 'PLAY_FROM_ZONE';
  readonly fromZone: string;
  readonly payAdditionalCost: boolean;
  readonly description: string;
}

/**
 * Catch-all for card-specific effects that produce only a log message.
 * Covers: RE_TRIGGER_CONQUER, MOVE_UNITS_TO_BF, WIN_CONDITION, SAVE_ALLY,
 * SET_BOARD_FLAG, RESTRICTION, EXTRA_TURN, BANISH_SELF, CHANGE_OWNER,
 * EXTRA_HIDDEN_SLOT, VARIABLE_DAMAGE, MASS_CHOOSE_AND_RECYCLE,
 * SCORING_RESTRICTION, CONDITIONAL_SACRIFICE_GEAR, OPPONENT_CHOOSE_KILL,
 * MARK_FOR_DEATH, PLAY_RESTRICTION, MASS_REVEAL_BANISH_PLAY,
 * HAND_DISRUPTION, MOVE_SELF_WITH, COST_MODIFIER_AURA,
 * VICTORY_SCORE_MODIFIER
 */
export interface LogOnlyEffect {
  readonly type:
    | 'RE_TRIGGER_CONQUER'
    | 'MOVE_UNITS_TO_BF'
    | 'WIN_CONDITION'
    | 'SAVE_ALLY'
    | 'SET_BOARD_FLAG'
    | 'RESTRICTION'
    | 'EXTRA_TURN'
    | 'BANISH_SELF'
    | 'CHANGE_OWNER'
    | 'EXTRA_HIDDEN_SLOT'
    | 'VARIABLE_DAMAGE'
    | 'MASS_CHOOSE_AND_RECYCLE'
    | 'SCORING_RESTRICTION'
    | 'CONDITIONAL_SACRIFICE_GEAR'
    | 'OPPONENT_CHOOSE_KILL'
    | 'MARK_FOR_DEATH'
    | 'PLAY_RESTRICTION'
    | 'MASS_REVEAL_BANISH_PLAY'
    | 'HAND_DISRUPTION'
    | 'MOVE_SELF_WITH'
    | 'COST_MODIFIER_AURA'
    | 'VICTORY_SCORE_MODIFIER';
  readonly description?: string;
  readonly target?: TargetSpec;
}

// ── Fallback ──

export interface ManualEffect {
  readonly type: 'MANUAL';
  readonly description: string;
}

// ════════════════════════════════════════════════════════════════════
// All 38 Riftbound keywords
// ════════════════════════════════════════════════════════════════════

export const RIFTBOUND_KEYWORDS = [
  'REACTION', 'ACTION', 'EQUIP', 'HIDDEN', 'GANKING', 'DEFLECT',
  'ACCELERATE', 'TEMPORARY', 'REPEAT', 'TANK', 'WEAPONMASTER',
  'ASSAULT', 'DEATHKNELL', 'SHIELD', 'MIGHTY', 'LEGION', 'VISION',
  'AMBUSH', 'HUNT', 'LEVEL', 'BUFF', 'QUICK_DRAW', 'BACKLINE',
  'PREDICT', 'UNIQUE', 'STUN', 'ADD',
] as const;

export type RiftboundKeyword = typeof RIFTBOUND_KEYWORDS[number];

// ════════════════════════════════════════════════════════════════════
// Helper: default TargetSpec constructors
// ════════════════════════════════════════════════════════════════════

export const SELF_TARGET: TargetSpec = {
  targetType: 'SELF', location: 'ANY', count: 0, upTo: false, scope: 'SELF', filters: [],
};

export const NO_TARGET: TargetSpec = {
  targetType: 'ANY', location: 'ANY', count: 0, upTo: false, scope: null, filters: [],
};

export function singleTarget(type: TargetType, location: TargetLocation = 'ANY'): TargetSpec {
  return { targetType: type, location, count: 1, upTo: false, scope: null, filters: [] };
}

export function aoeTarget(scope: AoeScope, type: TargetType = 'UNIT', location: TargetLocation = 'ANY'): TargetSpec {
  return { targetType: type, location, count: 0, upTo: false, scope, filters: [] };
}

export function upToTarget(count: number, type: TargetType, location: TargetLocation = 'ANY'): TargetSpec {
  return { targetType: type, location, count, upTo: true, scope: null, filters: [] };
}
