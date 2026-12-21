import { useEffect, useState } from "react";
import { Platform } from "react-native";
import {
  activateKeepAwakeAsync,
  deactivateKeepAwake,
  isAvailableAsync,
} from "expo-keep-awake";
import { loadRaw, saveRaw } from "../lib/deviceStorage";

/**
 * "Kitchen display" setting, saved per device: keeps the screen on whenever
 * the app is open, for a tablet that lives on a stand in the kitchen.
 * (Cook mode keeps the screen on by itself; this covers the rest of the app.)
 */

const KEY = "kitchen-display-v1";
const KEEP_AWAKE_TAG = "kitchen-display";

type Listener = () => void;

class KitchenDisplayStore {
  private keepAwake = false;
  private listeners = new Set<Listener>();
  private loading: Promise<void> | null = null;

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    void this.hydrate();
    return () => this.listeners.delete(listener);
  }

  private hydrate(): Promise<void> {
    this.loading ??= loadRaw(KEY).then((raw) => {
      if (raw) {
        try {
          this.keepAwake = !!JSON.parse(raw).keepAwake;
        } catch {
          /* ignore bad data */
        }
      }
      this.listeners.forEach((l) => l());
    });
    return this.loading;
  }

  getKeepAwake(): boolean {
    return this.keepAwake;
  }

  setKeepAwake(on: boolean) {
    void this.hydrate().then(() => {
      this.keepAwake = on;
      saveRaw(KEY, JSON.stringify({ keepAwake: on }));
      this.listeners.forEach((l) => l());
    });
  }
}

export const kitchenDisplay = new KitchenDisplayStore();

export function useKitchenDisplay() {
  const [, force] = useState(0);
  useEffect(() => kitchenDisplay.subscribe(() => force((n) => n + 1)), []);
  return {
    keepAwake: kitchenDisplay.getKeepAwake(),
    setKeepAwake: (on: boolean) => kitchenDisplay.setKeepAwake(on),
  };
}

/** Whether this device/browser can keep the screen on (web needs Wake Lock). */
export function useKeepAwakeSupported(): boolean | null {
  const [ok, setOk] = useState<boolean | null>(null);
  useEffect(() => {
    isAvailableAsync()
      .then(setOk)
      .catch(() => setOk(false));
  }, []);
  return ok;
}

/**
 * Mounted once at the app root: holds the screen awake while the setting is
 * on. Browsers drop the wake lock whenever the tab is hidden, so on web it is
 * taken again each time the app comes back into view.
 */
export function KitchenKeepAwake() {
  const { keepAwake } = useKitchenDisplay();

  useEffect(() => {
    if (!keepAwake) return;
    let cancelled = false;

    const acquire = () => {
      isAvailableAsync()
        .then((ok) =>
          ok && !cancelled ? activateKeepAwakeAsync(KEEP_AWAKE_TAG) : undefined
        )
        .catch(() => {});
    };
    acquire();

    const onVisible = () => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") {
        // Release any stale lock first, then take a fresh one.
        deactivateKeepAwake(KEEP_AWAKE_TAG)
          .catch(() => {})
          .finally(acquire);
      }
    };
    if (Platform.OS === "web" && typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisible);
    }

    return () => {
      cancelled = true;
      if (Platform.OS === "web" && typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisible);
      }
      deactivateKeepAwake(KEEP_AWAKE_TAG).catch(() => {});
    };
  }, [keepAwake]);

  return null;
}
