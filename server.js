const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');
const {
  RoomPhysics,
  WORLD_WIDTH,
  GROUND_Y,
  BALL_SIZES,
} = require('./game/roomPhysics');

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const MATTER_PATH = path.join(__dirname, 'node_modules', 'matter-js', 'build', 'matter.min.js');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

const PLAYER_COLORS = ['#38bdf8', '#fb7185', '#34d399', '#fbbf24', '#a78bfa', '#f472b6'];
const ROOM_PREFIXES = ['SNOW', 'FROST', 'PINE', 'ICE', 'STAR', 'COZY', 'CHILL'];
const VALID_MODES = new Set(['sandbox', 'coop', 'duel', 'massive']);
const VALID_CAPACITIES = new Set([2, 10, 16, 25, 50]);
const DUEL_THROW_COOLDOWN_MS = 10000;
const DEFAULT_THROW_COOLDOWN_MS = 160;
const DUEL_PLACE_COOLDOWN_MS = 2500;
const DEFAULT_PLACE_COOLDOWN_MS = 450;
const BUILD_REACH_PX = 165;

function isBattleMode(mode) {
  return mode === 'duel' || mode === 'massive';
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function sanitizeText(str, fallback, maxLen = 18) {
  const cleaned = String(str || '')
    .replace(/[<>]/g, '')
    .trim()
    .slice(0, maxLen);
  return cleaned || fallback;
}

function generateRoomCode(rooms) {
  for (let i = 0; i < 40; i++) {
    const prefix = ROOM_PREFIXES[Math.floor(Math.random() * ROOM_PREFIXES.length)];
    const num = Math.floor(10 + Math.random() * 89);
    const code = `${prefix}-${num}`;
    if (!rooms.has(code)) return code;
  }
  return `S-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
}

function createServer(port = PORT) {
  const rooms = new Map();
  const lobbyClients = new Set();
  let nextClientId = 1;

  function getPublicRoomList() {
    const list = [];
    for (const room of rooms.values()) {
      if (!room.isPublic) continue;
      const humanCount = Array.from(room.players.values()).filter((p) => !p.isBot).length;
      if (humanCount === 0) continue;
      list.push({
        code: room.code,
        title: room.title,
        mode: room.mode,
        maxPlayers: room.maxPlayers,
        worldWidth: room.worldWidth,
        playerCount: room.players.size,
        humanCount,
        hasBot: room.hasBot(),
        players: Array.from(room.players.values())
          .slice(0, 6)
          .map((p) => ({
            name: p.name,
            color: p.color,
            isBot: p.isBot,
          })),
      });
    }
    return list;
  }

  function broadcastLobby() {
    const payload = JSON.stringify({
      type: 'lobby_state',
      rooms: getPublicRoomList(),
    });
    for (const ws of lobbyClients) {
      if (ws.readyState === 1) ws.send(payload);
    }
  }

  class Room {
    constructor({ code, title, mode, maxPlayers, isPublic = true }) {
      this.code = code;
      this.title = title;
      this.mode = VALID_MODES.has(mode) ? mode : 'sandbox';
      const defaultCap = this.mode === 'massive' ? 25 : this.mode === 'duel' ? 2 : 16;
      const capNum = Number(maxPlayers);
      this.maxPlayers = VALID_CAPACITIES.has(capNum) ? capNum : defaultCap;
      this.worldWidth = this.maxPlayers >= 50 ? 3200 : this.maxPlayers >= 25 ? 2400 : WORLD_WIDTH;
      this.isPublic = Boolean(isPublic);
      this.players = new Map();
      this.physics = new RoomPhysics(this.mode, {
        worldWidth: this.worldWidth,
        maxPlayers: this.maxPlayers,
      });
      this.lastHumanAt = Date.now();
      this.botThinkAt = 0;
    }

    humanCount() {
      let count = 0;
      for (const p of this.players.values()) {
        if (!p.isBot) count++;
      }
      return count;
    }

    hasBot() {
      for (const p of this.players.values()) {
        if (p.isBot) return true;
      }
      return false;
    }

    assignTeam(preferred) {
      if (!isBattleMode(this.mode)) return null;
      if (preferred === 'left' || preferred === 'right') return preferred;
      let left = 0;
      let right = 0;
      for (const p of this.players.values()) {
        if (p.team === 'left') left++;
        else if (p.team === 'right') right++;
      }
      return left <= right ? 'left' : 'right';
    }

    addPlayer(player) {
      const team = this.assignTeam(player.team);
      player.team = team;
      if (isBattleMode(this.mode)) {
        const offset = 120 + Math.random() * Math.min(260, this.worldWidth * 0.14);
        player.x = team === 'left' ? offset : this.worldWidth - offset;
      } else {
        player.x = clamp(
          240 + Math.random() * (this.worldWidth - 480),
          90,
          this.worldWidth - 90
        );
      }
      player.y = GROUND_Y;
      player.vy = 0;
      player.moveDir = 0;
      player.crouching = false;
      player.isMoving = false;
      player.targetX = null;
      player.facing = player.x < this.worldWidth / 2 ? 1 : -1;
      this.players.set(player.id, player);
      if (!player.isBot) this.lastHumanAt = Date.now();
    }

    removePlayer(playerId) {
      this.players.delete(playerId);
    }

    toggleBot() {
      const existing = Array.from(this.players.values()).filter((p) => p.isBot);
      if (existing.length > 0) {
        for (const b of existing) this.players.delete(b.id);
        return false;
      }
      if (this.mode === 'massive') {
        this.addPlayer({
          id: `bot-left-${this.code}`,
          name: 'СнігоБот (Синій)',
          color: '#38bdf8',
          team: 'left',
          isBot: true,
          ws: null,
          lastThrowAt: 0,
          lastPlaceAt: 0,
          tool: 'throw',
          facing: 1,
        });
        this.addPlayer({
          id: `bot-right-${this.code}`,
          name: 'СнігоБот (Червоний)',
          color: '#fb7185',
          team: 'right',
          isBot: true,
          ws: null,
          lastThrowAt: 0,
          lastPlaceAt: 0,
          tool: 'throw',
          facing: -1,
        });
      } else {
        this.addPlayer({
          id: `bot-${this.code}`,
          name: 'СнігоБот',
          color: '#a78bfa',
          isBot: true,
          ws: null,
          lastThrowAt: 0,
          lastPlaceAt: 0,
          tool: 'throw',
          facing: -1,
        });
      }
      return true;
    }

    broadcast(msgObj) {
      const raw = JSON.stringify(msgObj);
      for (const p of this.players.values()) {
        if (p.ws && p.ws.readyState === 1) {
          p.ws.send(raw);
        }
      }
    }

    stepPlayers(dtSec) {
      const speed = 340;
      const gravity = 1350;
      const battle = isBattleMode(this.mode);
      for (const p of this.players.values()) {
        const minX = battle && p.team === 'right' ? this.worldWidth / 2 + 30 : 45;
        const maxX = battle && p.team === 'left' ? this.worldWidth / 2 - 30 : this.worldWidth - 45;

        let moved = false;
        if (p.moveDir) {
          const prevX = p.x;
          p.x = clamp(p.x + p.moveDir * speed * dtSec, minX, maxX);
          p.facing = p.moveDir;
          moved = Math.abs(p.x - prevX) > 0.05;
        } else if (p.targetX !== null && p.targetX !== undefined) {
          const tx = clamp(p.targetX, minX, maxX);
          const diff = tx - p.x;
          if (Math.abs(diff) > 3) {
            const step = Math.sign(diff) * Math.min(Math.abs(diff), speed * dtSec);
            p.x += step;
            p.facing = Math.sign(diff) || p.facing;
            moved = true;
          } else {
            p.targetX = null;
          }
        }
        p.isMoving = moved;

        // Vertical jump / gravity
        if (p.y < GROUND_Y || p.vy < 0) {
          p.vy += gravity * dtSec;
          p.y += p.vy * dtSec;
          if (p.y >= GROUND_Y) {
            p.y = GROUND_Y;
            p.vy = 0;
          }
        }
      }
      this.physics.touchBallsNearPlayers(this.players.values());
    }

    stepBot(now) {
      const bots = Array.from(this.players.values()).filter((p) => p.isBot);
      if (!bots.length) return;

      if (now < this.botThinkAt) return;
      this.botThinkAt = now + 950 + Math.random() * 1100;

      const battle = isBattleMode(this.mode);
      const snapshotBodies = Array.from(this.physics.entities.values()).filter(
        (m) =>
          (m.kind === 'snowman_ball' && m.decayState !== 'melting') ||
          m.kind === 'snowman_entity'
      );

      for (const bot of bots) {
        if (battle) {
          const minX = bot.team === 'right' ? this.worldWidth / 2 + 90 : 90;
          const maxX = bot.team === 'right' ? this.worldWidth - 90 : this.worldWidth / 2 - 90;
          bot.targetX = minX + Math.random() * (maxX - minX);
        } else {
          bot.targetX = 160 + Math.random() * (this.worldWidth - 320);
        }

        let enemyTargets = snapshotBodies;
        if (battle) {
          enemyTargets = snapshotBodies.filter((m) => m.team && m.team !== bot.team);
        }

        const roll = Math.random();
        const botThrowCd = battle ? DUEL_THROW_COOLDOWN_MS : 1800;
        if (roll < 0.25 && snapshotBodies.length < 22) {
          const placeX = clamp(
            bot.x + (Math.random() > 0.5 ? 55 : -55),
            60,
            this.worldWidth - 60
          );
          this.physics.placeSnowmanBall({
            x: placeX,
            y: GROUND_Y - 26,
            radius: BALL_SIZES.medium,
            ownerId: bot.id,
            ownerName: bot.name,
            team: bot.team,
            decor: Math.random() < 0.4 ? ['eyes', 'carrot'] : [],
          });
        } else if (enemyTargets.length > 0 && now - bot.lastThrowAt >= botThrowCd) {
          const target = enemyTargets[Math.floor(Math.random() * enemyTargets.length)];
          const startX = bot.x;
          const startY = GROUND_Y - 40;
          const dx = target.body.position.x - startX;
          const dy = target.body.position.y - startY;
          const dist = Math.abs(dx);
          const tFrames = clamp(dist / 13.5, 22, 62);
          const gPerFrame = 0.277;
          const vx = dx / tFrames + (Math.random() - 0.5) * 1.1;
          const vy = (dy - 0.5 * gPerFrame * tFrames * tFrames) / tFrames - 0.5;
          bot.facing = dx >= 0 ? 1 : -1;
          bot.lastThrowAt = now;
          this.physics.throwSnowball({
            x: startX + bot.facing * 18,
            y: startY,
            vx,
            vy,
            radius: 11,
            ownerId: bot.id,
            ownerName: bot.name,
            team: bot.team,
            color: bot.color,
          });
        }
      }
    }

    getStateMessage() {
      const now = Date.now();
      const battle = isBattleMode(this.mode);
      const cooldownMs = battle ? DUEL_THROW_COOLDOWN_MS : DEFAULT_THROW_COOLDOWN_MS;
      const placeCdMs = battle ? DUEL_PLACE_COOLDOWN_MS : DEFAULT_PLACE_COOLDOWN_MS;
      const players = Array.from(this.players.values()).map((p) => ({
        id: p.id,
        name: p.name,
        color: p.color,
        x: Math.round(p.x * 10) / 10,
        y: Math.round((p.y ?? GROUND_Y) * 10) / 10,
        facing: p.facing,
        crouching: Boolean(p.crouching),
        isMoving: Boolean(p.isMoving),
        team: p.team,
        isBot: p.isBot,
        tool: p.tool,
        throwCooldownMs: p.lastThrowAt ? Math.max(0, cooldownMs - (now - p.lastThrowAt)) : 0,
        placeCooldownMs: p.lastPlaceAt ? Math.max(0, placeCdMs - (now - p.lastPlaceAt)) : 0,
      }));
      return {
        type: 'room_state',
        room: {
          code: this.code,
          title: this.title,
          mode: this.mode,
          maxPlayers: this.maxPlayers,
          worldWidth: this.worldWidth,
          isPublic: this.isPublic,
          hasBot: this.hasBot(),
        },
        players,
        physics: this.physics.getSnapshot(),
      };
    }
  }

  const httpServer = http.createServer((req, res) => {
    const urlPath = (req.url || '/').split('?')[0];

    if (urlPath === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, rooms: rooms.size }));
      return;
    }

    if (urlPath === '/api/rooms') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ rooms: getPublicRoomList() }));
      return;
    }

    if (urlPath === '/vendor/matter.min.js') {
      fs.readFile(MATTER_PATH, (err, data) => {
        if (err) {
          res.writeHead(404);
          res.end('matter.min.js not found');
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
        res.end(data);
      });
      return;
    }

    const relPath = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
    const safePath = path.normalize(relPath).replace(/^(\.\.[/\\])+/, '');
    const fullPath = path.join(PUBLIC_DIR, safePath);

    if (!fullPath.startsWith(PUBLIC_DIR)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    fs.readFile(fullPath, (err, data) => {
      if (err) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(fullPath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      res.end(data);
    });
  });

  const wss = new WebSocketServer({ server: httpServer });

  wss.on('connection', (ws) => {
    const clientId = `p-${nextClientId++}`;
    let currentRoom = null;
    let currentPlayer = null;
    lobbyClients.add(ws);

    ws.send(
      JSON.stringify({
        type: 'welcome',
        clientId,
        rooms: getPublicRoomList(),
      })
    );

    function leaveCurrentRoom() {
      if (!currentRoom || !currentPlayer) return;
      currentRoom.removePlayer(currentPlayer.id);

      const remainingHumans = Array.from(currentRoom.players.values()).filter((p) => !p.isBot).length;
      if (remainingHumans === 0) {
        rooms.delete(currentRoom.code);
      } else {
        currentRoom.broadcast({
          type: 'system_toast',
          text: `${currentPlayer.name} вийшов із кімнати`,
        });
      }

      currentRoom = null;
      currentPlayer = null;
      lobbyClients.add(ws);
      broadcastLobby();
    }

    function enterRoom(room, { name, color, team }) {
      leaveCurrentRoom();
      lobbyClients.delete(ws);

      const player = {
        id: clientId,
        name: sanitizeText(name, `Гість ${clientId.replace('p-', '')}`),
        color: PLAYER_COLORS.includes(color)
          ? color
          : PLAYER_COLORS[Math.floor(Math.random() * PLAYER_COLORS.length)],
        team: team || null,
        x: WORLD_WIDTH / 2,
        targetX: WORLD_WIDTH / 2,
        facing: 1,
        tool: 'build',
        isBot: false,
        ws,
        lastThrowAt: 0,
        lastPlaceAt: 0,
      };

      room.addPlayer(player);
      currentRoom = room;
      currentPlayer = player;

      ws.send(
        JSON.stringify({
          type: 'joined_room',
          playerId: clientId,
          room: {
            code: room.code,
            title: room.title,
            mode: room.mode,
            maxPlayers: room.maxPlayers,
            worldWidth: room.worldWidth,
            isPublic: room.isPublic,
            hasBot: room.hasBot(),
          },
          state: room.getStateMessage(),
        })
      );

      room.broadcast({
        type: 'system_toast',
        text: `${player.name} приєднався до снігової лінії!`,
      });
      broadcastLobby();
    }

    ws.on('message', (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }

      if (!msg || typeof msg.type !== 'string') return;

      if (msg.type === 'create_room') {
        const mode = VALID_MODES.has(msg.mode) ? msg.mode : 'sandbox';
        const maxPlayers = VALID_CAPACITIES.has(Number(msg.maxPlayers))
          ? Number(msg.maxPlayers)
          : mode === 'massive'
          ? 25
          : mode === 'duel'
          ? 2
          : 16;
        const code = generateRoomCode(rooms);
        const modeNames = {
          sandbox: 'Вільна лінія',
          coop: 'Спільний сніговик',
          duel: `PvP Дуель (${maxPlayers})`,
          massive: `Масовий бій (${maxPlayers})`,
        };
        const title = sanitizeText(msg.title, `${modeNames[mode]} • ${code}`, 32);
        const room = new Room({
          code,
          title,
          mode,
          maxPlayers,
          isPublic: msg.isPublic !== false,
        });
        rooms.set(code, room);
        enterRoom(room, { name: msg.name, color: msg.color });
        return;
      }

      if (msg.type === 'join_room') {
        const code = String(msg.code || '').trim().toUpperCase();
        const room = rooms.get(code);
        if (!room) {
          ws.send(
            JSON.stringify({
              type: 'error_msg',
              text: `Кімнату "${code}" не знайдено. Перевірте код або створіть нову.`,
            })
          );
          return;
        }
        if (room.humanCount() >= room.maxPlayers) {
          ws.send(
            JSON.stringify({
              type: 'error_msg',
              text: `Кімната "${code}" заповнена (${room.humanCount()}/${room.maxPlayers}).`,
            })
          );
          return;
        }
        enterRoom(room, { name: msg.name, color: msg.color });
        return;
      }

      if (msg.type === 'quick_join') {
        const preferredMode = VALID_MODES.has(msg.mode) ? msg.mode : null;
        const preferredCap = VALID_CAPACITIES.has(Number(msg.maxPlayers))
          ? Number(msg.maxPlayers)
          : null;
        let candidate = null;
        for (const room of rooms.values()) {
          if (!room.isPublic) continue;
          const humans = room.humanCount();
          if (humans === 0 || humans >= room.maxPlayers) continue;
          if (
            (!preferredMode || room.mode === preferredMode) &&
            (!preferredCap || room.maxPlayers === preferredCap)
          ) {
            candidate = room;
            break;
          }
        }
        if (!candidate) {
          const mode = preferredMode || 'sandbox';
          const maxPlayers = preferredCap || (mode === 'massive' ? 25 : mode === 'duel' ? 2 : 16);
          const code = generateRoomCode(rooms);
          candidate = new Room({
            code,
            title: `Снігова кімната • ${code}`,
            mode,
            maxPlayers,
            isPublic: true,
          });
          rooms.set(code, candidate);
        }
        enterRoom(candidate, { name: msg.name, color: msg.color });
        return;
      }

      if (msg.type === 'leave_room') {
        leaveCurrentRoom();
        ws.send(
          JSON.stringify({
            type: 'left_room',
            rooms: getPublicRoomList(),
          })
        );
        return;
      }

      // In-room actions
      if (!currentRoom || !currentPlayer) return;
      const now = Date.now();
      currentRoom.lastHumanAt = now;

      if (msg.type === 'move_input') {
        const dir = Number(msg.dir);
        currentPlayer.moveDir = dir > 0 ? 1 : dir < 0 ? -1 : 0;
        if (currentPlayer.moveDir !== 0) {
          currentPlayer.targetX = null;
          currentPlayer.facing = currentPlayer.moveDir;
        }
        currentPlayer.crouching = Boolean(msg.crouch);
        if (msg.jump && currentPlayer.y >= GROUND_Y - 1) {
          currentPlayer.vy = -440;
        }
        if (msg.tool === 'build' || msg.tool === 'throw' || msg.tool === 'decor') {
          currentPlayer.tool = msg.tool;
        }
        return;
      }

      if (msg.type === 'move') {
        currentPlayer.targetX = Number(msg.targetX);
        if (msg.tool === 'build' || msg.tool === 'throw' || msg.tool === 'decor') {
          currentPlayer.tool = msg.tool;
        }
        return;
      }

      if (msg.type === 'place_ball') {
        const battle = isBattleMode(currentRoom.mode);
        const placeCdMs = battle ? DUEL_PLACE_COOLDOWN_MS : DEFAULT_PLACE_COOLDOWN_MS;
        if (currentPlayer.lastPlaceAt && now - currentPlayer.lastPlaceAt < placeCdMs) {
          const remainingMs = placeCdMs - (now - currentPlayer.lastPlaceAt);
          ws.send(JSON.stringify({ type: 'place_cooldown', remainingMs }));
          return;
        }

        let placeX = Number(msg.x);
        const placeY = Number(msg.y);
        const radius = Number(msg.radius) || BALL_SIZES.medium;

        // Enforce team territory in battle modes
        if (battle) {
          if (currentPlayer.team === 'left') {
            placeX = Math.min(placeX, currentRoom.worldWidth / 2 - 40);
          } else if (currentPlayer.team === 'right') {
            placeX = Math.max(placeX, currentRoom.worldWidth / 2 + 40);
          }
        }

        // Enforce build reach: character must walk close enough to the target spot
        if (Math.abs(placeX - currentPlayer.x) > BUILD_REACH_PX) {
          ws.send(
            JSON.stringify({
              type: 'place_rejected',
              text: 'Підійдіть ближче до цього місця (WASD або ←/→), щоб поставити кулю!',
            })
          );
          return;
        }

        const placed = currentRoom.physics.placeSnowmanBall({
          x: placeX,
          y: placeY,
          radius,
          ownerId: currentPlayer.id,
          ownerName: currentPlayer.name,
          team: currentPlayer.team,
          strictSupport: true,
        });

        if (!placed) {
          const maxTeamBalls =
            currentRoom.maxPlayers >= 50 ? 36 : currentRoom.maxPlayers >= 25 ? 24 : 12;
          ws.send(
            JSON.stringify({
              type: 'place_rejected',
              text: battle
                ? `Неможливо поставити тут (зайнято, потрібна інша деталь або ліміт ${maxTeamBalls} куль).`
                : 'Неможливо поставити тут: місце зайняте або поставте на лінію/відповідний шар.',
            })
          );
          return;
        }

        currentPlayer.lastPlaceAt = now;
        currentPlayer.facing = placeX >= currentPlayer.x ? 1 : -1;
        return;
      }

      if (msg.type === 'decorate_ball') {
        currentRoom.physics.addDecoration(Number(msg.entityId), String(msg.decor || ''));
        return;
      }

      if (msg.type === 'throw_snowball') {
        const battle = isBattleMode(currentRoom.mode);
        const cooldownMs = battle ? DUEL_THROW_COOLDOWN_MS : DEFAULT_THROW_COOLDOWN_MS;
        if (currentPlayer.lastThrowAt && now - currentPlayer.lastThrowAt < cooldownMs) {
          const remainingMs = cooldownMs - (now - currentPlayer.lastThrowAt);
          ws.send(JSON.stringify({ type: 'throw_cooldown', remainingMs }));
          return;
        }
        currentPlayer.lastThrowAt = now;

        const vx = Number(msg.vx) || 0;
        const vy = Number(msg.vy) || -5;
        const radius = clamp(Number(msg.radius) || 11, 8, 16);
        currentPlayer.facing = vx >= 0 ? 1 : -1;

        const launchY = (currentPlayer.y ?? GROUND_Y) - (currentPlayer.crouching ? 28 : 40);
        currentRoom.physics.throwSnowball({
          x: currentPlayer.x + currentPlayer.facing * 20,
          y: launchY,
          vx,
          vy,
          radius,
          ownerId: currentPlayer.id,
          ownerName: currentPlayer.name,
          team: currentPlayer.team,
          color: currentPlayer.color,
        });
        return;
      }

      if (msg.type === 'toggle_bot') {
        const added = currentRoom.toggleBot();
        currentRoom.broadcast({
          type: 'system_toast',
          text: added ? 'СнігоБот зайшов на лінію!' : 'СнігоБот пішов відпочити.',
        });
        broadcastLobby();
        return;
      }

      if (msg.type === 'reset_line') {
        const nextMode = VALID_MODES.has(msg.mode) ? msg.mode : currentRoom.mode;
        currentRoom.mode = nextMode;
        currentRoom.physics.resetForMode(nextMode);
        if (isBattleMode(nextMode)) {
          let i = 0;
          for (const p of currentRoom.players.values()) {
            p.team = i % 2 === 0 ? 'left' : 'right';
            p.x = p.team === 'left' ? 170 : currentRoom.worldWidth - 170;
            p.targetX = p.x;
            p.lastThrowAt = 0;
            p.lastPlaceAt = 0;
            i++;
          }
        } else {
          for (const p of currentRoom.players.values()) {
            p.team = null;
            p.lastThrowAt = 0;
            p.lastPlaceAt = 0;
          }
        }
        currentRoom.broadcast({
          type: 'system_toast',
          text: 'Снігова лінія оновлена!',
        });
        broadcastLobby();
        return;
      }

      if (msg.type === 'chat_emote') {
        const text = sanitizeText(msg.text, '', 48);
        if (!text) return;
        currentRoom.broadcast({
          type: 'player_emote',
          playerId: currentPlayer.id,
          name: currentPlayer.name,
          text,
        });
      }
    });

    ws.on('close', () => {
      lobbyClients.delete(ws);
      leaveCurrentRoom();
    });
  });

  // Physics loop at 60Hz, state broadcast at 30Hz
  let tick = 0;
  const physicsInterval = setInterval(() => {
    tick++;
    const now = Date.now();
    for (const room of rooms.values()) {
      room.stepPlayers(1 / 60);
      room.stepBot(now);
      room.physics.step();
      if (tick % 2 === 0) {
        room.broadcast(room.getStateMessage());
      }
    }
  }, 1000 / 60);

  function closeAll() {
    clearInterval(physicsInterval);
    wss.close();
    httpServer.close();
  }

  return { httpServer, wss, rooms, closeAll, port };
}

if (require.main === module) {
  const { httpServer } = createServer(PORT);
  httpServer.listen(PORT, () => {
    console.log(`Snowline server running at http://localhost:${PORT}`);
  });
}

module.exports = { createServer };
