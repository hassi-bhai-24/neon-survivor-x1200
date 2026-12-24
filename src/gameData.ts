// Neon Survivor X1200 — static game data + save handling.
// Save is validated field-by-field on load: a corrupted or old save can
// never break controls (controls are not stored at all — mouse hold,
// WASD/arrows and touch drag are always on).

export type Mode = "endless" | "story" | "contract";

export interface NeonDef {
  id: string;
  name: string;
  desc: string;
  price: number;
  hp: number;
  speed: number;
  dmgMul: number;
  rateMul: number;
  regen: number;
  volley: number; // projectiles fired at one time, split in all directions
}

export const NEONS: NeonDef[] = [
  { id: "striker", name: "Striker", desc: "Balanced arrow fighter. Fires 2 at a time — front and back.", price: 0, hp: 100, speed: 275, dmgMul: 1, rateMul: 1, regen: 0, volley: 2 },
  { id: "vanguard", name: "Vanguard", desc: "Twin-pod dreadnought. Huge hull, fires 4 at a time.", price: 20000, hp: 190, speed: 215, dmgMul: 1.25, rateMul: 0.9, regen: 0.4, volley: 4 },
  { id: "engineer", name: "Engineer", desc: "Ring-forge repair craft. Regenerates, fires 7 at a time.", price: 50000, hp: 120, speed: 245, dmgMul: 0.9, rateMul: 1.3, regen: 1.6, volley: 7 },
  { id: "phantom", name: "Phantom", desc: "Blade-wing interceptor. Blinding speed, fires 12 at a time.", price: 100000, hp: 80, speed: 335, dmgMul: 1.15, rateMul: 1.15, regen: 0, volley: 12 },
];

export interface WeaponDef {
  id: string;
  name: string;
  desc: string;
  price: number;
  dmg: number;
  rate: number; // shots per second
  count: number; // projectiles per shot
  spread: number; // radians total spread (or ring if >= 6)
  speed: number;
  range: number;
  pierce: number;
  bulletR: number;
  homing: number; // steering strength 0..1
  splash: number; // splash radius, 0 = none
  chain: number; // chain-lightning jumps
  slow: number; // slow factor applied on hit
  orbit: number; // orbiting blades count
  aura: number; // aura radius (damage+slow around ship)
  drone: number; // helper drones
  boomerang: boolean;
  gravity: number; // pull strength on enemies near bullet
  color: string;
}

const W = (w: Partial<WeaponDef> & Pick<WeaponDef, "id" | "name" | "desc" | "price" | "color">): WeaponDef => ({
  dmg: 12, rate: 3.2, count: 1, spread: 0.04, speed: 620, range: 460, pierce: 0,
  bulletR: 4, homing: 0, splash: 0, chain: 0, slow: 0, orbit: 0, aura: 0, drone: 0,
  boomerang: false, gravity: 0, ...w,
});

