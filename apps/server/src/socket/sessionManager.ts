import { randomUUID } from 'node:crypto';

interface Session {
  sessionId: string;
  roomCode: string;
  playerId: string;
  socketId: string | null;
}

/**
 * Tracks player sessions for reconnection support.
 */
export class SessionManager {
  private sessions = new Map<string, Session>();

  createSession(roomCode: string, playerId: string, socketId: string): string {
    const sessionId = randomUUID();
    this.sessions.set(sessionId, {
      sessionId,
      roomCode,
      playerId,
      socketId,
    });
    return sessionId;
  }

  getSession(sessionId: string): Session | undefined {
    return this.sessions.get(sessionId);
  }

  updateSocketId(sessionId: string, socketId: string): void {
    const session = this.sessions.get(sessionId);
    if (session) {
      session.socketId = socketId;
    }
  }

  deleteSession(sessionId: string): void {
    this.sessions.delete(sessionId);
  }

  getBySocketId(socketId: string): Session | undefined {
    for (const session of this.sessions.values()) {
      if (session.socketId === socketId) return session;
    }
    return undefined;
  }
}
