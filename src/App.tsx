import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api";

import { GameScreen, type RoomPlayerMeta, type RunResult } from "./GameScreen";
import {
  ACHIEVEMENTS, COLORS, META_UPGRADES, NEONS, WEAPONS, biomeFor, briefingFor, loadSave,
  quotaFor, storeSave, type MetaId, type Mode, type Save,
} from "./gameData";
import { setAudioPrefs, sfx } from "./audio";
import { installHint, isInstalledApp, onInstallAvailabilityChange, promptInstall } from "./pwa";

type Screen =
  | { name: "menu" }
  | { name: "lobby"; code: string; isHost: boolean; youId: string; token: string }
  | { name: "game"; kind: "solo" | "host" | "guest"; code: string | null; players: RoomPlayerMeta[]; nonce: number; youId: string; token: string };

// Private per-room credentials (public id + token) so a refresh can
// reclaim the same squadron slot. Tokens never leave this device
// except to the room actions that verify them.
const CREDS_KEY = "neon-x1200-room-creds";
function loadCreds(code: string): { youId: string; token: string } | null {
  try {
    const all = JSON.parse(localStorage.getItem(CREDS_KEY) ?? "{}") as Record<string, { youId: string; token: string }>;
    return all[code] ?? null;
  } catch { return null; }
}
function storeCreds(code: string, youId: string, token: string) {
  try {
    const all = JSON.parse(localStorage.getItem(CREDS_KEY) ?? "{}") as Record<string, { youId: string; token: string }>;
    all[code] = { youId, token };
    localStorage.setItem(CREDS_KEY, JSON.stringify(all));
  } catch { /* ignore */ }
}

// APK bundled mode: the app serves this game from a local
// appassets.androidplatform.net origin with no room server, so squadron
// API calls there can only fail ("Network error"). Instead, CREATE ROOM /
// JOIN hand off to the published online game inside the app's WebView
// (native bridge when present), where the real room server lives — a room
// made in the APK and a friend joining from the web link land in the same
// room. Solo stays bundled and offline. The hash carries the intent
// (#create / #join=CODE) so the online game finishes the tap for you.
const ONLINE_GAME_URL =
  "https://muse.ai/s/neon-survivor-x1200-pf75xizaspxmj/biDIwMnM99nOw4p7Eaw3B1lVneBJ8jOHP88JY0F4UA4";

function inBundledApp(): boolean {
  try {
    return window.location.hostname === "appassets.androidplatform.net";
  } catch {
    return false;
  }
}

/** In the APK, open the online game for squadron. Returns false on the web. */
function openOnlineSquadron(intent: string): boolean {
  if (!inBundledApp()) return false;
  try {
    const bridge = (window as unknown as {
      NeonNative?: { openSquadron?: (intent: string) => void };
    }).NeonNative;
    if (typeof bridge?.openSquadron === "function") {
      bridge.openSquadron(intent);
    } else {
      window.location.href = `${ONLINE_GAME_URL}#${intent}`;
    }
  } catch {
    window.location.href = `${ONLINE_GAME_URL}#${intent}`;
  }
  return true;
}

const MODE_INFO: { id: Mode; name: string; tag: string; desc: string }[] = [
  { id: "endless", name: "ENDLESS", tag: "INFINITE", desc: "Score + gold. Survive as long as you can." },
  { id: "story", name: "STORY", tag: "120 MISSIONS", desc: "Save the colonies, chapter by chapter." },
  { id: "contract", name: "CONTRACT OPS", tag: "313 LEVELS", desc: "Random threat, always HIGH+. Higher pay." },
];

function speedLabel(speed: number): string {
  if (speed >= 300) return "Blinding";
  if (speed >= 260) return "Fast";
  if (speed >= 230) return "Steady";
  return "Heavy";
}

