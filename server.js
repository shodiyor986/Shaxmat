
import express from "express";
import http from "http";
import cors from "cors";
import crypto from "crypto";
import { Server } from "socket.io";
import { Chess } from "chess.js";

const app = express();
const server = http.createServer(app);

const PORT = process.env.PORT || 3000;
const BOT_TOKEN = process.env.BOT_TOKEN;

const FRONTEND_URL = process.env.FRONTEND_URL || "*";

app.use(cors({ origin: FRONTEND_URL }));
app.use(express.json());

app.get("/", (req, res) => {
  res.json({
    name: "3D Chess",
    status: "online",
    database: false
  });
});

app.get("/health", (req, res) => {
  res.json({
    status: "ok",
    activeRooms: rooms.size,
    waitingPlayers: queue.length
  });
});

const io = new Server(server, {
  cors: {
    origin: FRONTEND_URL,
    methods: ["GET", "POST"]
  }
});

// Vaqtinchalik RAM xotirasi
const rooms = new Map();
const queue = new Map();

function verifyTelegram(initData) {
  if (!BOT_TOKEN || !initData) return null;

  try {
    const params = new URLSearchParams(initData);
    const hash = params.get("hash");

    if (!hash || !/^[a-f0-9]{64}$/i.test(hash)) {
      return null;
    }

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

    const received = Buffer.from(hash, "hex");
    const expected = Buffer.from(calculatedHash, "hex");

    if (received.length !== expected.length ||
        !crypto.timingSafeEqual(received, expected)) {
      return null;
    }

    const authDate = Number(params.get("auth_date"));
    const now = Math.floor(Date.now() / 1000);

    if (!authDate || now - authDate > 86400 || authDate > now + 60) {
      return null;
    }

    const user = JSON.parse(params.get("user") || "{}");

    if (!user.id) return null;

    return {
      id: String(user.id),
      name: [user.first_name, user.last_name]
        .filter(Boolean).join(" "),
      username: user.username || "",
      photo: user.photo_url || ""
    };
  } catch (error) {
    console.error("Telegram validation error:", error.message);
    return null;
  }
}

// Faqat Telegram orqali tasdiqlangan foydalanuvchilar
io.use((socket, next) => {
  const initData = socket.handshake.auth?.initData;
  const user = verifyTelegram(initData);

  if (!user) {
    return next(new Error("Telegram authentication failed"));
  }

  socket.user = user;
  next();
});

function removeFromQueue(socketId) {
  for (const [id, player] of queue) {
    if (player.socketId === socketId) {
      queue.delete(id);
    }
  }
}

function cleanupRoom(code) {
  const room = rooms.get(code);
  if (!room) return;

  clearTimeout(room.timer);

  for (const player of room.players) {
    const socket = io.sockets.sockets.get(player.socketId);

    if (socket) {
      socket.leave(code);
      socket.data.room = null;
    }
  }

  rooms.delete(code);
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
    timer: null
  };

  // 2 soat foydalanilmagan xonani saqlamaymiz
  room.timer = setTimeout(() => cleanupRoom(code), 2 * 60 * 60 * 1000);

  rooms.set(code, room);

  return room;
}

function roomData(room) {
  return {
    code: room.code,
    fen: room.game.fen(),
    turn: room.game.turn(),
    players: room.players.map(player => ({
      id: player.id,
      name: player.name,
      username: player.username,
      color: player.color
    }))
  };
}

function addPlayer(room, socket, color) {
  const player = {
    id: socket.user.id,
    name: socket.user.name,
    username: socket.user.username,
    socketId: socket.id,
    color
  };

  room.players.push(player);

  socket.join(room.code);
  socket.data.room = room.code;
}

function startGame(room) {
  io.to(room.code).emit("game-start", roomData(room));
}

