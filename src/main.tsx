import { Component, StrictMode, useEffect, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { initPwa } from "./pwa";
import "./theme.css";

// PWA setup must never block the game from opening.
try {
  initPwa();
} catch {
  /* install support is optional; the game is not */
}

declare global {
  interface Window {
    __neonMounted?: boolean;
  }
}

/** Removes the inline boot screen once React has actually mounted. */
function BootGate({ children }: { children: ReactNode }) {
  useEffect(() => {
    window.__neonMounted = true;
    document.getElementById("boot-screen")?.remove();
  }, []);
  return <>{children}</>;
}

/**
 * Last line of defence: if anything throws while opening (e.g. save data
 * from an older build on this device), show a recovery screen with a
 * reload — and a save reset — instead of a blank, dead screen.
 */
class OpenGuard extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch() {
    window.__neonMounted = true;
    document.getElementById("boot-screen")?.remove();
  }

  resetSaveAndReload = () => {
    try {
      localStorage.removeItem("neon-survivor-x1200-save-v1");
      localStorage.removeItem("neon-x1200-room-creds");
    } catch {
      /* storage blocked — reload anyway */
    }
    window.location.reload();
  };

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div
        style={{
          minHeight: "100dvh",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 14,
          background: "#070b14",
          color: "#e8eef7",
          textAlign: "center",
          padding: 24,
          fontFamily: '"Segoe UI", system-ui, -apple-system, Arial, sans-serif',
        }}
      >
        <div style={{ fontSize: 24, fontWeight: 900, letterSpacing: "0.06em" }}>
          NEON <span style={{ color: "#22d3ee" }}>SURVIVOR</span> X1200
        </div>
        <p style={{ margin: 0, color: "#9fb2c8", fontSize: 15, maxWidth: 340 }}>
          The game hit a problem opening. Reload — if it keeps happening, reset the save.
        </p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          style={{
            minHeight: 52,
            padding: "0 28px",
            background: "#22d3ee",
            color: "#04222b",
            border: 0,
            borderRadius: 14,
            fontSize: 16,
            fontWeight: 900,
            cursor: "pointer",
          }}
        >
          RELOAD GAME
        </button>
        <button
          type="button"
          onClick={this.resetSaveAndReload}
          style={{
            minHeight: 48,
            padding: "0 22px",
            background: "transparent",
            color: "#e8eef7",
            border: "1px solid #1e3049",
            borderRadius: 12,
            fontSize: 14,
            fontWeight: 700,
            cursor: "pointer",
          }}
        >
          Reset save &amp; reload
        </button>
      </div>
    );
  }
}

const rootEl = document.getElementById("root");
if (!rootEl) throw new Error("missing #root element");

createRoot(rootEl).render(
  <StrictMode>
    <OpenGuard>
      <BootGate>
        <App />
      </BootGate>
    </OpenGuard>
  </StrictMode>,
);
