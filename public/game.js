const socket = io();

const canvas = document.getElementById("gameCanvas");
const ctx = canvas.getContext("2d");
const loginOverlay = document.getElementById("loginOverlay");
const nicknameInput = document.getElementById("nicknameInput");
const playBtn = document.getElementById("playBtn");
const scoreVal = document.getElementById("scoreVal");
const leaderList = document.getElementById("leaderList");
const uiOverlay = document.getElementById("uiOverlay");

let width, height;
let socketId;
let gameState = { players: {}, food: [] };
let camX = 0,
  camY = 0;
let mouseX = 0,
  mouseY = 0;

// Input Handling
window.addEventListener("resize", resizeCanvas);
function resizeCanvas() {
  width = window.innerWidth;
  height = window.innerHeight;
  canvas.width = width;
  canvas.height = height;
}
resizeCanvas();

// Initial Listeners
playBtn.addEventListener("click", () => {
  const nick = nicknameInput.value;
  if (nick) {
    socket.emit("login", nick);
    loginOverlay.style.display = "none";
    uiOverlay.style.display = "block";
  }
});

canvas.addEventListener("mousemove", (e) => {
  mouseX = e.clientX - width / 2;
  mouseY = e.clientY - height / 2;
});

let isBoosting = false;
window.addEventListener("mousedown", () => {
  isBoosting = true;
  socket.emit("input", { boosting: true });
});
window.addEventListener("mouseup", () => {
  isBoosting = false;
  socket.emit("input", { boosting: false });
});

window.addEventListener("keydown", (e) => {
  if (e.code === "Space") {
    isBoosting = true;
    socket.emit("input", { boosting: true });
  }
});
window.addEventListener("keyup", (e) => {
  if (e.code === "Space") {
    isBoosting = false;
    socket.emit("input", { boosting: false });
  }
});

// Socket Events
socket.on("connect", () => {
  socketId = socket.id;
});

socket.on("init", (data) => {
  // console.log('Init:', data);
});

socket.on("state", (state) => {
  gameState = state;
  updateLeaderboard();
});

// Game Loop
function gameLoop() {
  ctx.clearRect(0, 0, width, height);

  // Get current player for camera
  const self = gameState.players[socketId];
  if (self) {
    // Smooth camera follow
    camX += (self.x - camX) * 0.1;
    camY += (self.y - camY) * 0.1;

    // Send Input Angle based on mouse position relative to center
    // mouseX/Y are relative to screen center
    // But we want angle from player center to mouse
    // Since play is always center of screen... mouseX/Y works relative to center.
    const angle = Math.atan2(mouseY, mouseX);
    socket.emit("input", { angle });

    scoreVal.innerText = Math.floor(self.score);
  } else {
    // If dead or watching, maybe center on (0,0) or last known
    // camX = 0; camY = 0;
  }

  ctx.save();
  ctx.translate(width / 2 - camX, height / 2 - camY);

  // 1. Draw Background Grid
  drawGrid();
  drawWorldBoundary();

  // 2. Draw Food
  gameState.food.forEach((f) => {
    ctx.beginPath();
    ctx.arc(f.x, f.y, f.radius, 0, Math.PI * 2);
    ctx.fillStyle = f.color;
    ctx.shadowBlur = 10;
    ctx.shadowColor = f.color;
    ctx.fill();
    ctx.shadowBlur = 0;
  });

  // 3. Draw Snakes
  // Draw others then self? No, z-order usually length based or random
  for (const id in gameState.players) {
    const p = gameState.players[id];
    drawSnake(p);
  }

  ctx.restore();

  // 4. Draw MiniMap
  drawMiniMap();

  requestAnimationFrame(gameLoop);
}

function drawGrid() {
  const step = 50;
  const startX = Math.floor((camX - width / 2) / step) * step;
  const isBig = width > 2000; // Do we render huge area? no
  // Just render enough to cover screen
  const endX = startX + width + step * 2;
  const startY = Math.floor((camY - height / 2) / step) * step;
  const endY = startY + height + step * 2;

  ctx.strokeStyle = "#232323";
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = startX; x < endX; x += step) {
    ctx.moveTo(x, startY);
    ctx.lineTo(x, endY);
  }
  for (let y = startY; y < endY; y += step) {
    ctx.moveTo(startX, y);
    ctx.lineTo(endX, y);
  }
  ctx.stroke();
}

function drawWorldBoundary() {
  const W = 4000; // Should match server
  ctx.strokeStyle = "#ff0055";
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.rect(-W / 2, -W / 2, W, W);
  ctx.stroke();

  // Fill outside lightly?
  // Optimization: huge rects might be slow?
}

