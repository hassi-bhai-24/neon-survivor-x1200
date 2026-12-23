// Squadron API client.
//
// Solo play is fully client-side and works offline / from a static host.
// Squadron play talks to the small server in server/index.mjs, which
// exposes one endpoint: POST /actions  { action, args }.
//
// By default the API is same-origin ("" + "/actions"), which is what you
// want when the server also serves the built game. To point a static
// build (GitHub Pages, the Android APK bundle, ...) at a separately
// hosted squadron server, build with:
//   VITE_API_BASE=https://your-published-game-url npm run build

export type Mode = "endless" | "story" | "contract";

export interface RoomPlayer {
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

export interface RoomView {
  ok: boolean;
  error: string | null;
  code: string;
  status: "lobby" | "playing" | "ended";
  mode: Mode;
  stage: number;
  hostId: string;
  youId: string;
  token: string;
  players: RoomPlayer[];
}

export interface ProfileArgs {
  name: string;
  color: string;
  neon: string;
  weapon: string;
  metaHp: number;
  metaDmg: number;
  metaSpeed: number;
  metaMagnet: number;
  reclaimId?: string;
  reclaimToken?: string;
}

const API_BASE: string =
  (import.meta as unknown as { env?: Record<string, string | undefined> }).env
    ?.VITE_API_BASE ?? "";

async function call<T>(action: string, args: Record<string, unknown>): Promise<T> {
  const res = await fetch(`${API_BASE}/actions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action, args }),
  });
  if (!res.ok) throw new Error(`Squadron server error (${res.status})`);
  return (await res.json()) as T;
}

export const api = {
  createRoom: (args: ProfileArgs & { mode: Mode; stage: number }) =>
    call<RoomView>("createRoom", { ...args }),
  joinRoom: (args: ProfileArgs & { code: string }) =>
    call<RoomView>("joinRoom", { ...args }),
  getRoom: (args: { code: string }) => call<RoomView>("getRoom", { ...args }),
  startRoom: (args: { code: string; playerId: string; token: string }) =>
    call<RoomView>("startRoom", { ...args }),
  leaveRoom: (args: { code: string; playerId: string; token: string }) =>
    call<{ ok: boolean }>("leaveRoom", { ...args }),
  postSnapshot: (args: {
    code: string;
    playerId: string;
    token: string;
    snapshot: string;
    ended: boolean;
  }) =>
    call<{
      ok: boolean;
      inputs: { playerId: string; mx: number; my: number; aim: number | null; firing: boolean }[];
      players: RoomPlayer[];
    }>("postSnapshot", { ...args }),
  postInput: (args: {
    code: string;
    playerId: string;
    token: string;
    mx: number;
    my: number;
    aim: number | null;
    firing: boolean;
  }) =>
    call<{
      ok: boolean;
      status: "lobby" | "playing" | "ended";
      snapshot: string | null;
      players: RoomPlayer[];
    }>("postInput", { ...args }),
};