io.on("connection", socket => {
  console.log("Player connected:", socket.user.name);

  socket.emit("profile", socket.user);

  // Xona yaratish
  socket.on("create-room", () => {
    if (socket.data.room) {
      return socket.emit("game-error", "Avvalgi xonadan chiqing.");
    }

    removeFromQueue(socket.id);

    const room = createRoom();

    addPlayer(room, socket, "w");

    socket.emit("room-created", {
      code: room.code,
      color: "w",
      room: roomData(room)
    });
  });

  // Xonaga qo'shilish
  socket.on("join-room", input => {
    if (socket.data.room) {
      return socket.emit("game-error", "Avvalgi xonadan chiqing.");
    }

    const code = String(input || "").trim().toUpperCase();

    if (!/^[A-F0-9]{6}$/.test(code)) {
      return socket.emit("game-error", "Xona kodi noto'g'ri.");
    }

    const room = rooms.get(code);

    if (!room) {
      return socket.emit("game-error", "Xona topilmadi.");
    }

    if (room.players.length >= 2) {
      return socket.emit("game-error", "Xona to'la.");
    }

    if (room.players.some(p => p.id === socket.user.id)) {
      return socket.emit("game-error", "Siz bu xonada borsiz.");
    }

    removeFromQueue(socket.id);

    addPlayer(room, socket, "b");
    startGame(room);
  });

  // Tasodifiy raqib
  socket.on("quick-match", () => {
    if (socket.data.room) {
      return socket.emit("game-error", "Avvalgi xonadan chiqing.");
    }

    removeFromQueue(socket.id);

    let opponent = null;

    for (const [id, player] of queue) {
      if (player.user.id !== socket.user.id) {
        const other = io.sockets.sockets.get(player.socketId);

        if (other?.connected) {
          opponent = player;
          break;
        }

        queue.delete(id);
      }
    }

    if (!opponent) {
      queue.set(socket.id, {
        socketId: socket.id,
        user: socket.user
      });

      socket.emit("match-waiting");
      return;
    }

    queue.delete(opponent.socketId);

    const otherSocket = io.sockets.sockets.get(opponent.socketId);

    if (!otherSocket || !otherSocket.connected) {
      socket.emit("match-waiting");
      queue.set(socket.id, {
        socketId: socket.id,
        user: socket.user
      });
      return;
    }

    const room = createRoom();

    addPlayer(room, otherSocket, "w");
    addPlayer(room, socket, "b");

    startGame(room);
  });

  // Yurishni qabul qilish
  socket.on("make-move", data => {
    const room = rooms.get(socket.data.room);

    if (!room || room.players.length !== 2) return;
    if (room.game.isGameOver()) return;

    const player = room.players.find(p => p.socketId === socket.id);

    if (!player) return;

    if (player.color !== room.game.turn()) {
      return socket.emit("game-error", "Hozir sizning navbatingiz emas.");
    }

    try {
      if (!data ||
          typeof data.from !== "string" ||
          typeof data.to !== "string" ||
          !/^[a-h][1-8]$/.test(data.from) ||
          !/^[a-h][1-8]$/.test(data.to)) {
        return socket.emit("game-error", "Yurish ma'lumotlari noto'g'ri.");
      }

      const promotion = ["q", "r", "b", "n"].includes(data.promotion)
        ? data.promotion
        : "q";

      const move = room.game.move({
        from: data.from,
        to: data.to,
        promotion
      });

      io.to(room.code).emit("move-made", {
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
      socket.emit("game-error", "Bu yurish mumkin emas.");
    }
  });

  // Xonadan chiqish
  socket.on("leave-room", () => {
    const code = socket.data.room;

    removeFromQueue(socket.id);

    if (!code) return;

    const room = rooms.get(code);

    if (room) {
      socket.to(code).emit("opponent-left");
      cleanupRoom(code);
    }

    socket.data.room = null;
  });

  socket.on("disconnect", () => {
    console.log("Player disconnected:", socket.user.name);

    removeFromQueue(socket.id);

    const code = socket.data.room;

    if (code) {
      const room = rooms.get(code);

      if (room) {
        socket.to(code).emit("opponent-left");
        cleanupRoom(code);
      }
    }
  });
});

server.listen(PORT, () => {
  console.log("--------------------------------");
  console.log("3D CHESS SERVER STARTED");
  console.log("Port:", PORT);
  console.log("Database: DISABLED");
  console.log("--------------------------------");
});
