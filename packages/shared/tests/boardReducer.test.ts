import { describe, it, expect } from 'vitest';
import { Domain, Zone, CardStatus } from '@riftbound/engine';
import { createInitialBoard, boardReducer } from '../src/freeplay/index.js';
import type { BoardState, BoardAction, DeckList } from '../src/freeplay/index.js';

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

/** Board with 2 battlefields already chosen */
function makeBoardWithBattlefields(): BoardState {
  let board = makeBoard();
  board = boardReducer(board, { type: 'CHOOSE_BATTLEFIELD', playerId: 'p1', battlefieldDefinitionId: 'bf-def-1' });
  board = boardReducer(board, { type: 'CHOOSE_BATTLEFIELD', playerId: 'p2', battlefieldDefinitionId: 'bf-def-2' });
  return board;
}

describe('createInitialBoard', () => {
  it('should create board with two players', () => {
    const board = makeBoard();
    expect(board.players).toHaveLength(2);
    expect(board.players[0].name).toBe('Alice');
    expect(board.players[1].name).toBe('Bob');
  });

  it('should have 36 cards in deck (40 - 4 dealt to hand)', () => {
    const board = makeBoard();
    // Champion is separate from main deck (not found in mainDeck array), so deck stays 40 minus 4 dealt = 36
    expect(board.players[0].deck).toHaveLength(36);
    expect(board.players[1].deck).toHaveLength(36);
  });

  it('should have 12 runes in each rune deck', () => {
    const board = makeBoard();
    expect(board.players[0].runeDeck).toHaveLength(12);
    expect(board.players[1].runeDeck).toHaveLength(12);
  });

  it('should start with 0 battlefields (chosen in-game)', () => {
    const board = makeBoard();
    expect(board.battlefields).toHaveLength(0);
  });

  it('should start with score 0', () => {
    const board = makeBoard();
    expect(board.players[0].score).toBe(0);
    expect(board.players[1].score).toBe(0);
  });

  it('should deal 4 cards plus champion to each hand', () => {
    const board = makeBoard();
    // 4 drawn from deck + 1 champion = 5 starting hand cards
    expect(board.players[0].hand).toHaveLength(5);
    expect(board.players[1].hand).toHaveLength(5);
  });

  it('should shuffle deterministically', () => {
    const b1 = makeBoard();
    const b2 = makeBoard();
    expect(b1.players[0].deck).toEqual(b2.players[0].deck);
  });
});

describe('DRAW_CARD', () => {
  it('should move cards from deck to hand', () => {
    const board = makeBoard();
    const result = boardReducer(board, {
      type: 'DRAW_CARD', playerId: 'p1', count: 4,
    });

    expect(result.players[0].hand).toHaveLength(9); // 5 starting (4+champion) + 4 drawn
    expect(result.players[0].deck).toHaveLength(32);
  });

  it('should set drawn cards to not face-down', () => {
    const board = makeBoard();
    const result = boardReducer(board, {
      type: 'DRAW_CARD', playerId: 'p1', count: 1,
    });

    const drawnId = result.players[0].hand[0]!;
    expect(result.cards[drawnId]!.faceDown).toBe(false);
    expect(result.cards[drawnId]!.zone).toBe(Zone.HAND);
  });

  it('should not draw more than available', () => {
    let board = makeBoard();
    // Draw remaining 36
    board = boardReducer(board, { type: 'DRAW_CARD', playerId: 'p1', count: 36 });
    expect(board.players[0].hand).toHaveLength(41); // 5 starting (4+champion) + 36
    expect(board.players[0].deck).toHaveLength(0);

    // Try to draw more
    board = boardReducer(board, { type: 'DRAW_CARD', playerId: 'p1', count: 5 });
    expect(board.players[0].hand).toHaveLength(41);
  });
});

describe('DRAW_RUNE', () => {
  it('should move runes from rune deck to rune pool', () => {
    const board = makeBoard();
    const result = boardReducer(board, {
      type: 'DRAW_RUNE', playerId: 'p1', count: 2,
    });

    expect(result.players[0].runePool).toHaveLength(2);
    expect(result.players[0].runeDeck).toHaveLength(10);
  });
});

