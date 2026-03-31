/**
 * Structural validation of LLM-generated structuredAbilities.
 * Ensures output conforms to the TypeScript schema in types.ts.
 */

const VALID_TRIGGER_KINDS = new Set([
  'CAST', 'ETB',
  'ON_ATTACK', 'ON_DEFEND', 'ON_ATTACK_OR_DEFEND', 'ON_WIN_COMBAT',
  'ON_CONQUER', 'ON_HOLD', 'ON_CONQUER_OR_HOLD', 'ON_CONQUER_HERE', 'ON_HOLD_HERE', 'ON_DEFEND_HERE',
  'ON_MOVE', 'ON_MOVE_TO_BATTLEFIELD', 'ON_DEATH', 'ON_FRIENDLY_DEATH', 'ON_ENEMY_DEATH',
  'ON_PLAY_SPELL', 'ON_PLAY_UNIT', 'ON_RECYCLE', 'ON_DISCARD', 'ON_ATTACH_EQUIPMENT',
  'ON_STUN_ENEMY', 'ON_BECOME_MIGHTY', 'ON_PLAYED_FROM_HIDDEN',
  'AT_START_OF_BEGINNING_PHASE', 'ON_SHOWDOWN_BEGIN', 'ON_SHOWDOWN_BEGIN_HERE',
  'ACTIVATED', 'STATIC', 'ALWAYS',
  'ON_ETB_OR_HOLD', 'ON_ETB_OR_CONQUER', 'FIRST_TIME_EACH_TURN',
]);

const VALID_EFFECT_TYPES = new Set([
  // Combat
  'DAMAGE', 'BUFF_MIGHT', 'DEBUFF_MIGHT', 'DOUBLE_MIGHT', 'HEAL', 'KILL', 'STUN', 'EXHAUST', 'READY', 'BONUS_DAMAGE',
  // Movement
  'BOUNCE_HAND', 'RECALL_BASE', 'MOVE',
  // Card flow
  'DRAW', 'DISCARD', 'COUNTER', 'BANISH', 'PREDICT', 'VISION', 'LOOK_TOP', 'REVEAL',
  // Keywords & status
  'GRANT_KEYWORD', 'REMOVE_KEYWORD', 'ADD_STATUS', 'REMOVE_STATUS', 'ADD_BUFF', 'SPEND_BUFF',
  // Resources
  'CHANNEL_RUNE', 'READY_RUNE', 'RECYCLE_RUNE', 'GAIN_XP', 'SCORE', 'COST_MODIFIER',
  // Creation
  'CREATE_UNIT_TOKEN', 'CREATE_GEAR_TOKEN', 'CREATE_BATTLEFIELD_TOKEN', 'ATTACH_EQUIPMENT',
  // Persistent
  'AURA', 'TRANSFORM',
  // Composite
  'SEQUENCE', 'CONDITIONAL', 'REPEAT', 'CHOOSE', 'REPLACEMENT',
  // Extended
  'FIGHT', 'REVEAL_TOP', 'READY_OR_EXHAUST', 'RETURN_CHAMPION', 'COMBAT_DAMAGE_LAST', 'PLAY_FROM_ZONE',
  // LogOnly
  'RE_TRIGGER_CONQUER', 'WIN_CONDITION', 'SAVE_ALLY', 'SET_BOARD_FLAG', 'RESTRICTION',
  'EXTRA_HIDDEN_SLOT', 'MASS_CHOOSE_AND_RECYCLE', 'SCORING_RESTRICTION',
  'CONDITIONAL_SACRIFICE_GEAR', 'OPPONENT_CHOOSE_KILL', 'MARK_FOR_DEATH', 'PLAY_RESTRICTION',
  'MASS_REVEAL_BANISH_PLAY', 'MOVE_SELF_WITH', 'COST_MODIFIER_AURA', 'VICTORY_SCORE_MODIFIER',
  'MOVE_UNITS_TO_BF', 'PLAY_LOCATION_OVERRIDE', 'PLAY_UNIT_TO_BATTLEFIELD',
  'PLAY_AND_ATTACH_EQUIPMENT', 'RECYCLE_UNIT_TO_PLAY_FROM_TRASH', 'COPY_STATS_TO_ALLY',
  'EXCESS_DAMAGE_TO_TARGET', 'PLAY_RESTRICTION_OVERRIDE', 'PLAY_FROM_DECK_TOP',
  // Extended action types
  'MOVE_UNIT', 'ENTER_READY', 'RETURN_FROM_TRASH', 'PLAY_FROM_TRASH',
  'BANISH_AND_REPLAY', 'SWAP_POSITIONS', 'MILL', 'RECYCLE_FROM_TRASH', 'RECYCLE_SELF',
  'MASS_DISCARD_AND_DRAW', 'TUCK_TO_DECK', 'DETACH_EQUIPMENT', 'SWAP_MIGHT',
  'EACH_PLAYER_CHANNEL', 'EACH_PLAYER_KILLS', 'BANISH_SELF', 'CHANGE_OWNER', 'EXTRA_TURN',
  'VARIABLE_DAMAGE', 'HAND_DISRUPTION',
  // Declarative
  'ATTACH_TO_UNIT', 'ADD_RESOURCE', 'ADDITIONAL_PLAY_COST', 'COST_REDUCTION',
  'OPTIONAL_ADDITIONAL_COST', 'DYNAMIC_MIGHT', 'OPTIONAL_PAY_TO_SCORE',
  'COPY_ALL_ABILITIES', 'DEATHKNELL_EXTRA_TRIGGER', 'OPTIONAL_SELF_SACRIFICE',
  'BONUS_DAMAGE_ZONE', 'REPLACE_BATTLEFIELD', 'PLAY_FROM_HAND',
  'OPPONENT_REVEAL_AND_BANISH', 'REVEAL_UNTIL', 'PLAY_BANISHED_UNITS',
  // Fallback
  'MANUAL',
]);

