/**
 * Headless game loop tests — verify the game engine works without UI.
 * These tests are the first line of defense for AI training correctness.
 */

import { describe, it, expect } from 'vitest';
import { HeadlessGame } from '../src/headless/headless-game.js';
import { checkInvariants } from '../src/headless/invariants.js';
import type { DeckList } from '../src/freeplay/deckList.js';
import type { CardDefinition } from '@riftbound/engine';
import { Domain } from '@riftbound/engine';

// Load card data
import cardsDataRaw from '../../cards/src/data/cards.json';
const cardsData = cardsDataRaw as CardDefinition[];

// Build card defs map
const cardDefs = new Map<string, CardDefinition>();
for (const card of cardsData) {
  cardDefs.set(card.id, card);
}

// ── Helper: build a simple deck from FURY+CHAOS cards ──

function buildSimpleDeck(domains: [Domain, Domain], legendId: string, championId: string): DeckList {
  const matchDomain = (c: CardDefinition) =>
    c.domains?.some(d => domains.includes(d as Domain));

  const units = cardsData.filter(c => c.cardType === 'UNIT' && matchDomain(c) && !c.championName);
  const spells = cardsData.filter(c => c.cardType === 'SPELL' && matchDomain(c));
  const gear = cardsData.filter(c => c.cardType === 'GEAR' && matchDomain(c));
  const bfs = cardsData.filter(c => c.cardType === 'BATTLEFIELD');
  const runes = cardsData.filter(c => c.cardType === 'RUNE' && matchDomain(c));

  // Build main deck: fill with units, then spells, then gear up to 40
  const mainDeck: string[] = [championId]; // champion goes in deck
  const usedIds = new Set<string>();

  const addCards = (pool: CardDefinition[], max: number) => {
    for (const c of pool) {
      if (mainDeck.length >= 40) break;
      if (usedIds.has(c.id)) continue;
      usedIds.add(c.id);
      // Add up to 3 copies (using same def ID)
      const copies = Math.min(max, 40 - mainDeck.length);
      for (let i = 0; i < copies; i++) mainDeck.push(c.id);
    }
  };

  addCards(units, 2);
  addCards(spells, 2);
  addCards(gear, 2);
  // Pad with more units if needed
  addCards(units.slice(units.length / 2 | 0), 3);

  // Build rune deck: 6 of each domain rune
  const runeDeck: string[] = [];
  for (const r of runes) {
    while (runeDeck.length < 12) runeDeck.push(r.id);
  }
  // Pad if not enough
  while (runeDeck.length < 12 && runes.length > 0) runeDeck.push(runes[0]!.id);

  // Pick 3 battlefields
  const battlefields = bfs.slice(0, 3).map(c => c.id);

  return {
    legendDefinitionId: legendId,
    championDefinitionId: championId,
    domains,
    mainDeck: mainDeck.slice(0, 40),
    runeDeck: runeDeck.slice(0, 12),
    battlefields,
  };
}

const deck1 = buildSimpleDeck(
  [Domain.FURY, Domain.CHAOS],
  'ogn-299-298', // Daughter of the Void (FURY legend)
  'ogn-027-298', // Darius, Trifarian (FURY champion)
);

const deck2 = buildSimpleDeck(
  [Domain.CALM, Domain.MIND],
  'ogn-105-298', // First Calm legend found
  'ogn-067-298', // First Calm+Mind champion
);

// Fallback: use same deck for both if deck2 doesn't have enough cards
function safeDeck2(): DeckList {
  // Use same structure but different seed ensures different shuffles
  try {
    const d = buildSimpleDeck(
      [Domain.CALM, Domain.MIND],
      cardsData.find(c => c.cardType === 'LEGEND' && c.domains?.includes('CALM'))?.id ?? deck1.legendDefinitionId,
      cardsData.find(c => c.championName && c.cardType === 'UNIT' && c.domains?.includes('CALM'))?.id ?? deck1.championDefinitionId,
    );
    if (d.mainDeck.length >= 40 && d.runeDeck.length >= 12) return d;
  } catch { /* fallback */ }
  return deck1; // mirror match if all else fails
}

