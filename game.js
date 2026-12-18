
import * as THREE from "https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js";
import { Chess } from "https://cdn.jsdelivr.net/npm/chess.js@1.4.0/dist/esm/chess.js";

const $ = id => document.getElementById(id);
const chess = new Chess();

let scene, camera, renderer, raycaster, boardGroup;
let squares = [];
let pieceMeshes = [];
let selectedSquare = null;
let legalTargets = [];
let flipped = false;
let mode = "computer";
let online = false;
let myColor = "w";
let socket = null;
let currentRoom = null;
let pendingPromotion = null;
let audioContext = null;
let soundEnabled = true;
let volume = 0.65;
let aiThinking = false;

const pieceValues = {
  p: 100, n: 320, b: 330, r: 500, q: 900, k: 20000
};

function initAudio() {
  if (!audioContext) {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (AudioCtx) audioContext = new AudioCtx();
  }

  if (audioContext?.state === "suspended") {
    audioContext.resume();
  }
}

function playWoodSound(type = "move") {
  if (!soundEnabled || volume <= 0) return;

  initAudio();
  if (!audioContext) return;

  const ctx = audioContext;
  const now = ctx.currentTime;

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(Math.max(0.001, volume * 0.22), now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
  gain.connect(ctx.destination);

  const osc = ctx.createOscillator();
  const oscGain = ctx.createGain();

  osc.type = "triangle";
  osc.frequency.setValueAtTime(type === "capture" ? 145 : 210, now);
  osc.frequency.exponentialRampToValueAtTime(
    type === "capture" ? 65 : 95,
    now + 0.09
  );

  oscGain.gain.setValueAtTime(0.65, now);
  oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);

  osc.connect(oscGain);
  oscGain.connect(gain);

  osc.start(now);
  osc.stop(now + 0.14);

  const length = Math.floor(ctx.sampleRate * 0.055);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);

  for (let i = 0; i < length; i++) {
    data[i] = (Math.random() * 2 - 1) *
      Math.pow(1 - i / length, 3);
  }

  const noise = ctx.createBufferSource();
  const filter = ctx.createBiquadFilter();
  const noiseGain = ctx.createGain();

  noise.buffer = buffer;
  filter.type = "lowpass";
  filter.frequency.value = type === "capture" ? 900 : 1400;

  noiseGain.gain.setValueAtTime(
    type === "capture" ? 0.8 : 0.5,
    now
  );
  noiseGain.gain.exponentialRampToValueAtTime(0.001, now + 0.055);

  noise.connect(filter);
  filter.connect(noiseGain);
  noiseGain.connect(gain);

  noise.start(now);
}

function playEndSound() {
  if (!soundEnabled || volume <= 0) return;

  initAudio();
  if (!audioContext) return;

  [523.25, 659.25, 783.99].forEach((freq, i) => {
    const osc = audioContext.createOscillator();
    const gain = audioContext.createGain();
    const t = audioContext.currentTime + i * 0.12;

    osc.type = "sine";
    osc.frequency.value = freq;

    gain.gain.setValueAtTime(volume * 0.10, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.5);

    osc.connect(gain);
    gain.connect(audioContext.destination);

    osc.start(t);
    osc.stop(t + 0.52);
  });
}

function setupSoundControls() {
  $("soundToggle").addEventListener("click", () => {
    soundEnabled = !soundEnabled;
    $("soundToggle").textContent = soundEnabled ? "🔊" : "🔇";

    if (soundEnabled) {
      initAudio();
      playWoodSound();
    }
  });

  $("volumeSlider").addEventListener("input", e => {
    volume = Number(e.target.value) / 100;
    $("volumeValue").textContent = e.target.value + "%";

    if (volume > 0) soundEnabled = true;

    $("soundToggle").textContent = soundEnabled ? "🔊" : "🔇";
  });

  document.addEventListener("pointerdown", initAudio, { once: true });
}

