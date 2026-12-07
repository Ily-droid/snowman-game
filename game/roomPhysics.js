const Matter = require('matter-js');

const WORLD_WIDTH = 1400;
const WORLD_HEIGHT = 720;
const GROUND_Y = 580;

// Matter.js default gravity scale is 0.001, gravity.y = 1.0
const GRAVITY_Y = 1.0;
const GRAVITY_SCALE = 0.001;
const FIXED_DT = 1000 / 60;
const SNOWBALL_AIR_FRICTION = 0.0035;

const SNAP_RADIUS = 75;
const DEFAULT_IDLE_DECAY_MS = 12000; // 10-15s idle before melting
const DEFAULT_MELT_DURATION_MS = 1800; // 1.5-2s melt scale 1 -> 0
const DEFAULT_PUDDLE_DURATION_MS = 4000; // 3-5s puddle fade out

const BALL_SIZES = {
  small: 18,
  medium: 28,
  large: 38,
  xlarge: 52,
};

const COLLISION_CAT = {
  WORLD: 0x0001,
  LEFT_BALL: 0x0002,
  RIGHT_BALL: 0x0004,
  NEUTRAL_BALL: 0x0008,
  LEFT_PROJ: 0x0010,
  RIGHT_PROJ: 0x0020,
  NEUTRAL_PROJ: 0x0040,
};

const SNOWMAN_CLASSES = {
  warrior: {
    key: 'warrior',
    icon: '⚔️',
    title: 'Сніговик-Воїн',
    maxHp: 220,
    armor: 0.75,
    cooldown: 3000,
    color: '#38bdf8',
  },
  titan: {
    key: 'titan',
    icon: '🛡️',
    title: 'Титан-Бастіон',
    maxHp: 340,
    armor: 0.8,
    cooldown: 1800,
    color: '#22d3ee',
  },
  mage: {
    key: 'mage',
    icon: '🔮',
    title: 'Крижаний Маг',
    maxHp: 165,
    armor: 1.0,
    cooldown: 2800,
    color: '#a78bfa',
  },
  scout: {
    key: 'scout',
    icon: '⚡',
    title: 'Сніговий Стрілець',
    maxHp: 135,
    armor: 1.0,
    cooldown: 1600,
    color: '#fbbf24',
  },
  emperor: {
    key: 'emperor',
    icon: '👑',
    title: 'Крижаний Імператор',
    maxHp: 440,
    armor: 0.7,
    cooldown: 2200,
    color: '#facc15',
  },
};

function classifyBallSize(radius) {
  if (radius >= 48) return 'XL';
  if (radius >= 34) return 'L';
  if (radius >= 23) return 'M';
  return 'S';
}

function getMergedRadius(radius) {
  const size = classifyBallSize(radius);
  if (size === 'S') return BALL_SIZES.medium; // 18 + 18 -> 28
  if (size === 'M') return BALL_SIZES.large;  // 28 + 28 -> 38
  if (size === 'L') return BALL_SIZES.xlarge; // 38 + 38 -> 52 (Secret XL!)
  return null;
}

function determineSnowmanClass(rBase, rMid, rTop) {
  const b = classifyBallSize(rBase);
  const m = classifyBallSize(rMid);
  const t = classifyBallSize(rTop);

  if (b === 'XL' && m === 'L' && (t === 'M' || t === 'L')) return SNOWMAN_CLASSES.emperor;
  if (b === 'XL' && m === 'L' && t === 'S') return SNOWMAN_CLASSES.scout;
  if (b === 'XL' && m === 'M') return SNOWMAN_CLASSES.mage;
  if (b === 'L' && m === 'L') return SNOWMAN_CLASSES.titan;
  if (b === 'L' && m === 'M' && t === 'S') return SNOWMAN_CLASSES.warrior;
  if (m === 'M' && t !== 'S') return SNOWMAN_CLASSES.mage;
  if (b === 'M' && m === 'M' && t === 'S') return SNOWMAN_CLASSES.mage;
  return SNOWMAN_CLASSES.scout;
}

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

class RoomPhysics {
  constructor(mode = 'sandbox', options = {}) {
    this.mode = mode;
    this.worldWidth = Number(options.worldWidth) || WORLD_WIDTH;
    this.maxPlayers = Number(options.maxPlayers) || 16;
    this.idleDecayMs = Number(options.idleDecayMs) || DEFAULT_IDLE_DECAY_MS;
    this.meltDurationMs = Number(options.meltDurationMs) || DEFAULT_MELT_DURATION_MS;
    this.puddleDurationMs = Number(options.puddleDurationMs) || DEFAULT_PUDDLE_DURATION_MS;

    this.engine = Matter.Engine.create({
      gravity: { x: 0, y: GRAVITY_Y, scale: GRAVITY_SCALE },
      positionIterations: 8,
      velocityIterations: 6,
    });
    this.world = this.engine.world;

    this.nextEntityId = 1;
    this.nextSnowmanId = 1;
    this.nextPuddleId = 1;
    this.entities = new Map(); // body.id -> metadata (loose balls, projectiles, SnowmanEntity)
    this.snowmen = new Map(); // snowmanId -> SnowmanEntity metadata
    this.puddles = []; // active puddle artifacts fading out
    this.events = [];
    this.scores = { left: 0, right: 0 };
    this.coopGoalHeight = 200;
    this.coopBuilt = false;
    this.duelWinner = null;

    this._createBounds();
    this._setupCollisions();
    this.resetForMode(mode);
  }

  isBattleMode() {
    return this.mode === 'duel' || this.mode === 'massive';
  }

  _getBallCollisionFilter(team) {
    const category =
      team === 'left'
        ? COLLISION_CAT.LEFT_BALL
        : team === 'right'
        ? COLLISION_CAT.RIGHT_BALL
        : COLLISION_CAT.NEUTRAL_BALL;
    const mask =
      team === 'left'
        ? COLLISION_CAT.WORLD |
          COLLISION_CAT.LEFT_BALL |
          COLLISION_CAT.RIGHT_BALL |
          COLLISION_CAT.NEUTRAL_BALL |
          COLLISION_CAT.RIGHT_PROJ |
          COLLISION_CAT.NEUTRAL_PROJ
        : team === 'right'
        ? COLLISION_CAT.WORLD |
          COLLISION_CAT.LEFT_BALL |
          COLLISION_CAT.RIGHT_BALL |
          COLLISION_CAT.NEUTRAL_BALL |
          COLLISION_CAT.LEFT_PROJ |
          COLLISION_CAT.NEUTRAL_PROJ
        : 0xffff;
    return { category, mask };
  }

  _createBounds() {
    const wallThickness = 120;
    const ground = Matter.Bodies.rectangle(
      this.worldWidth / 2,
      GROUND_Y + wallThickness / 2,
      this.worldWidth + 400,
      wallThickness,
      {
        isStatic: true,
        friction: 0.95,
        frictionStatic: 1.4,
        restitution: 0.08,
        label: 'ground',
        collisionFilter: { category: COLLISION_CAT.WORLD, mask: 0xffff },
      }
    );
    const leftWall = Matter.Bodies.rectangle(
      -wallThickness / 2,
      WORLD_HEIGHT / 2,
      wallThickness,
      WORLD_HEIGHT * 2,
      {
        isStatic: true,
        restitution: 0.25,
        label: 'wall',
        collisionFilter: { category: COLLISION_CAT.WORLD, mask: 0xffff },
      }
    );
    const rightWall = Matter.Bodies.rectangle(
      this.worldWidth + wallThickness / 2,
      WORLD_HEIGHT / 2,
      wallThickness,
      WORLD_HEIGHT * 2,
      {
        isStatic: true,
        restitution: 0.25,
        label: 'wall',
        collisionFilter: { category: COLLISION_CAT.WORLD, mask: 0xffff },
      }
    );

    Matter.Composite.add(this.world, [ground, leftWall, rightWall]);
  }

