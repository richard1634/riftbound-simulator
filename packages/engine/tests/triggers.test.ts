import { describe, it, expect } from 'vitest';
import {
  findAbilitiesForTrigger,
  resolveAbility,
  evaluateCondition,
  createEffectContext,
  SELF_TARGET,
  Zone,
  CardStatus,
  CardType,
  Domain,
  Rarity,
} from '../src/index.js';
import type {
  StructuredAbility,
  EffectCondition,
  EffectContext,
  ResolverBoardState,
} from '../src/index.js';
import type { CardDefinition } from '../src/cards/types.js';

// ── Helpers ──

function makeAbility(overrides: Partial<StructuredAbility> & { trigger: StructuredAbility['trigger'] }): StructuredAbility {
  return {
    id: 'test-ability',
    cost: null,
    condition: null,
    effects: [],
    text: 'test',
    ...overrides,
  };
}

function makeCardDef(overrides: Partial<CardDefinition> & { id: string }): CardDefinition {
  return {
    name: overrides.id,
    set: 'TEST',
    collectorNumber: '001',
    cardType: CardType.UNIT,
    domains: [Domain.FURY],
    rarity: Rarity.COMMON,
    energyCost: 1,
    powerCost: 0,
    might: 3,
    keywords: [],
    abilities: [],
    text: '',
    flavorText: '',
    spellSpeed: null,
    imageUrl: '',
    thumbnailUrl: '',
    artist: '',
    championName: null,
    isSignature: false,
    ...overrides,
  };
}

function makeBasicBoardState(overrides?: {
  sourceCardMight?: number;
  sourceMightModifier?: number;
  sourceGearMightBonus?: number;
  sourceBattlefieldId?: string | null;
  sourceKeywords?: string[];
  sourceGearKeywords?: string[];
  sourceStatusMarkers?: string[];
  sourceAttachments?: string[];
  friendlyUnitsOnBattlefield?: number;
  opponentScore?: number;
  controlsBattlefield?: boolean;
  handCount?: number;
}): { boardState: ResolverBoardState; cardDefs: Map<string, CardDefinition> } {
  const opts = overrides ?? {};
  const sourceCardMight = opts.sourceCardMight ?? 3;
  const bfId = opts.sourceBattlefieldId ?? 'bf-1';

  const cardDefs = new Map<string, CardDefinition>();
  cardDefs.set('src-def', makeCardDef({ id: 'src-def', might: sourceCardMight }));

  const bfUnits: string[] = ['source-card'];
  // Add extra friendly units to battlefield
  for (let i = 0; i < (opts.friendlyUnitsOnBattlefield ?? 0); i++) {
    const fId = `friendly-${i}`;
    bfUnits.push(fId);
    cardDefs.set(`friendly-def-${i}`, makeCardDef({ id: `friendly-def-${i}`, might: 2 }));
  }

  const hand: string[] = [];
  for (let i = 0; i < (opts.handCount ?? 0); i++) {
    hand.push(`hand-card-${i}`);
  }

  const cards: Record<string, any> = {
    'source-card': {
      instanceId: 'source-card',
      definitionId: 'src-def',
      ownerId: 'p1',
      zone: Zone.FIELD,
      status: CardStatus.READY,
      battlefieldId: bfId,
      mightModifier: opts.sourceMightModifier ?? 0,
      permanentMightModifier: 0,
      gearMightBonus: opts.sourceGearMightBonus ?? 0,
      damage: 0,
      keywords: opts.sourceKeywords ?? [],
      gearKeywords: opts.sourceGearKeywords ?? [],
      statusMarkers: opts.sourceStatusMarkers ?? [],
      attachments: opts.sourceAttachments ?? [],
      attachedTo: null,
      counters: {},
    },
  };

  for (let i = 0; i < (opts.friendlyUnitsOnBattlefield ?? 0); i++) {
    const fId = `friendly-${i}`;
    cards[fId] = {
      instanceId: fId,
      definitionId: `friendly-def-${i}`,
      ownerId: 'p1',
      zone: Zone.FIELD,
      status: CardStatus.READY,
      battlefieldId: bfId,
      mightModifier: 0,
      permanentMightModifier: 0,
      gearMightBonus: 0,
      damage: 0,
      keywords: [],
      gearKeywords: [],
      statusMarkers: [],
      attachments: [],
      attachedTo: null,
      counters: {},
    };
  }

  for (let i = 0; i < (opts.handCount ?? 0); i++) {
    const hId = `hand-card-${i}`;
    cardDefs.set(`hand-def-${i}`, makeCardDef({ id: `hand-def-${i}` }));
    cards[hId] = {
      instanceId: hId,
      definitionId: `hand-def-${i}`,
      ownerId: 'p1',
      zone: Zone.HAND,
      status: CardStatus.READY,
      battlefieldId: null,
      mightModifier: 0,
      permanentMightModifier: 0,
      gearMightBonus: 0,
      damage: 0,
      keywords: [],
      gearKeywords: [],
      statusMarkers: [],
      attachments: [],
      attachedTo: null,
      counters: {},
    };
  }

  const boardState: ResolverBoardState = {
    players: [
      {
        id: 'p1', name: 'Alice', score: 0,
        hand, deck: [], field: ['source-card'], base: [],
        graveyard: [], runePool: [], runeDeck: [],
      },
      {
        id: 'p2', name: 'Bob', score: opts.opponentScore ?? 0,
        hand: [], deck: [], field: [], base: [],
        graveyard: [], runePool: [], runeDeck: [],
      },
    ],
    cards,
    battlefields: [
      {
        id: 'bf-1',
        definitionId: 'bf-def-1',
        controlledBy: opts.controlsBattlefield ? 'p1' : null,
        units: bfUnits,
      },
    ],
    showdown: null,
  };

  return { boardState, cardDefs };
}

