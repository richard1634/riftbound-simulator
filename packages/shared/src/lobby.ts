export type RoomState = 'WAITING' | 'DECK_SUBMIT' | 'IN_PROGRESS' | 'FINISHED';

export interface LobbyRoom {
  id: string;
  name: string;
  state: RoomState;
  players: { id: string; name: string; ready: boolean }[];
  maxPlayers: number;
  createdAt: string;
  spectators: number;
}
