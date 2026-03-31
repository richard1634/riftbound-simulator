import { describe, it, expect } from 'vitest';
import { Zone, CardStatus, Domain, CardType, Rarity } from '@riftbound/engine';
import { resolveEffect, createEffectContext } from '@riftbound/engine';
import type { CardDefinition, CreateUnitTokenEffect, CreateGearTokenEffect, ResolverBoardState } from '@riftbound/engine';
import { boardReducer } from '@riftbound/shared';
import type { BoardState, FreePlayCardInstance } from '@riftbound/shared';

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

let idCounter = 5000;

function makeResolverBoardState(): { boardState: ResolverBoardState; cardDefs: Map<string, CardDefinition> } {
  const sourceId = `src-${idCounter++}`;
  const cardDefs = new Map<string, CardDefinition>();
  cardDefs.set('src-def', makeCardDef({ id: 'src-def', might: 3 }));

  const boardState: ResolverBoardState = {
    players: [
      {
        id: 'p1', name: 'Alice', score: 0,
        hand: [], deck: [], field: [sourceId], base: [],
        graveyard: [], runePool: [], runeDeck: [],
      },
      {
        id: 'p2', name: 'Bob', score: 0,
        hand: [], deck: [], field: [], base: [],
        graveyard: [], runePool: [], runeDeck: [],
      },
    ],
    cards: {
      [sourceId]: {
        instanceId: sourceId,
        definitionId: 'src-def',
        ownerId: 'p1',
        zone: Zone.FIELD,
        status: CardStatus.READY,
        battlefieldId: 'bf-1',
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
      },
    },
    battlefields: [
      { id: 'bf-1', definitionId: 'bf-def-1', controlledBy: null, units: [sourceId] },
    ],
    showdown: null,
  };

  return { boardState, cardDefs };
}

