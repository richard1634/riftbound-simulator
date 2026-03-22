import type { BoardState, BoardAction, DeckList } from '@riftbound/shared';
import { boardReducer, createInitialBoard } from '@riftbound/shared';

export interface RoomPlayer {
  id: string;
  name: string;
  sessionId: string;
  socketId: string | null;
  deck: DeckList;
  connected: boolean;
}

/**
 * A game room. Holds the board state, tracks connected players,
 * and applies actions through the shared reducer.
 */
export class Room {
  readonly code: string;
  readonly createdAt: number;
  players: RoomPlayer[] = [];
  boardState: BoardState | null = null;
  lastActivity: number;

  constructor(code: string) {
    this.code = code;
    this.createdAt = Date.now();
    this.lastActivity = Date.now();
  }

  addPlayer(player: RoomPlayer): number {
    if (this.players.length >= 2) {
      throw new Error('Room is full');
    }
    this.players.push(player);
    this.lastActivity = Date.now();
    return this.players.length - 1;
  }

  getPlayerBySessionId(sessionId: string): RoomPlayer | undefined {
    return this.players.find(p => p.sessionId === sessionId);
  }

  getPlayerBySocketId(socketId: string): RoomPlayer | undefined {
    return this.players.find(p => p.socketId === socketId);
  }

  getPlayerIndex(playerId: string): number {
    return this.players.findIndex(p => p.id === playerId);
  }

  get isFull(): boolean {
    return this.players.length >= 2;
  }

  get isReady(): boolean {
    return this.players.length === 2;
  }

  get hasConnectedPlayers(): boolean {
    return this.players.some(p => p.connected);
  }

  /**
   * Initialize the board state once both players have joined.
   */
  startGame(): BoardState {
    if (!this.isReady) {
      throw new Error('Need 2 players to start');
    }

    const p1 = this.players[0]!;
    const p2 = this.players[1]!;

    this.boardState = createInitialBoard(
      this.code,
      { id: p1.id, name: p1.name, deck: p1.deck },
      { id: p2.id, name: p2.name, deck: p2.deck },
      Date.now(), // seed
    );

    this.lastActivity = Date.now();
    return this.boardState;
  }

  /**
   * Apply a board action through the shared reducer.
   */
  applyAction(action: BoardAction): BoardState {
    if (!this.boardState) {
      throw new Error('Game not started');
    }

    this.boardState = boardReducer(this.boardState, action);
    this.lastActivity = Date.now();
    return this.boardState;
  }

  /**
   * Undo the last action by replaying all actions except the last one.
   */
  undo(): BoardState | null {
    if (!this.boardState || this.boardState.actionHistory.length === 0) {
      return null;
    }

    // Replay all actions except the last one
    const actions = this.boardState.actionHistory.slice(0, -1);
    const p1 = this.players[0]!;
    const p2 = this.players[1]!;

    let state = createInitialBoard(
      this.code,
      { id: p1.id, name: p1.name, deck: p1.deck },
      { id: p2.id, name: p2.name, deck: p2.deck },
      Date.now(),
    );

    for (const action of actions) {
      state = boardReducer(state, action);
    }

    this.boardState = state;
    this.lastActivity = Date.now();
    return this.boardState;
  }
}
