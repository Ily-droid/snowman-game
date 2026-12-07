const assert = require('assert');
const WebSocket = require('ws');
const { RoomPhysics, GROUND_Y } = require('../game/roomPhysics');
const { createServer } = require('../server');

async function testPhysicsAndSnowballGravity() {
  const physics = new RoomPhysics('sandbox');
  for (let i = 0; i < 60; i++) physics.step();
  const initialSnap = physics.getSnapshot();
  assert.strictEqual(initialSnap.snowmen.length, 1, 'Starter snowman should be 1 unified SnowmanEntity');
  assert.strictEqual(initialSnap.snowmen[0].parts.length, 3, 'Starter SnowmanEntity should have 3 parts');
  assert.strictEqual(initialSnap.bodies.length, 0, 'Completed SnowmanEntity must remove 3 loose bodies from pool');
  const xs = initialSnap.snowmen[0].parts.map((p) => p.x);
  assert(Math.max(...xs) - Math.min(...xs) < 12, 'Starter snowman parts should stay stacked vertically');

  // Verify decorating a SnowmanEntity part works
  assert(
    physics.addDecoration(initialSnap.snowmen[0].parts[2].id, 'bucket'),
    'Should decorate unified SnowmanEntity head part'
  );

  // Place an extra snowman ball on the line and decorate it
  const ball = physics.placeSnowmanBall({
    x: 400,
    y: GROUND_Y - 28,
    radius: 28,
    ownerId: 'p1',
    ownerName: 'Tester',
  });
  assert(ball, 'Ball should be placed');
  assert(physics.addDecoration(ball.id, 'carrot'), 'Should attach carrot');

  // Throw a snowball with gravity toward (400, GROUND_Y - 28)
  const sb = physics.throwSnowball({
    x: 220,
    y: GROUND_Y - 40,
    vx: 10.5,
    vy: -6.2,
    radius: 12,
    ownerId: 'p1',
    ownerName: 'Tester',
  });
  assert(sb, 'Snowball should spawn');

  const initialY = sb.body.position.y;
  let minY = initialY;
  let sawGravityPullDown = false;
  let sawHitOrSplat = false;

  for (let i = 0; i < 90; i++) {
    physics.step();
    const snap = physics.getSnapshot();
    for (const ev of snap.events) {
      if (ev.type === 'hit' || ev.type === 'splat' || ev.type === 'shatter') {
        sawHitOrSplat = true;
      }
    }
    const found = snap.bodies.find((b) => b.id === sb.id);
    if (found) {
      if (found.y < minY) minY = found.y;
      if (found.y > minY + 5) sawGravityPullDown = true;
    }
  }

  assert(sawGravityPullDown, 'Snowball trajectory should curve down under Matter.js gravity');
  assert(sawHitOrSplat, 'Snowball should collide with target or ground');

  // Regression test: side-by-side balls and stacked balls must NOT stretch or rocket sideways
  const cleanPhysics = new RoomPhysics('coop');
  // Coop starts with 1 base ball at x = 700, r = 38. Stack a medium ball slightly off-center & place another side-by-side
  const stacked = cleanPhysics.placeSnowmanBall({
    x: 708,
    y: GROUND_Y - 38 * 2 - 28,
    radius: 28,
    ownerId: 'p1',
    ownerName: 'Tester',
  });
  const sideBallA = cleanPhysics.placeSnowmanBall({
    x: 300,
    y: GROUND_Y - 28,
    radius: 28,
    ownerId: 'p1',
    ownerName: 'Tester',
  });
  const sideBallB = cleanPhysics.placeSnowmanBall({
    x: 345, // overlapping slightly if not resolved
    y: GROUND_Y - 28,
    radius: 28,
    ownerId: 'p1',
    ownerName: 'Tester',
  });
  const startStackedX = stacked.body.position.x;
  const startSideAX = sideBallA.body.position.x;
  const startSideBX = sideBallB.body.position.x;

  for (let i = 0; i < 150; i++) cleanPhysics.step();

  assert(
    Math.abs(stacked.body.position.x - startStackedX) < 12,
    `Stacked ball drifted sideways too far: ${stacked.body.position.x} vs ${startStackedX}`
  );
  assert(
    Math.abs(sideBallA.body.position.x - startSideAX) < 15,
    `Side ball A flew away: ${sideBallA.body.position.x} vs ${startSideAX}`
  );
  assert(
    Math.abs(sideBallB.body.position.x - startSideBX) < 15,
    `Side ball B flew away: ${sideBallB.body.position.x} vs ${startSideBX}`
  );

  // Verify snowball hit wakes up static-settled snowman balls with finite Matter.js physics (never NaN)
  cleanPhysics.throwSnowball({
    x: 520,
    y: GROUND_Y - 70,
    vx: 16,
    vy: -3.2,
    radius: 12,
    ownerId: 'p1',
    ownerName: 'Tester',
  });
  for (let i = 0; i < 60; i++) cleanPhysics.step();
  assert(
    Number.isFinite(stacked.body.position.x) && Number.isFinite(stacked.body.position.y),
    'Knocked ball coordinates must stay finite'
  );

  // Test completed snowman lifecycle:
  // 1) Invalid size order (small -> large -> large) must NOT form a completed snowman
  const smPhysics = new RoomPhysics('coop'); // starts with 1 large (38) base at x=700
  smPhysics.placeSnowmanBall({ x: 300, y: GROUND_Y - 18, radius: 18, ownerId: 'p1', ownerName: 'T' });
  smPhysics.placeSnowmanBall({ x: 300, y: GROUND_Y - 64, radius: 28, ownerId: 'p1', ownerName: 'T' });
  smPhysics.placeSnowmanBall({ x: 300, y: GROUND_Y - 120, radius: 28, ownerId: 'p1', ownerName: 'T' });
  assert.strictEqual(smPhysics.snowmen.size, 0, 'Small->Large stack must not complete a snowman');

  // 2) Valid 3-ball stack (38 -> 28 -> 18 at x=700) MUST complete into 1 whole snowman
  smPhysics.placeSnowmanBall({ x: 700, y: GROUND_Y - 76 - 28, radius: 28, ownerId: 'p1', ownerName: 'T' });
  smPhysics.placeSnowmanBall({ x: 700, y: GROUND_Y - 76 - 56 - 18, radius: 18, ownerId: 'p1', ownerName: 'T' });
  assert.strictEqual(smPhysics.snowmen.size, 1, 'Valid 3-ball stack must complete into 1 snowman');

  const smSnapAfterBuild = smPhysics.getSnapshot();
  assert(
    smSnapAfterBuild.events.some((e) => e.type === 'snowman_complete'),
    'Should emit snowman_complete event'
  );

  // 3) Single hit scatters snow while keeping the completed snowman whole & finished
  smPhysics.throwSnowball({ x: 540, y: GROUND_Y - 90, vx: 15, vy: -2.8, radius: 12, ownerId: 'p1', ownerName: 'T' });
  let sawScatter = false;
  for (let i = 0; i < 40; i++) {
    smPhysics.step();
    const s = smPhysics.getSnapshot();
    if (s.events.some((e) => e.type === 'snow_scatter')) sawScatter = true;
  }
  assert(sawScatter, 'Hitting completed snowman should scatter snow');
  assert.strictEqual(smPhysics.snowmen.size, 1, 'Completed snowman should remain whole after light damage');

  // 4) Repeated hits break the completed snowman into its 3 separate dynamic pieces
  let sawBreak = false;
  for (let shot = 0; shot < 8 && smPhysics.snowmen.size === 1; shot++) {
    smPhysics.throwSnowball({ x: 540, y: GROUND_Y - 90, vx: 18, vy: -2.4, radius: 14, ownerId: 'p1', ownerName: 'T' });
    for (let i = 0; i < 25; i++) {
      smPhysics.step();
      const s = smPhysics.getSnapshot();
      if (s.events.some((e) => e.type === 'snowman_break')) sawBreak = true;
    }
  }
  assert(sawBreak, 'Breaking completed snowman should emit snowman_break');
  assert.strictEqual(smPhysics.snowmen.size, 0, 'Broken snowman should no longer be in snowmen map');
  const scatteredPieces = Array.from(smPhysics.entities.values()).filter(
    (m) => m.kind === 'snowman_ball' && m.body.position.x > 550
  );
  assert.strictEqual(scatteredPieces.length, 3, 'Broken snowman must split into 3 separate balls');
  assert(
    scatteredPieces.some((m) => !m.body.isStatic),
    'Broken snowman parts should scatter dynamically'
  );

  // Test equal-ball merging: S+S->M, M+M->L, L+L->Secret XL(52)
  const mergePhysics = new RoomPhysics('sandbox');
  mergePhysics.placeSnowmanBall({ x: 200, y: GROUND_Y - 18, radius: 18, ownerId: 'p1', ownerName: 'T', strictSupport: true });
  const mergedToM = mergePhysics.placeSnowmanBall({ x: 200, y: GROUND_Y - 36 - 18, radius: 18, ownerId: 'p1', ownerName: 'T', strictSupport: true });
  assert.strictEqual(mergedToM.radius, 28, 'S+S should merge into M (28)');
  const mergedToL = mergePhysics.placeSnowmanBall({ x: 200, y: GROUND_Y - 56 - 28, radius: 28, ownerId: 'p1', ownerName: 'T', strictSupport: true });
  assert.strictEqual(mergedToL.radius, 38, 'M+M should merge into L (38)');
  const mergedToXL = mergePhysics.placeSnowmanBall({ x: 200, y: GROUND_Y - 76 - 38, radius: 38, ownerId: 'p1', ownerName: 'T', strictSupport: true });
  assert.strictEqual(mergedToXL.radius, 52, 'L+L should merge into Secret XL (52)');
  assert(mergedToXL.isSecretXL, 'XL ball should be marked as secret');

  // 5) Battler / Duel snowman class recipes and superpowers (using merged Secret XL!)
  const duelPhysics = new RoomPhysics('duel');
  // Starter snowmen in duel are L(36)+M(26)+S(18) -> warrior
  const duelSnap0 = duelPhysics.getSnapshot();
  assert.strictEqual(duelSnap0.snowmen.length, 2, 'Duel starts with 2 completed snowmen');
  assert(
    duelSnap0.snowmen.every((s) => s.classKey === 'warrior'),
    'L+M+S starter snowmen should be warriors'
  );

  // Merge L+L -> XL at x=140, then stack L+M -> Secret Emperor!
  duelPhysics.placeSnowmanBall({ x: 140, y: GROUND_Y - 38, radius: 38, ownerId: 'p1', ownerName: 'P1', team: 'left' });
  duelPhysics.placeSnowmanBall({ x: 140, y: GROUND_Y - 114, radius: 38, ownerId: 'p1', ownerName: 'P1', team: 'left' });
  duelPhysics.placeSnowmanBall({ x: 140, y: GROUND_Y - 104 - 38, radius: 38, ownerId: 'p1', ownerName: 'P1', team: 'left' });
  duelPhysics.placeSnowmanBall({ x: 140, y: GROUND_Y - 104 - 76 - 28, radius: 28, ownerId: 'p1', ownerName: 'P1', team: 'left' });

  // Merge L+L -> XL at x=420, then stack M+S -> Mage!
  duelPhysics.placeSnowmanBall({ x: 420, y: GROUND_Y - 38, radius: 38, ownerId: 'p1', ownerName: 'P1', team: 'left' });
  duelPhysics.placeSnowmanBall({ x: 420, y: GROUND_Y - 114, radius: 38, ownerId: 'p1', ownerName: 'P1', team: 'left' });
  duelPhysics.placeSnowmanBall({ x: 420, y: GROUND_Y - 104 - 28, radius: 28, ownerId: 'p1', ownerName: 'P1', team: 'left' });
  duelPhysics.placeSnowmanBall({ x: 420, y: GROUND_Y - 104 - 56 - 18, radius: 18, ownerId: 'p1', ownerName: 'P1', team: 'left' });

  // Merge L+L -> XL at x=960, then stack L+S -> Scout!
  duelPhysics.placeSnowmanBall({ x: 960, y: GROUND_Y - 38, radius: 38, ownerId: 'p2', ownerName: 'P2', team: 'right' });
  duelPhysics.placeSnowmanBall({ x: 960, y: GROUND_Y - 114, radius: 38, ownerId: 'p2', ownerName: 'P2', team: 'right' });
  duelPhysics.placeSnowmanBall({ x: 960, y: GROUND_Y - 104 - 38, radius: 38, ownerId: 'p2', ownerName: 'P2', team: 'right' });
  duelPhysics.placeSnowmanBall({ x: 960, y: GROUND_Y - 104 - 76 - 18, radius: 18, ownerId: 'p2', ownerName: 'P2', team: 'right' });

  const classes = Array.from(duelPhysics.snowmen.values()).map((s) => s.classKey);
  assert(classes.includes('emperor'), 'XL+L+M should create secret Emperor');
  assert(classes.includes('mage'), 'XL+M+S should create Mage');
  assert(classes.includes('scout'), 'XL+L+S should create Scout');

  // Verify Emperor regenerates when damaged and battler units cast gravity snowballs
  const titan = Array.from(duelPhysics.snowmen.values()).find((s) => s.classKey === 'emperor');
  titan.hp = titan.maxHp - 30;
  titan.nextPowerAt = Date.now() - 10;
  const mage = Array.from(duelPhysics.snowmen.values()).find((s) => s.classKey === 'mage');
  mage.nextPowerAt = Date.now() - 10;

  duelPhysics.step();
  const duelSnap1 = duelPhysics.getSnapshot();
  assert(
    duelSnap1.events.some((e) => e.type === 'power_heal'),
    'Damaged Emperor/Titan should heal via superpower'
  );
  assert(
    duelSnap1.events.some((e) => e.type === 'power_cast' && e.classKey === 'mage'),
    'Mage should cast gravity snowball barrage in duel mode'
  );
  assert(
    duelSnap1.bodies.filter((b) => b.kind === 'snowball' && b.projType === 'orb').length >= 2,
    'Mage normal cast should spawn orb projectiles'
  );

  // Verify Warrior boulder, Scout dart, Mage Ultimate (3rd cast), and Titan damage interception
  const leftWarrior = Array.from(duelPhysics.snowmen.values()).find(
    (s) => s.classKey === 'warrior' && s.team === 'left'
  );
  const scout = Array.from(duelPhysics.snowmen.values()).find((s) => s.classKey === 'scout');
  leftWarrior.nextPowerAt = Date.now() - 10;
  scout.nextPowerAt = Date.now() - 10;
  mage.castCount = 2; // next cast is 3rd -> Ultimate!
  mage.nextPowerAt = Date.now() - 10;

  duelPhysics.step();
  const duelSnap2 = duelPhysics.getSnapshot();
  assert(
    duelSnap2.bodies.some((b) => b.projType === 'boulder'),
    'Warrior should throw boulder projectile'
  );
  assert(
    duelSnap2.bodies.some((b) => b.projType === 'dart'),
    'Scout should throw dart projectile'
  );
  assert(
    duelSnap2.bodies.some((b) => b.projType === 'meteor'),
    'Mage 3rd cast should launch meteor ultimate'
  );
  assert(
    duelSnap2.events.some((e) => e.type === 'power_ult'),
    'Mage ultimate should emit power_ult event'
  );

  // Verify Titan absorbs 60% of damage dealt to allied Mage
  const titanHpBefore = titan.hp;
  const mageHpBefore = mage.hp;
  duelPhysics.throwSnowball({
    x: 560,
    y: GROUND_Y - 80,
    vx: -14,
    vy: -2.2,
    radius: 12,
    ownerId: 'enemy',
    ownerName: 'Enemy',
    team: 'right',
  });
  let sawGuard = false;
  for (let i = 0; i < 30; i++) {
    duelPhysics.step();
    if (duelPhysics.getSnapshot().events.some((e) => e.type === 'power_guard')) sawGuard = true;
  }
  assert(sawGuard, 'Allied Titan should guard Mage and emit power_guard');
  assert(titan.hp < titanHpBefore, 'Titan HP should decrease when absorbing ally damage');
  assert(mage.hp < mageHpBefore, 'Mage should still take remaining 40% damage');

  // Verify friendly snowballs (Blue -> Blue) deal ZERO damage and pass cleanly through friendly snowmen
  const ffPhysics = new RoomPhysics('duel');
  const blueWarrior = Array.from(ffPhysics.snowmen.values()).find((s) => s.team === 'left');
  const redWarrior = Array.from(ffPhysics.snowmen.values()).find((s) => s.team === 'right');
  const blueHpStart = blueWarrior.hp;
  const redHpStart = redWarrior.hp;

  // Throw a fast Blue snowball directly through the Blue Warrior at x=260
  ffPhysics.throwSnowball({
    x: 100,
    y: GROUND_Y - 70,
    vx: 16,
    vy: -2.0,
    radius: 13,
    ownerId: 'p-blue',
    ownerName: 'Синій',
    team: 'left',
  });
  for (let i = 0; i < 45; i++) ffPhysics.step();
  assert.strictEqual(blueWarrior.hp, blueHpStart, 'Blue snowball must deal 0 damage to Blue snowman');

  // Throw a Blue snowball directly at the Red Warrior at x=1140
  ffPhysics.throwSnowball({
    x: 980,
    y: GROUND_Y - 70,
    vx: 16,
    vy: -2.0,
    radius: 13,
    ownerId: 'p-blue',
    ownerName: 'Синій',
    team: 'left',
  });
  for (let i = 0; i < 45; i++) ffPhysics.step();
  assert(redWarrior.hp < redHpStart, 'Blue snowball must still damage Red enemy snowman');

  assert.strictEqual(ffPhysics.snowmen.size, 2);
  // Test Staged Snapping Logic: Head isolation + Layer 2 X-centering + SnowmanEntity assembly
  const staged = new RoomPhysics('coop'); // 1 bare Layer 1 (r=38) at x=700
  // Head (S=18) near bare Layer 1 without Torso must NOT snap onto bare Base
  const isolatedHead = staged.placeSnowmanBall({
    x: 710,
    y: GROUND_Y - 76 - 18,
    radius: 18,
    ownerId: 'p1',
    ownerName: 'T',
    strictSupport: true,
  });
  assert.strictEqual(isolatedHead, null, 'Head (S) must not snap directly onto bare Layer 1 Base');

  // Torso (M=28) placed 40px off-center within R_snap=75 snaps & centers X over Base (700)
  const torso = staged.placeSnowmanBall({
    x: 740,
    y: GROUND_Y - 76 - 28,
    radius: 28,
    ownerId: 'p1',
    ownerName: 'T',
    strictSupport: true,
  });
  assert(torso, 'Torso (M) should snap onto bare Layer 1 Base within R_snap');
  assert.strictEqual(torso.body.position.x, 700, 'Torso must auto-center X directly above Base');
  assert.strictEqual(torso.layer, 2, 'Snapped torso must be Layer 2');

  // Head (S=18) placed 35px off-center within R_snap=75 snaps onto Layer 2 & creates unified SnowmanEntity
  const assembled = staged.placeSnowmanBall({
    x: 735,
    y: GROUND_Y - 76 - 56 - 18,
    radius: 18,
    ownerId: 'p1',
    ownerName: 'T',
    strictSupport: true,
  });
  assert.strictEqual(assembled.kind, 'snowman_entity', 'Head snap must assemble unified SnowmanEntity');
  assert.strictEqual(staged.snowmen.size, 1);
  // Ensure 3 loose balls were removed from loose entities pool
  const looseAfter = Array.from(staged.entities.values()).filter((e) => e.kind === 'snowman_ball');
  assert.strictEqual(looseAfter.length, 0, '3 loose balls must be removed when SnowmanEntity forms');

  // Test Decay & Puddle System: idle -> melt (scale 1->0, no collision) -> puddle (opacity 0.6->0) -> cleanup
  const decayPhysics = new RoomPhysics('sandbox', {
    idleDecayMs: 500,
    meltDurationMs: 300,
    puddleDurationMs: 400,
  });
  const looseBall = decayPhysics.placeSnowmanBall({
    x: 260,
    y: GROUND_Y - 28,
    radius: 28,
    ownerId: 'p1',
    ownerName: 'T',
    strictSupport: true,
  });
  // Player touching the ball resets idleTimer
  for (let i = 0; i < 20; i++) decayPhysics.step();
  assert(looseBall.idleTimer > 200, 'Idle timer should accumulate while resting');
  decayPhysics.touchBallsNearPlayers([{ x: 265, y: GROUND_Y, isMoving: true }]);
  assert.strictEqual(looseBall.idleTimer, 0, 'Player interaction must reset idleTimer to 0');

  // Let idle timer expire -> enters melting phase with collision disabled
  for (let i = 0; i < 35; i++) decayPhysics.step();
  assert.strictEqual(looseBall.decayState, 'melting', 'Ball should enter melting state after idleDecayMs');
  assert.strictEqual(looseBall.body.collisionFilter.mask, 0, 'Melting ball must disable collision');
  assert(looseBall.scale < 1.0 && looseBall.scale >= 0, 'Melting ball scale must interpolate toward 0');

  // Finish melting -> ball purged, flat puddle (opacity 0.6) spawned
  for (let i = 0; i < 25; i++) decayPhysics.step();
  assert(!decayPhysics.entities.has(looseBall.body.id), 'Melted ball must be deleted from entities');
  assert.strictEqual(decayPhysics.puddles.length, 1, 'Melted ball must spawn a puddle artifact');
  assert(decayPhysics.puddles[0].opacity <= 0.6 && decayPhysics.puddles[0].opacity > 0.3);

  // Let puddle fade out completely and verify clean memory removal
  for (let i = 0; i < 35; i++) decayPhysics.step();
  assert.strictEqual(decayPhysics.puddles.length, 0, 'Faded puddle must be removed from memory');

  console.log('✓ Physics & Matter.js gravity snowball test passed');
}

