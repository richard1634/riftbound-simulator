import type { Server, Socket } from 'socket.io';
import type { RoomManager } from '../room/RoomManager.js';
import type { SessionManager } from './sessionManager.js';
import type {
  FreePlayClientMessage,
  FreePlayServerMessage,
  DeckList,
  BoardAction,
  EphemeralAction,
} from '@riftbound/shared';
import { randomUUID } from 'node:crypto';

/**
 * Set up Socket.IO event handlers for free-play game rooms.
 */
export function setupSocketHandlers(
  io: Server,
  roomManager: RoomManager,
  sessionManager: SessionManager,
): void {
  io.on('connection', (socket: Socket) => {
    console.log(`Socket connected: ${socket.id}`);

    socket.on('message', (msg: FreePlayClientMessage) => {
      try {
        handleMessage(io, socket, msg, roomManager, sessionManager);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unknown error';
        send(socket, { type: 'ERROR', message });
      }
    });

    socket.on('disconnect', () => {
      handleDisconnect(io, socket, roomManager, sessionManager);
    });
  });
}

function send(socket: Socket, msg: FreePlayServerMessage): void {
  socket.emit('message', msg);
}

function broadcast(io: Server, roomCode: string, msg: FreePlayServerMessage, excludeSocketId?: string): void {
  if (excludeSocketId) {
    io.to(roomCode).except(excludeSocketId).emit('message', msg);
  } else {
    io.to(roomCode).emit('message', msg);
  }
}

function handleMessage(
  io: Server,
  socket: Socket,
  msg: FreePlayClientMessage,
  roomManager: RoomManager,
  sessionManager: SessionManager,
): void {
  switch (msg.type) {
    case 'CREATE_ROOM':
      handleCreateRoom(io, socket, msg.playerName, msg.deck, roomManager, sessionManager);
      break;
    case 'JOIN_ROOM':
      handleJoinRoom(io, socket, msg.roomCode, msg.playerName, msg.deck, roomManager, sessionManager);
      break;
    case 'BOARD_ACTION':
      handleBoardAction(io, socket, msg.action, roomManager, sessionManager);
      break;
    case 'EPHEMERAL':
      handleEphemeral(io, socket, msg.action, roomManager, sessionManager);
      break;
    case 'CHAT':
      handleChat(io, socket, msg.message, roomManager, sessionManager);
      break;
    case 'UNDO':
      handleUndo(io, socket, roomManager, sessionManager);
      break;
    case 'RECONNECT':
      handleReconnect(io, socket, msg.roomCode, msg.sessionId, roomManager, sessionManager);
      break;
  }
}

function handleCreateRoom(
  _io: Server,
  socket: Socket,
  playerName: string,
  deck: DeckList,
  roomManager: RoomManager,
  sessionManager: SessionManager,
): void {
  const room = roomManager.createRoom();
  const playerId = randomUUID();
  const sessionId = sessionManager.createSession(room.code, playerId, socket.id);

  room.addPlayer({
    id: playerId,
    name: playerName,
    sessionId,
    socketId: socket.id,
    deck,
    connected: true,
  });

  socket.join(room.code);
  send(socket, { type: 'ROOM_CREATED', roomCode: room.code, sessionId });
  console.log(`${playerName} created room ${room.code}`);
}

function handleJoinRoom(
  io: Server,
  socket: Socket,
  roomCode: string,
  playerName: string,
  deck: DeckList,
  roomManager: RoomManager,
  sessionManager: SessionManager,
): void {
  const room = roomManager.getRoom(roomCode);
  if (!room) {
    send(socket, { type: 'ERROR', message: `Room ${roomCode} not found.` });
    return;
  }
  if (room.isFull) {
    send(socket, { type: 'ERROR', message: 'Room is full.' });
    return;
  }

  const playerId = randomUUID();
  const sessionId = sessionManager.createSession(room.code, playerId, socket.id);
  const playerIndex = room.addPlayer({
    id: playerId,
    name: playerName,
    sessionId,
    socketId: socket.id,
    deck,
    connected: true,
  });

  socket.join(room.code);

  // Notify existing player
  broadcast(io, room.code, { type: 'PLAYER_JOINED', playerName, playerIndex }, socket.id);

  // Start the game now that both players are in
  const boardState = room.startGame();

  // Send board state to both players
  // Player who just joined
  send(socket, {
    type: 'ROOM_JOINED',
    sessionId,
    boardState,
    yourPlayerIndex: playerIndex,
  });

  // Tell player 1 the game started too
  const p1 = room.players[0]!;
  if (p1.socketId) {
    const p1Socket = io.sockets.sockets.get(p1.socketId);
    if (p1Socket) {
      send(p1Socket, {
        type: 'ROOM_JOINED',
        sessionId: p1.sessionId,
        boardState,
        yourPlayerIndex: 0,
      });
    }
  }

  console.log(`${playerName} joined room ${room.code}. Game started!`);
}