export function App() {
  const [save, setSave] = useState<Save>(() => loadSave());
  const [screen, setScreen] = useState<Screen>({ name: "menu" });
  const [mode, setMode] = useState<Mode>("endless");
  const [stage, setStage] = useState(1);
  const [joinCode, setJoinCode] = useState("");
  const [squadError, setSquadError] = useState("");
  const [squadBusy, setSquadBusy] = useState(false);
  const [tab, setTab] = useState<"hangar" | "weapons" | "meta" | "records">("hangar");
  const tabsRef = useRef<HTMLElement>(null);
  const saveRef = useRef(save);
  saveRef.current = save;

  const update = useCallback((fn: (s: Save) => Save) => {
    setSave((prev) => {
      const next = fn(prev);
      storeSave(next);
      return next;
    });
  }, []);

  useEffect(() => {
    setAudioPrefs(save.music, save.sfx);
  }, [save.music, save.sfx]);

  const maxStage = mode === "story" ? save.storyUnlocked : mode === "contract" ? save.contractUnlocked : 1;
  const clampedStage = Math.min(stage, maxStage);
  const biome = biomeFor(mode, clampedStage);

  const profile = useCallback(
    () => ({
      name: save.name.trim() || "Pilot",
      color: save.color,
      neon: save.neon,
      weapon: save.weapon,
      metaHp: save.meta.hull * 15,
      metaDmg: 1 + save.meta.power * 0.06,
      metaSpeed: 1 + save.meta.thrusters * 0.04,
      metaMagnet: 1 + save.meta.magnet * 0.25,
    }),
    [save],
  );

  async function createRoom() {
    // APK: no room server offline — open the online game, which
    // auto-creates the room on arrival (#create).
    if (openOnlineSquadron("create")) {
      setSquadBusy(true);
      setSquadError("");
      window.setTimeout(() => setSquadBusy(false), 8000);
      return;
    }
    setSquadBusy(true);
    setSquadError("");
    try {
      const res = await api.createRoom({ ...profile(), mode, stage: clampedStage });
      if (!res.ok) {
        setSquadError(res.error ?? "Could not create room.");
        return;
      }
      sfx("click");
      storeCreds(res.code, res.youId, res.token);
      setScreen({ name: "lobby", code: res.code, isHost: true, youId: res.youId, token: res.token });
    } catch {
      setSquadError("Network error — try again.");
    } finally {
      setSquadBusy(false);
    }
  }

  async function joinRoom() {
    const code = joinCode.trim().toUpperCase();
    if (code.length < 4) {
      setSquadError("Enter the 6-letter room code from your friend.");
      return;
    }
    // APK: open the online game, which auto-joins this code (#join=CODE).
    if (openOnlineSquadron(`join=${code}`)) {
      setSquadBusy(true);
      setSquadError("");
      window.setTimeout(() => setSquadBusy(false), 8000);
      return;
    }
    setSquadBusy(true);
    setSquadError("");
    try {
      const creds = loadCreds(code);
      const res = await api.joinRoom({
        ...profile(), code,
        ...(creds ? { reclaimId: creds.youId, reclaimToken: creds.token } : {}),
      });
      if (!res.ok) {
        setSquadError(res.error ?? "Could not join room.");
        return;
      }
      sfx("click");
      setMode(res.mode);
      setStage(res.stage);
      storeCreds(res.code, res.youId, res.token);
      setScreen({ name: "lobby", code: res.code, isHost: res.hostId === res.youId, youId: res.youId, token: res.token });
    } catch {
      setSquadError("Network error — try again.");
    } finally {
      setSquadBusy(false);
    }
  }

  // Arriving from the APK squadron tap (#create / #join=CODE): finish the
  // tap automatically. The hash is cleared first so a refresh never
  // creates or joins twice. On the plain web link there is no hash and
  // nothing happens.
  const squadIntentDone = useRef(false);
  useEffect(() => {
    if (squadIntentDone.current || inBundledApp()) return;
    let intent = "";
    try {
      intent = window.location.hash.replace(/^#/, "");
      if (intent) window.history.replaceState(null, "", window.location.pathname + window.location.search);
    } catch { /* ignore */ }
    if (intent === "create") {
      squadIntentDone.current = true;
      void createRoom();
    } else if (intent.startsWith("join=")) {
      const code = intent.slice(5).toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
      if (code.length >= 4) {
        squadIntentDone.current = true;
        setJoinCode(code);
        // joinRoom reads joinCode state, so join directly with the code.
        setSquadBusy(true);
        setSquadError("");
        void (async () => {
          try {
            const creds = loadCreds(code);
            const res = await api.joinRoom({
              ...profile(), code,
              ...(creds ? { reclaimId: creds.youId, reclaimToken: creds.token } : {}),
            });
            if (!res.ok) {
              setSquadError(res.error ?? "Could not join room.");
              document.getElementById("squadron-panel")?.scrollIntoView({ behavior: "smooth", block: "center" });
              return;
            }
            sfx("click");
            setMode(res.mode);
            setStage(res.stage);
            storeCreds(res.code, res.youId, res.token);
            setScreen({ name: "lobby", code: res.code, isHost: res.hostId === res.youId, youId: res.youId, token: res.token });
          } catch {
            setSquadError("Network error — try again.");
          } finally {
            setSquadBusy(false);
          }
        })();
      }
    } else if (intent === "squadron") {
      squadIntentDone.current = true;
      window.setTimeout(() => {
        document.getElementById("squadron-panel")?.scrollIntoView({ behavior: "smooth", block: "center" });
      }, 300);
    }
    // Mount-only: createRoom/profile capture the initial save, which is
    // exactly the profile the arriving player should join with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleRunEnd = useCallback(
    (r: RunResult) => {
      update((s) => {
        const goldGain = Math.round(r.gold * (1 + s.meta.greed * 0.08));
        const next: Save = {
          ...s,
          gold: s.gold + goldGain,
          bestScore: Math.max(s.bestScore, r.score),
          totalKills: s.totalKills + r.kills,
          totalRuns: s.totalRuns + 1,
          runs: [
            { score: r.score, mode: r.mode, stage: r.stage, kills: r.kills, time: Math.round(r.time), date: new Date().toISOString().slice(0, 10) },
            ...s.runs,
          ]
            .sort((a, b) => b.score - a.score)
            .slice(0, 10),
        };
        if (r.won && r.mode === "story") next.storyUnlocked = Math.min(120, Math.max(s.storyUnlocked, r.stage + 1));
        if (r.won && r.mode === "contract") next.contractUnlocked = Math.min(313, Math.max(s.contractUnlocked, r.stage + 1));
        return next;
      });
    },
    [update],
  );

  if (screen.name === "game") {
    return (
      <div className="h-dvh w-full max-w-full overflow-hidden">
        <GameScreen
          key={screen.nonce}
          kind={screen.kind}
          mode={mode}
          stage={clampedStage}
          code={screen.code}
          localId={screen.youId}
          token={screen.token}
          initialPlayers={screen.players}
          save={save}
          onExit={() => setScreen({ name: "menu" })}
          onRunEnd={handleRunEnd}
          onStageChange={(s) => setStage(s)}
          onRestart={() =>
            setScreen((prev) =>
              prev.name === "game" ? { ...prev, nonce: prev.nonce + 1 } : prev,
            )
          }
        />
      </div>
    );
  }

  if (screen.name === "lobby") {
    return (
      <Lobby
        code={screen.code}
        isHost={screen.isHost}
        youId={screen.youId}
        token={screen.token}
        onLeave={() => setScreen({ name: "menu" })}
        onStart={(players, roomMode, roomStage) => {
          setMode(roomMode);
          setStage(roomStage);
          setScreen({
            name: "game",
            kind: screen.isHost ? "host" : "guest",
            code: screen.code,
            players,
            nonce: Date.now(),
            youId: screen.youId,
            token: screen.token,
          });
        }}
      />
    );
  }

  const selectedNeon = NEONS.find((n) => n.id === save.neon) ?? NEONS[0]!;
  const selectedWeapon = WEAPONS.find((w) => w.id === save.weapon) ?? WEAPONS[0]!;
  const briefing = mode !== "endless" ? briefingFor(mode, clampedStage) : null;

  const goTab = (id: typeof tab) => {
    setTab(id);
    tabsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <div className="min-h-dvh w-full max-w-full overflow-x-clip bg-[var(--bg)]">
      {/* Top bar */}
      <header
        className="sticky top-0 z-30 border-b border-[#1b2a3d] bg-[#0a101b]/95 backdrop-blur"
        style={{ paddingTop: "env(safe-area-inset-top)" }}
      >
        <div className="safe-x-lg mx-auto flex w-full min-w-0 max-w-[1400px] flex-col items-stretch gap-2 py-2.5 min-[640px]:flex-row min-[640px]:items-center min-[640px]:justify-between min-[640px]:gap-x-3">
          <div className="min-w-0 shrink-0 whitespace-nowrap text-sm font-extrabold tracking-[0.18em] text-white sm:text-[15px] sm:tracking-[0.22em]">
            NEON <span className="text-[var(--accent)]">SURVIVOR</span>{" "}
            <span className="text-[var(--dim)]">X1200</span>
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-1.5 min-[640px]:flex-nowrap min-[640px]:justify-end min-[640px]:gap-2">
            <span className="pill min-w-0 flex-[1.1] whitespace-nowrap px-1 text-center text-[var(--gold)] min-[640px]:flex-none">● {save.gold.toLocaleString()} Gold</span>
            <span className="pill hidden whitespace-nowrap text-[var(--accent)] min-[720px]:inline-block">
              ◆ Best {save.bestScore.toLocaleString()}
            </span>
            <span className="pill hidden whitespace-nowrap text-[var(--dim)] lg:inline-block">
              Kills {save.totalKills.toLocaleString()}
            </span>
            <InstallButton />
            <button
              type="button"
              className="pill min-h-11 min-w-0 flex-1 whitespace-nowrap px-1 text-center text-[var(--text)] min-[640px]:flex-none"
              aria-label="Open settings"
              onClick={() => { sfx("click"); goTab("meta"); }}
            >
              ⚙ Settings
            </button>
          </div>
        </div>
      </header>

      <main className="safe-x-lg relative mx-auto w-full min-w-0 max-w-[1400px] pb-44 min-[640px]:pb-16">
        {/* Decorative planet, top-right like the mockup */}
        <div
          aria-hidden
          className="pointer-events-none absolute -right-40 -top-44 hidden h-[440px] w-[440px] rounded-full border border-[#1d435f] bg-[#0e2233]/60 lg:block"
        />

        {/* Hero: title / play / modes left, ship showcase right */}
        <section className="relative grid grid-cols-1 gap-4 pt-4 sm:gap-6 sm:pt-10 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)] lg:gap-10 xl:pt-14">
          <div className="min-w-0">
            <h1 className="text-[clamp(2.1rem,11vmin,4.75rem)] font-black leading-[0.95] tracking-tight text-white sm:mt-3">
              NEON
              <br />
              <span className="text-[var(--accent)]">SURVIVOR</span>
            </h1>
            <p className="mt-2.5 max-w-xl text-sm leading-relaxed text-[var(--dim)] sm:mt-4 sm:text-base">
              Just move — drag, mouse, or WASD. Auto-fire all around you.
            </p>

            <div className="mt-4 grid grid-cols-2 gap-2.5 sm:mt-8 sm:gap-3 [&>*]:min-w-0">
              <button
                type="button"
                className="btn-primary min-w-0 px-3 py-3.5 text-left text-[15px] leading-tight sm:px-6 sm:py-4 sm:text-lg"
                onClick={() => {
                  sfx("click");
                  setScreen({ name: "game", kind: "solo", code: null, players: [], nonce: Date.now(), youId: save.playerId, token: "" });
                }}
              >
                ▶ PLAY SOLO
                <small className="block text-xs font-bold normal-case tracking-normal opacity-75">
                  Jump straight in
                </small>
              </button>
              <button
                type="button"
                className="btn-dark min-w-0 px-3 py-3.5 text-left text-[15px] leading-tight sm:px-6 sm:py-4 sm:text-lg"
                aria-label="Squadron — go to create or join a room"
                onClick={() => {
                  sfx("click");
                  document.getElementById("squadron-panel")?.scrollIntoView({ behavior: "smooth", block: "center" });
                }}
              >
                👥 SQUADRON
                <small className="block text-xs font-bold normal-case tracking-normal text-[var(--dim)]">
                  Friends join by code
                </small>
              </button>
            </div>

            {/* Mode cards */}
            <div className="mt-3 grid grid-cols-3 gap-2 sm:mt-5 sm:gap-3" role="group" aria-label="Game mode">
              {MODE_INFO.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  aria-label={`Mode ${m.name}`}
                  aria-pressed={mode === m.id}
                  className="panel-soft min-h-[72px] min-w-0 p-2.5 text-left sm:min-h-[104px] sm:p-4"
                  style={mode === m.id ? { borderColor: "#22d3ee", background: "#0d1d2b" } : undefined}
                  onClick={() => { sfx("click"); setMode(m.id); setStage(1); }}
                >
                  <div className="text-[9px] font-extrabold tracking-[0.08em] text-[var(--gold)] sm:text-[11px] sm:tracking-[0.14em]">{m.tag}</div>
                  <div className="mt-1 text-[12px] font-extrabold leading-tight text-white min-[400px]:text-[13px] min-[400px]:tracking-wide sm:text-[15px]">{m.name}</div>
                  <p className="mt-1 hidden text-xs leading-relaxed text-[var(--dim2)] min-[560px]:block">{m.desc}</p>
                </button>
              ))}
            </div>

            {mode !== "endless" ? (
              <div className="panel mt-2.5 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 p-3 sm:mt-3 sm:gap-x-4 sm:gap-y-3 sm:p-4">
                <span className="text-sm font-extrabold tracking-wide text-white">
                  {mode === "story" ? "MISSION" : "LEVEL"} {clampedStage}
                  <span className="text-[var(--dim)]"> / {mode === "story" ? 120 : 313}</span>
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    aria-label="Previous stage"
                    className="btn-ghost min-w-11 px-3 text-lg"
                    onClick={() => setStage(Math.max(1, clampedStage - 1))}
                  >
                    −
                  </button>
                  <input
                    type="number"
                    aria-label={mode === "story" ? "Story mission number" : "Contract level number"}
                    className="input-dark w-16 min-w-0 px-2 text-center text-base font-bold sm:w-20"
                    min={1} max={313}
                    value={clampedStage}
                    onChange={(e) => setStage(Math.max(1, Math.min(maxStage, Number(e.target.value) || 1)))}
                  />
                  <button
                    type="button"
                    aria-label="Next stage"
                    className="btn-ghost min-w-11 px-3 text-lg"
                    onClick={() => setStage(Math.min(maxStage, clampedStage + 1))}
                  >
                    +
                  </button>
                </div>
                <span className="text-sm text-[var(--dim)]">
                  {quotaFor(mode, clampedStage).toLocaleString()} enemies · {biome.name} biome
                  {maxStage < (mode === "story" ? 120 : 313) ? ` · unlocked up to ${maxStage}` : ""}
                </span>
              </div>
            ) : (
              <p className="mt-3 text-sm text-[var(--dim)]">Difficulty rises. Boss every 2 min.</p>
            )}
          </div>

          {/* Ship showcase + squadron */}
          <div className="grid w-full min-w-0 grid-cols-1 content-start gap-4">
            <section className="panel min-w-0 max-w-full overflow-hidden p-4 text-center sm:p-6" aria-label="Your neon">
              <div style={{ filter: `drop-shadow(0 0 34px ${save.color}66)` }}>
                <ShipPreview neon={selectedNeon.id} color={save.color} className="mx-auto h-24 w-full max-w-[340px] sm:h-44" />
              </div>
              <h2 className="mt-1 text-xl font-black tracking-[0.18em] text-white sm:text-2xl">
                {selectedNeon.name.toUpperCase()}
              </h2>
              <p className="mt-1 text-sm text-[var(--dim2)]">
                {selectedNeon.price === 0 ? "Default neon" : "Unlocked neon"} · fires{" "}
                {selectedNeon.volley} at once · {selectedWeapon.name}
              </p>
              <div className="mt-4 grid grid-cols-3 gap-2 [&>*]:min-w-0">
                {[
                  ["HULL", String(selectedNeon.hp)],
                  ["SPEED", speedLabel(selectedNeon.speed)],
                  ["VOLLEY", `×${selectedNeon.volley}`],
                ].map(([label, value]) => (
                  <div key={label} className="panel-soft px-2 py-2.5 text-xs text-[var(--dim2)]">
                    {label}
                    <b className="block text-base text-white">{value}</b>
                  </div>
                ))}
              </div>

              <label className="mt-5 block text-left text-sm text-[var(--dim)]">
                Pilot name
                <input
                  aria-label="Pilot name"
                  className="input-dark mt-1.5 w-full min-w-0 max-w-full px-3 text-base font-bold"
                  maxLength={20}
                  value={save.name}
                  onChange={(e) => update((s) => ({ ...s, name: e.target.value }))}
                />
              </label>

              <div className="mt-4">
                <div className="text-sm text-[var(--dim)]">Neon colour</div>
                <div className="mx-auto mt-1 grid w-full max-w-[340px] grid-cols-7 items-center justify-items-center">
                  {COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      aria-label={`Choose colour ${c}`}
                      aria-pressed={save.color === c}
                      className="grid aspect-square max-h-11 w-full min-w-0 place-items-center rounded-full"
                      onClick={() => { sfx("click"); update((s) => ({ ...s, color: c })); }}
                    >
                      <span
                        className="block h-6 w-6 rounded-full border-2 min-[400px]:h-7 min-[400px]:w-7"
                        style={{
                          background: c,
                          borderColor: save.color === c ? "#ffffff" : "rgba(255,255,255,0.2)",
                          transform: save.color === c ? "scale(1.15)" : undefined,
                        }}
                      />
                    </button>
                  ))}
                  <input
                    type="color"
                    aria-label="Custom neon colour"
                    className="h-6 min-h-0 w-6 min-w-0 cursor-pointer appearance-none overflow-hidden rounded-full border-2 border-white/20 bg-transparent p-0 min-[400px]:h-7 min-[400px]:w-7 [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:rounded-full [&::-webkit-color-swatch]:border-0"
                    value={save.color}
                    onChange={(e) => update((s) => ({ ...s, color: e.target.value }))}
                  />
                </div>
              </div>
            </section>

            <section id="squadron-panel" className="panel min-w-0 max-w-full scroll-mb-36 scroll-mt-24 overflow-hidden p-4 sm:p-5" aria-label="Squadron room">
              <h2 className="text-lg font-black tracking-wide text-white">SQUADRON</h2>
              <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
                Up to 4 friends. Create a room, share the code.
                {inBundledApp() && " In the app, squadron opens the online game — needs internet. Solo works offline."}
              </p>
              <button
                type="button"
                className="btn-dark mt-4 w-full min-w-0 max-w-full px-3 py-3.5 text-[15px] leading-tight sm:px-5 sm:text-base"
                disabled={squadBusy}
                onClick={() => void createRoom()}
              >
                {squadBusy ? "CREATING…" : "＋ CREATE ROOM"}
              </button>
              <div className="mt-3 grid grid-cols-[minmax(0,1fr)_auto] gap-2">
                <input
                  aria-label="Room code to join"
                  className="input-dark w-full min-w-0 max-w-full px-2 text-center text-lg font-extrabold uppercase tracking-[0.2em] sm:px-3 sm:tracking-[0.3em]"
                  maxLength={8}
                  placeholder="CODE"
                  value={joinCode}
                  onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                />
                <button
                  type="button"
                  className="btn-primary min-w-0 px-4 text-base sm:px-6"
                  disabled={squadBusy}
                  onClick={() => void joinRoom()}
                >
                  JOIN
                </button>
              </div>
              {squadError && (
                <p className="mt-2 text-sm font-bold text-[var(--danger)]" role="alert">{squadError}</p>
              )}
            </section>
          </div>
        </section>

        {/* Short command only — no big explanations, any mode. */}
        {briefing ? (
          <section className="panel relative mt-4 min-w-0 max-w-full p-4 sm:mt-6 sm:p-6" aria-label={mode === "story" ? "Mission command" : "Operation command"}>
            <p className="kicker">{briefing.kicker}</p>
            <h2 className="mt-2 text-[clamp(1.35rem,5vmin,2.2rem)] font-black leading-tight text-white">{briefing.title}</h2>
            <p className="mt-2 text-[15px] font-bold leading-relaxed text-[#d7e3f2]">{briefing.command}</p>
            <div className="mt-4 flex flex-wrap gap-2">
              <span className="pill text-white">Destroy {quotaFor(mode, clampedStage).toLocaleString()}</span>
              <span className="pill text-[var(--dim)]">{biome.name}</span>
              <span className="pill text-[var(--gold)]">
                Gold +{(200 + clampedStage * 20).toLocaleString()}{mode === "contract" ? " × threat" : ""}
              </span>
              {mode === "contract" && <span className="pill text-[var(--danger)]">Threat HIGH+</span>}
            </div>
          </section>
        ) : (
          <section className="panel relative mt-4 min-w-0 max-w-full p-4 sm:mt-6 sm:p-6" aria-label="Endless command">
            <p className="kicker">Endless</p>
            <h2 className="mt-2 text-2xl font-black text-white">Survive. Earn. Upgrade.</h2>
            <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
              Difficulty rises. Boss every 2 min.
            </p>
          </section>
        )}

        {/* Bottom nav / tabs */}
        <nav
          ref={tabsRef}
          className="relative mt-8 grid scroll-mb-36 scroll-mt-24 grid-cols-2 gap-2 min-[640px]:grid-cols-4 [&>*]:min-w-0"
          aria-label="Hangar sections"
        >
          {(
            [
              ["hangar", "🚀 Hangar"],
              ["weapons", "🔫 Weapons"],
              ["meta", "🛒 Gold Shop"],
              ["records", "🏆 Records & Codex"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={tab === id}
              className="panel min-h-12 min-w-0 px-2 py-3 text-sm font-extrabold leading-tight text-[#c6d4e6] sm:px-3"
              style={tab === id ? { borderColor: "#22d3ee", background: "#0d1d2b", color: "#ffffff" } : undefined}
              onClick={() => { sfx("click"); setTab(id); }}
            >
              {label}
            </button>
          ))}
        </nav>

        {tab === "hangar" && (
          <section className="relative mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4 [&>*]:min-w-0" aria-label="Neon ships">
            {NEONS.map((n) => {
              const owned = save.unlockedNeons.includes(n.id);
              const equipped = save.neon === n.id;
              return (
                <article
                  key={n.id}
                  className="panel flex min-w-0 flex-col p-4"
                  style={equipped ? { borderColor: "#22d3ee", background: "#0d1d2b" } : undefined}
                >
                  <ShipPreview neon={n.id} color={equipped ? save.color : "#7dd3fc"} className="h-24 w-full" />
                  <h3 className="mt-1 text-lg font-black tracking-wide text-white">{n.name.toUpperCase()}</h3>
                  <p className="mt-1 flex-1 text-sm leading-relaxed text-[var(--dim)]">{n.desc}</p>
                  <p className="mt-2 text-xs leading-relaxed text-[var(--dim2)]">
                    Fires {n.volley} at a time · Hull {n.hp} · Speed {speedLabel(n.speed)} · Damage ×{n.dmgMul}
                    {n.regen > 0 ? ` · Regen ${n.regen}/s` : ""}
                  </p>
                  {equipped ? (
                    <div className="mt-3 grid min-h-12 place-items-center rounded-xl border border-[var(--accent)] bg-[var(--accent-dark)] font-extrabold tracking-wide text-[var(--accent)]">
                      EQUIPPED
                    </div>
                  ) : owned ? (
                    <button
                      type="button"
                      className="btn-dark mt-3 w-full px-4 py-3"
                      onClick={() => { sfx("click"); update((s) => ({ ...s, neon: n.id })); }}
                    >
                      EQUIP
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn-ghost mt-3 w-full px-4 py-3 font-extrabold text-[var(--gold)] disabled:opacity-40"
                      style={{ borderColor: "rgba(251,191,36,0.5)" }}
                      disabled={save.gold < n.price}
                      onClick={() => {
                        sfx("buy");
                        update((s) => ({ ...s, gold: s.gold - n.price, unlockedNeons: [...s.unlockedNeons, n.id], neon: n.id }));
                      }}
                    >
                      BUY · ● {n.price.toLocaleString()} gold
                    </button>
                  )}
                  {!owned && save.gold < n.price && (
                    <p className="mt-1.5 text-center text-xs font-bold text-[var(--dim2)]">
                      Need ● {(n.price - save.gold).toLocaleString()} more gold
                    </p>
                  )}
                </article>
              );
            })}
          </section>
        )}

        {tab === "weapons" && (
          <section className="relative mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 [&>*]:min-w-0" aria-label="Weapons">
            {WEAPONS.map((w) => {
              const owned = save.unlockedWeapons.includes(w.id);
              const equipped = save.weapon === w.id;
              return (
                <article
                  key={w.id}
                  className="panel flex min-w-0 flex-col p-4"
                  style={equipped ? { borderColor: "#22d3ee", background: "#0d1d2b" } : undefined}
                >
                  <div className="flex items-center gap-2">
                    <span className="inline-block h-3.5 w-3.5 shrink-0 rounded-full" style={{ background: w.color }} />
                    <h3 className="text-base font-black text-white">{w.name}</h3>
                  </div>
                  <p className="mt-1 flex-1 text-sm leading-relaxed text-[var(--dim)]">{w.desc}</p>
                  <p className="mt-2 text-xs text-[var(--dim2)]">
                    Power {(w.dmg / 12).toFixed(1)}× · {w.rate} volleys/s
                  </p>
                  {equipped ? (
                    <div className="mt-3 grid min-h-12 place-items-center rounded-xl border border-[var(--accent)] bg-[var(--accent-dark)] font-extrabold tracking-wide text-[var(--accent)]">
                      EQUIPPED
                    </div>
                  ) : owned ? (
                    <button
                      type="button"
                      className="btn-dark mt-3 w-full px-4 py-3"
                      onClick={() => { sfx("click"); update((s) => ({ ...s, weapon: w.id })); }}
                    >
                      EQUIP
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn-ghost mt-3 w-full px-4 py-3 font-extrabold text-[var(--gold)] disabled:opacity-40"
                      style={{ borderColor: "rgba(251,191,36,0.5)" }}
                      disabled={save.gold < w.price}
                      onClick={() => {
                        sfx("buy");
                        update((s) => ({ ...s, gold: s.gold - w.price, unlockedWeapons: [...s.unlockedWeapons, w.id], weapon: w.id }));
                      }}
                    >
                      BUY · ● {w.price.toLocaleString()} gold
                    </button>
                  )}
                  {!owned && save.gold < w.price && (
                    <p className="mt-1.5 text-center text-xs font-bold text-[var(--dim2)]">
                      Need ● {(w.price - save.gold).toLocaleString()} more gold
                    </p>
                  )}
                </article>
              );
            })}
          </section>
        )}

        {tab === "meta" && (
          <section className="relative mt-4 grid grid-cols-1 gap-3 lg:grid-cols-2 [&>*]:min-w-0" aria-label="Permanent upgrades and settings">
            {META_UPGRADES.map((m) => {
              const lvl = save.meta[m.id];
              const price = Math.round((m.basePrice * (1 + lvl * 1.6)) / 100) * 100;
              const maxed = lvl >= m.max;
              return (
                <div key={m.id} className="panel flex min-w-0 items-center gap-3 p-4 sm:p-5">
                  <div className="min-w-0 flex-1">
                    <div className="font-black text-white">
                      {m.name} <span className="text-[var(--accent)]">Lv {lvl}/{m.max}</span>
                    </div>
                    <div className="mt-0.5 text-sm text-[var(--dim)]">{m.desc} · permanent, every run</div>
                    <div className="mt-2 flex gap-1">
                      {Array.from({ length: m.max }).map((_, i) => (
                        <span
                          key={i}
                          className="h-1.5 flex-1 rounded"
                          style={{ background: i < lvl ? "#22d3ee" : "#16263c" }}
                        />
                      ))}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn-ghost shrink-0 px-4 py-3 font-extrabold text-[var(--gold)] disabled:opacity-40"
                    style={{ borderColor: "rgba(251,191,36,0.5)" }}
                    disabled={maxed || save.gold < price}
                    onClick={() => {
                      sfx("buy");
                      update((s) => ({ ...s, gold: s.gold - price, meta: { ...s.meta, [m.id]: s.meta[m.id] + 1 } as Record<MetaId, number> }));
                    }}
                  >
                    {maxed ? "MAX" : `● ${price.toLocaleString()}`}
                  </button>
                </div>
              );
            })}

            <div className="panel p-4 sm:p-5 lg:col-span-2">
              <h3 className="font-black tracking-wide text-white">SETTINGS</h3>
              <div className="mt-2 grid grid-cols-1 gap-x-8 sm:grid-cols-2 [&>*]:min-w-0">
                <Toggle label="Music" value={save.music} onChange={(v) => update((s) => ({ ...s, music: v }))} />
                <Toggle label="Sound effects" value={save.sfx} onChange={(v) => update((s) => ({ ...s, sfx: v }))} />
                <Toggle label="Screen shake" value={save.shake} onChange={(v) => update((s) => ({ ...s, shake: v }))} />
                <label className="flex min-h-12 items-center justify-between gap-3 py-1">
                  <span className="text-[var(--dim)]">Graphics</span>
                  <select
                    aria-label="Graphics quality"
                    className="input-dark min-w-0 max-w-[55%] px-2 text-base font-bold sm:px-3"
                    value={save.quality}
                    onChange={(e) => update((s) => ({ ...s, quality: e.target.value as Save["quality"] }))}
                  >
                    <option value="auto">Auto (recommended)</option>
                    <option value="high">High</option>
                    <option value="light">Light — weak phones</option>
                  </select>
                </label>
              </div>
            </div>
          </section>
        )}

        {tab === "records" && (
          <section className="relative mt-4 grid grid-cols-1 gap-3 lg:grid-cols-2 [&>*]:min-w-0" aria-label="Records, achievements and codex">
            <div className="panel p-4 sm:p-5">
              <h3 className="font-black tracking-wide text-white">🏆 TOP RUNS</h3>
              {save.runs.length === 0 ? (
                <p className="mt-2 text-sm text-[var(--dim)]">No runs yet. Play a game.</p>
              ) : (
                <ol className="mt-2 grid gap-1 text-sm">
                  {save.runs.map((r, i) => (
                    <li key={i} className="flex justify-between gap-2 border-b border-[var(--border-soft)] py-1.5 last:border-0">
                      <span className="min-w-0 text-[var(--dim)]">
                        {i + 1}. {r.mode === "endless" ? "Endless" : r.mode === "story" ? `Story ${r.stage}` : `Contract ${r.stage}`} · {r.kills} kills · {r.date}
                      </span>
                      <span className="shrink-0 font-extrabold text-white">{r.score.toLocaleString()}</span>
                    </li>
                  ))}
                </ol>
              )}
            </div>
            <div className="panel p-4 sm:p-5">
              <h3 className="font-black tracking-wide text-white">ACHIEVEMENTS</h3>
              <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 [&>*]:min-w-0">
                {ACHIEVEMENTS.map((a) => {
                  const done = a.test(save);
                  return (
                    <div
                      key={a.id}
                      className="panel-soft p-3"
                      style={done ? { borderColor: "rgba(251,191,36,0.6)" } : { opacity: 0.55 }}
                    >
                      <div className="text-sm font-extrabold text-white">
                        <span className={done ? "text-[var(--gold)]" : "text-[var(--dim2)]"}>{done ? "★ " : "☆ "}</span>
                        {a.name}
                      </div>
                      <div className="mt-0.5 text-xs text-[var(--dim)]">{a.desc}</div>
                    </div>
                  );
                })}
              </div>
            </div>
            <div className="panel p-4 sm:p-5 lg:col-span-2">
              <h3 className="font-black tracking-wide text-white">📖 CODEX — HOSTILES</h3>
              <ul className="mt-3 grid grid-cols-1 gap-x-8 gap-y-2 text-sm leading-relaxed text-[var(--dim)] md:grid-cols-2 [&>*]:min-w-0">
                <li><b className="text-[var(--danger)]">Chaser / Dart / Orbiter / Spitter</b> — <b className="text-white">1 hit</b>.</li>
                <li><b className="text-[var(--danger)]">Brute</b> — <b className="text-white">10×</b> hits.</li>
                <li><b className="text-[var(--gold)]">Elite</b> — <b className="text-white">25×</b> (elite Brute <b className="text-white">40×</b>).</li>
                <li><b className="text-[var(--danger)]">Boss</b> — <b className="text-white">70×</b>, biggest <b className="text-white">101×</b>.</li>
              </ul>
              <p className="mt-3 text-sm text-[var(--dim)]">Just move. Auto-fire. Buy upgrades with score anytime — from 1,000.</p>
            </div>
          </section>
        )}

        <footer className="relative mt-10 text-center text-xs text-[var(--dim2)]">
          Squadron host: keep the game open.
        </footer>
      </main>

      {/* Phones: Play stays under the thumb, wherever you've scrolled. */}
      <div className="sticky-play safe-x fixed inset-x-0 bottom-0 z-40 max-w-full border-t border-[#1b2a3d] bg-[#0a101b]/95 pb-safe backdrop-blur min-[640px]:hidden">
        <div className="grid grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] gap-2.5 py-2.5 [&>*]:min-w-0">
          <button
            type="button"
            aria-label="Play solo now"
            className="btn-primary min-w-0 px-2 py-3.5 text-[15px] leading-tight"
            onClick={() => {
              sfx("click");
              setScreen({ name: "game", kind: "solo", code: null, players: [], nonce: Date.now(), youId: save.playerId, token: "" });
            }}
          >
            ▶ PLAY SOLO
          </button>
          <button
            type="button"
            aria-label="Squadron room"
            className="btn-dark min-w-0 px-2 py-3.5 text-[15px] leading-tight"
            onClick={() => {
              sfx("click");
              document.getElementById("squadron-panel")?.scrollIntoView({ behavior: "smooth", block: "center" });
            }}
          >
            👥 SQUADRON
          </button>
        </div>
      </div>
    </div>
  );
}