  _resolveEntityMeta(body) {
    if (!body) return null;
    return this.entities.get(body.id) || (body.parent ? this.entities.get(body.parent.id) : null);
  }

  _setupCollisions() {
    Matter.Events.on(this.engine, 'collisionStart', (event) => {
      const now = Date.now();
      for (const pair of event.pairs) {
        const { bodyA, bodyB } = pair;
        const metaA = this._resolveEntityMeta(bodyA);
        const metaB = this._resolveEntityMeta(bodyB);

        // Snowball impact handling
        if (metaA?.kind === 'snowball' || metaB?.kind === 'snowball') {
          const snowballBody = metaA?.kind === 'snowball' ? bodyA : bodyB;
          const snowballMeta = metaA?.kind === 'snowball' ? metaA : metaB;
          const otherBody = snowballBody === bodyA ? bodyB : bodyA;
          const otherMeta = snowballBody === bodyA ? metaB : metaA;

          const relVx = snowballBody.velocity.x - (otherBody.velocity?.x || 0);
          const relVy = snowballBody.velocity.y - (otherBody.velocity?.y || 0);
          const impactSpeed = Math.hypot(relVx, relVy);

          if (otherBody.label === 'ground' || otherBody.label === 'wall') {
            snowballMeta.groundBounces += 1;
            if (impactSpeed > 2.5) {
              this.events.push({
                type: 'splat',
                x: snowballBody.position.x,
                y: clamp(snowballBody.position.y, 40, GROUND_Y),
                intensity: clamp(impactSpeed / 14, 0.3, 1.2),
                color: snowballMeta.color || '#ffffff',
              });
            }
            if (snowballMeta.groundBounces >= 2 || impactSpeed > 13) {
              snowballMeta.toRemove = true;
            }
            continue;
          }

          if (otherMeta?.kind === 'snowman_entity') {
            if (snowballMeta.team && otherMeta.team && snowballMeta.team === otherMeta.team) {
              continue;
            }
            if (impactSpeed > 2.2) {
              this.events.push({
                type: 'hit',
                x: snowballBody.position.x,
                y: snowballBody.position.y,
                targetId: otherMeta.id,
                intensity: clamp(impactSpeed / 12, 0.4, 1.6),
                attackerTeam: snowballMeta.team || null,
              });
            }
            if (impactSpeed > 3.2) {
              this._handleCompletedSnowmanHit(
                otherMeta.id,
                snowballBody,
                snowballMeta,
                impactSpeed,
                now
              );
            }
            if (impactSpeed > 4.2) {
              snowballMeta.toRemove = true;
            }
            continue;
          }

          if (otherMeta?.kind === 'snowman_ball' && otherMeta.decayState !== 'melting') {
            if (snowballMeta.team && otherMeta.team && snowballMeta.team === otherMeta.team) {
              continue;
            }
            if (impactSpeed > 2.2) {
              this.events.push({
                type: 'hit',
                x: snowballBody.position.x,
                y: snowballBody.position.y,
                targetId: otherMeta.id,
                intensity: clamp(impactSpeed / 12, 0.4, 1.6),
                attackerTeam: snowballMeta.team || null,
              });
            }
            if (impactSpeed > 3.2) {
              this._handleLooseBallHit(
                otherMeta,
                otherBody,
                snowballBody,
                snowballMeta,
                impactSpeed,
                now
              );
            }
            if (impactSpeed > 4.2) {
              snowballMeta.toRemove = true;
            }
          }
          continue;
        }

        // Dynamic falling loose ball landing on ground or snapping in staged hierarchy
        if (metaA?.kind === 'snowman_ball' && bodyB.label === 'ground') {
          this._trySettleOnGround(metaA, now);
        } else if (metaB?.kind === 'snowman_ball' && bodyA.label === 'ground') {
          this._trySettleOnGround(metaB, now);
        } else if (metaA?.kind === 'snowman_ball' && metaB?.kind === 'snowman_ball') {
          this._trySettleOnBall(metaA, metaB, now);
          this._trySettleOnBall(metaB, metaA, now);
        }
      }
    });
  }

  _findTeamGuardianTitan(team, excludeSnowmanId) {
    if (!team) return null;
    for (const sm of this.snowmen.values()) {
      if (
        (sm.classKey === 'titan' || sm.classKey === 'emperor') &&
        sm.team === team &&
        sm.id !== excludeSnowmanId &&
        sm.hp > 25
      ) {
        return sm;
      }
    }
    return null;
  }

  _handleCompletedSnowmanHit(snowmanId, snowballBody, snowballMeta, impactSpeed, now) {
    const snowman = this.snowmen.get(snowmanId);
    if (!snowman) return;

    const armor = snowman.armor ?? 1.0;
    const dmgMult = snowballMeta.damageMult || 1.0;
    let dmg = Math.max(1, Math.round(impactSpeed * 4.5 * dmgMult * armor));

    // Allied Titan/Emperor intercepts 60% of damage dealt to allied snowmen
    const guardian = this._findTeamGuardianTitan(snowman.team, snowman.id);
    if (guardian) {
      const redirected = Math.max(1, Math.round(dmg * 0.6));
      const titanDmg = Math.max(1, Math.round(redirected * (guardian.armor ?? 0.8)));
      dmg = Math.max(1, dmg - redirected);
      guardian.hp = Math.max(0, guardian.hp - titanDmg);

      this.events.push({
        type: 'power_guard',
        fromX: guardian.body.position.x,
        fromY: guardian.body.position.y,
        toX: snowman.body.position.x,
        toY: snowman.body.position.y,
      });

      if (guardian.hp <= 0) {
        this._breakCompletedSnowman(guardian, snowballBody.velocity, now);
      }
    }

    snowman.hp = Math.max(0, snowman.hp - dmg);

    this.events.push({
      type: 'snow_scatter',
      x: snowballBody.position.x,
      y: snowballBody.position.y,
      intensity: clamp(impactSpeed / 10, 0.5, 1.5),
    });

    if (this.isBattleMode() && snowballMeta.team && snowman.team && snowballMeta.team !== snowman.team) {
      if (snowballMeta.team === 'left') this.scores.left += 15;
      if (snowballMeta.team === 'right') this.scores.right += 15;
    }

    if (snowman.hp <= 0) {
      this._breakCompletedSnowman(snowman, snowballBody.velocity, now);
      if (this.isBattleMode() && snowballMeta.team && snowman.team && snowballMeta.team !== snowman.team) {
        if (snowballMeta.team === 'left') this.scores.left += 60;
        if (snowballMeta.team === 'right') this.scores.right += 60;
      }
    }
  }

