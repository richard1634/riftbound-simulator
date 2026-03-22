import Fastify from 'fastify';
import cors from '@fastify/cors';
import { Server } from 'socket.io';
import { RoomManager } from './room/RoomManager.js';
import { SessionManager } from './socket/sessionManager.js';
import { setupSocketHandlers } from './socket/socketHandler.js';

const PORT = parseInt(process.env['PORT'] ?? '3001', 10);
const CLIENT_ORIGIN = process.env['CLIENT_ORIGIN'] ?? 'http://localhost:5173';

async function main() {
  const app = Fastify({ logger: false });
  await app.register(cors, { origin: CLIENT_ORIGIN });

  // Health check
  app.get('/health', async () => ({ status: 'ok', rooms: roomManager.activeRoomCount }));

  // Socket.IO on top of Fastify's HTTP server
  const io = new Server(app.server, {
    cors: { origin: CLIENT_ORIGIN, methods: ['GET', 'POST'] },
  });

  const roomManager = new RoomManager();
  const sessionManager = new SessionManager();

  roomManager.start();
  setupSocketHandlers(io, roomManager, sessionManager);

  await app.listen({ port: PORT, host: '0.0.0.0' });
  console.log(`Riftbound server listening on http://localhost:${PORT}`);
  console.log(`Accepting client connections from ${CLIENT_ORIGIN}`);
}

main().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
