
import * as THREE from "https://esm.sh/three@0.170.0";
import { Chess } from "https://esm.sh/chess.js@1.4.0";

const $ = id => document.getElementById(id);

let chess = new Chess();
let scene, camera, renderer, raycaster, pointer;
let boardObjects = [];
let pieceObjects = [];
let selected = null;
let legalTargets = [];
let mode = "computer";
let socket = null;
let roomCode = "";
let myColor = "w";
let online = false;
let flipped = false;
let thinking = false;
let pendingPromotion = null;
let aiDepth = 2;

const files = "abcdefgh";

const pieceNames = {
  p: "Piyoda",
  r: "Rux",
  n: "Ot",
  b: "Fil",
  q: "Farzin",
  k: "Shoh"
};

const pieceValues = {
  p: 100,
  n: 320,
  b: 330,
  r: 500,
  q: 900,
  k: 20000
};

function showScreen(id) {
  ["mainMenu", "onlineMenu", "waitingScreen", "gameScreen"]
    .forEach(name => $(name).classList.toggle("hidden", name !== id));
}

function message(text) {
  $("onlineMessage").textContent = text;
}

function playerName() {
  return window.CHESS_USER?.name || "Mehmon";
}

// ---------- 3D SCENE ----------

function initialize3D() {
  const container = $("chessBoard");

  scene = new THREE.Scene();
  scene.background = new THREE.Color("#151d29");

  camera = new THREE.PerspectiveCamera(
    35,
    1,
    0.1,
    100
  );

  camera.position.set(0, 10, 11.5);
  camera.lookAt(0, 0, 0);

  renderer = new THREE.WebGLRenderer({
    antialias: true,
    alpha: false
  });

  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.25;

  renderer.domElement.style.width = "100%";
  renderer.domElement.style.height = "100%";

  container.appendChild(renderer.domElement);

  raycaster = new THREE.Raycaster();
  pointer = new THREE.Vector2();

  const ambient = new THREE.HemisphereLight(
    0xffe5c0,
    0x293448,
    2.2
  );
  scene.add(ambient);

  const light = new THREE.DirectionalLight(0xffe3b0, 3);
  light.position.set(-5, 10, 7);
  light.castShadow = true;
  light.shadow.mapSize.set(2048, 2048);
  scene.add(light);

  const fill = new THREE.PointLight(0x8baaff, 30, 25);
  fill.position.set(5, 6, -5);
  scene.add(fill);

  createBoard();

  const resize = new ResizeObserver(() => {
    const w = container.clientWidth;
    const h = container.clientHeight;

    if (!w || !h) return;

    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
  });

  resize.observe(container);

  renderer.domElement.addEventListener("pointerdown", onBoardClick);

  function animate() {
    requestAnimationFrame(animate);
    renderer.render(scene, camera);
  }

  animate();

  $("boardLoading").style.display = "none";
}

function createBoard() {
  const wood = new THREE.MeshStandardMaterial({
    color: "#765034",
    roughness: 0.48
  });

  const base = new THREE.Mesh(
    new THREE.BoxGeometry(8.35, 0.38, 8.35),
    wood
  );

  base.position.y = -0.22;
  base.receiveShadow = true;
  scene.add(base);

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const light = (r + c) % 2 === 0;

      const material = new THREE.MeshStandardMaterial({
        color: light ? "#dfc49b" : "#765038",
        roughness: 0.62
      });

      const square = new THREE.Mesh(
        new THREE.BoxGeometry(1, 0.08, 1),
        material
      );

      square.position.set(c - 3.5, 0, r - 3.5);
      square.receiveShadow = true;
      square.userData.square = files[c] + (8 - r);
      scene.add(square);
      boardObjects.push(square);
    }
  }
}

function material(color, metalness = 0.15) {
  return new THREE.MeshStandardMaterial({
    color,
    metalness,
    roughness: 0.3
  });
}

function addPiecePart(group, geometry, mat, y, x = 0, z = 0) {
  const mesh = new THREE.Mesh(geometry, mat);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);
  return mesh;
}

function cylinder(radiusTop, radiusBottom, height, mat, y) {
  return addPiecePart(
    this,
    new THREE.CylinderGeometry(
      radiusTop,
      radiusBottom,
      height,
      32
    ),
    mat,
    y
  );
}