function makeCtx(overrides?: Parameters<typeof makeBasicBoardState>[0] & {
  additionalCostPaid?: boolean;
  xp?: number;
  cardsPlayedThisTurn?: number;
  selectedTargets?: string[];
}): EffectContext {
  const { boardState, cardDefs } = makeBasicBoardState(overrides);
  return createEffectContext(boardState, cardDefs, 'source-card', 'p1', {
    battlefieldId: overrides?.sourceBattlefieldId ?? 'bf-1',
    additionalCostPaid: overrides?.additionalCostPaid ?? false,
    xp: overrides?.xp ?? 0,
    cardsPlayedThisTurn: overrides?.cardsPlayedThisTurn ?? 0,
    selectedTargets: overrides?.selectedTargets ?? [],
  });
}

// ════════════════════════════════════════════════════════════════
// 1. Trigger Matching — findAbilitiesForTrigger
// ════════════════════════════════════════════════════════════════

describe('findAbilitiesForTrigger', () => {
  const etbAbility = makeAbility({ id: 'etb', trigger: { kind: 'ETB' } });
  const attackAbility = makeAbility({ id: 'attack', trigger: { kind: 'ON_ATTACK' } });
  const conquerAbility = makeAbility({ id: 'conquer', trigger: { kind: 'ON_CONQUER' } });
  const holdAbility = makeAbility({ id: 'hold', trigger: { kind: 'ON_HOLD' } });
  const deathAbility = makeAbility({ id: 'death', trigger: { kind: 'ON_DEATH' } });
  const alwaysAbility = makeAbility({ id: 'always', trigger: { kind: 'ALWAYS' } });
  const activatedAbility = makeAbility({ id: 'activated', trigger: { kind: 'ACTIVATED' } });
  const staticAbility = makeAbility({ id: 'static', trigger: { kind: 'STATIC' } });
  const castAbility = makeAbility({ id: 'cast', trigger: { kind: 'CAST' } });
  const defendAbility = makeAbility({ id: 'defend', trigger: { kind: 'ON_DEFEND' } });

  const allAbilities = [
    etbAbility, attackAbility, conquerAbility, holdAbility,
    deathAbility, alwaysAbility, activatedAbility, staticAbility,
    castAbility, defendAbility,
  ];

  it('matches ETB trigger', () => {
    const result = findAbilitiesForTrigger(allAbilities, 'ETB');
    expect(result).toContainEqual(etbAbility);
    expect(result).toHaveLength(1);
  });

  it('matches ON_ATTACK trigger', () => {
    const result = findAbilitiesForTrigger(allAbilities, 'ON_ATTACK');
    expect(result).toContainEqual(attackAbility);
    expect(result).toHaveLength(1);
  });

  it('matches ON_CONQUER trigger', () => {
    const result = findAbilitiesForTrigger(allAbilities, 'ON_CONQUER');
    expect(result).toContainEqual(conquerAbility);
    expect(result).toHaveLength(1);
  });

  it('matches ON_HOLD trigger', () => {
    const result = findAbilitiesForTrigger(allAbilities, 'ON_HOLD');
    expect(result).toContainEqual(holdAbility);
    expect(result).toHaveLength(1);
  });

  it('matches ON_DEATH trigger', () => {
    const result = findAbilitiesForTrigger(allAbilities, 'ON_DEATH');
    expect(result).toContainEqual(deathAbility);
    expect(result).toHaveLength(1);
  });

  it('matches ALWAYS trigger', () => {
    const result = findAbilitiesForTrigger(allAbilities, 'ALWAYS');
    expect(result).toContainEqual(alwaysAbility);
    expect(result).toHaveLength(1);
  });

  it('matches ACTIVATED trigger', () => {
    const result = findAbilitiesForTrigger(allAbilities, 'ACTIVATED');
    expect(result).toContainEqual(activatedAbility);
    expect(result).toHaveLength(1);
  });

  it('matches STATIC trigger', () => {
    const result = findAbilitiesForTrigger(allAbilities, 'STATIC');
    expect(result).toContainEqual(staticAbility);
    expect(result).toHaveLength(1);
  });

  it('matches CAST trigger', () => {
    const result = findAbilitiesForTrigger(allAbilities, 'CAST');
    expect(result).toContainEqual(castAbility);
    expect(result).toHaveLength(1);
  });

  it('returns empty for unmatched trigger', () => {
    const result = findAbilitiesForTrigger(allAbilities, 'ON_PLAY_SPELL');
    expect(result).toHaveLength(0);
  });

  it('returns multiple abilities matching the same trigger', () => {
    const second = makeAbility({ id: 'etb-2', trigger: { kind: 'ETB' } });
    const result = findAbilitiesForTrigger([etbAbility, second], 'ETB');
    expect(result).toHaveLength(2);
  });
});