function createScene() {
  const container = $("board3d");

  scene = new THREE.Scene();
  scene.background = new THREE.Color("#101827");

  camera = new THREE.OrthographicCamera(-5, 5, 5, -5, 0.1, 100);
  camera.position.set(0, 15, 0.001);
  camera.up.set(0, 0, -1);
  camera.lookAt(0, 0, 0);

  renderer = new THREE.WebGLRenderer({
    antialias: true,
    alpha: false
  });

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.25;

  container.innerHTML = "";
  container.appendChild(renderer.domElement);

  const pieceOverlay = document.createElement("div");
  pieceOverlay.id = "pieceOverlay";
  pieceOverlay.setAttribute("aria-hidden", "true");
  container.appendChild(pieceOverlay);

  scene.add(new THREE.AmbientLight(0xffffff, 1.35));

  const key = new THREE.DirectionalLight(0xffe0ad, 3.0);
  key.position.set(-4, 9, 6);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  scene.add(key);

  const fill = new THREE.DirectionalLight(0x8ca9df, 1.2);
  fill.position.set(5, 6, -5);
  scene.add(fill);

  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(30, 30),
    new THREE.MeshStandardMaterial({
      color: "#111a2b",
      roughness: 0.9
    })
  );

  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.38;
  floor.receiveShadow = true;
  scene.add(floor);

  boardGroup = new THREE.Group();
  scene.add(boardGroup);

  createBoard();

  raycaster = new THREE.Raycaster();

  renderer.domElement.addEventListener("pointerdown", onBoardClick);

  resizeRenderer();
  animate();
}

function createBoard() {
  const base = new THREE.Mesh(
    new THREE.BoxGeometry(8.55, 0.34, 8.55),
    new THREE.MeshStandardMaterial({
      color: "#080a0b",
      roughness: 0.19,
      metalness: 0.42
    })
  );

  base.position.y = -0.16;
  base.receiveShadow = true;
  base.castShadow = true;
  boardGroup.add(base);

  const edge = new THREE.Mesh(
    new THREE.BoxGeometry(8.25, 0.13, 8.25),
    new THREE.MeshStandardMaterial({
      color: "#242829",
      roughness: 0.22,
      metalness: 0.58
    })
  );

  edge.position.y = 0.015;
  boardGroup.add(edge);

  const tileGeo = new THREE.BoxGeometry(0.99, 0.09, 0.99);

  for (let rank = 0; rank < 8; rank++) {
    for (let file = 0; file < 8; file++) {
      const light = (rank + file) % 2 === 0;

      const material = new THREE.MeshStandardMaterial({
        color: light ? "#c9ccca" : "#111416",
        roughness: light ? 0.48 : 0.28
      });

      const tile = new THREE.Mesh(tileGeo, material);

      // Rank 8 yuqorida, rank 1 pastda ko‘rinishi uchun z koordinatasi teskari.
      // flipped holatida doska va 2D dona qatlami bir xil koordinatada aylanadi.
      tile.position.set(
        (flipped ? 7 - file : file) - 3.5,
        0.10,
        (flipped ? rank : 7 - rank) - 3.5
      );
      tile.receiveShadow = true;
      tile.userData.square = "abcdefgh"[file] + (rank + 1);

      boardGroup.add(tile);
      squares.push(tile);
    }
  }
}

