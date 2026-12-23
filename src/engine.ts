// Neon Survivor X1200 — simulation + canvas renderer, built from scratch.
//
// Reliability rules baked in (the old version broke all of these):
//  - Enemies spawn just outside the visible area around a player and
//    immediately move toward them; a first wave spawns at t=0.
//  - Every ship auto-fires its full volley (Striker 2, Vanguard 4,
//    Engineer 7, Phantom 12) split between nearest enemies in ALL
//    directions, rear included. The player only moves. One hit kills
//    a normal enemy; big enemies are 10x/25x/40x/70x/101x with a
//    remaining-x label. Firing is visible from the first second.
//  - The camera always centers the local player, who always has a
//    pulsing locator ring. The ship can never be off-screen.
//  - Fixed world bounds, dt clamped, no state that can freeze the loop.

import { NEONS, WEAPONS, commsFor, quotaFor, rollContractThreat, type Biome, type Mode, type ThreatTier, type WeaponDef } from "./gameData";

export const WORLD = 1800; // square arena, world units

export interface Input {
  mx: number;
  my: number;
  aim: number | null;
  firing: boolean;
}
export const IDLE_INPUT: Input = { mx: 0, my: 0, aim: null, firing: false };

export interface PlayerInit {
  id: string;
  name: string;
  color: string;
  neon: string;
  weapon: string;
  metaHp: number;
  metaDmg: number;
  metaSpeed: number;
  metaMagnet: number;
}

export interface Player {
  id: string;
  name: string;
  color: string;
  neon: string;
  weapon: WeaponDef;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  hp: number;
  maxHp: number;
  speed: number;
  dmgMul: number;
  rateMul: number;
  volley: number;
  regen: number;
  magnet: number;
  alive: boolean;
  respawnT: number;
  fireCd: number;
  invulnT: number;
  input: Input;
  orbitAngle: number;
  droneCd: number;
}

export type EnemyType = "chaser" | "dart" | "brute" | "orbiter" | "spitter" | "boss";

export interface Enemy {
  x: number;
  y: number;
  vx: number;
  vy: number;
  hp: number;
  maxHp: number;
  type: EnemyType;
  r: number;
  speed: number;
  dmg: number;
  score: number;
  elite: boolean;
  slowT: number;
  slowF: number;
  hitT: number;
  wobble: number;
  shootCd: number;
}

export interface Bullet {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  dmg: number;
  r: number;
  color: string;
  pierce: number;
  homing: number;
  splash: number;
  chain: number;
  slow: number;
  boomerang: boolean;
  gravity: number;
  ownerId: string;
  age: number;
  hitSet: Set<Enemy>;
}

export interface Particle { x: number; y: number; vx: number; vy: number; life: number; maxLife: number; color: string; r: number }
export interface Pickup { x: number; y: number; vx: number; vy: number; kind: "xp" | "gold" | "heal"; value: number }
export interface Zap { x1: number; y1: number; x2: number; y2: number; life: number; color: string }
export interface Floater { x: number; y: number; text: string; life: number; color: string }

export interface UpgradeChoice { id: string; name: string; desc: string; rarity: "common" | "rare" | "epic" | "legendary" }

const UPGRADES: (UpgradeChoice & { apply: (s: Sim) => void })[] = [
  { id: "dmg", name: "Damage +18%", desc: "All weapons hit harder", rarity: "common", apply: (s) => { s.up.dmg *= 1.18; } },
  { id: "rate", name: "Fire Rate +15%", desc: "Shoot faster", rarity: "common", apply: (s) => { s.up.rate *= 1.15; } },
  { id: "speed", name: "Speed +10%", desc: "Move faster, dodge easier", rarity: "common", apply: (s) => { s.up.speed *= 1.1; } },
  { id: "hp", name: "Hull +30 & Repair", desc: "+30 max HP and heal 40", rarity: "common", apply: (s) => { for (const p of s.players) { p.maxHp += 30; p.hp = Math.min(p.maxHp, p.hp + 40); } } },
  { id: "magnet", name: "Magnet +60%", desc: "Pull pickups from further", rarity: "common", apply: (s) => { s.up.magnet *= 1.6; } },
  { id: "shots", name: "Extra Projectile", desc: "+1 projectile per shot", rarity: "rare", apply: (s) => { s.up.shots += 1; } },
  { id: "pierce", name: "Piercing Rounds", desc: "Bullets pass through +1 enemy", rarity: "rare", apply: (s) => { s.up.pierce += 1; } },
  { id: "regen", name: "Nanobots", desc: "Regenerate +1.2 HP/sec", rarity: "rare", apply: (s) => { s.up.regen += 1.2; } },
  { id: "crit", name: "Crit Systems", desc: "+12% crit chance (2.5x dmg)", rarity: "epic", apply: (s) => { s.up.crit += 0.12; } },
  { id: "overdrive", name: "Overdrive", desc: "+25% damage and +20% fire rate", rarity: "epic", apply: (s) => { s.up.dmg *= 1.25; s.up.rate *= 1.2; } },
  { id: "aegis", name: "Aegis Plating", desc: "+60 max HP, full repair, +regen", rarity: "legendary", apply: (s) => { for (const p of s.players) { p.maxHp += 60; p.hp = p.maxHp; } s.up.regen += 1; } },
  { id: "nova-core", name: "Nova Core", desc: "+2 projectiles, +15% damage", rarity: "legendary", apply: (s) => { s.up.shots += 2; s.up.dmg *= 1.15; } },
];

// hp = hits needed (x). One hit kills any normal enemy, forever —
// difficulty raises numbers/speed, never normal-enemy toughness.
// Big tiers: brute 10x, elite 25x, elite brute 40x, boss 70x -> 101x max.
const ENEMY_STATS: Record<EnemyType, { hp: number; speed: number; r: number; dmg: number; score: number; color: string }> = {
  chaser: { hp: 1, speed: 95, r: 16, dmg: 9, score: 50, color: "#fb7185" },
  dart: { hp: 1, speed: 174, r: 11, dmg: 7, score: 70, color: "#fbbf24" },
  brute: { hp: 10, speed: 55, r: 30, dmg: 22, score: 220, color: "#e879f9" },
  orbiter: { hp: 1, speed: 122, r: 15, dmg: 11, score: 110, color: "#38bdf8" },
  spitter: { hp: 1, speed: 81, r: 17, dmg: 13, score: 140, color: "#a3e635" },
  boss: { hp: 70, speed: 49, r: 58, dmg: 44, score: 5000, color: "#f43f5e" },
};

export type SimState = "briefing" | "playing" | "upgrade" | "won" | "lost";

export class Sim {
  mode: Mode;
  stage: number;
  quota: number;
  players: Player[] = [];
  enemies: Enemy[] = [];
  bullets: Bullet[] = [];
  enemyBullets: Bullet[] = [];
  particles: Particle[] = [];
  pickups: Pickup[] = [];
  zaps: Zap[] = [];
  floaters: Floater[] = [];
  time = 0;
  score = 0;
  kills = 0; // total kills this run (all stages)
  stageKills = 0; // kills toward the current mission/level quota
  spawned = 0;
  goldEarned = 0;
  level = 1;
  xp = 0;
  xpNext = 14;
  state: SimState = "playing";
  choices: UpgradeChoice[] = [];
  // Level-ups NEVER interrupt play: they queue here. The player opens
  // the choice when they want (UPGRADE READY button / U key), and any
  // still waiting pop up automatically when a mission/level completes,
  // before the next one starts.
  pendingUpgrades = 0;
  upgradeForNext = false; // choice screen is the between-levels pop-up
  // Contract Ops threat: rolled fresh every attempt/level, always HIGH
  // or worse, revealed in the pre-launch briefing. Story/endless use a
  // neutral tier and scale by stage/time instead.
  threat: ThreatTier = { label: "AUTO", mul: 1, color: "#22d3ee", desc: "" };
  comms = ""; // latest mid-mission transmission
  commsT = 0;
  private milestonesHit = new Set<number>();
  banner = "";
  bannerT = 0;
  shake = 0;
  up = { dmg: 1, rate: 1, speed: 1, magnet: 1, shots: 0, pierce: 0, regen: 0, crit: 0.05 };
  private spawnT = 0;
  private bossSpawned = false;
  private eventT = 40;
  onEvent: ((kind: string) => void) | null = null;