// ════════════════════════════════════════════════════════════════
// 2. Combo Triggers
// ════════════════════════════════════════════════════════════════

describe('Combo triggers', () => {
  it('ON_ETB_OR_HOLD fires on ETB', () => {
    const ability = makeAbility({ trigger: { kind: 'ON_ETB_OR_HOLD' } });
    expect(findAbilitiesForTrigger([ability], 'ETB')).toHaveLength(1);
  });

  it('ON_ETB_OR_HOLD fires on ON_HOLD', () => {
    const ability = makeAbility({ trigger: { kind: 'ON_ETB_OR_HOLD' } });
    expect(findAbilitiesForTrigger([ability], 'ON_HOLD')).toHaveLength(1);
  });

  it('ON_ETB_OR_HOLD does not fire on ON_ATTACK', () => {
    const ability = makeAbility({ trigger: { kind: 'ON_ETB_OR_HOLD' } });
    expect(findAbilitiesForTrigger([ability], 'ON_ATTACK')).toHaveLength(0);
  });

  it('ON_ATTACK_OR_DEFEND fires on ON_ATTACK', () => {
    const ability = makeAbility({ trigger: { kind: 'ON_ATTACK_OR_DEFEND' } });
    expect(findAbilitiesForTrigger([ability], 'ON_ATTACK')).toHaveLength(1);
  });

  it('ON_ATTACK_OR_DEFEND fires on ON_DEFEND', () => {
    const ability = makeAbility({ trigger: { kind: 'ON_ATTACK_OR_DEFEND' } });
    expect(findAbilitiesForTrigger([ability], 'ON_DEFEND')).toHaveLength(1);
  });

  it('ON_ATTACK_OR_DEFEND does not fire on ETB', () => {
    const ability = makeAbility({ trigger: { kind: 'ON_ATTACK_OR_DEFEND' } });
    expect(findAbilitiesForTrigger([ability], 'ETB')).toHaveLength(0);
  });

  it('ON_ETB_OR_CONQUER fires on ETB', () => {
    const ability = makeAbility({ trigger: { kind: 'ON_ETB_OR_CONQUER' } });
    expect(findAbilitiesForTrigger([ability], 'ETB')).toHaveLength(1);
  });

  it('ON_ETB_OR_CONQUER fires on ON_CONQUER', () => {
    const ability = makeAbility({ trigger: { kind: 'ON_ETB_OR_CONQUER' } });
    expect(findAbilitiesForTrigger([ability], 'ON_CONQUER')).toHaveLength(1);
  });

  it('ON_CONQUER_OR_HOLD fires on ON_CONQUER', () => {
    const ability = makeAbility({ trigger: { kind: 'ON_CONQUER_OR_HOLD' } });
    expect(findAbilitiesForTrigger([ability], 'ON_CONQUER')).toHaveLength(1);
  });

  it('ON_CONQUER_OR_HOLD fires on ON_HOLD', () => {
    const ability = makeAbility({ trigger: { kind: 'ON_CONQUER_OR_HOLD' } });
    expect(findAbilitiesForTrigger([ability], 'ON_HOLD')).toHaveLength(1);
  });

  it('FIRST_TIME_EACH_TURN matches inner trigger', () => {
    const ability = makeAbility({
      trigger: { kind: 'FIRST_TIME_EACH_TURN', innerTrigger: { kind: 'ON_ATTACK' } },
    });
    expect(findAbilitiesForTrigger([ability], 'ON_ATTACK')).toHaveLength(1);
  });

  it('FIRST_TIME_EACH_TURN does not match unrelated trigger', () => {
    const ability = makeAbility({
      trigger: { kind: 'FIRST_TIME_EACH_TURN', innerTrigger: { kind: 'ON_ATTACK' } },
    });
    expect(findAbilitiesForTrigger([ability], 'ETB')).toHaveLength(0);
  });
});

