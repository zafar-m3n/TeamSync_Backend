const { Server } = require("socket.io");
const { authenticateToken } = require("../middleware/auth");
const logger = require("../utils/logger");

let io = null;

const userRoom = (userId) => `user:${userId}`;

// Longest timer setTimeout accepts; tokens living longer are re-checked on reconnect.
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

const initSocket = (server) => {
  io = new Server(server, {
    cors: { origin: process.env.NODE_TEAMSYNC_CLIENT_URL, credentials: true },
  });

  // The token comes only from the handshake auth payload, never the URL.
  io.use(async (socket, next) => {
    try {
      const { user, decoded } = await authenticateToken(socket.handshake.auth?.token);
      socket.data.userId = user.id;
      socket.data.expiresAt = decoded.exp ? decoded.exp * 1000 : null;
      next();
    } catch (err) {
      const error = new Error(err.message);
      error.data = { code: err.code || "UNAUTHENTICATED" };
      next(error);
    }
  });

  io.on("connection", (socket) => {
    socket.join(userRoom(socket.data.userId));

    // A live socket must not outlast its token.
    if (socket.data.expiresAt) {
      const timer = setTimeout(
        () => socket.disconnect(true),
        Math.min(Math.max(socket.data.expiresAt - Date.now(), 0), MAX_TIMEOUT_MS),
      );
      socket.once("disconnect", () => clearTimeout(timer));
    }
  });

  logger.info("Socket.IO ready");
  return io;
};

// Safe to call before initSocket (e.g. the startup termination catch-up): it does nothing.
const emitToUsers = (userIds, event, payload) => {
  if (!io) return;
  const rooms = [...new Set(userIds)].map(userRoom);
  if (rooms.length) io.to(rooms).emit(event, payload);
};

const disconnectUser = (userId) => {
  if (!io) return;
  io.in(userRoom(userId)).disconnectSockets(true);
};

module.exports = { initSocket, emitToUsers, disconnectUser };