  constructor(mode: Mode, stage: number, inits: PlayerInit[]) {
    this.mode = mode;
    this.stage = stage;
    this.quota = quotaFor(mode, stage);
    if (mode === "contract") this.threat = rollContractThreat();
    // Story missions and contract operations open on their briefing so
    // the player knows what is going on before launch. Endless is
    // instant. Guests see the same briefing from the snapshot.
    this.state = mode === "endless" ? "playing" : "briefing";
    const cx = WORLD / 2;
    const cy = WORLD / 2;
    inits.slice(0, 4).forEach((init, i) => {
      const neon = NEONS.find((n) => n.id === init.neon) ?? NEONS[0]!;
      const weapon = WEAPONS.find((w) => w.id === init.weapon) ?? WEAPONS[0]!;
      const ang = (i / Math.max(1, inits.length)) * Math.PI * 2;
      const off = inits.length > 1 ? 70 : 0;
      const maxHp = neon.hp + init.metaHp;
      this.players.push({
        id: init.id, name: init.name, color: init.color, neon: init.neon, weapon,
        x: cx + Math.cos(ang) * off, y: cy + Math.sin(ang) * off, vx: 0, vy: 0,
        angle: -Math.PI / 2, hp: maxHp, maxHp,
        speed: neon.speed * init.metaSpeed, dmgMul: neon.dmgMul * init.metaDmg,
        rateMul: neon.rateMul, volley: neon.volley, regen: neon.regen, magnet: 135 * init.metaMagnet,
        alive: true, respawnT: 0, fireCd: 0.15, invulnT: 1, input: { ...IDLE_INPUT },
        orbitAngle: 0, droneCd: 0,
      });
    });
    // First wave immediately, close enough to see and engage in <1s.
    for (let i = 0; i < 8; i++) this.spawnEnemy(true);
    this.banner = mode === "endless" ? "SURVIVE" : mode === "story" ? `MISSION ${stage}` : `CONTRACT ${stage}`;
    this.bannerT = 2.2;
  }

  /** Auto difficulty: scales with stage and elapsed time. Player never
   * picks. Contract Ops multiplies by the rolled threat (always HIGH+,
   * so contract is the hard mode by design). */
  difficulty() {
    const stageScale =
      this.mode === "endless" ? 1
      : this.mode === "story" ? 1 + (this.stage - 1) * 0.22
      : (1 + (this.stage - 1) * 0.08) * this.threat.mul;
    const timeScale = 1 + this.time / (this.mode === "endless" ? 110 : 170);
    return 1.15 * stageScale * timeScale;
  }

  /** Launch from the briefing screen (host/solo presses launch). */
  startMission() {
    if (this.state !== "briefing") return;
    this.state = "playing";
    this.banner = this.mode === "story" ? `MISSION ${this.stage}` : `OPERATION ${this.stage} · THREAT ${this.threat.label}`;
    this.bannerT = 2.4;
    this.comms = commsFor(this.mode, this.stage, 0);
    this.commsT = this.comms ? 5 : 0;
    this.onEvent?.("comms");
  }

  addPlayer(init: PlayerInit) {
    if (this.players.length >= 4 || this.players.some((p) => p.id === init.id)) return;
    const neon = NEONS.find((n) => n.id === init.neon) ?? NEONS[0]!;
    const weapon = WEAPONS.find((w) => w.id === init.weapon) ?? WEAPONS[0]!;
    const anchor = this.players.find((p) => p.alive) ?? this.players[0]!;
    const maxHp = neon.hp + init.metaHp;
    this.players.push({
      id: init.id, name: init.name, color: init.color, neon: init.neon, weapon,
      x: anchor.x + 60, y: anchor.y + 60, vx: 0, vy: 0, angle: -Math.PI / 2,
      hp: maxHp, maxHp, speed: neon.speed * init.metaSpeed,
      dmgMul: neon.dmgMul * init.metaDmg, rateMul: neon.rateMul, volley: neon.volley, regen: neon.regen,
      magnet: 135 * init.metaMagnet, alive: true, respawnT: 0, fireCd: 0.2,
      invulnT: 2, input: { ...IDLE_INPUT }, orbitAngle: 0, droneCd: 0,
    });
    this.banner = `${init.name.toUpperCase()} JOINED`;
    this.bannerT = 2;
  }

  setInput(id: string, input: Input) {
    const p = this.players.find((pl) => pl.id === id);
    if (p) p.input = input;
  }

  private spawnPos(): { x: number; y: number } {
    const alive = this.players.filter((p) => p.alive);
    const anchor = alive[Math.floor(Math.random() * alive.length)] ?? this.players[0]!;
    const ang = Math.random() * Math.PI * 2;
    // 430–580 units away: just at/inside the edge of a typical view, so
    // enemies are seen approaching within a second or two — never a
    // long empty-arena wait, never killed before entering view.
    const dist = 340 + Math.random() * 120;
    return {
      x: Math.min(WORLD - 30, Math.max(30, anchor.x + Math.cos(ang) * dist)),
      y: Math.min(WORLD - 30, Math.max(30, anchor.y + Math.sin(ang) * dist)),
    };
  }

  spawnEnemy(firstWave = false, forceType?: EnemyType, elite = false) {
    if (this.quota > 0 && this.spawned >= this.quota && !forceType) return;
    const diff = this.difficulty();
    let type: EnemyType = forceType ?? "chaser";
    if (!forceType) {
      const roll = Math.random();
      // Contract sectors throw the full mix from the first second;
      // later story missions start hot too. Endless ramps by time.
      const t = this.time + (this.mode === "contract" ? 34 : this.mode === "story" ? this.stage * 1.4 : 0);
      if (t > 20 && roll < 0.12) type = "brute";
      else if (t > 15 && roll < 0.27) type = "spitter";
      else if (t > 9 && roll < 0.45) type = "orbiter";
      else if (t > 4 && roll < 0.67) type = "dart";
      else type = "chaser";
      if (firstWave) type = Math.random() < 0.3 ? "dart" : "chaser";
    }
    const base = ENEMY_STATS[type];
    const pos = this.spawnPos();
    // Hit tiers (x): normal 1, brute 10, elite 25, elite brute 40,
    // boss 70 early and 101 at its biggest — nothing above 101.
    const hits =
      type === "boss"
        ? (this.mode === "endless" && this.time > 240) ||
          (this.mode === "story" && this.stage >= 50) ||
          (this.mode === "contract" && this.stage >= 100)
          ? 101
          : 70
        : elite
          ? type === "brute"
            ? 40
            : 25
          : base.hp;
    this.enemies.push({
      x: pos.x, y: pos.y, vx: 0, vy: 0,
      hp: hits, maxHp: hits,
      type, r: base.r * (elite ? 1.7 : 1),
      speed: base.speed * Math.min(1.78, 0.95 + diff * 0.11) * (0.9 + Math.random() * 0.2),
      dmg: base.dmg * Math.min(2.2, diff), score: base.score * (elite ? 8 : 1),
      elite, slowT: 0, slowF: 1, hitT: 0, wobble: Math.random() * Math.PI * 2,
      shootCd: 1.5 + Math.random(),
    });
    if (type !== "boss") this.spawned++;
  }

  private spawnBoss() {
    this.spawnEnemy(false, "boss");
    this.banner = "⚠ CAPITAL SIGNATURE DETECTED ⚠";
    this.bannerT = 2.6;
    this.onEvent?.("boss");
  }

  step(rawDt: number) {
    if (this.state !== "playing") return;
    const dt = Math.min(0.05, Math.max(0.001, rawDt));
    this.time += dt;
    if (this.bannerT > 0) this.bannerT -= dt;
    if (this.commsT > 0) { this.commsT -= dt; if (this.commsT <= 0) this.comms = ""; }
    // Objective milestones: transmissions so the player always knows
    // how the mission/operation is going and who is counting on them.
    if (this.quota > 0) {
      for (const m of [25, 50, 75, 90]) {
        if (!this.milestonesHit.has(m) && this.stageKills >= (this.quota * m) / 100) {
          this.milestonesHit.add(m);
          this.comms = commsFor(this.mode, this.stage, m);
          this.commsT = this.comms ? 5 : 0;
          if (this.comms) this.onEvent?.("comms");
        }
      }
    }
    this.shake = Math.max(0, this.shake - dt * 26);

    // --- Spawning: steady stream, capped concurrency, never empty. ---
    const diff = this.difficulty();
    const volleySum = this.players.reduce((a, pl) => a + pl.volley, 0);
    const cap = Math.min(110, 32 + diff * 7 + this.players.length * 8 + volleySum * 2);
    this.spawnT -= dt;
    const interval = Math.max(0.16, 0.55 / diff - this.players.length * 0.03);
    if (this.spawnT <= 0 && this.enemies.length < cap) {
      this.spawnT = interval;
      // Contract threat already multiplies density/speed/damage via
      // difficulty(); batch 3 keeps HIGH beatable by a moving pilot
      // while SEVERE+ stays brutal.
      const batch = this.mode === "endless" ? 2 + Math.floor(diff / 2) : 3;
      for (let i = 0; i < batch; i++) {
        const elite = this.time > 35 && Math.random() < (this.mode === "contract" ? 0.05 : 0.035);
        this.spawnEnemy(false, undefined, elite);
      }
    }
    // Watchdog: arena must never sit empty while quota remains.
    if (this.enemies.length === 0 && (this.quota === 0 || this.spawned < this.quota)) {
      for (let i = 0; i < 6; i++) this.spawnEnemy(true);
    }
    // Bosses: story every 10 missions near quota end, contract every 25
    // levels, endless every 2 minutes.
    const bossDue =
      (this.mode === "endless" && this.time > 120 && Math.floor(this.time / 120) > Math.floor((this.time - dt) / 120)) ||
      (this.mode !== "endless" && !this.bossSpawned &&
        ((this.mode === "story" && this.stage % 10 === 0) || (this.mode === "contract" && this.stage % 25 === 0)) &&
        this.stageKills >= this.quota * 0.75);
    if (bossDue) {
      this.bossSpawned = true;
      this.spawnBoss();
    }
    // Events: surge waves.
    this.eventT -= dt;
    if (this.eventT <= 0) {
      this.eventT = 38 + Math.random() * 26;
      this.banner = "SURGE INCOMING";
      this.bannerT = 2;
      for (let i = 0; i < 18; i++) this.spawnEnemy(false, Math.random() < 0.5 ? "dart" : "chaser");
      this.onEvent?.("surge");
    }

    for (const p of this.players) this.stepPlayer(p, dt);
    this.stepEnemies(dt);
    this.stepBullets(dt);
    this.stepPickups(dt);

    // Particles / zaps / floaters
    for (const pt of this.particles) { pt.x += pt.vx * dt; pt.y += pt.vy * dt; pt.vx *= 0.92; pt.vy *= 0.92; pt.life -= dt; }
    this.particles = this.particles.filter((p) => p.life > 0);
    for (const z of this.zaps) z.life -= dt;
    this.zaps = this.zaps.filter((z) => z.life > 0);
    for (const f of this.floaters) { f.y -= 34 * dt; f.life -= dt; }
    this.floaters = this.floaters.filter((f) => f.life > 0);

    // Win / lose
    if (this.quota > 0 && this.stageKills >= this.quota) {
      this.goldEarned += Math.round((40 + this.stage * 4) * (this.mode === "contract" ? this.threat.mul : 1));
      this.onEvent?.("won");
      if (this.pendingUpgrades > 0) {
        // Between levels: pop the waiting upgrades now, so the player
        // picks them for the next mission/level before it starts.
        if (this.choices.length === 0) this.rollChoices();
        this.upgradeForNext = true;
        this.state = "upgrade";
      } else {
        this.state = "won";
      }
    } else if (this.players.every((p) => !p.alive)) {
      this.state = "lost";
      this.onEvent?.("lost");
    }
  }