function makePiece(type, color) {
  const group = new THREE.Group();
  const isWhite = color === "w";

  const mat = new THREE.MeshStandardMaterial({
    color: isWhite ? "#f0eee6" : "#080a0c",
    roughness: isWhite ? 0.23 : 0.16,
    metalness: isWhite ? 0.04 : 0.22
  });

  const gold = new THREE.MeshStandardMaterial({
    color: isWhite ? "#e7e5dc" : "#171a1c",
    metalness: isWhite ? 0.03 : 0.18,
    roughness: isWhite ? 0.25 : 0.18
  });

  function cylinder(r1, r2, h, y, material = mat) {
    const m = new THREE.Mesh(
      new THREE.CylinderGeometry(r1, r2, h, 32),
      material
    );

    m.position.y = y;
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);

    return m;
  }

  // MUHIM: sphere funksiyasi endi mesh obyektini qaytaradi.
  function sphere(radius, y, material = mat) {
    const m = new THREE.Mesh(
      new THREE.SphereGeometry(radius, 24, 16),
      material
    );

    m.position.y = y;
    m.castShadow = true;
    group.add(m);

    return m;
  }

  function cone(radius, height, y, material = mat) {
    const m = new THREE.Mesh(
      new THREE.ConeGeometry(radius, height, 32),
      material
    );

    m.position.y = y;
    m.castShadow = true;
    group.add(m);

    return m;
  }

  cylinder(0.32, 0.34, 0.10, 0.17, gold);
  cylinder(0.25, 0.29, 0.12, 0.27);
  cylinder(0.16, 0.23, 0.27, 0.45);
  cylinder(0.21, 0.18, 0.09, 0.62, gold);

  if (type === "p") {
    sphere(0.16, 0.82);

  } else if (type === "r") {
    cylinder(0.22, 0.18, 0.35, 0.82);
    cylinder(0.25, 0.25, 0.10, 1.03, gold);

    for (let i = 0; i < 4; i++) {
      const block = new THREE.Mesh(
        new THREE.BoxGeometry(0.10, 0.12, 0.10),
        mat
      );

      const a = i * Math.PI / 2;

      block.position.set(
        Math.cos(a) * 0.15,
        1.13,
        Math.sin(a) * 0.15
      );

      block.castShadow = true;
      group.add(block);
    }

  } else if (type === "n") {
    const neck = new THREE.Mesh(
      new THREE.ConeGeometry(0.19, 0.55, 5),
      mat
    );

    neck.position.set(0, 0.93, -0.02);
    neck.rotation.z = -0.35;
    neck.castShadow = true;
    group.add(neck);

    sphere(0.13, 1.18, gold);

  } else if (type === "b") {
    cone(0.23, 0.55, 0.91);
    sphere(0.075, 1.22, gold);

  } else if (type === "q") {
    cone(0.25, 0.56, 0.94);
    cylinder(0.22, 0.16, 0.08, 1.23, gold);

    for (let i = 0; i < 5; i++) {
      const a = i * Math.PI * 2 / 5;

      sphere(0.065, 1.34, gold).position.set(
        Math.cos(a) * 0.18,
        1.34,
        Math.sin(a) * 0.18
      );
    }

  } else if (type === "k") {
    cylinder(0.19, 0.15, 0.48, 0.91);
    cylinder(0.23, 0.23, 0.08, 1.19, gold);

    const vertical = new THREE.Mesh(
      new THREE.BoxGeometry(0.075, 0.34, 0.075),
      gold
    );

    vertical.position.y = 1.42;
    vertical.castShadow = true;
    group.add(vertical);

    const horizontal = new THREE.Mesh(
      new THREE.BoxGeometry(0.25, 0.075, 0.075),
      gold
    );

    horizontal.position.y = 1.43;
    horizontal.castShadow = true;
    group.add(horizontal);
  }

  return group;
}

function squarePosition(square) {
  const file = "abcdefgh".indexOf(square[0]);
  const rank = Number(square[1]) - 1;

  const f = flipped ? 7 - file : file;
  const r = flipped ? 7 - rank : rank;

  return {
    x: f - 3.5,
    z: r - 3.5
  };
}

function renderPieces() {
  // Donalar endi 3D model emas: doskada faqat 2D shaxmat belgilaridan foydalaniladi.
  pieceMeshes.forEach(piece => boardGroup.remove(piece));
  pieceMeshes = [];
  updateHighlights();
  updatePieceOverlay();
  updateGameInfo();
}

function updatePieceOverlay() {
  const overlay = $("pieceOverlay");
  if (!overlay) return;

  const symbols = {
    w: { p:"♙", n:"♘", b:"♗", r:"♖", q:"♕", k:"♔" },
    b: { p:"♟", n:"♞", b:"♝", r:"♜", q:"♛", k:"♚" }
  };
  const board = chess.board();
  const cells = [];

  for (let displayRow = 0; displayRow < 8; displayRow++) {
    for (let displayFile = 0; displayFile < 8; displayFile++) {
      const boardRow = flipped ? 7 - displayRow : displayRow;
      const file = flipped ? 7 - displayFile : displayFile;
      const piece = board[boardRow][file];
      const square = "abcdefgh"[file] + (8 - boardRow);
      const selected = square === selectedSquare ? " is-selected" : "";
      const side = piece ? (piece.color === "w" ? "white-piece" : "black-piece") : "";
      const symbol = piece ? symbols[piece.color][piece.type] : "";
      cells.push('<span class="piece-2d ' + side + selected + '">' + symbol + '</span>');
    }
  }
  overlay.innerHTML = cells.join("");
}