export const WEAPONS: WeaponDef[] = [
  W({ id: "cannon", name: "Pulse Cannon", desc: "The trusty starter cannon. Steady and true.", price: 0, color: "#22d3ee" }),
  W({ id: "twinfang", name: "Twin Fang", desc: "Rapid-fire fangs. Volleys come much faster.", price: 3000, count: 2, spread: 0.12, dmg: 10, rate: 4.4, color: "#a78bfa" }),
  W({ id: "scatter", name: "Scatter Blaster", desc: "Five-pellet shotgun blast up close.", price: 4500, count: 5, spread: 0.5, dmg: 11, rate: 2.1, range: 400, color: "#fbbf24" }),
  W({ id: "orbit", name: "Orbit Blades", desc: "Blades circle your ship, shredding anything close.", price: 6500, orbit: 3, dmg: 9, rate: 2.4, color: "#34d399" }),
  W({ id: "homing", name: "Homing Missiles", desc: "Missiles that hunt their targets down.", price: 9000, homing: 0.85, dmg: 18, rate: 1.9, speed: 460, bulletR: 5, splash: 46, color: "#fb7185" }),
  W({ id: "chain", name: "Chain Lightning", desc: "Lightning that arcs between enemies.", price: 12000, chain: 3, dmg: 15, rate: 2.1, speed: 900, color: "#fde047" }),
  W({ id: "laser", name: "Laser Lance", desc: "Piercing beam bolts that pass through lines.", price: 16000, pierce: 6, dmg: 16, rate: 2.6, speed: 980, bulletR: 3, color: "#f472b6" }),
  W({ id: "nova", name: "Nova Ring", desc: "Your whole volley bursts out as a ring in every direction.", price: 21000, count: 10, spread: 6.29, dmg: 12, rate: 1.9, range: 430, color: "#38bdf8" }),
  W({ id: "drones", name: "Drone Wing", desc: "Two helper drones fight beside you.", price: 27000, drone: 2, dmg: 10, rate: 2.6, color: "#4ade80" }),
  W({ id: "frost", name: "Frost Aura", desc: "Freezing field slows everything around you.", price: 34000, aura: 150, slow: 0.45, dmg: 10, rate: 2.8, color: "#7dd3fc" }),
  W({ id: "railgun", name: "Railgun", desc: "Massive slug. One shot, huge damage, full pierce.", price: 43000, pierce: 99, dmg: 65, rate: 0.85, speed: 1150, bulletR: 6, range: 640, color: "#e879f9" }),
  W({ id: "boomerang", name: "Void Boomerang", desc: "Blades fly out and carve their way back.", price: 53000, boomerang: true, pierce: 99, dmg: 20, rate: 1.6, count: 2, spread: 0.3, speed: 520, bulletR: 7, color: "#c084fc" }),
  W({ id: "mortar", name: "Star Mortar", desc: "Lobbed star shells with big splash damage.", price: 64000, splash: 95, dmg: 42, rate: 1.05, speed: 430, bulletR: 8, color: "#fca5a5" }),
  W({ id: "plasma", name: "Plasma Orbs", desc: "Slow, huge orbs that melt through crowds.", price: 76000, pierce: 4, dmg: 30, rate: 1.4, speed: 340, bulletR: 11, color: "#2dd4bf" }),
  W({ id: "gravity", name: "Gravity Well", desc: "Singularity rounds drag enemies together.", price: 82000, gravity: 260, pierce: 3, dmg: 14, rate: 1.8, speed: 400, bulletR: 8, color: "#818cf8" }),
  W({ id: "acid", name: "Acid Sprayer", desc: "Rapid acid stream that slows and burns.", price: 90000, slow: 0.3, dmg: 7, rate: 8, spread: 0.22, speed: 560, range: 420, bulletR: 3.5, color: "#a3e635" }),
];

export const COLORS = [
  "#22d3ee", "#f0abfc", "#fbbf24", "#34d399", "#fb7185", "#a78bfa",
  "#38bdf8", "#f97316", "#a3e635", "#f472b6", "#e2e8f0", "#fde047",
];

export interface Biome { name: string; bg: string; nebula: string; nebula2: string; grid: string; planet: string; star: string }

