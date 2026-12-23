// Neon Survivor X1200 — squadron server (zero dependencies, Node 18+).
//
//   node server/index.mjs          # PORT env var, default 8787
//
// Serves the built game from ../dist (run `npm run build` first) and the
// squadron API at POST /actions { action, args }. Rooms live in memory:
// they are short-lived game lobbies, so a restart simply ends open rooms.
// Solo play never touches this server.
//
// Host-authoritative: the host's client simulates and posts a snapshot
// (~7x/sec); guests post input and read the snapshot back. Each player
// gets a public id + a private token (only its SHA-256 hash is kept);
// player-scoped calls must present the token.

import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const PORT = Number(process.env.PORT || 8787);
const DIST = fileURLToPath(new URL("../dist", import.meta.url));
const MODES = new Set(["endless", "story", "contract"]);

/** @type {Map<string, any>} code -> room */
const rooms = new Map();

const hash = (token) => createHash("sha256").update(token).digest("hex");
const clamp = (v, lo, hi, fallback) => {
  const n = typeof v === "number" && Number.isFinite(v) ? v : fallback;
  return Math.min(hi, Math.max(lo, n));
};
const str = (v, max, fallback = "") =>
  typeof v === "string" && v.trim() ? v.trim().slice(0, max) : fallback;

function profile(args) {
  return {
    name: str(args.name, 20, "Pilot"),
    color: str(args.color, 9, "#22d3ee"),
    neon: str(args.neon, 24, "striker"),
    weapon: str(args.weapon, 24, "pulse"),
    metaHp: Math.round(clamp(args.metaHp, 0, 300, 0)),
    metaDmg: clamp(args.metaDmg, 1, 2, 1),
    metaSpeed: clamp(args.metaSpeed, 1, 1.6, 1),
    metaMagnet: clamp(args.metaMagnet, 1, 4, 1),
  };
}

function playerOut(p) {
  const { tokenHash, input, ...rest } = p;
  return rest;
}

function roomView(room, youId = "", token = "") {
  return {
    ok: true,
    error: null,
    code: room.code,
    status: room.status,
    mode: room.mode,
    stage: room.stage,
    hostId: room.hostId,
    youId,
    token,
    players: [...room.players.values()].map(playerOut),
  };
}

function emptyRoom(code, error) {
  return {
    ok: false, error, code, status: "lobby", mode: "endless",
    stage: 1, hostId: "", youId: "", token: "", players: [],
  };
}

