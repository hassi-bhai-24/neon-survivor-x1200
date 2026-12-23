// Procedural WebAudio music + SFX. Everything is wrapped so audio can
// never block or break the game (autoplay policies, missing devices).

let ac: AudioContext | null = null;
let master: GainNode | null = null;
let musicTimer: number | null = null;
let step = 0;
let musicOn = true;
let sfxOn = true;
let lastShoot = 0;

function ensure(): AudioContext | null {
  try {
    if (!ac) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      ac = new AC();
      master = ac.createGain();
      master.gain.value = 0.5;
      master.connect(ac.destination);
    }
    if (ac.state === "suspended") void ac.resume().catch(() => undefined);
    return ac;
  } catch {
    return null;
  }
}

function tone(freq: number, dur: number, type: OscillatorType, vol: number, slideTo?: number, delay = 0) {
  const ctx = ensure();
  if (!ctx || !master) return;
  try {
    const t0 = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t0 + dur);
    gain.gain.setValueAtTime(vol, t0);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain).connect(master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  } catch {
    /* ignore */
  }
}

export function setAudioPrefs(music: boolean, sfx: boolean) {
  musicOn = music;
  sfxOn = sfx;
  if (!music) stopMusic();
}

export function startMusic() {
  if (!musicOn || musicTimer !== null) return;
  if (!ensure()) return;
  // Driving synthwave loop: bass pulse + minor arpeggio.
  const bass = [55, 55, 65.4, 55, 49, 49, 73.4, 82.4];
  const arp = [220, 261.6, 329.6, 440, 329.6, 261.6, 392, 329.6, 220, 261.6, 329.6, 523.3, 440, 392, 329.6, 261.6];
  musicTimer = window.setInterval(() => {
    if (!musicOn) return;
    const s = step++;
    if (s % 2 === 0) tone(bass[Math.floor(s / 2) % bass.length]!, 0.24, "sawtooth", 0.11);
    tone(arp[s % arp.length]!, 0.16, "square", 0.035);
    if (s % 16 === 0) tone(110, 0.9, "triangle", 0.06);
  }, 155);
}

export function stopMusic() {
  if (musicTimer !== null) {
    window.clearInterval(musicTimer);
    musicTimer = null;
  }
}

export function sfx(kind: string) {
  if (!sfxOn) return;
  const now = performance.now();
  switch (kind) {
    case "shoot":
      if (now - lastShoot < 90) return;
      lastShoot = now;
      tone(880 + Math.random() * 220, 0.07, "square", 0.028, 320);
      break;
    case "kill":
      tone(320, 0.14, "sawtooth", 0.05, 70);
      break;
    case "hurt":
      tone(160, 0.18, "sawtooth", 0.09, 60);
      break;
    case "down":
      tone(440, 0.6, "sawtooth", 0.1, 55);
      break;
    case "gold":
      tone(1320, 0.09, "sine", 0.05, 1760);
      break;
    case "heal":
      tone(523, 0.16, "sine", 0.06, 784);
      break;
    case "levelup":
      [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.22, "triangle", 0.08, undefined, i * 0.09));
      break;
    case "boss":
      [98, 98, 147, 98].forEach((f, i) => tone(f, 0.34, "sawtooth", 0.11, undefined, i * 0.22));
      break;
    case "surge":
      tone(196, 0.4, "sawtooth", 0.07, 392);
      break;
    case "won":
      [392, 523, 659, 784, 1046].forEach((f, i) => tone(f, 0.3, "triangle", 0.09, undefined, i * 0.12));
      break;
    case "lost":
      [392, 330, 262, 196].forEach((f, i) => tone(f, 0.36, "triangle", 0.09, undefined, i * 0.16));
      break;
    case "comms":
      tone(1175, 0.09, "sine", 0.045);
      tone(1568, 0.12, "sine", 0.045, undefined, 0.1);
      break;
    case "click":
      tone(660, 0.06, "sine", 0.05, 880);
      break;
    case "buy":
      tone(988, 0.12, "sine", 0.07, 1318);
      break;
  }
}
