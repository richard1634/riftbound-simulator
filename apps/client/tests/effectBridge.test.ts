import { describe, it, expect } from 'vitest';
import { Zone, CardStatus, Domain, CardType, Rarity } from '@riftbound/engine';
import type { CardDefinition, StructuredAbility } from '@riftbound/engine';
import type { BoardState, FreePlayCardInstance, FreePlayBattlefieldState } from '@riftbound/shared';
import { resolveCardEffects, hasStructuredAbilities, hasAnyStructuredAbilities } from '../src/data/effectBridge.js';

// ── Helpers ──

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

function makeCard(overrides: Partial<FreePlayCardInstance> & {
  instanceId: string;
  definitionId: string;
  ownerId: string;
}): FreePlayCardInstance {
  return {
    zone: Zone.FIELD,
    status: CardStatus.READY,
    battlefieldId: null,
    faceDown: false,
    revealedTo: [],
    attachedTo: null,
    attachments: [],
    mightModifier: 0,
    permanentMightModifier: 0,
    gearMightBonus: 0,
    damage: 0,
    keywords: [],
    gearKeywords: [],
    statusMarkers: [],
    counters: {},
    ...overrides,
  };
}

function makeAbility(overrides: Partial<StructuredAbility> & {
  trigger: StructuredAbility['trigger'];
}): StructuredAbility {
  return {
    id: 'test-ability',
    cost: null,
    condition: null,
    effects: [],
    text: 'test',
    ...overrides,
  };
}

let idCounter = 1000;

function makeBoardState(opts?: {
  sourceAbilities?: StructuredAbility[];
  sourceMight?: number;
  sourceMightModifier?: number;
  sourceBattlefieldId?: string | null;
  sourceKeywords?: string[];
  sourceStatusMarkers?: string[];
}): { boardState: BoardState; cardDefs: Map<string, CardDefinition>; sourceCardId: string } {
  const sourceCardId = `src-${idCounter++}`;
  const legendP1 = `legend-p1-${idCounter++}`;
  const champP1 = `champ-p1-${idCounter++}`;
  const legendP2 = `legend-p2-${idCounter++}`;
  const champP2 = `champ-p2-${idCounter++}`;

  const cardDefs = new Map<string, CardDefinition>();
  cardDefs.set('src-def', makeCardDef({
    id: 'src-def',
    might: opts?.sourceMight ?? 3,
    structuredAbilities: opts?.sourceAbilities ?? [],
  }));
  cardDefs.set('placeholder', makeCardDef({ id: 'placeholder', might: null }));

  const bfId = opts?.sourceBattlefieldId ?? 'bf-1';

  const cards: Record<string, FreePlayCardInstance> = {
    [sourceCardId]: makeCard({
      instanceId: sourceCardId,
      definitionId: 'src-def',
      ownerId: 'p1',
      battlefieldId: bfId,
      mightModifier: opts?.sourceMightModifier ?? 0,
      keywords: opts?.sourceKeywords ?? [],
      statusMarkers: opts?.sourceStatusMarkers ?? [],
    }),
    [legendP1]: makeCard({ instanceId: legendP1, definitionId: 'placeholder', ownerId: 'p1' }),
    [champP1]: makeCard({ instanceId: champP1, definitionId: 'placeholder', ownerId: 'p1' }),
    [legendP2]: makeCard({ instanceId: legendP2, definitionId: 'placeholder', ownerId: 'p2' }),
    [champP2]: makeCard({ instanceId: champP2, definitionId: 'placeholder', ownerId: 'p2' }),
  };

  const battlefields: FreePlayBattlefieldState[] = [
    { id: 'bf-1', definitionId: 'bf-def-1', controlledBy: null, units: [sourceCardId] },
  ];

  const boardState: BoardState = {
    id: 'test-game',
    roomCode: 'TEST',
    players: [
      {
        id: 'p1', name: 'Alice', score: 0,
        legendDefinitionId: 'placeholder', championDefinitionId: 'placeholder',
        domains: [Domain.FURY, Domain.MIND] as [Domain, Domain],
        legendInstanceId: legendP1, championInstanceId: champP1,
        deck: [], hand: [], runeDeck: [], runePool: [],
        field: [sourceCardId], base: [], graveyard: [],
      },
      {
        id: 'p2', name: 'Bob', score: 0,
        legendDefinitionId: 'placeholder', championDefinitionId: 'placeholder',
        domains: [Domain.CALM, Domain.BODY] as [Domain, Domain],
        legendInstanceId: legendP2, championInstanceId: champP2,
        deck: [], hand: [], runeDeck: [], runePool: [],
        field: [], base: [], graveyard: [],
      },
    ],
    cards,
    battlefields,
    chain: [],
    log: [],
    actionHistory: [],
    nextInstanceId: idCounter,
    activePlayerIndex: 0,
    priorityPlayerIndex: 0,
    turnNumber: 1,
    phase: 'PLAYING',
    showdown: null,
    retreat: null,
    gameStarted: true,
    mulligansComplete: [true, true],
    battlefieldsChosen: [true, true],
  };

  return { boardState, cardDefs, sourceCardId };
}