// ════════════════════════════════════════════════════════════════
// 3. Condition Evaluation — evaluateCondition
// ════════════════════════════════════════════════════════════════

describe('evaluateCondition', () => {
  describe('IS_MIGHTY', () => {
    it('returns true when source has 5+ effective might', () => {
      const ctx = makeCtx({ sourceCardMight: 5 });
      expect(evaluateCondition({ kind: 'IS_MIGHTY' }, ctx)).toBe(true);
    });

    it('returns true when base might + modifier >= 5', () => {
      const ctx = makeCtx({ sourceCardMight: 3, sourceMightModifier: 2 });
      expect(evaluateCondition({ kind: 'IS_MIGHTY' }, ctx)).toBe(true);
    });

    it('returns true when base might + gear bonus >= 5', () => {
      const ctx = makeCtx({ sourceCardMight: 3, sourceGearMightBonus: 2 });
      expect(evaluateCondition({ kind: 'IS_MIGHTY' }, ctx)).toBe(true);
    });

    it('returns false when source has < 5 effective might', () => {
      const ctx = makeCtx({ sourceCardMight: 3 });
      expect(evaluateCondition({ kind: 'IS_MIGHTY' }, ctx)).toBe(false);
    });
  });

  describe('IS_ALONE', () => {
    it('returns true when no other friendly units at location', () => {
      const ctx = makeCtx({ friendlyUnitsOnBattlefield: 0 });
      expect(evaluateCondition({ kind: 'IS_ALONE' }, ctx)).toBe(true);
    });

    it('returns false when other friendly units at location', () => {
      const ctx = makeCtx({ friendlyUnitsOnBattlefield: 2 });
      expect(evaluateCondition({ kind: 'IS_ALONE' }, ctx)).toBe(false);
    });
  });

  describe('IS_BUFFED', () => {
    it('returns true when mightModifier > 0', () => {
      const ctx = makeCtx({ sourceMightModifier: 2 });
      expect(evaluateCondition({ kind: 'IS_BUFFED' }, ctx)).toBe(true);
    });

    it('returns false when mightModifier is 0', () => {
      const ctx = makeCtx({ sourceMightModifier: 0 });
      expect(evaluateCondition({ kind: 'IS_BUFFED' }, ctx)).toBe(false);
    });

    it('returns false when mightModifier is negative', () => {
      const ctx = makeCtx({ sourceMightModifier: -1 });
      expect(evaluateCondition({ kind: 'IS_BUFFED' }, ctx)).toBe(false);
    });
  });

  describe('IS_STUNNED', () => {
    it('returns true when source has STUNNED marker', () => {
      const ctx = makeCtx({ sourceStatusMarkers: ['STUNNED'] });
      expect(evaluateCondition({ kind: 'IS_STUNNED' }, ctx)).toBe(true);
    });

    it('returns false when source has no STUNNED marker', () => {
      const ctx = makeCtx({ sourceStatusMarkers: [] });
      expect(evaluateCondition({ kind: 'IS_STUNNED' }, ctx)).toBe(false);
    });
  });

  describe('PLAYED_CARD_THIS_TURN', () => {
    it('returns true when cardsPlayedThisTurn > 0', () => {
      const ctx = makeCtx({ cardsPlayedThisTurn: 1 });
      expect(evaluateCondition({ kind: 'PLAYED_CARD_THIS_TURN' }, ctx)).toBe(true);
    });

    it('returns false when cardsPlayedThisTurn is 0', () => {
      const ctx = makeCtx({ cardsPlayedThisTurn: 0 });
      expect(evaluateCondition({ kind: 'PLAYED_CARD_THIS_TURN' }, ctx)).toBe(false);
    });
  });

  describe('HAS_KEYWORD', () => {
    it('returns true when source has keyword in keywords list', () => {
      const ctx = makeCtx({ sourceKeywords: ['SHIELD'] });
      expect(evaluateCondition({ kind: 'HAS_KEYWORD', keyword: 'SHIELD' }, ctx)).toBe(true);
    });

    it('returns true when source has keyword in gearKeywords list', () => {
      const ctx = makeCtx({ sourceGearKeywords: ['DEFLECT'] });
      expect(evaluateCondition({ kind: 'HAS_KEYWORD', keyword: 'DEFLECT' }, ctx)).toBe(true);
    });

    it('returns false when source does not have keyword', () => {
      const ctx = makeCtx({ sourceKeywords: [] });
      expect(evaluateCondition({ kind: 'HAS_KEYWORD', keyword: 'SHIELD' }, ctx)).toBe(false);
    });
  });

  describe('HAS_EQUIPMENT_ATTACHED', () => {
    it('returns true when source has attachments', () => {
      const ctx = makeCtx({ sourceAttachments: ['gear-1'] });
      expect(evaluateCondition({ kind: 'HAS_EQUIPMENT_ATTACHED' }, ctx)).toBe(true);
    });

    it('returns false when source has no attachments', () => {
      const ctx = makeCtx({ sourceAttachments: [] });
      expect(evaluateCondition({ kind: 'HAS_EQUIPMENT_ATTACHED' }, ctx)).toBe(false);
    });
  });

  describe('XP_GTE', () => {
    it('returns true when xp >= threshold', () => {
      const ctx = makeCtx({ xp: 5 });
      expect(evaluateCondition({ kind: 'XP_GTE', threshold: 5 }, ctx)).toBe(true);
    });

    it('returns true when xp > threshold', () => {
      const ctx = makeCtx({ xp: 10 });
      expect(evaluateCondition({ kind: 'XP_GTE', threshold: 5 }, ctx)).toBe(true);
    });

    it('returns false when xp < threshold', () => {
      const ctx = makeCtx({ xp: 2 });
      expect(evaluateCondition({ kind: 'XP_GTE', threshold: 5 }, ctx)).toBe(false);
    });
  });

  describe('FIRST_TIME_THIS_TURN', () => {
    it('returns true (always true in current implementation)', () => {
      const ctx = makeCtx();
      expect(evaluateCondition({ kind: 'FIRST_TIME_THIS_TURN' }, ctx)).toBe(true);
    });
  });

  describe('PAID_ADDITIONAL_COST', () => {
    it('returns true when additionalCostPaid is true', () => {
      const ctx = makeCtx({ additionalCostPaid: true });
      expect(evaluateCondition({ kind: 'PAID_ADDITIONAL_COST' }, ctx)).toBe(true);
    });

    it('returns false when additionalCostPaid is false', () => {
      const ctx = makeCtx({ additionalCostPaid: false });
      expect(evaluateCondition({ kind: 'PAID_ADDITIONAL_COST' }, ctx)).toBe(false);
    });
  });

  describe('CONTROLS_BATTLEFIELD', () => {
    it('returns true when player controls a battlefield', () => {
      const ctx = makeCtx({ controlsBattlefield: true });
      expect(evaluateCondition({ kind: 'CONTROLS_BATTLEFIELD' }, ctx)).toBe(true);
    });

    it('returns false when player does not control any battlefield', () => {
      const ctx = makeCtx({ controlsBattlefield: false });
      expect(evaluateCondition({ kind: 'CONTROLS_BATTLEFIELD' }, ctx)).toBe(false);
    });
  });
});