/** Install-as-app button: real browser prompt when available, else 1-line hint. */
function InstallButton() {
  const [, setTick] = useState(0);
  const [hint, setHint] = useState("");
  useEffect(() => onInstallAvailabilityChange(() => setTick((t) => t + 1)), []);
  if (isInstalledApp()) return null;
  return (
    <span className="relative inline-flex min-w-0 flex-[1.35] min-[640px]:flex-none">
      <button
        type="button"
        className="pill min-h-11 w-full min-w-0 whitespace-nowrap px-1 text-center text-[11px] font-extrabold text-[var(--accent)] min-[400px]:text-[12.5px]"
        style={{ borderColor: "rgba(34,211,238,0.55)" }}
        aria-label="Install Neon Survivor as an app"
        onClick={() => {
          sfx("click");
          void promptInstall().then((shown) => {
            if (!shown) setHint(installHint());
          });
        }}
      >
        <span className="hidden min-[360px]:inline">⬇ </span>INSTALL APP
      </button>
      {hint && (
        <span
          role="status"
          className="panel fixed inset-x-4 top-24 z-50 p-3 text-sm font-bold leading-relaxed text-white shadow-2xl sm:inset-x-auto sm:right-4 sm:w-80"
        >
          {hint}
          <button
            type="button"
            aria-label="Close install instructions"
            className="btn-ghost mt-2 w-full px-3 py-1.5 text-sm"
            onClick={() => setHint("")}
          >
            Got it
          </button>
        </span>
      )}
    </span>
  );
}

