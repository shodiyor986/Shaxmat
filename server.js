
import express from "express";
import http from "http";
import cors from "cors";
import crypto from "crypto";
import { Server } from "socket.io";
import { Chess } from "chess.js";

const app = express();
app.use(cors());
app.use(express.json());

const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: process.env.FRONTEND_URL || "*",
    methods: ["GET", "POST"]
  }
});

const PORT = process.env.PORT || 3000;
const BOT_TOKEN = process.env.BOT_TOKEN;

const rooms = new Map();
const queue = [];

function verifyTelegram(initData) {
  if (!BOT_TOKEN || !initData) return null;

  try {
    const params = new URLSearchParams(initData);
    const hash = params.get("hash");

    if (!hash) return null;

    params.delete("hash");

    const dataCheckString = [...params.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, value]) => `${key}=${value}`)
      .join("\n");

    const secret = crypto
      .createHmac("sha256", "WebAppData")
      .update(BOT_TOKEN)
      .digest();

    const calculatedHash = crypto
      .createHmac("sha256", secret)
      .update(dataCheckString)
      .digest("hex");

    const a = Buffer.from(hash, "hex");
    const b = Buffer.from(calculatedHash, "hex");

    if (a.length !== b.length ||
        !crypto.timingSafeEqual(a, b)) return null;

    const authDate = Number(params.get("auth_date"));
    if (!authDate ||
        Date.now() / 1000 - authDate > 86400 ||
        authDate > Date.now() / 1000 + 60) return null;

    const user = JSON.parse(params.get("user") || "{}");

    if (!user.id) return null;

    return {
      id: String(user.id),
      name: [user.first_name, user.last_name]
        .filter(Boolean).join(" "),
      username: user.username || "",
      photo: user.photo_url || ""
    };
  } catch {
    return null;
  }
}

app.get("/", (req, res) => {
  res.json({
    name: "3D Chess Server",
    status: "online",
    database: false
  });
});

app.get("/health", (req, res) => {
  res.json({ status: "ok", rooms: rooms.size });
});

io.use((socket, next) => {
  const user = verifyTelegram(socket.handshake.auth?.initData);

  if (!user) {
    return next(new Error("Telegram authentication failed"));
  }

  socket.user = user;
  next();
});

function publicRoom(room) {
  return {
    code: room.code,
    players: room.players.map(p => ({
      id: p.id,
      name: p.name,
      username: p.username,
      color: p.color
    })),
    fen: room.game.fen(),
    turn: room.game.turn(),
    status: room.game.isGameOver()
      ? room.game.isCheckmate()
        ? "checkmate"
        : "draw"
      : "playing"
  };
}

function leaveQueue(socketId) {
  const i = queue.findIndex(p => p.socketId === socketId);
  if (i !== -1) queue.splice(i, 1);
}

function createRoom() {
  let code;
  do {
    code = crypto.randomBytes(3).toString("hex").toUpperCase();
  } while (rooms.has(code));

  const room = {
    code,
    game: new Chess(),
    players: [],
    lastMove: null
  };

  rooms.set(code, room);
  return room;
}

function addPlayer(room, socket, color) {
  room.players.push({
    id: socket.user.id,
    name: socket.user.name,
    username: socket.user.username,
    socketId: socket.id,
    color
  });

  socket.join(room.code);
  socket.data.room = room.code;
}

function startGame(room) {
  io.to(room.code).emit("game-start", publicRoom(room));
}

io.on("connection", socket => {
  socket.emit("profile", socket.user);

  socket.on("create-room", () => {
    leaveQueue(socket.id);

    const room = createRoom();
    addPlayer(room, socket, "w");

    socket.emit("room-created", {
      code: room.code,
      color: "w",
      room: publicRoom(room)
    });
  });

  socket.on("join-room", code => {
    code = String(code || "").trim().toUpperCase();
    const room = rooms.get(code);

    if (!room) {
      return socket.emit("game-error", "Bunday xona topilmadi.");
    }

    if (room.players.length >= 2) {
      return socket.emit("game-error", "Xona to‘la.");
    }

    if (room.players.some(p => p.id === socket.user.id)) {
      return socket.emit("game-error", "Bu xonaga allaqachon kirgansiz.");
    }

    addPlayer(room, socket, "b");
    startGame(room);
  });

  socket.on("quick-match", () => {
    leaveQueue(socket.id);

    const opponent = queue.find(p => p.user.id !== socket.user.id);

    if (!opponent) {
      queue.push({
        socketId: socket.id,
        user: socket.user
      });

      socket.emit("match-waiting");
      return;
    }

    const index = queue.indexOf(opponent);
    if (index !== -1) queue.splice(index, 1);

    const otherSocket = io.sockets.sockets.get(opponent.socketId);

    if (!otherSocket || !otherSocket.connected) {
      return socket.emit("match-waiting");
    }

    const room = createRoom();

    addPlayer(room, otherSocket, "w");
    addPlayer(room, socket, "b");

    startGame(room);
  });

  socket.on("make-move", data => {
    const code = socket.data.room;
    const room = rooms.get(code);

    if (!room || room.players.length !== 2) return;

    const player = room.players.find(p => p.socketId === socket.id);

    if (!player || player.color !== room.game.turn()) {
      return socket.emit("game-error", "Hozir sizning navbatingiz emas.");
    }

    if (room.game.isGameOver()) return;

    try {
      const move = room.game.move({
        from: data.from,
        to: data.to,
        promotion: data.promotion || "q"
      });

      room.lastMove = move;

      io.to(code).emit("move-made", {
        fen: room.game.fen(),
        move,
        turn: room.game.turn(),
        check: room.game.isCheck(),
        checkmate: room.game.isCheckmate(),
        draw: room.game.isDraw(),
        gameOver: room.game.isGameOver(),
        history: room.game.history()
      });
    } catch {
      socket.emit("game-error", "Noto‘g‘ri yurish.");
    }
  });

  socket.on("leave-room", () => {
    const code = socket.data.room;
    const room = rooms.get(code);

    if (room) {
      io.to(code).emit("opponent-left");
      rooms.delete(code);
    }

    socket.leave(code || "");
    socket.data.room = null;
  });

  socket.on("disconnect", () => {
    leaveQueue(socket.id);

    const code = socket.data.room;
    const room = rooms.get(code);

    if (room) {
      io.to(code).emit("opponent-left");
      rooms.delete(code);
    }
  });
});

server.listen(PORT, () => {
  console.log(`3D Chess server running on port ${PORT}`);
});
