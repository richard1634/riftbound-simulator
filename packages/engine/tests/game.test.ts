import { describe, it, expect } from 'vitest';
import { Phase, TimingState, getLegalActions } from '../src/index.js';
import { createTestGame } from './helpers.js';

describe('Game initialization', () => {
  it('should create a game in SETUP phase', () => {
    const { game } = createTestGame();
    const state = game.getState();

    expect(state.phase).toBe(Phase.SETUP);
    expect(state.turn).toBe(1);
    expect(state.players).toHaveLength(2);
    expect(state.battlefields).toHaveLength(2);
    expect(state.winner).toBeNull();
  });

  it('should have correct player setup', () => {
    const { game } = createTestGame();
    const state = game.getState();

    const p1 = state.players[0]!;
    expect(p1.name).toBe('Alice');
    expect(p1.id).toBe('player-1');
    expect(p1.score).toBe(0);
    expect(p1.deck).toHaveLength(40);
    expect(p1.runeDeck).toHaveLength(12);
    expect(p1.hand).toHaveLength(0);
    expect(p1.isGoingSecond).toBe(false);

    const p2 = state.players[1]!;
    expect(p2.isGoingSecond).toBe(true);
  });

  it('should shuffle decks deterministically with same seed', () => {
    const { game: game1 } = createTestGame(42);
    const { game: game2 } = createTestGame(42);

    const s1 = game1.getState();
    const s2 = game2.getState();

    expect(s1.players[0]!.deck).toEqual(s2.players[0]!.deck);
    expect(s1.players[1]!.deck).toEqual(s2.players[1]!.deck);
  });

  it('should produce different shuffles with different seeds', () => {
    const { game: game1 } = createTestGame(42);
    const { game: game2 } = createTestGame(99);

    const s1 = game1.getState();
    const s2 = game2.getState();

    // Very unlikely to be identical with different seeds
    expect(s1.players[0]!.deck).not.toEqual(s2.players[0]!.deck);
  });
});

describe('Game start and phase transitions', () => {
  it('should deal starting hands and advance to ACTION phase on start()', () => {
    const { game } = createTestGame();
    const state = game.start();

    // Should have auto-advanced through AWAKEN → BEGINNING → CHANNEL → DRAW → ACTION
    expect(state.phase).toBe(Phase.ACTION);
    expect(state.turn).toBe(1);
    expect(state.activePlayerIndex).toBe(0);

    // Player 1 should have 4 cards in hand (starting hand) + 1 from draw phase = 5
    // Wait: draw happens in phase D, and starting hand is dealt in start().
    // start() deals 4, then phases: A (ready), B (score 0), C (channel 2 runes), D (draw 1)
    const p1 = state.players[0]!;
    expect(p1.hand).toHaveLength(5); // 4 starting + 1 draw
    expect(p1.deck).toHaveLength(35); // 40 - 5

    // Player 1 should have 2 runes channeled
    expect(p1.runePool).toHaveLength(2);
    expect(p1.runeDeck).toHaveLength(10);
  });

  it('should not score points on turn 1 (no battlefields held)', () => {
    const { game } = createTestGame();
    const state = game.start();

    expect(state.players[0]!.score).toBe(0);
  });
});

describe('Action phase - rune management', () => {
  it('should allow exhausting a rune for energy', () => {
    const { game, registry } = createTestGame();
    game.start();

    const state = game.getState();
    const p1 = state.players[0]!;
    const runeId = p1.runePool[0]!;

    const newState = game.applyAction({
      type: 'EXHAUST_RUNE',
      playerId: 'player-1',
      runeInstanceId: runeId,
    });

    const updatedP1 = newState.players[0]!;
    expect(updatedP1.resources.energy).toBe(1);
  });

  it('should allow recycling a rune for power', () => {
    const { game } = createTestGame();
    game.start();

    const state = game.getState();
    const p1 = state.players[0]!;
    const runeId = p1.runePool[0]!;

    const newState = game.applyAction({
      type: 'RECYCLE_RUNE',
      playerId: 'player-1',
      runeInstanceId: runeId,
    });

    const updatedP1 = newState.players[0]!;
    // Should have 1 power in each of player's domains (FURY and MIND)
    expect(updatedP1.resources.power.FURY).toBe(1);
    expect(updatedP1.resources.power.MIND).toBe(1);
    // Rune should have moved back to rune deck
    expect(updatedP1.runePool).toHaveLength(1);
    expect(updatedP1.runeDeck).toHaveLength(11);
  });
});