  _breakCompletedSnowman(snowman, hitVelocity, now) {
    this.snowmen.delete(snowman.id);
    this.entities.delete(snowman.body.id);
    Matter.Composite.remove(this.world, snowman.body);

    const centerX = snowman.body.position.x;
    const centerY = snowman.body.position.y;

    this.events.push({
      type: 'snowman_break',
      x: centerX,
      y: centerY,
      snowmanId: snowman.id,
    });

    const hitDir = Math.sign(hitVelocity?.x || 0) || 1;
    const scatterPatterns = [
      { vx: hitDir * 2.2 - 1.8, vy: -2.6, av: -0.08 },
      { vx: hitDir * 3.8 + 1.4, vy: -4.4, av: 0.14 },
      { vx: hitDir * 4.5 - 0.6, vy: -6.2, av: -0.18 },
    ];

    // Spawn 3 fresh loose dynamic balls (with decay lifecycle) that scatter onto the snow line
    snowman.parts.forEach((part, idx) => {
      const pat = scatterPatterns[idx % scatterPatterns.length];
      const worldX = clamp(centerX + part.offsetX, part.radius + 15, this.worldWidth - part.radius - 15);
      const worldY = clamp(centerY + part.offsetY, 40, GROUND_Y - part.radius);
      const body = Matter.Bodies.circle(worldX, worldY, part.radius, {
        isStatic: false,
        friction: 0.92,
        frictionStatic: 1.4,
        frictionAir: 0.03,
        restitution: 0.12,
        density: 0.0024,
        label: 'snowman_ball',
        collisionFilter: this._getBallCollisionFilter(snowman.team),
      });
      Matter.Body.setVelocity(body, { x: pat.vx, y: pat.vy });
      Matter.Body.setAngularVelocity(body, pat.av);

      const looseHp = Math.max(24, Math.round(part.radius * 1.4));
      const meta = {
        id: part.id || this.nextEntityId++,
        kind: 'snowman_ball',
        body,
        radius: part.radius,
        hp: looseHp,
        maxHp: looseHp,
        layer: 1,
        hasTorso: false,
        hasHead: false,
        supportId: null,
        knockedUntil: now + 2000,
        idleTimer: 0,
        idleDuration: this.idleDecayMs,
        decayState: 'active',
        meltTimer: 0,
        meltDuration: this.meltDurationMs,
        scale: 1.0,
        ownerId: 'broken',
        ownerName: snowman.ownerName || 'Сніговик',
        team: snowman.team,
        decor: Array.isArray(part.decor) ? part.decor.slice(0, 6) : [],
        isSecretXL: part.radius >= 48,
        createdAt: now,
      };
      Matter.Composite.add(this.world, body);
      this.entities.set(body.id, meta);
    });
  }

  _handleLooseBallHit(otherMeta, otherBody, snowballBody, snowballMeta, impactSpeed, now) {
    otherMeta.idleTimer = 0; // Reset decay idle timer on hit
    const dmgMult = snowballMeta.damageMult || 1.0;
    otherMeta.hp -= Math.round(impactSpeed * 3.2 * dmgMult);

    this.events.push({
      type: 'snow_scatter',
      x: snowballBody.position.x,
      y: snowballBody.position.y,
      intensity: clamp(impactSpeed / 12, 0.4, 1.2),
    });

    if (this.isBattleMode() && snowballMeta.team && otherMeta.team && snowballMeta.team !== otherMeta.team) {
      if (snowballMeta.team === 'left') this.scores.left += 10;
      if (snowballMeta.team === 'right') this.scores.right += 10;
    }

    if (otherMeta.hp <= 0) {
      this.events.push({
        type: 'shatter',
        x: otherBody.position.x,
        y: otherBody.position.y,
        radius: otherMeta.radius,
      });
      this._wakeSupportedAbove(otherMeta.id, now);
      otherMeta.toRemove = true;
      if (this.isBattleMode() && snowballMeta.team && otherMeta.team && snowballMeta.team !== otherMeta.team) {
        if (snowballMeta.team === 'left') this.scores.left += 40;
        if (snowballMeta.team === 'right') this.scores.right += 40;
      }
    } else {
      this._knockBall(otherMeta, snowballBody.velocity.x, snowballBody.velocity.y, now);
    }
  }

  _findBallByEntityId(entityId) {
    for (const meta of this.entities.values()) {
      if (meta.kind === 'snowman_ball' && meta.id === entityId && meta.decayState !== 'melting') {
        return meta;
      }
    }
    return null;
  }

  // Staged Snapping: Layer 1 (Base) -> Layer 2 (Torso) -> Layer 3 (Head) -> Unified SnowmanEntity prefab
  _assembleSnowmanEntity(baseMeta, midMeta, topMeta) {
    const basePos = { x: baseMeta.body.position.x, y: baseMeta.body.position.y };
    const midPos = { x: midMeta.body.position.x, y: midMeta.body.position.y };
    const topPos = { x: topMeta.body.position.x, y: topMeta.body.position.y };

    const baseR = baseMeta.radius;
    const midR = midMeta.radius;
    const topR = topMeta.radius;
    const team = baseMeta.team || midMeta.team || topMeta.team || null;
    const ownerName = topMeta.ownerName || midMeta.ownerName || baseMeta.ownerName || 'Сніговик';

    const baseDecor = baseMeta.decor ? baseMeta.decor.slice() : [];
    const midDecor = midMeta.decor ? midMeta.decor.slice() : [];
    const topDecor = topMeta.decor ? topMeta.decor.slice() : [];
    const baseId = baseMeta.id;
    const midId = midMeta.id;
    const topId = topMeta.id;

    // Remove the 3 independent loose bodies from the pool & Matter world
    for (const m of [baseMeta, midMeta, topMeta]) {
      Matter.Composite.remove(this.world, m.body);
      this.entities.delete(m.body.id);
    }

    const filter = this._getBallCollisionFilter(team);
    const p1 = Matter.Bodies.circle(basePos.x, basePos.y, baseR, { label: 'snowman_entity_part' });
    const p2 = Matter.Bodies.circle(midPos.x, midPos.y, midR, { label: 'snowman_entity_part' });
    const p3 = Matter.Bodies.circle(topPos.x, topPos.y, topR, { label: 'snowman_entity_part' });

    const compoundBody = Matter.Body.create({
      parts: [p1, p2, p3],
      isStatic: false,
      friction: 0.92,
      restitution: 0.08,
      label: 'snowman_entity',
      collisionFilter: filter,
    });
    Matter.Body.setStatic(compoundBody, true);

    const cls = determineSnowmanClass(baseR, midR, topR);
    const snowmanId = this.nextSnowmanId++;
    const cy = compoundBody.position.y;
    const cx = compoundBody.position.x;

    const entity = {
      id: snowmanId,
      kind: 'snowman_entity',
      body: compoundBody,
      classKey: cls.key,
      icon: cls.icon,
      title: cls.title,
      color: cls.color,
      hp: cls.maxHp,
      maxHp: cls.maxHp,
      armor: cls.armor,
      cooldown: cls.cooldown,
      castCount: 0,
      nextPowerAt: Date.now() + 1500 + Math.random() * 1100,
      team,
      ownerName,
      parts: [
        { id: baseId, offsetX: basePos.x - cx, offsetY: basePos.y - cy, radius: baseR, decor: baseDecor },
        { id: midId, offsetX: midPos.x - cx, offsetY: midPos.y - cy, radius: midR, decor: midDecor },
        { id: topId, offsetX: topPos.x - cx, offsetY: topPos.y - cy, radius: topR, decor: topDecor },
      ],
      createdAt: Date.now(),
    };

    Matter.Composite.add(this.world, compoundBody);
    this.entities.set(compoundBody.id, entity);
    this.snowmen.set(snowmanId, entity);

    this.events.push({
      type: 'snowman_complete',
      x: cx,
      y: topPos.y,
      snowmanId,
      classKey: cls.key,
      icon: cls.icon,
      title: cls.title,
    });

    return entity;
  }