function updateHighlights() {
  squares.forEach(tile => {
    const square = tile.userData.square;

    const baseColor =
      ("abcdefgh".indexOf(square[0]) + Number(square[1]) - 1) % 2 === 0
        ? "#c9ccca"
        : "#111416";

    let color = baseColor;

    if (square === selectedSquare) {
      color = "#d5aa50";
    } else if (legalTargets.includes(square)) {
      color = "#91a76b";
    }

    tile.material.color.set(color);
  });
}

function animate() {
  requestAnimationFrame(animate);

  if (renderer && scene && camera) {
    renderer.render(scene, camera);
  }
}

function resizeRenderer() {
  if (!renderer || !camera) return;

  const boardElement = $("board3d");
  const box = boardElement.getBoundingClientRect();

  if (!box.width || !box.height) return;

  renderer.setSize(box.width, box.height, false);

  const aspect = box.width / box.height;
  const view = 4.85;

  camera.left = -view * aspect;
  camera.right = view * aspect;
  camera.top = view;
  camera.bottom = -view;
  camera.updateProjectionMatrix();

  // 2D donalar faqat 64 ta katak egallagan maydonda joylashadi.
  // Three.js doskasi kamera ko‘rinishida kichikroq maydonni egallagani
  // uchun overlay ham aynan shu proyeksiya chegarasiga moslanadi.
  const overlay = $("pieceOverlay");
  if (overlay) {
    const squareHalf = 3.995;
    const horizontalInset = Math.max(0, (0.5 - squareHalf / (2 * view * aspect)) * 100);
    const verticalInset = Math.max(0, (0.5 - squareHalf / (2 * view)) * 100);
    const overlayWidth = 100 - horizontalInset * 2;
    const overlayHeight = 100 - verticalInset * 2;

    overlay.style.setProperty("inset", "auto", "important");
    overlay.style.setProperty("left", horizontalInset + "%", "important");
    overlay.style.setProperty("top", verticalInset + "%", "important");
    overlay.style.setProperty("width", overlayWidth + "%", "important");
    overlay.style.setProperty("height", overlayHeight + "%", "important");
  }
}

window.addEventListener("resize", resizeRenderer);
window.addEventListener("orientationchange", () => setTimeout(resizeRenderer, 250));
if ("ResizeObserver" in window) {
  const boardResizeObserver = new ResizeObserver(() => resizeRenderer());
  boardResizeObserver.observe($("board3d"));
}

function onBoardClick(event) {
  if ($("gameScreen").classList.contains("hidden")) return;
  if (aiThinking) return;
  if (online && chess.turn() !== myColor) return;

  const rect = renderer.domElement.getBoundingClientRect();

  const mouse = new THREE.Vector2(
    ((event.clientX - rect.left) / rect.width) * 2 - 1,
    -((event.clientY - rect.top) / rect.height) * 2 + 1
  );

  raycaster.setFromCamera(mouse, camera);

  const hits = raycaster.intersectObjects(
    [...squares, ...pieceMeshes],
    true
  );

  if (!hits.length) return;

  let obj = hits[0].object;

  while (obj && !obj.userData.square && obj.parent) {
    obj = obj.parent;
  }

  const square = obj?.userData?.square;

  if (!square) return;

  handleSquare(square);
}

function handleSquare(square) {
  const piece = chess.get(square);

  if (selectedSquare) {
    const possible = chess.moves({
      square: selectedSquare,
      verbose: true
    }).find(m => m.to === square);

    if (possible) {
      if (possible.flags.includes("p")) {
        pendingPromotion = {
          from: selectedSquare,
          to: square
        };

        $("promotionModal").classList.remove("hidden");
        return;
      }

      makeMove(selectedSquare, square);
      return;
    }
  }

  if (piece && piece.color === chess.turn()) {
    selectedSquare = square;

    legalTargets = chess.moves({
      square,
      verbose: true
    }).map(m => m.to);

  } else {
    selectedSquare = null;
    legalTargets = [];
  }

  updateHighlights();
  updatePieceOverlay();
  updateGameInfo();
}

document.querySelectorAll(".promotion-options button").forEach(button => {
  button.addEventListener("click", () => {
    const type = button.dataset.piece;

    $("promotionModal").classList.add("hidden");

    if (!pendingPromotion) return;

    makeMove(
      pendingPromotion.from,
      pendingPromotion.to,
      type
    );

    pendingPromotion = null;
  });
});