export const BIOMES: Biome[] = [
  { name: "Void Reach", bg: "#05060f", nebula: "#1e1b4b", nebula2: "#0e7490", grid: "rgba(56,189,248,0.07)", planet: "#164e63", star: "#e0f2fe" },
  { name: "Crimson Drift", bg: "#12050a", nebula: "#4c0519", nebula2: "#7c2d12", grid: "rgba(251,113,133,0.07)", planet: "#881337", star: "#ffe4e6" },
  { name: "Emerald Abyss", bg: "#03120c", nebula: "#064e3b", nebula2: "#134e4a", grid: "rgba(52,211,153,0.07)", planet: "#065f46", star: "#d1fae5" },
  { name: "Amber Expanse", bg: "#140d02", nebula: "#451a03", nebula2: "#713f12", grid: "rgba(251,191,36,0.07)", planet: "#92400e", star: "#fef3c7" },
  { name: "Violet Deep", bg: "#0d0518", nebula: "#3b0764", nebula2: "#581c87", grid: "rgba(192,132,252,0.08)", planet: "#6b21a8", star: "#f3e8ff" },
  { name: "Frozen Belt", bg: "#04121c", nebula: "#0c4a6e", nebula2: "#155e75", grid: "rgba(125,211,252,0.08)", planet: "#0369a1", star: "#e0f2fe" },
  { name: "Solar Flare", bg: "#160a02", nebula: "#7c2d12", nebula2: "#9a3412", grid: "rgba(249,115,22,0.08)", planet: "#c2410c", star: "#ffedd5" },
  { name: "Toxic Bloom", bg: "#0a1203", nebula: "#365314", nebula2: "#3f6212", grid: "rgba(163,230,53,0.07)", planet: "#4d7c0f", star: "#ecfccb" },
  { name: "Rose Nebula", bg: "#160510", nebula: "#500724", nebula2: "#831843", grid: "rgba(244,114,182,0.07)", planet: "#9d174d", star: "#fce7f3" },
  { name: "Abyssal Trench", bg: "#020617", nebula: "#172554", nebula2: "#1e3a8a", grid: "rgba(96,165,250,0.08)", planet: "#1d4ed8", star: "#dbeafe" },
  { name: "Ember Core", bg: "#180505", nebula: "#450a0a", nebula2: "#7f1d1d", grid: "rgba(248,113,113,0.07)", planet: "#b91c1c", star: "#fee2e2" },
  { name: "Jade Vortex", bg: "#02120f", nebula: "#042f2e", nebula2: "#115e59", grid: "rgba(45,212,191,0.08)", planet: "#0f766e", star: "#ccfbf1" },
  { name: "Golden Void", bg: "#141003", nebula: "#422006", nebula2: "#854d0e", grid: "rgba(253,224,71,0.07)", planet: "#a16207", star: "#fef9c3" },
  { name: "Ultraviolet", bg: "#0f0520", nebula: "#2e1065", nebula2: "#4c1d95", grid: "rgba(167,139,250,0.09)", planet: "#5b21b6", star: "#ede9fe" },
  { name: "Cryo Storm", bg: "#051018", nebula: "#164e63", nebula2: "#0e7490", grid: "rgba(103,232,249,0.08)", planet: "#155e75", star: "#cffafe" },
  { name: "Magma Field", bg: "#150703", nebula: "#431407", nebula2: "#7c2d12", grid: "rgba(251,146,60,0.08)", planet: "#9a3412", star: "#ffedd5" },
  { name: "Phantom Zone", bg: "#08080f", nebula: "#1f2937", nebula2: "#111827", grid: "rgba(148,163,184,0.08)", planet: "#374151", star: "#f1f5f9" },
  { name: "Neon Harbor", bg: "#031014", nebula: "#083344", nebula2: "#701a75", grid: "rgba(34,211,238,0.09)", planet: "#155e75", star: "#fdf4ff" },
  { name: "Blood Moon", bg: "#14040a", nebula: "#4a044e", nebula2: "#701a75", grid: "rgba(232,121,249,0.07)", planet: "#86198f", star: "#fae8ff" },
  { name: "Final Frontier", bg: "#050510", nebula: "#312e81", nebula2: "#831843", grid: "rgba(129,140,248,0.09)", planet: "#3730a3", star: "#e0e7ff" },
];

export function biomeFor(mode: Mode, stage: number): Biome {
  const idx = mode === "endless" ? 0 : (stage - 1) % BIOMES.length;
  return BIOMES[idx] ?? BIOMES[0]!;
}

export function quotaFor(mode: Mode, stage: number): number {
  if (mode === "endless") return 0;
  if (mode === "story") return 50 + stage * 18;
  // Contract Ops: 100, 300, 700, 1000, then +500 per level. 313 levels.
  if (stage <= 1) return 100;
  if (stage === 2) return 300;
  if (stage === 3) return 700;
  return 1000 + (stage - 4) * 500;
}

export const META_UPGRADES = [
  { id: "hull", name: "Reinforced Hull", desc: "+15 max HP per level", basePrice: 3500, max: 10 },
  { id: "power", name: "Overcharged Core", desc: "+6% damage per level", basePrice: 4500, max: 10 },
  { id: "thrusters", name: "Ion Thrusters", desc: "+4% speed per level", basePrice: 3500, max: 10 },
  { id: "magnet", name: "Tractor Field", desc: "+25% pickup range per level", basePrice: 3000, max: 10 },
  { id: "greed", name: "Gold Plating", desc: "+8% gold earned per level", basePrice: 6000, max: 10 },
] as const;