function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={value}
      aria-label={label}
      className="flex min-h-12 items-center justify-between gap-3 py-1 text-left"
      onClick={() => onChange(!value)}
    >
      <span className="text-[var(--dim)]">{label}</span>
      <span
        className="relative inline-block h-7 w-12 shrink-0 rounded-full border border-[var(--border)]"
        style={{ background: value ? "#22d3ee" : "#16263c" }}
      >
        <span
          className="absolute top-[3px] h-5 w-5 rounded-full bg-white transition-all"
          style={{ left: value ? 24 : 3 }}
        />
      </span>
    </button>
  );
}

/** Mini SVG ship preview for the hangar cards and showcase. */
function ShipPreview({ neon, color, className }: { neon: string; color: string; className?: string }) {
  const common = { fill: "#0b1320", stroke: color, strokeWidth: 2.4, strokeLinejoin: "round" as const };
  return (
    <svg viewBox="-34 -30 68 60" className={className ?? "h-16 w-full"} role="img" aria-label={`${neon} ship preview`}>
      {neon === "vanguard" && (
        <>
          <polygon points="26,0 12,-13 -14,-15 -22,-6 -22,6 -14,15 12,13" {...common} />
          <polygon points="20,-17 6,-23 -18,-22 -24,-16 -8,-12 12,-12" {...common} />
          <polygon points="20,17 6,23 -18,22 -24,16 -8,12 12,12" {...common} />
          <polygon points="14,0 2,-6 -8,0 2,6" fill={color} />
        </>
      )}
      {neon === "engineer" && (
        <>
          <circle cx="0" cy="0" r="21" fill="none" stroke={color} strokeWidth="3.4" strokeDasharray="26 18" />
          <polygon points="17,0 -9,-11 -5,0 -9,11" {...common} />
          <polygon points="11,0 -2,-5 -2,5" fill={color} />
        </>
      )}
      {neon === "phantom" && (
        <>
          <path d="M27,0 Q6,-7 -4,-8 Q-20,-24 -27,-25 Q-14,-9 -16,-3 L-11,0 L-16,3 Q-14,9 -27,25 Q-20,24 -4,8 Q6,7 27,0 Z" {...common} />
          <polygon points="20,0 2,-4.5 -7,0 2,4.5" fill={color} />
        </>
      )}
      {neon === "striker" && (
        <>
          <polygon points="26,0 6,-6 -8,-21 -13,-8 -19,-5 -15,0 -19,5 -13,8 -8,21 6,6" {...common} />
          <polygon points="19,0 3,-4.5 -6,0 3,4.5" fill={color} />
        </>
      )}
    </svg>
  );
}

