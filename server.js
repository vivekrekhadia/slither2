const express = require("express");
const http = require("http");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

// Serve static files from public directory
app.use(express.static("public"));

// Game Constants
const WORLD_SIZE = 4000;
const INITIAL_LENGTH = 5;
const SNAKE_SPEED = 3; // Reduced from 5
const BOOST_SPEED = 6; // Reduced from 10
const ROTATION_SPEED = 0.08; // Slower rotation
const FOOD_COUNT = 500;
const FOOD_SIZE = 5;
const INITIAL_RADIUS = 10;
const SEGMENT_DISTANCE = 5; // Distance between segments

// Game State
const players = {};
const food = [];

// Helper Functions
function generateFood() {
  return {
    x: Math.random() * WORLD_SIZE - WORLD_SIZE / 2,
    y: Math.random() * WORLD_SIZE - WORLD_SIZE / 2,
    radius: FOOD_SIZE,
    color: `hsl(${Math.random() * 360}, 100%, 50%)`,
    value: 1, // Growth value
  };
}

// Initial Food Spawn
for (let i = 0; i < FOOD_COUNT; i++) {
  food.push(generateFood());
}

io.on("connection", (socket) => {
  console.log("Player connected:", socket.id);

  // Initial Login Event
  socket.on("login", (nickname) => {
    // Create new player
    players[socket.id] = {
      id: socket.id,
      nickname: nickname || `Snake ${socket.id.substr(0, 4)}`,
      x: (Math.random() * WORLD_SIZE) / 2 - WORLD_SIZE / 4,
      y: (Math.random() * WORLD_SIZE) / 2 - WORLD_SIZE / 4,
      angle: Math.random() * Math.PI * 2,
      targetAngle: Math.random() * Math.PI * 2,
      radius: INITIAL_RADIUS, // Hitbox radius
      speed: SNAKE_SPEED,
      boosting: false,
      score: 0,
      color: `hsl(${Math.random() * 360}, 100%, 50%)`,
      body: [], // Array of body segments {x, y}
    };

    // Initialize body segments
    for (let i = 0; i < INITIAL_LENGTH * 5; i++) {
      players[socket.id].body.push({
        x: players[socket.id].x - i * SEGMENT_DISTANCE * Math.cos(players[socket.id].angle),
        y: players[socket.id].y - i * SEGMENT_DISTANCE * Math.sin(players[socket.id].angle),
      });
    }

    socket.emit("init", {
      id: socket.id,
      worldSize: WORLD_SIZE,
      players: players,
      food: food,
    });

    io.emit("playerJoined", players[socket.id]);
  });

  // Handle Input (Angle and Boost)
  socket.on("input", (data) => {
    const player = players[socket.id];
    if (player) {
      // Update target angle
      if (data.angle !== undefined) {
        player.targetAngle = data.angle;
      }
      // Update boost state
      if (data.boosting !== undefined) {
        player.boosting = data.boosting;
      }
    }
  });

  socket.on("disconnect", () => {
    console.log("Player disconnected:", socket.id);
    if (players[socket.id]) {
      // Convert snake body deeply to food on death/disconnect
      // For now, just remove
      delete players[socket.id];
      io.emit("playerLeft", socket.id);
    }
  });
});