function makeMove(from, to, promotion = "q") {
  try {
    if (online) {
      if (!currentRoom || chess.turn() !== myColor) return;
      const move = chess.move({ from, to, promotion });
      if (!move) return;
      selectedSquare = null;
      legalTargets = [];
      afterMove(move);
      gasRequest("move", {
        room: currentRoom,
        fen: chess.fen(),
        move: JSON.stringify(move),
        userId: window.CHESS_USER?.id || "guest"
      }).catch(error => {
        $("statusMessage").textContent = "Serverga yuborilmadi: " + error.message;
      });
      return;
    }

    const move = chess.move({
      from,
      to,
      promotion
    });

    if (!move) return;

    afterMove(move);

    if (mode === "computer" && !chess.isGameOver()) {
      aiThinking = true;

      $("statusMessage").textContent = "Kompyuter o‘ylamoqda...";

      setTimeout(() => {
        computerMove();
        aiThinking = false;
      }, 500);
    }

  } catch (error) {
    console.error("Yurish xatosi:", error);
  }
}

function afterMove(move) {
  playWoodSound(move.captured ? "capture" : "move");

  selectedSquare = null;
  legalTargets = [];

  renderPieces();
  addHistory(move);

  if (chess.isCheck()) {
    $("statusMessage").textContent = "Shohga shax!";
    playWoodSound("capture");
  } else {
    $("statusMessage").textContent = "Yurish bajarildi";
  }

  checkGameOver();
}

function computerMove() {
  if (chess.isGameOver()) return;

  const moves = chess.moves({ verbose: true });

  if (!moves.length) return;

  let best = null;
  let bestScore = Infinity;

  for (const move of moves) {
    chess.move(move);

    const score = evaluateBoard();

    chess.undo();

    const adjusted = score + Math.random() * 12;

    if (adjusted < bestScore) {
      bestScore = adjusted;
      best = move;
    }
  }

  if (best) {
    const move = chess.move(best);
    afterMove(move);
  }
}

function evaluateBoard() {
  let score = 0;

  const board = chess.board();

  for (const row of board) {
    for (const p of row) {
      if (p) {
        score += (p.color === "w" ? 1 : -1) *
          pieceValues[p.type];
      }
    }
  }

  return score;
}

function addHistory() {
  const history = $("moveHistory");
  const moves = chess.history();
  const rows = [];

  for (let i = 0; i < moves.length; i += 2) {
    rows.push(
      `<div class="history-row">
        <span>${i / 2 + 1}.</span>
        <span>${moves[i] || ""}</span>
        <span>${moves[i + 1] || ""}</span>
      </div>`
    );
  }

  history.innerHTML = rows.join("") ||
    '<div class="empty-history">Hozircha yurishlar yo‘q</div>';

  history.scrollTop = history.scrollHeight;
}

function updateGameInfo() {
  const whiteTurn = chess.turn() === "w";

  $("turnPiece").textContent = whiteTurn ? "♙" : "♟";

  const whiteAvatar = document.querySelector(".bottom-player .player-avatar");
  const blackAvatar = document.querySelector(".player-strip:not(.bottom-player) .player-avatar");
  const selectedPiece = selectedSquare ? chess.get(selectedSquare) : null;
  [whiteAvatar, blackAvatar].forEach((avatar, index) => {
    if (!avatar) return;
    const color = index === 0 ? "w" : "b";
    avatar.querySelectorAll("span").forEach((pieceNode, pieceIndex) => {
      const types = ["p", "n", "b", "r", "q", "k"];
      pieceNode.classList.toggle(
        "piece-preview-active",
        selectedPiece?.color === color && selectedPiece.type === types[pieceIndex]
      );
    });
  });

  $("turnText").textContent = whiteTurn
    ? "Oq donalar yuradi"
    : "Qora donalar yuradi";

  $("turnSub").textContent = online
    ? (chess.turn() === myColor
      ? "Sizning navbatingiz"
      : "Raqib yurmoqda")
    : (mode === "computer" && !whiteTurn
      ? "Kompyuter yurmoqda"
      : "Navbat sizda");

  const whitePieces = [];
  const blackPieces = [];

  const capturedSymbols = {
    p: "♟", n: "♞", b: "♝", r: "♜", q: "♛"
  };

  const initial = {
    p: 8, n: 2, b: 2, r: 2, q: 1
  };

  const counts = {
    w: {},
    b: {}
  };

  chess.board().flat().forEach(p => {
    if (p) {
      counts[p.color][p.type] =
        (counts[p.color][p.type] || 0) + 1;
    }
  });

  for (const type of Object.keys(initial)) {
    for (
      let i = counts.w[type] || 0;
      i < initial[type];
      i++
    ) {
      whitePieces.push(capturedSymbols[type]);
    }

    for (
      let i = counts.b[type] || 0;
      i < initial[type];
      i++
    ) {
      blackPieces.push(capturedSymbols[type]);
    }
  }

  $("whiteCaptured").textContent = blackPieces.join("");
  $("blackCaptured").textContent = whitePieces.join("");
}