describe('TAP_CARD / UNTAP_CARD', () => {
  it('should exhaust a card', () => {
    let board = makeBoard();
    board = boardReducer(board, { type: 'DRAW_CARD', playerId: 'p1', count: 1 });
    const cardId = board.players[0].hand[0]!;

    const result = boardReducer(board, {
      type: 'TAP_CARD', playerId: 'p1', cardInstanceId: cardId,
    });

    expect(result.cards[cardId]!.status).toBe(CardStatus.EXHAUSTED);
  });

  it('should ready a card', () => {
    let board = makeBoard();
    board = boardReducer(board, { type: 'DRAW_CARD', playerId: 'p1', count: 1 });
    const cardId = board.players[0].hand[0]!;

    board = boardReducer(board, { type: 'TAP_CARD', playerId: 'p1', cardInstanceId: cardId });
    const result = boardReducer(board, { type: 'UNTAP_CARD', playerId: 'p1', cardInstanceId: cardId });

    expect(result.cards[cardId]!.status).toBe(CardStatus.READY);
  });
});

describe('UNTAP_ALL', () => {
  it('should ready all exhausted cards for a player', () => {
    let board = makeBoard();
    board = boardReducer(board, { type: 'DRAW_RUNE', playerId: 'p1', count: 3 });

    // Exhaust all runes
    for (const id of board.players[0].runePool) {
      board = boardReducer(board, { type: 'TAP_CARD', playerId: 'p1', cardInstanceId: id });
    }

    // All should be exhausted
    for (const id of board.players[0].runePool) {
      expect(board.cards[id]!.status).toBe(CardStatus.EXHAUSTED);
    }

    // Untap all
    board = boardReducer(board, { type: 'UNTAP_ALL', playerId: 'p1' });

    for (const id of board.players[0].runePool) {
      expect(board.cards[id]!.status).toBe(CardStatus.READY);
    }
  });
});

describe('SET_SCORE', () => {
  it('should update player score', () => {
    const board = makeBoard();
    const result = boardReducer(board, {
      type: 'SET_SCORE', playerId: 'p1', targetPlayerId: 'p1', score: 5,
    });
    expect(result.players[0].score).toBe(5);
  });

  it('should not allow negative scores', () => {
    const board = makeBoard();
    const result = boardReducer(board, {
      type: 'SET_SCORE', playerId: 'p1', targetPlayerId: 'p1', score: -1,
    });
    expect(result.players[0].score).toBe(0);
  });
});

describe('MOVE_CARD', () => {
  it('should move a card from hand to field', () => {
    const board = makeBoard();
    const cardId = board.players[0].hand[0]!;
    const handBefore = board.players[0].hand.length;

    const result = boardReducer(board, {
      type: 'MOVE_CARD',
      playerId: 'p1',
      cardInstanceId: cardId,
      toZone: { playerId: 'p1', zone: Zone.FIELD },
    });

    expect(result.players[0].hand).toHaveLength(handBefore - 1);
    expect(result.players[0].field).toContain(cardId);
    expect(result.cards[cardId]!.zone).toBe(Zone.FIELD);
  });

  it('should move a unit to a battlefield', () => {
    let board = makeBoardWithBattlefields();
    const cardId = board.players[0].hand[0]!;

    const result = boardReducer(board, {
      type: 'MOVE_CARD', playerId: 'p1', cardInstanceId: cardId,
      toZone: { playerId: 'p1', zone: Zone.FIELD, battlefieldId: 'bf_0' },
    });

    expect(result.players[0].field).toContain(cardId);
    expect(result.cards[cardId]!.battlefieldId).toBe('bf_0');
    expect(result.battlefields[0]!.units).toContain(cardId);
  });

  it('should move a card to graveyard', () => {
    const board = makeBoard();
    const cardId = board.players[0].hand[0]!;
    const handBefore = board.players[0].hand.length;

    const result = boardReducer(board, {
      type: 'MOVE_CARD', playerId: 'p1', cardInstanceId: cardId,
      toZone: { playerId: 'p1', zone: Zone.GRAVEYARD },
    });

    expect(result.players[0].hand).toHaveLength(handBefore - 1);
    expect(result.players[0].graveyard).toContain(cardId);
  });
});

