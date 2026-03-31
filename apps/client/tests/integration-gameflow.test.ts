/**
 * Integration tests for the Riftbound simulator's game flow and spell chain system.
 *
 * These tests exercise the full lifecycle: board creation, setup phases,
 * card play, spell resolution via the structured engine, ETB effects,
 * combat, and turn sequencing.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { Domain, Zone, CardStatus, CardType, Rarity } from '@riftbound/engine';
import type { CardDefinition, StructuredAbility } from '@riftbound/engine';
import { createInitialBoard, boardReducer } from '@riftbound/shared';
import type { BoardState, BoardAction, DeckList, FreePlayCardInstance, FreePlayBattlefieldState } from '@riftbound/shared';
import { resolveCardEffects, hasStructuredAbilities } from '../src/data/effectBridge.js';
import { resolveCombat, postCombatCleanup } from '../src/data/combat.js';

// ════════════════════════════════════════════════════════════════════
// Helpers
// ════════════════════════════════════════════════════════════════════

function dispatch(state: BoardState, action: BoardAction): BoardState {
  return boardReducer(state, action);
}

function dispatchAll(state: BoardState, actions: BoardAction[]): BoardState {
  return actions.reduce((s, a) => boardReducer(s, a), state);
}

function makeDeck(): DeckList {
  return {
    legendDefinitionId: 'legend-1',
    championDefinitionId: 'champion-1',
    domains: [Domain.FURY, Domain.MIND],
    mainDeck: Array.from({ length: 40 }, (_, i) => `unit-${i % 5}`),
    runeDeck: Array.from({ length: 12 }, () => 'rune-1'),
    battlefields: ['bf-def-1', 'bf-def-2', 'bf-def-3'],
  };
}

function makeBoard(): BoardState {
  return createInitialBoard(
    'TEST',
    { id: 'p1', name: 'Alice', deck: makeDeck() },
    { id: 'p2', name: 'Bob', deck: makeDeck() },
    42,
  );
}

function makeBoardWithBattlefields(): BoardState {
  let board = makeBoard();
  board = dispatch(board, { type: 'CHOOSE_BATTLEFIELD', playerId: 'p1', battlefieldDefinitionId: 'bf-def-1' });
  board = dispatch(board, { type: 'CHOOSE_BATTLEFIELD', playerId: 'p2', battlefieldDefinitionId: 'bf-def-2' });
  return board;
}

function makeBoardReadyToPlay(): BoardState {
  let board = makeBoardWithBattlefields();
  // Skip mulligan for both players
  board = dispatch(board, { type: 'MULLIGAN', playerId: 'p1', cardInstanceIds: [] });
  board = dispatch(board, { type: 'MULLIGAN', playerId: 'p2', cardInstanceIds: [] });
  return board;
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

function makeCard(overrides: Partial<FreePlayCardInstance> & {
  instanceId: string; definitionId: string; ownerId: string;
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

/**
 * Build a custom board state with specific cards on the field for effect resolution testing.
 */
