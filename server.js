
const express = require("express");
const http = require("http");
const cors = require("cors");
const crypto = require("crypto");
const { Server } = require("socket.io");
const { Chess } = require("chess.js");

const app = express();
app.use(express.json());

const allowedOrigins = (process.env.FRONTEND_URL || "")
  .split(",")
  .map(s => s.trim())
  .filter(Boolean);

app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.length === 0 || allowedOrigins.includes(origin)) {
      return callback(null, true);
    }
    callback(new Error("CORS: bu manzilga ruxsat berilmagan"));
  }
}));

app.get("/", (req, res) => {
  res.send("Royal Chess 3D server ishlayapti.");
});

app.get("/health", (req, res) => {
  res.json({
    status: "ok",
    service: "Royal Chess 3D",
    activeRooms: rooms.size,
    connectedPlayers: io.engine.clientsCount
  });
});

const server = http.createServer(app);
const io = new Server(server, {
  pingInterval: 20000,
  pingTimeout: 60000,
  connectTimeout: 20000,
  cors: {
    origin: allowedOrigins.length ? allowedOrigins : "*",
    methods: ["GET", "POST"]
  }
});

const rooms = new Map();
const waitingPlayers = [];

function verifyTelegramInitData(initData) {
  const token = process.env.BOT_TOKEN;
  if (!token) return true;
  if (!initData) return false;

  try {
    const params = new URLSearchParams(initData);
    const receivedHash = params.get("hash");
    if (!receivedHash) return false;

    params.delete("hash");
    const dataCheckString = [...params.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, value]) => `${key}=${value}`)
      .join("\n");

    const secretKey = crypto
      .createHmac("sha256", "WebAppData")
      .update(token)
      .digest();

    const calculatedHash = crypto
      .createHmac("sha256", secretKey)
      .update(dataCheckString)
      .digest("hex");

    const a = Buffer.from(calculatedHash, "hex");
    const b = Buffer.from(receivedHash, "hex");
    if (a.length !== b.length) return false;
    if (!crypto.timingSafeEqual(a, b)) return false;

    const authDate = Number(params.get("auth_date") || 0);
    if (!authDate || Date.now() / 1000 - authDate > 86400) return false;

    return true;
  } catch {
    return false;
  }
}

io.use((socket, next) => {
  const auth = socket.handshake.auth || {};
  const initData = auth.initData || "";

  if (process.env.BOT_TOKEN && initData && !verifyTelegramInitData(initData)) {
    return next(new Error("Telegram ma’lumotlari tasdiqlanmadi"));
  }

  const suppliedUser = auth.user || {};
  socket.data.user = {
    id: String(suppliedUser.id || socket.id),
    name: String(suppliedUser.name || "Mehmon").slice(0, 40)
  };
  next();
});

function makeRoomCode() {
  let code;
  do {
    code = crypto.randomBytes(3).toString("hex").toUpperCase();
  } while (rooms.has(code));
  return code;
}

function removeFromQueue(socketId) {
  const index = waitingPlayers.findIndex(id => id === socketId);
  if (index !== -1) waitingPlayers.splice(index, 1);
}

function startRoom(room) {
  if (room.players.size !== 2) return;

  const players = [...room.players.entries()];
  for (const [socketId, player] of players) {
    const opponent = players.find(([id]) => id !== socketId)?.[1];
    io.to(socketId).emit("game-start", {
      room: room.code,
      color: player.color,
      opponentName: opponent?.user.name || "Raqib",
      fen: room.game.fen()
    });
  }
}

function addPlayerToRoom(socket, room, color) {
  room.players.set(socket.id, {
    color,
    user: socket.data.user
  });
  socket.data.room = room.code;
  socket.join(room.code);
}

function leaveRoom(socket, notify = true) {
  const code = socket.data.room;
  if (!code) return;

  const room = rooms.get(code);
  socket.leave(code);
  socket.data.room = null;

  if (!room) return;

  room.players.delete(socket.id);
  if (notify) {
    for (const id of room.players.keys()) {
      io.to(id).emit("opponent-left");
    }
  }

  rooms.delete(code);
}

function pairPlayers(socketA, socketB, roomCode) {
  const room = {
    code: roomCode,
    game: new Chess(),
    players: new Map()
  };
  rooms.set(roomCode, room);
  addPlayerToRoom(socketA, room, "w");
  addPlayerToRoom(socketB, room, "b");
  startRoom(room);
}

io.on("connection", socket => {
  socket.on("create-room", () => {
    removeFromQueue(socket.id);
    if (socket.data.room) leaveRoom(socket);

    const code = makeRoomCode();
    const room = {
      code,
      game: new Chess(),
      players: new Map()
    };
    rooms.set(code, room);
    addPlayerToRoom(socket, room, "w");
    socket.emit("room-created", { room: code });
  });

  socket.on("join-room", data => {
    const code = String(data?.room || "").trim().toUpperCase();
    const room = rooms.get(code);

    if (!/^[A-F0-9]{6}$/.test(code) || !room) {
      socket.emit("server-error", { message: "Bunday xona topilmadi yoki xona egasining aloqasi uzilgan. Xona egasi yangi kod yaratib, sizga qayta yuborsin." });
      return;
    }
    if (room.players.size >= 2) {
      socket.emit("server-error", { message: "Bu xona allaqachon to‘lgan." });
      return;
    }
    if (socket.data.room) leaveRoom(socket);
    removeFromQueue(socket.id);
    addPlayerToRoom(socket, room, "b");
    startRoom(room);
  });

  socket.on("random-match", () => {
    if (socket.data.room) leaveRoom(socket);
    removeFromQueue(socket.id);

    let opponentId = null;
    while (waitingPlayers.length && !opponentId) {
      const candidate = waitingPlayers.shift();
      if (candidate !== socket.id && io.sockets.sockets.has(candidate)) {
        opponentId = candidate;
      }
    }

    if (!opponentId) {
      waitingPlayers.push(socket.id);
      socket.emit("waiting");
      return;
    }

    const opponent = io.sockets.sockets.get(opponentId);
    if (!opponent) {
      waitingPlayers.push(socket.id);
      socket.emit("waiting");
      return;
    }

    pairPlayers(opponent, socket, makeRoomCode());
  });

  socket.on("make-move", data => {
    const code = String(data?.room || "");
    const room = rooms.get(code);
    if (!room || socket.data.room !== code) return;

    const player = room.players.get(socket.id);
    if (!player || room.game.turn() !== player.color) return;

    try {
      const move = room.game.move({
        from: data.from,
        to: data.to,
        promotion: data.promotion || "q"
      });

      if (!move) return;

      io.to(code).emit("move-made", {
        fen: room.game.fen(),
        move,
        gameOver: room.game.isGameOver()
      });
    } catch {
      socket.emit("server-error", { message: "Noto‘g‘ri yurish." });
    }
  });

  socket.on("leave-room", () => leaveRoom(socket));

  socket.on("disconnect", () => {
    removeFromQueue(socket.id);
    leaveRoom(socket, true);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, "0.0.0.0", () => {
  console.log(`Royal Chess server ${PORT}-portda ishga tushdi.`);
});