function checkGameOver() {
  if (!chess.isGameOver()) return;

  playEndSound();

  let title = "Durang!";
  let text = "O‘yin durang bilan yakunlandi.";

  if (chess.isCheckmate()) {
    const winner = chess.turn() === "w" ? "Qora" : "Oq";

    title = winner + " g‘alaba qozondi!";
    text = "Shoh mot qilindi.";

  } else if (chess.isStalemate()) {
    text = "Pat holati. O‘yin durang.";

  // TUZATILDI: funksiyaning nomi to‘g‘ri yozildi.
  } else if (chess.isThreefoldRepetition()) {
    text = "Bir xil pozitsiya uch marta takrorlandi.";
  }

  $("resultTitle").textContent = title;
  $("resultText").textContent = text;
  $("resultModal").classList.remove("hidden");
}

function showGame(newMode) {
  mode = newMode;
  online = false;
  currentRoom = null;

  chess.reset();

  selectedSquare = null;
  legalTargets = [];
  aiThinking = false;
  pendingPromotion = null;

  $("promotionModal").classList.add("hidden");
  $("resultModal").classList.add("hidden");

  $("homeScreen").classList.add("hidden");
  $("gameScreen").classList.remove("hidden");

  $("gameModeTitle").textContent =
    newMode === "computer"
      ? "Kompyuter bilan o‘yin"
      : "Ikki kishilik o‘yin";

  $("roomLabel").textContent = "";

  $("opponentName").textContent =
    newMode === "computer"
      ? "Kompyuter"
      : "Ikkinchi o‘yinchi";

  $("myName").textContent =
    window.CHESS_USER?.name || "Siz";

  $("opponentStatus").textContent = "Qora donalar";
  $("myStatus").textContent = "Oq donalar";

  $("moveHistory").innerHTML =
    '<div class="empty-history">Hozircha yurishlar yo‘q</div>';

  $("statusMessage").textContent = "O‘yin boshlandi";

  renderPieces();

  setTimeout(resizeRenderer, 100);
}

function backHome() {
  $("gameScreen").classList.add("hidden");
  $("homeScreen").classList.remove("hidden");
  $("resultModal").classList.add("hidden");

  if (currentRoom) {
    gasRequest("leave", { room: currentRoom, userId: window.CHESS_USER?.id || "guest" }).catch(() => {});
  }
  stopRoomPolling();
  online = false;
  currentRoom = null;
  aiThinking = false;
}


// GOOGLE APPS SCRIPT BACKEND (JSONP - CORS muammosiz)
let roomPollTimer = null;
let lastSeenFen = null;
let gasBusy = false;

function gasRequest(action, data = {}) {
  return new Promise((resolve, reject) => {
    const endpoint = window.CHESS_GAS_URL;
    if (!endpoint || endpoint.includes("PASTE_YOUR")) {
      reject(new Error("Google Apps Script URL hali telegram.js fayliga kiritilmagan."));
      return;
    }
    const callbackName = "chessGasCallback_" + Date.now() + "_" + Math.floor(Math.random()*100000);
    const script = document.createElement("script");
    const timeout = setTimeout(() => finish(new Error("Server javob bermadi. Apps Script URL va ruxsatlarni tekshiring.")), 12000);
    function finish(error, result) {
      clearTimeout(timeout);
      try { delete window[callbackName]; } catch {}
      script.remove();
      if (error) reject(error); else resolve(result);
    }
    window[callbackName] = result => {
      if (!result || result.ok !== true) finish(new Error(result?.error || "Server xatosi."));
      else finish(null, result);
    };
    const params = new URLSearchParams({ action, callback: callbackName, ...Object.fromEntries(Object.entries(data).map(([k,v])=>[k, typeof v === "object" ? JSON.stringify(v) : String(v)])) });
    script.onerror = () => finish(new Error("Google Apps Script manziliga ulanib bo‘lmadi."));
    script.src = endpoint + (endpoint.includes("?") ? "&" : "?") + params.toString();
    document.head.appendChild(script);
  });
}