describe('SHUFFLE_ZONE', () => {
  it('should randomize deck order', () => {
    const board = makeBoard();
    const originalDeck = [...board.players[0].deck];

    const result = boardReducer(board, {
      type: 'SHUFFLE_ZONE', playerId: 'p1', zone: 'deck', seed: 999,
    });

    expect(result.players[0].deck).toHaveLength(36);
    // Very unlikely to be same order with different seed
    expect(result.players[0].deck).not.toEqual(originalDeck);
  });
});

describe('SET_COUNTER', () => {
  it('should add a counter to a card', () => {
    let board = makeBoard();
    board = boardReducer(board, { type: 'DRAW_CARD', playerId: 'p1', count: 1 });
    const cardId = board.players[0].hand[0]!;

    const result = boardReducer(board, {
      type: 'SET_COUNTER', playerId: 'p1', cardInstanceId: cardId,
      counterName: 'damage', value: 3,
    });

    expect(result.cards[cardId]!.counters['damage']).toBe(3);
  });

  it('should remove a counter when set to 0', () => {
    let board = makeBoard();
    board = boardReducer(board, { type: 'DRAW_CARD', playerId: 'p1', count: 1 });
    const cardId = board.players[0].hand[0]!;

    board = boardReducer(board, {
      type: 'SET_COUNTER', playerId: 'p1', cardInstanceId: cardId,
      counterName: 'damage', value: 3,
    });

    const result = boardReducer(board, {
      type: 'SET_COUNTER', playerId: 'p1', cardInstanceId: cardId,
      counterName: 'damage', value: 0,
    });

    expect(result.cards[cardId]!.counters['damage']).toBeUndefined();
  });
});

describe('FLIP_CARD', () => {
  it('should toggle face-down state', () => {
    let board = makeBoard();
    board = boardReducer(board, { type: 'DRAW_CARD', playerId: 'p1', count: 1 });
    const cardId = board.players[0].hand[0]!;

    expect(board.cards[cardId]!.faceDown).toBe(false);

    const result = boardReducer(board, {
      type: 'FLIP_CARD', playerId: 'p1', cardInstanceId: cardId, faceDown: true,
    });

    expect(result.cards[cardId]!.faceDown).toBe(true);
  });
});

describe('MILL_CARD', () => {
  it('should move cards from deck to graveyard', () => {
    const board = makeBoard();
    const result = boardReducer(board, {
      type: 'MILL_CARD', playerId: 'p1', count: 3,
    });

    expect(result.players[0].deck).toHaveLength(33); // 36 - 3
    expect(result.players[0].graveyard).toHaveLength(3);
  });
});

describe('action history', () => {
  it('should record all actions', () => {
    let board = makeBoard();
    board = boardReducer(board, { type: 'DRAW_CARD', playerId: 'p1', count: 4 });
    board = boardReducer(board, { type: 'SET_SCORE', playerId: 'p1', targetPlayerId: 'p1', score: 1 });

    expect(board.actionHistory).toHaveLength(2);
    expect(board.actionHistory[0]!.type).toBe('DRAW_CARD');
    expect(board.actionHistory[1]!.type).toBe('SET_SCORE');
  });
});

// ── Riftbound gameplay tools ──

describe('SET_MIGHT_MODIFIER', () => {
  it('should set might modifier on a card', () => {
    let board = makeBoard();
    board = boardReducer(board, { type: 'DRAW_CARD', playerId: 'p1', count: 1 });
    const cardId = board.players[0].hand[0]!;

    const result = boardReducer(board, {
      type: 'SET_MIGHT_MODIFIER', playerId: 'p1', cardInstanceId: cardId, modifier: 3,
    });
    expect(result.cards[cardId]!.mightModifier).toBe(3);
  });

  it('should allow negative modifiers (debuff)', () => {
    let board = makeBoard();
    board = boardReducer(board, { type: 'DRAW_CARD', playerId: 'p1', count: 1 });
    const cardId = board.players[0].hand[0]!;

    const result = boardReducer(board, {
      type: 'SET_MIGHT_MODIFIER', playerId: 'p1', cardInstanceId: cardId, modifier: -2,
    });
    expect(result.cards[cardId]!.mightModifier).toBe(-2);
  });
});

