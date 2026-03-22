import type { BoardAction, EphemeralAction } from './boardAction.js';
import type { BoardState } from './boardState.js';
import type { DeckList } from './deckList.js';

// ── Client → Server ──

export type FreePlayClientMessage =
  | { type: 'CREATE_ROOM'; playerName: string; deck: DeckList }
  | { type: 'JOIN_ROOM'; roomCode: string; playerName: string; deck: DeckList }
  | { type: 'BOARD_ACTION'; action: BoardAction }
  | { type: 'EPHEMERAL'; action: EphemeralAction }
  | { type: 'CHAT'; message: string }
  | { type: 'UNDO' }
  | { type: 'RECONNECT'; roomCode: string; sessionId: string };

// ── Server → Client ──

export type FreePlayServerMessage =
  | { type: 'ROOM_CREATED'; roomCode: string; sessionId: string }
  | { type: 'ROOM_JOINED'; sessionId: string; boardState: BoardState; yourPlayerIndex: number }
  | { type: 'BOARD_UPDATE'; action: BoardAction; byPlayerIndex: number }
  | { type: 'EPHEMERAL'; action: EphemeralAction; byPlayerIndex: number }
  | { type: 'FULL_STATE'; boardState: BoardState }
  | { type: 'CHAT'; from: string; message: string; timestamp: number }
  | { type: 'PLAYER_JOINED'; playerName: string; playerIndex: number }
  | { type: 'PLAYER_DISCONNECTED'; playerIndex: number }
  | { type: 'PLAYER_RECONNECTED'; playerIndex: number }
  | { type: 'ERROR'; message: string };
