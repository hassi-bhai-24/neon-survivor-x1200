// PWA install support: manifest + icons + install prompt + offline shell.
//
// Standalone published build (GitHub / any static host): the repo ships a
// real manifest.webmanifest and sw.js at the site root, so the browser
// offers a true install and the service worker caches the game shell for
// offline solo play. Squadron play always needs the server.
//
// Inside the Muse shell (iframe) there is no site root to serve those
// files from, so we inject an equivalent manifest at runtime and the
// install button falls back to short Add-to-Home-Screen instructions.

import icon192 from "./assets/icon-192.png";
import icon512 from "./assets/icon-512.png";
import iconMaskable from "./assets/icon-maskable-512.png";
import appleTouchIcon from "./assets/apple-touch-icon.png";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

let deferredPrompt: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach((fn) => fn());
}

export function onInstallAvailabilityChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function canInstall(): boolean {
  return deferredPrompt !== null;
}

export function isInstalledApp(): boolean {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

/** Fire the browser's real install prompt. Returns true if it was shown. */
export async function promptInstall(): Promise<boolean> {
  if (!deferredPrompt) return false;
  const evt = deferredPrompt;
  deferredPrompt = null;
  notify();
  await evt.prompt();
  await evt.userChoice.catch(() => undefined);
  return true;
}

/** One short instruction line for browsers with no install prompt. */
export function installHint(): string {
  const ua = navigator.userAgent;
  if (/iphone|ipad|ipod/i.test(ua)) return "Tap Share, then “Add to Home Screen”.";
  if (/android/i.test(ua)) return "Tap ⋮ menu, then “Install app” / “Add to Home screen”.";
  return "Use the browser menu: “Install app” / “Add to Home screen”.";
}

function assetUrl(path: string): string {
  return new URL(path, document.baseURI).href;
}

let initialised = false;

export function initPwa(): void {
  if (initialised) return;
  initialised = true;

  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredPrompt = e as BeforeInstallPromptEvent;
    notify();
  });
  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    notify();
  });

  // Apple touch icon + favicon from the bundled assets.
  const head = document.head;
  const addLink = (rel: string, href: string, sizes?: string) => {
    const link = document.createElement("link");
    link.rel = rel;
    link.href = href;
    if (sizes) link.setAttribute("sizes", sizes);
    head.appendChild(link);
  };
  addLink("apple-touch-icon", assetUrl(appleTouchIcon), "180x180");
  addLink("icon", assetUrl(icon192), "192x192");

  // Manifest: prefer the real static file (standalone build); if the page
  // has no manifest link yet (Muse shell), inject an equivalent one.
  const standaloneBuild = document.querySelector('link[rel="manifest"]') !== null;
  if (!standaloneBuild) {
    const manifest = {
      name: "Neon Survivor X1200",
      short_name: "Neon Survivor",
      description: "Arena survival: Endless, 120 Story missions, 313 Contract Ops. Solo or 4-player squadron.",
      start_url: ".",
      scope: ".",
      display: "standalone",
      orientation: "any",
      background_color: "#070b14",
      theme_color: "#070b14",
      icons: [
        { src: assetUrl(icon192), sizes: "192x192", type: "image/png", purpose: "any" },
        { src: assetUrl(icon512), sizes: "512x512", type: "image/png", purpose: "any" },
        { src: assetUrl(iconMaskable), sizes: "512x512", type: "image/png", purpose: "maskable" },
      ],
    };
    const blob = new Blob([JSON.stringify(manifest)], { type: "application/manifest+json" });
    addLink("manifest", URL.createObjectURL(blob));
  }

  // Offline shell: only the standalone build (real manifest + sw.js at
  // the site root) registers a service worker. Inside the Muse shell
  // there is no sw.js to register, and a stale worker from an earlier
  // build could serve a dead cached page — so unregister any worker
  // scoped to this page's path instead of registering a new one.
  // The Android APK bundle is served locally under
  // appassets.androidplatform.net — files are already on-device and a
  // service worker's fetches would bypass the WebView asset loader, so
  // never register one there either.
  const inAndroidBundle = window.location.hostname === "appassets.androidplatform.net";
  if ("serviceWorker" in navigator && window.isSecureContext) {
    if (standaloneBuild && !inAndroidBundle) {
      navigator.serviceWorker.register("sw.js").catch(() => undefined);
    } else {
      navigator.serviceWorker
        .getRegistrations()
        .then((regs) => {
          const here = window.location.pathname;
          regs.forEach((reg) => {
            try {
              const scopePath = new URL(reg.scope).pathname;
              if (here.startsWith(scopePath)) void reg.unregister().catch(() => undefined);
            } catch {
              /* unparseable scope — leave it alone */
            }
          });
        })
        .catch(() => undefined);
    }
  }
}
