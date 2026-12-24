# Neon Survivor X1200

Arena survival game by **Hassaan Ahmed**. Just move — your neon auto-fires
in every direction, front and back. Survive the swarm, collect XP, upgrade
mid-run, earn gold, unlock new ships and weapons.

**Play:** solo (works offline as an installable PWA / Android app) or
**Squadron** — up to 4 friends on their own phones, joined by a 6-letter
room code.

## Modes

- **Endless** — infinite survival. Difficulty rises, boss every 2 minutes.
- **Story** — 120 missions across the colonies. Short command briefings,
  destroy quota per mission, unlock the next by winning.
- **Contract Ops** — 313 levels. Threat rolls random every attempt and is
  always HIGH or worse (HIGH / SEVERE / EXTREME / NIGHTMARE); gold payout
  scales with the threat.

## Gameplay

- **Controls:** drag (touch joystick), mouse hold, or WASD / arrow keys.
  No fire button — auto-fire all around you.
- **Ships (neons):** Striker fires 2 at once (default, free); Vanguard 4
  (20,000 gold), Engineer 7 (50,000 gold), Phantom 12 (100,000 gold) —
  bought with gold in the Hangar. Pick your neon colour, including a
  custom colour.
- **Weapons:** 16 to unlock (Pulse Cannon → Gravity Well, Acid Sprayer…).
- **Enemies:** small hostiles die in 1 hit; Brutes take 10×, Elites 25×
  (elite Brute 40×), Bosses 70×, the biggest 101×.
- **Upgrades:** no free offers — tap **UPGRADES** any time during a run
  (or press U) and buy any upgrade with score, starting at 1,000 score
  and rising by 1,000 per purchase. Permanent gold-shop upgrades
  (hull, power, thrusters, magnet, greed) apply every run.
- Records, achievements and a hostile codex in-game. Progress saves in
  the browser (`localStorage`).
- Adaptive layout: small/large phones, tablets, laptops, ultrawide,
  portrait + landscape, notch safe-areas.

## Run it

```bash
npm install
npm run build     # build the game into dist/
npm run server    # serve game + squadron API on http://localhost:8787
```

Or one command: `npm start`. For development with hot reload, run
`npm run server` in one terminal and `npm run dev` in another
(Vite proxies `/actions` to the squadron server).

Solo play needs no server at all — `dist/` on any static host works, and
the PWA service worker caches the shell for offline play. Squadron needs
the server (see [PUBLISHING.md](PUBLISHING.md)).

## Install as an app

- **PWA:** open the published game, tap **⬇ INSTALL APP** in the menu
  (or browser menu → Install app / Add to Home Screen).
- **Android APK:** see [`android/`](android/) — WebView app with the game
  bundled for offline solo play. Squadron (CREATE ROOM / JOIN) opens the
  published online game inside the app (`game_url` in
  `android/app/res/values/strings.xml`), so APK and web-link players land
  in the same room; squadron needs internet, solo does not.

## Tech

React + TypeScript + Tailwind CSS (Vite), canvas game engine
(`src/engine.ts`), WebAudio music/SFX (`src/audio.ts`). Squadron server is
zero-dependency Node (`server/index.mjs`): host-authoritative simulation,
snapshot/input sync, per-player private tokens (SHA-256 hashed).

## Project layout

```
src/          game client (App, GameScreen, engine, gameData, audio, pwa)
server/       squadron API + static server (Node, no dependencies)
public/       PWA manifest, service worker, icons
android/      Android APK wrapper + build script
index.html    entry page
```

## License

MIT — see [LICENSE](LICENSE).

> Icons are generated from code (`scripts/generate-icons.mjs`, runs automatically before `dev`/`build`) so the repo contains no binary assets.