describe('SET_DAMAGE', () => {
  it('should set damage on a card', () => {
    let board = makeBoard();
    board = boardReducer(board, { type: 'DRAW_CARD', playerId: 'p1', count: 1 });
    const cardId = board.players[0].hand[0]!;

    const result = boardReducer(board, {
      type: 'SET_DAMAGE', playerId: 'p1', cardInstanceId: cardId, damage: 4,
    });
    expect(result.cards[cardId]!.damage).toBe(4);
  });

  it('should not allow negative damage', () => {
    let board = makeBoard();
    board = boardReducer(board, { type: 'DRAW_CARD', playerId: 'p1', count: 1 });
    const cardId = board.players[0].hand[0]!;

    const result = boardReducer(board, {
      type: 'SET_DAMAGE', playerId: 'p1', cardInstanceId: cardId, damage: -1,
    });
    expect(result.cards[cardId]!.damage).toBe(0);
  });
});

describe('ATTACH_CARD / DETACH_CARD', () => {
  it('should attach gear to a unit with auto-applied bonuses', () => {
    let board = makeBoard();
    board = boardReducer(board, { type: 'DRAW_CARD', playerId: 'p1', count: 2 });
    const gearId = board.players[0].hand[0]!;
    const unitId = board.players[0].hand[1]!;

    // Move both to field/base
    board = boardReducer(board, {
      type: 'MOVE_CARD', playerId: 'p1', cardInstanceId: unitId,
      toZone: { playerId: 'p1', zone: Zone.FIELD },
    });
    board = boardReducer(board, {
      type: 'MOVE_CARD', playerId: 'p1', cardInstanceId: gearId,
      toZone: { playerId: 'p1', zone: Zone.BASE },
    });

    // Attach gear with +3 might and SHIELD keyword
    const result = boardReducer(board, {
      type: 'ATTACH_CARD', playerId: 'p1',
      gearInstanceId: gearId, targetInstanceId: unitId,
      mightBonus: 3, keywords: ['SHIELD 2'],
    });

    expect(result.cards[gearId]!.attachedTo).toBe(unitId);
    expect(result.cards[unitId]!.attachments).toContain(gearId);
    // Auto-applied bonuses
    expect(result.cards[unitId]!.gearMightBonus).toBe(3);
    expect(result.cards[unitId]!.gearKeywords).toContain('SHIELD 2');
  });

  it('should stack bonuses from multiple gear', () => {
    let board = makeBoard();
    board = boardReducer(board, { type: 'DRAW_CARD', playerId: 'p1', count: 3 });
    const gear1 = board.players[0].hand[0]!;
    const gear2 = board.players[0].hand[1]!;
    const unitId = board.players[0].hand[2]!;

    // Attach gear 1 (+3 might)
    board = boardReducer(board, {
      type: 'ATTACH_CARD', playerId: 'p1',
      gearInstanceId: gear1, targetInstanceId: unitId,
      mightBonus: 3, keywords: [],
    });
    // Attach gear 2 (+2 might, TANK)
    board = boardReducer(board, {
      type: 'ATTACH_CARD', playerId: 'p1',
      gearInstanceId: gear2, targetInstanceId: unitId,
      mightBonus: 2, keywords: ['TANK'],
    });

    expect(board.cards[unitId]!.gearMightBonus).toBe(5); // 3 + 2
    expect(board.cards[unitId]!.gearKeywords).toContain('TANK');
    expect(board.cards[unitId]!.attachments).toHaveLength(2);
  });

  it('should auto-remove bonuses when detaching gear', () => {
    let board = makeBoard();
    board = boardReducer(board, { type: 'DRAW_CARD', playerId: 'p1', count: 2 });
    const gearId = board.players[0].hand[0]!;
    const unitId = board.players[0].hand[1]!;

    // Attach with +3 might
    board = boardReducer(board, {
      type: 'ATTACH_CARD', playerId: 'p1',
      gearInstanceId: gearId, targetInstanceId: unitId,
      mightBonus: 3, keywords: ['SHIELD 2'],
    });
    expect(board.cards[unitId]!.gearMightBonus).toBe(3);

    // Detach — bonuses should be removed
    const result = boardReducer(board, {
      type: 'DETACH_CARD', playerId: 'p1', gearInstanceId: gearId,
    });

    expect(result.cards[gearId]!.attachedTo).toBeNull();
    expect(result.cards[unitId]!.attachments).not.toContain(gearId);
    expect(result.cards[unitId]!.gearMightBonus).toBe(0);
    expect(result.cards[unitId]!.gearKeywords).not.toContain('SHIELD 2');
  });

  it('should preserve manual buffs when detaching gear', () => {
    let board = makeBoard();
    board = boardReducer(board, { type: 'DRAW_CARD', playerId: 'p1', count: 2 });
    const gearId = board.players[0].hand[0]!;
    const unitId = board.players[0].hand[1]!;

    // Manual buff +2
    board = boardReducer(board, {
      type: 'SET_MIGHT_MODIFIER', playerId: 'p1', cardInstanceId: unitId, modifier: 2,
    });

    // Attach gear +3
    board = boardReducer(board, {
      type: 'ATTACH_CARD', playerId: 'p1',
      gearInstanceId: gearId, targetInstanceId: unitId,
      mightBonus: 3, keywords: [],
    });

    // Detach gear — manual buff should remain
    const result = boardReducer(board, {
      type: 'DETACH_CARD', playerId: 'p1', gearInstanceId: gearId,
    });

    expect(result.cards[unitId]!.mightModifier).toBe(2); // manual buff preserved
    expect(result.cards[unitId]!.gearMightBonus).toBe(0); // gear bonus removed
  });
});