  private stepPlayer(p: Player, dt: number) {
    if (!p.alive) {
      p.respawnT -= dt;
      if (p.respawnT <= 0 && this.players.some((o) => o.alive)) {
        const anchor = this.players.find((o) => o.alive)!;
        p.x = anchor.x + 40; p.y = anchor.y + 40;
        p.hp = p.maxHp * 0.6; p.alive = true; p.invulnT = 2;
        this.burst(p.x, p.y, p.color, 18);
      }
      return;
    }
    const inp = p.input;
    const mag = Math.hypot(inp.mx, inp.my);
    const speed = p.speed * this.up.speed;
    if (mag > 0.05) {
      const s = Math.min(1, mag);
      p.vx = (inp.mx / (mag || 1)) * speed * s;
      p.vy = (inp.my / (mag || 1)) * speed * s;
      if (inp.aim === null) p.angle = Math.atan2(inp.my, inp.mx);
    } else {
      p.vx *= 0.8; p.vy *= 0.8;
    }
    p.x = Math.min(WORLD - 24, Math.max(24, p.x + p.vx * dt));
    p.y = Math.min(WORLD - 24, Math.max(24, p.y + p.vy * dt));
    if (inp.aim !== null) p.angle = inp.aim;
    p.invulnT = Math.max(0, p.invulnT - dt);
    p.hp = Math.min(p.maxHp, p.hp + (p.regen + this.up.regen) * dt);
    p.orbitAngle += dt * 3.4;

    // Engine trail
    if (Math.random() < 0.6) {
      this.particles.push({
        x: p.x - Math.cos(p.angle) * 16, y: p.y - Math.sin(p.angle) * 16,
        vx: -p.vx * 0.25 + (Math.random() - 0.5) * 30, vy: -p.vy * 0.25 + (Math.random() - 0.5) * 30,
        life: 0.35, maxLife: 0.35, color: p.color, r: 3,
      });
    }

    // --- Firing: fully automatic, all around. The player only moves.
    // The whole volley (2/4/7/12 by neon) splits between the nearest
    // enemies in every direction — a rear enemy always gets a shot, so
    // nothing can just follow you from behind. Holding the mouse aims
    // the first projectile at the cursor; the rest still auto-target.
    p.fireCd -= dt;
    const w = p.weapon;
    const range = Math.max(w.range, 440);
    const targets = this.enemies
      .filter((e) => e.hp > 0 && Math.hypot(e.x - p.x, e.y - p.y) < range)
      .sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y));
    if (targets.length > 0 && mag <= 0.05 && inp.aim === null) {
      p.angle = Math.atan2(targets[0]!.y - p.y, targets[0]!.x - p.x);
    }
    if ((targets.length > 0 || inp.firing) && p.fireCd <= 0) {
      p.fireCd = 1 / (w.rate * p.rateMul * this.up.rate);
      this.fire(p, targets, inp.firing ? inp.aim : null);
    }

    // Orbit blades damage
    if (w.orbit > 0) {
      for (let i = 0; i < w.orbit; i++) {
        const a = p.orbitAngle + (i / w.orbit) * Math.PI * 2;
        const bx = p.x + Math.cos(a) * 64;
        const by = p.y + Math.sin(a) * 64;
        for (const e of this.enemies) {
          if (Math.hypot(e.x - bx, e.y - by) < e.r + 14) this.damageEnemy(e, 2.6 * p.dmgMul * this.up.dmg * dt, p, true);
        }
      }
    }
    // Frost aura
    if (w.aura > 0) {
      for (const e of this.enemies) {
        const d = Math.hypot(e.x - p.x, e.y - p.y);
        if (d < w.aura) {
          e.slowT = Math.max(e.slowT, 0.25);
          e.slowF = Math.min(e.slowF, 1 - w.slow);
          this.damageEnemy(e, 0.9 * p.dmgMul * this.up.dmg * dt, p);
        }
      }
    }
    // Drones
    if (w.drone > 0) {
      p.droneCd -= dt;
      if (p.droneCd <= 0) {
        p.droneCd = 0.55 / this.up.rate;
        for (let i = 0; i < w.drone; i++) {
          const a = p.orbitAngle * 0.7 + (i / w.drone) * Math.PI * 2;
          const dx = p.x + Math.cos(a) * 52;
          const dy = p.y + Math.sin(a) * 52;
          let best: Enemy | null = null;
          let bestD = 420;
          for (const e of this.enemies) {
            const d = Math.hypot(e.x - dx, e.y - dy);
            if (d < bestD) { bestD = d; best = e; }
          }
          if (best) {
            const ang = Math.atan2(best.y - dy, best.x - dx);
            this.bullets.push(this.makeBullet(p, dx, dy, ang, w, 0.7));
          }
        }
      }
    }
  }

  private makeBullet(p: Player, x: number, y: number, angle: number, w: WeaponDef, dmgScale = 1): Bullet {
    return {
      x, y, vx: Math.cos(angle) * w.speed, vy: Math.sin(angle) * w.speed,
      life: Math.max(w.range, 440) / w.speed + 0.25,
      // Damage in hits (x): a normal enemy dies to any direct hit;
      // vs big enemies a Pulse Cannon hit is 1x, Railgun ~5x, etc.
      dmg: (w.dmg / 12) * p.dmgMul * this.up.dmg * dmgScale,
      r: w.bulletR, color: w.color, pierce: w.pierce + this.up.pierce,
      homing: w.homing, splash: w.splash, chain: w.chain, slow: w.slow,
      boomerang: w.boomerang, gravity: w.gravity, ownerId: p.id, age: 0, hitSet: new Set(),
    };
  }

  private fire(p: Player, targets: Enemy[], manualAim: number | null) {
    const w = p.weapon;
    const count = p.volley + this.up.shots;
    const jitter = () => (Math.random() - 0.5) * Math.min(w.spread, 0.34) * 0.55;
    const shoot = (ang: number) => {
      const mx = p.x + Math.cos(ang) * 18;
      const my = p.y + Math.sin(ang) * 18;
      this.bullets.push(this.makeBullet(p, mx, my, ang, w));
      this.particles.push({
        x: mx, y: my, vx: Math.cos(ang) * 60, vy: Math.sin(ang) * 60,
        life: 0.12, maxLife: 0.12, color: w.color, r: 4,
      });
    };
    if (w.spread >= 6) {
      // Nova Ring: whole volley bursts out in a full ring.
      for (let i = 0; i < count; i++) shoot(p.angle + (i / count) * Math.PI * 2);
    } else if (targets.length === 0) {
      // Firing with nothing in range: fan the volley all around
      // (Striker 2 = front + back, Vanguard 4 = cross, etc.).
      const base = manualAim ?? p.angle;
      for (let i = 0; i < count; i++) shoot(base + (i / count) * Math.PI * 2);
    } else {
      // Pick distinct targets, guaranteeing rear coverage: nearest
      // overall, then nearest behind you, then nearest remaining.
      const picked: Enemy[] = [];
      const add = (e: Enemy | undefined) => {
        if (e && !picked.includes(e) && picked.length < count) picked.push(e);
      };
      add(targets[0]);
      const fx = Math.cos(p.angle);
      const fy = Math.sin(p.angle);
      add(targets.find((e) => (e.x - p.x) * fx + (e.y - p.y) * fy < 0));
      for (const e of targets) add(e);
      let slot = 0;
      if (manualAim !== null) {
        shoot(manualAim + jitter());
        slot = 1;
      }
      for (let i = slot; i < count; i++) {
        const t = picked[(i - slot) % picked.length]!;
        // Lead the target slightly so shots connect on movers.
        const dist = Math.hypot(t.x - p.x, t.y - p.y);
        const lead = Math.min(0.45, dist / w.speed) * 0.75;
        const ang = Math.atan2(t.y + t.vy * lead - p.y, t.x + t.vx * lead - p.x);
        shoot(ang + jitter());
      }
    }
    this.onEvent?.("shoot");
  }

  private stepEnemies(dt: number) {
    const alive = this.players.filter((p) => p.alive);
    for (const e of this.enemies) {
      e.hitT = Math.max(0, e.hitT - dt);
      e.wobble += dt * 3;
      if (e.slowT > 0) e.slowT -= dt; else e.slowF = 1;
      let target: Player | null = null;
      let bestD = Infinity;
      for (const p of alive) {
        const d = Math.hypot(p.x - e.x, p.y - e.y);
        if (d < bestD) { bestD = d; target = p; }
      }
      if (!target) continue;
      const ang = Math.atan2(target.y - e.y, target.x - e.x);
      let mx = Math.cos(ang);
      let my = Math.sin(ang);
      if (e.type === "orbiter" && bestD < 230) {
        // Strafe around the player, closing slowly.
        mx = Math.cos(ang + Math.PI / 2) * 0.85 + Math.cos(ang) * 0.35;
        my = Math.sin(ang + Math.PI / 2) * 0.85 + Math.sin(ang) * 0.35;
      }
      if (e.type === "spitter") {
        if (bestD < 260) { mx = -mx * 0.7; my = -my * 0.7; }
        e.shootCd -= dt;
        if (e.shootCd <= 0 && bestD < 460) {
          e.shootCd = 1.85;
          this.enemyBullets.push({
            x: e.x, y: e.y, vx: Math.cos(ang) * 332, vy: Math.sin(ang) * 332,
            life: 2.2, dmg: e.dmg, r: 6, color: "#a3e635", pierce: 0, homing: 0,
            splash: 0, chain: 0, slow: 0, boomerang: false, gravity: 0,
            ownerId: "enemy", age: 0, hitSet: new Set(),
          });
        }
      }
      const sp = e.speed * e.slowF;
      e.vx += (mx * sp - e.vx) * Math.min(1, dt * 3.5);
      e.vy += (my * sp - e.vy) * Math.min(1, dt * 3.5);
      e.x = Math.min(WORLD - 16, Math.max(16, e.x + e.vx * dt));
      e.y = Math.min(WORLD - 16, Math.max(16, e.y + e.vy * dt));

      // Contact damage
      if (bestD < e.r + 20 && target.invulnT <= 0) {
        target.hp -= e.dmg;
        target.invulnT = 0.65;
        this.shake = Math.min(9, this.shake + 4);
        this.burst(target.x, target.y, "#f43f5e", 10);
        this.onEvent?.("hurt");
        // Knock the enemy back so it doesn't melt the player instantly.
        e.x -= Math.cos(ang) * 46;
        e.y -= Math.sin(ang) * 46;
        if (target.hp <= 0) {
          target.hp = 0;
          target.alive = false;
          target.respawnT = 10;
          this.burst(target.x, target.y, target.color, 42);
          this.banner = `${target.name.toUpperCase()} DOWN`;
          this.bannerT = 2;
          this.onEvent?.("down");
        }
      }
    }
    // Separation (cheap, sampled) so enemies don't stack into one blob.
    const list = this.enemies;
    for (let i = 0; i < list.length; i++) {
      const a = list[i]!;
      for (let j = i + 1; j < Math.min(list.length, i + 9); j++) {
        const b = list[j]!;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d2 = dx * dx + dy * dy;
        const min = a.r + b.r;
        if (d2 > 0.01 && d2 < min * min) {
          const d = Math.sqrt(d2);
          const push = ((min - d) / d) * 0.32;
          a.x -= dx * push; a.y -= dy * push;
          b.x += dx * push; b.y += dy * push;
        }
      }
    }
  }

  private stepBullets(dt: number) {
    const dead = new Set<Bullet>();
    for (const b of this.bullets) {
      b.age += dt;
      b.life -= dt;
      if (b.life <= 0) { dead.add(b); continue; }
      if (b.boomerang && b.age > 0.55) {
        const owner = this.players.find((p) => p.id === b.ownerId);
        if (owner) {
          const ang = Math.atan2(owner.y - b.y, owner.x - b.x);
          const sp = Math.hypot(b.vx, b.vy) || 520;
          b.vx += (Math.cos(ang) * sp - b.vx) * dt * 5;
          b.vy += (Math.sin(ang) * sp - b.vy) * dt * 5;
          if (Math.hypot(owner.x - b.x, owner.y - b.y) < 30 && b.age > 0.8) { dead.add(b); continue; }
        }
      }
      if (b.homing > 0) {
        let best: Enemy | null = null;
        let bestD = 520;
        for (const e of this.enemies) {
          const d = Math.hypot(e.x - b.x, e.y - b.y);
          if (d < bestD) { bestD = d; best = e; }
        }
        if (best) {
          const sp = Math.hypot(b.vx, b.vy) || 460;
          const ang = Math.atan2(best.y - b.y, best.x - b.x);
          b.vx += (Math.cos(ang) * sp - b.vx) * dt * 6 * b.homing;
          b.vy += (Math.sin(ang) * sp - b.vy) * dt * 6 * b.homing;
        }
      }
      if (b.gravity > 0) {
        for (const e of this.enemies) {
          const dx = b.x - e.x;
          const dy = b.y - e.y;
          const d = Math.hypot(dx, dy);
          if (d > 10 && d < 190) {
            e.x += (dx / d) * b.gravity * dt * (1 - d / 190);
            e.y += (dy / d) * b.gravity * dt * (1 - d / 190);
          }
        }
      }
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      if (b.x < 0 || b.x > WORLD || b.y < 0 || b.y > WORLD) { dead.add(b); continue; }

      for (const e of this.enemies) {
        if (e.hp <= 0 || b.hitSet.has(e)) continue;
        if (Math.hypot(e.x - b.x, e.y - b.y) < e.r + b.r) {
          b.hitSet.add(e);
          const owner = this.players.find((p) => p.id === b.ownerId) ?? this.players[0]!;
          this.hitEnemy(e, b, owner);
          if (b.splash > 0) {
            this.burst(b.x, b.y, b.color, 14);
            for (const other of this.enemies) {
              if (other !== e && other.hp > 0 && Math.hypot(other.x - b.x, other.y - b.y) < b.splash) {
                this.damageEnemy(other, b.dmg * 0.6, owner, true);
              }
            }
          }
          if (b.chain > 0) this.chainLightning(e, b, owner);
          if (b.pierce > 0) b.pierce--;
          else { dead.add(b); break; }
        }
      }
    }
    this.bullets = this.bullets.filter((b) => !dead.has(b));
    this.enemies = this.enemies.filter((e) => e.hp > 0);

    // Enemy bullets
    const deadE = new Set<Bullet>();
    for (const b of this.enemyBullets) {
      b.life -= dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      if (b.life <= 0) { deadE.add(b); continue; }
      for (const p of this.players) {
        if (!p.alive || p.invulnT > 0) continue;
        if (Math.hypot(p.x - b.x, p.y - b.y) < 20 + b.r) {
          p.hp -= b.dmg;
          p.invulnT = 0.4;
          deadE.add(b);
          this.onEvent?.("hurt");
          if (p.hp <= 0) {
            p.hp = 0; p.alive = false; p.respawnT = 10;
            this.burst(p.x, p.y, p.color, 42);
            this.onEvent?.("down");
          }
          break;
        }
      }
    }
    this.enemyBullets = this.enemyBullets.filter((b) => !deadE.has(b));
  }

  private chainLightning(from: Enemy, b: Bullet, owner: Player) {
    let current = from;
    const visited = new Set<Enemy>([from]);
    for (let i = 0; i < b.chain; i++) {
      let best: Enemy | null = null;
      let bestD = 210;
      for (const e of this.enemies) {
        if (visited.has(e) || e.hp <= 0) continue;
        const d = Math.hypot(e.x - current.x, e.y - current.y);
        if (d < bestD) { bestD = d; best = e; }
      }
      if (!best) break;
      this.zaps.push({ x1: current.x, y1: current.y, x2: best.x, y2: best.y, life: 0.16, color: b.color });
      this.damageEnemy(best, b.dmg * 0.75, owner, true);
      visited.add(best);
      current = best;
    }
  }

  private hitEnemy(e: Enemy, b: Bullet, owner: Player) {
    let dmg = b.dmg;
    const crit = Math.random() < this.up.crit + (owner.neon === "phantom" ? 0.12 : 0);
    if (crit) {
      dmg *= 2.5;
      if (e.maxHp >= 10) {
        this.floaters.push({ x: e.x, y: e.y - e.r - 14, text: `-${Math.ceil(dmg)}×!`, life: 0.7, color: "#fde047" });
      }
    }
    // Knockback: hits shove enemies back, big ones included.
    const kb = e.maxHp >= 10 ? 7 : 14;
    const bl = Math.hypot(b.vx, b.vy) || 1;
    e.x += (b.vx / bl) * kb;
    e.y += (b.vy / bl) * kb;
    if (b.slow > 0) {
      e.slowT = Math.max(e.slowT, 1.2);
      e.slowF = Math.min(e.slowF, 1 - b.slow);
    }
    this.damageEnemy(e, dmg, owner, true);
  }

  damageEnemy(e: Enemy, dmg: number, _owner: Player, directHit = false) {
    if (e.hp <= 0) return;
    // One fire kills one normal (1x) enemy — guaranteed, any weapon.
    if (directHit && e.maxHp <= 1) e.hp = 0;
    else e.hp -= dmg;
    e.hitT = 0.09;
    if (e.hp <= 0) this.killEnemy(e);
  }

  private killEnemy(e: Enemy) {
    this.kills++;
    this.stageKills++;
    const payoutMul = this.mode === "contract" ? this.threat.mul : 1;
    this.score += Math.round(e.score * (1 + (payoutMul - 1) * 0.5));
    const gold = Math.round((e.type === "boss" ? 250 : e.elite ? 45 : Math.random() < 0.4 ? 1 : 0) * payoutMul);
    this.goldEarned += gold;
    this.burst(e.x, e.y, ENEMY_STATS[e.type].color, e.type === "boss" ? 70 : e.elite ? 34 : 13);
    if (e.type === "boss") {
      this.banner = "CAPITAL DESTROYED";
      this.bannerT = 2.4;
      this.shake = 10;
      for (let i = 0; i < 8; i++) this.dropPickup(e.x, e.y, "gold", 12);
      this.dropPickup(e.x, e.y, "heal", 40);
    } else {
      this.dropPickup(e.x, e.y, "xp", e.elite ? 6 : e.type === "brute" ? 3 : 1);
      if (Math.random() < 0.1) this.dropPickup(e.x, e.y, "gold", 3);
      if (Math.random() < 0.012) this.dropPickup(e.x, e.y, "heal", 30);
    }
    this.onEvent?.("kill");
  }

  private dropPickup(x: number, y: number, kind: Pickup["kind"], value: number) {
    const a = Math.random() * Math.PI * 2;
    const sp = 40 + Math.random() * 90;
    this.pickups.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, kind, value });
    if (this.pickups.length > 260) this.pickups.splice(0, this.pickups.length - 260);
  }

  private stepPickups(dt: number) {
    const alive = this.players.filter((p) => p.alive);
    const taken = new Set<Pickup>();
    for (const pk of this.pickups) {
      pk.x += pk.vx * dt;
      pk.y += pk.vy * dt;
      pk.vx *= 0.9; pk.vy *= 0.9;
      let nearest: Player | null = null;
      let bestD = Infinity;
      for (const p of alive) {
        const d = Math.hypot(p.x - pk.x, p.y - pk.y);
        if (d < bestD) { bestD = d; nearest = p; }
      }
      if (!nearest) continue;
      const magnetR = nearest.magnet * this.up.magnet;
      if (bestD < magnetR) {
        const pull = 560 * (1 - bestD / (magnetR + 1)) + 160;
        pk.vx += ((nearest.x - pk.x) / (bestD || 1)) * pull * dt * 4;
        pk.vy += ((nearest.y - pk.y) / (bestD || 1)) * pull * dt * 4;
      }
      if (bestD < 34) {
        taken.add(pk);
        if (pk.kind === "xp") this.gainXp(pk.value);
        else if (pk.kind === "gold") { this.goldEarned += Math.round(pk.value * (this.mode === "contract" ? this.threat.mul : 1)); this.onEvent?.("gold"); }
        else {
          nearest.hp = Math.min(nearest.maxHp, nearest.hp + pk.value);
          this.floaters.push({ x: nearest.x, y: nearest.y - 30, text: `+${pk.value} HP`, life: 0.9, color: "#4ade80" });
          this.onEvent?.("heal");
        }
      }
    }
    this.pickups = this.pickups.filter((p) => !taken.has(p));
  }

  private gainXp(v: number) {
    this.xp += v;
    // Queue level-ups without pausing or popping anything over the
    // action. A small banner + the UPGRADE READY button tell the
    // player; they choose when it suits them, or the choices pop up
    // between missions/levels.
    let leveled = false;
    while (this.xp >= this.xpNext) {
      this.xp -= this.xpNext;
      this.level++;
      this.xpNext = Math.round(14 + this.level * 7);
      this.pendingUpgrades++;
      leveled = true;
    }
    if (leveled) {
      if (this.choices.length === 0) this.rollChoices();
      this.banner = `LEVEL ${this.level} — UPGRADE READY`;
      this.bannerT = 2;
      this.onEvent?.("levelup");
    }
  }

  private rollChoices() {
    const pool = [...UPGRADES];
    const picks: UpgradeChoice[] = [];
    for (let i = 0; i < 3 && pool.length; i++) {
      // Weighted rarity: mostly common, sometimes epic/legendary.
      const roll = Math.random();
      const want = roll < 0.06 ? "legendary" : roll < 0.2 ? "epic" : roll < 0.45 ? "rare" : "common";
      let idx = pool.findIndex((u) => u.rarity === want);
      if (idx < 0) idx = Math.floor(Math.random() * pool.length);
      const [u] = pool.splice(idx, 1);
      if (u) picks.push({ id: u.id, name: u.name, desc: u.desc, rarity: u.rarity });
    }
    this.choices = picks;
  }

  /** Player asked to upgrade now (button / U key): pause and show choices. */
  openUpgrade() {
    if (this.state !== "playing" || this.pendingUpgrades <= 0) return;
    if (this.choices.length === 0) this.rollChoices();
    this.upgradeForNext = false;
    this.state = "upgrade";
  }

  /** "Later" / "Skip for now": choices stay queued, nothing is lost. */
  closeUpgrade() {
    if (this.state !== "upgrade") return;
    this.state = this.upgradeForNext ? "won" : "playing";
    this.upgradeForNext = false;
  }

  chooseUpgrade(id: string) {
    if (this.state !== "upgrade") return;
    const u = UPGRADES.find((x) => x.id === id);
    if (u) u.apply(this);
    this.pendingUpgrades = Math.max(0, this.pendingUpgrades - 1);
    if (this.pendingUpgrades > 0) {
      // More waiting: roll the next set, stay on the choice screen.
      this.rollChoices();
      return;
    }
    this.choices = [];
    this.state = this.upgradeForNext ? "won" : "playing";
    this.upgradeForNext = false;
  }

  /**
   * Advance to the next mission/level in the same run: upgrades, level,
   * score and gold carry over; quota and arena reset, hulls repaired.
   */
  nextStage() {
    const maxStage = this.mode === "story" ? 120 : this.mode === "contract" ? 313 : 0;
    if (this.state !== "won" || this.mode === "endless" || this.stage >= maxStage) return;
    this.stage++;
    this.quota = quotaFor(this.mode, this.stage);
    if (this.mode === "contract") this.threat = rollContractThreat(); // fresh random threat, always HIGH+
    this.milestonesHit.clear();
    this.comms = "";
    this.commsT = 0;
    this.stageKills = 0;
    this.spawned = 0;
    this.bossSpawned = false;
    this.enemies = [];
    this.bullets = [];
    this.enemyBullets = [];
    this.pickups = [];
    this.zaps = [];
    this.shake = 0;
    for (const p of this.players) {
      p.alive = true;
      p.respawnT = 0;
      p.hp = Math.min(p.maxHp, Math.max(p.hp, 0) + p.maxHp * 0.5);
      p.invulnT = 2;
    }
    for (let i = 0; i < 8; i++) this.spawnEnemy(true);
    this.banner = this.mode === "story" ? `MISSION ${this.stage}` : `CONTRACT ${this.stage}`;
    this.bannerT = 2.2;
    // Next mission/level opens on its briefing too.
    this.state = "briefing";
  }

  burst(x: number, y: number, color: string, n: number) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 60 + Math.random() * 320;
      this.particles.push({
        x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
        life: 0.35 + Math.random() * 0.5, maxLife: 0.85, color, r: 2 + Math.random() * 3.5,
      });
    }
    if (this.particles.length > 700) this.particles.splice(0, this.particles.length - 700);
  }

  /** Compact snapshot for squadron guests. */
  snapshot(): string {
    const r = (n: number) => Math.round(n);
    return JSON.stringify({
      t: Math.round(this.time * 10) / 10,
      state: this.state,
      stage: this.stage,
      score: this.score, kills: this.kills, stageKills: this.stageKills, quota: this.quota,
      gold: this.goldEarned, level: this.level,
      xp: this.xp, xpNext: this.xpNext,
      pending: this.pendingUpgrades, upgradeForNext: this.upgradeForNext,
      threatLabel: this.threat.label, threatMul: this.threat.mul,
      comms: this.commsT > 0 ? this.comms : "",
      banner: this.bannerT > 0 ? this.banner : "",
      choices: this.choices,
      players: this.players.map((p) => [p.id, r(p.x), r(p.y), Math.round(p.angle * 100) / 100, r(p.hp), r(p.maxHp), p.alive ? 1 : 0, r(p.respawnT)]),
      enemies: this.enemies.slice(0, 110).map((e) => [r(e.x), r(e.y), r(e.vx), r(e.vy), e.type, Math.round((e.hp / e.maxHp) * 100) / 100, e.elite ? 1 : 0, r(e.r), Math.ceil(e.hp), e.maxHp]),
      bullets: this.bullets.slice(0, 160).map((b) => [r(b.x), r(b.y), r(b.vx), r(b.vy), b.color, b.r]),
      ebullets: this.enemyBullets.slice(0, 60).map((b) => [r(b.x), r(b.y), r(b.vx), r(b.vy)]),
      pickups: this.pickups.slice(0, 120).map((p) => [r(p.x), r(p.y), p.kind]),
      zaps: this.zaps.map((z) => [r(z.x1), r(z.y1), r(z.x2), r(z.y2), z.color]),
    });
  }
}