export type MetaId = (typeof META_UPGRADES)[number]["id"];

export interface RunRecord { score: number; mode: Mode; stage: number; kills: number; time: number; date: string }

export interface Save {
  gold: number;
  neon: string;
  weapon: string;
  color: string;
  name: string;
  playerId: string;
  unlockedNeons: string[];
  unlockedWeapons: string[];
  storyUnlocked: number;
  contractUnlocked: number;
  bestScore: number;
  totalKills: number;
  totalRuns: number;
  meta: Record<MetaId, number>;
  runs: RunRecord[];
  music: boolean;
  sfx: boolean;
  quality: "auto" | "high" | "light";
  shake: boolean;
}

const SAVE_KEY = "neon-survivor-x1200-save-v1";

function freshSave(): Save {
  return {
    gold: 0, neon: "striker", weapon: "cannon", color: COLORS[0]!, name: "Pilot",
    playerId: `p-${Math.random().toString(36).slice(2, 10)}`,
    unlockedNeons: ["striker"], unlockedWeapons: ["cannon"],
    storyUnlocked: 1, contractUnlocked: 1, bestScore: 0, totalKills: 0, totalRuns: 0,
    meta: { hull: 0, power: 0, thrusters: 0, magnet: 0, greed: 0 },
    runs: [], music: true, sfx: true, quality: "auto", shake: true,
  };
}

const num = (v: unknown, fallback: number, min = 0, max = 1e9) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
const strArr = (v: unknown, fallback: string[]) =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : fallback;

export function loadSave(): Save {
  const base = freshSave();
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return base;
    const p = JSON.parse(raw) as Record<string, unknown>;
    const metaRaw = (p.meta ?? {}) as Record<string, unknown>;
    const save: Save = {
      gold: Math.floor(num(p.gold, 0)),
      neon: NEONS.some((n) => n.id === p.neon) ? (p.neon as string) : "striker",
      weapon: WEAPONS.some((w) => w.id === p.weapon) ? (p.weapon as string) : "cannon",
      color: typeof p.color === "string" && /^#[0-9a-fA-F]{6}$/.test(p.color) ? p.color : base.color,
      name: typeof p.name === "string" && p.name.trim() ? p.name.slice(0, 20) : "Pilot",
      playerId: typeof p.playerId === "string" && p.playerId.length >= 4 ? p.playerId : base.playerId,
      unlockedNeons: Array.from(new Set(["striker", ...strArr(p.unlockedNeons, [])])),
      unlockedWeapons: Array.from(new Set(["cannon", ...strArr(p.unlockedWeapons, [])])),
      storyUnlocked: Math.floor(num(p.storyUnlocked, 1, 1, 120)),
      contractUnlocked: Math.floor(num(p.contractUnlocked, 1, 1, 313)),
      bestScore: Math.floor(num(p.bestScore, 0)),
      totalKills: Math.floor(num(p.totalKills, 0)),
      totalRuns: Math.floor(num(p.totalRuns, 0)),
      meta: {
        hull: Math.floor(num(metaRaw.hull, 0, 0, 10)),
        power: Math.floor(num(metaRaw.power, 0, 0, 10)),
        thrusters: Math.floor(num(metaRaw.thrusters, 0, 0, 10)),
        magnet: Math.floor(num(metaRaw.magnet, 0, 0, 10)),
        greed: Math.floor(num(metaRaw.greed, 0, 0, 10)),
      },
      runs: Array.isArray(p.runs)
        ? (p.runs as unknown[])
            .filter(
              (r): r is RunRecord =>
                typeof r === "object" && r !== null &&
                typeof (r as RunRecord).score === "number" &&
                typeof (r as RunRecord).kills === "number" &&
                typeof (r as RunRecord).stage === "number" &&
                typeof (r as RunRecord).date === "string" &&
                ((r as RunRecord).mode === "endless" ||
                  (r as RunRecord).mode === "story" ||
                  (r as RunRecord).mode === "contract"),
            )
            .slice(0, 10)
        : [],
      music: p.music !== false,
      sfx: p.sfx !== false,
      quality: p.quality === "high" || p.quality === "light" ? p.quality : "auto",
      shake: p.shake !== false,
    };
    if (!save.unlockedNeons.includes(save.neon)) save.neon = "striker";
    if (!save.unlockedWeapons.includes(save.weapon)) save.weapon = "cannon";
    return save;
  } catch {
    return base;
  }
}