  _checkSnowmanCompletion(topMeta) {
    if (!topMeta || !topMeta.body.isStatic || topMeta.layer !== 3) return null;
    if (typeof topMeta.supportId !== 'number') return null;

    const midMeta = this._findBallByEntityId(topMeta.supportId);
    if (!midMeta || !midMeta.body.isStatic || midMeta.layer !== 2) return null;
    if (typeof midMeta.supportId !== 'number') return null;

    const baseMeta = this._findBallByEntityId(midMeta.supportId);
    if (!baseMeta || !baseMeta.body.isStatic || baseMeta.layer !== 1) return null;
    if (baseMeta.supportId !== 'ground') return null;

    if (midMeta.radius > baseMeta.radius || topMeta.radius > midMeta.radius) {
      return null;
    }

    return this._assembleSnowmanEntity(baseMeta, midMeta, topMeta);
  }

  _trySettleOnGround(meta, now) {
    if (meta.body.isStatic || meta.decayState === 'melting' || now < (meta.knockedUntil || 0)) return;
    if (meta.body.position.y >= GROUND_Y - meta.radius - 3 && Math.hypot(meta.body.velocity.x, meta.body.velocity.y) < 6) {
      Matter.Body.setPosition(meta.body, {
        x: clamp(meta.body.position.x, meta.radius + 15, this.worldWidth - meta.radius - 15),
        y: GROUND_Y - meta.radius,
      });
      Matter.Body.setVelocity(meta.body, { x: 0, y: 0 });
      Matter.Body.setAngularVelocity(meta.body, 0);
      Matter.Body.setStatic(meta.body, true);
      meta.supportId = 'ground';
      meta.layer = 1;
      meta.idleTimer = 0;
    }
  }

  _trySettleOnBall(upperMeta, lowerMeta, now) {
    if (upperMeta.body.isStatic || !lowerMeta.body.isStatic) return;
    if (upperMeta.decayState === 'melting' || lowerMeta.decayState === 'melting') return;
    if (now < (upperMeta.knockedUntil || 0)) return;

    const dx = upperMeta.body.position.x - lowerMeta.body.position.x;
    const dy = lowerMeta.body.position.y - upperMeta.body.position.y;
    const dist = Math.hypot(
      upperMeta.body.position.x - lowerMeta.body.position.x,
      upperMeta.body.position.y - lowerMeta.body.position.y
    );

    if (dy <= 4 || dist > upperMeta.radius + lowerMeta.radius + SNAP_RADIUS) return;

    // Layer 3 (Small Head) ignores bare Layer 1 Base without a Torso!
    const upperSize = classifyBallSize(upperMeta.radius);
    if (lowerMeta.layer === 1 && upperSize === 'S' && !lowerMeta.hasTorso) {
      return;
    }

    // Layer 2 snaps onto Layer 1 (auto-centered X, zeroed velocity)
    if (lowerMeta.layer === 1 && !lowerMeta.hasTorso && upperMeta.radius <= lowerMeta.radius) {
      Matter.Body.setPosition(upperMeta.body, {
        x: lowerMeta.body.position.x,
        y: lowerMeta.body.position.y - lowerMeta.radius - upperMeta.radius,
      });
      Matter.Body.setVelocity(upperMeta.body, { x: 0, y: 0 });
      Matter.Body.setAngularVelocity(upperMeta.body, 0);
      Matter.Body.setStatic(upperMeta.body, true);
      upperMeta.supportId = lowerMeta.id;
      upperMeta.layer = 2;
      upperMeta.idleTimer = 0;
      lowerMeta.hasTorso = true;
      lowerMeta.idleTimer = 0;
      return;
    }

    // Layer 3 snaps onto Layer 2 (auto-centered X, zeroed velocity -> immediately assembles SnowmanEntity)
    if (lowerMeta.layer === 2 && !lowerMeta.hasHead && upperMeta.radius <= lowerMeta.radius) {
      Matter.Body.setPosition(upperMeta.body, {
        x: lowerMeta.body.position.x,
        y: lowerMeta.body.position.y - lowerMeta.radius - upperMeta.radius,
      });
      Matter.Body.setVelocity(upperMeta.body, { x: 0, y: 0 });
      Matter.Body.setAngularVelocity(upperMeta.body, 0);
      Matter.Body.setStatic(upperMeta.body, true);
      upperMeta.supportId = lowerMeta.id;
      upperMeta.layer = 3;
      upperMeta.idleTimer = 0;
      lowerMeta.hasHead = true;
      lowerMeta.idleTimer = 0;
      this._checkSnowmanCompletion(upperMeta);
    }
  }

  _wakeSupportedAbove(parentId, now) {
    for (const meta of this.entities.values()) {
      if (meta.kind === 'snowman_ball' && meta.supportId === parentId) {
        meta.supportId = null;
        meta.layer = 1;
        meta.hasTorso = false;
        meta.hasHead = false;
        meta.idleTimer = 0;
        meta.knockedUntil = now + 1800;
        if (meta.body.isStatic) {
          Matter.Body.setStatic(meta.body, false);
        }
        Matter.Body.setAngularVelocity(meta.body, (Math.random() - 0.5) * 0.12);
        this._wakeSupportedAbove(meta.id, now);
      }
    }
  }

  _knockBall(meta, hitVx, hitVy, now) {
    if (meta.supportId && typeof meta.supportId === 'number') {
      const parent = this._findBallByEntityId(meta.supportId);
      if (parent) {
        if (meta.layer === 2) parent.hasTorso = false;
        if (meta.layer === 3) parent.hasHead = false;
      }
    }
    meta.supportId = null;
    meta.layer = 1;
    meta.idleTimer = 0;
    meta.knockedUntil = now + 1800;
    if (meta.body.isStatic) {
      Matter.Body.setStatic(meta.body, false);
    }
    const pushVx = clamp(hitVx * 0.34, -8.5, 8.5);
    const pushVy = clamp(hitVy * 0.22 - 1.1, -7.5, 1.5);
    Matter.Body.setVelocity(meta.body, {
      x: meta.body.velocity.x + pushVx,
      y: meta.body.velocity.y + pushVy,
    });
    Matter.Body.setAngularVelocity(meta.body, clamp(pushVx * 0.025, -0.22, 0.22));
    this._wakeSupportedAbove(meta.id, now);
  }

  touchBallsNearPlayers(players) {
    for (const meta of this.entities.values()) {
      if (meta.kind !== 'snowman_ball' || meta.decayState === 'melting') continue;
      for (const p of players) {
        if (!p.isMoving) continue;
        const dx = Math.abs(p.x - meta.body.position.x);
        const dy = Math.abs((p.y ?? GROUND_Y) - 24 - meta.body.position.y);
        if (dx <= meta.radius + 26 && dy <= meta.radius + 36) {
          meta.idleTimer = 0;
          break;
        }
      }
    }
  }

  clearDynamicBodies() {
    for (const meta of this.entities.values()) {
      Matter.Composite.remove(this.world, meta.body);
    }
    this.entities.clear();
    this.snowmen.clear();
    this.puddles = [];
    this.duelWinner = null;
    this.coopBuilt = false;
  }