export interface SnapshotData {
  t: number;
  state: SimState;
  stage?: number;
  score: number;
  kills: number;
  stageKills?: number;
  quota: number;
  gold: number;
  level: number;
  xp: number;
  xpNext: number;
  pending?: number;
  upgradeForNext?: boolean;
  threatLabel?: string;
  threatMul?: number;
  comms?: string;
  banner: string;
  choices: UpgradeChoice[];
  players: [string, number, number, number, number, number, number, number][];
  enemies: [number, number, number, number, EnemyType, number, number, number, number, number][];
  bullets: [number, number, number, number, string, number][];
  ebullets: [number, number, number, number][];
  pickups: [number, number, string][];
  zaps: [number, number, number, number, string][];
}

export function parseSnapshot(raw: string | null): SnapshotData | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as SnapshotData;
  } catch {
    return null;
  }
}

// ---------------- Rendering ----------------

export interface ViewPlayer { id: string; name: string; color: string; neon: string; x: number; y: number; angle: number; hp: number; maxHp: number; alive: boolean; respawnT: number; weaponId: string; orbitAngle: number }
export interface ViewEnemy { x: number; y: number; type: EnemyType; r: number; hpFrac: number; elite: boolean; hitT: number; wobble: number; hitsLeft: number; hitsMax: number }
export interface ViewBullet { x: number; y: number; vx: number; vy: number; color: string; r: number }
export interface View {
  players: ViewPlayer[];
  enemies: ViewEnemy[];
  bullets: ViewBullet[];
  enemyBullets: ViewBullet[];
  particles: Particle[];
  pickups: { x: number; y: number; kind: string }[];
  zaps: Zap[];
  floaters: Floater[];
  time: number;
}