function drawSnake(p) {
  if (!p.body || p.body.length === 0) return;

  // Body segments
  // Style: simple circles, neon
  ctx.fillStyle = p.color;
  // Glow
  // ctx.shadowBlur = 15; // Expensive?
  // ctx.shadowColor = p.color;

  // We can draw it as a thick line for "smoothness" or individual circles
  // Slither uses circles
  p.body.forEach((seg, i) => {
    ctx.beginPath();
    const rad = p.radius; // Maybe taper tail?
    ctx.arc(seg.x, seg.y, rad, 0, Math.PI * 2);

    // Simple culling
    if (
      seg.x < camX - width / 2 - 50 ||
      seg.x > camX + width / 2 + 50 ||
      seg.y < camY - height / 2 - 50 ||
      seg.y > camY + height / 2 + 50
    ) {
      // skip
    } else {
      ctx.fill();
    }
  });

  // Reset shadow
  // ctx.shadowBlur = 0;

  // Head eyes
  // Use current angle
  const head = p.body[p.body.length - 1] || p; // Actually usually head is last in array or first?
  // Wait, in server code: "body.push" adds to end. So last index is TAIL?
  // Let's check server:
  // "body.push({...tail});" -> adds to END.
  // "Unshift new head position" -> No, my server logic was:
  // "push head, pop tail" -> Wait, my server had complex logic?
  // Re-reading server:
  // actually I didn't verify the Body order in server.
  // "player.body.push({...tail})" implies NEWEST segment is at END? No that duplicates tail.
  // "Move segment... targetX... " -> I used a drag logic.
  // index 0 was closest to Head (or was head).
  // Let's assume index 0 is HEAD.

  // Server logic revisited:
  // targetX=player.x. for(i=0..len) { segment moves to targetX }.
  // So segment 0 moves to player.x (Head).
  // So segment 0 is the "Neck".
  // So HEAD is player.x/y.

  // Draw Head separately at player.x/y
  ctx.beginPath();
  ctx.fillStyle = p.color;
  ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
  ctx.fill();

  // Eyes
  const eyeOffX = Math.cos(p.angle - 0.5) * p.radius * 0.6;
  const eyeOffY = Math.sin(p.angle - 0.5) * p.radius * 0.6;
  const eyeOffX2 = Math.cos(p.angle + 0.5) * p.radius * 0.6;
  const eyeOffY2 = Math.sin(p.angle + 0.5) * p.radius * 0.6;

  ctx.fillStyle = "white";
  ctx.beginPath();
  ctx.arc(p.x + eyeOffX, p.y + eyeOffY, p.radius * 0.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(p.x + eyeOffX2, p.y + eyeOffY2, p.radius * 0.4, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "black";
  ctx.beginPath();
  ctx.arc(p.x + eyeOffX, p.y + eyeOffY, p.radius * 0.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(p.x + eyeOffX2, p.y + eyeOffY2, p.radius * 0.2, 0, Math.PI * 2);
  ctx.fill();

  // Name
  ctx.fillStyle = "white";
  ctx.font = "12px Arial";
  ctx.textAlign = "center";
  ctx.fillText(p.nickname, p.x, p.y - p.radius - 10);
}

function drawMiniMap() {
  const size = 150;
  const margin = 20;
  const x = width - size - margin;
  const y = height - size - margin; // Bottom right

  // Background
  ctx.fillStyle = "rgba(0,0,0,0.5)";
  ctx.fillRect(x, y, size, size);
  ctx.strokeStyle = "white";
  ctx.lineWidth = 1;
  ctx.strokeRect(x, y, size, size); // World boundary in map

  // Map scale
  const W = 4000;
  const scale = size / W;
  const mapCX = x + size / 2;
  const mapCY = y + size / 2;

  // Dots for players
  for (const id in gameState.players) {
    const p = gameState.players[id];
    const px = mapCX + p.x * scale;
    const py = mapCY + p.y * scale;

    ctx.fillStyle = id === socketId ? "white" : p.color;
    ctx.beginPath();
    ctx.arc(px, py, 2, 0, Math.PI * 2); // Tiny dot
    ctx.fill();
  }
}

function updateLeaderboard() {
  // Sort players by score
  const playersArr = Object.values(gameState.players);
  playersArr.sort((a, b) => b.score - a.score);

  const top = playersArr.slice(0, 10);
  leaderList.innerHTML = "";
  top.forEach((p, i) => {
    const li = document.createElement("li");
    li.innerHTML = `<span>#${i + 1} ${p.nickname}</span> <span>${Math.floor(p.score)}</span>`;
    if (p.id === socketId) li.style.color = "#00ff88";
    leaderList.appendChild(li);
  });
}

requestAnimationFrame(gameLoop);