// ════════════════════════════════════════════════════════════════
// 1. resolveCardEffects
// ════════════════════════════════════════════════════════════════

describe('resolveCardEffects', () => {
  it('returns empty result when card has no structured abilities', () => {
    const { boardState, cardDefs, sourceCardId } = makeBoardState({ sourceAbilities: [] });
    const result = resolveCardEffects({
      boardState, cardDefs, sourceCardId, sourceOwnerId: 'p1', triggerKind: 'ETB',
    });
    expect(result.actions).toHaveLength(0);
    expect(result.resolvedAbilities).toHaveLength(0);
  });

  it('returns empty result when card not found', () => {
    const { boardState, cardDefs } = makeBoardState();
    const result = resolveCardEffects({
      boardState, cardDefs, sourceCardId: 'nonexistent', sourceOwnerId: 'p1', triggerKind: 'ETB',
    });
    expect(result.actions).toHaveLength(0);
  });

  it('ETB trigger produces DRAW_CARD action', () => {
    const ability = makeAbility({
      trigger: { kind: 'ETB' },
      effects: [{ type: 'DRAW', count: 2, player: 'CONTROLLER' }],
    });
    const { boardState, cardDefs, sourceCardId } = makeBoardState({ sourceAbilities: [ability] });
    const result = resolveCardEffects({
      boardState, cardDefs, sourceCardId, sourceOwnerId: 'p1', triggerKind: 'ETB',
    });
    expect(result.actions.length).toBeGreaterThan(0);
    expect(result.actions[0]).toMatchObject({ type: 'DRAW_CARD', playerId: 'p1', count: 2 });
    expect(result.resolvedAbilities).toHaveLength(1);
  });

  it('does not fire abilities for unmatched trigger', () => {
    const ability = makeAbility({
      trigger: { kind: 'ETB' },
      effects: [{ type: 'DRAW', count: 1, player: 'CONTROLLER' }],
    });
    const { boardState, cardDefs, sourceCardId } = makeBoardState({ sourceAbilities: [ability] });
    const result = resolveCardEffects({
      boardState, cardDefs, sourceCardId, sourceOwnerId: 'p1', triggerKind: 'ON_ATTACK',
    });
    expect(result.actions).toHaveLength(0);
    expect(result.resolvedAbilities).toHaveLength(0);
  });

  it('ON_CONQUER trigger with condition only fires when condition met', () => {
    const ability = makeAbility({
      trigger: { kind: 'ON_CONQUER' },
      condition: { kind: 'IS_MIGHTY' },
      effects: [{ type: 'DRAW', count: 1, player: 'CONTROLLER' }],
    });

    // Might = 5 → condition met
    const setup1 = makeBoardState({ sourceAbilities: [ability], sourceMight: 5 });
    const result1 = resolveCardEffects({
      boardState: setup1.boardState, cardDefs: setup1.cardDefs,
      sourceCardId: setup1.sourceCardId, sourceOwnerId: 'p1', triggerKind: 'ON_CONQUER',
    });
    expect(result1.actions.length).toBeGreaterThan(0);

    // Might = 2 → condition not met
    const setup2 = makeBoardState({ sourceAbilities: [ability], sourceMight: 2 });
    const result2 = resolveCardEffects({
      boardState: setup2.boardState, cardDefs: setup2.cardDefs,
      sourceCardId: setup2.sourceCardId, sourceOwnerId: 'p1', triggerKind: 'ON_CONQUER',
    });
    expect(result2.actions).toHaveLength(0);
  });

  it('BUFF_MIGHT (permanent) produces SET_PERMANENT_MIGHT_MODIFIER action', () => {
    const ability = makeAbility({
      trigger: { kind: 'ETB' },
      effects: [{
        type: 'BUFF_MIGHT',
        target: { targetType: 'SELF', location: 'ANY', count: 0, upTo: false, scope: 'SELF', filters: [] },
        amount: 3,
        temporary: false,
      }],
    });
    const { boardState, cardDefs, sourceCardId } = makeBoardState({ sourceAbilities: [ability] });
    const result = resolveCardEffects({
      boardState, cardDefs, sourceCardId, sourceOwnerId: 'p1', triggerKind: 'ETB',
    });
    expect(result.actions).toHaveLength(1);
    expect(result.actions[0]).toMatchObject({ type: 'SET_PERMANENT_MIGHT_MODIFIER', modifier: 3 });
  });

  it('BUFF_MIGHT (temporary) produces SET_MIGHT_MODIFIER action', () => {
    const ability = makeAbility({
      trigger: { kind: 'ETB' },
      effects: [{
        type: 'BUFF_MIGHT',
        target: { targetType: 'SELF', location: 'ANY', count: 0, upTo: false, scope: 'SELF', filters: [] },
        amount: 2,
        temporary: true,
      }],
    });
    const { boardState, cardDefs, sourceCardId } = makeBoardState({ sourceAbilities: [ability] });
    const result = resolveCardEffects({
      boardState, cardDefs, sourceCardId, sourceOwnerId: 'p1', triggerKind: 'ETB',
    });
    expect(result.actions).toHaveLength(1);
    expect(result.actions[0]).toMatchObject({ type: 'SET_MIGHT_MODIFIER', modifier: 2 });
  });

  it('STUN produces ADD_STATUS_MARKER and TAP_CARD actions', () => {
    const ability = makeAbility({
      trigger: { kind: 'ETB' },
      effects: [{
        type: 'STUN',
        target: { targetType: 'SELF', location: 'ANY', count: 0, upTo: false, scope: 'SELF', filters: [] },
      }],
    });
    const { boardState, cardDefs, sourceCardId } = makeBoardState({ sourceAbilities: [ability] });
    const result = resolveCardEffects({
      boardState, cardDefs, sourceCardId, sourceOwnerId: 'p1', triggerKind: 'ETB',
    });
    expect(result.actions).toHaveLength(2);
    expect(result.actions[0]).toMatchObject({ type: 'ADD_STATUS_MARKER', marker: 'STUNNED' });
    expect(result.actions[1]).toMatchObject({ type: 'TAP_CARD' });
  });

  it('KILL produces MOVE_CARD to GRAVEYARD', () => {
    const ability = makeAbility({
      trigger: { kind: 'ETB' },
      effects: [{
        type: 'KILL',
        target: { targetType: 'SELF', location: 'ANY', count: 0, upTo: false, scope: 'SELF', filters: [] },
      }],
    });
    const { boardState, cardDefs, sourceCardId } = makeBoardState({ sourceAbilities: [ability] });
    const result = resolveCardEffects({
      boardState, cardDefs, sourceCardId, sourceOwnerId: 'p1', triggerKind: 'ETB',
    });
    expect(result.actions).toHaveLength(1);
    expect(result.actions[0]).toMatchObject({ type: 'MOVE_CARD' });
  });

  it('SCORE produces SET_SCORE action', () => {
    const ability = makeAbility({
      trigger: { kind: 'ON_CONQUER' },
      effects: [{ type: 'SCORE', amount: 1, player: 'CONTROLLER' }],
    });
    const { boardState, cardDefs, sourceCardId } = makeBoardState({ sourceAbilities: [ability] });
    const result = resolveCardEffects({
      boardState, cardDefs, sourceCardId, sourceOwnerId: 'p1', triggerKind: 'ON_CONQUER',
    });
    expect(result.actions).toHaveLength(1);
    expect(result.actions[0]).toMatchObject({ type: 'SET_SCORE', score: 1 });
  });

  it('multiple abilities matching same trigger all resolve', () => {
    const ability1 = makeAbility({
      id: 'etb-1',
      trigger: { kind: 'ETB' },
      effects: [{ type: 'DRAW', count: 1, player: 'CONTROLLER' }],
    });
    const ability2 = makeAbility({
      id: 'etb-2',
      trigger: { kind: 'ETB' },
      effects: [{ type: 'DRAW', count: 2, player: 'CONTROLLER' }],
    });
    const { boardState, cardDefs, sourceCardId } = makeBoardState({ sourceAbilities: [ability1, ability2] });
    const result = resolveCardEffects({
      boardState, cardDefs, sourceCardId, sourceOwnerId: 'p1', triggerKind: 'ETB',
    });
    expect(result.resolvedAbilities).toHaveLength(2);
    expect(result.actions).toHaveLength(2);
  });

  it('PREDICT effect resolves without error', () => {
    const ability = makeAbility({
      trigger: { kind: 'ETB' },
      effects: [{ type: 'PREDICT' }],
    });
    const { boardState, cardDefs, sourceCardId } = makeBoardState({ sourceAbilities: [ability] });
    const result = resolveCardEffects({
      boardState, cardDefs, sourceCardId, sourceOwnerId: 'p1', triggerKind: 'ETB',
    });
    // PREDICT is UI-driven, returns empty
    expect(result.needsTargets).toBe(false);
  });

  it('VISION effect resolves without error', () => {
    const ability = makeAbility({
      trigger: { kind: 'ETB' },
      effects: [{ type: 'VISION' }],
    });
    const { boardState, cardDefs, sourceCardId } = makeBoardState({ sourceAbilities: [ability] });
    const result = resolveCardEffects({
      boardState, cardDefs, sourceCardId, sourceOwnerId: 'p1', triggerKind: 'ETB',
    });
    expect(result.needsTargets).toBe(false);
  });

  it('DISCARD effect resolves without error', () => {
    const ability = makeAbility({
      trigger: { kind: 'ETB' },
      effects: [{ type: 'DISCARD', count: 1, player: 'CONTROLLER', chooser: 'CONTROLLER' }],
    });
    const { boardState, cardDefs, sourceCardId } = makeBoardState({ sourceAbilities: [ability] });
    const result = resolveCardEffects({
      boardState, cardDefs, sourceCardId, sourceOwnerId: 'p1', triggerKind: 'ETB',
    });
    expect(result.log.length).toBeGreaterThan(0);
  });

  it('CREATE_UNIT_TOKEN produces CREATE_TOKEN action', () => {
    const ability = makeAbility({
      trigger: { kind: 'ETB' },
      effects: [{
        type: 'CREATE_UNIT_TOKEN',
        tokenName: 'Recruit',
        might: 1,
        keywords: [],
        destination: 'BASE',
        count: 1,
        enterReady: true,
      }],
    });
    const { boardState, cardDefs, sourceCardId } = makeBoardState({ sourceAbilities: [ability] });
    const result = resolveCardEffects({
      boardState, cardDefs, sourceCardId, sourceOwnerId: 'p1', triggerKind: 'ETB',
    });
    expect(result.actions).toHaveLength(1);
    expect(result.actions[0]).toMatchObject({
      type: 'CREATE_TOKEN',
      playerId: 'p1',
      definitionId: 'token-recruit-1',
    });
  });

  it('passes battlefieldId through correctly', () => {
    const ability = makeAbility({
      trigger: { kind: 'ETB' },
      effects: [{
        type: 'CREATE_UNIT_TOKEN',
        tokenName: 'Recruit',
        might: 1,
        keywords: [],
        destination: 'HERE',
        count: 1,
        enterReady: true,
      }],
    });
    const { boardState, cardDefs, sourceCardId } = makeBoardState({
      sourceAbilities: [ability],
      sourceBattlefieldId: 'bf-1',
    });
    const result = resolveCardEffects({
      boardState, cardDefs, sourceCardId, sourceOwnerId: 'p1',
      triggerKind: 'ETB', battlefieldId: 'bf-1',
    });
    expect(result.actions).toHaveLength(1);
    const action = result.actions[0] as any;
    expect(action.toZone.battlefieldId).toBe('bf-1');
  });
});