  resetForMode(mode = this.mode) {
    this.mode = mode;
    this.clearDynamicBodies();
    this.scores = { left: 0, right: 0 };

    if (mode === 'massive') {
      const w = this.worldWidth;
      this.spawnPresetSnowman(Math.round(w * 0.16), 'left', 'Синій-1');
      this.spawnPresetSnowman(Math.round(w * 0.34), 'left', 'Синій-2');
      this.spawnPresetSnowman(Math.round(w * 0.66), 'right', 'Червоний-1');
      this.spawnPresetSnowman(Math.round(w * 0.84), 'right', 'Червоний-2');
    } else if (mode === 'duel') {
      this.spawnPresetSnowman(Math.round(this.worldWidth * 0.19), 'left', 'Синій');
      this.spawnPresetSnowman(Math.round(this.worldWidth * 0.81), 'right', 'Червоний');
    } else if (mode === 'coop') {
      this.placeSnowmanBall({
        x: this.worldWidth / 2,
        y: GROUND_Y - 38,
        radius: BALL_SIZES.large,
        ownerId: 'system',
        ownerName: 'Спільний',
        decor: [],
      });
    } else {
      this.spawnPresetSnowman(this.worldWidth / 2, null, 'Стартовий');
    }
  }

  spawnPresetSnowman(x, team = null, ownerName = 'Сніговик') {
    this.placeSnowmanBall({
      x,
      y: GROUND_Y - 36,
      radius: 36,
      ownerId: 'system',
      ownerName,
      team,
      decor: ['buttons'],
    });
    this.placeSnowmanBall({
      x,
      y: GROUND_Y - 98,
      radius: 26,
      ownerId: 'system',
      ownerName,
      team,
      decor: ['scarf'],
    });
    this.placeSnowmanBall({
      x,
      y: GROUND_Y - 142,
      radius: 18,
      ownerId: 'system',
      ownerName,
      team,
      decor: ['eyes', 'carrot', 'hat'],
    });
  }

  _findSnapCandidate(x, y, r) {
    const sizeClass = classifyBallSize(r);
    let best = null;
    let bestDist = Infinity;

    for (const other of this.entities.values()) {
      if (other.kind !== 'snowman_ball' || !other.body.isStatic || other.decayState === 'melting') {
        continue;
      }

      // 1) Equal-size merge onto Layer 1 (or Layer 2 if <= grandparent)
      if (classifyBallSize(other.radius) === sizeClass && sizeClass !== 'XL') {
        const targetY = other.body.position.y - other.radius - r;
        const dist = Math.hypot(x - other.body.position.x, y - targetY);
        if (dist <= SNAP_RADIUS && dist < bestDist) {
          bestDist = dist;
          best = { type: 'merge', target: other };
          continue;
        }
      }

      // 2) Staged Layer 2 -> Layer 1 (Base without Torso)
      if (other.layer === 1 && !other.hasTorso) {
        // Head isolation: Small (S) cannot snap onto bare Layer 1 without Torso!
        if (sizeClass === 'S') continue;
        if (r <= other.radius) {
          const targetY = other.body.position.y - other.radius - r;
          const dist = Math.hypot(x - other.body.position.x, y - targetY);
          if (dist <= SNAP_RADIUS && dist < bestDist) {
            bestDist = dist;
            best = { type: 'layer2', target: other };
          }
        }
        continue;
      }

      // 3) Staged Layer 3 (Head) -> Layer 2 (Torso already anchored on Base)
      if (other.layer === 2 && !other.hasHead && r <= other.radius) {
        const targetY = other.body.position.y - other.radius - r;
        const dist = Math.hypot(x - other.body.position.x, y - targetY);
        if (dist <= SNAP_RADIUS && dist < bestDist) {
          bestDist = dist;
          best = { type: 'layer3', target: other };
        }
      }
    }

    return best;
  }

  placeSnowmanBall({
    x,
    y,
    radius = 26,
    ownerId,
    ownerName,
    team = null,
    decor = [],
    strictSupport = false,
  }) {
    let snowmanBallCount = 0;
    let teamBallCount = 0;
    for (const meta of this.entities.values()) {
      if (meta.kind === 'snowman_ball' && meta.decayState !== 'melting') {
        snowmanBallCount++;
        if (team && meta.team === team) teamBallCount++;
      } else if (meta.kind === 'snowman_entity' && team && meta.team === team) {
        teamBallCount += 3;
      }
    }
    const maxTotalBalls = this.maxPlayers >= 50 ? 90 : this.maxPlayers >= 25 ? 65 : 45;
    const maxTeamBalls = this.maxPlayers >= 50 ? 36 : this.maxPlayers >= 25 ? 24 : 12;
    if (snowmanBallCount >= maxTotalBalls) {
      return null;
    }
    if (strictSupport && this.isBattleMode() && team && teamBallCount >= maxTeamBalls) {
      return null;
    }

    let r = clamp(Number(radius) || 26, 14, 54);
    let clampedX = clamp(Number(x) || this.worldWidth / 2, r + 15, this.worldWidth - r - 15);
    let clampedY = clamp(Number(y) || GROUND_Y - r, 80, GROUND_Y - r);
    let mergedDecor = Array.isArray(decor) ? decor.slice(0, 6) : [];
    let mergedFrom = null;
    let layer = 1;
    let supportId = null;
    let parentBall = null;

    // Staged Snapping check within R_snap = 75px
    const snap = this._findSnapCandidate(clampedX, clampedY, r);
    if (snap) {
      if (snap.type === 'merge') {
        const target = snap.target;
        const upgradedR = getMergedRadius(r);
        const grandparent =
          typeof target.supportId === 'number' ? this._findBallByEntityId(target.supportId) : null;
        if (upgradedR && (!grandparent || upgradedR <= grandparent.radius)) {
          mergedFrom = target;
          r = upgradedR;
          clampedX = clamp(target.body.position.x, r + 15, this.worldWidth - r - 15);
          supportId = target.supportId;
          layer = target.layer;
          clampedY = grandparent ? grandparent.body.position.y - grandparent.radius - r : GROUND_Y - r;
          mergedDecor = Array.from(new Set([...(target.decor || []), ...mergedDecor])).slice(0, 6);
          if (grandparent) grandparent.idleTimer = 0;
          Matter.Composite.remove(this.world, target.body);
          this.entities.delete(target.body.id);
        }
      } else if (snap.type === 'layer2' || snap.type === 'layer3') {
        parentBall = snap.target;
        clampedX = parentBall.body.position.x; // Lock horizontal axis centered over anchor
        clampedY = parentBall.body.position.y - parentBall.radius - r;
        supportId = parentBall.id;
        layer = snap.type === 'layer2' ? 2 : 3;
        parentBall.idleTimer = 0;
        if (snap.type === 'layer2') parentBall.hasTorso = true;
        if (snap.type === 'layer3') parentBall.hasHead = true;
      }
    }

    // If not snapped to a ball, check ground placement (Layer 1 anchor)
    if (!mergedFrom && !parentBall) {
      if (strictSupport) {
        // Strict player placement: reject if ground spot is already occupied (no sideways teleporting!)
        for (const other of this.entities.values()) {
          if (other.kind === 'snowman_ball' && other.decayState !== 'melting') {
            const dist = Math.hypot(clampedX - other.body.position.x, clampedY - other.body.position.y);
            if (dist < r + other.radius - 2) {
              return null;
            }
          } else if (other.kind === 'snowman_entity') {
            const dx = Math.abs(clampedX - other.body.position.x);
            if (dx < r + other.parts[0].radius - 2 && clampedY >= GROUND_Y - r - 25) {
              return null;
            }
          }
        }
      } else {
        // Non-strict placement (e.g. bot/system): gently separate overlap
        for (let pass = 0; pass < 4; pass++) {
          for (const other of this.entities.values()) {
            if (other.kind === 'snowman_ball' && other.decayState !== 'melting') {
              const dx = clampedX - other.body.position.x;
              const dy = clampedY - other.body.position.y;
              const dist = Math.hypot(dx, dy);
              const minDist = r + other.radius;
              if (dist < minDist - 0.25) {
                const pushDir = dx >= 0 ? 1 : -1;
                clampedX = clamp(other.body.position.x + pushDir * minDist, r + 15, this.worldWidth - r - 15);
              }
            } else if (other.kind === 'snowman_entity') {
              const dx = clampedX - other.body.position.x;
              const minDist = r + other.parts[0].radius;
              if (Math.abs(dx) < minDist - 0.25 && clampedY >= GROUND_Y - r - 20) {
                const pushDir = dx >= 0 ? 1 : -1;
                clampedX = clamp(other.body.position.x + pushDir * minDist, r + 15, this.worldWidth - r - 15);
              }
            }
          }
        }
      }

      if (clampedY >= GROUND_Y - r - 2) {
        clampedY = GROUND_Y - r;
        supportId = 'ground';
        layer = 1;
      } else if (strictSupport) {
        return null; // Reject mid-air placement when not snapped to Layer 1/Layer 2
      }
    }

    const body = Matter.Bodies.circle(clampedX, clampedY, r, {
      isStatic: false,
      friction: 0.92,
      frictionStatic: 1.4,
      frictionAir: 0.03,
      restitution: 0.08,
      density: 0.0024,
      label: 'snowman_ball',
      collisionFilter: this._getBallCollisionFilter(team),
    });

    if (supportId !== null) {
      Matter.Body.setStatic(body, true);
    }

    const maxHp = Math.round(r * 3.8);
    const meta = {
      id: this.nextEntityId++,
      kind: 'snowman_ball',
      body,
      radius: r,
      hp: maxHp,
      maxHp,
      layer,
      hasTorso: false,
      hasHead: false,
      supportId,
      knockedUntil: 0,
      idleTimer: 0,
      idleDuration: this.idleDecayMs,
      decayState: 'active',
      meltTimer: 0,
      meltDuration: this.meltDurationMs,
      scale: 1.0,
      ownerId,
      ownerName,
      team,
      decor: mergedDecor,
      isSecretXL: r >= 48,
      createdAt: Date.now(),
    };

    Matter.Composite.add(this.world, body);
    this.entities.set(body.id, meta);

    if (mergedFrom) {
      this.events.push({
        type: 'ball_merge',
        x: clampedX,
        y: clampedY,
        radius: r,
        isSecret: r >= 48,
      });
    } else {
      this.events.push({
        type: 'place',
        x: clampedX,
        y: clampedY,
        radius: r,
      });
    }

    if (meta.layer === 3) {
      const assembled = this._checkSnowmanCompletion(meta);
      if (assembled) return assembled;
    }

    return meta;
  }

