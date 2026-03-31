import { describe, it, expect } from 'vitest';
import { Zone, CardStatus, CardType, Domain, Rarity } from '../src/index.js';
import type {
  StructuredEffect, DamageEffect, BuffMightEffect, DebuffMightEffect,
  HealEffect, KillEffect, StunEffect, ExhaustEffect, ReadyEffect,
  DrawEffect, GrantKeywordEffect, RemoveKeywordEffect,
  CreateUnitTokenEffect, BounceHandEffect, RecallBaseEffect,
  ChannelRuneEffect, ReadyRuneEffect, ScoreEffect,
  ConditionalEffect, SequenceEffect, RepeatEffect,
  TargetSpec,
} from '../src/index.js';
import type { EffectContext } from '../src/effects/context.js';
import type { ResolverBoardState, ResolverCardInstance, ResolverPlayerState, ResolverBattlefieldState } from '../src/effects/board-types.js';
import type { CardDefinition } from '../src/cards/types.js';
import { resolveEffect } from '../src/effects/handlers.js';
import { createEffectContext } from '../src/effects/context.js';

// ════════════════════════════════════════════════════════════════════
// Helpers
// ════════════════════════════════════════════════════════════════════

let idCounter = 0;

function makeResolverCard(overrides: Partial<ResolverCardInstance> & { instanceId: string; definitionId: string; ownerId: string }): ResolverCardInstance {
  return {
    zone: Zone.FIELD,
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

function makePlayer(id: string, overrides?: Partial<ResolverPlayerState>): ResolverPlayerState {
  return {
    id,
    name: id,
    score: 0,
    hand: [],
    deck: [],
    field: [],
    base: [],
    graveyard: [],
    runePool: [],
    runeDeck: [],
    ...overrides,
  };
}

interface TestSetup {
  boardState: ResolverBoardState;
  cardDefs: Map<string, CardDefinition>;
  sourceCardId: string;
  sourceOwnerId: string;
}

function makeTestSetup(opts?: {
  sourceCard?: Partial<ResolverCardInstance>;
  sourceDef?: Partial<CardDefinition>;
  targetCards?: Array<{ card: Partial<ResolverCardInstance>; def?: Partial<CardDefinition> }>;
  battlefieldId?: string;
  opponentCards?: Array<{ card: Partial<ResolverCardInstance>; def?: Partial<CardDefinition> }>;
  player1Overrides?: Partial<ResolverPlayerState>;
  player2Overrides?: Partial<ResolverPlayerState>;
}): TestSetup {
  const sourceId = `src-${idCounter++}`;
  const sourceDefId = `src-def-${idCounter++}`;
  const p1Id = 'p1';
  const p2Id = 'p2';
  const bfId = opts?.battlefieldId ?? null;

  const cardDefs = new Map<string, CardDefinition>();
  const cards: Record<string, ResolverCardInstance> = {};
  const bfUnits: string[] = [];
  const p1Field: string[] = [];
  const p2Field: string[] = [];

  // Source card
  cardDefs.set(sourceDefId, makeCardDef({ id: sourceDefId, ...opts?.sourceDef }));
  cards[sourceId] = makeResolverCard({
    instanceId: sourceId,
    definitionId: sourceDefId,
    ownerId: p1Id,
    battlefieldId: bfId,
    ...opts?.sourceCard,
  });
  p1Field.push(sourceId);
  if (bfId) bfUnits.push(sourceId);

  // Target cards (friendly)
  const targetIds: string[] = [];
  for (const t of opts?.targetCards ?? []) {
    const tId = `tgt-${idCounter++}`;
    const tDefId = `tgt-def-${idCounter++}`;
    targetIds.push(tId);
    cardDefs.set(tDefId, makeCardDef({ id: tDefId, ...t.def }));
    cards[tId] = makeResolverCard({
      instanceId: tId,
      definitionId: tDefId,
      ownerId: p1Id,
      battlefieldId: bfId,
      ...t.card,
    });
    p1Field.push(tId);
    if (bfId) bfUnits.push(tId);
  }

  // Opponent cards
  for (const t of opts?.opponentCards ?? []) {
    const tId = `opp-${idCounter++}`;
    const tDefId = `opp-def-${idCounter++}`;
    cardDefs.set(tDefId, makeCardDef({ id: tDefId, ...t.def }));
    cards[tId] = makeResolverCard({
      instanceId: tId,
      definitionId: tDefId,
      ownerId: p2Id,
      battlefieldId: bfId,
      ...t.card,
    });
    p2Field.push(tId);
    if (bfId) bfUnits.push(tId);
  }

  const battlefields: ResolverBattlefieldState[] = bfId
    ? [{ id: bfId, definitionId: 'bf-def', controlledBy: null, units: bfUnits }]
    : [];

  const boardState: ResolverBoardState = {
    players: [
      makePlayer(p1Id, { field: p1Field, ...opts?.player1Overrides }),
      makePlayer(p2Id, { field: p2Field, ...opts?.player2Overrides }),
    ],
    cards,
    battlefields,
    showdown: null,
  };

  return { boardState, cardDefs, sourceCardId: sourceId, sourceOwnerId: p1Id };
}

function makeCtx(setup: TestSetup, overrides?: Partial<EffectContext>): EffectContext {
  return createEffectContext(
    setup.boardState,
    setup.cardDefs,
    setup.sourceCardId,
    setup.sourceOwnerId,
    overrides,
  );
}

// Target specs
const SELF_TARGET: TargetSpec = {
  targetType: 'SELF', location: 'ANY', count: 0, upTo: false, scope: 'SELF', filters: [],
};

function singleTargetSpec(type: TargetSpec['targetType'] = 'UNIT'): TargetSpec {
  return { targetType: type, location: 'ANY', count: 1, upTo: false, scope: null, filters: [] };
}

function aoeTargetSpec(scope: TargetSpec['scope']): TargetSpec {
  return { targetType: 'UNIT', location: 'ANY', count: 0, upTo: false, scope, filters: [] };
}

// ════════════════════════════════════════════════════════════════════
// DAMAGE
// ════════════════════════════════════════════════════════════════════

describe('DAMAGE', () => {
  it('deals damage to a single target', () => {
    const setup = makeTestSetup({
      targetCards: [{ card: { damage: 0 } }],
    });
    const targetId = Object.keys(setup.boardState.cards).find(k => k.startsWith('tgt-'))!;
    const ctx = makeCtx(setup, { selectedTargets: [targetId] });

    const effect: DamageEffect = {
      type: 'DAMAGE',
      target: singleTargetSpec(),
      amount: 3,
      splitAmong: false,
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions).toHaveLength(1);
    expect(result.actions[0]).toMatchObject({
      type: 'SET_DAMAGE',
      cardInstanceId: targetId,
      damage: 3,
    });
  });

  it('deals damage to self target', () => {
    const setup = makeTestSetup();
    const ctx = makeCtx(setup);

    const effect: DamageEffect = {
      type: 'DAMAGE',
      target: SELF_TARGET,
      amount: 2,
      splitAmong: false,
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions).toHaveLength(1);
    expect(result.actions[0]).toMatchObject({
      type: 'SET_DAMAGE',
      cardInstanceId: setup.sourceCardId,
      damage: 2,
    });
  });

  it('deals AoE damage to all enemy units', () => {
    const setup = makeTestSetup({
      battlefieldId: 'bf_1',
      opponentCards: [
        { card: { damage: 0 } },
        { card: { damage: 1 } },
      ],
    });
    const ctx = makeCtx(setup);

    const effect: DamageEffect = {
      type: 'DAMAGE',
      target: aoeTargetSpec('ALL_ENEMY'),
      amount: 2,
      splitAmong: false,
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions).toHaveLength(2);
    for (const action of result.actions) {
      expect((action as any).type).toBe('SET_DAMAGE');
    }
  });

  it('splits damage among targets', () => {
    const setup = makeTestSetup({
      battlefieldId: 'bf_1',
      opponentCards: [
        { card: { damage: 0 } },
        { card: { damage: 0 } },
      ],
    });
    const ctx = makeCtx(setup);

    const effect: DamageEffect = {
      type: 'DAMAGE',
      target: aoeTargetSpec('ALL_ENEMY'),
      amount: 6,
      splitAmong: true,
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions).toHaveLength(2);
    for (const action of result.actions) {
      expect((action as any).damage).toBe(3); // 6 / 2
    }
  });

  it('handles dynamic amount via scaling expression', () => {
    const setup = makeTestSetup({
      targetCards: [{ card: { damage: 0 } }],
    });
    const targetId = Object.keys(setup.boardState.cards).find(k => k.startsWith('tgt-'))!;
    const ctx = makeCtx(setup, { selectedTargets: [targetId] });

    const effect: DamageEffect = {
      type: 'DAMAGE',
      target: singleTargetSpec(),
      amount: { kind: 'FIXED', value: 5 },
      splitAmong: false,
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions[0]).toMatchObject({ damage: 5 });
  });

  it('accumulates on existing damage', () => {
    const setup = makeTestSetup({
      targetCards: [{ card: { damage: 2 } }],
    });
    const targetId = Object.keys(setup.boardState.cards).find(k => k.startsWith('tgt-'))!;
    const ctx = makeCtx(setup, { selectedTargets: [targetId] });

    const effect: DamageEffect = {
      type: 'DAMAGE',
      target: singleTargetSpec(),
      amount: 3,
      splitAmong: false,
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions[0]).toMatchObject({ damage: 5 }); // 2 + 3
  });
});

// ════════════════════════════════════════════════════════════════════
// BUFF_MIGHT
// ════════════════════════════════════════════════════════════════════

describe('BUFF_MIGHT', () => {
  it('buffs a single target (permanent)', () => {
    const setup = makeTestSetup({
      targetCards: [{ card: { permanentMightModifier: 0 } }],
    });
    const targetId = Object.keys(setup.boardState.cards).find(k => k.startsWith('tgt-'))!;
    const ctx = makeCtx(setup, { selectedTargets: [targetId] });

    const effect: BuffMightEffect = {
      type: 'BUFF_MIGHT',
      target: singleTargetSpec(),
      amount: 3,
      temporary: false,
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions).toHaveLength(1);
    expect(result.actions[0]).toMatchObject({
      type: 'SET_PERMANENT_MIGHT_MODIFIER',
      cardInstanceId: targetId,
      modifier: 3,
    });
  });

  it('buffs a single target (temporary)', () => {
    const setup = makeTestSetup({
      targetCards: [{ card: { mightModifier: 0 } }],
    });
    const targetId = Object.keys(setup.boardState.cards).find(k => k.startsWith('tgt-'))!;
    const ctx = makeCtx(setup, { selectedTargets: [targetId] });

    const effect: BuffMightEffect = {
      type: 'BUFF_MIGHT',
      target: singleTargetSpec(),
      amount: 3,
      temporary: true,
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions).toHaveLength(1);
    expect(result.actions[0]).toMatchObject({
      type: 'SET_MIGHT_MODIFIER',
      cardInstanceId: targetId,
      modifier: 3,
    });
  });

  it('stacks with existing permanent modifier', () => {
    const setup = makeTestSetup({
      targetCards: [{ card: { permanentMightModifier: 2 } }],
    });
    const targetId = Object.keys(setup.boardState.cards).find(k => k.startsWith('tgt-'))!;
    const ctx = makeCtx(setup, { selectedTargets: [targetId] });

    const effect: BuffMightEffect = {
      type: 'BUFF_MIGHT',
      target: singleTargetSpec(),
      amount: 3,
      temporary: false,
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions[0]).toMatchObject({ modifier: 5 });
  });

  it('buffs all friendly units', () => {
    const setup = makeTestSetup({
      battlefieldId: 'bf_1',
      targetCards: [
        { card: { mightModifier: 0 } },
        { card: { mightModifier: 1 } },
      ],
    });
    const ctx = makeCtx(setup);

    const effect: BuffMightEffect = {
      type: 'BUFF_MIGHT',
      target: aoeTargetSpec('ALL_FRIENDLY'),
      amount: 2,
      temporary: true,
    };

    const result = resolveEffect(effect, ctx);
    // Source + 2 targets = 3 friendly units
    expect(result.actions.length).toBeGreaterThanOrEqual(2);
    for (const action of result.actions) {
      expect((action as any).type).toBe('SET_MIGHT_MODIFIER');
    }
  });
});

// ════════════════════════════════════════════════════════════════════
// DEBUFF_MIGHT
// ════════════════════════════════════════════════════════════════════

describe('DEBUFF_MIGHT', () => {
  it('debuffs a single target', () => {
    const setup = makeTestSetup({
      targetCards: [{ card: { mightModifier: 0 } }],
    });
    const targetId = Object.keys(setup.boardState.cards).find(k => k.startsWith('tgt-'))!;
    const ctx = makeCtx(setup, { selectedTargets: [targetId] });

    const effect: DebuffMightEffect = {
      type: 'DEBUFF_MIGHT',
      target: singleTargetSpec(),
      amount: 2,
      temporary: false,
      minimumMight: null,
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions[0]).toMatchObject({ modifier: -2 });
  });

  it('respects minimumMight cap', () => {
    const setup = makeTestSetup({
      targetCards: [{ card: { mightModifier: 0 } }],
    });
    const targetId = Object.keys(setup.boardState.cards).find(k => k.startsWith('tgt-'))!;
    const ctx = makeCtx(setup, { selectedTargets: [targetId] });

    // Target has 3 base might, debuff by 5, minimum 1
    const effect: DebuffMightEffect = {
      type: 'DEBUFF_MIGHT',
      target: singleTargetSpec(),
      amount: 5,
      temporary: false,
      minimumMight: 1,
    };

    const result = resolveEffect(effect, ctx);
    // 3 base + modifier + 0 gear = 1 minimum => modifier = 1 - 3 - 0 = -2
    expect(result.actions[0]).toMatchObject({ modifier: -2 });
  });

  it('stacks negative permanent modifiers', () => {
    const setup = makeTestSetup({
      targetCards: [{ card: { permanentMightModifier: -1 } }],
    });
    const targetId = Object.keys(setup.boardState.cards).find(k => k.startsWith('tgt-'))!;
    const ctx = makeCtx(setup, { selectedTargets: [targetId] });

    const effect: DebuffMightEffect = {
      type: 'DEBUFF_MIGHT',
      target: singleTargetSpec(),
      amount: 2,
      temporary: false,
      minimumMight: null,
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions[0]).toMatchObject({ modifier: -3 }); // -1 - 2
  });
});

// ════════════════════════════════════════════════════════════════════
// KILL
// ════════════════════════════════════════════════════════════════════

describe('KILL', () => {
  it('moves target to graveyard', () => {
    const setup = makeTestSetup({
      targetCards: [{ card: {} }],
    });
    const targetId = Object.keys(setup.boardState.cards).find(k => k.startsWith('tgt-'))!;
    const ctx = makeCtx(setup, { selectedTargets: [targetId] });

    const effect: KillEffect = {
      type: 'KILL',
      target: singleTargetSpec(),
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions).toHaveLength(1);
    expect(result.actions[0]).toMatchObject({
      type: 'MOVE_CARD',
      cardInstanceId: targetId,
      toZone: { zone: Zone.GRAVEYARD },
    });
  });

  it('kills multiple targets via AoE', () => {
    const setup = makeTestSetup({
      battlefieldId: 'bf_1',
      opponentCards: [
        { card: {} },
        { card: {} },
      ],
    });
    const ctx = makeCtx(setup);

    const effect: KillEffect = {
      type: 'KILL',
      target: aoeTargetSpec('ALL_ENEMY'),
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions).toHaveLength(2);
    for (const action of result.actions) {
      expect((action as any).type).toBe('MOVE_CARD');
      expect((action as any).toZone.zone).toBe(Zone.GRAVEYARD);
    }
  });
});

// ════════════════════════════════════════════════════════════════════
// STUN
// ════════════════════════════════════════════════════════════════════

describe('STUN', () => {
  it('adds STUNNED marker and taps the card', () => {
    const setup = makeTestSetup({
      targetCards: [{ card: {} }],
    });
    const targetId = Object.keys(setup.boardState.cards).find(k => k.startsWith('tgt-'))!;
    const ctx = makeCtx(setup, { selectedTargets: [targetId] });

    const effect: StunEffect = {
      type: 'STUN',
      target: singleTargetSpec(),
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions).toHaveLength(2);
    expect(result.actions[0]).toMatchObject({
      type: 'ADD_STATUS_MARKER',
      cardInstanceId: targetId,
      marker: 'STUNNED',
    });
    expect(result.actions[1]).toMatchObject({
      type: 'TAP_CARD',
      cardInstanceId: targetId,
    });
  });

  it('stuns multiple targets', () => {
    const setup = makeTestSetup({
      battlefieldId: 'bf_1',
      opponentCards: [{ card: {} }, { card: {} }],
    });
    const ctx = makeCtx(setup);

    const effect: StunEffect = {
      type: 'STUN',
      target: aoeTargetSpec('ALL_ENEMY'),
    };

    const result = resolveEffect(effect, ctx);
    // 2 targets * 2 actions each = 4
    expect(result.actions).toHaveLength(4);
  });
});

// ════════════════════════════════════════════════════════════════════
// DRAW
// ════════════════════════════════════════════════════════════════════

describe('DRAW', () => {
  it('draws for controller', () => {
    const setup = makeTestSetup();
    const ctx = makeCtx(setup);

    const effect: DrawEffect = {
      type: 'DRAW',
      count: 2,
      player: 'CONTROLLER',
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions).toHaveLength(1);
    expect(result.actions[0]).toMatchObject({
      type: 'DRAW_CARD',
      playerId: 'p1',
      count: 2,
    });
  });

  it('draws for opponent', () => {
    const setup = makeTestSetup();
    const ctx = makeCtx(setup);

    const effect: DrawEffect = {
      type: 'DRAW',
      count: 1,
      player: 'OPPONENT',
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions).toHaveLength(1);
    expect(result.actions[0]).toMatchObject({
      type: 'DRAW_CARD',
      playerId: 'p2',
      count: 1,
    });
  });

  it('draws for both players', () => {
    const setup = makeTestSetup();
    const ctx = makeCtx(setup);

    const effect: DrawEffect = {
      type: 'DRAW',
      count: 1,
      player: 'BOTH',
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions).toHaveLength(2);
    const playerIds = result.actions.map(a => (a as any).playerId);
    expect(playerIds).toContain('p1');
    expect(playerIds).toContain('p2');
  });

  it('handles dynamic draw count', () => {
    const setup = makeTestSetup();
    const ctx = makeCtx(setup);

    const effect: DrawEffect = {
      type: 'DRAW',
      count: { kind: 'FIXED', value: 3 },
      player: 'CONTROLLER',
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions[0]).toMatchObject({ count: 3 });
  });
});

// ════════════════════════════════════════════════════════════════════
// GRANT_KEYWORD / REMOVE_KEYWORD
// ════════════════════════════════════════════════════════════════════

describe('GRANT_KEYWORD', () => {
  it('adds a keyword to a target', () => {
    const setup = makeTestSetup({
      targetCards: [{ card: {} }],
    });
    const targetId = Object.keys(setup.boardState.cards).find(k => k.startsWith('tgt-'))!;
    const ctx = makeCtx(setup, { selectedTargets: [targetId] });

    const effect: GrantKeywordEffect = {
      type: 'GRANT_KEYWORD',
      target: singleTargetSpec(),
      keyword: 'TANK',
      value: null,
      temporary: false,
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions).toHaveLength(1);
    expect(result.actions[0]).toMatchObject({
      type: 'ADD_KEYWORD',
      cardInstanceId: targetId,
      keyword: 'TANK',
    });
  });

  it('adds keyword with numeric value', () => {
    const setup = makeTestSetup({
      targetCards: [{ card: {} }],
    });
    const targetId = Object.keys(setup.boardState.cards).find(k => k.startsWith('tgt-'))!;
    const ctx = makeCtx(setup, { selectedTargets: [targetId] });

    const effect: GrantKeywordEffect = {
      type: 'GRANT_KEYWORD',
      target: singleTargetSpec(),
      keyword: 'SHIELD',
      value: 3,
      temporary: false,
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions[0]).toMatchObject({
      keyword: 'SHIELD 3',
    });
  });
});

describe('REMOVE_KEYWORD', () => {
  it('removes a keyword from a target', () => {
    const setup = makeTestSetup({
      targetCards: [{ card: { keywords: ['TANK'] } }],
    });
    const targetId = Object.keys(setup.boardState.cards).find(k => k.startsWith('tgt-'))!;
    const ctx = makeCtx(setup, { selectedTargets: [targetId] });

    const effect: RemoveKeywordEffect = {
      type: 'REMOVE_KEYWORD',
      target: singleTargetSpec(),
      keyword: 'TANK',
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions).toHaveLength(1);
    expect(result.actions[0]).toMatchObject({
      type: 'REMOVE_KEYWORD',
      cardInstanceId: targetId,
      keyword: 'TANK',
    });
  });
});

// ════════════════════════════════════════════════════════════════════
// CREATE_UNIT_TOKEN
// ════════════════════════════════════════════════════════════════════

describe('CREATE_UNIT_TOKEN', () => {
  it('creates a token with correct definition id', () => {
    const setup = makeTestSetup({ battlefieldId: 'bf_1' });
    const ctx = makeCtx(setup);

    const effect: CreateUnitTokenEffect = {
      type: 'CREATE_UNIT_TOKEN',
      tokenName: 'Soldier',
      might: 2,
      keywords: [],
      destination: 'HERE',
      count: 1,
      enterReady: false,
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions).toHaveLength(1);
    expect(result.actions[0]).toMatchObject({
      type: 'CREATE_TOKEN',
      definitionId: 'token-soldier-2',
      playerId: 'p1',
    });
  });

  it('creates multiple tokens', () => {
    const setup = makeTestSetup({ battlefieldId: 'bf_1' });
    const ctx = makeCtx(setup);

    const effect: CreateUnitTokenEffect = {
      type: 'CREATE_UNIT_TOKEN',
      tokenName: 'Spirit',
      might: 1,
      keywords: [],
      destination: 'BASE',
      count: 3,
      enterReady: false,
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions).toHaveLength(3);
  });

  it('creates dynamic count of tokens', () => {
    const setup = makeTestSetup({ battlefieldId: 'bf_1' });
    const ctx = makeCtx(setup);

    const effect: CreateUnitTokenEffect = {
      type: 'CREATE_UNIT_TOKEN',
      tokenName: 'Copy',
      might: 1,
      keywords: [],
      destination: 'HERE',
      count: { kind: 'FIXED', value: 2 },
      enterReady: false,
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions).toHaveLength(2);
  });
});

// ════════════════════════════════════════════════════════════════════
// HEAL
// ════════════════════════════════════════════════════════════════════

describe('HEAL', () => {
  it('reduces damage on a target', () => {
    const setup = makeTestSetup({
      targetCards: [{ card: { damage: 4 } }],
    });
    const targetId = Object.keys(setup.boardState.cards).find(k => k.startsWith('tgt-'))!;
    const ctx = makeCtx(setup, { selectedTargets: [targetId] });

    const effect: HealEffect = {
      type: 'HEAL',
      target: singleTargetSpec(),
      amount: 2,
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions[0]).toMatchObject({
      type: 'SET_DAMAGE',
      cardInstanceId: targetId,
      damage: 2, // 4 - 2
    });
  });

  it('does not heal below 0', () => {
    const setup = makeTestSetup({
      targetCards: [{ card: { damage: 1 } }],
    });
    const targetId = Object.keys(setup.boardState.cards).find(k => k.startsWith('tgt-'))!;
    const ctx = makeCtx(setup, { selectedTargets: [targetId] });

    const effect: HealEffect = {
      type: 'HEAL',
      target: singleTargetSpec(),
      amount: 5,
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions[0]).toMatchObject({ damage: 0 });
  });

  it('full heal (amount 0) clears all damage', () => {
    const setup = makeTestSetup({
      targetCards: [{ card: { damage: 7 } }],
    });
    const targetId = Object.keys(setup.boardState.cards).find(k => k.startsWith('tgt-'))!;
    const ctx = makeCtx(setup, { selectedTargets: [targetId] });

    const effect: HealEffect = {
      type: 'HEAL',
      target: singleTargetSpec(),
      amount: 0,
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions[0]).toMatchObject({ damage: 0 });
  });

  it('skips undamaged targets', () => {
    const setup = makeTestSetup({
      targetCards: [{ card: { damage: 0 } }],
    });
    const targetId = Object.keys(setup.boardState.cards).find(k => k.startsWith('tgt-'))!;
    const ctx = makeCtx(setup, { selectedTargets: [targetId] });

    const effect: HealEffect = {
      type: 'HEAL',
      target: singleTargetSpec(),
      amount: 3,
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions).toHaveLength(0);
  });
});

// ════════════════════════════════════════════════════════════════════
// BOUNCE_HAND / RECALL_BASE
// ════════════════════════════════════════════════════════════════════

describe('BOUNCE_HAND', () => {
  it('moves target to hand', () => {
    const setup = makeTestSetup({
      targetCards: [{ card: {} }],
    });
    const targetId = Object.keys(setup.boardState.cards).find(k => k.startsWith('tgt-'))!;
    const ctx = makeCtx(setup, { selectedTargets: [targetId] });

    const effect: BounceHandEffect = {
      type: 'BOUNCE_HAND',
      target: singleTargetSpec(),
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions[0]).toMatchObject({
      type: 'MOVE_CARD',
      cardInstanceId: targetId,
      toZone: { zone: Zone.HAND },
    });
  });
});

describe('RECALL_BASE', () => {
  it('moves target to field (base)', () => {
    const setup = makeTestSetup({
      battlefieldId: 'bf_1',
      targetCards: [{ card: { battlefieldId: 'bf_1' } }],
    });
    const targetId = Object.keys(setup.boardState.cards).find(k => k.startsWith('tgt-'))!;
    const ctx = makeCtx(setup, { selectedTargets: [targetId] });

    const effect: RecallBaseEffect = {
      type: 'RECALL_BASE',
      target: singleTargetSpec(),
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions[0]).toMatchObject({
      type: 'MOVE_CARD',
      cardInstanceId: targetId,
      toZone: { zone: Zone.FIELD },
    });
  });
});

// ════════════════════════════════════════════════════════════════════
// READY / EXHAUST
// ════════════════════════════════════════════════════════════════════

describe('READY', () => {
  it('untaps a card', () => {
    const setup = makeTestSetup({
      targetCards: [{ card: { status: CardStatus.EXHAUSTED } }],
    });
    const targetId = Object.keys(setup.boardState.cards).find(k => k.startsWith('tgt-'))!;
    const ctx = makeCtx(setup, { selectedTargets: [targetId] });

    const effect: ReadyEffect = {
      type: 'READY',
      target: singleTargetSpec(),
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions[0]).toMatchObject({
      type: 'UNTAP_CARD',
      cardInstanceId: targetId,
    });
  });
});

describe('EXHAUST', () => {
  it('taps a card', () => {
    const setup = makeTestSetup({
      targetCards: [{ card: {} }],
    });
    const targetId = Object.keys(setup.boardState.cards).find(k => k.startsWith('tgt-'))!;
    const ctx = makeCtx(setup, { selectedTargets: [targetId] });

    const effect: ExhaustEffect = {
      type: 'EXHAUST',
      target: singleTargetSpec(),
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions[0]).toMatchObject({
      type: 'TAP_CARD',
      cardInstanceId: targetId,
    });
  });

  it('exhausts multiple targets', () => {
    const setup = makeTestSetup({
      battlefieldId: 'bf_1',
      opponentCards: [{ card: {} }, { card: {} }],
    });
    const ctx = makeCtx(setup);

    const effect: ExhaustEffect = {
      type: 'EXHAUST',
      target: aoeTargetSpec('ALL_ENEMY'),
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions).toHaveLength(2);
  });
});

// ════════════════════════════════════════════════════════════════════
// READY_RUNE / CHANNEL_RUNE
// ════════════════════════════════════════════════════════════════════

describe('CHANNEL_RUNE', () => {
  it('produces DRAW_RUNE action', () => {
    const setup = makeTestSetup();
    const ctx = makeCtx(setup);

    const effect: ChannelRuneEffect = {
      type: 'CHANNEL_RUNE',
      count: 2,
      exhausted: true,
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions).toHaveLength(1);
    expect(result.actions[0]).toMatchObject({
      type: 'DRAW_RUNE',
      playerId: 'p1',
      count: 2,
    });
  });
});

describe('READY_RUNE', () => {
  it('untaps exhausted runes', () => {
    const runeId1 = `rune-${idCounter++}`;
    const runeId2 = `rune-${idCounter++}`;
    const runeDefId = `rune-def-${idCounter++}`;

    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(runeDefId, makeCardDef({ id: runeDefId }));

    const cards: Record<string, ResolverCardInstance> = {};
    cards[runeId1] = makeResolverCard({
      instanceId: runeId1,
      definitionId: runeDefId,
      ownerId: 'p1',
      status: CardStatus.EXHAUSTED,
      zone: Zone.FIELD,
    });
    cards[runeId2] = makeResolverCard({
      instanceId: runeId2,
      definitionId: runeDefId,
      ownerId: 'p1',
      status: CardStatus.EXHAUSTED,
      zone: Zone.FIELD,
    });

    const boardState: ResolverBoardState = {
      players: [
        makePlayer('p1', { runePool: [runeId1, runeId2] }),
        makePlayer('p2'),
      ],
      cards,
      battlefields: [],
      showdown: null,
    };

    const ctx = createEffectContext(boardState, cardDefs, runeId1, 'p1');

    const effect: ReadyRuneEffect = {
      type: 'READY_RUNE',
      count: 1,
      upTo: false,
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions).toHaveLength(1);
    expect(result.actions[0]).toMatchObject({
      type: 'UNTAP_CARD',
    });
  });

  it('ready rune limited by available exhausted runes', () => {
    const runeId = `rune-${idCounter++}`;
    const runeDefId = `rune-def-${idCounter++}`;

    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(runeDefId, makeCardDef({ id: runeDefId }));

    const cards: Record<string, ResolverCardInstance> = {};
    cards[runeId] = makeResolverCard({
      instanceId: runeId,
      definitionId: runeDefId,
      ownerId: 'p1',
      status: CardStatus.EXHAUSTED,
      zone: Zone.FIELD,
    });

    const boardState: ResolverBoardState = {
      players: [
        makePlayer('p1', { runePool: [runeId] }),
        makePlayer('p2'),
      ],
      cards,
      battlefields: [],
      showdown: null,
    };

    const ctx = createEffectContext(boardState, cardDefs, runeId, 'p1');

    const effect: ReadyRuneEffect = {
      type: 'READY_RUNE',
      count: 5,
      upTo: false,
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions).toHaveLength(1); // only 1 available
  });
});

// ════════════════════════════════════════════════════════════════════
// GAIN_XP
// ════════════════════════════════════════════════════════════════════

describe('GAIN_XP', () => {
  it('returns SET_COUNTER action to increment XP', () => {
    const setup = makeTestSetup();
    const ctx = makeCtx(setup);

    const effect = { type: 'GAIN_XP' as const, amount: 1 };
    const result = resolveEffect(effect, ctx);
    expect(result.actions).toHaveLength(1);
    expect(result.actions[0]!.type).toBe('SET_COUNTER');
  });
});

// ════════════════════════════════════════════════════════════════════
// SCORE
// ════════════════════════════════════════════════════════════════════

describe('SCORE', () => {
  it('increments controller score', () => {
    const setup = makeTestSetup();
    const ctx = makeCtx(setup);

    const effect: ScoreEffect = {
      type: 'SCORE',
      amount: 1,
      player: 'CONTROLLER',
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions).toHaveLength(1);
    expect(result.actions[0]).toMatchObject({
      type: 'SET_SCORE',
      targetPlayerId: 'p1',
      score: 1,
    });
  });

  it('increments opponent score', () => {
    const setup = makeTestSetup();
    const ctx = makeCtx(setup);

    const effect: ScoreEffect = {
      type: 'SCORE',
      amount: 2,
      player: 'OPPONENT',
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions[0]).toMatchObject({
      type: 'SET_SCORE',
      targetPlayerId: 'p2',
      score: 2,
    });
  });

  it('stacks with existing score', () => {
    const setup = makeTestSetup({
      player1Overrides: { score: 3 },
    });
    const ctx = makeCtx(setup);

    const effect: ScoreEffect = {
      type: 'SCORE',
      amount: 2,
      player: 'CONTROLLER',
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions[0]).toMatchObject({
      score: 5,
    });
  });
});

// ════════════════════════════════════════════════════════════════════
// CONDITIONAL
// ════════════════════════════════════════════════════════════════════

describe('CONDITIONAL', () => {
  it('applies then-branch when condition is true', () => {
    const setup = makeTestSetup();
    const ctx = makeCtx(setup, { additionalCostPaid: true });

    const effect: ConditionalEffect = {
      type: 'CONDITIONAL',
      condition: { kind: 'PAID_ADDITIONAL_COST' },
      then: [{
        type: 'DRAW',
        count: 2,
        player: 'CONTROLLER',
      } as DrawEffect],
      else: null,
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions).toHaveLength(1);
    expect(result.actions[0]).toMatchObject({ type: 'DRAW_CARD', count: 2 });
  });

  it('applies else-branch when condition is false', () => {
    const setup = makeTestSetup();
    const ctx = makeCtx(setup, { additionalCostPaid: false });

    const effect: ConditionalEffect = {
      type: 'CONDITIONAL',
      condition: { kind: 'PAID_ADDITIONAL_COST' },
      then: [{
        type: 'DRAW',
        count: 2,
        player: 'CONTROLLER',
      } as DrawEffect],
      else: [{
        type: 'DRAW',
        count: 1,
        player: 'CONTROLLER',
      } as DrawEffect],
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions).toHaveLength(1);
    expect(result.actions[0]).toMatchObject({ type: 'DRAW_CARD', count: 1 });
  });

  it('returns empty when condition false and no else', () => {
    const setup = makeTestSetup();
    const ctx = makeCtx(setup, { additionalCostPaid: false });

    const effect: ConditionalEffect = {
      type: 'CONDITIONAL',
      condition: { kind: 'PAID_ADDITIONAL_COST' },
      then: [{ type: 'DRAW', count: 1, player: 'CONTROLLER' } as DrawEffect],
      else: null,
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions).toHaveLength(0);
  });

  it('evaluates Legion condition (played card this turn)', () => {
    const setup = makeTestSetup();
    const ctx = makeCtx(setup, { cardsPlayedThisTurn: 1 });

    const effect: ConditionalEffect = {
      type: 'CONDITIONAL',
      condition: { kind: 'PLAYED_CARD_THIS_TURN' },
      then: [{ type: 'DRAW', count: 1, player: 'CONTROLLER' } as DrawEffect],
      else: null,
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions).toHaveLength(1);
  });

  it('Legion condition false when no cards played', () => {
    const setup = makeTestSetup();
    const ctx = makeCtx(setup, { cardsPlayedThisTurn: 0 });

    const effect: ConditionalEffect = {
      type: 'CONDITIONAL',
      condition: { kind: 'PLAYED_CARD_THIS_TURN' },
      then: [{ type: 'DRAW', count: 1, player: 'CONTROLLER' } as DrawEffect],
      else: null,
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions).toHaveLength(0);
  });

  it('evaluates XP_GTE condition', () => {
    const setup = makeTestSetup();
    const ctx = makeCtx(setup, { xp: 5 });

    const effect: ConditionalEffect = {
      type: 'CONDITIONAL',
      condition: { kind: 'XP_GTE', threshold: 3 },
      then: [{ type: 'DRAW', count: 1, player: 'CONTROLLER' } as DrawEffect],
      else: null,
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions).toHaveLength(1);
  });

  it('evaluates IS_MIGHTY condition', () => {
    const setup = makeTestSetup({
      sourceCard: { mightModifier: 2 },
      sourceDef: { might: 3 },
    });
    // 3 + 2 = 5 >= 5, IS_MIGHTY is true
    const ctx = makeCtx(setup);

    const effect: ConditionalEffect = {
      type: 'CONDITIONAL',
      condition: { kind: 'IS_MIGHTY' },
      then: [{ type: 'DRAW', count: 1, player: 'CONTROLLER' } as DrawEffect],
      else: null,
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions).toHaveLength(1);
  });

  it('IS_MIGHTY false when might < 5', () => {
    const setup = makeTestSetup({
      sourceCard: { mightModifier: 0 },
      sourceDef: { might: 3 },
    });
    const ctx = makeCtx(setup);

    const effect: ConditionalEffect = {
      type: 'CONDITIONAL',
      condition: { kind: 'IS_MIGHTY' },
      then: [{ type: 'DRAW', count: 1, player: 'CONTROLLER' } as DrawEffect],
      else: null,
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions).toHaveLength(0);
  });
});

// ════════════════════════════════════════════════════════════════════
// SEQUENCE
// ════════════════════════════════════════════════════════════════════

describe('SEQUENCE', () => {
  it('applies effects in order', () => {
    const setup = makeTestSetup();
    const ctx = makeCtx(setup);

    const effect: SequenceEffect = {
      type: 'SEQUENCE',
      steps: [
        { type: 'DRAW', count: 1, player: 'CONTROLLER' } as DrawEffect,
        { type: 'DRAW', count: 2, player: 'CONTROLLER' } as DrawEffect,
      ],
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions).toHaveLength(2);
    expect(result.actions[0]).toMatchObject({ count: 1 });
    expect(result.actions[1]).toMatchObject({ count: 2 });
  });

  it('merges actions from all steps', () => {
    const setup = makeTestSetup();
    const ctx = makeCtx(setup);

    const effect: SequenceEffect = {
      type: 'SEQUENCE',
      steps: [
        { type: 'DRAW', count: 1, player: 'CONTROLLER' } as DrawEffect,
        { type: 'SCORE', amount: 1, player: 'CONTROLLER' } as ScoreEffect,
      ],
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions).toHaveLength(2);
    expect(result.actions[0]).toMatchObject({ type: 'DRAW_CARD' });
    expect(result.actions[1]).toMatchObject({ type: 'SET_SCORE' });
  });

  it('handles empty sequence', () => {
    const setup = makeTestSetup();
    const ctx = makeCtx(setup);

    const effect: SequenceEffect = {
      type: 'SEQUENCE',
      steps: [],
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions).toHaveLength(0);
  });
});

// ════════════════════════════════════════════════════════════════════
// REPEAT
// ════════════════════════════════════════════════════════════════════

describe('REPEAT', () => {
  it('applies effects N times', () => {
    const setup = makeTestSetup();
    const ctx = makeCtx(setup);

    const effect: RepeatEffect = {
      type: 'REPEAT',
      count: { kind: 'FIXED', value: 3 },
      effects: [
        { type: 'DRAW', count: 1, player: 'CONTROLLER' } as DrawEffect,
      ],
      payToRepeat: false,
      repeatCost: null,
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions).toHaveLength(3);
    for (const action of result.actions) {
      expect((action as any).type).toBe('DRAW_CARD');
    }
  });

  it('applies 0 times produces no actions', () => {
    const setup = makeTestSetup();
    const ctx = makeCtx(setup);

    const effect: RepeatEffect = {
      type: 'REPEAT',
      count: { kind: 'FIXED', value: 0 },
      effects: [
        { type: 'DRAW', count: 1, player: 'CONTROLLER' } as DrawEffect,
      ],
      payToRepeat: false,
      repeatCost: null,
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions).toHaveLength(0);
  });

  it('repeats multiple effects per iteration', () => {
    const setup = makeTestSetup();
    const ctx = makeCtx(setup);

    const effect: RepeatEffect = {
      type: 'REPEAT',
      count: { kind: 'FIXED', value: 2 },
      effects: [
        { type: 'DRAW', count: 1, player: 'CONTROLLER' } as DrawEffect,
        { type: 'SCORE', amount: 1, player: 'CONTROLLER' } as ScoreEffect,
      ],
      payToRepeat: false,
      repeatCost: null,
    };

    const result = resolveEffect(effect, ctx);
    // 2 iterations * 2 effects = 4 actions
    expect(result.actions).toHaveLength(4);
  });
});

// ════════════════════════════════════════════════════════════════════
// Condition evaluation (via CONDITIONAL)
// ════════════════════════════════════════════════════════════════════

describe('Condition evaluation', () => {
  it('NOT condition negates inner', () => {
    const setup = makeTestSetup();
    const ctx = makeCtx(setup, { additionalCostPaid: false });

    const effect: ConditionalEffect = {
      type: 'CONDITIONAL',
      condition: { kind: 'NOT', inner: { kind: 'PAID_ADDITIONAL_COST' } },
      then: [{ type: 'DRAW', count: 1, player: 'CONTROLLER' } as DrawEffect],
      else: null,
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions).toHaveLength(1); // NOT false = true
  });

  it('AND condition requires all true', () => {
    const setup = makeTestSetup();
    const ctx = makeCtx(setup, { additionalCostPaid: true, xp: 5 });

    const effect: ConditionalEffect = {
      type: 'CONDITIONAL',
      condition: {
        kind: 'AND',
        conditions: [
          { kind: 'PAID_ADDITIONAL_COST' },
          { kind: 'XP_GTE', threshold: 3 },
        ],
      },
      then: [{ type: 'DRAW', count: 1, player: 'CONTROLLER' } as DrawEffect],
      else: null,
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions).toHaveLength(1);
  });

  it('AND condition fails if one is false', () => {
    const setup = makeTestSetup();
    const ctx = makeCtx(setup, { additionalCostPaid: true, xp: 1 });

    const effect: ConditionalEffect = {
      type: 'CONDITIONAL',
      condition: {
        kind: 'AND',
        conditions: [
          { kind: 'PAID_ADDITIONAL_COST' },
          { kind: 'XP_GTE', threshold: 3 },
        ],
      },
      then: [{ type: 'DRAW', count: 1, player: 'CONTROLLER' } as DrawEffect],
      else: null,
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions).toHaveLength(0);
  });

  it('OR condition passes if one is true', () => {
    const setup = makeTestSetup();
    const ctx = makeCtx(setup, { additionalCostPaid: false, xp: 5 });

    const effect: ConditionalEffect = {
      type: 'CONDITIONAL',
      condition: {
        kind: 'OR',
        conditions: [
          { kind: 'PAID_ADDITIONAL_COST' },
          { kind: 'XP_GTE', threshold: 3 },
        ],
      },
      then: [{ type: 'DRAW', count: 1, player: 'CONTROLLER' } as DrawEffect],
      else: null,
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions).toHaveLength(1);
  });

  it('IS_STUNNED checks source status markers', () => {
    const setup = makeTestSetup({
      sourceCard: { statusMarkers: ['STUNNED'] },
    });
    const ctx = makeCtx(setup);

    const effect: ConditionalEffect = {
      type: 'CONDITIONAL',
      condition: { kind: 'IS_STUNNED' },
      then: [{ type: 'DRAW', count: 1, player: 'CONTROLLER' } as DrawEffect],
      else: null,
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions).toHaveLength(1);
  });

  it('IS_BUFFED checks positive mightModifier', () => {
    const setup = makeTestSetup({
      sourceCard: { mightModifier: 2 },
    });
    const ctx = makeCtx(setup);

    const effect: ConditionalEffect = {
      type: 'CONDITIONAL',
      condition: { kind: 'IS_BUFFED' },
      then: [{ type: 'DRAW', count: 1, player: 'CONTROLLER' } as DrawEffect],
      else: null,
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions).toHaveLength(1);
  });

  it('IS_BUFFED false for zero modifier', () => {
    const setup = makeTestSetup({
      sourceCard: { mightModifier: 0 },
    });
    const ctx = makeCtx(setup);

    const effect: ConditionalEffect = {
      type: 'CONDITIONAL',
      condition: { kind: 'IS_BUFFED' },
      then: [{ type: 'DRAW', count: 1, player: 'CONTROLLER' } as DrawEffect],
      else: null,
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions).toHaveLength(0);
  });

  it('COMPARE condition evaluates scaling expressions', () => {
    const setup = makeTestSetup({
      player1Overrides: { score: 5 },
      player2Overrides: { score: 3 },
    });
    const ctx = makeCtx(setup);

    const effect: ConditionalEffect = {
      type: 'CONDITIONAL',
      condition: {
        kind: 'COMPARE',
        left: { kind: 'STAT', stat: 'SCORE', source: 'CONTROLLER' },
        op: 'GT',
        right: { kind: 'STAT', stat: 'SCORE', source: 'OPPONENT' },
      },
      then: [{ type: 'DRAW', count: 1, player: 'CONTROLLER' } as DrawEffect],
      else: null,
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions).toHaveLength(1);
  });

  it('HAS_KEYWORD checks source keywords', () => {
    const setup = makeTestSetup({
      sourceCard: { keywords: ['TANK'] },
    });
    const ctx = makeCtx(setup);

    const effect: ConditionalEffect = {
      type: 'CONDITIONAL',
      condition: { kind: 'HAS_KEYWORD', keyword: 'TANK' },
      then: [{ type: 'DRAW', count: 1, player: 'CONTROLLER' } as DrawEffect],
      else: null,
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions).toHaveLength(1);
  });

  it('HAS_EQUIPMENT_ATTACHED checks attachments', () => {
    const setup = makeTestSetup({
      sourceCard: { attachments: ['gear-1'] },
    });
    const ctx = makeCtx(setup);

    const effect: ConditionalEffect = {
      type: 'CONDITIONAL',
      condition: { kind: 'HAS_EQUIPMENT_ATTACHED' },
      then: [{ type: 'DRAW', count: 1, player: 'CONTROLLER' } as DrawEffect],
      else: null,
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions).toHaveLength(1);
  });
});

// ════════════════════════════════════════════════════════════════════
// MANUAL fallback
// ════════════════════════════════════════════════════════════════════

describe('MANUAL', () => {
  it('returns log message describing the manual effect', () => {
    const setup = makeTestSetup();
    const ctx = makeCtx(setup);

    const effect = { type: 'MANUAL' as const, description: 'Do something custom' };
    const result = resolveEffect(effect, ctx);
    expect(result.actions).toHaveLength(0);
    expect(result.log).toHaveLength(1);
    expect(result.log[0]).toContain('Do something custom');
  });
});