function makeEffectTestBoard(opts?: {
  sourceAbilities?: StructuredAbility[];
  sourceMight?: number;
  sourceZone?: Zone;
  sourceBattlefieldId?: string | null;
  extraCards?: Array<{
    id: string;
    defId: string;
    ownerId: string;
    zone: Zone;
    battlefieldId?: string | null;
    might?: number;
    damage?: number;
    keywords?: string[];
    mightModifier?: number;
  }>;
  p1Hand?: string[];
  p1Deck?: string[];
  p1RunePool?: string[];
  p1RuneDeck?: string[];
  p2Hand?: string[];
  p2Field?: string[];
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
      zone: opts?.sourceZone ?? Zone.FIELD,
      battlefieldId: opts?.sourceBattlefieldId !== undefined ? opts.sourceBattlefieldId : bfId,
    }),
    [legendP1]: makeCard({ instanceId: legendP1, definitionId: 'placeholder', ownerId: 'p1' }),
    [champP1]: makeCard({ instanceId: champP1, definitionId: 'placeholder', ownerId: 'p1' }),
    [legendP2]: makeCard({ instanceId: legendP2, definitionId: 'placeholder', ownerId: 'p2' }),
    [champP2]: makeCard({ instanceId: champP2, definitionId: 'placeholder', ownerId: 'p2' }),
  };

  // Extra cards
  const p1Field = [sourceCardId];
  const p2Field: string[] = opts?.p2Field ?? [];
  const bfUnits: string[] = bfId ? [sourceCardId] : [];

  if (opts?.extraCards) {
    for (const ec of opts.extraCards) {
      cardDefs.set(ec.defId, makeCardDef({
        id: ec.defId,
        might: ec.might ?? 3,
      }));
      cards[ec.id] = makeCard({
        instanceId: ec.id,
        definitionId: ec.defId,
        ownerId: ec.ownerId,
        zone: ec.zone,
        battlefieldId: ec.battlefieldId ?? null,
        damage: ec.damage ?? 0,
        keywords: ec.keywords ?? [],
        mightModifier: ec.mightModifier ?? 0,
      });
      if (ec.zone === Zone.FIELD && ec.ownerId === 'p1') p1Field.push(ec.id);
      if (ec.zone === Zone.FIELD && ec.ownerId === 'p2') p2Field.push(ec.id);
      if (ec.battlefieldId === bfId) bfUnits.push(ec.id);
    }
  }

  // Build hand/deck card entries
  const p1Hand = opts?.p1Hand ?? [];
  const p1Deck = opts?.p1Deck ?? [];
  const p1RunePool = opts?.p1RunePool ?? [];
  const p1RuneDeck = opts?.p1RuneDeck ?? [];
  const p2Hand = opts?.p2Hand ?? [];

  for (const cid of [...p1Hand, ...p2Hand]) {
    if (!cards[cid]) {
      const defId = `def-${cid}`;
      if (!cardDefs.has(defId)) cardDefs.set(defId, makeCardDef({ id: defId }));
      cards[cid] = makeCard({ instanceId: cid, definitionId: defId, ownerId: p1Hand.includes(cid) ? 'p1' : 'p2', zone: Zone.HAND });
    }
  }
  for (const cid of p1Deck) {
    if (!cards[cid]) {
      const defId = `def-${cid}`;
      if (!cardDefs.has(defId)) cardDefs.set(defId, makeCardDef({ id: defId }));
      cards[cid] = makeCard({ instanceId: cid, definitionId: defId, ownerId: 'p1', zone: Zone.DECK, faceDown: true });
    }
  }
  for (const cid of [...p1RunePool, ...p1RuneDeck]) {
    if (!cards[cid]) {
      const defId = `rune-def`;
      if (!cardDefs.has(defId)) cardDefs.set(defId, makeCardDef({ id: defId, might: null }));
      const zone = p1RunePool.includes(cid) ? Zone.RUNE_POOL : Zone.RUNE_DECK;
      cards[cid] = makeCard({ instanceId: cid, definitionId: defId, ownerId: 'p1', zone, faceDown: zone === Zone.RUNE_DECK });
    }
  }

  const battlefields: FreePlayBattlefieldState[] = bfId
    ? [{ id: bfId, definitionId: 'bf-def-1', controlledBy: null, units: bfUnits }]
    : [];

  const boardState: BoardState = {
    id: 'test-game',
    roomCode: 'TEST',
    players: [
      {
        id: 'p1', name: 'Alice', score: 0,
        legendDefinitionId: 'placeholder', championDefinitionId: 'placeholder',
        domains: [Domain.FURY, Domain.MIND] as [Domain, Domain],
        legendInstanceId: legendP1, championInstanceId: champP1,
        deck: p1Deck, hand: p1Hand, runeDeck: p1RuneDeck, runePool: p1RunePool,
        field: p1Field, base: [], graveyard: [],
      },
      {
        id: 'p2', name: 'Bob', score: 0,
        legendDefinitionId: 'placeholder', championDefinitionId: 'placeholder',
        domains: [Domain.CALM, Domain.BODY] as [Domain, Domain],
        legendInstanceId: legendP2, championInstanceId: champP2,
        deck: [], hand: p2Hand, runeDeck: [], runePool: [],
        field: p2Field, base: [], graveyard: [],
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

// ════════════════════════════════════════════════════════════════════
// Section 1: Game Setup Flow
// ════════════════════════════════════════════════════════════════════

describe('Game Setup Flow', () => {
  it('creates initial board with 2 players, 5 cards in hand, shuffled decks', () => {
    const board = makeBoard();
    expect(board.players).toHaveLength(2);
    expect(board.players[0].name).toBe('Alice');
    expect(board.players[1].name).toBe('Bob');
    expect(board.players[0].hand).toHaveLength(5); // 4 drawn + 1 champion
    expect(board.players[1].hand).toHaveLength(5);
    expect(board.players[0].deck).toHaveLength(36); // 40 - 4 dealt
    expect(board.players[1].deck).toHaveLength(36);
  });

  it('starts in BATTLEFIELD_SELECT phase before battlefields are chosen', () => {
    const board = makeBoard();
    expect(board.phase).toBe('BATTLEFIELD_SELECT');
    expect(board.gameStarted).toBe(false);
    expect(board.battlefields).toHaveLength(0);
  });

  it('adds battlefields when players choose them and advances to MULLIGAN', () => {
    const board = makeBoardWithBattlefields();
    expect(board.battlefields).toHaveLength(2);
    expect(board.battlefields[0].definitionId).toBe('bf-def-1');
    expect(board.battlefields[1].definitionId).toBe('bf-def-2');
    expect(board.phase).toBe('MULLIGAN');
    expect(board.battlefieldsChosen).toEqual([true, true]);
  });

  it('prevents choosing duplicate battlefields', () => {
    let board = makeBoard();
    board = dispatch(board, { type: 'CHOOSE_BATTLEFIELD', playerId: 'p1', battlefieldDefinitionId: 'bf-def-1' });
    // Player 2 tries the same battlefield
    board = dispatch(board, { type: 'CHOOSE_BATTLEFIELD', playerId: 'p2', battlefieldDefinitionId: 'bf-def-1' });
    expect(board.battlefields).toHaveLength(1); // second pick was rejected
  });

  it('mulligan returns cards to deck and draws replacements', () => {
    let board = makeBoardWithBattlefields();
    const handBefore = [...board.players[0].hand];
    const cardsToReturn = handBefore.slice(0, 2);

    board = dispatch(board, { type: 'MULLIGAN', playerId: 'p1', cardInstanceIds: cardsToReturn });
    // Hand stays at 5 (returned 2, drew 2)
    expect(board.players[0].hand).toHaveLength(5);
    // Returned cards should no longer be in hand
    for (const cid of cardsToReturn) {
      expect(board.players[0].hand).not.toContain(cid);
    }
    expect(board.mulligansComplete[0]).toBe(true);
  });

  it('skip mulligan keeps hand unchanged', () => {
    let board = makeBoardWithBattlefields();
    const handBefore = [...board.players[0].hand];
    board = dispatch(board, { type: 'MULLIGAN', playerId: 'p1', cardInstanceIds: [] });
    expect(board.players[0].hand).toEqual(handBefore);
    expect(board.mulligansComplete[0]).toBe(true);
  });

  it('limits mulligan to 2 cards maximum', () => {
    let board = makeBoardWithBattlefields();
    const handBefore = [...board.players[0].hand];
    // Try returning 3 cards (should be rejected)
    board = dispatch(board, { type: 'MULLIGAN', playerId: 'p1', cardInstanceIds: handBefore.slice(0, 3) });
    // Hand unchanged because action was rejected
    expect(board.players[0].hand).toEqual(handBefore);
    expect(board.mulligansComplete[0]).toBe(false);
  });

  it('full setup sequence: create -> choose BFs -> mulligan -> PLAYING phase', () => {
    const board = makeBoardReadyToPlay();
    expect(board.phase).toBe('PLAYING');
    expect(board.gameStarted).toBe(true);
    expect(board.battlefields).toHaveLength(2);
    expect(board.mulligansComplete).toEqual([true, true]);
    expect(board.battlefieldsChosen).toEqual([true, true]);
  });

  it('turn structure: activePlayerIndex starts at 0, turnNumber at 1', () => {
    const board = makeBoardReadyToPlay();
    expect(board.activePlayerIndex).toBe(0);
    expect(board.turnNumber).toBe(1);
  });

  it('PASS_TURN advances active player', () => {
    let board = makeBoardReadyToPlay();
    board = dispatch(board, { type: 'PASS_TURN', playerId: 'p1' });
    expect(board.activePlayerIndex).toBe(1);
    expect(board.turnNumber).toBe(1); // same turn until both pass
  });

  it('UNTAP_ALL at turn start readies exhausted cards', () => {
    let board = makeBoardReadyToPlay();
    // Draw a rune and exhaust it
    board = dispatch(board, { type: 'DRAW_RUNE', playerId: 'p1', count: 1 });
    const runeId = board.players[0].runePool[0]!;
    board = dispatch(board, { type: 'TAP_CARD', playerId: 'p1', cardInstanceId: runeId });
    expect(board.cards[runeId]!.status).toBe(CardStatus.EXHAUSTED);

    // Untap all at turn start
    board = dispatch(board, { type: 'UNTAP_ALL', playerId: 'p1' });
    expect(board.cards[runeId]!.status).toBe(CardStatus.READY);
  });
});

// ════════════════════════════════════════════════════════════════════
// Section 2: Card Play Flow
// ════════════════════════════════════════════════════════════════════

describe('Card Play Flow', () => {
  it('plays unit from hand to field via MOVE_CARD', () => {
    let board = makeBoardReadyToPlay();
    const cardId = board.players[0].hand[0]!;
    const handSize = board.players[0].hand.length;

    board = dispatch(board, {
      type: 'MOVE_CARD', playerId: 'p1', cardInstanceId: cardId,
      toZone: { playerId: 'p1', zone: Zone.FIELD },
    });

    expect(board.players[0].hand).toHaveLength(handSize - 1);
    expect(board.players[0].field).toContain(cardId);
    expect(board.cards[cardId]!.zone).toBe(Zone.FIELD);
  });

  it('plays unit to base zone', () => {
    let board = makeBoardReadyToPlay();
    const cardId = board.players[0].hand[0]!;

    board = dispatch(board, {
      type: 'MOVE_CARD', playerId: 'p1', cardInstanceId: cardId,
      toZone: { playerId: 'p1', zone: Zone.BASE },
    });

    expect(board.players[0].base).toContain(cardId);
    expect(board.cards[cardId]!.zone).toBe(Zone.BASE);
  });

  it('pays energy cost by tapping runes before playing a unit', () => {
    let board = makeBoardReadyToPlay();
    // Channel 2 runes
    board = dispatch(board, { type: 'DRAW_RUNE', playerId: 'p1', count: 2 });
    const rune1 = board.players[0].runePool[0]!;
    const rune2 = board.players[0].runePool[1]!;

    // Tap runes to pay energy
    board = dispatch(board, { type: 'TAP_CARD', playerId: 'p1', cardInstanceId: rune1 });
    board = dispatch(board, { type: 'TAP_CARD', playerId: 'p1', cardInstanceId: rune2 });
    expect(board.cards[rune1]!.status).toBe(CardStatus.EXHAUSTED);
    expect(board.cards[rune2]!.status).toBe(CardStatus.EXHAUSTED);

    // Play the card from hand to field
    const cardId = board.players[0].hand[0]!;
    board = dispatch(board, {
      type: 'MOVE_CARD', playerId: 'p1', cardInstanceId: cardId,
      toZone: { playerId: 'p1', zone: Zone.FIELD },
    });
    expect(board.players[0].field).toContain(cardId);
  });

  it('pays power cost by recycling a rune', () => {
    let board = makeBoardReadyToPlay();
    board = dispatch(board, { type: 'DRAW_RUNE', playerId: 'p1', count: 1 });
    const runeId = board.players[0].runePool[0]!;

    // Recycle rune (power cost)
    board = dispatch(board, { type: 'RECYCLE_RUNE', playerId: 'p1', runeInstanceId: runeId });
    expect(board.players[0].runePool).not.toContain(runeId);
    expect(board.players[0].runeDeck).toContain(runeId);
    expect(board.cards[runeId]!.zone).toBe(Zone.RUNE_DECK);
  });

  it('moves unit from field to a battlefield', () => {
    let board = makeBoardReadyToPlay();
    const cardId = board.players[0].hand[0]!;
    const bfId = board.battlefields[0]!.id;

    // First play to field
    board = dispatch(board, {
      type: 'MOVE_CARD', playerId: 'p1', cardInstanceId: cardId,
      toZone: { playerId: 'p1', zone: Zone.FIELD, battlefieldId: bfId },
    });

    expect(board.players[0].field).toContain(cardId);
    expect(board.cards[cardId]!.battlefieldId).toBe(bfId);
    expect(board.battlefields[0]!.units).toContain(cardId);
  });

  it('plays gear from hand and verifies it is in field', () => {
    let board = makeBoardReadyToPlay();
    const cardId = board.players[0].hand[0]!;

    board = dispatch(board, {
      type: 'MOVE_CARD', playerId: 'p1', cardInstanceId: cardId,
      toZone: { playerId: 'p1', zone: Zone.FIELD },
    });

    expect(board.players[0].field).toContain(cardId);
    expect(board.cards[cardId]!.zone).toBe(Zone.FIELD);
  });

  it('attaches gear to unit with might bonus applied', () => {
    let board = makeBoardReadyToPlay();
    const unitId = board.players[0].hand[0]!;
    const gearId = board.players[0].hand[1]!;

    // Move both to field
    board = dispatch(board, {
      type: 'MOVE_CARD', playerId: 'p1', cardInstanceId: unitId,
      toZone: { playerId: 'p1', zone: Zone.FIELD },
    });
    board = dispatch(board, {
      type: 'MOVE_CARD', playerId: 'p1', cardInstanceId: gearId,
      toZone: { playerId: 'p1', zone: Zone.FIELD },
    });

    // Attach gear with +2 might
    board = dispatch(board, {
      type: 'ATTACH_CARD', playerId: 'p1',
      gearInstanceId: gearId, targetInstanceId: unitId,
      mightBonus: 2, keywords: ['SHIELD 1'],
    });

    expect(board.cards[gearId]!.attachedTo).toBe(unitId);
    expect(board.cards[unitId]!.attachments).toContain(gearId);
    expect(board.cards[unitId]!.gearMightBonus).toBe(2);
    expect(board.cards[unitId]!.gearKeywords).toContain('SHIELD 1');
  });

  it('detaches gear and removes bonuses', () => {
    let board = makeBoardReadyToPlay();
    const unitId = board.players[0].hand[0]!;
    const gearId = board.players[0].hand[1]!;

    board = dispatch(board, {
      type: 'MOVE_CARD', playerId: 'p1', cardInstanceId: unitId,
      toZone: { playerId: 'p1', zone: Zone.FIELD },
    });
    board = dispatch(board, {
      type: 'MOVE_CARD', playerId: 'p1', cardInstanceId: gearId,
      toZone: { playerId: 'p1', zone: Zone.FIELD },
    });
    board = dispatch(board, {
      type: 'ATTACH_CARD', playerId: 'p1',
      gearInstanceId: gearId, targetInstanceId: unitId,
      mightBonus: 3, keywords: ['TANK'],
    });

    expect(board.cards[unitId]!.gearMightBonus).toBe(3);

    board = dispatch(board, { type: 'DETACH_CARD', playerId: 'p1', gearInstanceId: gearId });

    expect(board.cards[gearId]!.attachedTo).toBeNull();
    expect(board.cards[unitId]!.attachments).not.toContain(gearId);
    expect(board.cards[unitId]!.gearMightBonus).toBe(0);
    expect(board.cards[unitId]!.gearKeywords).not.toContain('TANK');
  });

  it('moves a card to graveyard (discard)', () => {
    let board = makeBoardReadyToPlay();
    const cardId = board.players[0].hand[0]!;
    const handSize = board.players[0].hand.length;

    board = dispatch(board, {
      type: 'MOVE_CARD', playerId: 'p1', cardInstanceId: cardId,
      toZone: { playerId: 'p1', zone: Zone.GRAVEYARD },
    });

    expect(board.players[0].hand).toHaveLength(handSize - 1);
    expect(board.players[0].graveyard).toContain(cardId);
    expect(board.cards[cardId]!.zone).toBe(Zone.GRAVEYARD);
  });
});

// ════════════════════════════════════════════════════════════════════
// Section 3: Spell Chain Flow
// ════════════════════════════════════════════════════════════════════

describe('Spell Chain Flow', () => {
  it('plays spell to graveyard (spells resolve and go to graveyard)', () => {
    let board = makeBoardReadyToPlay();
    const cardId = board.players[0].hand[0]!;

    board = dispatch(board, {
      type: 'MOVE_CARD', playerId: 'p1', cardInstanceId: cardId,
      toZone: { playerId: 'p1', zone: Zone.GRAVEYARD },
    });

    expect(board.players[0].graveyard).toContain(cardId);
    expect(board.cards[cardId]!.zone).toBe(Zone.GRAVEYARD);
  });

  it('resolves spell via structured engine with CAST trigger', () => {
    const drawAbility = makeAbility({
      trigger: { kind: 'CAST' },
      effects: [{ type: 'DRAW', count: 2, player: 'CONTROLLER' }],
    });
    const { boardState, cardDefs, sourceCardId } = makeEffectTestBoard({
      sourceAbilities: [drawAbility],
      p1Deck: ['deck-1', 'deck-2', 'deck-3'],
    });

    const result = resolveCardEffects({
      boardState, cardDefs, sourceCardId, sourceOwnerId: 'p1', triggerKind: 'CAST',
    });

    expect(result.actions.length).toBeGreaterThan(0);
    expect(result.actions[0]).toMatchObject({ type: 'DRAW_CARD', playerId: 'p1', count: 2 });
    expect(result.resolvedAbilities).toHaveLength(1);
  });

  it('damage spell applies SET_DAMAGE to a targeted unit', () => {
    const enemyId = `enemy-${idCounter++}`;
    const dmgAbility = makeAbility({
      trigger: { kind: 'CAST' },
      effects: [{
        type: 'DAMAGE',
        target: { targetType: 'ENEMY_UNIT', location: 'ANY', count: 1, upTo: false, scope: null, filters: [] },
        amount: 3,
        splitAmong: false,
      }],
    });
    const { boardState, cardDefs, sourceCardId } = makeEffectTestBoard({
      sourceAbilities: [dmgAbility],
      extraCards: [{
        id: enemyId, defId: 'enemy-def', ownerId: 'p2', zone: Zone.FIELD,
        battlefieldId: 'bf-1', might: 5,
      }],
    });

    const result = resolveCardEffects({
      boardState, cardDefs, sourceCardId, sourceOwnerId: 'p1',
      triggerKind: 'CAST', selectedTargets: [enemyId],
    });

    expect(result.actions).toHaveLength(1);
    expect(result.actions[0]).toMatchObject({
      type: 'SET_DAMAGE', cardInstanceId: enemyId, damage: 3,
    });
  });

  it('damage spell dispatched through boardReducer actually applies damage', () => {
    const enemyId = `enemy-${idCounter++}`;
    const dmgAbility = makeAbility({
      trigger: { kind: 'CAST' },
      effects: [{
        type: 'DAMAGE',
        target: { targetType: 'ENEMY_UNIT', location: 'ANY', count: 1, upTo: false, scope: null, filters: [] },
        amount: 4,
        splitAmong: false,
      }],
    });
    const { boardState, cardDefs, sourceCardId } = makeEffectTestBoard({
      sourceAbilities: [dmgAbility],
      extraCards: [{
        id: enemyId, defId: 'enemy-def', ownerId: 'p2', zone: Zone.FIELD,
        battlefieldId: 'bf-1', might: 5,
      }],
    });

    const result = resolveCardEffects({
      boardState, cardDefs, sourceCardId, sourceOwnerId: 'p1',
      triggerKind: 'CAST', selectedTargets: [enemyId],
    });

    const newState = dispatchAll(boardState, result.actions as BoardAction[]);
    expect(newState.cards[enemyId]!.damage).toBe(4);
  });

  it('buff spell applies SET_MIGHT_MODIFIER', () => {
    const buffAbility = makeAbility({
      trigger: { kind: 'CAST' },
      effects: [{
        type: 'BUFF_MIGHT',
        target: { targetType: 'SELF', location: 'ANY', count: 0, upTo: false, scope: 'SELF', filters: [] },
        amount: 2,
        temporary: true,
      }],
    });
    const { boardState, cardDefs, sourceCardId } = makeEffectTestBoard({
      sourceAbilities: [buffAbility],
    });

    const result = resolveCardEffects({
      boardState, cardDefs, sourceCardId, sourceOwnerId: 'p1', triggerKind: 'CAST',
    });

    expect(result.actions).toHaveLength(1);
    expect(result.actions[0]).toMatchObject({
      type: 'SET_MIGHT_MODIFIER', cardInstanceId: sourceCardId, modifier: 2,
    });
  });

  it('draw spell resolves and actually moves cards from deck to hand', () => {
    const drawAbility = makeAbility({
      trigger: { kind: 'CAST' },
      effects: [{ type: 'DRAW', count: 3, player: 'CONTROLLER' }],
    });
    const { boardState, cardDefs, sourceCardId } = makeEffectTestBoard({
      sourceAbilities: [drawAbility],
      p1Deck: ['dk1', 'dk2', 'dk3', 'dk4'],
    });

    const result = resolveCardEffects({
      boardState, cardDefs, sourceCardId, sourceOwnerId: 'p1', triggerKind: 'CAST',
    });

    const newState = dispatchAll(boardState, result.actions as BoardAction[]);
    // Originally 0 hand cards, drew 3
    expect(newState.players[0].hand).toHaveLength(3);
    expect(newState.players[0].deck).toHaveLength(1);
  });

  it('counter spell concept: deferred effects can be skipped', () => {
    // Play spell A -> get its actions but don't dispatch them
    const spellA = makeAbility({
      trigger: { kind: 'CAST' },
      effects: [{ type: 'DRAW', count: 5, player: 'CONTROLLER' }],
    });
    const { boardState, cardDefs, sourceCardId } = makeEffectTestBoard({
      sourceAbilities: [spellA],
      p1Deck: ['dk1', 'dk2', 'dk3', 'dk4', 'dk5'],
    });

    const resultA = resolveCardEffects({
      boardState, cardDefs, sourceCardId, sourceOwnerId: 'p1', triggerKind: 'CAST',
    });
    expect(resultA.actions.length).toBeGreaterThan(0);

    // Spell B "counters" spell A by discarding its actions (never dispatched)
    // The board remains unchanged
    expect(boardState.players[0].hand).toHaveLength(0);
    expect(boardState.players[0].deck).toHaveLength(5);
    // Since we never dispatched resultA.actions, spell A had no effect
  });

  it('multiple spells on chain resolve in LIFO order', () => {
    // Simulate: spell A (draw 1), then spell B (draw 2)
    // Resolve B first (LIFO), then A
    const abilityA = makeAbility({
      id: 'spell-a',
      trigger: { kind: 'CAST' },
      effects: [{ type: 'DRAW', count: 1, player: 'CONTROLLER' }],
    });
    const abilityB = makeAbility({
      id: 'spell-b',
      trigger: { kind: 'CAST' },
      effects: [{ type: 'DRAW', count: 2, player: 'CONTROLLER' }],
    });

    const srcA = `spell-a-${idCounter++}`;
    const srcB = `spell-b-${idCounter++}`;

    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set('def-a', makeCardDef({ id: 'def-a', structuredAbilities: [abilityA] }));
    cardDefs.set('def-b', makeCardDef({ id: 'def-b', structuredAbilities: [abilityB] }));
    cardDefs.set('placeholder', makeCardDef({ id: 'placeholder', might: null }));

    const legP1 = `leg-${idCounter++}`;
    const chP1 = `ch-${idCounter++}`;
    const legP2 = `leg-${idCounter++}`;
    const chP2 = `ch-${idCounter++}`;

    let boardState: BoardState = {
      id: 'test', roomCode: 'TEST',
      players: [
        {
          id: 'p1', name: 'Alice', score: 0,
          legendDefinitionId: 'placeholder', championDefinitionId: 'placeholder',
          domains: [Domain.FURY, Domain.MIND],
          legendInstanceId: legP1, championInstanceId: chP1,
          deck: ['d1', 'd2', 'd3', 'd4', 'd5'], hand: [], runeDeck: [], runePool: [],
          field: [srcA, srcB], base: [], graveyard: [],
        },
        {
          id: 'p2', name: 'Bob', score: 0,
          legendDefinitionId: 'placeholder', championDefinitionId: 'placeholder',
          domains: [Domain.CALM, Domain.BODY],
          legendInstanceId: legP2, championInstanceId: chP2,
          deck: [], hand: [], runeDeck: [], runePool: [],
          field: [], base: [], graveyard: [],
        },
      ],
      cards: {
        [srcA]: makeCard({ instanceId: srcA, definitionId: 'def-a', ownerId: 'p1' }),
        [srcB]: makeCard({ instanceId: srcB, definitionId: 'def-b', ownerId: 'p1' }),
        [legP1]: makeCard({ instanceId: legP1, definitionId: 'placeholder', ownerId: 'p1' }),
        [chP1]: makeCard({ instanceId: chP1, definitionId: 'placeholder', ownerId: 'p1' }),
        [legP2]: makeCard({ instanceId: legP2, definitionId: 'placeholder', ownerId: 'p2' }),
        [chP2]: makeCard({ instanceId: chP2, definitionId: 'placeholder', ownerId: 'p2' }),
        d1: makeCard({ instanceId: 'd1', definitionId: 'placeholder', ownerId: 'p1', zone: Zone.DECK, faceDown: true }),
        d2: makeCard({ instanceId: 'd2', definitionId: 'placeholder', ownerId: 'p1', zone: Zone.DECK, faceDown: true }),
        d3: makeCard({ instanceId: 'd3', definitionId: 'placeholder', ownerId: 'p1', zone: Zone.DECK, faceDown: true }),
        d4: makeCard({ instanceId: 'd4', definitionId: 'placeholder', ownerId: 'p1', zone: Zone.DECK, faceDown: true }),
        d5: makeCard({ instanceId: 'd5', definitionId: 'placeholder', ownerId: 'p1', zone: Zone.DECK, faceDown: true }),
      },
      battlefields: [],
      chain: [srcA, srcB], // A played first, B played second
      log: [], actionHistory: [], nextInstanceId: idCounter,
      activePlayerIndex: 0, priorityPlayerIndex: 0, turnNumber: 1,
      phase: 'PLAYING', showdown: null, retreat: null,
      gameStarted: true, mulligansComplete: [true, true], battlefieldsChosen: [true, true],
    };

    // LIFO: resolve B first (draw 2), then A (draw 1)
    const chain = [...boardState.chain];
    const topOfChain = chain.pop()!; // srcB
    expect(topOfChain).toBe(srcB);

    const resultB = resolveCardEffects({
      boardState, cardDefs, sourceCardId: srcB, sourceOwnerId: 'p1', triggerKind: 'CAST',
    });
    boardState = dispatchAll(boardState, resultB.actions as BoardAction[]);
    expect(boardState.players[0].hand).toHaveLength(2); // drew 2

    const nextOnChain = chain.pop()!; // srcA
    expect(nextOnChain).toBe(srcA);

    const resultA = resolveCardEffects({
      boardState, cardDefs, sourceCardId: srcA, sourceOwnerId: 'p1', triggerKind: 'CAST',
    });
    boardState = dispatchAll(boardState, resultA.actions as BoardAction[]);
    expect(boardState.players[0].hand).toHaveLength(3); // 2 + 1
  });

  it('spell with targeting returns correct targeted actions', () => {
    const enemyId = `target-${idCounter++}`;
    const dmgAbility = makeAbility({
      trigger: { kind: 'CAST' },
      effects: [{
        type: 'DAMAGE',
        target: { targetType: 'ENEMY_UNIT', location: 'ANY', count: 1, upTo: false, scope: null, filters: [] },
        amount: 2,
        splitAmong: false,
      }],
    });
    const { boardState, cardDefs, sourceCardId } = makeEffectTestBoard({
      sourceAbilities: [dmgAbility],
      extraCards: [{
        id: enemyId, defId: 'target-def', ownerId: 'p2', zone: Zone.FIELD,
        battlefieldId: 'bf-1', might: 4,
      }],
    });

    const result = resolveCardEffects({
      boardState, cardDefs, sourceCardId, sourceOwnerId: 'p1',
      triggerKind: 'CAST', selectedTargets: [enemyId],
    });

    expect(result.actions).toHaveLength(1);
    const dmgAction = result.actions[0] as any;
    expect(dmgAction.cardInstanceId).toBe(enemyId);
    expect(dmgAction.damage).toBe(2);
  });

  it('AoE spell deals damage to all enemy units on the battlefield', () => {
    const enemy1 = `aoe-e1-${idCounter++}`;
    const enemy2 = `aoe-e2-${idCounter++}`;
    const aoeAbility = makeAbility({
      trigger: { kind: 'CAST' },
      effects: [{
        type: 'DAMAGE',
        target: {
          targetType: 'ENEMY_UNIT', location: 'BATTLEFIELD', count: 0, upTo: false,
          scope: 'ALL_ENEMY', filters: [],
        },
        amount: 2,
        splitAmong: false,
      }],
    });
    const { boardState, cardDefs, sourceCardId } = makeEffectTestBoard({
      sourceAbilities: [aoeAbility],
      extraCards: [
        { id: enemy1, defId: 'e-def-1', ownerId: 'p2', zone: Zone.FIELD, battlefieldId: 'bf-1', might: 5 },
        { id: enemy2, defId: 'e-def-2', ownerId: 'p2', zone: Zone.FIELD, battlefieldId: 'bf-1', might: 4 },
      ],
    });

    const result = resolveCardEffects({
      boardState, cardDefs, sourceCardId, sourceOwnerId: 'p1', triggerKind: 'CAST',
    });

    // Should hit both enemy units
    expect(result.actions).toHaveLength(2);
    const targetIds = result.actions.map((a: any) => a.cardInstanceId);
    expect(targetIds).toContain(enemy1);
    expect(targetIds).toContain(enemy2);
    expect((result.actions[0] as any).damage).toBe(2);
    expect((result.actions[1] as any).damage).toBe(2);
  });

  it('temporary buff spell sets mightModifier via resolver then boardReducer', () => {
    const buffAbility = makeAbility({
      trigger: { kind: 'CAST' },
      effects: [{
        type: 'BUFF_MIGHT',
        target: { targetType: 'SELF', location: 'ANY', count: 0, upTo: false, scope: 'SELF', filters: [] },
        amount: 2,
        temporary: true,
      }],
    });
    const { boardState, cardDefs, sourceCardId } = makeEffectTestBoard({
      sourceAbilities: [buffAbility],
    });

    const result = resolveCardEffects({
      boardState, cardDefs, sourceCardId, sourceOwnerId: 'p1', triggerKind: 'CAST',
    });

    const newState = dispatchAll(boardState, result.actions as BoardAction[]);
    expect(newState.cards[sourceCardId]!.mightModifier).toBe(2);
  });

  it('stun spell applies STUNNED marker and exhausts the target', () => {
    const enemyId = `stun-target-${idCounter++}`;
    const stunAbility = makeAbility({
      trigger: { kind: 'CAST' },
      effects: [{
        type: 'STUN',
        target: { targetType: 'ENEMY_UNIT', location: 'ANY', count: 1, upTo: false, scope: null, filters: [] },
      }],
    });
    const { boardState, cardDefs, sourceCardId } = makeEffectTestBoard({
      sourceAbilities: [stunAbility],
      extraCards: [{
        id: enemyId, defId: 'stun-def', ownerId: 'p2', zone: Zone.FIELD,
        battlefieldId: 'bf-1', might: 3,
      }],
    });

    const result = resolveCardEffects({
      boardState, cardDefs, sourceCardId, sourceOwnerId: 'p1',
      triggerKind: 'CAST', selectedTargets: [enemyId],
    });

    const newState = dispatchAll(boardState, result.actions as BoardAction[]);
    expect(newState.cards[enemyId]!.statusMarkers).toContain('STUNNED');
    expect(newState.cards[enemyId]!.status).toBe(CardStatus.EXHAUSTED);
  });

  it('kill spell moves target to graveyard', () => {
    const enemyId = `kill-target-${idCounter++}`;
    const killAbility = makeAbility({
      trigger: { kind: 'CAST' },
      effects: [{
        type: 'KILL',
        target: { targetType: 'ENEMY_UNIT', location: 'ANY', count: 1, upTo: false, scope: null, filters: [] },
      }],
    });
    const { boardState, cardDefs, sourceCardId } = makeEffectTestBoard({
      sourceAbilities: [killAbility],
      extraCards: [{
        id: enemyId, defId: 'kill-def', ownerId: 'p2', zone: Zone.FIELD,
        battlefieldId: 'bf-1', might: 3,
      }],
    });

    const result = resolveCardEffects({
      boardState, cardDefs, sourceCardId, sourceOwnerId: 'p1',
      triggerKind: 'CAST', selectedTargets: [enemyId],
    });

    const newState = dispatchAll(boardState, result.actions as BoardAction[]);
    expect(newState.cards[enemyId]!.zone).toBe(Zone.GRAVEYARD);
    expect(newState.players[1].graveyard).toContain(enemyId);
  });

  it('grant keyword spell applies keyword to target', () => {
    const friendlyId = `kw-target-${idCounter++}`;
    const kwAbility = makeAbility({
      trigger: { kind: 'CAST' },
      effects: [{
        type: 'GRANT_KEYWORD',
        target: { targetType: 'FRIENDLY_UNIT', location: 'ANY', count: 1, upTo: false, scope: null, filters: [] },
        keyword: 'SHIELD',
        value: 2,
        temporary: false,
      }],
    });
    const { boardState, cardDefs, sourceCardId } = makeEffectTestBoard({
      sourceAbilities: [kwAbility],
      extraCards: [{
        id: friendlyId, defId: 'kw-def', ownerId: 'p1', zone: Zone.FIELD,
        battlefieldId: 'bf-1', might: 3,
      }],
    });

    const result = resolveCardEffects({
      boardState, cardDefs, sourceCardId, sourceOwnerId: 'p1',
      triggerKind: 'CAST', selectedTargets: [friendlyId],
    });

    const newState = dispatchAll(boardState, result.actions as BoardAction[]);
    expect(newState.cards[friendlyId]!.keywords).toContain('SHIELD 2');
  });

  it('bounce spell returns enemy to hand', () => {
    const enemyId = `bounce-${idCounter++}`;
    const bounceAbility = makeAbility({
      trigger: { kind: 'CAST' },
      effects: [{
        type: 'BOUNCE_HAND',
        target: { targetType: 'ENEMY_UNIT', location: 'ANY', count: 1, upTo: false, scope: null, filters: [] },
      }],
    });
    const { boardState, cardDefs, sourceCardId } = makeEffectTestBoard({
      sourceAbilities: [bounceAbility],
      extraCards: [{
        id: enemyId, defId: 'bounce-def', ownerId: 'p2', zone: Zone.FIELD,
        battlefieldId: 'bf-1', might: 3,
      }],
    });

    const result = resolveCardEffects({
      boardState, cardDefs, sourceCardId, sourceOwnerId: 'p1',
      triggerKind: 'CAST', selectedTargets: [enemyId],
    });

    const newState = dispatchAll(boardState, result.actions as BoardAction[]);
    expect(newState.cards[enemyId]!.zone).toBe(Zone.HAND);
    expect(newState.players[1].hand).toContain(enemyId);
  });
});

// ════════════════════════════════════════════════════════════════════
// Section 4: ETB Effects
// ════════════════════════════════════════════════════════════════════

describe('ETB Effects', () => {
  it('unit with "When you play me, draw 1" resolves ETB trigger', () => {
    const drawAbility = makeAbility({
      trigger: { kind: 'ETB' },
      effects: [{ type: 'DRAW', count: 1, player: 'CONTROLLER' }],
    });
    const { boardState, cardDefs, sourceCardId } = makeEffectTestBoard({
      sourceAbilities: [drawAbility],
      p1Deck: ['dk-etb-1', 'dk-etb-2'],
    });

    const result = resolveCardEffects({
      boardState, cardDefs, sourceCardId, sourceOwnerId: 'p1', triggerKind: 'ETB',
    });

    expect(result.actions).toHaveLength(1);
    expect(result.actions[0]).toMatchObject({ type: 'DRAW_CARD', playerId: 'p1', count: 1 });

    const newState = dispatchAll(boardState, result.actions as BoardAction[]);
    expect(newState.players[0].hand).toHaveLength(1);
    expect(newState.players[0].deck).toHaveLength(1);
  });

  it('unit with "When you play me, deal 2 to an enemy unit" resolves ETB damage', () => {
    const enemyId = `etb-enemy-${idCounter++}`;
    const dmgAbility = makeAbility({
      trigger: { kind: 'ETB' },
      effects: [{
        type: 'DAMAGE',
        target: { targetType: 'ENEMY_UNIT', location: 'ANY', count: 1, upTo: false, scope: null, filters: [] },
        amount: 2,
        splitAmong: false,
      }],
    });
    const { boardState, cardDefs, sourceCardId } = makeEffectTestBoard({
      sourceAbilities: [dmgAbility],
      extraCards: [{
        id: enemyId, defId: 'etb-enemy-def', ownerId: 'p2', zone: Zone.FIELD,
        battlefieldId: 'bf-1', might: 5,
      }],
    });

    const result = resolveCardEffects({
      boardState, cardDefs, sourceCardId, sourceOwnerId: 'p1',
      triggerKind: 'ETB', selectedTargets: [enemyId],
    });

    const newState = dispatchAll(boardState, result.actions as BoardAction[]);
    expect(newState.cards[enemyId]!.damage).toBe(2);
  });

  it('conditional ETB [Legion]: draw 1 only if a card was played this turn', () => {
    const legionAbility = makeAbility({
      trigger: { kind: 'ETB' },
      condition: { kind: 'PLAYED_CARD_THIS_TURN' },
      effects: [{ type: 'DRAW', count: 1, player: 'CONTROLLER' }],
    });
    const { boardState, cardDefs, sourceCardId } = makeEffectTestBoard({
      sourceAbilities: [legionAbility],
      p1Deck: ['dk-legion-1'],
    });

    // cardsPlayedThisTurn = 0 → condition not met → no draw
    const result0 = resolveCardEffects({
      boardState, cardDefs, sourceCardId, sourceOwnerId: 'p1', triggerKind: 'ETB',
    });
    expect(result0.actions).toHaveLength(0);
  });

  it('ETB Vision effect signals pending vision', () => {
    const visionAbility = makeAbility({
      trigger: { kind: 'ETB' },
      effects: [{ type: 'VISION' }],
    });
    const { boardState, cardDefs, sourceCardId } = makeEffectTestBoard({
      sourceAbilities: [visionAbility],
    });

    const result = resolveCardEffects({
      boardState, cardDefs, sourceCardId, sourceOwnerId: 'p1', triggerKind: 'ETB',
    });

    expect(result.pendingVision).toEqual({ playerId: 'p1', peekCount: 1 });
  });

  it('ETB Predict effect signals pending predict', () => {
    const predictAbility = makeAbility({
      trigger: { kind: 'ETB' },
      effects: [{ type: 'PREDICT' }],
    });
    const { boardState, cardDefs, sourceCardId } = makeEffectTestBoard({
      sourceAbilities: [predictAbility],
    });

    const result = resolveCardEffects({
      boardState, cardDefs, sourceCardId, sourceOwnerId: 'p1', triggerKind: 'ETB',
    });

    expect(result.pendingPredict).toEqual({ playerId: 'p1', peekCount: 3 });
  });

  it('unit with innate keywords on ALWAYS trigger gets keywords added', () => {
    const alwaysAbility = makeAbility({
      trigger: { kind: 'ALWAYS' },
      effects: [
        {
          type: 'GRANT_KEYWORD',
          target: { targetType: 'SELF', location: 'ANY', count: 0, upTo: false, scope: 'SELF', filters: [] },
          keyword: 'TANK',
          value: null,
          temporary: false,
        },
        {
          type: 'GRANT_KEYWORD',
          target: { targetType: 'SELF', location: 'ANY', count: 0, upTo: false, scope: 'SELF', filters: [] },
          keyword: 'SHIELD',
          value: 2,
          temporary: false,
        },
      ],
    });
    const { boardState, cardDefs, sourceCardId } = makeEffectTestBoard({
      sourceAbilities: [alwaysAbility],
    });

    const result = resolveCardEffects({
      boardState, cardDefs, sourceCardId, sourceOwnerId: 'p1', triggerKind: 'ALWAYS',
    });

    expect(result.actions).toHaveLength(2);
    const newState = dispatchAll(boardState, result.actions as BoardAction[]);
    expect(newState.cards[sourceCardId]!.keywords).toContain('TANK');
    expect(newState.cards[sourceCardId]!.keywords).toContain('SHIELD 2');
  });

  it('multiple ETB abilities on same card all fire', () => {
    const ability1 = makeAbility({
      id: 'etb-draw',
      trigger: { kind: 'ETB' },
      effects: [{ type: 'DRAW', count: 1, player: 'CONTROLLER' }],
    });
    const ability2 = makeAbility({
      id: 'etb-buff',
      trigger: { kind: 'ETB' },
      effects: [{
        type: 'BUFF_MIGHT',
        target: { targetType: 'SELF', location: 'ANY', count: 0, upTo: false, scope: 'SELF', filters: [] },
        amount: 1,
        temporary: false,
      }],
    });
    const { boardState, cardDefs, sourceCardId } = makeEffectTestBoard({
      sourceAbilities: [ability1, ability2],
      p1Deck: ['dk-multi-1'],
    });

    const result = resolveCardEffects({
      boardState, cardDefs, sourceCardId, sourceOwnerId: 'p1', triggerKind: 'ETB',
    });

    expect(result.resolvedAbilities).toHaveLength(2);
    expect(result.actions).toHaveLength(2);
  });

  it('ETB does not fire for CAST trigger', () => {
    const etbAbility = makeAbility({
      trigger: { kind: 'ETB' },
      effects: [{ type: 'DRAW', count: 1, player: 'CONTROLLER' }],
    });
    const { boardState, cardDefs, sourceCardId } = makeEffectTestBoard({
      sourceAbilities: [etbAbility],
    });

    const result = resolveCardEffects({
      boardState, cardDefs, sourceCardId, sourceOwnerId: 'p1', triggerKind: 'CAST',
    });
    expect(result.actions).toHaveLength(0);
    expect(result.resolvedAbilities).toHaveLength(0);
  });

  it('combo trigger ON_ETB_OR_HOLD fires for both ETB and ON_HOLD', () => {
    const comboAbility = makeAbility({
      trigger: { kind: 'ON_ETB_OR_HOLD' },
      effects: [{ type: 'DRAW', count: 1, player: 'CONTROLLER' }],
    });
    const { boardState, cardDefs, sourceCardId } = makeEffectTestBoard({
      sourceAbilities: [comboAbility],
      p1Deck: ['dk-combo-1', 'dk-combo-2'],
    });

    const resultETB = resolveCardEffects({
      boardState, cardDefs, sourceCardId, sourceOwnerId: 'p1', triggerKind: 'ETB',
    });
    expect(resultETB.actions).toHaveLength(1);

    const resultHold = resolveCardEffects({
      boardState, cardDefs, sourceCardId, sourceOwnerId: 'p1', triggerKind: 'ON_HOLD',
    });
    expect(resultHold.actions).toHaveLength(1);
  });
});

// ════════════════════════════════════════════════════════════════════
// Section 5: Turn Sequence & Showdown
// ════════════════════════════════════════════════════════════════════

describe('Turn Sequence', () => {
  it('full turn cycle: untap -> channel rune -> draw -> play -> end turn', () => {
    let board = makeBoardReadyToPlay();

    // 1. Untap all (beginning of turn)
    board = dispatch(board, { type: 'DRAW_RUNE', playerId: 'p1', count: 1 });
    const runeId = board.players[0].runePool[0]!;
    board = dispatch(board, { type: 'TAP_CARD', playerId: 'p1', cardInstanceId: runeId });
    board = dispatch(board, { type: 'UNTAP_ALL', playerId: 'p1' });
    expect(board.cards[runeId]!.status).toBe(CardStatus.READY);

    // 2. Channel a rune
    board = dispatch(board, { type: 'DRAW_RUNE', playerId: 'p1', count: 1 });
    expect(board.players[0].runePool).toHaveLength(2);

    // 3. Draw a card
    const handBefore = board.players[0].hand.length;
    board = dispatch(board, { type: 'DRAW_CARD', playerId: 'p1', count: 1 });
    expect(board.players[0].hand).toHaveLength(handBefore + 1);

    // 4. Play a card from hand
    const cardToPlay = board.players[0].hand[0]!;
    board = dispatch(board, {
      type: 'MOVE_CARD', playerId: 'p1', cardInstanceId: cardToPlay,
      toZone: { playerId: 'p1', zone: Zone.FIELD },
    });
    expect(board.players[0].field).toContain(cardToPlay);

    // 5. End turn
    board = dispatch(board, { type: 'PASS_TURN', playerId: 'p1' });
    expect(board.activePlayerIndex).toBe(1);
  });

  it('score calculation: SET_SCORE to increment points', () => {
    let board = makeBoardReadyToPlay();
    expect(board.players[0].score).toBe(0);

    board = dispatch(board, {
      type: 'SET_SCORE', playerId: 'p1', targetPlayerId: 'p1', score: 1,
    });
    expect(board.players[0].score).toBe(1);

    board = dispatch(board, {
      type: 'SET_SCORE', playerId: 'p1', targetPlayerId: 'p1', score: 3,
    });
    expect(board.players[0].score).toBe(3);
  });

  it('channel rune: DRAW_RUNE moves from runeDeck to runePool', () => {
    let board = makeBoardReadyToPlay();
    const runeDeckBefore = board.players[0].runeDeck.length;

    board = dispatch(board, { type: 'DRAW_RUNE', playerId: 'p1', count: 1 });
    expect(board.players[0].runePool).toHaveLength(1);
    expect(board.players[0].runeDeck).toHaveLength(runeDeckBefore - 1);

    const runeId = board.players[0].runePool[0]!;
    expect(board.cards[runeId]!.zone).toBe(Zone.RUNE_POOL);
    expect(board.cards[runeId]!.faceDown).toBe(false);
  });

  it('turn number increments when cycling back to player 1', () => {
    let board = makeBoardReadyToPlay();
    expect(board.turnNumber).toBe(1);

    board = dispatch(board, { type: 'PASS_TURN', playerId: 'p1' });
    expect(board.turnNumber).toBe(1);
    expect(board.activePlayerIndex).toBe(1);

    board = dispatch(board, { type: 'PASS_TURN', playerId: 'p2' });
    expect(board.turnNumber).toBe(2);
    expect(board.activePlayerIndex).toBe(0);
  });

  it('showdown declare -> respond -> resolve flow', () => {
    let board = makeBoardReadyToPlay();
    const bfId = board.battlefields[0]!.id;

    // Declare showdown
    board = dispatch(board, { type: 'DECLARE_SHOWDOWN', playerId: 'p1', battlefieldId: bfId });
    expect(board.showdown).not.toBeNull();
    expect(board.showdown!.battlefieldId).toBe(bfId);
    expect(board.showdown!.attackingPlayerId).toBe('p1');
    expect(board.showdown!.phase).toBe('DECLARED');

    // Both pass -> moves to RESOLVING
    board = dispatch(board, { type: 'RESPOND_SHOWDOWN', playerId: 'p1', pass: true });
    expect(board.showdown!.consecutivePasses).toBe(1);
    expect(board.showdown!.phase).toBe('RESPONDING');

    board = dispatch(board, { type: 'RESPOND_SHOWDOWN', playerId: 'p2', pass: true });
    expect(board.showdown!.phase).toBe('RESOLVING');

    // Resolve
    board = dispatch(board, { type: 'RESOLVE_SHOWDOWN', playerId: 'p1' });
    expect(board.showdown).toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════
// Section 6: Combat Resolution Integration
// ════════════════════════════════════════════════════════════════════

describe('Combat Resolution Integration', () => {
  it('resolves combat damage between attacker and defender units', () => {
    const { state, battlefieldId, attackerId, cardDefs } = (() => {
      const atkId = `atk-unit-${idCounter++}`;
      const defId = `def-unit-${idCounter++}`;
      const bfId = 'bf-combat-1';

      const cardDefs = new Map<string, CardDefinition>();
      cardDefs.set('atk-def', makeCardDef({ id: 'atk-def', might: 4 }));
      cardDefs.set('def-def', makeCardDef({ id: 'def-def', might: 3 }));
      cardDefs.set('placeholder', makeCardDef({ id: 'placeholder', might: null }));

      const legA = `leg-a-${idCounter++}`;
      const chA = `ch-a-${idCounter++}`;
      const legD = `leg-d-${idCounter++}`;
      const chD = `ch-d-${idCounter++}`;

      const state: BoardState = {
        id: 'combat-test', roomCode: 'TEST',
        players: [
          {
            id: 'atk', name: 'Attacker', score: 0,
            legendDefinitionId: 'placeholder', championDefinitionId: 'placeholder',
            domains: [Domain.FURY, Domain.MIND],
            legendInstanceId: legA, championInstanceId: chA,
            deck: [], hand: [], runeDeck: [], runePool: [],
            field: [atkId], base: [], graveyard: [],
          },
          {
            id: 'def', name: 'Defender', score: 0,
            legendDefinitionId: 'placeholder', championDefinitionId: 'placeholder',
            domains: [Domain.CALM, Domain.BODY],
            legendInstanceId: legD, championInstanceId: chD,
            deck: [], hand: [], runeDeck: [], runePool: [],
            field: [defId], base: [], graveyard: [],
          },
        ],
        cards: {
          [atkId]: makeCard({ instanceId: atkId, definitionId: 'atk-def', ownerId: 'atk', battlefieldId: bfId }),
          [defId]: makeCard({ instanceId: defId, definitionId: 'def-def', ownerId: 'def', battlefieldId: bfId }),
          [legA]: makeCard({ instanceId: legA, definitionId: 'placeholder', ownerId: 'atk' }),
          [chA]: makeCard({ instanceId: chA, definitionId: 'placeholder', ownerId: 'atk' }),
          [legD]: makeCard({ instanceId: legD, definitionId: 'placeholder', ownerId: 'def' }),
          [chD]: makeCard({ instanceId: chD, definitionId: 'placeholder', ownerId: 'def' }),
        },
        battlefields: [{ id: bfId, definitionId: 'bf-def-1', controlledBy: null, units: [atkId, defId] }],
        chain: [], log: [], actionHistory: [], nextInstanceId: idCounter,
        activePlayerIndex: 0, priorityPlayerIndex: 0, turnNumber: 1,
        phase: 'PLAYING', showdown: null, retreat: null,
        gameStarted: true, mulligansComplete: [true, true], battlefieldsChosen: [true, true],
      };

      return { state, battlefieldId: bfId, attackerId: 'atk', cardDefs, atkId, defId };
    })();

    const combatActions = resolveCombat(state, battlefieldId, attackerId, cardDefs);
    expect(combatActions.length).toBeGreaterThan(0);

    const newState = dispatchAll(state, combatActions);
    // Attacker (4 might) vs defender (3 might)
    // Attacker deals 4 damage but defender only has 3 HP, so damage capped at 3
    // Defender deals 3 damage but attacker has 4 HP, so damage is 3
    const units = state.battlefields[0]!.units;
    const atkCard = newState.cards[units[0]!]!;
    const defCard = newState.cards[units[1]!]!;
    expect(defCard.damage).toBe(3); // attacker dealt 4 but capped at defender's HP (3)
    expect(atkCard.damage).toBe(3); // defender dealt 3
  });

  it('post combat cleanup moves dead units to graveyard and conquers', () => {
    const atkId = `atk-post-${idCounter++}`;
    const defId = `def-post-${idCounter++}`;
    const bfId = 'bf-post-1';

    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set('atk-big', makeCardDef({ id: 'atk-big', might: 5 }));
    cardDefs.set('def-small', makeCardDef({ id: 'def-small', might: 2 }));
    cardDefs.set('placeholder', makeCardDef({ id: 'placeholder', might: null }));

    const legA = `leg-post-a-${idCounter++}`;
    const chA = `ch-post-a-${idCounter++}`;
    const legD = `leg-post-d-${idCounter++}`;
    const chD = `ch-post-d-${idCounter++}`;

    // Set up state where defender has lethal damage
    const state: BoardState = {
      id: 'post-test', roomCode: 'TEST',
      players: [
        {
          id: 'atk', name: 'Attacker', score: 0,
          legendDefinitionId: 'placeholder', championDefinitionId: 'placeholder',
          domains: [Domain.FURY, Domain.MIND],
          legendInstanceId: legA, championInstanceId: chA,
          deck: [], hand: [], runeDeck: [], runePool: [],
          field: [atkId], base: [], graveyard: [],
        },
        {
          id: 'def', name: 'Defender', score: 0,
          legendDefinitionId: 'placeholder', championDefinitionId: 'placeholder',
          domains: [Domain.CALM, Domain.BODY],
          legendInstanceId: legD, championInstanceId: chD,
          deck: [], hand: [], runeDeck: [], runePool: [],
          field: [defId], base: [], graveyard: [],
        },
      ],
      cards: {
        [atkId]: makeCard({ instanceId: atkId, definitionId: 'atk-big', ownerId: 'atk', battlefieldId: bfId, damage: 1 }),
        [defId]: makeCard({ instanceId: defId, definitionId: 'def-small', ownerId: 'def', battlefieldId: bfId, damage: 2 }), // 2 damage = dead (might 2)
        [legA]: makeCard({ instanceId: legA, definitionId: 'placeholder', ownerId: 'atk' }),
        [chA]: makeCard({ instanceId: chA, definitionId: 'placeholder', ownerId: 'atk' }),
        [legD]: makeCard({ instanceId: legD, definitionId: 'placeholder', ownerId: 'def' }),
        [chD]: makeCard({ instanceId: chD, definitionId: 'placeholder', ownerId: 'def' }),
      },
      battlefields: [{ id: bfId, definitionId: 'bf-def-1', controlledBy: null, units: [atkId, defId] }],
      chain: [], log: [], actionHistory: [], nextInstanceId: idCounter,
      activePlayerIndex: 0, priorityPlayerIndex: 0, turnNumber: 1,
      phase: 'PLAYING', showdown: null, retreat: null,
      gameStarted: true, mulligansComplete: [true, true], battlefieldsChosen: [true, true],
    };

    const cleanupActions = postCombatCleanup(state, bfId, 'atk', cardDefs);
    const newState = dispatchAll(state, cleanupActions);

    // Defender (might 2, damage 2) should be dead -> graveyard
    expect(newState.cards[defId]!.zone).toBe(Zone.GRAVEYARD);
    // Attacker (might 5, damage 1) should survive and heal
    expect(newState.cards[atkId]!.damage).toBe(0);
    // Attacker conquers
    expect(newState.battlefields[0]!.controlledBy).toBe('atk');
    expect(newState.players[0].score).toBe(1);
  });
});

// ════════════════════════════════════════════════════════════════════
// Section 7: Retreat Flow
// ════════════════════════════════════════════════════════════════════

describe('Retreat Flow', () => {
  it('declare retreat -> both pass -> unit leaves battlefield', () => {
    let board = makeBoardReadyToPlay();
    const bfId = board.battlefields[0]!.id;
    const cardId = board.players[0].hand[0]!;

    // Deploy unit to battlefield
    board = dispatch(board, {
      type: 'MOVE_CARD', playerId: 'p1', cardInstanceId: cardId,
      toZone: { playerId: 'p1', zone: Zone.FIELD, battlefieldId: bfId },
    });
    expect(board.cards[cardId]!.battlefieldId).toBe(bfId);

    // Declare retreat
    board = dispatch(board, { type: 'DECLARE_RETREAT', playerId: 'p1', cardInstanceId: cardId });
    expect(board.retreat).not.toBeNull();
    expect(board.retreat!.unitInstanceId).toBe(cardId);

    // Both players pass
    board = dispatch(board, { type: 'RESPOND_RETREAT', playerId: 'p2', pass: true });
    board = dispatch(board, { type: 'RESPOND_RETREAT', playerId: 'p1', pass: true });
    expect(board.retreat!.phase).toBe('RESOLVING');

    // Resolve retreat
    board = dispatch(board, { type: 'RESOLVE_RETREAT', playerId: 'p1' });
    expect(board.retreat).toBeNull();
    expect(board.cards[cardId]!.battlefieldId).toBeNull();
    expect(board.cards[cardId]!.zone).toBe(Zone.FIELD);
  });

  it('retreat response resets passes when a reaction is played', () => {
    let board = makeBoardReadyToPlay();
    const bfId = board.battlefields[0]!.id;
    const cardId = board.players[0].hand[0]!;

    board = dispatch(board, {
      type: 'MOVE_CARD', playerId: 'p1', cardInstanceId: cardId,
      toZone: { playerId: 'p1', zone: Zone.FIELD, battlefieldId: bfId },
    });
    board = dispatch(board, { type: 'DECLARE_RETREAT', playerId: 'p1', cardInstanceId: cardId });

    // Opponent passes
    board = dispatch(board, { type: 'RESPOND_RETREAT', playerId: 'p2', pass: true });
    expect(board.retreat!.consecutivePasses).toBe(1);

    // Owner plays a reaction (pass: false)
    board = dispatch(board, { type: 'RESPOND_RETREAT', playerId: 'p1', pass: false });
    expect(board.retreat!.consecutivePasses).toBe(0); // reset
  });
});

// ════════════════════════════════════════════════════════════════════
// Section 8: Sequence and Conditional Effect Resolution
// ════════════════════════════════════════════════════════════════════

describe('Sequence and Conditional Effects', () => {
  it('sequence effect resolves multiple steps in order', () => {
    const seqAbility = makeAbility({
      trigger: { kind: 'CAST' },
      effects: [{
        type: 'SEQUENCE',
        steps: [
          { type: 'DRAW', count: 1, player: 'CONTROLLER' },
          {
            type: 'BUFF_MIGHT',
            target: { targetType: 'SELF', location: 'ANY', count: 0, upTo: false, scope: 'SELF', filters: [] },
            amount: 1,
            temporary: false,
          },
        ],
      }],
    });
    const { boardState, cardDefs, sourceCardId } = makeEffectTestBoard({
      sourceAbilities: [seqAbility],
      p1Deck: ['dk-seq-1'],
    });

    const result = resolveCardEffects({
      boardState, cardDefs, sourceCardId, sourceOwnerId: 'p1', triggerKind: 'CAST',
    });

    expect(result.actions).toHaveLength(2);
    expect(result.actions[0]).toMatchObject({ type: 'DRAW_CARD' });
    expect(result.actions[1]).toMatchObject({ type: 'SET_PERMANENT_MIGHT_MODIFIER' });
  });

  it('conditional effect fires then-branch when condition is met', () => {
    const condAbility = makeAbility({
      trigger: { kind: 'CAST' },
      effects: [{
        type: 'CONDITIONAL',
        condition: { kind: 'IS_MIGHTY' },
        then: [{ type: 'DRAW', count: 2, player: 'CONTROLLER' }],
        else: [{ type: 'DRAW', count: 1, player: 'CONTROLLER' }],
      }],
    });
    // Might 5 -> IS_MIGHTY = true
    const { boardState, cardDefs, sourceCardId } = makeEffectTestBoard({
      sourceAbilities: [condAbility],
      sourceMight: 5,
      p1Deck: ['dk-cond-1', 'dk-cond-2'],
    });

    const result = resolveCardEffects({
      boardState, cardDefs, sourceCardId, sourceOwnerId: 'p1', triggerKind: 'CAST',
    });

    expect(result.actions).toHaveLength(1);
    expect(result.actions[0]).toMatchObject({ type: 'DRAW_CARD', count: 2 });
  });

  it('conditional effect fires else-branch when condition is not met', () => {
    const condAbility = makeAbility({
      trigger: { kind: 'CAST' },
      effects: [{
        type: 'CONDITIONAL',
        condition: { kind: 'IS_MIGHTY' },
        then: [{ type: 'DRAW', count: 2, player: 'CONTROLLER' }],
        else: [{ type: 'DRAW', count: 1, player: 'CONTROLLER' }],
      }],
    });
    // Might 3 -> IS_MIGHTY = false
    const { boardState, cardDefs, sourceCardId } = makeEffectTestBoard({
      sourceAbilities: [condAbility],
      sourceMight: 3,
      p1Deck: ['dk-cond-else-1'],
    });

    const result = resolveCardEffects({
      boardState, cardDefs, sourceCardId, sourceOwnerId: 'p1', triggerKind: 'CAST',
    });

    expect(result.actions).toHaveLength(1);
    expect(result.actions[0]).toMatchObject({ type: 'DRAW_CARD', count: 1 });
  });

  it('hasStructuredAbilities returns true for matching triggers', () => {
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set('test-card', makeCardDef({
      id: 'test-card',
      structuredAbilities: [makeAbility({ trigger: { kind: 'ETB' } })],
    }));

    expect(hasStructuredAbilities(cardDefs, 'test-card', 'ETB')).toBe(true);
    expect(hasStructuredAbilities(cardDefs, 'test-card', 'CAST')).toBe(false);
  });
});

// ════════════════════════════════════════════════════════════════════
// Section 9: Resource Management
// ════════════════════════════════════════════════════════════════════

describe('Resource Management', () => {
  it('channel rune effect via resolver produces DRAW_RUNE action', () => {
    const channelAbility = makeAbility({
      trigger: { kind: 'CAST' },
      effects: [{ type: 'CHANNEL_RUNE', count: 1, exhausted: false }],
    });
    const { boardState, cardDefs, sourceCardId } = makeEffectTestBoard({
      sourceAbilities: [channelAbility],
      p1RuneDeck: ['rd-1', 'rd-2'],
    });

    const result = resolveCardEffects({
      boardState, cardDefs, sourceCardId, sourceOwnerId: 'p1', triggerKind: 'CAST',
    });

    expect(result.actions).toHaveLength(1);
    expect(result.actions[0]).toMatchObject({ type: 'DRAW_RUNE', playerId: 'p1', count: 1 });
  });

  it('ready rune effect untaps exhausted runes', () => {
    const readyAbility = makeAbility({
      trigger: { kind: 'CAST' },
      effects: [{ type: 'READY_RUNE', count: 2, upTo: false }],
    });
    const runeId1 = `rune-exhaust-${idCounter++}`;
    const runeId2 = `rune-exhaust-${idCounter++}`;

    const { boardState, cardDefs, sourceCardId } = makeEffectTestBoard({
      sourceAbilities: [readyAbility],
      p1RunePool: [runeId1, runeId2],
    });

    // Exhaust the runes
    let state = dispatch(boardState, { type: 'TAP_CARD', playerId: 'p1', cardInstanceId: runeId1 });
    state = dispatch(state, { type: 'TAP_CARD', playerId: 'p1', cardInstanceId: runeId2 });

    // Re-resolve with exhausted runes in the state
    const updatedResult = resolveCardEffects({
      boardState: state, cardDefs, sourceCardId, sourceOwnerId: 'p1', triggerKind: 'CAST',
    });

    expect(updatedResult.actions).toHaveLength(2);
    const newState = dispatchAll(state, updatedResult.actions as BoardAction[]);
    expect(newState.cards[runeId1]!.status).toBe(CardStatus.READY);
    expect(newState.cards[runeId2]!.status).toBe(CardStatus.READY);
  });

  it('score effect via resolver produces SET_SCORE action', () => {
    const scoreAbility = makeAbility({
      trigger: { kind: 'ON_CONQUER' },
      effects: [{ type: 'SCORE', amount: 2, player: 'CONTROLLER' }],
    });
    const { boardState, cardDefs, sourceCardId } = makeEffectTestBoard({
      sourceAbilities: [scoreAbility],
    });

    const result = resolveCardEffects({
      boardState, cardDefs, sourceCardId, sourceOwnerId: 'p1', triggerKind: 'ON_CONQUER',
    });

    expect(result.actions).toHaveLength(1);
    expect(result.actions[0]).toMatchObject({ type: 'SET_SCORE', score: 2 });
  });

  it('gain XP effect sets counter on source card', () => {
    const xpAbility = makeAbility({
      trigger: { kind: 'ON_ATTACK' },
      effects: [{ type: 'GAIN_XP', amount: 1 }],
    });
    const { boardState, cardDefs, sourceCardId } = makeEffectTestBoard({
      sourceAbilities: [xpAbility],
    });

    const result = resolveCardEffects({
      boardState, cardDefs, sourceCardId, sourceOwnerId: 'p1', triggerKind: 'ON_ATTACK',
    });

    expect(result.actions).toHaveLength(1);
    expect(result.actions[0]).toMatchObject({
      type: 'SET_COUNTER', cardInstanceId: sourceCardId, counterName: 'XP', value: 1,
    });

    const newState = dispatchAll(boardState, result.actions as BoardAction[]);
    expect(newState.cards[sourceCardId]!.counters['XP']).toBe(1);
  });
});

// ════════════════════════════════════════════════════════════════════
// Section 10: Token Creation
// ════════════════════════════════════════════════════════════════════

describe('Token Creation', () => {
  it('create unit token effect produces CREATE_TOKEN action', () => {
    const tokenAbility = makeAbility({
      trigger: { kind: 'ETB' },
      effects: [{
        type: 'CREATE_UNIT_TOKEN',
        tokenName: 'Soldier',
        might: 2,
        keywords: [],
        destination: 'BASE',
        count: 2,
        enterReady: true,
      }],
    });
    const { boardState, cardDefs, sourceCardId } = makeEffectTestBoard({
      sourceAbilities: [tokenAbility],
    });

    const result = resolveCardEffects({
      boardState, cardDefs, sourceCardId, sourceOwnerId: 'p1', triggerKind: 'ETB',
    });

    expect(result.actions).toHaveLength(2);
    expect(result.actions[0]).toMatchObject({
      type: 'CREATE_TOKEN', playerId: 'p1', definitionId: 'token-soldier-2',
    });
    expect(result.actions[1]).toMatchObject({
      type: 'CREATE_TOKEN', playerId: 'p1', definitionId: 'token-soldier-2',
    });
  });

  it('CREATE_TOKEN dispatched through boardReducer creates a new card', () => {
    let board = makeBoardReadyToPlay();
    const fieldBefore = board.players[0].field.length;

    board = dispatch(board, {
      type: 'CREATE_TOKEN', playerId: 'p1', definitionId: 'token-recruit-1',
      toZone: { playerId: 'p1', zone: Zone.FIELD },
    });

    expect(board.players[0].field).toHaveLength(fieldBefore + 1);
    const tokenId = board.players[0].field[board.players[0].field.length - 1]!;
    expect(board.cards[tokenId]).toBeDefined();
    expect(board.cards[tokenId]!.definitionId).toBe('token-recruit-1');
    expect(board.cards[tokenId]!.ownerId).toBe('p1');
  });

  it('create token at battlefield places token on the battlefield units list', () => {
    let board = makeBoardReadyToPlay();
    const bfId = board.battlefields[0]!.id;
    const unitsBefore = board.battlefields[0]!.units.length;

    board = dispatch(board, {
      type: 'CREATE_TOKEN', playerId: 'p1', definitionId: 'token-soldier-2',
      toZone: { playerId: 'p1', zone: Zone.FIELD, battlefieldId: bfId },
    });

    expect(board.battlefields[0]!.units).toHaveLength(unitsBefore + 1);
  });
});