function stopRoomPolling() {
  if (roomPollTimer) clearInterval(roomPollTimer);
  roomPollTimer = null;
}
function startRoomPolling() {
  stopRoomPolling();
  roomPollTimer = setInterval(async () => {
    if (!currentRoom || gasBusy) return;
    try {
      const state = await gasRequest("state", { room: currentRoom, userId: window.CHESS_USER?.id || "guest" });
      if (state.status === "playing" && state.players?.length === 2 && !online) {
        online = true; mode = "online"; myColor = state.color || "w";
        chess.load(state.fen || new Chess().fen());
        $("homeScreen").classList.add("hidden");
        $("gameScreen").classList.remove("hidden");
        $("gameModeTitle").textContent = "Onlayn shaxmat";
        $("roomLabel").textContent = "Xona: " + currentRoom;
        $("myName").textContent = window.CHESS_USER?.name || "Siz";
        $("opponentName").textContent = state.opponentName || "Raqib";
        $("myStatus").textContent = myColor === "w" ? "Oq donalar" : "Qora donalar";
        $("opponentStatus").textContent = myColor === "w" ? "Qora donalar" : "Oq donalar";
        renderPieces(); $("statusMessage").textContent = "O‘yin boshlandi";
        setTimeout(resizeRenderer,100);
      } else if (state.status === "playing" && state.fen && state.fen !== lastSeenFen && online) {
        if (state.fen !== chess.fen()) {
          chess.load(state.fen); selectedSquare=null; legalTargets=[]; renderPieces();
          addHistory(); checkGameOver();
        }
      }
      if (state.status === "waiting") $("onlineMessage").textContent = "Raqib kutilmoqda. Xona kodi: " + currentRoom;
      if (state.status === "finished") { stopRoomPolling(); $("statusMessage").textContent = "Raqib o‘yinni tark etdi."; }
      lastSeenFen = state.fen || lastSeenFen;
    } catch (error) { $("onlineMessage").textContent = error.message; }
  }, 1800);
}
async function connectGas(action, payload = {}) {
  try {
    const result = await gasRequest(action, { ...payload, userId: window.CHESS_USER?.id || "guest", userName: window.CHESS_USER?.name || "Mehmon" });
    if (result.room) {
      currentRoom = result.room;
      $("roomCodeText").textContent = result.room;
      $("roomCodeBox").classList.remove("hidden");
      $("onlineMessage").textContent = result.status === "playing" ? "Raqib topildi!" : "Do‘stingiz xona kodini kiritishini kuting...";
      startRoomPolling();
    }
    if (result.status === "waiting") $("onlineMessage").textContent = "Raqib qidirilmoqda...";
    return result;
  } catch (error) {
    $("onlineMessage").textContent = error.message;
    throw error;
  }
}

function syncModePanelHeight() {
  const viewport = $("modePanelViewport");
  const heroCopy = $("homeActionsPane").closest(".hero-copy");
  const activePane = heroCopy.classList.contains("online-mode")
    ? $("onlineActionsPane")
    : $("homeActionsPane");

  if (!viewport || !activePane) return;
  // Read the natural content height even while the pane is translated off-screen.
  const targetHeight = Math.ceil(activePane.scrollHeight + 4);
  viewport.style.height = targetHeight + "px";
}

// O‘YIN TUGMALARI

$("playComputer").addEventListener("click", () => {
  showGame("computer");
});

$("playLocal").addEventListener("click", () => {
  showGame("local");
});

$("playOnline").addEventListener("click", () => {
  $("homeActionsPane").closest(".hero-copy").classList.add("online-mode");
  $("onlineMessage").textContent = "";
  $("joinCodeBox").classList.add("hidden");
  $("roomCodeBox").classList.add("hidden");
  requestAnimationFrame(syncModePanelHeight);
});