function makePiece(type, color) {
  const group = new THREE.Group();

  const white = color === "w";
  const main = material(white ? "#f1e8d8" : "#202a3b", 0.25);
  const gold = material(white ? "#bd9453" : "#a98a55", 0.7);
  const dark = material("#111722", 0.2);

  const baseMat = gold;

  addPiecePart(
    group,
    new THREE.CylinderGeometry(0.36, 0.42, 0.15, 32),
    baseMat,
    0.11
  );

  addPiecePart(
    group,
    new THREE.CylinderGeometry(0.27, 0.34, 0.12, 32),
    main,
    0.24
  );

  const sphere = (radius, y) =>
    addPiecePart(
      group,
      new THREE.SphereGeometry(radius, 24, 16),
      main,
      y
    );

  const cone = (r1, r2, height, y) =>
    addPiecePart(
      group,
      new THREE.CylinderGeometry(r1, r2, height, 24),
      main,
      y
    );

  switch (type) {
    case "p":
      cone(0.12, 0.23, 0.38, 0.48);
      sphere(0.17, 0.78);
      break;

    case "r":
      cone(0.18, 0.25, 0.42, 0.48);
      addPiecePart(
        group,
        new THREE.CylinderGeometry(0.27, 0.2, 0.13, 24),
        main,
        0.76
      );
      for (let i = 0; i < 4; i++) {
        const a = i * Math.PI / 2;
        addPiecePart(
          group,
          new THREE.BoxGeometry(0.13, 0.15, 0.13),
          gold,
          0.9,
          Math.cos(a) * 0.19,
          Math.sin(a) * 0.19
        );
      }
      break;

    case "n":
      cone(0.13, 0.23, 0.36, 0.48);
      addPiecePart(
        group,
        new THREE.BoxGeometry(0.24, 0.55, 0.25),
        main,
        0.82,
        0,
        -0.04
      );
      addPiecePart(
        group,
        new THREE.ConeGeometry(0.16, 0.38, 4),
        gold,
        1.15,
        0,
        -0.08
      ).rotation.x = -0.4;
      sphere(0.045, 0.92);
      break;

    case "b":
      cone(0.1, 0.25, 0.5, 0.55);
      sphere(0.17, 0.9);
      addPiecePart(
        group,
        new THREE.ConeGeometry(0.08, 0.35, 20),
        gold,
        1.16
      );
      break;

    case "q":
      cone(0.13, 0.25, 0.55, 0.57);
      addPiecePart(
        group,
        new THREE.CylinderGeometry(0.23, 0.12, 0.12, 32),
        gold,
        0.88
      );
      sphere(0.18, 1.02);

      for (let i = 0; i < 8; i++) {
        const a = i * Math.PI / 4;
        sphere(0.055, 1.23).position.set(
          Math.cos(a) * 0.23,
          1.23,
          Math.sin(a) * 0.23
        );
      }
      break;

    case "k":
      cone(0.13, 0.26, 0.6, 0.59);
      addPiecePart(
        group,
        new THREE.CylinderGeometry(0.23, 0.12, 0.12, 32),
        gold,
        0.94
      );
      sphere(0.13, 1.07);

      addPiecePart(
        group,
        new THREE.BoxGeometry(0.1, 0.4, 0.1),
        gold,
        1.35
      );

      addPiecePart(
        group,
        new THREE.BoxGeometry(0.3, 0.09, 0.1),
        gold,
        1.39
      );
      break;
  }

  return group;
}

function squarePosition(square) {
  const file = files.indexOf(square[0]);
  const rank = Number(square[1]);

  const c = flipped ? 7 - file : file;
  const r = flipped ? rank - 1 : 8 - rank;

  return {
    x: c - 3.5,
    z: r - 3.5
  };
}

function renderPieces() {
  pieceObjects.forEach(p => scene.remove(p));
  pieceObjects = [];

  const board = chess.board();

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const piece = board[r][c];
      if (!piece) continue;

      const square = files[c] + (8 - r);
      const pos = squarePosition(square);

      const model = makePiece(piece.type, piece.color);
      model.position.set(pos.x, 0.08, pos.z);
      model.userData.square = square;

      scene.add(model);
      pieceObjects.push(model);
    }
  }

  updateHighlights();
}

function updateHighlights() {
  boardObjects.forEach(obj => {
    const sq = obj.userData.square;
    const file = files.indexOf(sq[0]);
    const rank = Number(sq[1]);
    const light = ((8 - rank) + file) % 2 === 0;

    obj.material.color.set(light ? "#dfc49b" : "#765038");

    if (sq === selected) {
      obj.material.color.set("#e8c34c");
    }

    if (legalTargets.includes(sq)) {
      obj.material.color.set("#83b977");
    }
  });
}

// ---------- BOARD INTERACTION ----------