  addDecoration(entityId, decorType) {
    const allowed = new Set(['carrot', 'eyes', 'hat', 'scarf', 'buttons', 'bucket']);
    if (!allowed.has(decorType)) return false;

    const toggleInArray = (arr) => {
      if (arr.includes(decorType)) {
        return arr.filter((d) => d !== decorType);
      }
      const next =
        decorType === 'hat' || decorType === 'bucket'
          ? arr.filter((d) => d !== 'hat' && d !== 'bucket')
          : arr.slice();
      next.push(decorType);
      return next;
    };

    for (const meta of this.entities.values()) {
      if (meta.kind === 'snowman_ball' && meta.id === entityId && meta.decayState !== 'melting') {
        meta.decor = toggleInArray(meta.decor);
        meta.idleTimer = 0;
        return true;
      }
      if (meta.kind === 'snowman_entity') {
        const part = meta.parts.find((p) => p.id === entityId);
        if (part) {
          part.decor = toggleInArray(part.decor);
          return true;
        }
      }
    }
    return false;
  }

  throwSnowball({
    x,
    y,
    vx,
    vy,
    radius = 11,
    ownerId,
    ownerName,
    team = null,
    color = '#ffffff',
    projType = 'normal',
    damageMult = 1.0,
    frictionAir = SNOWBALL_AIR_FRICTION,
    density = 0.0022,
  }) {
    let activeSnowballs = 0;
    for (const meta of this.entities.values()) {
      if (meta.kind === 'snowball') activeSnowballs++;
    }
    const maxSnowballs = this.maxPlayers >= 25 ? 70 : 34;
    if (activeSnowballs >= maxSnowballs) return null;

    const r = clamp(Number(radius) || 11, 7, 20);
    const speed = Math.hypot(vx, vy);
    const maxSpeed = 29;
    let finalVx = Number(vx) || 0;
    let finalVy = Number(vy) || 0;
    if (speed > maxSpeed) {
      const scale = maxSpeed / speed;
      finalVx *= scale;
      finalVy *= scale;
    }

    const projCategory =
      team === 'left'
        ? COLLISION_CAT.LEFT_PROJ
        : team === 'right'
        ? COLLISION_CAT.RIGHT_PROJ
        : COLLISION_CAT.NEUTRAL_PROJ;
    const projMask =
      team === 'left'
        ? COLLISION_CAT.WORLD | COLLISION_CAT.RIGHT_BALL | COLLISION_CAT.NEUTRAL_BALL
        : team === 'right'
        ? COLLISION_CAT.WORLD | COLLISION_CAT.LEFT_BALL | COLLISION_CAT.NEUTRAL_BALL
        : COLLISION_CAT.WORLD |
          COLLISION_CAT.LEFT_BALL |
          COLLISION_CAT.RIGHT_BALL |
          COLLISION_CAT.NEUTRAL_BALL;

    const body = Matter.Bodies.circle(
      clamp(x, 20, this.worldWidth - 20),
      clamp(y, 20, GROUND_Y - r - 2),
      r,
      {
        friction: 0.4,
        frictionAir,
        restitution: projType === 'boulder' ? 0.15 : 0.25,
        density,
        label: 'snowball',
        collisionFilter: {
          category: projCategory,
          mask: projMask,
        },
      }
    );

    Matter.Body.setVelocity(body, { x: finalVx, y: finalVy });

    const meta = {
      id: this.nextEntityId++,
      kind: 'snowball',
      projType,
      damageMult,
      body,
      radius: r,
      ownerId,
      ownerName,
      team,
      color,
      groundBounces: 0,
      createdAt: Date.now(),
      toRemove: false,
    };

    Matter.Composite.add(this.world, body);
    this.entities.set(body.id, meta);

    this.events.push({
      type: 'throw',
      x: body.position.x,
      y: body.position.y,
      vx: finalVx,
      vy: finalVy,
    });

    return meta;
  }

  _computeBallisticVelocity(startX, startY, targetX, targetY, speedDiv, jitterX = 0.7, extraVy = 0) {
    const dx = targetX - startX;
    const dy = targetY - startY;
    const dist = Math.abs(dx);
    const gPerFrame = 0.277;
    const tFrames = clamp(dist / speedDiv, 16, 62);
    const vx = dx / tFrames + (Math.random() - 0.5) * jitterX;
    const vy = (dy - 0.5 * gPerFrame * tFrames * tFrames) / tFrames + extraVy;
    return { vx, vy };
  }

  _getSnowmanHeadWorld(sm) {
    const top = sm.parts[2];
    const mid = sm.parts[1];
    return {
      headX: sm.body.position.x + top.offsetX,
      headY: sm.body.position.y + top.offsetY,
      headR: top.radius,
      midX: sm.body.position.x + mid.offsetX,
      midY: sm.body.position.y + mid.offsetY,
    };
  }