function makeFullBoardState(): BoardState {
  const legendP1 = `legend-p1-${idCounter++}`;
  const champP1 = `champ-p1-${idCounter++}`;
  const legendP2 = `legend-p2-${idCounter++}`;
  const champP2 = `champ-p2-${idCounter++}`;

  return {
    id: 'test-game',
    roomCode: 'TEST',
    players: [
      {
        id: 'p1', name: 'Alice', score: 0,
        legendDefinitionId: 'placeholder', championDefinitionId: 'placeholder',
        domains: [Domain.FURY, Domain.MIND] as [Domain, Domain],
        legendInstanceId: legendP1, championInstanceId: champP1,
        deck: [], hand: [], runeDeck: [], runePool: [],
        field: [], base: [], graveyard: [],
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
    cards: {
      [legendP1]: makeCard({ instanceId: legendP1, definitionId: 'placeholder', ownerId: 'p1' }),
      [champP1]: makeCard({ instanceId: champP1, definitionId: 'placeholder', ownerId: 'p1' }),
      [legendP2]: makeCard({ instanceId: legendP2, definitionId: 'placeholder', ownerId: 'p2' }),
      [champP2]: makeCard({ instanceId: champP2, definitionId: 'placeholder', ownerId: 'p2' }),
    },
    battlefields: [
      { id: 'bf-1', definitionId: 'bf-def-1', controlledBy: null, units: [] },
    ],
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
}

// ════════════════════════════════════════════════════════════════
// 1. CREATE_UNIT_TOKEN effect resolution
// ════════════════════════════════════════════════════════════════

describe('CREATE_UNIT_TOKEN effect', () => {
  it('produces CREATE_TOKEN action with correct definitionId convention', () => {
    const { boardState, cardDefs } = makeResolverBoardState();
    const sourceId = Object.keys(boardState.cards)[0]!;
    const ctx = createEffectContext(boardState, cardDefs, sourceId, 'p1', { battlefieldId: 'bf-1' });

    const effect: CreateUnitTokenEffect = {
      type: 'CREATE_UNIT_TOKEN',
      tokenName: 'Recruit',
      might: 1,
      keywords: [],
      destination: 'BASE',
      count: 1,
      enterReady: true,
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions).toHaveLength(1);
    expect(result.actions[0]).toMatchObject({
      type: 'CREATE_TOKEN',
      playerId: 'p1',
      definitionId: 'token-recruit-1',
    });
  });

  it('produces definitionId for Sand Soldier token', () => {
    const { boardState, cardDefs } = makeResolverBoardState();
    const sourceId = Object.keys(boardState.cards)[0]!;
    const ctx = createEffectContext(boardState, cardDefs, sourceId, 'p1', { battlefieldId: 'bf-1' });

    const effect: CreateUnitTokenEffect = {
      type: 'CREATE_UNIT_TOKEN',
      tokenName: 'Sand Soldier',
      might: 2,
      keywords: [],
      destination: 'BASE',
      count: 1,
      enterReady: true,
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions[0]).toMatchObject({ definitionId: 'token-sand-soldier-2' });
  });

  it('produces definitionId for Mech token', () => {
    const { boardState, cardDefs } = makeResolverBoardState();
    const sourceId = Object.keys(boardState.cards)[0]!;
    const ctx = createEffectContext(boardState, cardDefs, sourceId, 'p1', { battlefieldId: 'bf-1' });

    const effect: CreateUnitTokenEffect = {
      type: 'CREATE_UNIT_TOKEN',
      tokenName: 'Mech',
      might: 3,
      keywords: [],
      destination: 'BASE',
      count: 1,
      enterReady: true,
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions[0]).toMatchObject({ definitionId: 'token-mech-3' });
  });

  it('produces definitionId for Bird token', () => {
    const { boardState, cardDefs } = makeResolverBoardState();
    const sourceId = Object.keys(boardState.cards)[0]!;
    const ctx = createEffectContext(boardState, cardDefs, sourceId, 'p1', { battlefieldId: 'bf-1' });

    const effect: CreateUnitTokenEffect = {
      type: 'CREATE_UNIT_TOKEN',
      tokenName: 'Bird',
      might: 1,
      keywords: ['DEFLECT'],
      destination: 'BASE',
      count: 1,
      enterReady: true,
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions[0]).toMatchObject({ definitionId: 'token-bird-1' });
  });

  it('produces definitionId for Sprite token', () => {
    const { boardState, cardDefs } = makeResolverBoardState();
    const sourceId = Object.keys(boardState.cards)[0]!;
    const ctx = createEffectContext(boardState, cardDefs, sourceId, 'p1', { battlefieldId: 'bf-1' });

    const effect: CreateUnitTokenEffect = {
      type: 'CREATE_UNIT_TOKEN',
      tokenName: 'Sprite',
      might: 3,
      keywords: [],
      destination: 'BASE',
      count: 1,
      enterReady: true,
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions[0]).toMatchObject({ definitionId: 'token-sprite-3' });
  });

  it('count=3 produces 3 CREATE_TOKEN actions', () => {
    const { boardState, cardDefs } = makeResolverBoardState();
    const sourceId = Object.keys(boardState.cards)[0]!;
    const ctx = createEffectContext(boardState, cardDefs, sourceId, 'p1', { battlefieldId: 'bf-1' });

    const effect: CreateUnitTokenEffect = {
      type: 'CREATE_UNIT_TOKEN',
      tokenName: 'Recruit',
      might: 1,
      keywords: [],
      destination: 'BASE',
      count: 3,
      enterReady: true,
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions).toHaveLength(3);
    for (const action of result.actions) {
      expect(action).toMatchObject({ type: 'CREATE_TOKEN', definitionId: 'token-recruit-1' });
    }
  });

  it('BASE destination places token in FIELD zone without battlefieldId', () => {
    const { boardState, cardDefs } = makeResolverBoardState();
    const sourceId = Object.keys(boardState.cards)[0]!;
    const ctx = createEffectContext(boardState, cardDefs, sourceId, 'p1', { battlefieldId: 'bf-1' });

    const effect: CreateUnitTokenEffect = {
      type: 'CREATE_UNIT_TOKEN',
      tokenName: 'Recruit',
      might: 1,
      keywords: [],
      destination: 'BASE',
      count: 1,
      enterReady: true,
    };

    const result = resolveEffect(effect, ctx);
    const action = result.actions[0] as any;
    expect(action.toZone.zone).toBe(Zone.FIELD);
    expect(action.toZone.battlefieldId).toBeUndefined();
  });

  it('HERE destination places token with battlefieldId from context', () => {
    const { boardState, cardDefs } = makeResolverBoardState();
    const sourceId = Object.keys(boardState.cards)[0]!;
    const ctx = createEffectContext(boardState, cardDefs, sourceId, 'p1', { battlefieldId: 'bf-1' });

    const effect: CreateUnitTokenEffect = {
      type: 'CREATE_UNIT_TOKEN',
      tokenName: 'Recruit',
      might: 1,
      keywords: [],
      destination: 'HERE',
      count: 1,
      enterReady: true,
    };

    const result = resolveEffect(effect, ctx);
    const action = result.actions[0] as any;
    expect(action.toZone.zone).toBe(Zone.FIELD);
    expect(action.toZone.battlefieldId).toBe('bf-1');
  });

  it('log message includes token name and count', () => {
    const { boardState, cardDefs } = makeResolverBoardState();
    const sourceId = Object.keys(boardState.cards)[0]!;
    const ctx = createEffectContext(boardState, cardDefs, sourceId, 'p1', { battlefieldId: 'bf-1' });

    const effect: CreateUnitTokenEffect = {
      type: 'CREATE_UNIT_TOKEN',
      tokenName: 'Sand Soldier',
      might: 2,
      keywords: [],
      destination: 'BASE',
      count: 2,
      enterReady: true,
    };

    const result = resolveEffect(effect, ctx);
    expect(result.log.length).toBeGreaterThan(0);
    expect(result.log[0]).toContain('Sand Soldier');
    expect(result.log[0]).toContain('2');
  });
});

// ════════════════════════════════════════════════════════════════
// 2. CREATE_GEAR_TOKEN effect resolution
// ════════════════════════════════════════════════════════════════

describe('CREATE_GEAR_TOKEN effect', () => {
  it('produces CREATE_TOKEN action for Gold token', () => {
    const { boardState, cardDefs } = makeResolverBoardState();
    const sourceId = Object.keys(boardState.cards)[0]!;
    const ctx = createEffectContext(boardState, cardDefs, sourceId, 'p1', { battlefieldId: 'bf-1' });

    const effect: CreateGearTokenEffect = {
      type: 'CREATE_GEAR_TOKEN',
      tokenName: 'Gold',
      mightBonus: 1,
      keywords: [],
      destination: 'BASE',
      count: 1,
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions).toHaveLength(1);
    expect(result.actions[0]).toMatchObject({
      type: 'CREATE_TOKEN',
      playerId: 'p1',
      definitionId: 'token-gold',
    });
  });

  it('count=2 produces 2 CREATE_TOKEN actions for gear', () => {
    const { boardState, cardDefs } = makeResolverBoardState();
    const sourceId = Object.keys(boardState.cards)[0]!;
    const ctx = createEffectContext(boardState, cardDefs, sourceId, 'p1', { battlefieldId: 'bf-1' });

    const effect: CreateGearTokenEffect = {
      type: 'CREATE_GEAR_TOKEN',
      tokenName: 'Gold',
      mightBonus: 1,
      keywords: [],
      destination: 'BASE',
      count: 2,
    };

    const result = resolveEffect(effect, ctx);
    expect(result.actions).toHaveLength(2);
    for (const action of result.actions) {
      expect(action).toMatchObject({ type: 'CREATE_TOKEN', definitionId: 'token-gold' });
    }
  });

  it('gear token is placed in FIELD zone', () => {
    const { boardState, cardDefs } = makeResolverBoardState();
    const sourceId = Object.keys(boardState.cards)[0]!;
    const ctx = createEffectContext(boardState, cardDefs, sourceId, 'p1', { battlefieldId: 'bf-1' });

    const effect: CreateGearTokenEffect = {
      type: 'CREATE_GEAR_TOKEN',
      tokenName: 'Gold',
      mightBonus: 1,
      keywords: [],
      destination: 'BASE',
      count: 1,
    };

    const result = resolveEffect(effect, ctx);
    const action = result.actions[0] as any;
    expect(action.toZone.zone).toBe(Zone.FIELD);
  });

  it('log message includes gear token name', () => {
    const { boardState, cardDefs } = makeResolverBoardState();
    const sourceId = Object.keys(boardState.cards)[0]!;
    const ctx = createEffectContext(boardState, cardDefs, sourceId, 'p1', { battlefieldId: 'bf-1' });

    const effect: CreateGearTokenEffect = {
      type: 'CREATE_GEAR_TOKEN',
      tokenName: 'Gold',
      mightBonus: 1,
      keywords: [],
      destination: 'BASE',
      count: 1,
    };

    const result = resolveEffect(effect, ctx);
    expect(result.log.length).toBeGreaterThan(0);
    expect(result.log[0]).toContain('Gold');
  });
});

// ════════════════════════════════════════════════════════════════
// 3. boardReducer handleCreateToken
// ════════════════════════════════════════════════════════════════

describe('boardReducer CREATE_TOKEN', () => {
  it('creates a new card instance in the board', () => {
    const board = makeFullBoardState();
    const cardCountBefore = Object.keys(board.cards).length;

    const newBoard = boardReducer(board, {
      type: 'CREATE_TOKEN',
      playerId: 'p1',
      definitionId: 'token-recruit-1',
      toZone: { playerId: 'p1', zone: Zone.FIELD },
    });

    const cardCountAfter = Object.keys(newBoard.cards).length;
    expect(cardCountAfter).toBe(cardCountBefore + 1);
  });

  it('assigns the correct definitionId to the token', () => {
    const board = makeFullBoardState();
    const newBoard = boardReducer(board, {
      type: 'CREATE_TOKEN',
      playerId: 'p1',
      definitionId: 'token-recruit-1',
      toZone: { playerId: 'p1', zone: Zone.FIELD },
    });

    const newCards = Object.values(newBoard.cards).filter(
      c => !Object.keys(board.cards).includes(c.instanceId),
    );
    expect(newCards).toHaveLength(1);
    expect(newCards[0]!.definitionId).toBe('token-recruit-1');
  });

  it('assigns the correct ownerId', () => {
    const board = makeFullBoardState();
    const newBoard = boardReducer(board, {
      type: 'CREATE_TOKEN',
      playerId: 'p1',
      definitionId: 'token-recruit-1',
      toZone: { playerId: 'p1', zone: Zone.FIELD },
    });

    const newCards = Object.values(newBoard.cards).filter(
      c => !Object.keys(board.cards).includes(c.instanceId),
    );
    expect(newCards[0]!.ownerId).toBe('p1');
  });

  it('places token in the specified zone', () => {
    const board = makeFullBoardState();
    const newBoard = boardReducer(board, {
      type: 'CREATE_TOKEN',
      playerId: 'p1',
      definitionId: 'token-recruit-1',
      toZone: { playerId: 'p1', zone: Zone.FIELD },
    });

    const newCards = Object.values(newBoard.cards).filter(
      c => !Object.keys(board.cards).includes(c.instanceId),
    );
    expect(newCards[0]!.zone).toBe(Zone.FIELD);
  });

  it('places token with battlefieldId when specified', () => {
    const board = makeFullBoardState();
    const newBoard = boardReducer(board, {
      type: 'CREATE_TOKEN',
      playerId: 'p1',
      definitionId: 'token-recruit-1',
      toZone: { playerId: 'p1', zone: Zone.FIELD, battlefieldId: 'bf-1' },
    });

    const newCards = Object.values(newBoard.cards).filter(
      c => !Object.keys(board.cards).includes(c.instanceId),
    );
    expect(newCards[0]!.battlefieldId).toBe('bf-1');
  });

  it('token starts with READY status', () => {
    const board = makeFullBoardState();
    const newBoard = boardReducer(board, {
      type: 'CREATE_TOKEN',
      playerId: 'p1',
      definitionId: 'token-recruit-1',
      toZone: { playerId: 'p1', zone: Zone.FIELD },
    });

    const newCards = Object.values(newBoard.cards).filter(
      c => !Object.keys(board.cards).includes(c.instanceId),
    );
    expect(newCards[0]!.status).toBe(CardStatus.READY);
  });

  it('token starts with 0 damage and 0 modifiers', () => {
    const board = makeFullBoardState();
    const newBoard = boardReducer(board, {
      type: 'CREATE_TOKEN',
      playerId: 'p1',
      definitionId: 'token-recruit-1',
      toZone: { playerId: 'p1', zone: Zone.FIELD },
    });

    const newCards = Object.values(newBoard.cards).filter(
      c => !Object.keys(board.cards).includes(c.instanceId),
    );
    expect(newCards[0]!.damage).toBe(0);
    expect(newCards[0]!.mightModifier).toBe(0);
    expect(newCards[0]!.gearMightBonus).toBe(0);
  });

  it('increments nextInstanceId', () => {
    const board = makeFullBoardState();
    const newBoard = boardReducer(board, {
      type: 'CREATE_TOKEN',
      playerId: 'p1',
      definitionId: 'token-recruit-1',
      toZone: { playerId: 'p1', zone: Zone.FIELD },
    });

    expect(newBoard.nextInstanceId).toBe(board.nextInstanceId + 1);
  });

  it('adds token to player field zone list', () => {
    const board = makeFullBoardState();
    const fieldBefore = board.players[0].field.length;

    const newBoard = boardReducer(board, {
      type: 'CREATE_TOKEN',
      playerId: 'p1',
      definitionId: 'token-recruit-1',
      toZone: { playerId: 'p1', zone: Zone.FIELD },
    });

    expect(newBoard.players[0].field.length).toBe(fieldBefore + 1);
  });

  it('adds log entry for token creation', () => {
    const board = makeFullBoardState();
    const newBoard = boardReducer(board, {
      type: 'CREATE_TOKEN',
      playerId: 'p1',
      definitionId: 'token-recruit-1',
      toZone: { playerId: 'p1', zone: Zone.FIELD },
    });

    expect(newBoard.log.length).toBeGreaterThan(board.log.length);
  });
});
