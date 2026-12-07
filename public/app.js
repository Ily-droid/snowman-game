(() => {
  const WORLD_WIDTH = 1400;
  const WORLD_HEIGHT = 720;
  const GROUND_Y = 580;
  const FIXED_DT = 1000 / 60;
  const BUILD_REACH_PX = 150;

  const MODE_LABELS = {
    sandbox: '❄️ Вільна лінія',
    coop: '⛄ Спільний сніговик',
    duel: '⚔️ PvP Дуель',
    massive: '🏟️ Масовий бій',
  };

  function isBattleMode(mode) {
    return mode === 'duel' || mode === 'massive';
  }

  function classifySizeClient(r) {
    if (r >= 48) return 'XL';
    if (r >= 34) return 'L';
    if (r >= 23) return 'M';
    return 'S';
  }

  function getMergedRadiusClient(r) {
    const s = classifySizeClient(r);
    if (s === 'S') return 28;
    if (s === 'M') return 38;
    if (s === 'L') return 52;
    return null;
  }

  function previewClassLabel(rBase, rMid, rTop) {
    const b = classifySizeClient(rBase);
    const m = classifySizeClient(rMid);
    const t = classifySizeClient(rTop);
    if (b === 'XL' && m === 'L' && (t === 'M' || t === 'L')) return '👑 Імператор';
    if (b === 'XL' && m === 'L' && t === 'S') return '⚡ Стрілець';
    if (b === 'XL' && m === 'M') return '🔮 Маг';
    if (b === 'L' && m === 'L') return '🛡️ Титан';
    if (b === 'L' && m === 'M' && t === 'S') return '⚔️ Воїн';
    if (m === 'M' && t !== 'S') return '🔮 Маг';
    if (b === 'M' && m === 'M' && t === 'S') return '🔮 Маг';
    return '⚡ Стрілець';
  }

  // ---------- DOM ELEMENTS ----------
  const lobbyScreen = document.getElementById('lobby-screen');
  const gameScreen = document.getElementById('game-screen');
  const lobbySnowBg = document.getElementById('lobby-snow-bg');
  const playerNameInput = document.getElementById('player-name');
  const colorDots = document.querySelectorAll('.color-dot');
  const modeCards = document.querySelectorAll('.mode-card');
  const capBtns = document.querySelectorAll('.cap-btn');
  const roomPublicCheck = document.getElementById('room-public');
  const btnCreateRoom = document.getElementById('btn-create-room');
  const btnQuickJoin = document.getElementById('btn-quick-join');
  const joinCodeInput = document.getElementById('join-code-input');
  const btnJoinCode = document.getElementById('btn-join-code');
  const lobbyError = document.getElementById('lobby-error');
  const publicRoomsList = document.getElementById('public-rooms-list');
  const onlineRoomsCount = document.getElementById('online-rooms-count');

  const btnLeaveRoom = document.getElementById('btn-leave-room');
  const hudModeBadge = document.getElementById('hud-mode-badge');
  const hudRoomCode = document.getElementById('hud-room-code');
  const btnCopyLink = document.getElementById('btn-copy-link');
  const hudObjectiveText = document.getElementById('hud-objective-text');
  const hudPlayers = document.getElementById('hud-players');
  const btnToggleBot = document.getElementById('btn-toggle-bot');
  const btnResetLine = document.getElementById('btn-reset-line');
  const btnSound = document.getElementById('btn-sound');
  const toastFeed = document.getElementById('toast-feed');
  const recipeLegend = document.getElementById('recipe-legend');
  const duelBanner = document.getElementById('duel-banner');
  const duelBannerText = document.getElementById('duel-banner-text');
  const btnDuelRematch = document.getElementById('btn-duel-rematch');

  const toolBtns = document.querySelectorAll('.tool-btn');
  const subBuild = document.getElementById('subdock-build');
  const subThrow = document.getElementById('subdock-throw');
  const subDecor = document.getElementById('subdock-decor');
  const sizeBtns = document.querySelectorAll('#subdock-build .sub-btn');
  const decorBtns = document.querySelectorAll('#subdock-decor .sub-btn');

  const canvas = document.getElementById('game-canvas');
  const ctx = canvas.getContext('2d');

  // ---------- SOUND SYNTH (Web Audio) ----------
  let soundEnabled = true;
  let audioCtx = null;

  function ensureAudio() {
    if (!soundEnabled) return null;
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    }
    if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function playSnowSound(type) {
    const ac = ensureAudio();
    if (!ac) return;
    const now = ac.currentTime;

    const osc = ac.createOscillator();
    const gain = ac.createGain();

    if (type === 'throw') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(340, now);
      osc.frequency.exponentialRampToValueAtTime(140, now + 0.14);
      gain.gain.setValueAtTime(0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
      osc.connect(gain).connect(ac.destination);
      osc.start(now);
      osc.stop(now + 0.15);
    } else if (type === 'place') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(180, now);
      osc.frequency.exponentialRampToValueAtTime(95, now + 0.1);
      gain.gain.setValueAtTime(0.11, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
      osc.connect(gain).connect(ac.destination);
      osc.start(now);
      osc.stop(now + 0.12);
    } else if (type === 'hit' || type === 'shatter' || type === 'snowman_break') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(type === 'hit' ? 210 : 140, now);
      osc.frequency.exponentialRampToValueAtTime(55, now + 0.18);
      gain.gain.setValueAtTime(type === 'hit' ? 0.12 : 0.2, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.19);
      osc.connect(gain).connect(ac.destination);
      osc.start(now);
      osc.stop(now + 0.2);
    } else if (type === 'complete') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(523.25, now);
      osc.frequency.setValueAtTime(659.25, now + 0.08);
      osc.frequency.setValueAtTime(783.99, now + 0.16);
      gain.gain.setValueAtTime(0.11, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
      osc.connect(gain).connect(ac.destination);
      osc.start(now);
      osc.stop(now + 0.35);
    }
  }

  // ---------- STATE ----------
  const savedName = localStorage.getItem('snowline_name') || '';
  if (savedName) playerNameInput.value = savedName;

  let selectedColor = localStorage.getItem('snowline_color') || '#38bdf8';
  colorDots.forEach((dot) => {
    dot.classList.toggle('active', dot.dataset.color === selectedColor);
  });

  let selectedMode = 'sandbox';
  let selectedMaxPlayers = 10;
  let activeTool = 'build';
  let selectedBallSize = 28;
  let selectedDecor = 'carrot';

  let ws = null;
  let myId = null;
  let currentRoom = null;
  let cameraX = 0;
  let roomPlayers = [];
  let renderPlayers = new Map(); // id -> smoothed { x, y, facing, crouching, isMoving }
  let targetBodies = new Map(); // id -> latest server snapshot
  let renderBodies = new Map(); // id -> smoothed client render state
  let latestPhysics = null;

  // Input state (WASD + Arrows, layout-independent via e.code)
  const keys = { left: false, right: false, up: false, down: false };
  let lastMovePayload = { dir: 0, crouch: false };
  const mouse = { x: WORLD_WIDTH / 2, y: GROUND_Y - 120, inside: false };
  let isChargingThrow = false;
  let chargeStartAt = 0;
  let nextAllowedThrowAt = 0;
  let nextAllowedPlaceAt = 0;

  // Visual particles, guard beams & ambient scenery
  const particles = [];
  const guardBeams = [];
  const snowflakes = Array.from({ length: 85 }, () => ({
    x: Math.random() * WORLD_WIDTH,
    y: Math.random() * WORLD_HEIGHT,
    r: 1.2 + Math.random() * 2.5,
    vy: 0.4 + Math.random() * 1.1,
    vx: (Math.random() - 0.5) * 0.4,
    phase: Math.random() * Math.PI * 2,
  }));

  const stars = Array.from({ length: 70 }, () => ({
    x: Math.random() * WORLD_WIDTH,
    y: 25 + Math.random() * (GROUND_Y - 180),
    r: 0.7 + Math.random() * 1.5,
    twinkle: Math.random() * Math.PI * 2,
  }));

  // Client-side Matter.js mini-engine for exact gravity trajectory prediction
  const previewEngine = Matter.Engine.create({
    gravity: { x: 0, y: 1.0, scale: 0.001 },
  });
  const previewBall = Matter.Bodies.circle(0, 0, 11, {
    frictionAir: 0.0035,
    density: 0.0022,
  });
  Matter.Composite.add(previewEngine.world, previewBall);

  function predictMatterTrajectory(sx, sy, vx, vy, steps = 38) {
    Matter.Body.setPosition(previewBall, { x: sx, y: sy });
    Matter.Body.setVelocity(previewBall, { x: vx, y: vy });
    previewBall.force.x = 0;
    previewBall.force.y = 0;

    const points = [];
    for (let i = 0; i < steps; i++) {
      Matter.Engine.update(previewEngine, FIXED_DT);
      if (i % 2 === 0) {
        points.push({ x: previewBall.position.x, y: previewBall.position.y });
      }
      if (previewBall.position.y > GROUND_Y) break;
    }
    return points;
  }

  function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
  }

  function getProfile() {
    const name = playerNameInput.value.trim() || 'Снігоман';
    localStorage.setItem('snowline_name', name);
    localStorage.setItem('snowline_color', selectedColor);
    return { name, color: selectedColor };
  }

  function showLobbyError(text) {
    lobbyError.textContent = text;
    lobbyError.classList.remove('hidden');
    setTimeout(() => {
      lobbyError.classList.add('hidden');
    }, 4500);
  }

  function addToast(text) {
    const el = document.createElement('div');
    el.className = 'toast-item';
    el.textContent = text;
    toastFeed.appendChild(el);
    while (toastFeed.children.length > 3) {
      toastFeed.removeChild(toastFeed.firstChild);
    }
    setTimeout(() => {
      el.remove();
    }, 3400);
  }

  // ---------- WEBSOCKET ----------
  const urlParams = new URLSearchParams(window.location.search);
  let pendingUrlRoom = (urlParams.get('room') || '').trim().toUpperCase();
  if (pendingUrlRoom) {
    joinCodeInput.value = pendingUrlRoom;
  }

  function connectWS() {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    ws = new WebSocket(`${proto}//${location.host}`);

    ws.addEventListener('open', () => {
      if (pendingUrlRoom) {
        const code = pendingUrlRoom;
        pendingUrlRoom = '';
        const prof = getProfile();
        sendWS({ type: 'join_room', code, name: prof.name, color: prof.color });
      }
    });

    ws.addEventListener('message', (event) => {
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }

      if (msg.type === 'welcome') {
        myId = msg.clientId;
        renderLobbyRooms(msg.rooms || []);
      } else if (msg.type === 'lobby_state') {
        renderLobbyRooms(msg.rooms || []);
      } else if (msg.type === 'error_msg') {
        showLobbyError(msg.text);
      } else if (msg.type === 'joined_room') {
        myId = msg.playerId;
        enterGameScreen(msg.room, msg.state);
      } else if (msg.type === 'left_room') {
        exitGameScreen(msg.rooms || []);
      } else if (msg.type === 'room_state') {
        applyRoomState(msg);
      } else if (msg.type === 'throw_cooldown') {
        nextAllowedThrowAt = performance.now() + (msg.remainingMs || 0);
        const secs = Math.ceil((msg.remainingMs || 0) / 1000);
        addToast(`⏳ Сніжка перезаряджається (${secs} с)`);
      } else if (msg.type === 'place_cooldown') {
        nextAllowedPlaceAt = performance.now() + (msg.remainingMs || 0);
        const secs = Math.ceil((msg.remainingMs || 0) / 1000);
        addToast(`⏳ Ліплення перезаряджається (${secs} с)`);
      } else if (msg.type === 'place_rejected') {
        nextAllowedPlaceAt = 0;
        addToast(msg.text || 'Не можна поставити кулю в повітрі.');
      } else if (msg.type === 'system_toast') {
        addToast(msg.text);
      }
    });

    ws.addEventListener('close', () => {
      setTimeout(connectWS, 1500);
    });
  }

  function sendWS(obj) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(obj));
    }
  }

  // ---------- LOBBY UI ----------
  function renderLobbyRooms(rooms) {
    onlineRoomsCount.textContent = `${rooms.length} відкритих`;
    if (!rooms.length) {
      publicRoomsList.innerHTML = `
        <div class="empty-rooms">
          Наразі відкритих кімнат ще немає — створи першу зліва, і інші зможуть приєднатися!
        </div>`;
      return;
    }

    publicRoomsList.innerHTML = '';
    for (const r of rooms) {
      const row = document.createElement('div');
      row.className = 'room-row';

      const info = document.createElement('div');
      info.className = 'room-row-info';

      const title = document.createElement('div');
      title.className = 'room-row-title';
      title.textContent = r.title;

      const meta = document.createElement('div');
      meta.className = 'room-row-meta';
      const names = r.players.map((p) => p.name).slice(0, 3).join(', ');
      meta.textContent = `${MODE_LABELS[r.mode] || r.mode} • ${r.playerCount}/${r.maxPlayers || 16} гравц. (${names})`;

      info.appendChild(title);
      info.appendChild(meta);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'room-join-btn';
      btn.textContent = `Увійти (${r.code})`;
      btn.addEventListener('click', () => {
        const prof = getProfile();
        sendWS({ type: 'join_room', code: r.code, name: prof.name, color: prof.color });
      });

      row.appendChild(info);
      row.appendChild(btn);
      publicRoomsList.appendChild(row);
    }
  }

  colorDots.forEach((dot) => {
    dot.addEventListener('click', () => {
      colorDots.forEach((d) => d.classList.remove('active'));
      dot.classList.add('active');
      selectedColor = dot.dataset.color;
    });
  });

  function selectCapacity(cap) {
    selectedMaxPlayers = Number(cap);
    capBtns.forEach((b) => b.classList.toggle('active', Number(b.dataset.cap) === selectedMaxPlayers));
  }

  capBtns.forEach((btn) => {
    btn.addEventListener('click', () => selectCapacity(btn.dataset.cap));
  });

  modeCards.forEach((card) => {
    card.addEventListener('click', () => {
      modeCards.forEach((c) => c.classList.remove('active'));
      card.classList.add('active');
      selectedMode = card.dataset.mode;
      if (selectedMode === 'massive' && selectedMaxPlayers < 25) {
        selectCapacity(25);
      } else if (selectedMode === 'duel' && selectedMaxPlayers >= 25) {
        selectCapacity(2);
      }
    });
  });

  btnCreateRoom.addEventListener('click', () => {
    const prof = getProfile();
    sendWS({
      type: 'create_room',
      mode: selectedMode,
      maxPlayers: selectedMaxPlayers,
      isPublic: roomPublicCheck.checked,
      name: prof.name,
      color: prof.color,
    });
  });

  btnQuickJoin.addEventListener('click', () => {
    const prof = getProfile();
    sendWS({
      type: 'quick_join',
      mode: selectedMode,
      maxPlayers: selectedMaxPlayers,
      name: prof.name,
      color: prof.color,
    });
  });

  btnJoinCode.addEventListener('click', () => {
    const code = joinCodeInput.value.trim().toUpperCase();
    if (!code) {
      showLobbyError('Введіть код кімнати.');
      return;
    }
    const prof = getProfile();
    sendWS({ type: 'join_room', code, name: prof.name, color: prof.color });
  });

  joinCodeInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') btnJoinCode.click();
  });

  // ---------- GAME SCREEN TRANSITIONS ----------
  function enterGameScreen(room, initialState) {
    currentRoom = room;
    lobbyScreen.classList.add('hidden');
    gameScreen.classList.remove('hidden');
    targetBodies.clear();
    renderBodies.clear();
    renderPlayers.clear();
    particles.length = 0;
    guardBeams.length = 0;
    cameraX = 0;
    nextAllowedThrowAt = 0;
    nextAllowedPlaceAt = 0;
    keys.left = false;
    keys.right = false;
    keys.up = false;
    keys.down = false;
    lastMovePayload = { dir: 0, crouch: false };
    if (document.activeElement && document.activeElement !== document.body) {
      document.activeElement.blur();
    }

    const url = new URL(window.location.href);
    url.searchParams.set('room', room.code);
    window.history.replaceState({}, '', url);

    if (initialState) applyRoomState(initialState);
    updateRoomHud();
  }

  function exitGameScreen(rooms) {
    currentRoom = null;
    roomPlayers = [];
    renderPlayers.clear();
    keys.left = false;
    keys.right = false;
    keys.up = false;
    keys.down = false;
    gameScreen.classList.add('hidden');
    lobbyScreen.classList.remove('hidden');
    duelBanner.classList.add('hidden');

    const url = new URL(window.location.href);
    url.searchParams.delete('room');
    window.history.replaceState({}, '', url);

    renderLobbyRooms(rooms);
  }

  function updateRoomHud() {
    if (!currentRoom) return;
    const capSuffix = currentRoom.maxPlayers ? ` (${roomPlayers.length}/${currentRoom.maxPlayers})` : '';
    hudModeBadge.textContent = `${MODE_LABELS[currentRoom.mode] || currentRoom.mode}${capSuffix}`;
    hudRoomCode.textContent = currentRoom.code;
    recipeLegend.classList.toggle('hidden', !isBattleMode(currentRoom.mode) && activeTool !== 'build');
    btnToggleBot.classList.toggle('active', Boolean(currentRoom.hasBot));
    btnToggleBot.textContent = currentRoom.hasBot ? '🤖 Прибрати бота' : '🤖 СнігоБот';

    hudPlayers.innerHTML = '';
    if (roomPlayers.length > 2 || currentRoom.mode === 'massive') {
      const chip = document.createElement('div');
      chip.className = 'player-chip';
      if (isBattleMode(currentRoom.mode)) {
        const leftN = roomPlayers.filter((p) => p.team === 'left').length;
        const rightN = roomPlayers.filter((p) => p.team === 'right').length;
        chip.textContent = `👥 ${roomPlayers.length}/${currentRoom.maxPlayers} (🔵 ${leftN} | 🔴 ${rightN})`;
      } else {
        chip.textContent = `👥 ${roomPlayers.length}/${currentRoom.maxPlayers}`;
      }
      hudPlayers.appendChild(chip);
    } else {
      for (const p of roomPlayers) {
        const chip = document.createElement('div');
        chip.className = 'player-chip';
        const dot = document.createElement('span');
        dot.className = 'player-chip-dot';
        dot.style.background = p.color;
        const label = document.createElement('span');
        label.textContent = p.id === myId ? `${p.name} (ти)` : p.name;
        chip.appendChild(dot);
        chip.appendChild(label);
        hudPlayers.appendChild(chip);
      }
    }

    const me = getMyPlayer();
    if (me) {
      if (typeof me.throwCooldownMs === 'number') {
        nextAllowedThrowAt =
          me.throwCooldownMs > 0 ? performance.now() + me.throwCooldownMs : 0;
      }
      if (typeof me.placeCooldownMs === 'number') {
        nextAllowedPlaceAt =
          me.placeCooldownMs > 0 ? performance.now() + me.placeCooldownMs : 0;
      }
    }

    if (latestPhysics) {
      if (currentRoom.mode === 'coop') {
        const pct = Math.min(100, Math.round((latestPhysics.coopHeight / latestPhysics.coopGoalHeight) * 100));
        hudObjectiveText.textContent = `Висота сніговика: ${latestPhysics.coopHeight} / ${latestPhysics.coopGoalHeight} px (${pct}%)`;
      } else if (isBattleMode(currentRoom.mode)) {
        hudObjectiveText.textContent = `Сині: ${latestPhysics.scores.left}  ⚔️  Червоні: ${latestPhysics.scores.right}`;
      } else {
        hudObjectiveText.textContent = 'Ліпи сніговиків на лінії або наводь курсор і кидай сніжки з гравітацією!';
      }

      if (isBattleMode(currentRoom.mode) && latestPhysics.duelWinner) {
        duelBannerText.textContent =
          latestPhysics.duelWinner === 'left'
            ? '🏆 Перемогла Синя сторона!'
            : '🏆 Перемогла Червона сторона!';
        duelBanner.classList.remove('hidden');
      } else {
        duelBanner.classList.add('hidden');
      }
    }
  }

  function applyRoomState(msg) {
    currentRoom = msg.room;
    roomPlayers = msg.players || [];
    latestPhysics = msg.physics;

    const seenPlayers = new Set();
    for (const p of roomPlayers) {
      seenPlayers.add(p.id);
      if (!renderPlayers.has(p.id)) {
        renderPlayers.set(p.id, {
          ...p,
          y: p.y ?? GROUND_Y,
        });
      }
    }
    for (const id of Array.from(renderPlayers.keys())) {
      if (!seenPlayers.has(id)) renderPlayers.delete(id);
    }

    const seenIds = new Set();
    for (const b of latestPhysics.bodies) {
      seenIds.add(b.id);
      targetBodies.set(b.id, b);
      if (!renderBodies.has(b.id)) {
        renderBodies.set(b.id, { ...b });
      }
    }
    for (const id of Array.from(targetBodies.keys())) {
      if (!seenIds.has(id)) {
        targetBodies.delete(id);
        renderBodies.delete(id);
      }
    }

    for (const ev of latestPhysics.events || []) {
      if (
        ev.type === 'splat' ||
        ev.type === 'hit' ||
        ev.type === 'shatter' ||
        ev.type === 'snow_scatter' ||
        ev.type === 'snowman_break'
      ) {
        const count =
          ev.type === 'snowman_break' ? 42 : ev.type === 'shatter' ? 24 : ev.type === 'snow_scatter' ? 16 : 10;
        const maxSpd = ev.type === 'snowman_break' ? 7.5 : ev.type === 'shatter' ? 5.5 : 4.2;
        for (let i = 0; i < count; i++) {
          const ang = Math.random() * Math.PI * 2;
          const spd = 1.2 + Math.random() * maxSpd;
          particles.push({
            x: ev.x,
            y: ev.y,
            vx: Math.cos(ang) * spd,
            vy: Math.sin(ang) * spd - (ev.type === 'snowman_break' ? 2.6 : 1.5),
            r: 2 + Math.random() * (ev.type === 'snowman_break' ? 4.5 : 3.5),
            life: 1.0,
          });
        }
        if (ev.type === 'snowman_break') {
          playSnowSound('snowman_break');
          addToast('💥 Сніговик розсипався на 3 частинки!');
        } else if (ev.type !== 'snow_scatter') {
          playSnowSound(ev.type);
        }
      } else if (ev.type === 'snowman_complete') {
        for (let i = 0; i < 24; i++) {
          const ang = Math.random() * Math.PI * 2;
          const spd = 1 + Math.random() * 4;
          particles.push({
            x: ev.x,
            y: ev.y,
            vx: Math.cos(ang) * spd,
            vy: Math.sin(ang) * spd - 2,
            r: 2 + Math.random() * 3,
            life: 1.1,
          });
        }
        playSnowSound('complete');
        addToast(`${ev.icon || '⛄'} Складено: ${ev.title || 'Сніговик'}!`);
      } else if (ev.type === 'power_heal') {
        for (let i = 0; i < 8; i++) {
          particles.push({
            x: ev.x + (Math.random() - 0.5) * 30,
            y: ev.y + Math.random() * 20,
            vx: (Math.random() - 0.5) * 1.2,
            vy: -1.2 - Math.random() * 1.4,
            r: 2.5,
            life: 0.9,
          });
        }
      } else if (ev.type === 'power_ult') {
        for (let i = 0; i < 22; i++) {
          const ang = Math.random() * Math.PI * 2;
          const spd = 1.5 + Math.random() * 4.5;
          particles.push({
            x: ev.x,
            y: ev.y,
            vx: Math.cos(ang) * spd,
            vy: Math.sin(ang) * spd - 1.2,
            r: 2.5 + Math.random() * 3.5,
            life: 1.0,
            color: 'rgba(232, 121, 249,',
          });
        }
        addToast('☄️ Крижаний Маг запустив Ультимейт!');
      } else if (ev.type === 'power_guard') {
        guardBeams.push({
          fromX: ev.fromX,
          fromY: ev.fromY,
          toX: ev.toX,
          toY: ev.toY,
          life: 1.0,
        });
      } else if (ev.type === 'power_cast') {
        for (let i = 0; i < 6; i++) {
          particles.push({
            x: ev.x,
            y: ev.y,
            vx: (Math.random() - 0.5) * 2.5,
            vy: (Math.random() - 0.5) * 2.5,
            r: 2.2,
            life: 0.7,
          });
        }
      } else if (ev.type === 'ball_merge') {
        for (let i = 0; i < (ev.isSecret ? 30 : 16); i++) {
          const ang = Math.random() * Math.PI * 2;
          const spd = 1.2 + Math.random() * (ev.isSecret ? 5 : 3.2);
          particles.push({
            x: ev.x,
            y: ev.y,
            vx: Math.cos(ang) * spd,
            vy: Math.sin(ang) * spd - 1.5,
            r: 2.5 + Math.random() * 3.5,
            life: 1.0,
            color: ev.isSecret ? 'rgba(250, 204, 21,' : 'rgba(125, 211, 252,',
          });
        }
        playSnowSound('complete');
        addToast(
          ev.isSecret
            ? '🌟 Секрет! Дві великі кулі злилися в Екстравелику!'
            : '✨ Дві однакові кулі злилися у більшу!'
        );
      } else if (ev.type === 'place') {
        playSnowSound('place');
      }
    }

    updateRoomHud();
  }

  // ---------- HUD & DOCK CONTROLS ----------
  btnLeaveRoom.addEventListener('click', () => {
    sendWS({ type: 'leave_room' });
  });

  btnCopyLink.addEventListener('click', () => {
    if (!currentRoom) return;
    const shareUrl = `${location.origin}/?room=${currentRoom.code}`;
    navigator.clipboard?.writeText(shareUrl).then(
      () => addToast(`Посилання скопійовано: ${currentRoom.code}`),
      () => addToast(`Код кімнати: ${currentRoom.code}`)
    );
  });

  btnToggleBot.addEventListener('click', () => sendWS({ type: 'toggle_bot' }));
  btnResetLine.addEventListener('click', () => sendWS({ type: 'reset_line' }));
  btnDuelRematch.addEventListener('click', () =>
    sendWS({ type: 'reset_line', mode: currentRoom?.mode || 'duel' })
  );

  btnSound.addEventListener('click', () => {
    soundEnabled = !soundEnabled;
    btnSound.textContent = soundEnabled ? '🔊' : '🔇';
  });

  function setTool(tool) {
    activeTool = tool;
    toolBtns.forEach((b) => b.classList.toggle('active', b.dataset.tool === tool));
    subBuild.classList.toggle('hidden', tool !== 'build');
    subThrow.classList.toggle('hidden', tool !== 'throw');
    subDecor.classList.toggle('hidden', tool !== 'decor');
    isChargingThrow = false;
    if (currentRoom) {
      recipeLegend.classList.toggle('hidden', !isBattleMode(currentRoom.mode) && activeTool !== 'build');
    }
  }

  toolBtns.forEach((btn) => {
    btn.addEventListener('click', () => setTool(btn.dataset.tool));
  });

  sizeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      sizeBtns.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      selectedBallSize = Number(btn.dataset.size);
    });
  });

  decorBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      decorBtns.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      selectedDecor = btn.dataset.decor;
    });
  });

  // ---------- CANVAS INPUT & GRAVITY THROW ----------
  function getWorldWidth() {
    return currentRoom?.worldWidth || WORLD_WIDTH;
  }

  function toWorldCoords(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const scale = Math.min(rect.width / WORLD_WIDTH, rect.height / WORLD_HEIGHT);
    const drawnW = WORLD_WIDTH * scale;
    const drawnH = WORLD_HEIGHT * scale;
    const offsetX = rect.left + (rect.width - drawnW) / 2;
    const offsetY = rect.top + (rect.height - drawnH) / 2;
    return {
      x: clamp((clientX - offsetX) / scale + cameraX, 0, getWorldWidth()),
      y: clamp((clientY - offsetY) / scale, 0, WORLD_HEIGHT),
    };
  }

  function getMyPlayer() {
    return roomPlayers.find((p) => p.id === myId) || null;
  }

  function withReachCheck(res) {
    const me = renderPlayers.get(myId) || getMyPlayer();
    if (!me) return { ...res, inReach: true, reachDir: '' };
    const dx = res.x - me.x;
    const inReach = Math.abs(dx) <= BUILD_REACH_PX;
    const reachDir = dx > 0 ? '→' : '←';
    if (!inReach && res.valid) {
      return { ...res, inReach: false, reachDir, valid: false, reason: 'out_of_reach' };
    }
    return { ...res, inReach, reachDir };
  }

  function getSnappedPlaceCoords(wx, wy) {
    let px = wx;
    let py = Math.min(wy, GROUND_Y - selectedBallSize);
    const SNAP_R = 75;
    const mySize = classifySizeClient(selectedBallSize);

    // Staged Snapping Logic: Layer 1 (Base) -> Layer 2 (Torso) -> Layer 3 (Head) + equal merge
    let bestSnap = null;
    let bestDist = SNAP_R + 1;
    let isolatedHeadNearBase = false;

    for (const b of targetBodies.values()) {
      if (b.kind !== 'snowman_ball' || b.decayState === 'melting') continue;
      const targetY = b.y - b.radius - selectedBallSize;
      const dist = Math.hypot(wx - b.x, wy - targetY);
      if (dist > SNAP_R || dist >= bestDist) continue;

      // 1) Equal-size merge (S+S->M, M+M->L, L+L->Secret XL)
      if (mySize === classifySizeClient(b.radius) && mySize !== 'XL') {
        const mergedR = getMergedRadiusClient(b.radius);
        const gp = typeof b.supportId === 'number' ? targetBodies.get(b.supportId) : null;
        if (mergedR && (!gp || mergedR <= gp.radius)) {
          bestDist = dist;
          bestSnap = {
            x: b.x,
            y: gp ? gp.y - gp.radius - mergedR : GROUND_Y - mergedR,
            snappedTo: b.id,
            parentRadius: b.radius,
            parentSupportId: b.supportId,
            parentLayer: b.layer || 1,
            isMerge: true,
            mergeRadius: mergedR,
            valid: true,
            reason: '',
          };
          continue;
        }
      }

      // 2) Head isolation: Small (S) cannot snap directly onto bare Layer 1 without Torso!
      if (b.layer === 1 && !b.hasTorso && mySize === 'S') {
        isolatedHeadNearBase = true;
        continue;
      }

      // 3) Layer 2 (Torso) onto Layer 1 (Base)
      if (b.layer === 1 && !b.hasTorso) {
        const tooBig = selectedBallSize > b.radius;
        bestDist = dist;
        bestSnap = {
          x: b.x,
          y: targetY,
          snappedTo: b.id,
          parentRadius: b.radius,
          parentSupportId: b.supportId,
          parentLayer: 1,
          isMerge: false,
          valid: !tooBig,
          reason: tooBig ? 'too_big' : '',
        };
        continue;
      }

      // 4) Layer 3 (Head) onto Layer 2 (Torso)
      if (b.layer === 2 && !b.hasHead) {
        const tooBig = selectedBallSize > b.radius;
        bestDist = dist;
        bestSnap = {
          x: b.x,
          y: targetY,
          snappedTo: b.id,
          parentRadius: b.radius,
          parentSupportId: b.supportId,
          parentLayer: 2,
          isMerge: false,
          valid: !tooBig,
          reason: tooBig ? 'too_big' : '',
        };
      }
    }
    if (bestSnap) return withReachCheck(bestSnap);

    if (isolatedHeadNearBase) {
      return withReachCheck({
        x: px,
        y: py,
        snappedTo: null,
        valid: false,
        reason: 'needs_torso',
      });
    }

    // Only allow ground placement near the snow line (reject mid-air sky placement & occupied spots)
    if (wy >= GROUND_Y - selectedBallSize - 110) {
      py = GROUND_Y - selectedBallSize;
      for (const b of targetBodies.values()) {
        if (b.kind !== 'snowman_ball' || b.decayState === 'melting') continue;
        if (Math.hypot(px - b.x, py - b.y) < selectedBallSize + b.radius - 2) {
          return withReachCheck({ x: px, y: py, snappedTo: null, valid: false, reason: 'occupied' });
        }
      }
      if (latestPhysics?.snowmen) {
        for (const sm of latestPhysics.snowmen) {
          const p0 = sm.parts?.[0];
          if (p0 && Math.abs(px - p0.x) < selectedBallSize + p0.radius - 2) {
            return withReachCheck({ x: px, y: py, snappedTo: null, valid: false, reason: 'occupied' });
          }
        }
      }
      return withReachCheck({ x: px, y: py, snappedTo: null, valid: true, reason: '' });
    }
    return withReachCheck({ x: px, y: py, snappedTo: null, valid: false, reason: 'midair' });
  }

  function computeGravityThrowVelocity(sx, sy, mx, my, chargeRatio = 0) {
    // Direct forward aim (NOT a slingshot!). Aiming toward cursor launches along (dx, dy) with gravity pull.
    const dx = mx - sx;
    const dy = my - sy;
    const dist = Math.hypot(dx, dy) || 1;
    const ux = dx / dist;
    const uy = dy / dist;

    const baseSpeed = clamp(dist / 24, 7.5, 19.0) + chargeRatio * 7.5;
    const vx = ux * baseSpeed;
    const vy = uy * baseSpeed - 1.1;
    return { vx, vy };
  }

  function getThrowCooldownRemainingMs() {
    return Math.max(0, nextAllowedThrowAt - performance.now());
  }

  function getPlaceCooldownRemainingMs() {
    return Math.max(0, nextAllowedPlaceAt - performance.now());
  }

  function updateThrowCooldownUI() {
    const throwBtnSpan = document.querySelector('.tool-btn[data-tool="throw"] span');
    const buildBtnSpan = document.querySelector('.tool-btn[data-tool="build"] span');
    if (!currentRoom || !isBattleMode(currentRoom.mode)) {
      if (throwBtnSpan) throwBtnSpan.textContent = '❄️ Кидати сніжки';
      if (buildBtnSpan) buildBtnSpan.textContent = '⛄ Ліпити';
      subThrow.innerHTML =
        '<span class="sub-label">Наведи курсор туди, куди кидаєш (утримай ЛКМ для сильнішого кидка).</span>';
      return;
    }

    const remPlaceMs = getPlaceCooldownRemainingMs();
    if (buildBtnSpan) {
      buildBtnSpan.textContent =
        remPlaceMs > 0 ? `⏳ Ліпити (${Math.ceil(remPlaceMs / 1000)}с)` : '⛄ Ліпити';
    }

    const remMs = getThrowCooldownRemainingMs();
    if (remMs > 0) {
      const secs = Math.ceil(remMs / 1000);
      if (throwBtnSpan) throwBtnSpan.textContent = `⏳ Сніжка (${secs}с)`;
      subThrow.innerHTML = `<span class="sub-label">Перезарядка сніжки в бою: <strong>${(remMs / 1000).toFixed(1)} с</strong> (раз на 10 с)</span>`;
    } else {
      if (throwBtnSpan) throwBtnSpan.textContent = '❄️ Кинути сніжку';
      subThrow.innerHTML =
        '<span class="sub-label">Сніжка готова! (У бою — 1 кидок раз на 10 секунд).</span>';
    }
  }

  function performGravityThrow(mx, my, chargeRatio = 0) {
    const remMs = getThrowCooldownRemainingMs();
    if (remMs > 0) {
      addToast(`⏳ Сніжка перезаряджається (${Math.ceil(remMs / 1000)} с)`);
      return;
    }

    const me = renderPlayers.get(myId) || getMyPlayer();
    if (!me) return;
    const facing = mx >= me.x ? 1 : -1;
    const sx = me.x + facing * 20;
    const sy = (me.y ?? GROUND_Y) - (me.crouching ? 28 : 40);
    const { vx, vy } = computeGravityThrowVelocity(sx, sy, mx, my, chargeRatio);
    if (currentRoom && isBattleMode(currentRoom.mode)) {
      nextAllowedThrowAt = performance.now() + 10000;
    }
    sendWS({
      type: 'throw_snowball',
      vx,
      vy,
      radius: 10 + Math.round(chargeRatio * 4),
    });
    playSnowSound('throw');
  }

  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  canvas.addEventListener('mousemove', (e) => {
    const pt = toWorldCoords(e.clientX, e.clientY);
    mouse.x = pt.x;
    mouse.y = pt.y;
    mouse.inside = true;
  });

  canvas.addEventListener('mouseleave', () => {
    mouse.inside = false;
    isChargingThrow = false;
  });

  canvas.addEventListener('mousedown', (e) => {
    if (!currentRoom) return;
    if (document.activeElement && document.activeElement !== document.body) {
      document.activeElement.blur();
    }
    const pt = toWorldCoords(e.clientX, e.clientY);
    mouse.x = pt.x;
    mouse.y = pt.y;

    // Right click always does an instant gravity throw!
    if (e.button === 2) {
      performGravityThrow(pt.x, pt.y, 0.25);
      return;
    }

    if (e.button !== 0) return;

    if (activeTool === 'throw') {
      if (getThrowCooldownRemainingMs() > 0) {
        addToast(`⏳ Сніжка перезаряджається (${Math.ceil(getThrowCooldownRemainingMs() / 1000)} с)`);
        return;
      }
      isChargingThrow = true;
      chargeStartAt = performance.now();
      return;
    }

    if (activeTool === 'build') {
      const remPlaceMs = getPlaceCooldownRemainingMs();
      if (remPlaceMs > 0) {
        addToast(`⏳ Зачекай ${(remPlaceMs / 1000).toFixed(1)} с перед наступною кулею`);
        return;
      }
      const snapped = getSnappedPlaceCoords(pt.x, pt.y);
      if (!snapped.valid) {
        addToast(
          snapped.reason === 'out_of_reach'
            ? `🚶 Підійди ближче (${snapped.reachDir}), щоб поставити кулю тут!`
            : snapped.reason === 'occupied'
            ? 'Це місце вже зайняте — відійди вбік або став зверху!'
            : snapped.reason === 'too_big'
            ? 'Потрібна куля не більша за нижню!'
            : snapped.reason === 'needs_torso'
            ? 'Голова кріпиться лише на Тулуб (поставте спочатку Середню кулю)!'
            : 'Став кулю на снігову лінію або зверху на іншу кулю!'
        );
        return;
      }
      nextAllowedPlaceAt = performance.now() + (isBattleMode(currentRoom.mode) ? 2500 : 450);
      sendWS({
        type: 'place_ball',
        x: snapped.x,
        y: snapped.y,
        radius: selectedBallSize,
      });
      return;
    }

    if (activeTool === 'decor') {
      let clickedPartId = null;
      let bestDist = Infinity;
      for (const b of renderBodies.values()) {
        if (b.kind !== 'snowman_ball' || b.decayState === 'melting') continue;
        const d = Math.hypot(pt.x - b.x, pt.y - b.y);
        if (d <= b.radius + 10 && d < bestDist) {
          bestDist = d;
          clickedPartId = b.id;
        }
      }
      if (latestPhysics?.snowmen) {
        for (const sm of latestPhysics.snowmen) {
          for (const part of sm.parts || []) {
            const d = Math.hypot(pt.x - part.x, pt.y - part.y);
            if (d <= part.radius + 10 && d < bestDist) {
              bestDist = d;
              clickedPartId = part.id;
            }
          }
        }
      }
      if (clickedPartId) {
        sendWS({
          type: 'decorate_ball',
          entityId: clickedPartId,
          decor: selectedDecor,
        });
      }
    }
  });

  window.addEventListener('mouseup', (e) => {
    if (e.button === 0 && isChargingThrow && currentRoom) {
      const heldMs = performance.now() - chargeStartAt;
      const chargeRatio = clamp(heldMs / 750, 0, 1);
      isChargingThrow = false;
      performGravityThrow(mouse.x, mouse.y, chargeRatio);
    }
  });

  function sendMoveInput(jumpTriggered = false) {
    if (!currentRoom) return;
    const dir = (keys.right ? 1 : 0) - (keys.left ? 1 : 0);
    const crouch = Boolean(keys.down);
    if (
      jumpTriggered ||
      dir !== lastMovePayload.dir ||
      crouch !== lastMovePayload.crouch
    ) {
      lastMovePayload = { dir, crouch };
      sendWS({
        type: 'move_input',
        dir,
        jump: jumpTriggered,
        crouch,
        tool: activeTool,
      });
    }
  }

  window.addEventListener('keydown', (e) => {
    if (!currentRoom) return;
    if (document.activeElement?.tagName === 'INPUT') return;

    const code = e.code;
    if (code === 'ArrowLeft' || code === 'KeyA') {
      e.preventDefault();
      keys.left = true;
      sendMoveInput(false);
    } else if (code === 'ArrowRight' || code === 'KeyD') {
      e.preventDefault();
      keys.right = true;
      sendMoveInput(false);
    } else if (code === 'ArrowUp' || code === 'KeyW' || code === 'Space') {
      e.preventDefault();
      const firstPress = !keys.up;
      keys.up = true;
      if (firstPress) sendMoveInput(true);
    } else if (code === 'ArrowDown' || code === 'KeyS') {
      e.preventDefault();
      keys.down = true;
      sendMoveInput(false);
    } else if (code === 'Digit1' || e.key === '1') {
      setTool('build');
    } else if (code === 'Digit2' || e.key === '2') {
      setTool('throw');
    } else if (code === 'Digit3' || e.key === '3') {
      setTool('decor');
    }
  });

  window.addEventListener('keyup', (e) => {
    const code = e.code;
    if (code === 'ArrowLeft' || code === 'KeyA') {
      keys.left = false;
      sendMoveInput(false);
    } else if (code === 'ArrowRight' || code === 'KeyD') {
      keys.right = false;
      sendMoveInput(false);
    } else if (code === 'ArrowUp' || code === 'KeyW' || code === 'Space') {
      keys.up = false;
    } else if (code === 'ArrowDown' || code === 'KeyS') {
      keys.down = false;
      sendMoveInput(false);
    }
  });

  window.addEventListener('blur', () => {
    keys.left = false;
    keys.right = false;
    keys.up = false;
    keys.down = false;
    sendMoveInput(false);
  });

  // ---------- RENDER LOOP ----------
  function updateMovementInput() {
    // Kept for periodic sync if needed; primary input is sent immediately on keydown/keyup
  }

  function drawSnowmanDecor(b) {
    const r = b.radius;
    const decor = b.decor || [];
    ctx.save();
    ctx.translate(b.x, b.y);
    ctx.rotate(b.angle || 0);

    if (decor.includes('scarf')) {
      ctx.fillStyle = '#ef4444';
      ctx.beginPath();
      ctx.roundRect(-r * 0.85, r * 0.55, r * 1.7, r * 0.28, 6);
      ctx.fill();
      ctx.beginPath();
      ctx.roundRect(r * 0.25, r * 0.65, r * 0.28, r * 0.65, 5);
      ctx.fill();
    }

    if (decor.includes('buttons')) {
      ctx.fillStyle = '#1e293b';
      [-0.32, 0.05, 0.42].forEach((oy) => {
        ctx.beginPath();
        ctx.arc(0, r * oy, Math.max(2.2, r * 0.1), 0, Math.PI * 2);
        ctx.fill();
      });
    }

    if (decor.includes('eyes')) {
      ctx.fillStyle = '#0f172a';
      ctx.beginPath();
      ctx.arc(-r * 0.3, -r * 0.22, Math.max(2, r * 0.11), 0, Math.PI * 2);
      ctx.arc(r * 0.3, -r * 0.22, Math.max(2, r * 0.11), 0, Math.PI * 2);
      ctx.fill();
    }

    if (decor.includes('carrot')) {
      ctx.fillStyle = '#f97316';
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.05);
      ctx.lineTo(r * 0.72, r * 0.08);
      ctx.lineTo(0, r * 0.18);
      ctx.closePath();
      ctx.fill();
    }

    if (decor.includes('hat')) {
      ctx.fillStyle = '#0f172a';
      ctx.beginPath();
      ctx.roundRect(-r * 0.95, -r * 1.02, r * 1.9, r * 0.22, 4);
      ctx.fill();
      ctx.beginPath();
      ctx.roundRect(-r * 0.58, -r * 1.72, r * 1.16, r * 0.76, 4);
      ctx.fill();
      ctx.fillStyle = '#ef4444';
      ctx.fillRect(-r * 0.58, -r * 1.15, r * 1.16, r * 0.12);
    }

    if (decor.includes('bucket')) {
      ctx.fillStyle = '#64748b';
      ctx.beginPath();
      ctx.moveTo(-r * 0.62, -r * 0.88);
      ctx.lineTo(-r * 0.48, -r * 1.56);
      ctx.lineTo(r * 0.48, -r * 1.56);
      ctx.lineTo(r * 0.62, -r * 0.88);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    ctx.restore();
  }

  function drawPlayer(targetP, now) {
    const isMe = targetP.id === myId;
    let rp = renderPlayers.get(targetP.id);
    if (!rp) {
      rp = { ...targetP, y: targetP.y ?? GROUND_Y };
      renderPlayers.set(targetP.id, rp);
    }

    const targetY = targetP.y ?? GROUND_Y;
    rp.x += (targetP.x - rp.x) * 0.45;
    rp.y += (targetY - rp.y) * 0.5;
    rp.facing = targetP.facing;
    rp.crouching = targetP.crouching;
    rp.isMoving = targetP.isMoving;

    const x = rp.x;
    const y = rp.y;
    const heightAboveGround = Math.max(0, GROUND_Y - y);
    const crouchOffset = rp.crouching ? 8 : 0;
    const walkStride = rp.isMoving && heightAboveGround < 3 ? Math.sin(now * 0.02) * 5.5 : 0;
    const walkBob = rp.isMoving && heightAboveGround < 3 ? Math.abs(Math.cos(now * 0.02)) * 2.5 : 0;

    // Shadow on the snow line shrinks gently while jumping
    ctx.save();
    ctx.translate(x, GROUND_Y);
    const shadowScale = clamp(1 - heightAboveGround / 180, 0.45, 1);
    ctx.fillStyle = `rgba(15, 23, 42, ${(0.35 * shadowScale).toFixed(2)})`;
    ctx.beginPath();
    ctx.ellipse(0, 2, 16 * shadowScale, 4 * shadowScale, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.translate(x, y - walkBob);

    // Legs with walking stride
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-5, -11 + crouchOffset * 0.5);
    ctx.lineTo(-6 + walkStride, -2);
    ctx.moveTo(5, -11 + crouchOffset * 0.5);
    ctx.lineTo(6 - walkStride, -2);
    ctx.stroke();

    // Coat / torso
    ctx.fillStyle = targetP.isBot ? '#475569' : '#1e293b';
    ctx.beginPath();
    ctx.roundRect(-12, -38 + crouchOffset, 24, 28 - crouchOffset * 0.5, 9);
    ctx.fill();

    // Scarf
    ctx.fillStyle = targetP.color || '#38bdf8';
    ctx.beginPath();
    ctx.roundRect(-13, -40 + crouchOffset, 26, 7, 4);
    ctx.fill();
    ctx.beginPath();
    ctx.roundRect(-rp.facing * 6 - 3, -36 + crouchOffset, 6, 13, 3);
    ctx.fill();

    // Head
    ctx.fillStyle = '#fde68a';
    ctx.beginPath();
    ctx.arc(0, -49 + crouchOffset, 10, 0, Math.PI * 2);
    ctx.fill();

    // Winter beanie
    ctx.fillStyle = targetP.color || '#38bdf8';
    ctx.beginPath();
    ctx.arc(0, -52 + crouchOffset, 10.5, Math.PI, 0);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(0, -64 + crouchOffset, 3.5, 0, Math.PI * 2);
    ctx.fill();

    // Eye facing direction
    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.arc(rp.facing * 4, -49 + crouchOffset, 1.7, 0, Math.PI * 2);
    ctx.fill();

    // Nameplate
    ctx.font = '600 12px Segoe UI, sans-serif';
    ctx.textAlign = 'center';
    const label = isMe ? `${targetP.name} • ти` : targetP.name;
    const tw = ctx.measureText(label).width;
    ctx.fillStyle = 'rgba(9, 19, 36, 0.7)';
    ctx.beginPath();
    ctx.roundRect(-tw / 2 - 7, -86 + crouchOffset, tw + 14, 18, 8);
    ctx.fill();
    ctx.fillStyle = isMe ? '#7dd3fc' : '#e2e8f0';
    ctx.fillText(label, 0, -73 + crouchOffset);

    ctx.restore();
  }

  function renderGame(now) {
    const worldW = getWorldWidth();
    const meRender = renderPlayers.get(myId) || getMyPlayer();
    if (worldW > WORLD_WIDTH && meRender) {
      const targetCam = clamp(meRender.x - WORLD_WIDTH / 2, 0, worldW - WORLD_WIDTH);
      cameraX += (targetCam - cameraX) * 0.14;
    } else {
      cameraX = 0;
    }

    // 1. Sky backdrop (screen space)
    const skyGrad = ctx.createLinearGradient(0, 0, 0, WORLD_HEIGHT);
    skyGrad.addColorStop(0, '#081121');
    skyGrad.addColorStop(0.55, '#13284a');
    skyGrad.addColorStop(0.84, '#244775');
    skyGrad.addColorStop(1, '#cde4f7');
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);

    // Stars
    for (const s of stars) {
      const alpha = 0.4 + 0.5 * Math.sin(now * 0.002 + s.twinkle);
      ctx.fillStyle = `rgba(224, 242, 254, ${alpha.toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Moon
    ctx.save();
    ctx.fillStyle = 'rgba(248, 250, 252, 0.92)';
    ctx.shadowColor = 'rgba(186, 230, 253, 0.5)';
    ctx.shadowBlur = 24;
    ctx.beginPath();
    ctx.arc(1210, 115, 36, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Begin World-space camera transform
    ctx.save();
    ctx.translate(-cameraX, 0);

    // Distant pine silhouettes
    ctx.fillStyle = 'rgba(13, 28, 51, 0.55)';
    for (let px = 40; px < worldW; px += 95) {
      const h = 38 + ((px * 17) % 36);
      ctx.beginPath();
      ctx.moveTo(px, GROUND_Y);
      ctx.lineTo(px + 18, GROUND_Y - h);
      ctx.lineTo(px + 36, GROUND_Y);
      ctx.closePath();
      ctx.fill();
    }

    // Mode markers on the line
    if (currentRoom?.mode === 'coop') {
      ctx.save();
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.35)';
      ctx.setLineDash([6, 6]);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(worldW / 2, GROUND_Y);
      ctx.lineTo(worldW / 2, GROUND_Y - 210);
      ctx.stroke();
      ctx.fillStyle = 'rgba(186, 230, 253, 0.6)';
      ctx.font = '600 12px Segoe UI, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Ціль: 200 px', worldW / 2, GROUND_Y - 218);
      ctx.restore();
    } else if (isBattleMode(currentRoom?.mode)) {
      ctx.save();
      ctx.strokeStyle = 'rgba(248, 250, 252, 0.45)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(worldW / 2, GROUND_Y);
      ctx.lineTo(worldW / 2, GROUND_Y - 56);
      ctx.stroke();
      ctx.fillStyle = '#fbbf24';
      ctx.beginPath();
      ctx.moveTo(worldW / 2, GROUND_Y - 56);
      ctx.lineTo(worldW / 2 + 22, GROUND_Y - 48);
      ctx.lineTo(worldW / 2, GROUND_Y - 40);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // THE SNOW LINE (horizon surface)
    const groundGrad = ctx.createLinearGradient(0, GROUND_Y, 0, WORLD_HEIGHT);
    groundGrad.addColorStop(0, '#f0f9ff');
    groundGrad.addColorStop(0.25, '#dbeafe');
    groundGrad.addColorStop(1, '#93c5fd');
    ctx.fillStyle = groundGrad;
    ctx.fillRect(0, GROUND_Y, worldW, WORLD_HEIGHT - GROUND_Y);

    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(0, GROUND_Y);
    ctx.lineTo(worldW, GROUND_Y);
    ctx.stroke();

    // 1b. Draw melting puddle artifacts on the snow surface
    if (latestPhysics?.puddles) {
      for (const pd of latestPhysics.puddles) {
        ctx.save();
        ctx.globalAlpha = clamp(pd.opacity ?? 0.6, 0, 0.7);
        ctx.fillStyle = '#7dd3fc';
        ctx.beginPath();
        ctx.ellipse(pd.x, pd.y + 3, pd.width * 0.5, 4.5, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#bae6fd';
        ctx.beginPath();
        ctx.ellipse(pd.x - pd.width * 0.08, pd.y + 2, pd.width * 0.28, 2.2, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    // 2. Interpolate & draw loose Matter.js bodies (loose balls & flying projectiles)
    for (const [id, target] of targetBodies.entries()) {
      const curr = renderBodies.get(id);
      if (!curr) continue;
      curr.x += (target.x - curr.x) * 0.42;
      curr.y += (target.y - curr.y) * 0.42;
      curr.vx = target.vx || 0;
      curr.vy = target.vy || 0;
      curr.projType = target.projType || 'normal';
      curr.angle = target.angle;
      curr.hp = target.hp;
      curr.maxHp = target.maxHp;
      curr.scale = curr.scale === undefined ? (target.scale ?? 1) : curr.scale + ((target.scale ?? 1) - curr.scale) * 0.45;
      curr.decayState = target.decayState || 'active';
      curr.layer = target.layer || 1;
      curr.supportId = target.supportId;
      curr.decor = target.decor;

      if (curr.kind === 'snowman_ball') {
        const drawR = Math.max(0.5, curr.radius * (curr.scale ?? 1));
        const meltAlpha = curr.decayState === 'melting' ? clamp(curr.scale * 1.15, 0.15, 1) : 1;
        // Anchor melting ball visually to snow line bottom so it shrinks down onto the puddle
        const drawY =
          curr.decayState === 'melting'
            ? curr.y + (curr.radius - drawR)
            : curr.y;

        const grad = ctx.createRadialGradient(
          curr.x - drawR * 0.3,
          drawY - drawR * 0.3,
          drawR * 0.15,
          curr.x,
          drawY,
          drawR
        );
        grad.addColorStop(0, '#ffffff');
        grad.addColorStop(0.75, '#e2e8f0');
        grad.addColorStop(1, '#cbd5e1');

        ctx.save();
        ctx.globalAlpha = meltAlpha;
        if (curr.radius >= 48) {
          ctx.shadowColor = 'rgba(250, 204, 21, 0.52)';
          ctx.shadowBlur = 16;
        }
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(curr.x, drawY, drawR, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;

        if (curr.radius >= 48) {
          ctx.strokeStyle = 'rgba(250, 204, 21, 0.85)';
          ctx.lineWidth = 2.6;
          ctx.stroke();
        } else if (curr.team === 'left' || curr.team === 'right') {
          ctx.strokeStyle = curr.team === 'left' ? 'rgba(56, 189, 248, 0.75)' : 'rgba(251, 113, 133, 0.75)';
          ctx.lineWidth = 2;
          ctx.stroke();
        } else {
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.5)';
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }

        if (curr.decayState !== 'melting' && curr.maxHp && curr.hp < curr.maxHp * 0.72) {
          ctx.strokeStyle = 'rgba(100, 116, 139, 0.58)';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(curr.x - drawR * 0.4, drawY - drawR * 0.2);
          ctx.lineTo(curr.x, drawY + drawR * 0.1);
          ctx.lineTo(curr.x + drawR * 0.3, drawY - drawR * 0.1);
          ctx.stroke();
        }
        ctx.restore();

        if (curr.scale > 0.45) {
          drawSnowmanDecor({ ...curr, y: drawY, radius: drawR });
        }
      } else if (curr.kind === 'snowball') {
        const pt = curr.projType || 'normal';
        ctx.save();
        if (pt === 'boulder') {
          // Warrior's heavy faceted ice boulder
          ctx.translate(curr.x, curr.y);
          ctx.rotate(curr.angle || 0);
          ctx.fillStyle = '#e0f2fe';
          ctx.strokeStyle = '#38bdf8';
          ctx.lineWidth = 2.4;
          ctx.shadowColor = 'rgba(56, 189, 248, 0.75)';
          ctx.shadowBlur = 10;
          ctx.beginPath();
          const sides = 7;
          for (let i = 0; i < sides; i++) {
            const a = (i / sides) * Math.PI * 2;
            const rad = curr.radius * (i % 2 === 0 ? 1.04 : 0.88);
            if (i === 0) ctx.moveTo(Math.cos(a) * rad, Math.sin(a) * rad);
            else ctx.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
          }
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        } else if (pt === 'dart') {
          // Scout's fast pointed ice dart oriented along velocity
          const ang = Math.atan2(curr.vy || 0, curr.vx || 1);
          ctx.translate(curr.x, curr.y);
          ctx.rotate(ang);
          ctx.fillStyle = '#fef08a';
          ctx.strokeStyle = '#f59e0b';
          ctx.lineWidth = 1.6;
          ctx.shadowColor = 'rgba(251, 191, 36, 0.7)';
          ctx.shadowBlur = 8;
          ctx.beginPath();
          ctx.moveTo(curr.radius * 1.65, 0);
          ctx.lineTo(-curr.radius * 1.1, -curr.radius * 0.68);
          ctx.lineTo(-curr.radius * 0.65, 0);
          ctx.lineTo(-curr.radius * 1.1, curr.radius * 0.68);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        } else if (pt === 'orb') {
          // Mage's arcane violet snow orb
          ctx.fillStyle = '#ddd6fe';
          ctx.strokeStyle = '#8b5cf6';
          ctx.lineWidth = 2;
          ctx.shadowColor = 'rgba(167, 139, 250, 0.85)';
          ctx.shadowBlur = 12;
          ctx.beginPath();
          ctx.arc(curr.x, curr.y, curr.radius, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        } else if (pt === 'meteor') {
          // Mage's Ultimate Ice Meteor
          const grad = ctx.createRadialGradient(curr.x, curr.y, 2, curr.x, curr.y, curr.radius);
          grad.addColorStop(0, '#fdf4ff');
          grad.addColorStop(0.55, '#e879f9');
          grad.addColorStop(1, '#7e22ce');
          ctx.fillStyle = grad;
          ctx.shadowColor = 'rgba(232, 121, 249, 0.95)';
          ctx.shadowBlur = 18;
          ctx.beginPath();
          ctx.arc(curr.x, curr.y, curr.radius, 0, Math.PI * 2);
          ctx.fill();
          if (Math.random() < 0.7) {
            particles.push({
              x: curr.x + (Math.random() - 0.5) * 8,
              y: curr.y + (Math.random() - 0.5) * 8,
              vx: -(curr.vx || 0) * 0.15 + (Math.random() - 0.5),
              vy: -(curr.vy || 0) * 0.15 + (Math.random() - 0.5),
              r: 3 + Math.random() * 2.5,
              life: 0.7,
              color: 'rgba(232, 121, 249,',
            });
          }
        } else {
          ctx.fillStyle = '#ffffff';
          ctx.shadowColor = 'rgba(186, 230, 253, 0.7)';
          ctx.shadowBlur = 8;
          ctx.beginPath();
          ctx.arc(curr.x, curr.y, curr.radius, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
    }

    // 2b. Draw unified SnowmanEntity prefabs (3 parts + class badge + shared HP bar)
    if (latestPhysics?.snowmen) {
      for (const sm of latestPhysics.snowmen) {
        const smParts = sm.parts || [];
        if (!smParts.length) continue;

        let topY = Infinity;
        let avgX = 0;
        for (const part of smParts) {
          avgX += part.x;
          if (part.y - part.radius < topY) topY = part.y - part.radius;

          const grad = ctx.createRadialGradient(
            part.x - part.radius * 0.3,
            part.y - part.radius * 0.3,
            part.radius * 0.15,
            part.x,
            part.y,
            part.radius
          );
          grad.addColorStop(0, '#ffffff');
          grad.addColorStop(0.75, '#e2e8f0');
          grad.addColorStop(1, '#cbd5e1');

          ctx.save();
          ctx.shadowColor =
            part.radius >= 48
              ? 'rgba(250, 204, 21, 0.52)'
              : sm.team === 'right'
              ? 'rgba(251, 113, 133, 0.35)'
              : 'rgba(125, 211, 252, 0.38)';
          ctx.shadowBlur = 14;
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(part.x, part.y, part.radius, 0, Math.PI * 2);
          ctx.fill();
          ctx.shadowBlur = 0;

          if (part.radius >= 48) {
            ctx.strokeStyle = 'rgba(250, 204, 21, 0.85)';
            ctx.lineWidth = 2.6;
          } else if (sm.team === 'left' || sm.team === 'right') {
            ctx.strokeStyle = sm.team === 'left' ? 'rgba(56, 189, 248, 0.8)' : 'rgba(251, 113, 133, 0.8)';
            ctx.lineWidth = 2.4;
          } else {
            ctx.strokeStyle = 'rgba(186, 230, 253, 0.9)';
            ctx.lineWidth = 2;
          }
          ctx.stroke();

          if (sm.maxHp && sm.hp < sm.maxHp * 0.72) {
            ctx.strokeStyle = 'rgba(100, 116, 139, 0.58)';
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.moveTo(part.x - part.radius * 0.4, part.y - part.radius * 0.2);
            ctx.lineTo(part.x, part.y + part.radius * 0.1);
            ctx.lineTo(part.x + part.radius * 0.3, part.y - part.radius * 0.1);
            ctx.stroke();
          }
          ctx.restore();

          drawSnowmanDecor({ x: part.x, y: part.y, radius: part.radius, angle: 0, decor: part.decor });
        }
        avgX /= smParts.length;

        ctx.save();
        const badgeText = `${sm.icon || '⛄'} ${sm.title || 'Сніговик'}`;
        ctx.font = '700 11px Segoe UI, sans-serif';
        ctx.textAlign = 'center';
        const bw = ctx.measureText(badgeText).width + 14;
        const badgeY = topY - 46;
        ctx.fillStyle = 'rgba(9, 19, 36, 0.78)';
        ctx.beginPath();
        ctx.roundRect(avgX - bw / 2, badgeY, bw, 18, 9);
        ctx.fill();
        ctx.strokeStyle = sm.color || '#7dd3fc';
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.fillStyle = sm.color || '#e0f2fe';
        ctx.fillText(badgeText, avgX, badgeY + 13);

        if (sm.hp < sm.maxHp) {
          const ratio = clamp(sm.hp / sm.maxHp, 0, 1);
          ctx.fillStyle = 'rgba(9, 19, 36, 0.75)';
          ctx.beginPath();
          ctx.roundRect(avgX - 28, topY - 24, 56, 7, 4);
          ctx.fill();
          ctx.fillStyle = ratio > 0.4 ? (sm.color || '#38bdf8') : '#fb7185';
          ctx.beginPath();
          ctx.roundRect(avgX - 27, topY - 23, 54 * ratio, 5, 3);
          ctx.fill();
        }
        ctx.restore();
      }
    }

    // 3. Draw players on the snow line
    for (const p of roomPlayers) {
      drawPlayer(p, now);
    }

    // 4. Tool previews (build ghost OR Matter.js gravity throw arc)
    if (mouse.inside && currentRoom) {
      if (activeTool === 'build') {
        const meBuild = renderPlayers.get(myId) || getMyPlayer();
        if (meBuild) {
          // Draw subtle build reach boundary brackets on the snow line
          const leftBound = Math.max(20, meBuild.x - BUILD_REACH_PX);
          const rightBound = Math.min(worldW - 20, meBuild.x + BUILD_REACH_PX);
          ctx.save();
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
          ctx.lineWidth = 2;
          ctx.setLineDash([4, 4]);
          ctx.beginPath();
          ctx.moveTo(leftBound, GROUND_Y + 2);
          ctx.lineTo(rightBound, GROUND_Y + 2);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.beginPath();
          ctx.moveTo(leftBound, GROUND_Y - 12);
          ctx.lineTo(leftBound, GROUND_Y + 8);
          ctx.moveTo(rightBound, GROUND_Y - 12);
          ctx.lineTo(rightBound, GROUND_Y + 8);
          ctx.stroke();
          ctx.restore();
        }

        const snapped = getSnappedPlaceCoords(mouse.x, mouse.y);
        const remPlaceCd = getPlaceCooldownRemainingMs();
        const isInvalid = !snapped.valid;
        const previewR = snapped.isMerge ? snapped.mergeRadius : selectedBallSize;
        ctx.save();
        ctx.fillStyle = isInvalid
          ? 'rgba(251, 113, 133, 0.32)'
          : remPlaceCd > 0
          ? 'rgba(148, 163, 184, 0.25)'
          : snapped.isMerge
          ? 'rgba(250, 204, 21, 0.35)'
          : snapped.snappedTo
          ? 'rgba(125, 211, 252, 0.45)'
          : 'rgba(255, 255, 255, 0.35)';
        ctx.strokeStyle = isInvalid
          ? '#fb7185'
          : remPlaceCd > 0
          ? '#94a3b8'
          : snapped.isMerge
          ? '#facc15'
          : snapped.snappedTo
          ? '#38bdf8'
          : 'rgba(255, 255, 255, 0.75)';
        ctx.setLineDash([5, 4]);
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(snapped.x, snapped.y, previewR, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        let label = '';
        if (snapped.reason === 'out_of_reach') {
          label = `Підійди ближче! ${snapped.reachDir}`;
        } else if (snapped.reason === 'occupied') {
          label = 'Місце зайняте!';
        } else if (remPlaceCd > 0) {
          label = `⏳ ${(remPlaceCd / 1000).toFixed(1)}с`;
        } else if (snapped.reason === 'too_big') {
          label = 'Менша куля потрібна!';
        } else if (snapped.reason === 'needs_torso') {
          label = 'Спочатку постав Тулуб!';
        } else if (snapped.reason === 'midair') {
          label = 'На лінію або на кулю!';
        } else if (snapped.isMerge) {
          label =
            previewR >= 48
              ? '🌟 Злиття → Екстравелика!'
              : previewR === 38
              ? '✨ Злиття → Велика!'
              : '✨ Злиття → Середня!';
        } else if (snapped.snappedTo) {
          if (snapped.parentSupportId === 'ground') {
            label = '2/3';
          } else if (typeof snapped.parentSupportId === 'number') {
            const baseBall = targetBodies.get(snapped.parentSupportId);
            if (baseBall && baseBall.supportId === 'ground') {
              label = `3/3 ${previewClassLabel(baseBall.radius, snapped.parentRadius, selectedBallSize)}`;
            } else {
              label = '3/3 ⛄';
            }
          }
        }
        if (label) {
          ctx.font = '700 12px Segoe UI, sans-serif';
          ctx.textAlign = 'center';
          ctx.fillStyle = isInvalid
            ? '#fecdd3'
            : remPlaceCd > 0
            ? '#fde68a'
            : snapped.isMerge
            ? '#fef08a'
            : '#bae6fd';
          ctx.fillText(label, snapped.x, snapped.y - previewR - 10);
        }
        ctx.restore();
      } else if (activeTool === 'throw') {
        const me = renderPlayers.get(myId) || getMyPlayer();
        if (me) {
          const facing = mouse.x >= me.x ? 1 : -1;
          const sx = me.x + facing * 20;
          const sy = (me.y ?? GROUND_Y) - (me.crouching ? 28 : 40);
          const chargeRatio = isChargingThrow
            ? clamp((performance.now() - chargeStartAt) / 750, 0, 1)
            : 0;
          const { vx, vy } = computeGravityThrowVelocity(sx, sy, mouse.x, mouse.y, chargeRatio);
          const pts = predictMatterTrajectory(sx, sy, vx, vy, 38);

          const remCd = getThrowCooldownRemainingMs();
          ctx.save();
          for (let i = 0; i < pts.length; i++) {
            const alpha = Math.max(0.15, 1 - i / pts.length) * (remCd > 0 ? 0.35 : 1);
            ctx.fillStyle = remCd > 0
              ? `rgba(148, 163, 184, ${alpha})`
              : isChargingThrow
              ? `rgba(251, 191, 36, ${alpha})`
              : `rgba(186, 230, 253, ${alpha})`;
            ctx.beginPath();
            ctx.arc(pts[i].x, pts[i].y, 3.2 - i * 0.08, 0, Math.PI * 2);
            ctx.fill();
          }

          if (remCd > 0) {
            ctx.font = '700 12px Segoe UI, sans-serif';
            ctx.textAlign = 'center';
            ctx.fillStyle = '#fde68a';
            ctx.fillText(`⏳ ${(remCd / 1000).toFixed(1)}с`, mouse.x, mouse.y - 14);
          } else if (isChargingThrow) {
            ctx.strokeStyle = '#fbbf24';
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.arc(mouse.x, mouse.y, 16, -Math.PI / 2, -Math.PI / 2 + chargeRatio * Math.PI * 2);
            ctx.stroke();
          }
          ctx.restore();
        }
      }
    }

    // 5. Titan guard beams, snow particles & falling ambient snow
    for (let i = guardBeams.length - 1; i >= 0; i--) {
      const gb = guardBeams[i];
      gb.life -= 0.05;
      if (gb.life <= 0) {
        guardBeams.splice(i, 1);
        continue;
      }
      ctx.save();
      ctx.strokeStyle = `rgba(34, 211, 238, ${gb.life.toFixed(2)})`;
      ctx.lineWidth = 4 * gb.life;
      ctx.setLineDash([8, 6]);
      ctx.beginPath();
      ctx.moveTo(gb.fromX, gb.fromY);
      ctx.quadraticCurveTo(
        (gb.fromX + gb.toX) / 2,
        Math.min(gb.fromY, gb.toY) - 50,
        gb.toX,
        gb.toY
      );
      ctx.stroke();
      ctx.restore();
    }

    for (let i = particles.length - 1; i >= 0; i--) {
      const pt = particles[i];
      pt.x += pt.vx;
      pt.y += pt.vy;
      pt.vy += 0.14;
      pt.life -= 0.032;
      if (pt.life <= 0) {
        particles.splice(i, 1);
        continue;
      }
      ctx.fillStyle = `${pt.color || 'rgba(255, 255, 255,'} ${pt.life.toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // End world-space camera transform
    ctx.restore();

    // Minimap strip for wide 25/50-player lines
    if (worldW > WORLD_WIDTH) {
      const mmW = 260;
      const mmH = 22;
      const mmX = WORLD_WIDTH - mmW - 14;
      const mmY = 12;
      ctx.save();
      ctx.fillStyle = 'rgba(9, 19, 36, 0.72)';
      ctx.strokeStyle = 'rgba(186, 230, 253, 0.25)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(mmX, mmY, mmW, mmH, 8);
      ctx.fill();
      ctx.stroke();

      // Center line divider
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
      ctx.beginPath();
      ctx.moveTo(mmX + mmW / 2, mmY + 3);
      ctx.lineTo(mmX + mmW / 2, mmY + mmH - 3);
      ctx.stroke();

      // Snowmen dots
      if (latestPhysics?.snowmen) {
        for (const sm of latestPhysics.snowmen) {
          const p0 = sm.parts?.[0];
          if (!p0) continue;
          const dx = mmX + (p0.x / worldW) * mmW;
          ctx.fillStyle = sm.team === 'right' ? '#fb7185' : '#38bdf8';
          ctx.beginPath();
          ctx.arc(dx, mmY + mmH / 2, 3.2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      // Player dots
      for (const p of roomPlayers) {
        const px = mmX + (p.x / worldW) * mmW;
        ctx.fillStyle = p.id === myId ? '#fde047' : '#e2e8f0';
        ctx.fillRect(px - 1, mmY + mmH - 6, 2, 4);
      }
      // Camera viewport frame
      const vx = mmX + (cameraX / worldW) * mmW;
      const vw = (WORLD_WIDTH / worldW) * mmW;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.8)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(vx, mmY + 1, vw, mmH - 2);
      ctx.restore();
    }

    ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
    for (const f of snowflakes) {
      f.y += f.vy;
      f.x += f.vx + Math.sin(now * 0.001 + f.phase) * 0.25;
      if (f.y > WORLD_HEIGHT) {
        f.y = -5;
        f.x = Math.random() * WORLD_WIDTH;
      }
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function renderLobbySnow(now) {
    const lctx = lobbySnowBg.getContext('2d');
    if (lobbySnowBg.width !== window.innerWidth || lobbySnowBg.height !== window.innerHeight) {
      lobbySnowBg.width = window.innerWidth;
      lobbySnowBg.height = window.innerHeight;
    }
    lctx.clearRect(0, 0, lobbySnowBg.width, lobbySnowBg.height);
    lctx.fillStyle = 'rgba(224, 242, 254, 0.45)';
    for (const f of snowflakes) {
      const sx = (f.x / WORLD_WIDTH) * lobbySnowBg.width;
      const sy = ((f.y + now * 0.025 * f.vy) % WORLD_HEIGHT) / WORLD_HEIGHT * lobbySnowBg.height;
      lctx.beginPath();
      lctx.arc(sx, sy, f.r, 0, Math.PI * 2);
      lctx.fill();
    }
  }

  function frame(now) {
    if (currentRoom) {
      updateMovementInput(now);
      updateThrowCooldownUI();
      renderGame(now);
    } else {
      renderLobbySnow(now);
    }
    requestAnimationFrame(frame);
  }

  connectWS();
  requestAnimationFrame(frame);
})();