  _stepSnowmanPowers(now) {
    if (!this.isBattleMode() || this.duelWinner) return;

    const enemyTargets = [];
    for (const m of this.entities.values()) {
      if (m.kind === 'snowman_ball' && m.team && m.decayState !== 'melting') {
        enemyTargets.push({ x: m.body.position.x, y: m.body.position.y, team: m.team });
      } else if (m.kind === 'snowman_entity' && m.team) {
        const { midX, midY } = this._getSnowmanHeadWorld(m);
        enemyTargets.push({ x: midX, y: midY, team: m.team });
      }
    }

    for (const sm of this.snowmen.values()) {
      if (!sm.team || now < sm.nextPowerAt) continue;
      sm.nextPowerAt = now + sm.cooldown + (Math.random() - 0.5) * 350;
      sm.castCount = (sm.castCount || 0) + 1;

      const { headX, headY, headR, midX } = this._getSnowmanHeadWorld(sm);

      if (sm.classKey === 'titan') {
        if (sm.hp < sm.maxHp) {
          sm.hp = Math.min(sm.maxHp, sm.hp + 9);
          this.events.push({
            type: 'power_heal',
            x: midX,
            y: headY - headR - 10,
            snowmanId: sm.id,
          });
        }
        continue;
      }

      if (sm.classKey === 'emperor' && sm.hp < sm.maxHp) {
        sm.hp = Math.min(sm.maxHp, sm.hp + 10);
        this.events.push({
          type: 'power_heal',
          x: midX,
          y: headY - headR - 10,
          snowmanId: sm.id,
        });
      }

      const targets = enemyTargets.filter((t) => t.team !== sm.team);
      if (!targets.length) continue;

      targets.sort((a, b) => Math.abs(a.x - headX) - Math.abs(b.x - headX));
      const pickPool =
        sm.classKey === 'warrior' || sm.classKey === 'emperor'
          ? targets.slice(0, Math.min(3, targets.length))
          : targets;
      const target = pickPool[Math.floor(Math.random() * pickPool.length)];

      const dir = target.x >= headX ? 1 : -1;
      const startX = headX + dir * (headR + 20);
      const startY = headY - 4;

      if (sm.classKey === 'warrior' || sm.classKey === 'emperor') {
        const isEmp = sm.classKey === 'emperor';
        const speedDiv = (isEmp ? 12.2 : 11.2) + Math.random() * 2.4;
        const { vx, vy } = this._computeBallisticVelocity(startX, startY, target.x, target.y, speedDiv, 0.9);
        this.throwSnowball({
          x: startX,
          y: startY,
          vx,
          vy,
          radius: isEmp ? 18 : 16,
          projType: 'boulder',
          damageMult: isEmp ? 1.75 : 1.55,
          density: 0.0036,
          ownerId: `snowman-${sm.id}`,
          ownerName: sm.title,
          team: sm.team,
          color: sm.color,
        });
        this.events.push({ type: 'power_cast', x: startX, y: startY, classKey: sm.classKey });
      } else if (sm.classKey === 'scout') {
        const shots = Math.random() < 0.35 ? 2 : 1;
        for (let i = 0; i < shots; i++) {
          const tPick = i === 0 ? target : pickPool[Math.floor(Math.random() * pickPool.length)];
          const speedDiv = 17.5 + Math.random() * 3.0;
          const { vx, vy } = this._computeBallisticVelocity(
            startX,
            startY - i * 8,
            tPick.x,
            tPick.y,
            speedDiv,
            0.55,
            i * -0.45
          );
          this.throwSnowball({
            x: startX,
            y: startY - i * 8,
            vx,
            vy,
            radius: 8,
            projType: 'dart',
            damageMult: 0.85,
            frictionAir: 0.0018,
            ownerId: `snowman-${sm.id}`,
            ownerName: sm.title,
            team: sm.team,
            color: sm.color,
          });
        }
        this.events.push({ type: 'power_cast', x: startX, y: startY, classKey: 'scout' });
      } else if (sm.classKey === 'mage') {
        const isUltimate = sm.castCount % 3 === 0;
        if (isUltimate) {
          const { vx, vy } = this._computeBallisticVelocity(startX, startY - 14, target.x, target.y, 10.2, 0.4, -0.8);
          this.throwSnowball({
            x: startX,
            y: startY - 14,
            vx,
            vy,
            radius: 19,
            projType: 'meteor',
            damageMult: 1.85,
            density: 0.0034,
            ownerId: `snowman-${sm.id}`,
            ownerName: sm.title,
            team: sm.team,
            color: '#e879f9',
          });
          for (let s = 0; s < 2; s++) {
            const tShard = targets[Math.floor(Math.random() * targets.length)];
            const shardVel = this._computeBallisticVelocity(
              startX,
              startY - 22,
              tShard.x,
              tShard.y,
              12.5 + s * 1.5,
              1.6,
              -1.6
            );
            this.throwSnowball({
              x: startX,
              y: startY - 22,
              vx: shardVel.vx,
              vy: shardVel.vy,
              radius: 9,
              projType: 'orb',
              damageMult: 0.8,
              ownerId: `snowman-${sm.id}`,
              ownerName: sm.title,
              team: sm.team,
              color: sm.color,
            });
          }
          this.events.push({
            type: 'power_ult',
            x: headX,
            y: headY - headR - 12,
            snowmanId: sm.id,
          });
        } else {
          for (let i = 0; i < 2; i++) {
            const { vx, vy } = this._computeBallisticVelocity(
              startX,
              startY - i * 10,
              target.x,
              target.y,
              13.2 + Math.random() * 2.2,
              1.1,
              i === 1 ? -1.8 : 0
            );
            this.throwSnowball({
              x: startX,
              y: startY - i * 10,
              vx,
              vy,
              radius: 10,
              projType: 'orb',
              damageMult: 0.95,
              ownerId: `snowman-${sm.id}`,
              ownerName: sm.title,
              team: sm.team,
              color: sm.color,
            });
          }
          this.events.push({ type: 'power_cast', x: startX, y: startY, classKey: 'mage' });
        }
      }
    }
  }

  _stepDecayAndPuddles(now, dtMs) {
    for (const [bodyId, meta] of this.entities.entries()) {
      if (meta.kind !== 'snowman_ball') continue;

      if (meta.decayState === 'active') {
        const speed = Math.hypot(meta.body.velocity.x, meta.body.velocity.y);
        const onGroundOrAnchored =
          meta.body.position.y >= GROUND_Y - meta.radius - 3 || meta.supportId !== null;
        if (onGroundOrAnchored && speed < 0.28) {
          meta.idleTimer += dtMs;
          if (meta.idleTimer >= meta.idleDuration) {
            meta.decayState = 'melting';
            meta.meltTimer = 0;
            // Disable collisions while melting so players/snowballs don't collide with disappearing sphere
            meta.body.collisionFilter.mask = 0;
            meta.body.collisionFilter.category = 0;
            meta.body.isSensor = true;
            if (meta.supportId && typeof meta.supportId === 'number') {
              const parent = this._findBallByEntityId(meta.supportId);
              if (parent) {
                if (meta.layer === 2) parent.hasTorso = false;
                if (meta.layer === 3) parent.hasHead = false;
              }
            }
            this._wakeSupportedAbove(meta.id, now);
          }
        } else {
          meta.idleTimer = 0;
        }
      } else if (meta.decayState === 'melting') {
        meta.meltTimer += dtMs;
        const progress = clamp(meta.meltTimer / meta.meltDuration, 0, 1);
        meta.scale = Math.max(0, 1 - progress);
        if (progress >= 1) {
          // Spawn flat 2D puddle artifact at ground surface and remove ball completely from memory
          this.puddles.push({
            id: this.nextPuddleId++,
            x: meta.body.position.x,
            y: GROUND_Y,
            width: meta.radius * 2.3,
            opacity: 0.6,
            ageMs: 0,
            fadeDurationMs: this.puddleDurationMs,
          });
          Matter.Composite.remove(this.world, meta.body);
          this.entities.delete(bodyId);
        }
      }
    }

    // Fade out puddles and purge expired puddles from memory
    for (let i = this.puddles.length - 1; i >= 0; i--) {
      const p = this.puddles[i];
      p.ageMs += dtMs;
      if (p.ageMs >= p.fadeDurationMs) {
        this.puddles.splice(i, 1);
        continue;
      }
      const holdMs = p.fadeDurationMs * 0.25;
      if (p.ageMs <= holdMs) {
        p.opacity = 0.6;
      } else {
        const fadeRatio = (p.ageMs - holdMs) / (p.fadeDurationMs - holdMs);
        p.opacity = Math.max(0, 0.6 * (1 - fadeRatio));
      }
    }
  }