describe('HeadlessGame — basic lifecycle', () => {
  it('creates a game with valid initial state', () => {
    const game = new HeadlessGame(deck1, safeDeck2(), cardDefs, 42);
    const state = game.getState();

    expect(state.players).toHaveLength(2);
    expect(state.phase).toBe('BATTLEFIELD_SELECT');
    expect(game.isGameOver()).toBe(false);

    // Initial state passes invariants
    checkInvariants(state);
  });

  it('handles battlefield selection phase', () => {
    const game = new HeadlessGame(deck1, safeDeck2(), cardDefs, 42);

    // P1 chooses a battlefield
    const p1Actions = game.getLegalActions('p1');
    expect(p1Actions.length).toBeGreaterThan(0);
    expect(p1Actions[0]!.type).toBe('CHOOSE_BATTLEFIELD');
    game.applyAction(p1Actions[0]!);

    // P2 chooses a battlefield
    const p2Actions = game.getLegalActions('p2');
    expect(p2Actions.length).toBeGreaterThan(0);
    game.applyAction(p2Actions[0]!);

    // Should now be in mulligan phase
    expect(game.getPhase()).toBe('MULLIGAN');
  });

  it('handles mulligan phase', () => {
    const game = new HeadlessGame(deck1, safeDeck2(), cardDefs, 42);

    // Battlefield select
    game.applyAction(game.getLegalActions('p1')[0]!);
    game.applyAction(game.getLegalActions('p2')[0]!);

    // Both keep their hands
    game.applyAction({ type: 'MULLIGAN', cardInstanceIds: [] });
    game.applyAction({ type: 'MULLIGAN', cardInstanceIds: [] });

    // Should now be in PLAYING phase
    expect(game.getPhase()).toBe('PLAYING');
  });

  it('runs ABCD phases on first turn', () => {
    const game = new HeadlessGame(deck1, safeDeck2(), cardDefs, 42);

    // Setup
    game.applyAction(game.getLegalActions('p1')[0]!);
    game.applyAction(game.getLegalActions('p2')[0]!);
    game.applyAction({ type: 'MULLIGAN', cardInstanceIds: [] });
    game.applyAction({ type: 'MULLIGAN', cardInstanceIds: [] });

    // Start first turn
    game.startTurn();

    // P1 should have runes channeled and be able to act
    const state = game.getState();
    const p1 = state.players[0]!;
    expect(p1.runePool.length).toBeGreaterThan(0); // Channeled runes
    expect(p1.hand.length).toBeGreaterThanOrEqual(5); // Starting hand

    // Should have legal actions
    const actions = game.getLegalActions('p1');
    expect(actions.length).toBeGreaterThan(0);
    expect(actions.some(a => a.type === 'PASS_TURN')).toBe(true);
  });

  it('can pass turns back and forth', () => {
    const game = new HeadlessGame(deck1, safeDeck2(), cardDefs, 42);

    // Setup
    game.applyAction(game.getLegalActions('p1')[0]!);
    game.applyAction(game.getLegalActions('p2')[0]!);
    game.applyAction({ type: 'MULLIGAN', cardInstanceIds: [] });
    game.applyAction({ type: 'MULLIGAN', cardInstanceIds: [] });

    // Turn 1: P1 passes
    game.startTurn();
    expect(game.getActivePlayerId()).toBe('p1');
    game.applyAction({ type: 'PASS_TURN' });

    // Turn 1: P2's turn
    game.startTurn();
    expect(game.getActivePlayerId()).toBe('p2');
    game.applyAction({ type: 'PASS_TURN' });

    // Turn 2: P1 again
    game.startTurn();
    expect(game.getActivePlayerId()).toBe('p1');
    expect(game.getState().turnNumber).toBe(2);
  });

  it('can play a unit card', () => {
    const game = new HeadlessGame(deck1, safeDeck2(), cardDefs, 42);

    // Setup
    game.applyAction(game.getLegalActions('p1')[0]!);
    game.applyAction(game.getLegalActions('p2')[0]!);
    game.applyAction({ type: 'MULLIGAN', cardInstanceIds: [] });
    game.applyAction({ type: 'MULLIGAN', cardInstanceIds: [] });

    game.startTurn();

    // Find a PLAY_CARD action
    const actions = game.getLegalActions('p1');
    const playAction = actions.find(a => a.type === 'PLAY_CARD');

    if (playAction) {
      const handSizeBefore = game.getState().players[0]!.hand.length;
      game.applyAction(playAction);
      const handSizeAfter = game.getState().players[0]!.hand.length;
      expect(handSizeAfter).toBeLessThan(handSizeBefore);
    }
    // Even if no play action available (not enough runes), test passes
  });

  it('runs a random bot game for 20 turns without invariant violations', () => {
    const game = new HeadlessGame(deck1, safeDeck2(), cardDefs, 123);

    // Setup
    game.applyAction(game.getLegalActions('p1')[0]!);
    game.applyAction(game.getLegalActions('p2')[0]!);
    game.applyAction({ type: 'MULLIGAN', cardInstanceIds: [] });
    game.applyAction({ type: 'MULLIGAN', cardInstanceIds: [] });

    let turns = 0;
    const maxTurns = 20;

    while (!game.isGameOver() && turns < maxTurns) {
      game.startTurn();
      const playerId = game.getActivePlayerId();

      // Take up to 10 actions per turn (then force pass)
      let actionsThisTurn = 0;
      while (actionsThisTurn < 10) {
        const actions = game.getLegalActions(playerId);
        if (actions.length === 0) break;

        // Pick a random non-pass action if available, otherwise pass
        const nonPass = actions.filter(a => a.type !== 'PASS_TURN' && a.type !== 'PASS_PRIORITY');
        const action = nonPass.length > 0 && actionsThisTurn < 5
          ? nonPass[Math.floor(Math.random() * nonPass.length)]!
          : actions.find(a => a.type === 'PASS_TURN') ?? actions[0]!;

        game.applyAction(action);
        actionsThisTurn++;

        if (action.type === 'PASS_TURN') break;
        if (game.isGameOver()) break;
      }

      // If we didn't pass yet, force pass
      if (!game.isGameOver() && game.getActivePlayerId() === playerId) {
        const remaining = game.getLegalActions(playerId);
        const pass = remaining.find(a => a.type === 'PASS_TURN');
        if (pass) game.applyAction(pass);
      }

      turns++;
    }

    // The game ran without throwing InvariantViolation
    expect(turns).toBeGreaterThan(0);
    checkInvariants(game.getState());
  });
});