function onBoardClick(event) {
  if (thinking) return;
  if ($("gameScreen").classList.contains("hidden")) return;
  if (pendingPromotion) return;

  if (online && socket?.connected && myColor !== chess.turn()) return;
  if (mode === "computer" && chess.turn() === "b") return;

  const rect = renderer.domElement.getBoundingClientRect();

  pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;

  raycaster.setFromCamera(pointer, camera);

  const hits = raycaster.intersectObjects(
    [...boardObjects, ...pieceObjects],
    true
  );

  if (!hits.length) return;

  let square = null;

  for (const hit of hits) {
    let object = hit.object;

    while (object) {
      if (object.userData.square) {
        square = object.userData.square;
        break;
      }
      object = object.parent;
    }

    if (square) break;
  }

  if (square) handleSquare(square);
}

function handleSquare(square) {
  const piece = chess.get(square);

  if (!selected) {
    if (piece && piece.color === chess.turn()) {
      selectSquare(square);
    }
    return;
  }

  if (piece && piece.color === chess.turn()) {
    selectSquare(square);
    return;
  }

  const moves = chess.moves({
    square: selected,
    verbose: true
  }).filter(m => m.to === square);

  if (!moves.length) {
    clearSelection();
    return;
  }

  const promotion = moves.find(m => m.promotion);

  if (promotion) {
    pendingPromotion = {
      from: selected,
      to: square
    };

    $("promotionModal").classList.remove("hidden");
    return;
  }

  performMove(selected, square);
}

function selectSquare(square) {
  selected = square;

  legalTargets = chess.moves({
    square,
    verbose: true
  }).map(m => m.to);

  updateHighlights();
}

function clearSelection() {
  selected = null;
  legalTargets = [];
  updateHighlights();
}

// ---------- GAME LOGIC ----------

function performMove(from, to, promotion = "q") {
  try {
    const move = chess.move({
      from,
      to,
      promotion
    });

    if (!move) return;

    clearSelection();
    renderPieces();
    updateGameUI();

    if (online && socket?.connected) {
      socket.emit("make-move", {
        from,
        to,
        promotion
      });
    } else {
      checkGameOver();

      if (mode === "computer" &&
          !chess.isGameOver() &&
          chess.turn() === "b") {
        computerMove();
      }
    }
  } catch (error) {
    console.error(error);
  }
}

function evaluate(position) {
  if (position.isCheckmate()) {
    return position.turn() === "w" ? -100000 : 100000;
  }

  if (position.isDraw()) return 0;

  let score = 0;

  for (const row of position.board()) {
    for (const piece of row) {
      if (!piece) continue;

      const value = pieceValues[piece.type] || 0;
      score += piece.color === "w" ? value : -value;
    }
  }

  return score;
}

function minimax(position, depth, alpha, beta) {
  if (depth === 0 || position.isGameOver()) {
    return evaluate(position);
  }

  const moves = position.moves({ verbose: true });

  if (position.turn() === "b") {
    let best = Infinity;

    for (const m of moves) {
      position.move({
        from: m.from,
        to: m.to,
        promotion: m.promotion || "q"
      });

      const score = minimax(position, depth - 1, alpha, beta);
      position.undo();

      best = Math.min(best, score);
      beta = Math.min(beta, best);

      if (beta <= alpha) break;
    }

    return best;
  }

  let best = -Infinity;

  for (const m of moves) {
    position.move({
      from: m.from,
      to: m.to,
      promotion: m.promotion || "q"
    });

    const score = minimax(position, depth - 1, alpha, beta);
    position.undo();

    best = Math.max(best, score);
    alpha = Math.max(alpha, best);

    if (beta <= alpha) break;
  }

  return best;
}

function computerMove() {
  thinking = true;

  $("gameStatus").textContent = "Kompyuter o'ylamoqda...";

  setTimeout(() => {
    if (chess.isGameOver()) {
      thinking = false;
      return;
    }

    const moves = chess.moves({ verbose: true });

    let bestMove = null;
    let bestScore = Infinity;

    for (const m of moves) {
      chess.move({
        from: m.from,
        to: m.to,
        promotion: m.promotion || "q"
      });

      const score = minimax(chess, aiDepth - 1, -Infinity, Infinity);
      chess.undo();

      if (score < bestScore) {
        bestScore = score;
        bestMove = m;
      }
    }

    if (bestMove) {
      chess.move({
        from: bestMove.from,
        to: bestMove.to,
        promotion: bestMove.promotion || "q"
      });
    }

    thinking = false;
    renderPieces();
    updateGameUI();
    checkGameOver();
  }, 300);
}

// ---------- GAME UI ----------