describe('ADD_KEYWORD / REMOVE_KEYWORD', () => {
  it('should add a keyword to a card', () => {
    let board = makeBoard();
    board = boardReducer(board, { type: 'DRAW_CARD', playerId: 'p1', count: 1 });
    const cardId = board.players[0].hand[0]!;

    const result = boardReducer(board, {
      type: 'ADD_KEYWORD', playerId: 'p1', cardInstanceId: cardId, keyword: 'SHIELD 2',
    });
    expect(result.cards[cardId]!.keywords).toContain('SHIELD 2');
  });

  it('should not duplicate keywords', () => {
    let board = makeBoard();
    board = boardReducer(board, { type: 'DRAW_CARD', playerId: 'p1', count: 1 });
    const cardId = board.players[0].hand[0]!;

    board = boardReducer(board, {
      type: 'ADD_KEYWORD', playerId: 'p1', cardInstanceId: cardId, keyword: 'TANK',
    });
    board = boardReducer(board, {
      type: 'ADD_KEYWORD', playerId: 'p1', cardInstanceId: cardId, keyword: 'TANK',
    });
    expect(board.cards[cardId]!.keywords.filter(k => k === 'TANK')).toHaveLength(1);
  });

  it('should remove a keyword', () => {
    let board = makeBoard();
    board = boardReducer(board, { type: 'DRAW_CARD', playerId: 'p1', count: 1 });
    const cardId = board.players[0].hand[0]!;

    board = boardReducer(board, {
      type: 'ADD_KEYWORD', playerId: 'p1', cardInstanceId: cardId, keyword: 'TANK',
    });
    const result = boardReducer(board, {
      type: 'REMOVE_KEYWORD', playerId: 'p1', cardInstanceId: cardId, keyword: 'TANK',
    });
    expect(result.cards[cardId]!.keywords).not.toContain('TANK');
  });
});