// ════════════════════════════════════════════════════════════════
// 4. Condition Operators — NOT, AND, OR
// ════════════════════════════════════════════════════════════════

describe('Condition operators', () => {
  describe('NOT', () => {
    it('inverts true to false', () => {
      const ctx = makeCtx({ sourceCardMight: 5 });
      const cond: EffectCondition = { kind: 'NOT', inner: { kind: 'IS_MIGHTY' } };
      expect(evaluateCondition(cond, ctx)).toBe(false);
    });

    it('inverts false to true', () => {
      const ctx = makeCtx({ sourceCardMight: 2 });
      const cond: EffectCondition = { kind: 'NOT', inner: { kind: 'IS_MIGHTY' } };
      expect(evaluateCondition(cond, ctx)).toBe(true);
    });
  });

  describe('AND', () => {
    it('returns true when all conditions are true', () => {
      const ctx = makeCtx({ sourceCardMight: 5, sourceMightModifier: 1 });
      const cond: EffectCondition = {
        kind: 'AND',
        conditions: [{ kind: 'IS_MIGHTY' }, { kind: 'IS_BUFFED' }],
      };
      expect(evaluateCondition(cond, ctx)).toBe(true);
    });

    it('returns false when one condition is false', () => {
      const ctx = makeCtx({ sourceCardMight: 5, sourceMightModifier: 0 });
      const cond: EffectCondition = {
        kind: 'AND',
        conditions: [{ kind: 'IS_MIGHTY' }, { kind: 'IS_BUFFED' }],
      };
      expect(evaluateCondition(cond, ctx)).toBe(false);
    });

    it('returns true for empty conditions array', () => {
      const ctx = makeCtx();
      const cond: EffectCondition = { kind: 'AND', conditions: [] };
      expect(evaluateCondition(cond, ctx)).toBe(true);
    });
  });

  describe('OR', () => {
    it('returns true when at least one condition is true', () => {
      const ctx = makeCtx({ sourceCardMight: 2, sourceMightModifier: 1 });
      const cond: EffectCondition = {
        kind: 'OR',
        conditions: [{ kind: 'IS_MIGHTY' }, { kind: 'IS_BUFFED' }],
      };
      expect(evaluateCondition(cond, ctx)).toBe(true);
    });

    it('returns false when all conditions are false', () => {
      const ctx = makeCtx({ sourceCardMight: 2, sourceMightModifier: 0 });
      const cond: EffectCondition = {
        kind: 'OR',
        conditions: [{ kind: 'IS_MIGHTY' }, { kind: 'IS_BUFFED' }],
      };
      expect(evaluateCondition(cond, ctx)).toBe(false);
    });

    it('returns false for empty conditions array', () => {
      const ctx = makeCtx();
      const cond: EffectCondition = { kind: 'OR', conditions: [] };
      expect(evaluateCondition(cond, ctx)).toBe(false);
    });
  });
});

