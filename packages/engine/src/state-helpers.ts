import type { GameState } from './state.js';
import type { PlayerState, CardInstance } from './types/player.js';
import type { BattlefieldState, LogEntry } from './types/zones.js';

/**
 * Immutable state update helpers.
 * These produce new state objects without mutating the original.
 */

export function updatePlayer(
  state: GameState,
  playerIndex: number,
  updates: Partial<PlayerState>,
): GameState {
  const players = state.players.map((p, i) =>
    i === playerIndex ? { ...p, ...updates } : p,
  );
  return { ...state, players };
}

export function updatePlayerById(
  state: GameState,
  playerId: string,
  updates: Partial<PlayerState>,
): GameState {
  const index = state.players.findIndex(p => p.id === playerId);
  if (index === -1) return state;
  return updatePlayer(state, index, updates);
}

export function updateCard(
  state: GameState,
  instanceId: string,
  updates: Partial<CardInstance>,
): GameState {
  const existing = state.cards[instanceId];
  if (!existing) return state;
  return {
    ...state,
    cards: {
      ...state.cards,
      [instanceId]: { ...existing, ...updates },
    },
  };
}

export function updateBattlefield(
  state: GameState,
  battlefieldId: string,
  updates: Partial<BattlefieldState>,
): GameState {
  const battlefields = state.battlefields.map(bf =>
    bf.id === battlefieldId ? { ...bf, ...updates } : bf,
  );
  return { ...state, battlefields };
}

export function getPlayerIndex(state: GameState, playerId: string): number {
  return state.players.findIndex(p => p.id === playerId);
}

export function getActivePlayer(state: GameState): PlayerState {
  return state.players[state.activePlayerIndex]!;
}

export function getCard(state: GameState, instanceId: string): CardInstance | undefined {
  return state.cards[instanceId];
}

export function getPlayerCards(state: GameState, playerId: string): CardInstance[] {
  return Object.values(state.cards).filter(c => c.ownerId === playerId);
}

export function addLogEntry(state: GameState, message: string): GameState {
  const entry: LogEntry = {
    turn: state.turn,
    playerIndex: state.activePlayerIndex,
    message,
    timestamp: Date.now(),
  };
  return { ...state, log: [...state.log, entry] };
}

/**
 * Move a card instanceId from one player zone array to another.
 */
export function moveCardBetweenZones(
  state: GameState,
  playerId: string,
  cardInstanceId: string,
  fromZone: keyof Pick<PlayerState, 'deck' | 'hand' | 'field' | 'base' | 'runeDeck' | 'runePool' | 'graveyard'>,
  toZone: keyof Pick<PlayerState, 'deck' | 'hand' | 'field' | 'base' | 'runeDeck' | 'runePool' | 'graveyard'>,
): GameState {
  const playerIndex = getPlayerIndex(state, playerId);
  if (playerIndex === -1) return state;

  const player = state.players[playerIndex]!;
  const from = player[fromZone].filter(id => id !== cardInstanceId);
  const to = [...player[toZone], cardInstanceId];

  return updatePlayer(state, playerIndex, {
    [fromZone]: from,
    [toZone]: to,
  } as Partial<PlayerState>);
}