// ════════════════════════════════════════════════════════════════
// 2. hasStructuredAbilities
// ════════════════════════════════════════════════════════════════

describe('hasStructuredAbilities', () => {
  it('returns true when card def has matching trigger', () => {
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set('card-1', makeCardDef({
      id: 'card-1',
      structuredAbilities: [
        makeAbility({ trigger: { kind: 'ETB' } }),
      ],
    }));
    expect(hasStructuredAbilities(cardDefs, 'card-1', 'ETB')).toBe(true);
  });

  it('returns false when card def has no matching trigger', () => {
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set('card-1', makeCardDef({
      id: 'card-1',
      structuredAbilities: [
        makeAbility({ trigger: { kind: 'ETB' } }),
      ],
    }));
    expect(hasStructuredAbilities(cardDefs, 'card-1', 'ON_ATTACK')).toBe(false);
  });

  it('returns false when card def has no structured abilities', () => {
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set('card-1', makeCardDef({ id: 'card-1' }));
    expect(hasStructuredAbilities(cardDefs, 'card-1', 'ETB')).toBe(false);
  });

  it('returns false when card def does not exist', () => {
    const cardDefs = new Map<string, CardDefinition>();
    expect(hasStructuredAbilities(cardDefs, 'nonexistent', 'ETB')).toBe(false);
  });

  it('returns true for combo triggers', () => {
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set('card-1', makeCardDef({
      id: 'card-1',
      structuredAbilities: [
        makeAbility({ trigger: { kind: 'ON_ETB_OR_HOLD' } }),
      ],
    }));
    expect(hasStructuredAbilities(cardDefs, 'card-1', 'ETB')).toBe(true);
    expect(hasStructuredAbilities(cardDefs, 'card-1', 'ON_HOLD')).toBe(true);
  });
});

// ════════════════════════════════════════════════════════════════
// 3. hasAnyStructuredAbilities
// ════════════════════════════════════════════════════════════════

describe('hasAnyStructuredAbilities', () => {
  it('returns true when card def has structured abilities', () => {
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set('card-1', makeCardDef({
      id: 'card-1',
      structuredAbilities: [makeAbility({ trigger: { kind: 'ETB' } })],
    }));
    expect(hasAnyStructuredAbilities(cardDefs, 'card-1')).toBe(true);
  });

  it('returns false when card def has no structured abilities', () => {
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set('card-1', makeCardDef({ id: 'card-1' }));
    expect(hasAnyStructuredAbilities(cardDefs, 'card-1')).toBe(false);
  });

  it('returns false when card def has empty structured abilities', () => {
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set('card-1', makeCardDef({ id: 'card-1', structuredAbilities: [] }));
    expect(hasAnyStructuredAbilities(cardDefs, 'card-1')).toBe(false);
  });

  it('returns false when card def does not exist', () => {
    const cardDefs = new Map<string, CardDefinition>();
    expect(hasAnyStructuredAbilities(cardDefs, 'nonexistent')).toBe(false);
  });
});
