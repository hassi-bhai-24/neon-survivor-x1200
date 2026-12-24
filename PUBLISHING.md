# Publishing Neon Survivor X1200

Two parts: the **game** (static files, solo + PWA install) and the
**squadron server** (online rooms). Solo works anywhere static; squadron
needs the Node server reachable by every player's phone.

## Option A — one host for everything (recommended for squadron)

Any host that runs a Node process (Render, Railway, Fly.io, a VPS…):

```bash
npm install
npm start          # builds dist/, serves game + /actions on $PORT
```

Set the platform's start command to `npm start`. The game and API are
same-origin, so nothing else to configure. Share the public URL — friends
open it, tap INSTALL APP if they like, and join squadron rooms by code.

## Option B — static host only (GitHub Pages / Netlify / Vercel static)

```bash
npm install
npm run build      # publish the dist/ folder
```

Solo + PWA install work fully (including offline after first visit).
Squadron will show a connection error unless you also host
`server/index.mjs` somewhere and build with its URL:

```bash
VITE_API_BASE=https://your-squadron-server.example.com npm run build
```

## Android APK

```bash
npm run build                       # bundle the game into the APK
cd android
JAVA_HOME=/path/to/jdk17 ANDROID_SDK_ROOT=/path/to/android-sdk ./build-apk.sh
```

Produces `android/NeonSurvivorX1200.apk` (Android 7.0+, signed with a
local debug key — fine for direct install; Play Store needs a release
key). As built, the APK plays the **bundled game offline (solo)**. The
wrapper serves the bundled files under a local
`https://appassets.androidplatform.net/assets/...` origin inside the
WebView (never `file://` — Chromium CORS-blocks ES modules there, which
is what made v1.0 open blank). The signing keystore is kept at
`android/signing/debug.keystore` (gitignored — back it up) so new builds
install over old ones; the build fails if `dist/` is missing rather than
shipping an APK with no game inside.

**Squadron inside the app:** `game_url` in
`android/app/res/values/strings.xml` holds the published game URL. The
app still starts on the bundled game (solo, offline); tapping CREATE
ROOM / JOIN opens the published game inside the app with a
`#create` / `#join=CODE` hash, which auto-creates/joins on the real
room server — the same rooms as the web link. Offline, squadron shows
a short "needs internet" page with a solo fallback. If the game is
republished at a new URL, update `game_url` (and `ONLINE_GAME_URL` in
`src/App.tsx`) and rebuild.

## Notes

- Rooms are in-memory on the server: restarting it ends open rooms.
  That is fine for short game sessions; no database to manage.
- The squadron host's phone runs the simulation — the host should keep
  the game open during the match.
- Player progress (gold, unlocks, records) is stored per device in
  `localStorage`; it does not sync between devices.