export function storeSave(save: Save) {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(save));
  } catch {
    /* storage full/blocked — game still runs */
  }
}

export const ACHIEVEMENTS = [
  { id: "first-blood", name: "First Blood", desc: "Destroy 100 enemies total", test: (s: Save) => s.totalKills >= 100 },
  { id: "slayer", name: "Void Slayer", desc: "Destroy 5,000 enemies total", test: (s: Save) => s.totalKills >= 5000 },
  { id: "annihilator", name: "Annihilator", desc: "Destroy 50,000 enemies total", test: (s: Save) => s.totalKills >= 50000 },
  { id: "rich", name: "Gold Baron", desc: "Hold 25,000 gold at once", test: (s: Save) => s.gold >= 25000 },
  { id: "story10", name: "Story Runner", desc: "Reach Story mission 10", test: (s: Save) => s.storyUnlocked >= 10 },
  { id: "story60", name: "Saga Hero", desc: "Reach Story mission 60", test: (s: Save) => s.storyUnlocked >= 60 },
  { id: "contract10", name: "Contract Pro", desc: "Reach Contract level 10", test: (s: Save) => s.contractUnlocked >= 10 },
  { id: "collector", name: "Collector", desc: "Own all 4 neons", test: (s: Save) => s.unlockedNeons.length >= 4 },
  { id: "arsenal", name: "Full Arsenal", desc: "Own 10 weapons", test: (s: Save) => s.unlockedWeapons.length >= 10 },
  { id: "legend", name: "Living Legend", desc: "Score 100,000 in one run", test: (s: Save) => s.bestScore >= 100000 },
];

export function rankFor(score: number): string {
  if (score >= 150000) return "S — Neon Legend";
  if (score >= 80000) return "A — Void Ace";
  if (score >= 40000) return "B — Star Hunter";
  if (score >= 15000) return "C — Survivor";
  if (score >= 5000) return "D — Rookie";
  return "E — Cadet";
}

// ---------------- Short commands: story missions & contract ops -------
// No big explanations: a title plus ONE short command (1-2 lines max),
// even in Story and Contract modes. Deterministic per stage, so squadron
// guests read the same command as the host. Contract threat is rolled
// fresh every attempt (always HIGH or worse) and shown before launch.

export interface ThreatTier { label: string; mul: number; color: string; desc: string }

/** Contract Ops threat: random every attempt, but always high. */
export function rollContractThreat(): ThreatTier {
  const roll = Math.random();
  const jitter = (lo: number, hi: number) => Math.round((lo + Math.random() * (hi - lo)) * 100) / 100;
  if (roll < 0.35) return { label: "HIGH", mul: jitter(1.7, 1.95), color: "#fbbf24", desc: "Heavy swarm." };
  if (roll < 0.67) return { label: "SEVERE", mul: jitter(2.05, 2.4), color: "#fb923c", desc: "Keep moving." };
  if (roll < 0.89) return { label: "EXTREME", mul: jitter(2.5, 2.85), color: "#fb7185", desc: "Very hard." };
  return { label: "NIGHTMARE", mul: jitter(2.95, 3.3), color: "#e879f9", desc: "Huge payout. Stay alive." };
}

export interface Briefing {
  kicker: string; // mode / stage line
  title: string;
  command: string; // the one short order — 1-2 lines, nothing more
}

function seededPick<T>(list: readonly T[], seed: number): T {
  const idx = Math.abs(Math.floor(Math.sin(seed * 127.1 + 311.7) * 43758.5453)) % list.length;
  return list[idx] ?? list[0]!;
}