function Lobby({
  code, isHost, youId, token, onLeave, onStart,
}: {
  code: string;
  isHost: boolean;
  youId: string;
  token: string;
  onLeave: () => void;
  onStart: (players: RoomPlayerMeta[], mode: Mode, stage: number) => void;
}) {
  const [players, setPlayers] = useState<RoomPlayerMeta[]>([]);
  const [status, setStatus] = useState("lobby");
  const [roomMode, setRoomMode] = useState<Mode>("endless");
  const [roomStage, setRoomStage] = useState(1);
  const [error, setError] = useState("");
  const [starting, setStarting] = useState(false);
  const startedRef = useRef(false);

  useEffect(() => {
    let stop = false;
    const poll = async () => {
      try {
        const res = await api.getRoom({ code });
        if (stop) return;
        if (!res.ok) {
          setError(res.error ?? "Room not found.");
          return;
        }
        setPlayers(res.players);
        setStatus(res.status);
        setRoomMode(res.mode);
        setRoomStage(res.stage);
        if (res.status === "playing" && !startedRef.current) {
          startedRef.current = true;
          onStart(res.players, res.mode, res.stage);
        }
        if (res.status === "ended") setError("This room ended. Go back and create or join a new one.");
      } catch {
        if (!stop) setError("Connection hiccup — retrying…");
      }
    };
    void poll();
    const t = window.setInterval(poll, 1000);
    return () => {
      stop = true;
      window.clearInterval(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code]);

  async function start() {
    setStarting(true);
    try {
      const res = await api.startRoom({ code, playerId: youId, token });
      if (!res.ok) {
        setError(res.error ?? "Could not start.");
        return;
      }
      if (!startedRef.current) {
        startedRef.current = true;
        onStart(res.players, res.mode, res.stage);
      }
    } catch {
      setError("Network error — try again.");
    } finally {
      setStarting(false);
    }
  }

  async function leave() {
    try {
      await api.leaveRoom({ code, playerId: youId, token });
    } catch {
      /* leaving anyway */
    }
    onLeave();
  }

  const modeLabel = useMemo(
    () => (roomMode === "endless" ? "Endless" : roomMode === "story" ? `Story mission ${roomStage}` : `Contract level ${roomStage}`),
    [roomMode, roomStage],
  );
  const briefing = roomMode !== "endless" ? briefingFor(roomMode, roomStage) : null;

  return (
    <div className="min-h-dvh w-full max-w-full overflow-x-clip bg-[var(--bg)]">
      <header
        className="border-b border-[#1b2a3d] bg-[#0a101b]"
        style={{ paddingTop: "env(safe-area-inset-top)" }}
      >
        <div className="safe-x-lg mx-auto flex w-full min-w-0 max-w-[1100px] flex-wrap items-center justify-between gap-2 py-3 [&>*]:min-w-0">
          <div className="text-sm font-extrabold tracking-[0.22em] text-white">
            NEON <span className="text-[var(--accent)]">SURVIVOR</span>{" "}
            <span className="text-[var(--dim)]">X1200</span>
          </div>
          <span className="pill text-[var(--dim)]">{modeLabel} · {players.length}/4 pilots</span>
        </div>
      </header>

      <main className="safe-x-lg mx-auto grid w-full min-w-0 max-w-[1100px] grid-cols-1 gap-4 pb-16 pt-4 sm:pt-6 lg:grid-cols-2 lg:pt-10 [&>*]:min-w-0">
        <section aria-label="Room code and pilots">
          <p className="kicker">Squadron lobby</p>
          <h1 className="mt-2 text-[clamp(1.6rem,6vmin,2.6rem)] font-black leading-tight text-white">
            {isHost ? "Your squadron is forming" : "You're in the squadron"}
          </h1>
          <div className="panel mt-5 p-5 text-center sm:p-6">
            <div className="text-[11px] font-extrabold tracking-[0.24em] text-[var(--dim2)]">
              ROOM CODE — FRIENDS ENTER THIS
            </div>
            <div
              className="mt-2 break-all text-[clamp(2.2rem,11vmin,3.6rem)] font-black leading-none tracking-[0.22em] text-white"
              aria-label={`Room code ${code}`}
            >
              {code}
            </div>
            <p className="mx-auto mt-3 max-w-sm text-sm text-[var(--dim)]">
              Friends: open the game, enter this code.
            </p>
          </div>

          <div className="panel mt-4 p-5" aria-label="Players in room">
            <h2 className="text-[11px] font-extrabold tracking-[0.24em] text-[var(--dim2)]">PILOTS</h2>
            <ul className="mt-3 grid gap-2">
              {players.map((p) => (
                <li key={p.playerId} className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="inline-block h-4 w-4 shrink-0 rounded-full" style={{ background: p.color }} />
                  <span className="font-extrabold text-white">
                    {p.name}
                    {p.playerId === youId ? " (you)" : ""}
                  </span>
                  <span className="text-sm capitalize text-[var(--dim)]">{p.neon}</span>
                  {p.isHost && (
                    <span className="rounded-full border border-[var(--accent)] bg-[var(--accent-dark)] px-2.5 py-0.5 text-xs font-extrabold text-[var(--accent)]">
                      HOST
                    </span>
                  )}
                </li>
              ))}
              {players.length === 0 && <li className="text-sm text-[var(--dim)]">Loading pilots…</li>}
            </ul>
          </div>

          {error && (
            <p className="mt-3 text-center text-sm font-bold text-[var(--danger)]" role="alert">{error}</p>
          )}

          {isHost ? (
            <button
              type="button"
              className="btn-primary mt-5 w-full min-w-0 px-3 py-4 text-base leading-tight sm:px-5 sm:text-lg"
              disabled={starting || status !== "lobby"}
              onClick={() => void start()}
            >
              {starting ? "STARTING…" : players.length > 1 ? `▶ START WITH ${players.length} PILOTS` : "▶ START (FRIENDS CAN STILL JOIN)"}
            </button>
          ) : (
            <div className="panel mt-5 p-4 text-center font-bold text-[var(--dim)]">
              Waiting for host…
            </div>
          )}
          <button type="button" className="btn-ghost mt-3 w-full px-5 py-3" onClick={() => void leave()}>
            Leave room
          </button>
        </section>

        <section aria-label="Squadron briefing">
          {briefing ? (
            <article className="panel p-5 sm:p-6 lg:mt-[7.5rem]">
              <p className="kicker">{briefing.kicker}</p>
              <h2 className="mt-2 text-2xl font-black leading-tight text-white">{briefing.title}</h2>
              <p className="mt-2 text-sm font-bold leading-relaxed text-[#d7e3f2]">{briefing.command}</p>
              {roomMode === "contract" && (
                <p className="mt-3 text-sm font-extrabold text-[var(--danger)]">Threat rolls at launch — HIGH or worse.</p>
              )}
            </article>
          ) : (
            <article className="panel p-5 sm:p-6 lg:mt-[7.5rem]">
              <p className="kicker">Endless · Squadron</p>
              <h2 className="mt-2 text-2xl font-black text-white">Survive together</h2>
              <p className="mt-2 text-sm text-[var(--dim)]">Survive together. Boss every 2 min.</p>
            </article>
          )}
        </section>
      </main>
    </div>
  );
}