$("backToHomeActions").addEventListener("click", () => {
  $("homeActionsPane").closest(".hero-copy").classList.remove("online-mode");
  $("onlineMessage").textContent = "";
  $("joinCodeBox").classList.add("hidden");
  $("roomCodeBox").classList.add("hidden");
  requestAnimationFrame(syncModePanelHeight);
});

$("backHome").addEventListener("click", backHome);

$("restartGame").addEventListener("click", () => {
  if (online) {
    $("statusMessage").textContent =
      "Onlayn o‘yinni qayta boshlash uchun yangi xona oching.";

    return;
  }

  showGame(mode);
});

$("flipBoard").addEventListener("click", () => {
  flipped = !flipped;

  // Kataklarning fizik joylashuvi ham 2D donalar bilan birga aylantiriladi.
  squares.forEach(tile => {
    const square = tile.userData.square;
    const file = "abcdefgh".indexOf(square[0]);
    const rank = Number(square[1]) - 1;
    tile.position.set(
      (flipped ? 7 - file : file) - 3.5,
      0.10,
      (flipped ? rank : 7 - rank) - 3.5
    );
  });

  camera.position.set(0, 15, 0.001);
  camera.up.set(0, 0, -1);
  camera.lookAt(0, 0, 0);

  renderPieces();
});

$("resignGame").addEventListener("click", () => {
  $("resultTitle").textContent = "O‘yin yakunlandi";
  $("resultText").textContent = "Siz o‘yinni yakunladingiz.";

  $("resultModal").classList.remove("hidden");
});

$("resultRestart").addEventListener("click", () => {
  $("resultModal").classList.add("hidden");

  if (online) {
    backHome();
  } else {
    showGame(mode);
  }
});

$("resultHome").addEventListener("click", backHome);

// ONLAYN O‘YIN — GOOGLE APPS SCRIPT
$("randomMatch").addEventListener("click", async () => {
  $("onlineMessage").textContent = "Raqib qidirilmoqda...";
  await connectGas("random");
});
$("createRoom").addEventListener("click", async () => {
  $("createRoom").disabled = true;
  try { await connectGas("create"); }
  finally { $("createRoom").disabled = false; }
});
$("joinRoom").addEventListener("click", () => {
  $("joinCodeBox").classList.remove("hidden");
  $("joinCodeInput").value = "";
  $("onlineMessage").textContent = "Do‘stingiz yuborgan 6 xonali kodni kiriting.";
  requestAnimationFrame(syncModePanelHeight);
  $("joinCodeInput").focus();
});
$("submitJoinCode").addEventListener("click", async () => {
  const code=$("joinCodeInput").value.trim().toUpperCase();
  if(!/^[A-F0-9]{6}$/.test(code)) {
    $("onlineMessage").textContent="Xona kodi 6 ta belgi bo‘lishi kerak (A-F va 0-9).";
    $("joinCodeInput").focus(); return;
  }
  $("submitJoinCode").disabled=true;
  try { await connectGas("join",{room:code}); }
  catch(error) { $("onlineMessage").textContent=error.message; }
  finally { $("submitJoinCode").disabled=false; }
});
$("joinCodeInput").addEventListener("input",event=>{
  event.target.value=event.target.value.toUpperCase().replace(/[^A-F0-9]/g,"").slice(0,6);
});
$("joinCodeInput").addEventListener("keydown",event=>{
  if(event.key==="Enter") $("submitJoinCode").click();
});
$("copyRoomCode").addEventListener("click",async()=>{
  try { await navigator.clipboard.writeText($("roomCodeText").textContent); $("onlineMessage").textContent="Xona kodi nusxalandi!"; }
  catch { $("onlineMessage").textContent="Kodni qo‘lda nusxalang."; }
});

window.addEventListener("resize", () => {
  requestAnimationFrame(syncModePanelHeight);
});
requestAnimationFrame(syncModePanelHeight);

$("copyRoomCode").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(
      $("roomCodeText").textContent
    );

    $("onlineMessage").textContent =
      "Xona kodi nusxalandi!";

  } catch {
    $("onlineMessage").textContent =
      "Kodni qo‘lda nusxalang.";
  }
});

// DAS TURNING YAKUNI

setupSoundControls();
createScene();
renderPieces();