export function simToView(sim: Sim): View {
  return {
    players: sim.players.map((p) => ({
      id: p.id, name: p.name, color: p.color, neon: p.neon, x: p.x, y: p.y,
      angle: p.angle, hp: p.hp, maxHp: p.maxHp, alive: p.alive, respawnT: p.respawnT,
      weaponId: p.weapon.id, orbitAngle: p.orbitAngle,
    })),
    enemies: sim.enemies.map((e) => ({
      x: e.x, y: e.y, type: e.type, r: e.r, hpFrac: Math.max(0, e.hp / e.maxHp),
      elite: e.elite, hitT: e.hitT, wobble: e.wobble,
      hitsLeft: Math.ceil(e.hp), hitsMax: e.maxHp,
    })),
    bullets: sim.bullets.map((b) => ({ x: b.x, y: b.y, vx: b.vx, vy: b.vy, color: b.color, r: b.r })),
    enemyBullets: sim.enemyBullets.map((b) => ({ x: b.x, y: b.y, vx: b.vx, vy: b.vy, color: b.color, r: b.r })),
    particles: sim.particles,
    pickups: sim.pickups.map((p) => ({ x: p.x, y: p.y, kind: p.kind })),
    zaps: sim.zaps,
    floaters: sim.floaters,
    time: sim.time,
  };
}

