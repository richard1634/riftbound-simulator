/**
 * Smoke tests — verify the simulator engine loads and basic operations work.
 */

import { Zone } from '@riftbound/engine';
import {
  loadCardDefs,
  createTestGame,
  emptyTestResult,
  assert,
  drawCards,
  drawRunes,
  playUnit,
  moveUnitToBattlefield,
  declareAndResolveShowdown,
  passTurn,
  findCard,
  getPlayer,
  fireTrigger,
  getEffectiveMight,
} from './simulate.js';
import type { TestResult } from './simulate.js';

export async function runSmokeTests(): Promise<TestResult> {
  const results = emptyTestResult();
  const cardDefs = loadCardDefs();

  // Test 1: Card definitions loaded
  assert(results, 'Card definitions loaded', cardDefs.size > 0, `Got ${cardDefs.size} definitions`);

  // Test 2: Can create a test game
  const game = createTestGame({
    player1: {},
    player2: {},
  }, cardDefs);

  assert(results, 'Game created in PLAYING phase', game.board.phase === 'PLAYING',
    `Phase is ${game.board.phase}`);
  assert(results, 'Game has 2 players', game.board.players.length === 2);
  assert(results, 'Game has 2 battlefields', game.board.battlefields.length === 2,
    `Got ${game.board.battlefields.length}`);

  // Test 3: Players have hands
  const p1 = getPlayer(game.board, 'p1');
  const p2 = getPlayer(game.board, 'p2');
  assert(results, 'P1 has cards in hand', (p1?.hand.length ?? 0) > 0,
    `P1 hand: ${p1?.hand.length}`);
  assert(results, 'P2 has cards in hand', (p2?.hand.length ?? 0) > 0,
    `P2 hand: ${p2?.hand.length}`);

  // Test 4: Draw cards works
  const afterDraw = drawCards(game, 'p1', 2);
  const p1After = getPlayer(afterDraw.board, 'p1');
  assert(results, 'Drawing 2 cards increases hand size',
    (p1After?.hand.length ?? 0) === (p1?.hand.length ?? 0) + 2,
    `Before: ${p1?.hand.length}, After: ${p1After?.hand.length}`);

  // Test 5: Draw runes works
  const afterRune = drawRunes(game, 'p1', 1);
  const p1Rune = getPlayer(afterRune.board, 'p1');
  assert(results, 'Drawing 1 rune increases rune pool',
    (p1Rune?.runePool.length ?? 0) > (p1?.runePool.length ?? 0),
    `Before: ${p1?.runePool.length}, After: ${p1Rune?.runePool.length}`);

  // Test 6: Pass turn works
  const afterPass = passTurn(game, 'p1');
  assert(results, 'Pass turn changes active player',
    afterPass.board.activePlayerIndex === 1,
    `Active: ${afterPass.board.activePlayerIndex}`);

  // Test 7: Board reducer handles SET_DAMAGE
  const { boardReducer } = await import('@riftbound/shared');
  const firstCardId = Object.keys(game.board.cards)[0]!;
  const damagedBoard = boardReducer(game.board, {
    type: 'SET_DAMAGE',
    playerId: 'p1',
    cardInstanceId: firstCardId,
    damage: 3,
  });
  assert(results, 'SET_DAMAGE applies damage',
    damagedBoard.cards[firstCardId]?.damage === 3,
    `Damage: ${damagedBoard.cards[firstCardId]?.damage}`);

  // Test 8: Find a specific unit card for playing
  const unitDefs = Array.from(cardDefs.values()).filter(d => d.cardType === 'UNIT' && !d.championName && d.might !== null);
  if (unitDefs.length >= 2) {
    const unitDef1 = unitDefs[0]!;
    const unitDef2 = unitDefs[1]!;

    // Create a game with specific units on battlefields for combat
    const combatGame = createTestGame({
      player1: {
        battlefield: [{ defId: unitDef1.id, battlefieldId: 'bf_0' }],
      },
      player2: {
        battlefield: [{ defId: unitDef2.id, battlefieldId: 'bf_0' }],
      },
    }, cardDefs);

    const bf = combatGame.board.battlefields.find(b => b.id === 'bf_0');
    const unitsOnBf = bf?.units.length ?? 0;
    assert(results, 'Units placed on battlefield',
      unitsOnBf >= 2,
      `Units on bf_0: ${unitsOnBf}, bf units: ${JSON.stringify(bf?.units)}`);

    // Test 9: Showdown resolves
    if (unitsOnBf >= 2) {
      const afterShowdown = declareAndResolveShowdown(combatGame, 'p1', 'bf_0');
      assert(results, 'Showdown resolves without error',
        afterShowdown.board.showdown === null,
        `Showdown state: ${JSON.stringify(afterShowdown.board.showdown)}`);
      assert(results, 'Showdown produces log entries',
        afterShowdown.log.length > 0,
        `Log entries: ${afterShowdown.log.length}`);
    }
  } else {
    console.log('  (skipping combat tests: not enough unit definitions)');
  }

  return results;
}