describe('Action phase - end turn', () => {
  it('should advance to next player when ending turn', () => {
    const { game } = createTestGame();
    game.start();

    const newState = game.applyAction({
      type: 'END_TURN',
      playerId: 'player-1',
    });

    // Should have advanced through END phase, then auto-advanced through P2's ABCD
    expect(newState.phase).toBe(Phase.ACTION);
    expect(newState.activePlayerIndex).toBe(1);

    // Player 2 gets 3 runes on first turn (going second rule)
    const p2 = newState.players[1]!;
    expect(p2.runePool).toHaveLength(3);
  });

  it('should increment turn number after both players take turns', () => {
    const { game } = createTestGame();
    game.start();

    // Player 1 ends turn
    game.applyAction({ type: 'END_TURN', playerId: 'player-1' });
    // Player 2 ends turn
    const state = game.applyAction({ type: 'END_TURN', playerId: 'player-2' });

    // Back to player 1, turn 2
    expect(state.turn).toBe(2);
    expect(state.activePlayerIndex).toBe(0);
  });
});

describe('Concede', () => {
  it('should end the game with opponent as winner', () => {
    const { game } = createTestGame();
    game.start();

    const state = game.applyAction({
      type: 'CONCEDE',
      playerId: 'player-1',
    });

    expect(state.phase).toBe(Phase.GAME_OVER);
    expect(state.winner).toBe('player-2');
    expect(game.isGameOver()).toBe(true);
  });
});

describe('Legal actions', () => {
  it('should enumerate available actions for the active player', () => {
    const { game, registry } = createTestGame();
    game.start();

    const actions = getLegalActions(game.getState(), 'player-1', registry.getMap());

    // Should always have PASS_PRIORITY, END_TURN, CONCEDE
    expect(actions.some(a => a.type === 'PASS_PRIORITY')).toBe(true);
    expect(actions.some(a => a.type === 'END_TURN')).toBe(true);
    expect(actions.some(a => a.type === 'CONCEDE')).toBe(true);

    // Should be able to exhaust runes
    expect(actions.some(a => a.type === 'EXHAUST_RUNE')).toBe(true);

    // Should be able to recycle runes
    expect(actions.some(a => a.type === 'RECYCLE_RUNE')).toBe(true);
  });

  it('should return no actions for non-active player', () => {
    const { game, registry } = createTestGame();
    game.start();

    const actions = getLegalActions(game.getState(), 'player-2', registry.getMap());

    expect(actions).toHaveLength(0);
  });
});

describe('Deterministic replay', () => {
  it('should produce identical states when replaying with same seed and actions', () => {
    const { game: game1, registry } = createTestGame(42);
    game1.start();

    // Play some actions
    const state1 = game1.getState();
    const runeId = state1.players[0]!.runePool[0]!;
    game1.applyAction({ type: 'EXHAUST_RUNE', playerId: 'player-1', runeInstanceId: runeId });
    game1.applyAction({ type: 'END_TURN', playerId: 'player-1' });
    const finalState1 = game1.getState();

    // Replay with same seed
    const { game: game2 } = createTestGame(42);
    game2.start();
    const state2 = game2.getState();
    const runeId2 = state2.players[0]!.runePool[0]!;
    game2.applyAction({ type: 'EXHAUST_RUNE', playerId: 'player-1', runeInstanceId: runeId2 });
    game2.applyAction({ type: 'END_TURN', playerId: 'player-1' });
    const finalState2 = game2.getState();

    // States should be identical (ignoring log timestamps)
    expect(finalState1.players).toEqual(finalState2.players);
    expect(finalState1.cards).toEqual(finalState2.cards);
    expect(finalState1.battlefields).toEqual(finalState2.battlefields);
    expect(finalState1.phase).toBe(finalState2.phase);
    expect(finalState1.turn).toBe(finalState2.turn);
  });
});