// Deterministic starfield per biome stage so backgrounds feel new per level.
function seeded(seed: number) {
  let s = seed * 2654435761 % 4294967296;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

export function drawGame(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  view: View,
  camX: number,
  camY: number,
  biome: Biome,
  stageSeed: number,
  localId: string,
  quality: "high" | "light",
  shakeAmt: number,
) {
  // Adaptive for every display: zoom follows screen area, so rotating
  // a phone keeps the same ship size, small phones get a floor zoom
  // (ship/enemies stay readable instead of shrinking away), and big
  // monitors are capped so the arena view stays fair.
  const scale = Math.max(0.55, Math.min(1.6, Math.sqrt(w * h) / 900));
  ctx.fillStyle = biome.bg;
  ctx.fillRect(0, 0, w, h);

  const shX = shakeAmt > 0 ? (Math.random() - 0.5) * shakeAmt : 0;
  const shY = shakeAmt > 0 ? (Math.random() - 0.5) * shakeAmt : 0;
  const toX = (x: number) => (x - camX) * scale + w / 2 + shX;
  const toY = (y: number) => (y - camY) * scale + h / 2 + shY;

  // Nebula blobs (parallax 0.35)
  const rand = seeded(stageSeed + 7);
  for (let i = 0; i < (quality === "high" ? 7 : 4); i++) {
    const nx = ((rand() * 2400 - camX * 0.35) % (w + 700) + w + 700) % (w + 700) - 350;
    const ny = ((rand() * 2400 - camY * 0.35) % (h + 700) + h + 700) % (h + 700) - 350;
    const nr = 200 + rand() * 320;
    const grad = ctx.createRadialGradient(nx, ny, 0, nx, ny, nr);
    const col = i % 2 === 0 ? biome.nebula : biome.nebula2;
    grad.addColorStop(0, col + "cc");
    grad.addColorStop(1, col + "00");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(nx, ny, nr, 0, Math.PI * 2);
    ctx.fill();
  }
  // Planet (parallax 0.18), position varies per stage
  {
    const pr = seeded(stageSeed + 99);
    const px = w * (0.15 + pr() * 0.7) - (camX - WORLD / 2) * 0.05;
    const py = h * (0.12 + pr() * 0.3) - (camY - WORLD / 2) * 0.05;
    const prad = (54 + pr() * 60) * Math.max(0.5, Math.min(1.25, Math.min(w, h) / 760));
    const grad = ctx.createRadialGradient(px - prad * 0.4, py - prad * 0.4, prad * 0.1, px, py, prad);
    grad.addColorStop(0, biome.planet);
    grad.addColorStop(1, biome.bg);
    ctx.globalAlpha = 0.85;
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(px, py, prad, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 0.5;
    ctx.strokeStyle = biome.planet;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(px, py, prad * 1.55, prad * 0.38, -0.35, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  // Stars (parallax 0.55)
  {
    const sr = seeded(stageSeed + 31);
    ctx.fillStyle = biome.star;
    const n = quality === "high" ? 150 : 70;
    for (let i = 0; i < n; i++) {
      const sx = ((sr() * 3000 - camX * 0.55) % (w + 40) + w + 40) % (w + 40) - 20;
      const sy = ((sr() * 3000 - camY * 0.55) % (h + 40) + h + 40) % (h + 40) - 20;
      const tw = 0.35 + 0.65 * Math.abs(Math.sin(view.time * 1.4 + i));
      ctx.globalAlpha = tw * 0.85;
      const sz = sr() < 0.12 ? 2.2 : 1.2;
      ctx.fillRect(sx, sy, sz, sz);
    }
    ctx.globalAlpha = 1;
  }
  // Grid
  ctx.strokeStyle = biome.grid;
  ctx.lineWidth = 1;
  const gridStep = 90 * scale;
  const offX = ((w / 2 - camX * scale) % gridStep + gridStep) % gridStep;
  const offY = ((h / 2 - camY * scale) % gridStep + gridStep) % gridStep;
  ctx.beginPath();
  for (let x = offX; x < w; x += gridStep) { ctx.moveTo(x, 0); ctx.lineTo(x, h); }
  for (let y = offY; y < h; y += gridStep) { ctx.moveTo(0, y); ctx.lineTo(w, y); }
  ctx.stroke();
  // Arena walls
  ctx.strokeStyle = "rgba(34,211,238,0.65)";
  ctx.lineWidth = 3;
  if (quality === "high") { ctx.shadowColor = "#22d3ee"; ctx.shadowBlur = 14; }
  ctx.strokeRect(toX(0), toY(0), WORLD * scale, WORLD * scale);
  ctx.shadowBlur = 0;

  // Pickups
  for (const pk of view.pickups) {
    const x = toX(pk.x);
    const y = toY(pk.y);
    if (x < -30 || x > w + 30 || y < -30 || y > h + 30) continue;
    const bob = Math.sin(view.time * 5 + pk.x * 0.05) * 2;
    if (pk.kind === "xp") {
      ctx.fillStyle = "#22d3ee";
      ctx.save();
      ctx.translate(x, y + bob);
      ctx.rotate(view.time * 2.4);
      ctx.fillRect(-4 * scale, -4 * scale, 8 * scale, 8 * scale);
      ctx.restore();
    } else if (pk.kind === "gold") {
      ctx.fillStyle = "#fbbf24";
      ctx.beginPath();
      ctx.arc(x, y + bob, 5.5 * scale, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#fff7d6";
      ctx.beginPath();
      ctx.arc(x - 1.5, y + bob - 1.5, 2 * scale, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillStyle = "#4ade80";
      const s = 6 * scale;
      ctx.fillRect(x - s / 3, y + bob - s, (s * 2) / 3, s * 2);
      ctx.fillRect(x - s, y + bob - s / 3, s * 2, (s * 2) / 3);
    }
  }

  // Zaps
  for (const z of view.zaps) {
    ctx.strokeStyle = z.color;
    ctx.lineWidth = 2.4;
    ctx.globalAlpha = Math.min(1, z.life * 6);
    ctx.beginPath();
    const mx = (toX(z.x1) + toX(z.x2)) / 2 + (Math.random() - 0.5) * 26;
    const my = (toY(z.y1) + toY(z.y2)) / 2 + (Math.random() - 0.5) * 26;
    ctx.moveTo(toX(z.x1), toY(z.y1));
    ctx.lineTo(mx, my);
    ctx.lineTo(toX(z.x2), toY(z.y2));
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  // Enemies
  for (const e of view.enemies) {
    const x = toX(e.x);
    const y = toY(e.y);
    if (x < -90 || x > w + 90 || y < -90 || y > h + 90) continue;
    drawEnemy(ctx, e, x, y, scale, view.time, quality);
  }

  // Bullets
  for (const b of view.bullets) {
    const x = toX(b.x);
    const y = toY(b.y);
    if (x < -40 || x > w + 40 || y < -40 || y > h + 40) continue;
    const ang = Math.atan2(b.vy, b.vx);
    const len = Math.max(10, b.r * 3.2) * scale;
    ctx.strokeStyle = b.color;
    ctx.lineWidth = Math.max(2, b.r * 1.15 * scale);
    ctx.lineCap = "round";
    if (quality === "high") { ctx.shadowColor = b.color; ctx.shadowBlur = 9; }
    ctx.beginPath();
    ctx.moveTo(x - Math.cos(ang) * len, y - Math.sin(ang) * len);
    ctx.lineTo(x, y);
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(x, y, Math.max(1.4, b.r * 0.55 * scale), 0, Math.PI * 2);
    ctx.fill();
  }
  for (const b of view.enemyBullets) {
    const x = toX(b.x);
    const y = toY(b.y);
    ctx.fillStyle = "#a3e635";
    if (quality === "high") { ctx.shadowColor = "#a3e635"; ctx.shadowBlur = 10; }
    ctx.beginPath();
    ctx.arc(x, y, 6 * scale, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
  }

  // Particles
  for (const pt of view.particles) {
    const x = toX(pt.x);
    const y = toY(pt.y);
    if (x < -20 || x > w + 20 || y < -20 || y > h + 20) continue;
    ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
    ctx.fillStyle = pt.color;
    ctx.beginPath();
    ctx.arc(x, y, pt.r * scale, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // Players
  for (const p of view.players) {
    const x = toX(p.x);
    const y = toY(p.y);
    if (!p.alive) {
      ctx.fillStyle = "rgba(226,232,240,0.85)";
      ctx.font = `700 ${Math.round(13 * scale + 4)}px system-ui`;
      ctx.textAlign = "center";
      ctx.fillText(`REVIVE ${Math.ceil(p.respawnT)}s`, x, y);
      continue;
    }
    // Locator ring — your ship is always findable.
    if (p.id === localId) {
      const pulse = 30 + Math.sin(view.time * 4.5) * 5;
      ctx.strokeStyle = p.color;
      ctx.globalAlpha = 0.75;
      ctx.lineWidth = 2;
      ctx.setLineDash([7, 6]);
      ctx.lineDashOffset = -view.time * 26;
      ctx.beginPath();
      ctx.arc(x, y, pulse * scale, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
    }
    drawShip(ctx, p, x, y, scale, view.time, quality);
    // Name + HP bar
    ctx.font = `700 ${Math.round(11 * scale + 3)}px system-ui`;
    ctx.textAlign = "center";
    ctx.fillStyle = "rgba(232,236,255,0.92)";
    ctx.fillText(p.name, x, y - 34 * scale);
    const bw = 46 * scale;
    ctx.fillStyle = "rgba(15,18,40,0.8)";
    ctx.fillRect(x - bw / 2, y - 30 * scale, bw, 5);
    const frac = Math.max(0, p.hp / p.maxHp);
    ctx.fillStyle = frac > 0.45 ? "#4ade80" : frac > 0.22 ? "#fbbf24" : "#f43f5e";
    ctx.fillRect(x - bw / 2, y - 30 * scale, bw * frac, 5);
  }

  // Floaters
  ctx.font = `800 ${Math.round(14 * scale + 3)}px system-ui`;
  ctx.textAlign = "center";
  for (const f of view.floaters) {
    ctx.globalAlpha = Math.min(1, f.life * 1.8);
    ctx.fillStyle = f.color;
    ctx.fillText(f.text, toX(f.x), toY(f.y));
  }
  ctx.globalAlpha = 1;

  return scale;
}

function drawShip(ctx: CanvasRenderingContext2D, p: ViewPlayer, x: number, y: number, scale: number, time: number, quality: "high" | "light") {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(p.angle);
  ctx.scale(scale, scale);
  if (quality === "high") { ctx.shadowColor = p.color; ctx.shadowBlur = 16; }
  const c = p.color;
  const dark = "#0b0e22";
  ctx.lineJoin = "round";

  if (p.neon === "vanguard") {
    // Twin-pod dreadnought: armored hex hull + two side pods with cannons.
    ctx.fillStyle = dark;
    ctx.strokeStyle = c;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(26, 0); ctx.lineTo(12, -13); ctx.lineTo(-14, -15); ctx.lineTo(-22, -6);
    ctx.lineTo(-22, 6); ctx.lineTo(-14, 15); ctx.lineTo(12, 13); ctx.closePath();
    ctx.fill(); ctx.stroke();
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(20, side * 17); ctx.lineTo(6, side * 23); ctx.lineTo(-18, side * 22);
      ctx.lineTo(-24, side * 16); ctx.lineTo(-8, side * 12); ctx.lineTo(12, side * 12);
      ctx.closePath();
      ctx.fill(); ctx.stroke();
      // Pod cannon
      ctx.fillStyle = c;
      ctx.fillRect(18, side * 17 - 2, 13, 4);
      ctx.fillStyle = dark;
      // Engine glow
      ctx.fillStyle = "#fbbf24";
      ctx.globalAlpha = 0.75 + Math.sin(time * 22 + side) * 0.25;
      ctx.beginPath();
      ctx.arc(-23, side * 17, 4.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.fillStyle = dark;
    }
    // Bridge + core
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.moveTo(14, 0); ctx.lineTo(2, -6); ctx.lineTo(-8, 0); ctx.lineTo(2, 6); ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.beginPath(); ctx.arc(3, 0, 3, 0, Math.PI * 2); ctx.fill();
  } else if (p.neon === "engineer") {
    // Ring-forge: rotating forge ring around a triangular core.
    ctx.strokeStyle = c;
    ctx.lineWidth = 3.4;
    if (quality === "high") { ctx.shadowColor = c; ctx.shadowBlur = 12; }
    for (let i = 0; i < 3; i++) {
      const a0 = time * 1.7 + (i / 3) * Math.PI * 2;
      ctx.beginPath();
      ctx.arc(0, 0, 21, a0, a0 + 1.55);
      ctx.stroke();
      // Forge node
      ctx.fillStyle = "#fbbf24";
      ctx.beginPath();
      ctx.arc(Math.cos(a0 + 0.78) * 21, Math.sin(a0 + 0.78) * 21, 3.6, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = dark;
    ctx.strokeStyle = c;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(17, 0); ctx.lineTo(-9, -11); ctx.lineTo(-5, 0); ctx.lineTo(-9, 11); ctx.closePath();
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.moveTo(11, 0); ctx.lineTo(-2, -5); ctx.lineTo(-2, 5); ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.beginPath(); ctx.arc(2, 0, 2.8, 0, Math.PI * 2); ctx.fill();
    // Repair sparkles
    ctx.fillStyle = "#4ade80";
    for (let i = 0; i < 3; i++) {
      const a = time * 2.6 + i * 2.1;
      ctx.globalAlpha = 0.5 + 0.5 * Math.sin(time * 6 + i * 2);
      ctx.fillRect(Math.cos(a) * 15 - 1.5, Math.sin(a) * 15 - 1.5, 3, 3);
    }
    ctx.globalAlpha = 1;
  } else if (p.neon === "phantom") {
    // Blade-wing interceptor: swept crescent wings.
    ctx.fillStyle = dark;
    ctx.strokeStyle = c;
    ctx.lineWidth = 2.3;
    ctx.beginPath();
    ctx.moveTo(27, 0);
    ctx.quadraticCurveTo(6, -7, -4, -8);
    ctx.quadraticCurveTo(-20, -24, -27, -25);
    ctx.quadraticCurveTo(-14, -9, -16, -3);
    ctx.lineTo(-11, 0);
    ctx.lineTo(-16, 3);
    ctx.quadraticCurveTo(-14, 9, -27, 25);
    ctx.quadraticCurveTo(-20, 24, -4, 8);
    ctx.quadraticCurveTo(6, 7, 27, 0);
    ctx.closePath();
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.moveTo(20, 0); ctx.lineTo(2, -4.5); ctx.lineTo(-7, 0); ctx.lineTo(2, 4.5); ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.beginPath(); ctx.arc(7, 0, 2.6, 0, Math.PI * 2); ctx.fill();
    // Wing tip glows
    ctx.fillStyle = c;
    for (const side of [-1, 1]) {
      ctx.beginPath(); ctx.arc(-25, side * 24, 2.6, 0, Math.PI * 2); ctx.fill();
    }
  } else {
    // Striker: sharp arrow fighter with swept wings.
    ctx.fillStyle = dark;
    ctx.strokeStyle = c;
    ctx.lineWidth = 2.3;
    ctx.beginPath();
    ctx.moveTo(26, 0);
    ctx.lineTo(6, -6);
    ctx.lineTo(-8, -21);
    ctx.lineTo(-13, -8);
    ctx.lineTo(-19, -5);
    ctx.lineTo(-15, 0);
    ctx.lineTo(-19, 5);
    ctx.lineTo(-13, 8);
    ctx.lineTo(-8, 21);
    ctx.lineTo(6, 6);
    ctx.closePath();
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.moveTo(19, 0); ctx.lineTo(3, -4.5); ctx.lineTo(-6, 0); ctx.lineTo(3, 4.5); ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.beginPath(); ctx.arc(6, 0, 2.7, 0, Math.PI * 2); ctx.fill();
    // Wing stripes
    ctx.strokeStyle = c;
    ctx.lineWidth = 2;
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(-4, side * 8);
      ctx.lineTo(-9, side * 17);
      ctx.stroke();
    }
  }
  ctx.shadowBlur = 0;

  // Orbit blades / drones / aura visuals
  const w = WEAPONS.find((x) => x.id === p.weaponId);
  if (w && w.orbit > 0) {
    ctx.fillStyle = w.color;
    for (let i = 0; i < w.orbit; i++) {
      const a = p.orbitAngle + (i / w.orbit) * Math.PI * 2 - p.angle;
      ctx.save();
      ctx.translate(Math.cos(a) * 64, Math.sin(a) * 64);
      ctx.rotate(a + Math.PI / 2 + time * 9);
      ctx.beginPath();
      ctx.moveTo(0, -11); ctx.lineTo(4.5, 6); ctx.lineTo(-4.5, 6); ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }
  if (w && w.drone > 0) {
    for (let i = 0; i < w.drone; i++) {
      const a = p.orbitAngle * 0.7 + (i / w.drone) * Math.PI * 2 - p.angle;
      const dx = Math.cos(a) * 52;
      const dy = Math.sin(a) * 52;
      ctx.fillStyle = dark;
      ctx.strokeStyle = w.color;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(dx + 9, dy); ctx.lineTo(dx - 6, dy - 6); ctx.lineTo(dx - 3, dy); ctx.lineTo(dx - 6, dy + 6);
      ctx.closePath();
      ctx.fill(); ctx.stroke();
      ctx.fillStyle = w.color;
      ctx.beginPath(); ctx.arc(dx + 1, dy, 2.2, 0, Math.PI * 2); ctx.fill();
    }
  }
  if (w && w.aura > 0) {
    ctx.strokeStyle = w.color;
    ctx.globalAlpha = 0.16 + 0.07 * Math.sin(time * 3);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, w.aura, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = w.color;
    ctx.globalAlpha = 0.045;
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  ctx.restore();
}

function drawEnemy(ctx: CanvasRenderingContext2D, e: ViewEnemy, x: number, y: number, scale: number, time: number, quality: "high" | "light") {
  const st = ENEMY_STATS[e.type];
  const flash = e.hitT > 0;
  const col = flash ? "#ffffff" : st.color;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  if (quality === "high") { ctx.shadowColor = st.color; ctx.shadowBlur = e.type === "boss" ? 26 : 12; }
  ctx.fillStyle = "#12060f";
  ctx.strokeStyle = col;
  ctx.lineWidth = e.type === "boss" ? 3.4 : 2.2;
  ctx.lineJoin = "round";
  const r = e.r;
  const rot = e.wobble * 0.35;

  if (e.type === "chaser") {
    ctx.rotate(rot);
    ctx.beginPath();
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      const px = Math.cos(a) * r;
      const py = Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      const a2 = a + Math.PI / 4;
      ctx.lineTo(Math.cos(a2) * r * 0.55, Math.sin(a2) * r * 0.55);
    }
    ctx.closePath(); ctx.fill(); ctx.stroke();
  } else if (e.type === "dart") {
    ctx.rotate(Math.sin(e.wobble * 2) * 0.5);
    ctx.beginPath();
    ctx.moveTo(r + 5, 0); ctx.lineTo(-r, -r * 0.75); ctx.lineTo(-r * 0.4, 0); ctx.lineTo(-r, r * 0.75);
    ctx.closePath(); ctx.fill(); ctx.stroke();
  } else if (e.type === "brute") {
    ctx.rotate(rot * 0.5);
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const px = Math.cos(a) * r;
      const py = Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.5;
      const px = Math.cos(a) * r * 0.62;
      const py = Math.sin(a) * r * 0.62;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath(); ctx.stroke();
  } else if (e.type === "orbiter") {
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.72, 0, Math.PI * 2);
    ctx.fill(); ctx.stroke();
    ctx.strokeStyle = col;
    for (let i = 0; i < 3; i++) {
      const a = time * 3.2 + (i / 3) * Math.PI * 2;
      ctx.beginPath();
      ctx.arc(Math.cos(a) * r, Math.sin(a) * r, 4.2, 0, Math.PI * 2);
      ctx.fillStyle = col;
      ctx.fill();
    }
  } else if (e.type === "spitter") {
    ctx.rotate(Math.sin(e.wobble) * 0.4);
    ctx.beginPath();
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 - Math.PI / 2;
      const px = Math.cos(a) * r;
      const py = Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.34 + Math.sin(time * 6) * 1.6, 0, Math.PI * 2);
    ctx.fill();
  } else {
    // Boss: layered capital ship with rotating outer ring + core.
    ctx.rotate(rot * 0.4);
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const rr = i % 2 === 0 ? r : r * 0.78;
      const px = Math.cos(a) * rr;
      const py = Math.sin(a) * rr;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.rotate(-rot * 0.9);
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.58, 0, Math.PI * 2);
    ctx.stroke();
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(Math.cos(a) * r * 0.58, Math.sin(a) * r * 0.58, 5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = flash ? "#ffffff" : "#f43f5e";
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.3 + Math.sin(time * 5) * 2.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.13, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.shadowBlur = 0;

  // Eye
  if (e.type !== "boss" && e.type !== "spitter") {
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(0, 0, Math.max(2.6, r * 0.22), 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(0, 0, Math.max(1.2, r * 0.1), 0, Math.PI * 2);
    ctx.fill();
  }
  if (e.elite) {
    ctx.strokeStyle = "#fbbf24";
    ctx.lineWidth = 2.4;
    ctx.setLineDash([6, 5]);
    ctx.lineDashOffset = -time * 30;
    ctx.beginPath();
    ctx.arc(0, 0, r + 9, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.restore();

  // Big enemies (10x and up): remaining-hits label + health bar, always on.
  if (e.hitsMax >= 10) {
    const bw = (e.type === "boss" ? 118 : 56) * scale;
    const barY = y - (r + 15) * scale;
    ctx.fillStyle = "rgba(15,18,40,0.88)";
    ctx.fillRect(x - bw / 2, barY, bw, 6);
    ctx.fillStyle = e.elite ? "#fbbf24" : "#f43f5e";
    ctx.fillRect(x - bw / 2, barY, bw * Math.max(0, e.hpFrac), 6);
    const label = `${Math.max(0, e.hitsLeft)}×`;
    ctx.font = `900 ${Math.round((e.type === "boss" ? 19 : 15) * scale + 4)}px system-ui`;
    ctx.textAlign = "center";
    const tw = ctx.measureText(label).width + 14;
    ctx.fillStyle = "rgba(10,8,24,0.85)";
    ctx.beginPath();
    ctx.roundRect(x - tw / 2, barY - 26 * scale - 6, tw, 24 * scale + 4, 8);
    ctx.fill();
    ctx.strokeStyle = e.elite ? "#fbbf24" : "#fb7185";
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.fillStyle = "#ffffff";
    ctx.fillText(label, x, barY - 8 * scale - 2);
  }
}