// ════════════════════════════════════════════════════════════════
// 5. resolveAbility — condition gating
// ════════════════════════════════════════════════════════════════

describe('resolveAbility with conditions', () => {
  it('resolves effects when condition is met', () => {
    const ability = makeAbility({
      trigger: { kind: 'ETB' },
      condition: { kind: 'IS_MIGHTY' },
      effects: [
        { type: 'DRAW', count: 1, player: 'CONTROLLER' },
      ],
    });
    const ctx = makeCtx({ sourceCardMight: 5 });
    const result = resolveAbility(ability, ctx);
    expect(result.actions.length).toBeGreaterThan(0);
  });

  it('returns empty when condition is not met', () => {
    const ability = makeAbility({
      trigger: { kind: 'ETB' },
      condition: { kind: 'IS_MIGHTY' },
      effects: [
        { type: 'DRAW', count: 1, player: 'CONTROLLER' },
      ],
    });
    const ctx = makeCtx({ sourceCardMight: 2 });
    const result = resolveAbility(ability, ctx);
    expect(result.actions).toHaveLength(0);
    expect(result.log).toHaveLength(0);
  });

  it('resolves effects when no condition is set', () => {
    const ability = makeAbility({
      trigger: { kind: 'ETB' },
      condition: null,
      effects: [
        { type: 'DRAW', count: 2, player: 'CONTROLLER' },
      ],
    });
    const ctx = makeCtx();
    const result = resolveAbility(ability, ctx);
    expect(result.actions.length).toBeGreaterThan(0);
  });

  it('handles BUFF_MIGHT effect on self', () => {
    const ability = makeAbility({
      trigger: { kind: 'ETB' },
      effects: [
        { type: 'BUFF_MIGHT', target: SELF_TARGET, amount: 2, temporary: false },
      ],
    });
    const ctx = makeCtx();
    const result = resolveAbility(ability, ctx);
    expect(result.actions).toHaveLength(1);
    expect(result.actions[0]).toMatchObject({
      type: 'SET_PERMANENT_MIGHT_MODIFIER',
      cardInstanceId: 'source-card',
      modifier: 2,
    });
  });

  it('handles STUN effect on self', () => {
    const ability = makeAbility({
      trigger: { kind: 'ETB' },
      effects: [
        { type: 'STUN', target: SELF_TARGET },
      ],
    });
    const ctx = makeCtx();
    const result = resolveAbility(ability, ctx);
    // STUN produces ADD_STATUS_MARKER + TAP_CARD
    expect(result.actions).toHaveLength(2);
    expect(result.actions[0]).toMatchObject({ type: 'ADD_STATUS_MARKER', marker: 'STUNNED' });
    expect(result.actions[1]).toMatchObject({ type: 'TAP_CARD' });
  });
});