const COLONIES = [
  "Lantern Bay", "Kestrel Dock", "Mother's Rest", "Port Saffron", "Little Bahawalpur",
  "Tidewater", "Emberfall", "Saint Orbit", "The Glass Farms", "Noor Station",
  "Cinder Hollow", "Vigil Point", "Amber Quay", "The Saltworks", "Far Lantern",
  "Juno's Cradle", "Harbor Minor", "The Listening Post", "Rose Anchorage", "Last Orchard",
];

const STORY_TITLES = [
  "Hold the {c} Line", "Lights Over {c}", "The {c} Distress Call", "No One Left at {c}",
  "Shield of {c}", "The Road to {c}", "Fire Over {c}", "Keep {c} Breathing",
  "The {c} Evacuation", "Stand at {c}", "What {c} Is Worth", "The Bells of {c}",
];

const CONTRACT_CLIENTS = [
  "Neon Harbor Guild", "Free Traders of the Ring", "The Saltworks Combine", "Widows' Relief Fund",
  "Kestrel Shipping", "The Glass Farmers' Union", "Port Saffron Council", "Emberfall Miners' Cooperative",
  "The Cartographers", "Noor Station Authority",
];
const CONTRACT_CODENAMES = [
  "IRON BLOOM", "GLASS HARVEST", "SILENT LEDGER", "EMBER TAX", "VELVET SIEGE",
  "HOLLOW CROWN", "SALT AND STATIC", "THE LONG RECEIPT", "CRIMSON AUDIT", "PALE HARBOR",
  "THORN DIVIDEND", "MIDNIGHT CARGO", "ASHEN PROMISE", "THE NINTH BELL", "WIDOW'S CUT",
  "STATIC REQUIEM", "GILDED TEETH", "THE QUIET LEDGER", "ORPHAN ORBIT", "FINAL INVOICE",
];
const CONTRACT_JOBS = ["Sector Purge", "Convoy Screen", "Blockade Break", "Bounty Sweep", "Salvage Guard"];

export function briefingFor(mode: Mode, stage: number): Briefing {
  const quota = quotaFor(mode, stage).toLocaleString();
  const boss = mode === "story" ? stage % 10 === 0 : mode === "contract" ? stage % 25 === 0 : false;
  const bossNote = boss ? " Boss at the end." : "";

  if (mode === "story") {
    const colony = seededPick(COLONIES, stage * 13 + 5);
    return {
      kicker: `STORY · MISSION ${stage} OF 120`,
      title: stage === 120 ? "Dawn, Whatever It Costs" : seededPick(STORY_TITLES, stage * 17 + 2).replace("{c}", colony),
      command: `Destroy ${quota} hostiles over ${colony}. Just move — auto-fire.${bossNote}`,
    };
  }

  const client = seededPick(CONTRACT_CLIENTS, stage * 11 + 4);
  const codename = seededPick(CONTRACT_CODENAMES, stage * 23 + 6);
  const job = seededPick(CONTRACT_JOBS, stage * 29 + 8);
  return {
    kicker: `CONTRACT ${stage} OF 313 · ${client.toUpperCase()}`,
    title: `Operation ${codename}`,
    command: `${job}: destroy ${quota} hostiles. Threat HIGH+ — check before launch.${bossNote}`,
  };
}

/** Mid-mission command at objective milestones (0 = launch). One line. */
export function commsFor(mode: Mode, stage: number, milestone: number): string {
  if (mode === "endless") return "";
  const lines: Record<number, string> = {
    0: "Go. Just move — auto-fire.",
    25: "25% done. Keep moving.",
    50: "Halfway. Don't stop.",
    75: "75% done. Finish it.",
    90: "Almost there. Stay alive.",
  };
  void stage;
  return lines[milestone] ?? lines[0]!;
}

/** End-of-mission line. One short line. */
export function debriefFor(mode: Mode, stage: number, won: boolean): string {
  if (mode === "story") {
    if (stage === 120 && won) return "The Heart is silent. War over.";
    return won ? "Colony safe. Well flown." : "Ship down. Fly again.";
  }
  if (mode === "contract") return won ? "Contract complete. Gold paid." : "Contract failed. Roll again.";
  return won ? "You survived." : "Ship destroyed.";
}