function handleBoardAction(
  io: Server,
  socket: Socket,
  action: BoardAction,
  roomManager: RoomManager,
  sessionManager: SessionManager,
): void {
  const session = sessionManager.getBySocketId(socket.id);
  if (!session) {
    send(socket, { type: 'ERROR', message: 'Not in a room.' });
    return;
  }

  const room = roomManager.getRoom(session.roomCode);
  if (!room?.boardState) {
    send(socket, { type: 'ERROR', message: 'Game not started.' });
    return;
  }

  const playerIndex = room.getPlayerIndex(session.playerId);

  // Apply action through shared reducer (server is source of truth)
  room.applyAction(action);

  // Broadcast to all other clients
  broadcast(io, room.code, {
    type: 'BOARD_UPDATE',
    action,
    byPlayerIndex: playerIndex,
  }, socket.id);
}

function handleEphemeral(
  io: Server,
  socket: Socket,
  action: EphemeralAction,
  roomManager: RoomManager,
  sessionManager: SessionManager,
): void {
  const session = sessionManager.getBySocketId(socket.id);
  if (!session) return;

  const room = roomManager.getRoom(session.roomCode);
  if (!room) return;

  const playerIndex = room.getPlayerIndex(session.playerId);

  // Broadcast to all other clients (not persisted)
  broadcast(io, room.code, {
    type: 'EPHEMERAL',
    action,
    byPlayerIndex: playerIndex,
  }, socket.id);
}

function handleChat(
  io: Server,
  socket: Socket,
  message: string,
  roomManager: RoomManager,
  sessionManager: SessionManager,
): void {
  const session = sessionManager.getBySocketId(socket.id);
  if (!session) return;

  const room = roomManager.getRoom(session.roomCode);
  if (!room) return;

  const player = room.getPlayerBySessionId(session.sessionId);
  if (!player) return;

  broadcast(io, room.code, {
    type: 'CHAT',
    from: player.name,
    message,
    timestamp: Date.now(),
  });
}

function handleUndo(
  io: Server,
  socket: Socket,
  roomManager: RoomManager,
  sessionManager: SessionManager,
): void {
  const session = sessionManager.getBySocketId(socket.id);
  if (!session) return;

  const room = roomManager.getRoom(session.roomCode);
  if (!room) return;

  const newState = room.undo();
  if (newState) {
    broadcast(io, room.code, { type: 'FULL_STATE', boardState: newState });
  }
}

function handleReconnect(
  io: Server,
  socket: Socket,
  roomCode: string,
  sessionId: string,
  roomManager: RoomManager,
  sessionManager: SessionManager,
): void {
  const session = sessionManager.getSession(sessionId);
  if (!session || session.roomCode !== roomCode) {
    send(socket, { type: 'ERROR', message: 'Invalid session.' });
    return;
  }

  const room = roomManager.getRoom(roomCode);
  if (!room) {
    send(socket, { type: 'ERROR', message: 'Room no longer exists.' });
    return;
  }

  const player = room.getPlayerBySessionId(sessionId);
  if (!player) {
    send(socket, { type: 'ERROR', message: 'Player not found in room.' });
    return;
  }

  // Update socket references
  player.socketId = socket.id;
  player.connected = true;
  sessionManager.updateSocketId(sessionId, socket.id);
  socket.join(roomCode);

  const playerIndex = room.getPlayerIndex(player.id);

  // Send current state
  if (room.boardState) {
    send(socket, {
      type: 'ROOM_JOINED',
      sessionId,
      boardState: room.boardState,
      yourPlayerIndex: playerIndex,
    });
  }

  // Notify opponent
  broadcast(io, roomCode, { type: 'PLAYER_RECONNECTED', playerIndex }, socket.id);
  console.log(`${player.name} reconnected to room ${roomCode}`);
}

function handleDisconnect(
  io: Server,
  socket: Socket,
  roomManager: RoomManager,
  sessionManager: SessionManager,
): void {
  const session = sessionManager.getBySocketId(socket.id);
  if (!session) return;

  const room = roomManager.getRoom(session.roomCode);
  if (!room) return;

  const player = room.getPlayerBySessionId(session.sessionId);
  if (player) {
    player.connected = false;
    player.socketId = null;
    const playerIndex = room.getPlayerIndex(player.id);
    broadcast(io, room.code, { type: 'PLAYER_DISCONNECTED', playerIndex });
    console.log(`${player.name} disconnected from room ${room.code}`);
  }
}