  step() {
    Matter.Engine.update(this.engine, FIXED_DT);

    const now = Date.now();
    this._stepSnowmanPowers(now);
    this._stepDecayAndPuddles(now, FIXED_DT);

    for (const [bodyId, meta] of this.entities.entries()) {
      if (meta.kind === 'snowman_entity') continue;

      if (
        meta.kind === 'snowman_ball' &&
        meta.decayState === 'active' &&
        !meta.body.isStatic &&
        now > (meta.knockedUntil || 0) &&
        meta.body.position.y >= GROUND_Y - meta.radius - 2
      ) {
        const speed = Math.hypot(meta.body.velocity.x, meta.body.velocity.y);
        if (speed < 0.35) {
          Matter.Body.setPosition(meta.body, {
            x: clamp(meta.body.position.x, meta.radius + 15, this.worldWidth - meta.radius - 15),
            y: GROUND_Y - meta.radius,
          });
          Matter.Body.setVelocity(meta.body, { x: 0, y: 0 });
          Matter.Body.setAngularVelocity(meta.body, 0);
          Matter.Body.setStatic(meta.body, true);
          meta.supportId = 'ground';
          meta.layer = 1;
        }
      }

      const outOfBounds =
        meta.body.position.y > WORLD_HEIGHT + 120 ||
        meta.body.position.x < -120 ||
        meta.body.position.x > this.worldWidth + 120;

      const expiredSnowball = meta.kind === 'snowball' && now - meta.createdAt > 7000;

      if (meta.toRemove || outOfBounds || expiredSnowball) {
        if (meta.kind === 'snowman_ball') {
          this._wakeSupportedAbove(meta.id, now);
        }
        Matter.Composite.remove(this.world, meta.body);
        this.entities.delete(bodyId);
      }
    }

    this._evaluateModeState();
  }

  _evaluateModeState() {
    if (this.isBattleMode() && !this.duelWinner) {
      let leftCount = 0;
      let rightCount = 0;
      for (const meta of this.entities.values()) {
        if (meta.kind === 'snowman_ball' && meta.decayState !== 'melting') {
          if (meta.team === 'left' || (!meta.team && meta.body.position.x < this.worldWidth / 2)) {
            leftCount++;
          } else if (meta.team === 'right' || (!meta.team && meta.body.position.x >= this.worldWidth / 2)) {
            rightCount++;
          }
        } else if (meta.kind === 'snowman_entity') {
          if (meta.team === 'left' || (!meta.team && meta.body.position.x < this.worldWidth / 2)) {
            leftCount += 3;
          } else if (meta.team === 'right' || (!meta.team && meta.body.position.x >= this.worldWidth / 2)) {
            rightCount += 3;
          }
        }
      }
      if (leftCount === 0 && rightCount > 0) {
        this.duelWinner = 'right';
      } else if (rightCount === 0 && leftCount > 0) {
        this.duelWinner = 'left';
      }
    }
  }

  getCoopHeight() {
    let minY = GROUND_Y;
    let centerCount = 0;
    for (const meta of this.entities.values()) {
      if (meta.kind === 'snowman_ball' && meta.decayState !== 'melting' && Math.abs(meta.body.position.x - this.worldWidth / 2) < 160) {
        centerCount++;
        const topY = meta.body.position.y - meta.radius;
        if (topY < minY) minY = topY;
      } else if (meta.kind === 'snowman_entity' && Math.abs(meta.body.position.x - this.worldWidth / 2) < 160) {
        centerCount++;
        const topPart = meta.parts[2];
        const topY = meta.body.position.y + topPart.offsetY - topPart.radius;
        if (topY < minY) minY = topY;
      }
    }
    return centerCount > 0 ? Math.max(0, Math.round(GROUND_Y - minY)) : 0;
  }

  getSnapshot() {
    const bodies = [];
    for (const meta of this.entities.values()) {
      if (meta.kind === 'snowman_entity') continue;
      bodies.push({
        id: meta.id,
        kind: meta.kind,
        projType: meta.projType || 'normal',
        x: Math.round(meta.body.position.x * 10) / 10,
        y: Math.round(meta.body.position.y * 10) / 10,
        vx: meta.kind === 'snowball' ? Math.round(meta.body.velocity.x * 10) / 10 : 0,
        vy: meta.kind === 'snowball' ? Math.round(meta.body.velocity.y * 10) / 10 : 0,
        angle: Math.round(meta.body.angle * 1000) / 1000,
        radius: meta.radius,
        scale: meta.scale !== undefined ? Math.round(meta.scale * 1000) / 1000 : 1,
        decayState: meta.decayState || 'active',
        hp: meta.hp,
        maxHp: meta.maxHp,
        layer: meta.layer || 1,
        hasTorso: Boolean(meta.hasTorso),
        hasHead: Boolean(meta.hasHead),
        supportId: meta.supportId || null,
        team: meta.team,
        decor: meta.decor,
        ownerName: meta.ownerName,
      });
    }

    const snowmen = Array.from(this.snowmen.values()).map((s) => ({
      id: s.id,
      classKey: s.classKey,
      icon: s.icon,
      title: s.title,
      color: s.color,
      hp: s.hp,
      maxHp: s.maxHp,
      team: s.team,
      parts: s.parts.map((p) => ({
        id: p.id,
        x: Math.round((s.body.position.x + p.offsetX) * 10) / 10,
        y: Math.round((s.body.position.y + p.offsetY) * 10) / 10,
        radius: p.radius,
        decor: p.decor,
      })),
    }));

    const puddles = this.puddles.map((p) => ({
      id: p.id,
      x: Math.round(p.x * 10) / 10,
      y: p.y,
      width: Math.round(p.width * 10) / 10,
      opacity: Math.round(p.opacity * 100) / 100,
    }));

    const events = this.events;
    this.events = [];

    return {
      mode: this.mode,
      worldWidth: this.worldWidth,
      bodies,
      snowmen,
      puddles,
      events,
      scores: this.scores,
      duelWinner: this.duelWinner,
      coopHeight: this.mode === 'coop' ? this.getCoopHeight() : 0,
      coopGoalHeight: this.coopGoalHeight,
    };
  }
}

module.exports = {
  RoomPhysics,
  WORLD_WIDTH,
  WORLD_HEIGHT,
  GROUND_Y,
  GRAVITY_Y,
  GRAVITY_SCALE,
  FIXED_DT,
  SNOWBALL_AIR_FRICTION,
  BALL_SIZES,
  SNAP_RADIUS,
};