// Game Loop (Running at 60Hz approx 16ms)
setInterval(() => {
  // 1. Update Physics
  for (const id in players) {
    const player = players[id];

    // Handle Rotation
    // Calculate shortest angle distance
    let diff = player.targetAngle - player.angle;
    // Normalize to -PI to PI
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;

    // Apply rotation with limit
    if (Math.abs(diff) < ROTATION_SPEED) {
      player.angle = player.targetAngle;
    } else {
      player.angle += Math.sign(diff) * ROTATION_SPEED;
    }

    // Apply Movement
    // Determine speed based on boost state and score (length)
    // Ensure boosting consumes length
    if (player.boosting && player.body.length > INITIAL_LENGTH * 3) {
      // Min length to boost
      player.speed = BOOST_SPEED;
      // Lose length while boosting: remove tail segment occasionally
      if (Math.random() < 0.1) {
        player.body.pop();
        // Should spawn food where tail was
        const tail = player.body[player.body.length - 1];
        const droppedFood = {
          x: tail.x,
          y: tail.y,
          radius: FOOD_SIZE,
          color: player.color,
          value: 1,
        };
        food.push(droppedFood);
        io.emit("foodSpawned", droppedFood);
      }
    } else {
      player.speed = SNAKE_SPEED;
    }

    // Move Head
    player.x += Math.cos(player.angle) * player.speed;
    player.y += Math.sin(player.angle) * player.speed;

    // Boundary Check (Soft or Hard? Let's do Hard stop for now or loop? Slither is hard wall usually)
    if (player.x < -WORLD_SIZE / 2) player.x = -WORLD_SIZE / 2;
    if (player.x > WORLD_SIZE / 2) player.x = WORLD_SIZE / 2;
    if (player.y < -WORLD_SIZE / 2) player.y = -WORLD_SIZE / 2;
    if (player.y > WORLD_SIZE / 2) player.y = WORLD_SIZE / 2;

    // Consuming Food
    // Simple circle collision
    for (let i = food.length - 1; i >= 0; i--) {
      const f = food[i];
      const dx = player.x - f.x;
      const dy = player.y - f.y;
      const dist = Math.sqrt(dx * dx + dy * dy);

      if (dist < player.radius + f.radius) {
        // Eat Food
        // Add to score/length logic here
        player.score += f.value;
        // Add new segment (logic is tricky, usually we just increase target length and grow over time)
        // For this simple ver, let's just push a segment at tail position
        const tail = player.body[player.body.length - 1];
        player.body.push({ ...tail });

        food.splice(i, 1);
        io.emit("foodEaten", i); // Index based sync might be flaky if multiple updates, better use ID?
        // Respawn food to keep world populated
        const newFood = generateFood();
        food.push(newFood);
        io.emit("foodSpawned", newFood);
      }
    }

    // Body Following Logic
    // The head moved, now move the body
    // Basic idea: Head is at new position.
    // Segment 0 moves towards Head until dist is SEGMENT_DISTANCE
    // Segment 1 moves towards Segment 0...

    // However, a simpler approch for "snake" is recording history of head positions and placing segments along that path.
    // But for this robust implementation:
    // Let's use the "constraint" approach or "record track" approach.
    // Record Track approach:
    // Every frame, push head position to a "path" array.
    // Segments are positioned at fixed distances along this path.

    // Let's try the simple "drag" approach first for prototype
    // Head is already moved.
    // We need to keep the head as a separate entity from body[0]? No, let's treat body[0] as the first segment AFTER head.

    // Actually, simplest is:
    // Head is separate (x,y). Body is array of points.
    // Move head.
    // Drag body[0] to head.
    // Drag body[1] to body[0]...

    let previousX = player.x;
    let previousY = player.y;

    // This drag logic is a bit stiff. History based is smoother.
    // Let's stick to a simpler "shift" logic for now:
    // Unshift new head position, pop tail.
    // But that makes it move at grid resolution.

    // Improved Drag:
    // For each segment, point it at the previous one (or head), move it forward until distance is correct.

    let targetX = player.x;
    let targetY = player.y;

    for (let i = 0; i < player.body.length; i++) {
      const segment = player.body[i];
      const dx = segment.x - targetX;
      const dy = segment.y - targetY;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const angle = Math.atan2(dy, dx);

      // Move segment to be exactly SEGMENT_DISTANCE away from target
      // New position: targetX + cos(angle) * dist
      // Wait, we want it to trail BEHIND.

      segment.x = targetX + Math.cos(angle) * SEGMENT_DISTANCE;
      segment.y = targetY + Math.sin(angle) * SEGMENT_DISTANCE;

      // Initial layout might be messy, but it self-corrects.
      targetX = segment.x;
      targetY = segment.y;
    }

    // Collision with other snakes
    // Check head against all other players' bodies
    // optimize: spatial hash or simple loop for N < 100
    for (const otherId in players) {
      const other = players[otherId];
      if (otherId === id) {
        // Self collision? Usually disabled in Slither or kills? Slither allows self-overlap
        continue;
      }

      // Check against body
      // We can skip check if too far
      const HEAD_RADIUS = player.radius; // approx

      for (const seg of other.body) {
        const dx = player.x - seg.x;
        const dy = player.y - seg.y;
        const dist = Math.sqrt(dx * dx + dy * dy);

        if (dist < HEAD_RADIUS + INITIAL_RADIUS) {
          // Simple radius check
          // Collision!
          // Kill player
          // console.log(`${player.nickname} died!`);
          // Respawn logic or disconnect
          // For now, respawn
          player.x = (Math.random() * WORLD_SIZE) / 2 - WORLD_SIZE / 4;
          player.y = (Math.random() * WORLD_SIZE) / 2 - WORLD_SIZE / 4;
          player.score = 0;
          player.body = []; // Reset length
          // Re-init length
          for (let k = 0; k < INITIAL_LENGTH * 5; k++) {
            player.body.push({
              x: player.x,
              y: player.y,
            });
          }

          // Drop food from dead body (implement later)
        }
      }
    }
  }

  // Broadcast Game State
  // Optimization: Depending on bandwidth, maybe not send EVERYTHING every 16ms
  // But for LAN it's fine.
  io.emit("state", { players, food });
}, 1000 / 60);

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
  console.log(`Local IP for LAN: (Check your ipconfig/ifconfig)`);
});