const VALID_TARGET_TYPES = new Set([
  'SELF', 'UNIT', 'FRIENDLY_UNIT', 'ENEMY_UNIT', 'SPELL', 'GEAR', 'FRIENDLY_GEAR',
  'ENEMY_GEAR', 'RUNE', 'CARD', 'PLAYER', 'CONTROLLER', 'OPPONENT', 'ANY',
]);

const VALID_LOCATIONS = new Set([
  'BATTLEFIELD', 'BASE', 'HERE', 'THERE', 'HAND', 'GRAVEYARD', 'DECK', 'RUNE_POOL', 'FIELD', 'ANY',
]);

const VALID_SCOPES = new Set([
  'ALL_FRIENDLY', 'ALL_ENEMY', 'ALL_UNITS',
  'ALL_FRIENDLY_HERE', 'ALL_ENEMY_HERE', 'ALL_UNITS_HERE',
  'ALL_FRIENDLY_AT_BF', 'ALL_ENEMY_AT_BF', 'ALL_UNITS_AT_BF',
  'SELF', null,
]);

const VALID_CONDITION_KINDS = new Set([
  'PAID_ADDITIONAL_COST', 'TARGET_WOULD_DIE', 'IS_MIGHTY', 'IS_ALONE', 'IS_ALONE_IN_COMBAT',
  'FRIENDLY_UNIT_COUNT_HERE', 'IS_BUFFED', 'IS_STUNNED', 'XP_GTE', 'COUNT_GTE',
  'PLAYED_CARD_THIS_TURN', 'FIRST_TIME_THIS_TURN', 'SCORE_WITHIN_MARGIN',
  'CONTROLS_BATTLEFIELD', 'HAS_EQUIPMENT_ATTACHED', 'UNIT_HAS_TAG', 'HAS_KEYWORD',
  'CARD_IN_ZONE', 'NOT', 'AND', 'OR', 'COMPARE', 'CUSTOM',
]);

export interface ValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

function validateTarget(target: any, path: string, errors: string[], warnings: string[]) {
  if (!target || typeof target !== 'object') {
    errors.push(`${path}: target must be an object`);
    return;
  }
  if (!VALID_TARGET_TYPES.has(target.targetType)) {
    errors.push(`${path}.targetType: invalid value "${target.targetType}"`);
  }
  if (!VALID_LOCATIONS.has(target.location)) {
    errors.push(`${path}.location: invalid value "${target.location}"`);
  }
  if (target.scope !== null && target.scope !== undefined && !VALID_SCOPES.has(target.scope)) {
    // Allow string scopes for COUNT_GTE etc.
    if (typeof target.scope !== 'string') {
      errors.push(`${path}.scope: invalid value "${target.scope}"`);
    }
  }
}

function validateCondition(condition: any, path: string, errors: string[], warnings: string[]) {
  if (!condition || typeof condition !== 'object') return;
  if (!VALID_CONDITION_KINDS.has(condition.kind)) {
    errors.push(`${path}.kind: invalid condition kind "${condition.kind}"`);
  }
  if (condition.kind === 'NOT' && condition.inner) {
    validateCondition(condition.inner, `${path}.inner`, errors, warnings);
  }
  if (condition.kind === 'AND' && condition.conditions) {
    condition.conditions.forEach((c: any, i: number) => validateCondition(c, `${path}.conditions[${i}]`, errors, warnings));
  }
  if (condition.kind === 'OR' && condition.conditions) {
    condition.conditions.forEach((c: any, i: number) => validateCondition(c, `${path}.conditions[${i}]`, errors, warnings));
  }
}