describe('ADD_STATUS_MARKER / REMOVE_STATUS_MARKER', () => {
  it('should add and remove status markers', () => {
    let board = makeBoard();
    board = boardReducer(board, { type: 'DRAW_CARD', playerId: 'p1', count: 1 });
    const cardId = board.players[0].hand[0]!;

    board = boardReducer(board, {
      type: 'ADD_STATUS_MARKER', playerId: 'p1', cardInstanceId: cardId, marker: 'STUNNED',
    });
    expect(board.cards[cardId]!.statusMarkers).toContain('STUNNED');

    board = boardReducer(board, {
      type: 'REMOVE_STATUS_MARKER', playerId: 'p1', cardInstanceId: cardId, marker: 'STUNNED',
    });
    expect(board.cards[cardId]!.statusMarkers).not.toContain('STUNNED');
  });
});

describe('SET_BATTLEFIELD_CONTROL', () => {
  it('should set battlefield control', () => {
    const board = makeBoardWithBattlefields();
    const result = boardReducer(board, {
      type: 'SET_BATTLEFIELD_CONTROL', playerId: 'p1',
      battlefieldId: 'bf_0', controlledBy: 'p1',
    });
    expect(result.battlefields[0]!.controlledBy).toBe('p1');
  });

  it('should clear battlefield control to neutral', () => {
    let board = makeBoardWithBattlefields();
    board = boardReducer(board, {
      type: 'SET_BATTLEFIELD_CONTROL', playerId: 'p1',
      battlefieldId: 'bf_0', controlledBy: 'p1',
    });
    const result = boardReducer(board, {
      type: 'SET_BATTLEFIELD_CONTROL', playerId: 'p1',
      battlefieldId: 'bf_0', controlledBy: null,
    });
    expect(result.battlefields[0]!.controlledBy).toBeNull();
  });
});

describe('PASS_TURN', () => {
  it('should advance to next player', () => {
    const board = makeBoard();
    expect(board.activePlayerIndex).toBe(0);
    expect(board.turnNumber).toBe(1);

    const result = boardReducer(board, { type: 'PASS_TURN', playerId: 'p1' });
    expect(result.activePlayerIndex).toBe(1);
    expect(result.turnNumber).toBe(1); // same turn until both pass
  });

  it('should increment turn number when cycling back to player 1', () => {
    let board = makeBoard();
    board = boardReducer(board, { type: 'PASS_TURN', playerId: 'p1' });
    board = boardReducer(board, { type: 'PASS_TURN', playerId: 'p2' });
    expect(board.activePlayerIndex).toBe(0);
    expect(board.turnNumber).toBe(2);
  });
});

describe('RESET_CARD', () => {
  it('should clear all modifiers and markers from a card', () => {
    let board = makeBoard();
    board = boardReducer(board, { type: 'DRAW_CARD', playerId: 'p1', count: 1 });
    const cardId = board.players[0].hand[0]!;

    // Add various state
    board = boardReducer(board, { type: 'SET_MIGHT_MODIFIER', playerId: 'p1', cardInstanceId: cardId, modifier: 5 });
    board = boardReducer(board, { type: 'SET_DAMAGE', playerId: 'p1', cardInstanceId: cardId, damage: 3 });
    board = boardReducer(board, { type: 'ADD_KEYWORD', playerId: 'p1', cardInstanceId: cardId, keyword: 'SHIELD 2' });
    board = boardReducer(board, { type: 'ADD_STATUS_MARKER', playerId: 'p1', cardInstanceId: cardId, marker: 'STUNNED' });
    board = boardReducer(board, { type: 'TAP_CARD', playerId: 'p1', cardInstanceId: cardId });

    // Reset
    const result = boardReducer(board, { type: 'RESET_CARD', playerId: 'p1', cardInstanceId: cardId });

    expect(result.cards[cardId]!.mightModifier).toBe(0);
    expect(result.cards[cardId]!.damage).toBe(0);
    expect(result.cards[cardId]!.keywords).toHaveLength(0);
    expect(result.cards[cardId]!.statusMarkers).toHaveLength(0);
    expect(result.cards[cardId]!.status).toBe(CardStatus.READY);
    expect(result.cards[cardId]!.counters).toEqual({});
  });
});