function updateGameUI() {
  const turn = chess.turn();

  $("turnName").textContent = turn === "w" ? "Oq" : "Qora";

  $("myTurn").classList.toggle(
    "active",
    online ? turn === myColor : turn === "w"
  );

  $("opponentTurn").classList.toggle(
    "active",
    online ? turn !== myColor : turn === "b"
  );

  const status = chess.isCheckmate()
    ? "SHAXMAT. MOT!"
    : chess.isCheck()
      ? "SHAX!"
      : chess.isDraw()
        ? "DURANG"
        : turn === "w"
          ? "Oq yurishi kerak"
          : "Qora yurishi kerak";

  $("gameStatus").textContent = status;

  const history = chess.history();

  if (!history.length) {
    $("moveHistory").textContent = "Hali yurishlar yo'q";
  } else {
    let html = "";

    for (let i = 0; i < history.length; i += 2) {
      html += `
        <div class="history-row">
          <span class="history-number">${i / 2 + 1}.</span>
          <span>${history[i] || ""}</span>
          <span>${history[i + 1] || ""}</span>
        </div>
      `;
    }

    $("moveHistory").innerHTML = html;
    $("moveHistory").scrollTop = $("moveHistory").scrollHeight;
  }

  if (online) {
    $("myName").textContent = playerName();
    $("opponentName").textContent = "Raqib";
    $("myLabel").textContent = myColor === "w" ? "Oq donalar" : "Qora donalar";
    $("opponentLabel").textContent = myColor === "w" ? "Qora donalar" : "Oq donalar";
  }
}

function checkGameOver() {
  if (!chess.isGameOver()) return;

  let title = "O'yin tugadi";
  let text = "Durang!";

  if (chess.isCheckmate()) {
    title = "SHAXMAT!";
    text = chess.turn() === "w"
      ? "Qora g'olib bo'ldi!"
      : "Oq g'olib bo'ldi!";
  } else if (chess.isStalemate()) {
    text = "Pat! O'yin durang bilan yakunlandi.";
  } else if (chess.isThreefoldRepetition()) {
    text = "Uch marta takrorlanish. Durang.";
  } else if (chess.isInsufficientMaterial()) {
    text = "Donalar yetarli emas. Durang.";
  } else if (chess.isDraw()) {
    text = "Durang!";
  }

  $("gameOverTitle").textContent = title;
  $("gameOverText").textContent = text;
  $("gameOverModal").classList.remove("hidden");
}

function startGame(selectedMode) {
  mode = selectedMode;
  online = false;
  roomCode = "";
  myColor = "w";
  thinking = false;

  chess = new Chess();
  clearSelection();

  $("modeName").textContent = {
    computer: "Kompyuter",
    local: "2 kishi",
    online: "Online"
  }[mode];

  $("currentRoom").textContent = "---";
  $("myName").textContent = playerName();
  $("opponentName").textContent =
    mode === "computer" ? "Kompyuter" : "Ikkinchi o'yinchi";

  $("myLabel").textContent = "Oq donalar";
  $("opponentLabel").textContent = "Qora donalar";

  $("gameOverModal").classList.add("hidden");
  $("promotionModal").classList.add("hidden");

  showScreen("gameScreen");
  renderPieces();
  updateGameUI();
}

// ---------- PROMOTION ----------

document.querySelectorAll("[data-piece]").forEach(button => {
  button.addEventListener("click", () => {
    if (!pendingPromotion) return;

    const promotion = button.dataset.piece;

    const move = pendingPromotion;
    pendingPromotion = null;

    $("promotionModal").classList.add("hidden");

    performMove(move.from, move.to, promotion);
  });
});

// ---------- SOCKET.IO ONLINE ----------

