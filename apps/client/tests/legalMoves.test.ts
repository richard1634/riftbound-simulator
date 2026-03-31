import { describe, it, expect } from 'vitest';
import { Zone, CardStatus, Domain, CardType, Rarity } from '@riftbound/engine';
import type { CardDefinition } from '@riftbound/engine';
import type { BoardState, FreePlayCardInstance, FreePlayBattlefieldState } from '@riftbound/shared';
import { getLegalMoves, getEffectiveMight } from '../src/data/legalMoves.js';

// ════════════════════════════════════════════════════════════════════
// Helpers
// ════════════════════════════════════════════════════════════════════

let idCounter = 0;

function makeCard(overrides: Partial<FreePlayCardInstance> & { instanceId: string; definitionId: string; ownerId: string }): FreePlayCardInstance {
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

function makeCardDef(overrides: Partial<CardDefinition> & { id: string }): CardDefinition {
  return {
    name: overrides.id,
    set: 'TEST',
    collectorNumber: '001',
    cardType: CardType.UNIT as any,
    domains: [Domain.FURY],
    rarity: Rarity.COMMON as any,
    energyCost: 0,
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

interface LegalMoveSetup {
  state: BoardState;
  cardDefs: Map<string, CardDefinition>;
  playerId: string;
  opponentId: string;
}

function makeLegalMoveSetup(opts?: {
  handCards?: Array<{ def: Partial<CardDefinition>; card?: Partial<FreePlayCardInstance> }>;
  fieldCards?: Array<{ def: Partial<CardDefinition>; card?: Partial<FreePlayCardInstance> }>;
  runePoolCount?: number;
  runeDomain?: Domain;
  battlefields?: Array<{ id: string; units?: Array<{ ownerId: string; defOverrides?: Partial<CardDefinition> }> }>;
  championInLegendZone?: boolean;
  opponentFieldCards?: Array<{ def: Partial<CardDefinition>; card?: Partial<FreePlayCardInstance> }>;
  showdown?: BoardState['showdown'];
  retreat?: BoardState['retreat'];
  activePlayerIndex?: number;
}): LegalMoveSetup {
  const playerId = 'p1';
  const opponentId = 'p2';
  const cardDefs = new Map<string, CardDefinition>();
  const cards: Record<string, FreePlayCardInstance> = {};
  const hand: string[] = [];
  const field: string[] = [];
  const runePool: string[] = [];
  const opponentField: string[] = [];
  const battlefields: FreePlayBattlefieldState[] = [];

  // Hand cards
  for (const hc of opts?.handCards ?? []) {
    const cId = `hand-${idCounter++}`;
    const defId = `def-${idCounter++}`;
    cardDefs.set(defId, makeCardDef({ id: defId, ...hc.def }));
    cards[cId] = makeCard({
      instanceId: cId,
      definitionId: defId,
      ownerId: playerId,
      zone: Zone.HAND,
      ...hc.card,
    });
    hand.push(cId);
  }

  // Field cards
  for (const fc of opts?.fieldCards ?? []) {
    const cId = `field-${idCounter++}`;
    const defId = `def-${idCounter++}`;
    cardDefs.set(defId, makeCardDef({ id: defId, ...fc.def }));
    cards[cId] = makeCard({
      instanceId: cId,
      definitionId: defId,
      ownerId: playerId,
      zone: Zone.FIELD,
      ...fc.card,
    });
    field.push(cId);
  }

  // Opponent field cards
  for (const fc of opts?.opponentFieldCards ?? []) {
    const cId = `opp-field-${idCounter++}`;
    const defId = `opp-def-${idCounter++}`;
    cardDefs.set(defId, makeCardDef({ id: defId, ...fc.def }));
    cards[cId] = makeCard({
      instanceId: cId,
      definitionId: defId,
      ownerId: opponentId,
      zone: Zone.FIELD,
      ...fc.card,
    });
    opponentField.push(cId);
  }

  // Rune pool
  const runeDomain = opts?.runeDomain ?? Domain.FURY;
  const runeDefId = `rune-def-${idCounter++}`;
  cardDefs.set(runeDefId, makeCardDef({
    id: runeDefId,
    cardType: CardType.RUNE as any,
    domains: [runeDomain],
    might: null,
  }));

  for (let i = 0; i < (opts?.runePoolCount ?? 0); i++) {
    const rId = `rune-${idCounter++}`;
    cards[rId] = makeCard({
      instanceId: rId,
      definitionId: runeDefId,
      ownerId: playerId,
      zone: Zone.FIELD,
      status: CardStatus.READY,
    });
    runePool.push(rId);
  }

  // Battlefields
  for (const bf of opts?.battlefields ?? []) {
    const bfUnits: string[] = [];
    for (const u of bf.units ?? []) {
      const uId = `bf-unit-${idCounter++}`;
      const uDefId = `bf-unit-def-${idCounter++}`;
      cardDefs.set(uDefId, makeCardDef({ id: uDefId, ...u.defOverrides }));
      cards[uId] = makeCard({
        instanceId: uId,
        definitionId: uDefId,
        ownerId: u.ownerId,
        zone: Zone.FIELD,
        battlefieldId: bf.id,
      });
      if (u.ownerId === playerId) field.push(uId);
      else opponentField.push(uId);
      bfUnits.push(uId);
    }
    battlefields.push({
      id: bf.id,
      definitionId: `bf-def-${bf.id}`,
      controlledBy: null,
      units: bfUnits,
    });
  }

  // Legend and champion placeholders
  const legendId = `legend-${idCounter++}`;
  const champId = `champ-${idCounter++}`;
  const champDefId = `champ-def-${idCounter++}`;
  cards[legendId] = makeCard({ instanceId: legendId, definitionId: 'placeholder', ownerId: playerId, zone: Zone.LEGEND_ZONE });
  cardDefs.set(champDefId, makeCardDef({ id: champDefId, might: 5, energyCost: 3 }));
  cards[champId] = makeCard({
    instanceId: champId,
    definitionId: champDefId,
    ownerId: playerId,
    zone: opts?.championInLegendZone ? Zone.LEGEND_ZONE : Zone.HAND,
  });

  const oppLegendId = `opp-legend-${idCounter++}`;
  const oppChampId = `opp-champ-${idCounter++}`;
  cards[oppLegendId] = makeCard({ instanceId: oppLegendId, definitionId: 'placeholder', ownerId: opponentId, zone: Zone.LEGEND_ZONE });
  cards[oppChampId] = makeCard({ instanceId: oppChampId, definitionId: 'placeholder', ownerId: opponentId, zone: Zone.HAND });

  const state: BoardState = {
    id: 'test-game',
    roomCode: 'TEST',
    players: [
      {
        id: playerId,
        name: 'Player 1',
        score: 0,
        legendDefinitionId: 'placeholder',
        championDefinitionId: champDefId,
        domains: [Domain.FURY, Domain.MIND],
        legendInstanceId: legendId,
        championInstanceId: champId,
        deck: [],
        hand,
        runeDeck: [],
        runePool,
        field,
        base: [],
        graveyard: [],
      },
      {
        id: opponentId,
        name: 'Player 2',
        score: 0,
        legendDefinitionId: 'placeholder',
        championDefinitionId: 'placeholder',
        domains: [Domain.CALM, Domain.BODY],
        legendInstanceId: oppLegendId,
        championInstanceId: oppChampId,
        deck: [],
        hand: [],
        runeDeck: [],
        runePool: [],
        field: opponentField,
        base: [],
        graveyard: [],
      },
    ],
    cards,
    battlefields,
    chain: [],
    log: [],
    actionHistory: [],
    nextInstanceId: idCounter,
    activePlayerIndex: opts?.activePlayerIndex ?? 0,
    priorityPlayerIndex: 0,
    turnNumber: 1,
    phase: 'PLAYING',
    showdown: opts?.showdown ?? null,
    retreat: opts?.retreat ?? null,
    gameStarted: true,
    mulligansComplete: [true, true],
    battlefieldsChosen: [true, true],
  };

  return { state, cardDefs, playerId, opponentId };
}

function getMoveTypes(moves: ReturnType<typeof getLegalMoves>) {
  return moves.map(m => m.type);
}

function getMovesOfType(moves: ReturnType<typeof getLegalMoves>, type: string) {
  return moves.filter(m => m.type === type);
}

// ════════════════════════════════════════════════════════════════════
// Basic play
// ════════════════════════════════════════════════════════════════════

describe('Basic play from hand', () => {
  it('can play a free unit from hand', () => {
    const { state, cardDefs, playerId } = makeLegalMoveSetup({
      handCards: [{ def: { cardType: CardType.UNIT as any, energyCost: 0, powerCost: 0 } }],
    });

    const moves = getLegalMoves(state, playerId, cardDefs);
    const unitPlays = getMovesOfType(moves, 'PLAY_UNIT');
    expect(unitPlays).toHaveLength(1);
  });

  it('can play a spell from hand', () => {
    const { state, cardDefs, playerId } = makeLegalMoveSetup({
      handCards: [{ def: { cardType: CardType.SPELL as any, energyCost: 0, powerCost: 0, might: null } }],
    });

    const moves = getLegalMoves(state, playerId, cardDefs);
    const spellPlays = getMovesOfType(moves, 'PLAY_SPELL');
    expect(spellPlays).toHaveLength(1);
  });

  it('always has PASS_TURN as active player', () => {
    const { state, cardDefs, playerId } = makeLegalMoveSetup();
    const moves = getLegalMoves(state, playerId, cardDefs);
    expect(getMoveTypes(moves)).toContain('PASS_TURN');
  });

  it('champion in legend zone can be played', () => {
    const { state, cardDefs, playerId } = makeLegalMoveSetup({
      championInLegendZone: true,
      runePoolCount: 5,
    });

    const moves = getLegalMoves(state, playerId, cardDefs);
    const champPlays = getMovesOfType(moves, 'PLAY_CHAMPION');
    expect(champPlays).toHaveLength(1);
  });

  it('champion in hand does NOT show as PLAY_CHAMPION', () => {
    const { state, cardDefs, playerId } = makeLegalMoveSetup({
      championInLegendZone: false,
      runePoolCount: 5,
    });

    const moves = getLegalMoves(state, playerId, cardDefs);
    const champPlays = getMovesOfType(moves, 'PLAY_CHAMPION');
    expect(champPlays).toHaveLength(0);
  });
});

// ════════════════════════════════════════════════════════════════════
// Affordability
// ════════════════════════════════════════════════════════════════════

describe('Affordability', () => {
  it('cannot play card with energy cost > ready runes', () => {
    const { state, cardDefs, playerId } = makeLegalMoveSetup({
      handCards: [{ def: { cardType: CardType.UNIT as any, energyCost: 3, powerCost: 0 } }],
      runePoolCount: 2,
    });

    const moves = getLegalMoves(state, playerId, cardDefs);
    const unitPlays = getMovesOfType(moves, 'PLAY_UNIT');
    expect(unitPlays).toHaveLength(0);
  });

  it('can play card when runes exactly match cost', () => {
    const { state, cardDefs, playerId } = makeLegalMoveSetup({
      handCards: [{ def: { cardType: CardType.UNIT as any, energyCost: 3, powerCost: 0 } }],
      runePoolCount: 3,
    });

    const moves = getLegalMoves(state, playerId, cardDefs);
    const unitPlays = getMovesOfType(moves, 'PLAY_UNIT');
    expect(unitPlays).toHaveLength(1);
  });

  it('cannot play with 0 runes if card costs energy', () => {
    const { state, cardDefs, playerId } = makeLegalMoveSetup({
      handCards: [{ def: { cardType: CardType.UNIT as any, energyCost: 1, powerCost: 0 } }],
      runePoolCount: 0,
    });

    const moves = getLegalMoves(state, playerId, cardDefs);
    const unitPlays = getMovesOfType(moves, 'PLAY_UNIT');
    expect(unitPlays).toHaveLength(0);
  });

  it('multiple cards: only affordable ones show', () => {
    const { state, cardDefs, playerId } = makeLegalMoveSetup({
      handCards: [
        { def: { cardType: CardType.UNIT as any, energyCost: 2, powerCost: 0 } },
        { def: { cardType: CardType.UNIT as any, energyCost: 5, powerCost: 0 } },
      ],
      runePoolCount: 3,
    });

    const moves = getLegalMoves(state, playerId, cardDefs);
    const unitPlays = getMovesOfType(moves, 'PLAY_UNIT');
    expect(unitPlays).toHaveLength(1);
  });
});

// ════════════════════════════════════════════════════════════════════
// Power cost (domain matching)
// ════════════════════════════════════════════════════════════════════

describe('Power cost', () => {
  it('can play card with power cost if matching domain rune available', () => {
    const { state, cardDefs, playerId } = makeLegalMoveSetup({
      handCards: [{
        def: {
          cardType: CardType.UNIT as any,
          energyCost: 2,
          powerCost: 1,
          domains: [Domain.FURY],
        },
      }],
      runePoolCount: 3,
      runeDomain: Domain.FURY,
    });

    const moves = getLegalMoves(state, playerId, cardDefs);
    const unitPlays = getMovesOfType(moves, 'PLAY_UNIT');
    expect(unitPlays).toHaveLength(1);
    expect(unitPlays[0]!.runeIdForPower).toBeDefined();
  });

  it('cannot play card with power cost if no matching domain rune', () => {
    const { state, cardDefs, playerId } = makeLegalMoveSetup({
      handCards: [{
        def: {
          cardType: CardType.UNIT as any,
          energyCost: 2,
          powerCost: 1,
          domains: [Domain.MIND],
        },
      }],
      runePoolCount: 3,
      runeDomain: Domain.FURY, // wrong domain
    });

    const moves = getLegalMoves(state, playerId, cardDefs);
    const unitPlays = getMovesOfType(moves, 'PLAY_UNIT');
    expect(unitPlays).toHaveLength(0);
  });

  it('power cost consumes from the same pool as energy', () => {
    // energyCost: 3, powerCost: 1 => need 3 total runes, 1 must match domain
    const { state, cardDefs, playerId } = makeLegalMoveSetup({
      handCards: [{
        def: {
          cardType: CardType.UNIT as any,
          energyCost: 3,
          powerCost: 1,
          domains: [Domain.FURY],
        },
      }],
      runePoolCount: 3,
      runeDomain: Domain.FURY,
    });

    const moves = getLegalMoves(state, playerId, cardDefs);
    const unitPlays = getMovesOfType(moves, 'PLAY_UNIT');
    expect(unitPlays).toHaveLength(1);
  });
});

// ════════════════════════════════════════════════════════════════════
// Chain restrictions (only Reaction spells)
// ════════════════════════════════════════════════════════════════════

describe('Chain restrictions', () => {
  it('during chain: only reaction spells allowed', () => {
    const { state, cardDefs, playerId } = makeLegalMoveSetup({
      handCards: [
        { def: { cardType: CardType.SPELL as any, energyCost: 0, might: null, text: '[Reaction] Counter target spell.' } },
        { def: { cardType: CardType.SPELL as any, energyCost: 0, might: null, text: '[Action] Deal 3 damage.' } },
        { def: { cardType: CardType.UNIT as any, energyCost: 0 } },
      ],
    });

    const moves = getLegalMoves(state, playerId, cardDefs, true, true);
    const spellPlays = getMovesOfType(moves, 'PLAY_SPELL');
    expect(spellPlays).toHaveLength(1);
    expect(spellPlays[0]!.description).toContain('Reaction');
  });

  it('during chain: no units allowed', () => {
    const { state, cardDefs, playerId } = makeLegalMoveSetup({
      handCards: [
        { def: { cardType: CardType.UNIT as any, energyCost: 0 } },
      ],
    });

    const moves = getLegalMoves(state, playerId, cardDefs, true, true);
    const unitPlays = getMovesOfType(moves, 'PLAY_UNIT');
    expect(unitPlays).toHaveLength(0);
  });

  it('during chain: PASS_PRIORITY is available', () => {
    const { state, cardDefs, playerId } = makeLegalMoveSetup();
    const moves = getLegalMoves(state, playerId, cardDefs, true, true);
    expect(getMoveTypes(moves)).toContain('PASS_PRIORITY');
  });

  it('during chain without priority: no moves', () => {
    const { state, cardDefs, playerId } = makeLegalMoveSetup({
      handCards: [
        { def: { cardType: CardType.SPELL as any, energyCost: 0, might: null, text: '[Reaction] Counter.' } },
      ],
    });

    const moves = getLegalMoves(state, playerId, cardDefs, true, false);
    expect(moves).toHaveLength(0);
  });
});

// ════════════════════════════════════════════════════════════════════
// Move to battlefield
// ════════════════════════════════════════════════════════════════════

describe('Move to battlefield', () => {
  it('ready unit in field can move to any battlefield', () => {
    const { state, cardDefs, playerId } = makeLegalMoveSetup({
      fieldCards: [{ def: { cardType: CardType.UNIT as any }, card: { status: CardStatus.READY, battlefieldId: null } }],
      battlefields: [{ id: 'bf_1' }, { id: 'bf_2' }],
    });

    const moves = getLegalMoves(state, playerId, cardDefs);
    const moveToBf = getMovesOfType(moves, 'MOVE_TO_BATTLEFIELD');
    expect(moveToBf).toHaveLength(2);
  });

  it('exhausted unit cannot move to battlefield', () => {
    const { state, cardDefs, playerId } = makeLegalMoveSetup({
      fieldCards: [{ def: { cardType: CardType.UNIT as any }, card: { status: CardStatus.EXHAUSTED, battlefieldId: null } }],
      battlefields: [{ id: 'bf_1' }],
    });

    const moves = getLegalMoves(state, playerId, cardDefs);
    const moveToBf = getMovesOfType(moves, 'MOVE_TO_BATTLEFIELD');
    expect(moveToBf).toHaveLength(0);
  });

  it('unit already on a battlefield cannot re-move (no ganking)', () => {
    const { state, cardDefs, playerId } = makeLegalMoveSetup({
      battlefields: [
        { id: 'bf_1', units: [{ ownerId: 'p1' }] },
        { id: 'bf_2' },
      ],
    });

    const moves = getLegalMoves(state, playerId, cardDefs);
    // Without GANKING, unit on bf_1 should not have MOVE_TO_BATTLEFIELD for bf_2
    // (The move would only show if the unit on the battlefield is NOT on any battlefield yet,
    //  or if it has GANKING)
    const moveToBf = getMovesOfType(moves, 'MOVE_TO_BATTLEFIELD');
    const toBf2 = moveToBf.filter(m => m.targetBattlefieldId === 'bf_2');
    // Only non-battlefield units should be able to move there
    // The unit on bf_1 should only be able to Gank if it has GANKING keyword
    // It has no GANKING, so toBf2 should be empty for that unit
    expect(toBf2).toHaveLength(0);
  });
});

// ════════════════════════════════════════════════════════════════════
// Ganking
// ════════════════════════════════════════════════════════════════════

describe('Ganking', () => {
  it('unit with GANKING can move between battlefields', () => {
    const { state, cardDefs, playerId } = makeLegalMoveSetup({
      fieldCards: [{
        def: { cardType: CardType.UNIT as any },
        card: { status: CardStatus.READY, battlefieldId: 'bf_1', keywords: ['GANKING'] },
      }],
      battlefields: [{ id: 'bf_1' }, { id: 'bf_2' }],
    });

    const moves = getLegalMoves(state, playerId, cardDefs);
    const moveToBf = getMovesOfType(moves, 'MOVE_TO_BATTLEFIELD');
    const gankMoves = moveToBf.filter(m => m.targetBattlefieldId === 'bf_2');
    expect(gankMoves).toHaveLength(1);
    expect(gankMoves[0]!.description).toContain('Gank');
  });

  it('unit with gearKeywords GANKING can also gank', () => {
    const { state, cardDefs, playerId } = makeLegalMoveSetup({
      fieldCards: [{
        def: { cardType: CardType.UNIT as any },
        card: { status: CardStatus.READY, battlefieldId: 'bf_1', gearKeywords: ['GANKING'] },
      }],
      battlefields: [{ id: 'bf_1' }, { id: 'bf_2' }],
    });

    const moves = getLegalMoves(state, playerId, cardDefs);
    const moveToBf = getMovesOfType(moves, 'MOVE_TO_BATTLEFIELD');
    const gankMoves = moveToBf.filter(m => m.targetBattlefieldId === 'bf_2');
    expect(gankMoves).toHaveLength(1);
  });

  it('GANKING unit cannot gank to same battlefield', () => {
    const { state, cardDefs, playerId } = makeLegalMoveSetup({
      fieldCards: [{
        def: { cardType: CardType.UNIT as any },
        card: { status: CardStatus.READY, battlefieldId: 'bf_1', keywords: ['GANKING'] },
      }],
      battlefields: [{ id: 'bf_1' }],
    });

    const moves = getLegalMoves(state, playerId, cardDefs);
    const moveToBf = getMovesOfType(moves, 'MOVE_TO_BATTLEFIELD');
    // Can't gank to bf_1 since already there
    expect(moveToBf).toHaveLength(0);
  });

  it('exhausted GANKING unit cannot move', () => {
    const { state, cardDefs, playerId } = makeLegalMoveSetup({
      fieldCards: [{
        def: { cardType: CardType.UNIT as any },
        card: { status: CardStatus.EXHAUSTED, battlefieldId: 'bf_1', keywords: ['GANKING'] },
      }],
      battlefields: [{ id: 'bf_1' }, { id: 'bf_2' }],
    });

    const moves = getLegalMoves(state, playerId, cardDefs);
    const moveToBf = getMovesOfType(moves, 'MOVE_TO_BATTLEFIELD');
    expect(moveToBf).toHaveLength(0);
  });
});

// ════════════════════════════════════════════════════════════════════
// Ready requirement
// ════════════════════════════════════════════════════════════════════

describe('Ready requirement', () => {
  it('exhausted unit cannot retreat', () => {
    const { state, cardDefs, playerId } = makeLegalMoveSetup({
      fieldCards: [{
        def: { cardType: CardType.UNIT as any },
        card: { status: CardStatus.EXHAUSTED, battlefieldId: 'bf_1' },
      }],
      battlefields: [{ id: 'bf_1' }],
    });

    const moves = getLegalMoves(state, playerId, cardDefs);
    const retreats = getMovesOfType(moves, 'DECLARE_RETREAT');
    expect(retreats).toHaveLength(0);
  });

  it('ready unit on battlefield can retreat', () => {
    const { state, cardDefs, playerId } = makeLegalMoveSetup({
      fieldCards: [{
        def: { cardType: CardType.UNIT as any },
        card: { status: CardStatus.READY, battlefieldId: 'bf_1' },
      }],
      battlefields: [{ id: 'bf_1' }],
    });

    const moves = getLegalMoves(state, playerId, cardDefs);
    const retreats = getMovesOfType(moves, 'DECLARE_RETREAT');
    expect(retreats).toHaveLength(1);
  });
});

// ════════════════════════════════════════════════════════════════════
// Showdown declaration
// ════════════════════════════════════════════════════════════════════

describe('Showdown declaration', () => {
  it('can declare showdown when both players have units at a battlefield', () => {
    const { state, cardDefs, playerId } = makeLegalMoveSetup({
      battlefields: [{
        id: 'bf_1',
        units: [
          { ownerId: 'p1' },
          { ownerId: 'p2' },
        ],
      }],
    });

    const moves = getLegalMoves(state, playerId, cardDefs);
    const showdowns = getMovesOfType(moves, 'DECLARE_SHOWDOWN');
    expect(showdowns).toHaveLength(1);
    expect(showdowns[0]!.targetBattlefieldId).toBe('bf_1');
  });

  it('cannot declare showdown with only own units', () => {
    const { state, cardDefs, playerId } = makeLegalMoveSetup({
      battlefields: [{
        id: 'bf_1',
        units: [
          { ownerId: 'p1' },
          { ownerId: 'p1' },
        ],
      }],
    });

    const moves = getLegalMoves(state, playerId, cardDefs);
    const showdowns = getMovesOfType(moves, 'DECLARE_SHOWDOWN');
    expect(showdowns).toHaveLength(0);
  });

  it('cannot declare showdown when showdown already active', () => {
    const { state, cardDefs, playerId } = makeLegalMoveSetup({
      battlefields: [{
        id: 'bf_1',
        units: [
          { ownerId: 'p1' },
          { ownerId: 'p2' },
        ],
      }],
      showdown: { battlefieldId: 'bf_1' } as any,
    });

    const moves = getLegalMoves(state, playerId, cardDefs);
    const showdowns = getMovesOfType(moves, 'DECLARE_SHOWDOWN');
    expect(showdowns).toHaveLength(0);
  });

  it('cannot declare showdown when retreat active', () => {
    const { state, cardDefs, playerId } = makeLegalMoveSetup({
      battlefields: [{
        id: 'bf_1',
        units: [
          { ownerId: 'p1' },
          { ownerId: 'p2' },
        ],
      }],
      retreat: { phase: 'PENDING', battlefieldId: 'bf_1', retreatingPlayerId: 'p1', retreatingUnitId: 'u1' } as any,
    });

    const moves = getLegalMoves(state, playerId, cardDefs);
    const showdowns = getMovesOfType(moves, 'DECLARE_SHOWDOWN');
    expect(showdowns).toHaveLength(0);
  });

  it('showdown available at multiple battlefields', () => {
    const { state, cardDefs, playerId } = makeLegalMoveSetup({
      battlefields: [
        { id: 'bf_1', units: [{ ownerId: 'p1' }, { ownerId: 'p2' }] },
        { id: 'bf_2', units: [{ ownerId: 'p1' }, { ownerId: 'p2' }] },
      ],
    });

    const moves = getLegalMoves(state, playerId, cardDefs);
    const showdowns = getMovesOfType(moves, 'DECLARE_SHOWDOWN');
    expect(showdowns).toHaveLength(2);
  });
});

// ════════════════════════════════════════════════════════════════════
// Non-active player
// ════════════════════════════════════════════════════════════════════

describe('Non-active player', () => {
  it('non-active player has no moves outside chain', () => {
    const { state, cardDefs, playerId } = makeLegalMoveSetup({
      handCards: [{ def: { cardType: CardType.UNIT as any, energyCost: 0 } }],
      activePlayerIndex: 1, // opponent is active
    });

    const moves = getLegalMoves(state, playerId, cardDefs);
    expect(moves).toHaveLength(0);
  });
});

// ════════════════════════════════════════════════════════════════════
// Rune tapping and recycling
// ════════════════════════════════════════════════════════════════════

describe('Rune management', () => {
  it('TAP_RUNE available for ready runes', () => {
    const { state, cardDefs, playerId } = makeLegalMoveSetup({
      runePoolCount: 3,
    });

    const moves = getLegalMoves(state, playerId, cardDefs);
    const tapMoves = getMovesOfType(moves, 'TAP_RUNE');
    expect(tapMoves).toHaveLength(3);
  });

  it('RECYCLE_RUNE available for all runes in pool', () => {
    const { state, cardDefs, playerId } = makeLegalMoveSetup({
      runePoolCount: 2,
    });

    const moves = getLegalMoves(state, playerId, cardDefs);
    const recycleMoves = getMovesOfType(moves, 'RECYCLE_RUNE');
    expect(recycleMoves).toHaveLength(2);
  });

  it('no TAP_RUNE when no runes', () => {
    const { state, cardDefs, playerId } = makeLegalMoveSetup({
      runePoolCount: 0,
    });

    const moves = getLegalMoves(state, playerId, cardDefs);
    const tapMoves = getMovesOfType(moves, 'TAP_RUNE');
    expect(tapMoves).toHaveLength(0);
  });
});
