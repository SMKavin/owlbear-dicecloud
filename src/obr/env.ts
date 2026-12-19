import OBR, { Theme } from "@owlbear-rodeo/sdk";

/** True when running inside Owlbear Rodeo (false when the page is opened directly). */
export const inOwlbear: boolean = (() => {
  try {
    return OBR.isAvailable;
  } catch {
    return false;
  }
})();

let readyPromise: Promise<void> | undefined;

export function whenReady(): Promise<void> {
  if (!inOwlbear) return Promise.resolve();
  if (!readyPromise) {
    readyPromise = new Promise((resolve) => {
      if (OBR.isReady) resolve();
      else OBR.onReady(() => resolve());
    });
  }
  return readyPromise;
}

export interface PlayerInfo {
  id: string;
  name: string;
  color: string;
  role: "GM" | "PLAYER";
  roomId: string;
}

const LOCAL_PLAYER: PlayerInfo = {
  id: "local-player",
  name: "You",
  color: "#7c6cf0",
  role: "GM",
  roomId: "local",
};

export async function getPlayer(): Promise<PlayerInfo> {
  if (!inOwlbear) return LOCAL_PLAYER;
  await whenReady();
  const [id, name, color, role] = await Promise.all([
    OBR.player.getId(),
    OBR.player.getName(),
    OBR.player.getColor(),
    OBR.player.getRole(),
  ]);
  return { id, name, color, role, roomId: OBR.room.id };
}

/** Subscribe to player changes. Safe to call before Owlbear is ready. */
export function onPlayerChange(cb: (p: Partial<PlayerInfo>) => void): () => void {
  if (!inOwlbear) return () => undefined;
  let stop: (() => void) | undefined;
  let cancelled = false;
  void whenReady().then(() => {
    if (cancelled) return;
    stop = OBR.player.onChange((player) => cb({ id: player.id, name: player.name, color: player.color, role: player.role }));
  });
  return () => {
    cancelled = true;
    stop?.();
  };
}

const DEFAULT_THEME: Theme = {
  mode: "DARK",
  primary: { light: "#bb99ff", main: "#bb99ff", dark: "#9966ff", contrastText: "#000" },
  secondary: { light: "#ffbe7d", main: "#ee99ff", dark: "#ff8c69", contrastText: "#000" },
  background: { default: "#1e2231", paper: "#222639" },
  text: { primary: "#ffffff", secondary: "rgba(255,255,255,0.7)", disabled: "rgba(255,255,255,0.5)" },
};

export function applyTheme(theme: Theme) {
  const root = document.documentElement;
  root.dataset.mode = theme.mode.toLowerCase();
  root.style.setProperty("--primary", theme.primary.main);
  root.style.setProperty("--primary-light", theme.primary.light);
  root.style.setProperty("--primary-dark", theme.primary.dark);
  root.style.setProperty("--primary-contrast", theme.primary.contrastText);
  root.style.setProperty("--secondary", theme.secondary.main);
  root.style.setProperty("--bg", theme.background.default);
  root.style.setProperty("--paper", theme.background.paper);
  root.style.setProperty("--text", theme.text.primary);
  root.style.setProperty("--text-2", theme.text.secondary);
  root.style.setProperty("--text-3", theme.text.disabled);
}

export async function setupTheme() {
  if (!inOwlbear) {
    applyTheme(DEFAULT_THEME);
    document.body.classList.add("standalone");
    return;
  }
  await whenReady();
  applyTheme(await OBR.theme.getTheme());
  OBR.theme.onChange(applyTheme);
}

export async function notify(message: string, variant: "DEFAULT" | "ERROR" | "INFO" | "SUCCESS" | "WARNING" = "DEFAULT") {
  if (!inOwlbear) {
    console.info(`[notification] ${message}`);
    return;
  }
  try {
    await OBR.notification.show(message.length > 220 ? message.slice(0, 217) + "…" : message, variant);
  } catch (err) {
    console.warn("Notification failed", err);
  }
}
