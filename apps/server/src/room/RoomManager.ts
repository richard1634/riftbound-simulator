import { Room } from './Room.js';
import { generateRoomCode } from './roomCode.js';

const STALE_ROOM_TIMEOUT = 10 * 60 * 1000; // 10 minutes without activity
const CLEANUP_INTERVAL = 5 * 60 * 1000;     // check every 5 minutes

/**
 * Manages all active rooms in memory.
 */
export class RoomManager {
  private rooms = new Map<string, Room>();
  private cleanupTimer: ReturnType<typeof setInterval> | null = null;

  start(): void {
    this.cleanupTimer = setInterval(() => this.cleanup(), CLEANUP_INTERVAL);
  }

  stop(): void {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
  }

  createRoom(): Room {
    let code: string;
    do {
      code = generateRoomCode();
    } while (this.rooms.has(code));

    const room = new Room(code);
    this.rooms.set(code, room);
    console.log(`Room ${code} created. Active rooms: ${this.rooms.size}`);
    return room;
  }

  getRoom(code: string): Room | undefined {
    return this.rooms.get(code.toUpperCase());
  }

  deleteRoom(code: string): void {
    this.rooms.delete(code);
    console.log(`Room ${code} deleted. Active rooms: ${this.rooms.size}`);
  }

  get activeRoomCount(): number {
    return this.rooms.size;
  }

  private cleanup(): void {
    const now = Date.now();
    for (const [code, room] of this.rooms) {
      const isStale = now - room.lastActivity > STALE_ROOM_TIMEOUT;
      const isEmpty = !room.hasConnectedPlayers;

      if (isStale && isEmpty) {
        this.rooms.delete(code);
        console.log(`Room ${code} cleaned up (stale).`);
      }
    }
  }
}