function connectOnline() {
  if (!window.CHESS_USER?.isTelegram ||
      !window.CHESS_USER?.initData) {
    message("Online o'yin uchun Telegram Mini App orqali kiring.");
    return false;
  }

  if (socket?.connected) return true;

  const url = window.CHESS_SERVER_URL;

  if (!url || url.includes("YOUR-CHESS-SERVER")) {
    message("Avval Render server manzilini telegram.js fayliga yozing.");
    return false;
  }

  if (socket) socket.disconnect();

  socket = window.io(url, {
    auth: {
      initData: window.CHESS_USER.initData
    },
    transports: ["websocket", "polling"],
    reconnection: true
  });

  socket.on("connect", () => {
    message("Serverga ulandingiz.");
  });

  socket.on("connect_error", error => {
    message("Ulanish xatosi: " + error.message);
  });

  socket.on("profile", user => {
    if (user.name) {
      $("userName").textContent = user.name;
    }
  });

  socket.on("room-created", data => {
    roomCode = data.code;
    myColor = data.color;

    $("displayRoomCode").textContent = roomCode;
    $("currentRoom").textContent = roomCode;

    showScreen("waitingScreen");
  });

  socket.on("match-waiting", () => {
    message("Raqib qidirilmoqda...");
  });

  socket.on("game-start", data => {
    online = true;
    roomCode = data.code;

    const me = data.players.find(p => p.id === window.CHESS_USER.id);
    const opponent = data.players.find(p => p.id !== window.CHESS_USER.id);

    if (!me) {
      message("O'yinchi aniqlanmadi.");
      return;
    }

    myColor = me.color;

    chess.load(data.fen);

    $("myName").textContent = me.name;
    $("opponentName").textContent = opponent?.name || "Raqib";

    $("myLabel").textContent = myColor === "w" ? "Oq donalar" : "Qora donalar";
    $("opponentLabel").textContent = myColor === "w" ? "Qora donalar" : "Oq donalar";

    $("modeName").textContent = "Online";
    $("currentRoom").textContent = roomCode;

    $("gameOverModal").classList.add("hidden");

    showScreen("gameScreen");
    renderPieces();
    updateGameUI();
  });

  socket.on("move-made", data => {
    try {
      chess.load(data.fen);
      clearSelection();
      renderPieces();
      updateGameUI();

      if (data.gameOver) checkGameOver();
    } catch (error) {
      console.error("Server position error:", error);
    }
  });

  socket.on("opponent-left", () => {
    $("gameStatus").textContent = "Raqib o'yinni tark etdi.";
    $("gameOverTitle").textContent = "Raqib chiqib ketdi";
    $("gameOverText").textContent = "Online o'yin to'xtatildi.";
    $("gameOverModal").classList.remove("hidden");
    online = false;
  });

  socket.on("game-error", error => {
    message(error);
    $("gameStatus").textContent = error;
  });

  return true;
}

// ---------- MENU EVENTS ----------

document.querySelectorAll("[data-mode]").forEach(button => {
  button.addEventListener("click", () => {
    const selectedMode = button.dataset.mode;

    if (selectedMode === "online") {
      showScreen("onlineMenu");
      message("");
    } else {
      startGame(selectedMode);
    }
  });
});

$("onlineBack").onclick = () => showScreen("mainMenu");
$("waitingBack").onclick = () => {
  if (socket?.connected) socket.emit("leave-room");
  online = false;
  showScreen("onlineMenu");
};

$("createRoom").onclick = () => {
  if (!connectOnline()) return;

  message("Xona yaratilmoqda...");
  socket.emit("create-room");
};

$("joinRoom").onclick = () => {
  const code = $("roomCode").value.trim().toUpperCase();

  if (code.length !== 6) {
    message("6 belgidan iborat xona kodini kiriting.");
    return;
  }

  if (!connectOnline()) return;

  message("Xonaga ulanmoqda...");
  socket.emit("join-room", code);
};

$("quickMatch").onclick = () => {
  if (!connectOnline()) return;

  message("Tasodifiy raqib qidirilmoqda...");
  socket.emit("quick-match");
};

$("copyRoom").onclick = async () => {
  try {
    await navigator.clipboard.writeText(roomCode);
    $("copyRoom").textContent = "Nusxalandi ✓";
  } catch {
    $("copyRoom").textContent = roomCode;
  }
};

$("gameBack").onclick = () => {
  if (online && socket?.connected) {
    socket.emit("leave-room");
  }

  online = false;
  thinking = false;
  showScreen("mainMenu");
};

$("restartGame").onclick = () => {
  if (online) {
    alert("Online o'yinni qayta boshlash uchun yangi xona yarating.");
    return;
  }

  startGame(mode);
};

$("undoMove").onclick = () => {
  if (online || thinking) return;

  chess.undo();

  if (mode === "computer" && chess.turn() === "b") {
    chess.undo();
  }

  clearSelection();
  renderPieces();
  updateGameUI();
};

$("flipBoard").onclick = () => {
  flipped = !flipped;
  camera.rotation.z += Math.PI;
  renderPieces();
};

$("playAgain").onclick = () => {
  $("gameOverModal").classList.add("hidden");

  if (online) {
    online = false;
    showScreen("onlineMenu");
  } else {
    startGame(mode);
  }
};

$("closeGameOver").onclick = () => {
  $("gameOverModal").classList.add("hidden");
};

// ---------- START ----------

initialize3D();
startGame("computer");
