import { useEffect, useRef, useState } from "react";
import { api } from "./api";
import {
  Sim, UPGRADE_DEFS, drawGame, simToView, parseSnapshot, WORLD,
  type Input, type PlayerInit, type SnapshotData, type View, type ViewPlayer,
} from "./engine";
import { NEONS, WEAPONS, biomeFor, briefingFor, debriefFor, rankFor, type Mode, type Save } from "./gameData";
import { setAudioPrefs, sfx, startMusic, stopMusic } from "./audio";

export interface RoomPlayerMeta {
  playerId: string;
  name: string;
  color: string;
  neon: string;
  weapon: string;
  isHost: boolean;
  metaHp: number;
  metaDmg: number;
  metaSpeed: number;
  metaMagnet: number;
}

export interface RunResult {
  won: boolean;
  score: number;
  kills: number;
  gold: number;
  time: number;
  mode: Mode;
  stage: number;
}

interface Props {
  kind: "solo" | "host" | "guest";
  mode: Mode;
  stage: number;
  code: string | null;
  localId: string;
  token: string;
  initialPlayers: RoomPlayerMeta[];
  save: Save;
  onExit: () => void;
  onRunEnd: (r: RunResult) => void;
  onRestart: () => void;
  onStageChange?: (stage: number) => void;
}

interface Hud {
  hp: number;
  maxHp: number;
  score: number;
  kills: number;
  quota: number;
  gold: number;
  time: number;
  level: number;
  xpFrac: number;
  banner: string;
  state: string;
  curStage: number;
  upgradePrice: number;
  upgradesBought: number;
  upgradeCounts: Record<string, number>;
  threatLabel: string;
  threatMul: number;
  comms: string;
  squad: { id: string; name: string; color: string; hpFrac: number; alive: boolean }[];
}

const fmtTime = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;

function metaInit(save: Save): Omit<PlayerInit, "id" | "name" | "color" | "neon" | "weapon"> {
  return {
    metaHp: save.meta.hull * 15,
    metaDmg: 1 + save.meta.power * 0.06,
    metaSpeed: 1 + save.meta.thrusters * 0.04,
    metaMagnet: 1 + save.meta.magnet * 0.25,
  };
}