function validateEffect(effect: any, path: string, errors: string[], warnings: string[]) {
  if (!effect || typeof effect !== 'object') {
    errors.push(`${path}: effect must be an object`);
    return;
  }
  if (!effect.type) {
    errors.push(`${path}: missing type field`);
    return;
  }
  if (!VALID_EFFECT_TYPES.has(effect.type)) {
    errors.push(`${path}.type: invalid effect type "${effect.type}"`);
    return;
  }

  // Validate nested targets (only if present and non-null)
  if (effect.target && typeof effect.target === 'object') validateTarget(effect.target, `${path}.target`, errors, warnings);
  if (effect.target1 && typeof effect.target1 === 'object') validateTarget(effect.target1, `${path}.target1`, errors, warnings);
  if (effect.target2 && typeof effect.target2 === 'object') validateTarget(effect.target2, `${path}.target2`, errors, warnings);

  // Validate nested effects
  if (effect.type === 'SEQUENCE' && effect.steps) {
    effect.steps.forEach((s: any, i: number) => validateEffect(s, `${path}.steps[${i}]`, errors, warnings));
  }
  if (effect.type === 'CONDITIONAL') {
    if (effect.condition) validateCondition(effect.condition, `${path}.condition`, errors, warnings);
    if (effect.then) effect.then.forEach((e: any, i: number) => validateEffect(e, `${path}.then[${i}]`, errors, warnings));
    if (effect.else) effect.else.forEach((e: any, i: number) => validateEffect(e, `${path}.else[${i}]`, errors, warnings));
  }
  if (effect.type === 'REPEAT' && effect.effects) {
    effect.effects.forEach((e: any, i: number) => validateEffect(e, `${path}.effects[${i}]`, errors, warnings));
  }
  if (effect.type === 'CHOOSE' && effect.options) {
    effect.options.forEach((opt: any, i: number) => {
      if (opt.effects) opt.effects.forEach((e: any, j: number) => validateEffect(e, `${path}.options[${i}].effects[${j}]`, errors, warnings));
    });
  }
  if (effect.type === 'REPLACEMENT' && effect.instead) {
    effect.instead.forEach((e: any, i: number) => validateEffect(e, `${path}.instead[${i}]`, errors, warnings));
  }
  if (effect.type === 'AURA' && effect.grantedEffects) {
    effect.grantedEffects.forEach((e: any, i: number) => validateEffect(e, `${path}.grantedEffects[${i}]`, errors, warnings));
  }
}

export function validateStructuredAbilities(abilities: unknown, cardId: string): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!Array.isArray(abilities)) {
    return { valid: false, errors: [`${cardId}: structuredAbilities must be an array`], warnings };
  }

  for (let i = 0; i < abilities.length; i++) {
    const ability = abilities[i] as any;
    const path = `${cardId}.abilities[${i}]`;

    // Required fields
    if (typeof ability.id !== 'string') errors.push(`${path}: missing or invalid id`);
    if (!ability.trigger || typeof ability.trigger !== 'object') {
      errors.push(`${path}: missing trigger`);
    } else if (!VALID_TRIGGER_KINDS.has(ability.trigger.kind)) {
      errors.push(`${path}.trigger.kind: invalid value "${ability.trigger.kind}"`);
    }
    if (typeof ability.text !== 'string') errors.push(`${path}: missing or invalid text`);

    // Validate effects
    if (!Array.isArray(ability.effects)) {
      errors.push(`${path}: effects must be an array`);
    } else {
      ability.effects.forEach((effect: any, j: number) => {
        validateEffect(effect, `${path}.effects[${j}]`, errors, warnings);
      });
    }

    // Validate condition if present
    if (ability.condition) {
      validateCondition(ability.condition, `${path}.condition`, errors, warnings);
    }

    // Validate cost if present
    if (ability.cost && typeof ability.cost === 'object') {
      // Basic cost validation — we allow flexible cost shapes
      if (ability.trigger?.kind === 'ACTIVATED') {
        // Activated abilities should have proper cost fields
        if (typeof ability.cost.energy !== 'number' && typeof ability.cost.exhaust !== 'boolean') {
          warnings.push(`${path}.cost: ACTIVATED ability cost may be malformed`);
        }
      }
    }
  }

  return { valid: errors.length === 0, errors, warnings };
}
