import type { GameAction, GameState } from '@riftbound/engine';

// ── Client → Server Messages ──

export type ClientMessage =
  | { type: 'JOIN_ROOM'; roomId: string; token: string }
  | { type: 'GAME_ACTION'; action: GameAction }
  | { type: 'REQUEST_LEGAL_ACTIONS' }
  | { type: 'RECONNECT'; sessionId: string }
  | { type: 'CHAT'; message: string };

// ── Server → Client Messages ──

export type ServerMessage =
  | { type: 'GAME_STATE'; state: GameState }
  | { type: 'LEGAL_ACTIONS'; actions: GameAction[] }
  | { type: 'ACTION_REJECTED'; reason: string }
  | { type: 'GAME_OVER'; winner: string; finalState: GameState }
  | { type: 'OPPONENT_DISCONNECTED'; timeout: number }
  | { type: 'CHAT'; from: string; message: string }
  | { type: 'ERROR'; message: string };