export function GameScreen({ kind, mode, stage, code, localId, token, initialPlayers, save, onExit, onRunEnd, onRestart, onStageChange }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const simRef = useRef<Sim | null>(null);
  const snapRef = useRef<SnapshotData | null>(null);
  const snapAtRef = useRef(0);
  const metaRef = useRef<RoomPlayerMeta[]>(initialPlayers);
  const inputRef = useRef<Input>({ mx: 0, my: 0, aim: null, firing: false });
  const keysRef = useRef<Set<string>>(new Set());
  const pointerRef = useRef<{ down: boolean; x: number; y: number; type: string; id: number }>({ down: false, x: 0, y: 0, type: "", id: -1 });
  const joyRef = useRef<{ active: boolean; id: number; ox: number; oy: number; dx: number; dy: number }>({ active: false, id: -1, ox: 0, oy: 0, dx: 0, dy: 0 });
  const predRef = useRef<{ x: number; y: number } | null>(null);
  const pausedRef = useRef(false);
  const endedRef = useRef(false);
  // Cumulative totals already reported via onRunEnd, so completing
  // several missions in one run records each stage's delta once.
  const recordedRef = useRef({ score: 0, kills: 0, gold: 0, time: 0 });
  const qualityRef = useRef<"high" | "light">(save.quality === "light" ? "light" : "high");
  const [hud, setHud] = useState<Hud | null>(null);
  const [paused, setPaused] = useState(false);
  const [joyVis, setJoyVis] = useState<{ ox: number; oy: number; dx: number; dy: number } | null>(null);
  const [netNote, setNetNote] = useState("");
  const curStage = hud?.curStage ?? stage;

  // ---- Build simulation (solo / host) ----
  useEffect(() => {
    setAudioPrefs(save.music, save.sfx);
    startMusic();
    if (kind !== "guest") {
      const inits: PlayerInit[] =
        kind === "solo"
          ? [{ id: localId, name: save.name, color: save.color, neon: save.neon, weapon: save.weapon, ...metaInit(save) }]
          : initialPlayers.map((p) => ({
              id: p.playerId, name: p.name, color: p.color, neon: p.neon, weapon: p.weapon,
              metaHp: p.metaHp, metaDmg: p.metaDmg, metaSpeed: p.metaSpeed, metaMagnet: p.metaMagnet,
            }));
      const sim = new Sim(mode, stage, inits.length ? inits : [{ id: localId, name: save.name, color: save.color, neon: save.neon, weapon: save.weapon, ...metaInit(save) }]);
      sim.onEvent = (k) => sfx(k);
      simRef.current = sim;
      setHud(hudFromSim(sim));
    }
    return () => stopMusic();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- Keyboard ----
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (["arrowup", "arrowdown", "arrowleft", "arrowright", " "].includes(k)) e.preventDefault();
      keysRef.current.add(k);
      if (kind !== "guest" && k === "enter" && simRef.current?.state === "briefing") {
        simRef.current.startMission();
        setHud(hudFromSim(simRef.current));
      } else if (kind !== "guest" && k === "u") {
        // Upgrade shop: open/close any time, buy with score.
        const sim = simRef.current;
        if (sim) {
          if (sim.state === "upgrade") sim.closeUpgrade();
          else { pausedRef.current = false; setPaused(false); sim.openUpgrade(); }
          setHud(hudFromSim(sim));
        }
      } else if (k === "p" || k === "escape") {
        if (kind !== "guest") {
          if (simRef.current?.state === "upgrade") {
            if (k === "escape") {
              simRef.current.closeUpgrade();
              setHud(hudFromSim(simRef.current));
            }
          } else {
            togglePause();
          }
        }
      }
    };
    const up = (e: KeyboardEvent) => keysRef.current.delete(e.key.toLowerCase());
    const blur = () => {
      keysRef.current.clear();
      pointerRef.current.down = false;
      joyRef.current.active = false;
      setJoyVis(null);
      // Never freeze on blur: solo/host auto-pauses and can resume;
      // the loop itself keeps running.
      if (kind !== "guest" && simRef.current?.state === "playing") {
        pausedRef.current = true;
        setPaused(true);
      }
    };
    const onVisibility = () => {
      // Phone call / app switch / screen lock: pause solo & host so
      // the run is still alive when the player comes back.
      if (document.hidden) blur();
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
      document.removeEventListener("visibilitychange", onVisibility);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind]);

  function openShop() {
    sfx("click");
    pausedRef.current = false;
    setPaused(false);
    simRef.current?.openUpgrade();
    if (simRef.current) setHud(hudFromSim(simRef.current));
  }

  function togglePause() {
    pausedRef.current = !pausedRef.current;
    setPaused(pausedRef.current);
  }

  // ---- Pointer input (mouse hold + touch joystick) ----
  function onPointerDown(e: React.PointerEvent) {
    const rect = wrapRef.current?.getBoundingClientRect();
    if (!rect) return;
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    if (e.pointerType === "touch") {
      // One steering thumb only: a second finger (e.g. reaching for
      // Pause/Upgrade) must never steal or reset the joystick.
      if (joyRef.current.active) return;
      (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
      // Keep the whole joystick ring on screen, even when the thumb
      // lands right at an edge or corner.
      const ox = Math.max(56, Math.min(rect.width - 56, x));
      const oy = Math.max(56, Math.min(rect.height - 56, y));
      joyRef.current = { active: true, id: e.pointerId, ox, oy, dx: x - ox, dy: y - oy };
      setJoyVis({ ox, oy, dx: x - ox, dy: y - oy });
    } else {
      (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
      pointerRef.current = { down: true, x, y, type: e.pointerType, id: e.pointerId };
    }
  }
  function onPointerMove(e: React.PointerEvent) {
    const rect = wrapRef.current?.getBoundingClientRect();
    if (!rect) return;
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    if (joyRef.current.active && e.pointerId === joyRef.current.id) {
      let dx = x - joyRef.current.ox;
      let dy = y - joyRef.current.oy;
      const d = Math.hypot(dx, dy);
      // Floating base: drag past the ring and the base follows the
      // thumb, so long drags keep full control instead of pinning
      // at max tilt or sliding off the edge.
      if (d > 52) {
        const pull = (d - 52) / d;
        joyRef.current.ox += dx * pull;
        joyRef.current.oy += dy * pull;
        dx = x - joyRef.current.ox;
        dy = y - joyRef.current.oy;
      }
      joyRef.current.dx = dx;
      joyRef.current.dy = dy;
      setJoyVis({ ox: joyRef.current.ox, oy: joyRef.current.oy, dx, dy });
    } else if (pointerRef.current.down && e.pointerId === pointerRef.current.id) {
      pointerRef.current.x = x;
      pointerRef.current.y = y;
    }
  }
  function onPointerUp(e: React.PointerEvent) {
    if (e.pointerId === joyRef.current.id) {
      joyRef.current.active = false;
      joyRef.current.dx = 0;
      joyRef.current.dy = 0;
      setJoyVis(null);
    }
    if (e.pointerId === pointerRef.current.id) pointerRef.current.down = false;
  }

  function computeInput(w: number, h: number): Input {
    const keys = keysRef.current;
    let mx = 0;
    let my = 0;
    if (keys.has("a") || keys.has("arrowleft")) mx -= 1;
    if (keys.has("d") || keys.has("arrowright")) mx += 1;
    if (keys.has("w") || keys.has("arrowup")) my -= 1;
    if (keys.has("s") || keys.has("arrowdown")) my += 1;
    let aim: number | null = null;
    let firing = keys.has("f") || keys.has(" ");
    const joy = joyRef.current;
    if (joy.active) {
      const d = Math.hypot(joy.dx, joy.dy);
      if (d > 6) {
        const mag = Math.min(1, d / 46);
        mx = (joy.dx / d) * mag;
        my = (joy.dy / d) * mag;
      }
    }
    const ptr = pointerRef.current;
    if (ptr.down) {
      // Ship is camera-centered, so screen center is the ship.
      const dx = ptr.x - w / 2;
      const dy = ptr.y - h / 2;
      const d = Math.hypot(dx, dy);
      aim = Math.atan2(dy, dx);
      firing = true;
      if (d > 26) {
        const mag = Math.min(1, d / 150);
        mx = (dx / d) * mag;
        my = (dy / d) * mag;
      } else if (mx === 0 && my === 0) {
        mx = 0;
        my = 0;
      }
    }
    const mag = Math.hypot(mx, my);
    if (mag > 1) { mx /= mag; my /= mag; }
    return { mx, my, aim, firing };
  }

  // ---- Main loop ----
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    let hudT = 0;
    let frameAcc = 0;
    let frameN = 0;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const canvas = canvasRef.current;
      const wrap = wrapRef.current;
      if (!canvas || !wrap) return;
      // If the rAF timestamp stalls (hidden tab / throttled webview),
      // dt is 0: never invent sim time for those frames, or thousands
      // of zero-dt callbacks would silently advance (and kill) the run
      // while the HUD stays frozen.
      const rawDt = (now - last) / 1000;
      const dt = rawDt > 0 ? Math.min(0.05, rawDt) : 0;
      last = now;
      // Adaptive quality: weak devices drop to light graphics.
      frameAcc += dt;
      frameN++;
      if (frameN >= 90) {
        const avg = frameAcc / frameN;
        if (save.quality === "auto" && avg > 0.026) qualityRef.current = "light";
        frameAcc = 0;
        frameN = 0;
      }
      const w = wrap.clientWidth;
      const h = wrap.clientHeight;
      // Adaptive resolution for every display: crisp on phones and
      // laptops, pixel-capped on ultrawide/4K so weak GPUs keep up.
      // Re-read every frame, so rotation/resize/fold/unfold just work.
      const dprCap = qualityRef.current === "high" ? 1.75 : 1.2;
      const pixelCap = qualityRef.current === "high" ? 4_500_000 : 2_500_000;
      const areaDpr = Math.sqrt(pixelCap / Math.max(1, w * h));
      const dpr = Math.max(0.6, Math.min(dprCap, window.devicePixelRatio || 1, areaDpr));
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      if (canvas.style.width !== `${w}px`) canvas.style.width = `${w}px`;
      if (canvas.style.height !== `${h}px`) canvas.style.height = `${h}px`;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const input = computeInput(w, h);
      inputRef.current = input;

      let view: View | null = null;
      let camX = WORLD / 2;
      let camY = WORLD / 2;
      let shake = 0;

      if (kind !== "guest") {
        const sim = simRef.current;
        if (sim) {
          sim.setInput(localId, input);
          if (!pausedRef.current && dt > 0) sim.step(dt);
          view = simToView(sim);
          const me = sim.players.find((p) => p.id === localId) ?? sim.players[0];
          if (me) { camX = me.x; camY = me.y; }
          shake = save.shake ? sim.shake : 0;
          hudT -= Math.max(dt, 1 / 120);
          if (hudT <= 0) {
            hudT = 0.12;
            setHud(hudFromSim(sim));
            maybeEnd(sim.state, sim.score, sim.kills, sim.goldEarned, sim.time, sim.stage);
          }
        }
      } else {
        const snap = snapRef.current;
        if (snap) {
          const age = Math.min(0.35, (performance.now() - snapAtRef.current) / 1000);
          view = snapshotToView(snap, metaRef.current, age, localId, predRef, input, dt);
          const me = view.players.find((p) => p.id === localId) ?? view.players[0];
          if (me) { camX = me.x; camY = me.y; }
          hudT -= Math.max(dt, 1 / 120);
          if (hudT <= 0) {
            hudT = 0.12;
            setHud(hudFromSnap(snap, metaRef.current));
            maybeEnd(snap.state, snap.score, snap.kills, snap.gold, snap.t, snap.stage ?? stage);
          }
        } else {
          view = emptyView();
          if (hudT <= 0) { hudT = 0.3; setNetNote("Connecting to host…"); }
          hudT -= dt;
        }
      }

      if (view) {
        const stageNow = simRef.current?.stage ?? snapRef.current?.stage ?? stage;
        drawGame(ctx, w, h, view, camX, camY, biomeFor(mode, stageNow), stageNow * 13 + (mode === "story" ? 1000 : mode === "contract" ? 2000 : 0), localId, qualityRef.current, shake);
      }

      // Test hook: lets verification read live gameplay state.
      (window as unknown as { __neonX1200?: () => unknown }).__neonX1200 = () => {
        const sim = simRef.current;
        const snap = snapRef.current;
        const me = view?.players.find((p) => p.id === localId);
        return {
          kind, mode, stage: sim?.stage ?? snap?.stage ?? stage,
          state: sim?.state ?? snap?.state ?? "connecting",
          level: sim?.level ?? snap?.level ?? 1,
          upgradePrice: sim?.upgradePrice() ?? snap?.upgradePrice ?? 1000,
          upgradesBought: sim?.upgradesBought ?? snap?.upgradesBought ?? 0,
          upgradeCounts: sim?.upgradeCounts ?? snap?.upgradeCounts ?? {},
          up: sim ? { ...sim.up } : null,
          time: sim?.time ?? snap?.t ?? 0,
          enemies: view?.enemies.length ?? 0,
          bullets: view?.bullets.length ?? 0,
          kills: sim?.kills ?? snap?.kills ?? 0,
          score: sim?.score ?? snap?.score ?? 0,
          player: me ? { x: Math.round(me.x), y: Math.round(me.y), hp: Math.round(me.hp), alive: me.alive } : null,
          volley: sim?.players.find((pl) => pl.id === localId)?.volley ?? null,
          bulletsBehind: me
            ? (view?.bullets ?? []).filter((b) => b.vx * Math.cos(me.angle) + b.vy * Math.sin(me.angle) < 0).length
            : 0,
          bigEnemies: (view?.enemies ?? []).filter((e) => e.hitsMax >= 10).map((e) => `${e.hitsLeft}/${e.hitsMax}x`),
          players: view?.players.length ?? 0,
          threatLabel: sim?.threat.label ?? snap?.threatLabel ?? null,
          threatMul: sim?.threat.mul ?? snap?.threatMul ?? null,
          difficulty: sim ? Math.round(sim.difficulty() * 100) / 100 : null,
          comms: sim?.comms ?? snap?.comms ?? "",
          objective: { kills: sim?.stageKills ?? snap?.stageKills ?? 0, quota: sim?.quota ?? snap?.quota ?? 0 },
        };
      };
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, mode, stage]);

  function maybeEnd(state: string, score: number, kills: number, gold: number, time: number, endStage: number) {
    if (state === "playing" || state === "briefing") endedRef.current = false;
    const finished = state === "won" || state === "lost";
    if (finished && !endedRef.current) {
      endedRef.current = true;
      const prev = recordedRef.current;
      recordedRef.current = { score, kills, gold, time };
      onRunEnd({
        won: state !== "lost",
        score: Math.max(0, score - prev.score),
        kills: kills - prev.kills,
        gold: gold - prev.gold,
        time: time - prev.time,
        mode, stage: endStage,
      });
    }
  }

  function hudFromSim(sim: Sim): Hud {
    const me = sim.players.find((p) => p.id === localId) ?? sim.players[0]!;
    return {
      hp: Math.max(0, Math.ceil(me.hp)), maxHp: me.maxHp, score: sim.score,
      kills: sim.quota > 0 ? sim.stageKills : sim.kills, quota: sim.quota, gold: sim.goldEarned, time: sim.time,
      level: sim.level, xpFrac: Math.min(1, sim.xp / sim.xpNext),
      banner: sim.bannerT > 0 ? sim.banner : "", state: sim.state, curStage: sim.stage,
      upgradePrice: sim.upgradePrice(), upgradesBought: sim.upgradesBought, upgradeCounts: { ...sim.upgradeCounts },
      threatLabel: sim.threat.label, threatMul: sim.threat.mul, comms: sim.commsT > 0 ? sim.comms : "",
      squad: sim.players.map((p) => ({ id: p.id, name: p.name, color: p.color, hpFrac: Math.max(0, p.hp / p.maxHp), alive: p.alive })),
    };
  }
  function hudFromSnap(snap: SnapshotData, meta: RoomPlayerMeta[]): Hud {
    const meRow = snap.players.find((p) => p[0] === localId) ?? snap.players[0];
    return {
      hp: meRow ? Math.max(0, meRow[4]) : 0, maxHp: meRow ? meRow[5] : 100,
      score: snap.score, kills: snap.quota > 0 ? (snap.stageKills ?? snap.kills) : snap.kills, quota: snap.quota, gold: snap.gold,
      time: snap.t, level: snap.level, xpFrac: Math.min(1, snap.xp / Math.max(1, snap.xpNext)),
      banner: snap.banner, state: snap.state, curStage: snap.stage ?? stage,
      upgradePrice: snap.upgradePrice ?? 1000, upgradesBought: snap.upgradesBought ?? 0, upgradeCounts: snap.upgradeCounts ?? {},
      threatLabel: snap.threatLabel ?? "AUTO", threatMul: snap.threatMul ?? 1, comms: snap.comms ?? "",
      squad: snap.players.map((row) => {
        const m = meta.find((x) => x.playerId === row[0]);
        return { id: row[0], name: m?.name ?? "Pilot", color: m?.color ?? "#22d3ee", hpFrac: row[5] > 0 ? row[4] / row[5] : 0, alive: row[6] === 1 };
      }),
    };
  }

  // ---- Squadron networking ----
  useEffect(() => {
    if (kind === "solo" || !code) return;
    let stop = false;
    let timer: number | undefined;
    const tick = async () => {
      if (stop) return;
      try {
        if (kind === "host") {
          const sim = simRef.current;
          if (sim) {
            const res = await api.postSnapshot({
              code, playerId: localId, token, snapshot: sim.snapshot(),
              ended: sim.state === "won" || sim.state === "lost",
            });
            if (res.ok) {
              metaRef.current = res.players;
              for (const inp of res.inputs) {
                sim.setInput(inp.playerId, { mx: inp.mx, my: inp.my, aim: inp.aim, firing: inp.firing });
              }
              // Late joiners drop straight into the arena.
              for (const p of res.players) {
                if (!sim.players.some((sp) => sp.id === p.playerId)) {
                  sim.addPlayer({
                    id: p.playerId, name: p.name, color: p.color, neon: p.neon, weapon: p.weapon,
                    metaHp: p.metaHp, metaDmg: p.metaDmg, metaSpeed: p.metaSpeed, metaMagnet: p.metaMagnet,
                  });
                }
              }
            }
          }
        } else {
          const inp = inputRef.current;
          const res = await api.postInput({
            code, playerId: localId, token, mx: inp.mx, my: inp.my, aim: inp.aim, firing: inp.firing,
          });
          if (res.ok) {
            metaRef.current = res.players;
            const snap = parseSnapshot(res.snapshot);
            if (snap) {
              snapRef.current = snap;
              snapAtRef.current = performance.now();
              setNetNote("");
            }
          }
        }
      } catch {
        if (kind === "guest") setNetNote("Connection hiccup — retrying…");
      }
      if (!stop) timer = window.setTimeout(tick, kind === "host" ? 140 : 120);
    };
    void tick();
    return () => {
      stop = true;
      if (timer) window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, code]);

  const state = hud?.state ?? "playing";
  const ended = state === "won" || state === "lost";
  const briefing = mode !== "endless" ? briefingFor(mode, curStage) : null;
  const objectiveFrac = hud && hud.quota > 0 ? Math.min(1, hud.kills / hud.quota) : 0;

  const localNeon = NEONS.find((n) => n.id === save.neon) ?? NEONS[0]!;
  const localWeapon = WEAPONS.find((w) => w.id === save.weapon) ?? WEAPONS[0]!;
  const hpFrac = hud ? Math.max(0, Math.min(1, hud.hp / Math.max(1, hud.maxHp))) : 1;

  return (
    <div ref={wrapRef} className="game-wrap relative h-full w-full overflow-hidden bg-[#060a12]">
      <canvas
        ref={canvasRef}
        className="game-canvas absolute inset-0"
        aria-label="Neon Survivor arena. Just move — auto-fire."
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onContextMenu={(e) => e.preventDefault()}
      />

      {/* Touch joystick visual */}
      {joyVis && (
        <>
          <div
            className="pointer-events-none absolute z-[5] rounded-full border-2 border-cyan-300/50"
            style={{ left: joyVis.ox - 52, top: joyVis.oy - 52, width: 104, height: 104 }}
          />
          <div
            className="pointer-events-none absolute z-[5] rounded-full bg-cyan-300/70"
            style={{
              left: joyVis.ox + Math.max(-44, Math.min(44, joyVis.dx)) - 24,
              top: joyVis.oy + Math.max(-44, Math.min(44, joyVis.dy)) - 24,
              width: 48, height: 48,
            }}
          />
        </>
      )}

      {/* HUD — health/XP left, objective centre, score right.
          On narrow screens the objective drops to its own centred row
          so nothing overlaps, even at 320px. */}
      <div className="safe-x pointer-events-none absolute inset-x-0 top-0 z-10 pt-safe">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-1.5 pt-1.5 min-[720px]:gap-2 min-[720px]:pt-2 min-[720px]:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
          <div className="hud-panel w-[min(190px,100%)] justify-self-start px-2.5 py-2 min-[720px]:w-[min(300px,100%)] min-[720px]:px-3.5 min-[720px]:py-3">
            <div className="flex items-baseline justify-between gap-2 text-xs font-extrabold tracking-wider text-[var(--dim)]">
              <span className="truncate">
                <span className="hidden min-[420px]:inline">{localNeon.name.toUpperCase()} · </span>
                LV {hud?.level ?? 1}
              </span>
              <span className="shrink-0 text-white">
                {hud?.hp ?? "—"} / {hud?.maxHp ?? "—"}
              </span>
            </div>
            <div className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-[#16263c] min-[720px]:mt-2 min-[720px]:h-3">
              <div
                className="h-full rounded-full transition-all"
                style={{
                  width: `${hpFrac * 100}%`,
                  background: hpFrac < 0.25 ? "#fb7185" : "#34d399",
                }}
              />
            </div>
            <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-[#16263c]">
              <div
                className="h-full rounded-full bg-[#22d3ee] transition-all"
                style={{ width: `${(hud?.xpFrac ?? 0) * 100}%` }}
              />
            </div>
            <div className="mt-1.5 hidden truncate text-[11px] font-bold text-[var(--dim)] min-[720px]:block">
              {mode === "endless" ? "ENDLESS" : mode === "story" ? `STORY · MISSION ${curStage}` : `CONTRACT · LEVEL ${curStage}`}
              {kind !== "solo" && code ? ` · ROOM ${code}` : ""}
            </div>
          </div>

          <div className="hud-panel order-3 col-span-2 w-[min(300px,100%)] justify-self-center px-3 py-1.5 text-center min-[720px]:order-none min-[720px]:col-span-1 min-[720px]:w-[min(340px,100%)] min-[720px]:px-4 min-[720px]:py-2.5">
            <div className="flex items-baseline justify-center gap-2 min-[720px]:block">
              <span className="text-[10px] font-extrabold tracking-[0.18em] text-[var(--dim2)] min-[720px]:text-[11px] min-[720px]:tracking-[0.22em]">
                {hud && hud.quota > 0
                  ? `${mode === "story" ? `MISSION ${curStage}` : `OPERATION ${curStage}`} · DESTROY`
                  : "SURVIVE"}
              </span>
              <span className="text-lg font-black leading-tight text-white min-[720px]:block min-[720px]:text-[1.625rem]">
                {hud && hud.quota > 0 ? `${hud.kills} / ${hud.quota}` : fmtTime(hud?.time ?? 0)}
              </span>
            </div>
            <div className="mx-auto mt-1 h-1.5 w-[min(280px,100%)] overflow-hidden rounded-full bg-[#16263c] min-[720px]:h-2">
              <div
                className="h-full rounded-full bg-[#fbbf24] transition-all"
                style={{ width: `${(hud && hud.quota > 0 ? objectiveFrac : Math.min(1, (hud?.time ?? 0) / 120)) * 100}%` }}
              />
            </div>
            {mode === "contract" && hud && (
              <div className="mt-1 text-[11px] font-extrabold tracking-wider text-[var(--danger)]">
                THREAT {hud.threatLabel} ×{hud.threatMul.toFixed(2)}
                <span className="hidden min-[720px]:inline"> · PAYOUT ×{hud.threatMul.toFixed(2)}</span>
              </div>
            )}
          </div>

          <div className="flex flex-col items-end gap-2 justify-self-end">
            <div className="hud-panel px-3 py-1.5 text-right min-[720px]:px-4 min-[720px]:py-2.5">
              <div className="text-lg font-black leading-tight text-white min-[720px]:text-[1.625rem]">
                {(hud?.score ?? 0).toLocaleString()}
              </div>
              <div className="text-xs font-extrabold text-[var(--gold)] min-[720px]:text-[13px]">
                ● {(hud?.gold ?? 0).toLocaleString()}
                <span className="hidden font-bold text-[var(--dim)] min-[420px]:inline"> · {fmtTime(hud?.time ?? 0)} · ☠ {hud?.kills ?? 0}</span>
              </div>
            </div>
            {hud && hud.squad.length > 1 && (
              <div className="hud-panel px-3 py-2">
                {hud.squad.map((s) => (
                  <div key={s.id} className="flex items-center gap-2 py-0.5">
                    <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: s.color }} />
                    <span className="w-20 truncate text-xs font-bold text-white">{s.name}{s.id === localId ? " (you)" : ""}</span>
                    <div className="h-1.5 w-16 overflow-hidden rounded-full bg-[#16263c]">
                      <div
                        className="h-full rounded-full"
                        style={{ width: `${s.alive ? s.hpFrac * 100 : 0}%`, background: s.alive ? "#34d399" : "#fb7185" }}
                      />
                    </div>
                    {!s.alive && <span className="text-[10px] font-extrabold text-[var(--danger)]">DOWN</span>}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {netNote && <div className="mt-1 text-center text-sm font-bold text-[var(--gold)]">{netNote}</div>}
        {hud?.banner && !ended && state !== "briefing" && (
          <div key={hud.banner + String(Math.floor(hud.time))} className="banner-pop pointer-events-none mt-4 px-2 text-center">
            <span className="text-[clamp(1.4rem,6vw,2.5rem)] font-black tracking-[0.14em] text-white drop-shadow-[0_2px_14px_rgba(34,211,238,0.55)]">
              {hud.banner}
            </span>
          </div>
        )}
        {hud?.comms && state === "playing" && (
          <div className="pointer-events-none mx-auto mt-3 max-w-md px-1">
            <div className="hud-panel transmission px-4 py-2.5 text-center text-[13px] leading-snug text-[#c6d4e6]" role="status">
              📡 {hud.comms}
            </div>
          </div>
        )}
      </div>

      {/* Bottom bar — weapon slots left, UPGRADES centre,
          pause circle right. Pointer-events pass through to the
          arena except on the real buttons. */}
      <div className="safe-x pointer-events-none absolute inset-x-0 bottom-0 z-10 pb-safe">
        <div className="flex items-end justify-between gap-2 pb-2 min-[720px]:pb-3">
          <div className="flex shrink-0 gap-2">
            <div className="hud-panel grid h-12 w-12 place-items-center px-1 py-1 text-center min-[720px]:h-16 min-[720px]:w-16 min-[720px]:py-1.5" aria-label={`Weapon ${localWeapon.name}`}>
              <span className="block h-3 w-3 rounded-full" style={{ background: localWeapon.color }} />
              <span className="hidden w-full text-[8px] font-extrabold uppercase leading-[1.15] tracking-wide text-[var(--dim2)] min-[720px]:block">
                {localWeapon.name}
              </span>
            </div>
            <div className="hud-panel hidden h-16 w-16 place-items-center px-1 py-1.5 text-center min-[480px]:grid" aria-label={`${localNeon.name} volley ${localNeon.volley}`}>
              <span className="block text-base font-black leading-none" style={{ color: save.color }}>
                ×{localNeon.volley}
              </span>
              <span className="block w-full truncate text-[9px] font-extrabold uppercase tracking-wider text-[var(--dim2)]">
                {localNeon.name}
              </span>
            </div>
          </div>

          <div className="flex min-w-0 flex-1 flex-col items-center justify-end">
            {state === "playing" && hud && !paused ? (
              kind === "guest" ? (
                <div className="hud-panel px-4 py-3 text-center text-sm font-extrabold text-[var(--gold)]">
                  ⬆ UPGRADES {hud.upgradePrice.toLocaleString()} SCORE — host buys
                </div>
              ) : (
                <button
                  type="button"
                  aria-label={`Open upgrades, next costs ${hud.upgradePrice} score, you have ${hud.score} score`}
                  className="btn-gold pointer-events-auto max-w-full px-4 py-3.5 text-sm sm:px-6 sm:text-base"
                  onClick={openShop}
                >
                  ⬆ UPGRADES · {hud.upgradePrice.toLocaleString()} SCORE
                </button>
              )
            ) : (
              <p className="hide-short hidden pb-1 text-center text-[11px] font-bold text-slate-300/70 md:block">
                Just move — auto-fire hits all around, even behind you
              </p>
            )}
          </div>

          <button
            type="button"
            aria-label={kind === "guest" ? "Leave game" : "Pause game"}
            className="hud-panel pointer-events-auto grid h-14 w-14 shrink-0 place-items-center rounded-full border-2 text-center min-[720px]:h-[68px] min-[720px]:w-[68px]"
            style={{ borderColor: "#22d3ee" }}
            onClick={() => {
              sfx("click");
              if (kind === "guest") onExit();
              else togglePause();
            }}
          >
            <span className="block text-base font-black leading-none text-white">
              {kind === "guest" ? "✕" : "❚❚"}
            </span>
            <span className="block text-[9px] font-extrabold tracking-[0.18em] text-[var(--dim2)]">
              {kind === "guest" ? "LEAVE" : "PAUSE"}
            </span>
          </button>
        </div>
      </div>

      {/* Pre-launch: short command only — no big explanations. */}
      {state === "briefing" && briefing && hud && (
        <div className="safe-x absolute inset-0 z-20 overflow-y-auto overscroll-contain bg-[#070b14]/90 py-3 pt-safe pb-safe sm:py-6">
          <div className="mx-auto flex min-h-full w-full min-w-0 max-w-xl flex-col justify-center py-3">
            <article
              className="panel p-5 sm:p-7"
              style={{ borderRadius: 20 }}
              role="dialog"
              aria-label={mode === "story" ? "Mission command" : "Operation command"}
            >
              <p className="kicker">{briefing.kicker}</p>
              <h2 className="mt-2 text-[clamp(1.7rem,6vmin,2.5rem)] font-black leading-[1.05] text-white">
                {briefing.title}
              </h2>
              <p className="mt-3 text-base font-bold leading-relaxed text-[#d7e3f2]">{briefing.command}</p>
              <div className="mt-4 flex flex-wrap gap-2">
                <span className="pill text-white">Destroy {hud.quota.toLocaleString()}</span>
                <span className="pill text-[var(--dim)]">{biomeFor(mode, curStage).name}</span>
                <span className="pill text-[var(--gold)]">
                  Gold +{Math.round((200 + curStage * 20) * (mode === "contract" ? hud.threatMul : 1)).toLocaleString()}
                </span>
                {mode === "contract" && (
                  <span className="pill text-[var(--danger)]">Threat {hud.threatLabel} ×{hud.threatMul.toFixed(2)}</span>
                )}
              </div>
              {kind === "guest" ? (
                <div className="panel-soft mt-5 p-4 text-center font-extrabold text-[var(--dim)]">
                  Waiting for host to launch…
                </div>
              ) : (
                <button
                  type="button"
                  aria-label={mode === "story" ? `Launch mission ${curStage}` : `Start operation level ${curStage}`}
                  className="btn-primary mt-5 w-full px-5 py-4 text-lg sm:py-5 sm:text-xl"
                  onClick={() => {
                    sfx("click");
                    simRef.current?.startMission();
                    if (simRef.current) setHud(hudFromSim(simRef.current));
                  }}
                >
                  ▶ {mode === "story" ? `LAUNCH MISSION ${curStage}` : `START · THREAT ${hud.threatLabel}`}
                </button>
              )}
              {kind !== "guest" && (
                <button
                  type="button"
                  aria-label={`Open upgrades, next costs ${hud.upgradePrice} score, you have ${hud.score} score`}
                  className="btn-gold mt-3 w-full px-5 py-3"
                  onClick={openShop}
                >
                  ⬆ UPGRADES · {hud.upgradePrice.toLocaleString()} SCORE
                </button>
              )}
              <button
                type="button"
                className="btn-ghost mt-3 w-full px-5 py-3"
                onClick={() => { sfx("click"); onExit(); }}
              >
                ← Back
              </button>
            </article>
          </div>
        </div>
      )}

      {/* Upgrade shop — buy any kind with score, any time.
          Never offered free; first buy 1,000, +1,000 each buy. */}
      {state === "upgrade" && hud && (
        <div className="safe-x absolute inset-0 z-20 overflow-y-auto overscroll-contain bg-[#070b14]/90 pt-safe pb-safe">
          <div className="mx-auto flex min-h-full w-full min-w-0 max-w-3xl flex-col justify-center py-5">
            <h2 className="text-center text-[clamp(1.5rem,6vmin,2rem)] font-black tracking-wide text-white">
              ⬆ UPGRADES
            </h2>
            <p className="mt-1 text-center text-sm font-bold text-[var(--dim)]">
              Score <span className="text-white">{hud.score.toLocaleString()}</span>
              {" · "}Next upgrade{" "}
              <span className="text-[var(--gold)]">{hud.upgradePrice.toLocaleString()} score</span>
            </p>
            {kind === "guest" ? (
              <p className="mt-4 text-center text-[var(--dim)]">Host is buying squad upgrades…</p>
            ) : (
              <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3 [&>*]:min-w-0">
                {UPGRADE_DEFS.map((c) => {
                  const owned = hud.upgradeCounts[c.id] ?? 0;
                  const afford = hud.score >= hud.upgradePrice;
                  const need = hud.upgradePrice - hud.score;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      disabled={!afford}
                      aria-label={
                        afford
                          ? `Buy upgrade ${c.name} for ${hud.upgradePrice} score`
                          : `${c.name} costs ${hud.upgradePrice} score, need ${need} more score`
                      }
                      className="panel min-w-0 p-3.5 text-left disabled:opacity-55 sm:p-4"
                      style={{
                        borderColor:
                          c.rarity === "legendary" ? "#fbbf24" : c.rarity === "rare" ? "#22d3ee" : c.rarity === "epic" ? "#e8eef7" : undefined,
                      }}
                      onClick={() => {
                        const sim = simRef.current;
                        if (sim?.buyUpgrade(c.id)) sfx("buy");
                        if (sim) setHud(hudFromSim(sim));
                      }}
                    >
                      <div
                        className="text-[10px] font-extrabold uppercase tracking-[0.22em]"
                        style={{
                          color: c.rarity === "legendary" ? "#fbbf24" : c.rarity === "rare" ? "#22d3ee" : c.rarity === "epic" ? "#e8eef7" : "#8fa5bd",
                        }}
                      >
                        {c.rarity}{owned > 0 ? ` · Lv ${owned}` : ""}
                      </div>
                      <div className="mt-1 text-[15px] font-black leading-tight text-white">{c.name}</div>
                      <div className="mt-0.5 text-[13px] leading-snug text-[var(--dim)]">{c.desc}</div>
                      <div className={`mt-2 text-[13px] font-black ${afford ? "text-[var(--gold)]" : "text-[var(--danger)]"}`}>
                        {afford
                          ? `BUY · ${hud.upgradePrice.toLocaleString()} SCORE`
                          : `Need ${need.toLocaleString()} more score`}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
            {kind !== "guest" && (
              <button
                type="button"
                className="btn-primary mx-auto mt-5 px-8 py-3.5 text-base"
                onClick={() => {
                  sfx("click");
                  simRef.current?.closeUpgrade();
                  if (simRef.current) setHud(hudFromSim(simRef.current));
                }}
              >
                ← BACK
              </button>
            )}
          </div>
        </div>
      )}

      {/* Pause */}
      {paused && !ended && kind !== "guest" && (
        <div className="safe-x absolute inset-0 z-20 overflow-y-auto overscroll-contain bg-[#070b14]/85 pt-safe pb-safe">
          <div className="mx-auto flex min-h-full w-full min-w-0 max-w-sm flex-col justify-center py-6">
            <div className="panel p-6 text-center" style={{ borderRadius: 20 }}>
              <h2 className="text-3xl font-black tracking-wide text-white">PAUSED</h2>
              <button
                type="button"
                className="btn-primary mt-5 w-full px-5 py-3.5 text-lg"
                onClick={() => { sfx("click"); togglePause(); }}
              >
                ▶ RESUME
              </button>
              {hud && (
                <button
                  type="button"
                  aria-label={`Open upgrades, next costs ${hud.upgradePrice} score, you have ${hud.score} score`}
                  className="btn-gold mt-3 w-full px-5 py-3"
                  onClick={openShop}
                >
                  ⬆ UPGRADES · {hud.upgradePrice.toLocaleString()} SCORE
                </button>
              )}
              <button
                type="button"
                className="btn-ghost mt-3 w-full px-5 py-3"
                onClick={() => { sfx("click"); onExit(); }}
              >
                Quit to menu
              </button>
              {briefing && hud && hud.quota > 0 && (
                <p className="mt-4 text-xs font-bold text-[var(--dim)]">
                  {briefing.title} · {hud.kills}/{hud.quota}
                  {mode === "contract" ? ` · Threat ${hud.threatLabel} ×${hud.threatMul.toFixed(2)}` : ""}
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* End screen */}
      {ended && hud && (
        <div className="safe-x absolute inset-0 z-20 overflow-y-auto overscroll-contain bg-[#070b14]/85 pt-safe pb-safe">
          <div className="mx-auto flex min-h-full w-full min-w-0 max-w-md flex-col justify-center py-6">
            <div className="panel p-6 text-center sm:p-8" style={{ borderRadius: 20 }}>
              <h2
                className="text-[clamp(1.7rem,7vmin,2.2rem)] font-black leading-tight tracking-wide"
                style={{ color: state === "won" ? "#34d399" : "#fb7185" }}
              >
                {state === "won" ? "MISSION COMPLETE" : "SHIP DESTROYED"}
              </h2>
              <div className="mt-2 text-lg font-black tracking-wide text-[var(--gold)]">{rankFor(hud.score)}</div>
              {mode !== "endless" && (
                <p className="mx-auto mt-3 max-w-sm text-sm leading-relaxed text-[#c6d4e6]">
                  {debriefFor(mode, curStage, state === "won")}
                </p>
              )}
              {state === "won" && mode !== "endless" && curStage < (mode === "story" ? 120 : 313) && (
                <p className="mt-2 text-xs text-[var(--dim)]">
                  Next: <b className="text-white">{briefingFor(mode, curStage + 1).title}</b>
                </p>
              )}
              <dl className="mx-auto mt-5 grid max-w-[280px] grid-cols-2 gap-y-1.5 text-left text-sm">
                <dt className="text-[var(--dim)]">Score</dt>
                <dd className="text-right font-extrabold text-white">{hud.score.toLocaleString()}</dd>
                <dt className="text-[var(--dim)]">Kills</dt>
                <dd className="text-right font-extrabold text-white">{hud.kills}</dd>
                <dt className="text-[var(--dim)]">Time</dt>
                <dd className="text-right font-extrabold text-white">{fmtTime(hud.time)}</dd>
                <dt className="text-[var(--dim)]">Gold earned</dt>
                <dd className="text-right font-extrabold text-[var(--gold)]">+{hud.gold.toLocaleString()}</dd>
                <dt className="text-[var(--dim)]">Level</dt>
                <dd className="text-right font-extrabold text-white">{hud.level}</dd>
              </dl>
              {state === "won" && kind !== "guest" && (
                <button
                  type="button"
                  aria-label={`Open upgrades, next costs ${hud.upgradePrice} score, you have ${hud.score} score`}
                  className="btn-gold mt-4 w-full px-5 py-3"
                  onClick={openShop}
                >
                  ⬆ UPGRADES · {hud.upgradePrice.toLocaleString()} SCORE
                </button>
              )}
              {state === "won" && mode !== "endless" && curStage < (mode === "story" ? 120 : 313) && kind !== "guest" && (
                <button
                  type="button"
                  className="btn-primary mt-6 w-full px-5 py-4 text-lg"
                  onClick={() => {
                    sfx("click");
                    const sim = simRef.current;
                    if (!sim) return;
                    sim.nextStage();
                    endedRef.current = false;
                    onStageChange?.(sim.stage);
                    setHud(hudFromSim(sim));
                  }}
                >
                  ▶ NEXT {mode === "story" ? "MISSION" : "LEVEL"} {curStage + 1}
                </button>
              )}
              {state === "won" && mode !== "endless" && curStage < (mode === "story" ? 120 : 313) && kind === "guest" && (
                <p className="mt-4 text-sm text-[var(--dim)]">Waiting for host…</p>
              )}
              {kind !== "guest" && (
                <button
                  type="button"
                  className={
                    state === "won" && mode !== "endless" && curStage < (mode === "story" ? 120 : 313)
                      ? "btn-ghost mt-3 w-full px-5 py-3"
                      : "btn-primary mt-6 w-full px-5 py-3.5 text-lg"
                  }
                  onClick={() => { sfx("click"); onRestart(); }}
                >
                  ↻ PLAY AGAIN
                </button>
              )}
              <button
                type="button"
                className="btn-ghost mt-3 w-full px-5 py-3"
                onClick={() => { sfx("click"); onExit(); }}
              >
                Back to menu
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function emptyView(): View {
  return { players: [], enemies: [], bullets: [], enemyBullets: [], particles: [], pickups: [], zaps: [], floaters: [], time: 0 };
}

function snapshotToView(
  snap: SnapshotData,
  meta: RoomPlayerMeta[],
  age: number,
  localId: string,
  predRef: React.MutableRefObject<{ x: number; y: number } | null>,
  input: Input,
  dt: number,
): View {
  const players: ViewPlayer[] = snap.players.map((row) => {
    const m = meta.find((x) => x.playerId === row[0]);
    let x = row[1];
    let y = row[2];
    if (row[0] === localId && row[6] === 1) {
      // Local prediction so your own ship responds instantly, blended
      // toward the host's authoritative position.
      if (!predRef.current) predRef.current = { x, y };
      const speed = 265;
      predRef.current.x += input.mx * speed * dt;
      predRef.current.y += input.my * speed * dt;
      predRef.current.x += (x - predRef.current.x) * 0.14;
      predRef.current.y += (y - predRef.current.y) * 0.14;
      predRef.current.x = Math.min(WORLD - 24, Math.max(24, predRef.current.x));
      predRef.current.y = Math.min(WORLD - 24, Math.max(24, predRef.current.y));
      x = predRef.current.x;
      y = predRef.current.y;
    }
    return {
      id: row[0], name: m?.name ?? "Pilot", color: m?.color ?? "#22d3ee",
      neon: m?.neon ?? "striker", x, y, angle: row[3], hp: row[4], maxHp: row[5],
      alive: row[6] === 1, respawnT: row[7], weaponId: m?.weapon ?? "cannon",
      orbitAngle: snap.t * 3.4,
    };
  });
  return {
    players,
    enemies: snap.enemies.map((e) => ({
      x: e[0] + e[2] * age, y: e[1] + e[3] * age, type: e[4], r: e[7],
      hpFrac: e[5], elite: e[6] === 1, hitT: 0, wobble: snap.t * 3,
      hitsLeft: e[8] ?? 1, hitsMax: e[9] ?? 1,
    })),
    bullets: snap.bullets.map((b) => ({ x: b[0] + b[2] * age, y: b[1] + b[3] * age, vx: b[2], vy: b[3], color: b[4], r: b[5] })),
    enemyBullets: snap.ebullets.map((b) => ({ x: b[0] + b[2] * age, y: b[1] + b[3] * age, vx: b[2], vy: b[3], color: "#a3e635", r: 6 })),
    particles: [],
    pickups: snap.pickups.map((p) => ({ x: p[0], y: p[1], kind: p[2] })),
    zaps: snap.zaps.map((z) => ({ x1: z[0], y1: z[1], x2: z[2], y2: z[3], life: 0.12, color: z[4] })),
    floaters: [],
    time: snap.t + age,
  };
}