function makeCode() {
  const chars = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  let out = "";
  for (let i = 0; i < 6; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

function addPlayer(room, args, isHost) {
  const playerId = `p-${randomUUID().slice(0, 12)}`;
  const token = `${randomUUID()}.${randomUUID()}`;
  room.players.set(playerId, {
    playerId, ...profile(args), isHost,
    input: null, tokenHash: hash(token),
  });
  return { playerId, token };
}

function authenticate(room, playerId, token) {
  const me = room?.players.get(playerId);
  if (!me || typeof token !== "string" || hash(token) !== me.tokenHash) return null;
  return me;
}

function cleanup() {
  const cutoff = Date.now() - 3 * 3600_000;
  for (const [code, room] of rooms) if (room.updatedAt < cutoff) rooms.delete(code);
}

const actions = {
  createRoom(args) {
    cleanup();
    let code = makeCode();
    while (rooms.has(code)) code = makeCode();
    const room = {
      code,
      hostId: "",
      mode: MODES.has(args.mode) ? args.mode : "endless",
      stage: Math.round(clamp(args.stage, 1, 313, 1)),
      status: "lobby",
      snapshot: null,
      players: new Map(),
      updatedAt: Date.now(),
    };
    const { playerId, token } = addPlayer(room, args, true);
    room.hostId = playerId;
    rooms.set(code, room);
    return roomView(room, playerId, token);
  },

  joinRoom(args) {
    const code = str(args.code, 8).toUpperCase();
    const room = rooms.get(code);
    if (!room) return emptyRoom(code, "Room not found. Check the code.");
    if (room.status === "ended") return emptyRoom(code, "That game already ended. Ask the host for a new code.");
    // Reclaim an existing slot after a refresh: public id + private token.
    if (args.reclaimId && args.reclaimToken) {
      const mine = authenticate(room, args.reclaimId, args.reclaimToken);
      if (mine) {
        Object.assign(mine, profile(args));
        room.updatedAt = Date.now();
        return roomView(room, mine.playerId, args.reclaimToken);
      }
    }
    if (room.players.size >= 4) return emptyRoom(code, "Room is full (4 players max).");
    const { playerId, token } = addPlayer(room, args, false);
    room.updatedAt = Date.now();
    return roomView(room, playerId, token);
  },

  getRoom(args) {
    const code = str(args.code, 8).toUpperCase();
    const room = rooms.get(code);
    return room ? roomView(room) : emptyRoom(code, "Room not found.");
  },

  startRoom(args) {
    const code = str(args.code, 8).toUpperCase();
    const room = rooms.get(code);
    if (!room) return emptyRoom(code, "Room not found.");
    if (!authenticate(room, args.playerId, args.token) || room.hostId !== args.playerId) {
      return { ...roomView(room), ok: false, error: "Only the host can start." };
    }
    room.status = "playing";
    room.snapshot = null;
    room.updatedAt = Date.now();
    return roomView(room, args.playerId, args.token);
  },

  postSnapshot(args) {
    const room = rooms.get(str(args.code, 8).toUpperCase());
    if (!room || room.hostId !== args.playerId || !authenticate(room, args.playerId, args.token)) {
      return { ok: false, inputs: [], players: [] };
    }
    if (typeof args.snapshot === "string" && args.snapshot.length <= 120_000) {
      room.snapshot = args.snapshot;
    }
    room.status = args.ended ? "ended" : "playing";
    room.updatedAt = Date.now();
    const inputs = [...room.players.values()]
      .filter((p) => p.playerId !== args.playerId && p.input)
      .map((p) => ({ playerId: p.playerId, ...p.input }));
    return { ok: true, inputs, players: [...room.players.values()].map(playerOut) };
  },

  postInput(args) {
    const room = rooms.get(str(args.code, 8).toUpperCase());
    if (!room) return { ok: false, status: "ended", snapshot: null, players: [] };
    const me = authenticate(room, args.playerId, args.token);
    if (!me) return { ok: false, status: room.status, snapshot: null, players: [] };
    me.input = {
      mx: clamp(args.mx, -1, 1, 0),
      my: clamp(args.my, -1, 1, 0),
      aim: typeof args.aim === "number" && Number.isFinite(args.aim) ? args.aim : null,
      firing: args.firing === true,
    };
    room.updatedAt = Date.now();
    return {
      ok: true,
      status: room.status,
      snapshot: room.snapshot,
      players: [...room.players.values()].map(playerOut),
    };
  },

  leaveRoom(args) {
    const room = rooms.get(str(args.code, 8).toUpperCase());
    if (!room) return { ok: true };
    if (!authenticate(room, args.playerId, args.token)) return { ok: false };
    room.players.delete(args.playerId);
    if (room.hostId === args.playerId) room.status = "ended";
    room.updatedAt = Date.now();
    return { ok: true };
  },
};

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

const server = createServer(async (req, res) => {
  const url = new URL(req.url || "/", "http://localhost");
  res.setHeader("access-control-allow-origin", "*");
  res.setHeader("access-control-allow-headers", "content-type");
  res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
  if (req.method === "OPTIONS") return res.writeHead(204).end();

  if (url.pathname === "/actions" && req.method === "POST") {
    let body = "";
    for await (const chunk of req) {
      body += chunk;
      if (body.length > 200_000) return res.writeHead(413).end();
    }
    try {
      const { action, args } = JSON.parse(body);
      const fn = actions[action];
      if (!fn) return res.writeHead(404, { "content-type": "application/json" }).end('{"ok":false}');
      const result = fn(args && typeof args === "object" ? args : {});
      return res
        .writeHead(200, { "content-type": "application/json" })
        .end(JSON.stringify(result));
    } catch {
      return res.writeHead(400, { "content-type": "application/json" }).end('{"ok":false}');
    }
  }

  // Static game files (SPA fallback to index.html).
  const rel = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, "");
  const file = join(DIST, rel === "/" || rel === "." ? "index.html" : rel);
  try {
    const data = await readFile(file);
    res.writeHead(200, { "content-type": MIME[extname(file)] || "application/octet-stream" });
    return res.end(data);
  } catch {
    try {
      const data = await readFile(join(DIST, "index.html"));
      res.writeHead(200, { "content-type": MIME[".html"] });
      return res.end(data);
    } catch {
      return res.writeHead(404, { "content-type": "text/plain" }).end("Build the game first: npm run build");
    }
  }
});

server.listen(PORT, () => {
  console.log(`Neon Survivor X1200 → http://localhost:${PORT}`);
});