function connectClient(port) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`);
    const queue = [];
    ws.on('message', (data) => {
      queue.push(JSON.parse(data.toString()));
    });
    ws.on('open', () => resolve({ ws, queue }));
    ws.on('error', reject);
  });
}

async function waitForMsg(client, predicate, timeoutMs = 3000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const idx = client.queue.findIndex(predicate);
    if (idx !== -1) {
      return client.queue.splice(idx, 1)[0];
    }
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('Timed out waiting for WebSocket message');
}

async function testMultiplayerRoomJoining() {
  const { httpServer, closeAll } = createServer(0);
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const port = httpServer.address().port;

  try {
    // Verify static Matter.js and index.html are served
    const resHtml = await fetch(`http://127.0.0.1:${port}/`);
    assert.strictEqual(resHtml.status, 200);
    const resMatter = await fetch(`http://127.0.0.1:${port}/vendor/matter.min.js`);
    assert.strictEqual(resMatter.status, 200);

    // Client A connects and creates a public room
    const clientA = await connectClient(port);
    await waitForMsg(clientA, (m) => m.type === 'welcome');

    clientA.ws.send(JSON.stringify({
      type: 'create_room',
      mode: 'coop',
      isPublic: true,
      name: 'Олена',
      color: '#38bdf8',
    }));
    const joinedA = await waitForMsg(clientA, (m) => m.type === 'joined_room');
    const roomCode = joinedA.room.code;
    assert.strictEqual(joinedA.room.mode, 'coop');

    // Client B connects and sees Client A's room in lobby list, then joins it
    const clientB = await connectClient(port);
    const welcomeB = await waitForMsg(clientB, (m) => m.type === 'welcome');
    assert(welcomeB.rooms.some((r) => r.code === roomCode), 'Client B should see Client A room');

    clientB.ws.send(JSON.stringify({
      type: 'join_room',
      code: roomCode,
      name: 'Тарас',
      color: '#fb7185',
    }));
    const joinedB = await waitForMsg(clientB, (m) => m.type === 'joined_room');
    assert.strictEqual(joinedB.room.code, roomCode);

    // Client A places a ball within reach (and away from coop starter ball at x=700) -> Client B sees it in room_state
    const playerAXInit = joinedA.state.players.find((p) => p.name === 'Олена')?.x ?? 520;
    const placeX = Math.round(playerAXInit < 700 ? playerAXInit - 90 : playerAXInit + 90);
    clientA.ws.send(JSON.stringify({
      type: 'place_ball',
      x: placeX,
      y: GROUND_Y - 28,
      radius: 28,
    }));

    const stateSeenByB = await waitForMsg(clientB, (m) =>
      m.type === 'room_state' &&
      m.players.length === 2 &&
      m.physics.bodies.some((b) => Math.abs(b.x - placeX) < 5)
    );
    assert(stateSeenByB, 'Client B should see Client A placed snowman ball');

    // Client A walks right and jumps via move_input -> Client B sees updated x and jump y < GROUND_Y
    const startPlayerAX = stateSeenByB.players.find((p) => p.name === 'Олена').x;
    clientA.ws.send(JSON.stringify({ type: 'move_input', dir: 1, jump: true, crouch: false }));
    const movedSeenByB = await waitForMsg(clientB, (m) => {
      const pA = m.players?.find((p) => p.name === 'Олена');
      return pA && pA.x > startPlayerAX + 15 && pA.y < GROUND_Y - 5;
    });
    assert(movedSeenByB, 'Client B should see Client A walking right and jumping');

    clientA.ws.close();
    clientB.ws.close();

    // Verify 10-second snowball throw cooldown in duel mode
    const duelClient = await connectClient(port);
    await waitForMsg(duelClient, (m) => m.type === 'welcome');
    duelClient.ws.send(JSON.stringify({
      type: 'create_room',
      mode: 'duel',
      isPublic: false,
      name: 'Дуелянт',
      color: '#38bdf8',
    }));
    await waitForMsg(duelClient, (m) => m.type === 'joined_room');

    // First throw succeeds
    duelClient.ws.send(JSON.stringify({ type: 'throw_snowball', vx: 14, vy: -4, radius: 11 }));
    // Immediate second throw within 10s should be rejected with throw_cooldown
    duelClient.ws.send(JSON.stringify({ type: 'throw_snowball', vx: 14, vy: -4, radius: 11 }));
    const cdMsg = await waitForMsg(duelClient, (m) => m.type === 'throw_cooldown');
    assert(cdMsg.remainingMs > 9000 && cdMsg.remainingMs <= 10000, 'Duel cooldown should be ~10s');

    // Out-of-reach placement (> 165px from player) must be rejected
    duelClient.ws.send(JSON.stringify({ type: 'place_ball', x: 560, y: GROUND_Y - 28, radius: 28 }));
    const outOfReachMsg = await waitForMsg(duelClient, (m) => m.type === 'place_rejected');
    assert(outOfReachMsg.text.includes('ближче'), 'Out-of-reach ball placement must require walking closer');

    // Mid-air placement within reach should be rejected without consuming cooldown
    duelClient.ws.send(JSON.stringify({ type: 'place_ball', x: 180, y: 200, radius: 28 }));
    const rejectedMsg = await waitForMsg(duelClient, (m) => m.type === 'place_rejected');
    assert(rejectedMsg.text, 'Mid-air ball placement should return place_rejected');

    // Occupied ground spot with strictSupport must reject instead of pushing sideways
    const occTest = new RoomPhysics('coop'); // base at x=700, r=38
    const sideAttempt = occTest.placeSnowmanBall({
      x: 720,
      y: GROUND_Y - 28,
      radius: 28,
      ownerId: 'p1',
      ownerName: 'T',
      strictSupport: true,
    });
    assert.strictEqual(sideAttempt, null, 'Occupied ground spot must reject instead of displacing sideways');

    // Valid ground placement within reach succeeds, immediate 2nd placement hits 2.5s duel cooldown
    duelClient.ws.send(JSON.stringify({ type: 'place_ball', x: 180, y: GROUND_Y - 28, radius: 28 }));
    duelClient.ws.send(JSON.stringify({ type: 'place_ball', x: 180, y: GROUND_Y - 84, radius: 28 }));
    const placeCdMsg = await waitForMsg(duelClient, (m) => m.type === 'place_cooldown');
    assert(placeCdMsg.remainingMs > 1500 && placeCdMsg.remainingMs <= 2500, 'Duel place cooldown should be ~2.5s');

    duelClient.ws.close();

    // Test PvP capacity enforcement (maxPlayers = 2) and 25/50 player Massive Battle rooms
    const p1 = await connectClient(port);
    const p2 = await connectClient(port);
    const p3 = await connectClient(port);
    await Promise.all([
      waitForMsg(p1, (m) => m.type === 'welcome'),
      waitForMsg(p2, (m) => m.type === 'welcome'),
      waitForMsg(p3, (m) => m.type === 'welcome'),
    ]);

    p1.ws.send(JSON.stringify({ type: 'create_room', mode: 'duel', maxPlayers: 2, isPublic: false, name: 'P1' }));
    const pvpJoined = await waitForMsg(p1, (m) => m.type === 'joined_room');
    assert.strictEqual(pvpJoined.room.maxPlayers, 2);

    p2.ws.send(JSON.stringify({ type: 'join_room', code: pvpJoined.room.code, name: 'P2' }));
    await waitForMsg(p2, (m) => m.type === 'joined_room');

    p3.ws.send(JSON.stringify({ type: 'join_room', code: pvpJoined.room.code, name: 'P3' }));
    const fullErr = await waitForMsg(p3, (m) => m.type === 'error_msg');
    assert(fullErr.text.includes('2/2'), '3rd player must be rejected when PvP room is 2/2');

    // Test Massive Battle 50-player room + 25-player concurrent join
    p3.ws.send(JSON.stringify({ type: 'create_room', mode: 'massive', maxPlayers: 50, isPublic: true, name: 'Leader' }));
    const massiveJoined = await waitForMsg(p3, (m) => m.type === 'joined_room');
    assert.strictEqual(massiveJoined.room.mode, 'massive');
    assert.strictEqual(massiveJoined.room.maxPlayers, 50);
    assert.strictEqual(massiveJoined.room.worldWidth, 3200);
    assert.strictEqual(massiveJoined.state.physics.snowmen.length, 4, 'Massive mode starts with 4 snowmen');

    const extraClients = [];
    for (let i = 0; i < 24; i++) {
      const c = await connectClient(port);
      await waitForMsg(c, (m) => m.type === 'welcome');
      c.ws.send(JSON.stringify({ type: 'join_room', code: massiveJoined.room.code, name: `Боєць${i}` }));
      await waitForMsg(c, (m) => m.type === 'joined_room');
      extraClients.push(c);
    }
    const massiveState = await waitForMsg(p3, (m) => m.type === 'room_state' && m.players.length === 25);
    assert.strictEqual(massiveState.players.length, 25, 'Room should hold 25 concurrent players cleanly');

    p1.ws.close();
    p2.ws.close();
    p3.ws.close();
    extraClients.forEach((c) => c.ws.close());
    console.log('✓ Multiplayer room discovery, join, and sync test passed');
  } finally {
    closeAll();
  }
}

(async () => {
  await testPhysicsAndSnowballGravity();
  await testMultiplayerRoomJoining();
  process.exit(0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