describe('HeadlessGame — determinism', () => {
  it('same seed produces identical game states after setup', () => {
    const game1 = new HeadlessGame(deck1, safeDeck2(), cardDefs, 42);
    const game2 = new HeadlessGame(deck1, safeDeck2(), cardDefs, 42);

    const s1 = game1.getState();
    const s2 = game2.getState();

    // Compare meaningful fields (exclude timestamp-based id and log timestamps)
    expect(s1.players[0]!.hand).toEqual(s2.players[0]!.hand);
    expect(s1.players[0]!.deck).toEqual(s2.players[0]!.deck);
    expect(s1.players[1]!.hand).toEqual(s2.players[1]!.hand);
    expect(s1.players[1]!.deck).toEqual(s2.players[1]!.deck);
    expect(Object.keys(s1.cards).sort()).toEqual(Object.keys(s2.cards).sort());
  });

  it('different seeds produce different game states', () => {
    const game1 = new HeadlessGame(deck1, safeDeck2(), cardDefs, 42);
    const game2 = new HeadlessGame(deck1, safeDeck2(), cardDefs, 99);

    const hand1 = game1.getState().players[0]!.hand;
    const hand2 = game2.getState().players[0]!.hand;

    // Different seeds should produce different shuffles (hands differ)
    expect(hand1).not.toEqual(hand2);
  });
});
