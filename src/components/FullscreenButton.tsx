import { useEffect, useState } from "react";
import { Platform, Pressable, StyleSheet, Text } from "react-native";
import { colors, spacing } from "../lib/theme";

/**
 * Header button (web only) that puts the page into true full screen, hiding
 * the browser's address bar and the system bars. For a kitchen tablet whose
 * browser can't install the site as an app: home-screen shortcuts there still
 * open with the address bar.
 *
 * Full screen is "sticky" per device: once turned on, it stays wanted until
 * "Exit full screen" is tapped. Browsers drop full screen when the screen
 * turns off, on Back, or on reload, and only allow it again in response to a
 * tap, so <StickyFullscreen /> (mounted once at the root) restores it on the
 * first tap anywhere after that.
 */

const STICKY_KEY = "fullscreen-sticky-v1";

function getSticky(): boolean {
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem(STICKY_KEY) === "1";
  } catch {
    return false;
  }
}

function setSticky(on: boolean) {
  try {
    if (on) localStorage.setItem(STICKY_KEY, "1");
    else localStorage.removeItem(STICKY_KEY);
  } catch {
    /* storage unavailable: full screen just won't be restored */
  }
}

type FsDocument = Document & {
  webkitFullscreenEnabled?: boolean;
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
};
type FsElement = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
};

function fsDoc(): FsDocument | null {
  return Platform.OS === "web" && typeof document !== "undefined"
    ? (document as FsDocument)
    : null;
}

function isSupported(): boolean {
  const d = fsDoc();
  return !!d && !!(d.fullscreenEnabled || d.webkitFullscreenEnabled);
}

/** Already opened as an installed app, so there's no address bar to hide. */
function isInstalledApp(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    window.matchMedia("(display-mode: fullscreen)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function isFullscreen(): boolean {
  const d = fsDoc();
  return !!d && !!(d.fullscreenElement || d.webkitFullscreenElement);
}

async function enter() {
  const d = fsDoc();
  if (!d || isFullscreen()) return;
  const el = d.documentElement as FsElement;
  if (el.requestFullscreen) {
    await el.requestFullscreen({ navigationUI: "hide" });
  } else {
    await el.webkitRequestFullscreen?.();
  }
}

async function toggle() {
  const d = fsDoc();
  if (!d) return;
  try {
    if (isFullscreen()) {
      // Only an explicit Exit turns off the sticky preference.
      setSticky(false);
      await (d.exitFullscreen ? d.exitFullscreen() : d.webkitExitFullscreen?.());
    } else {
      setSticky(true);
      await enter();
    }
  } catch {
    /* refused by the browser; nothing to do */
  }
}

const BUTTON_TEST_ID = "fullscreen-button";

// Events that count as a user tap for the browser's full-screen rule.
const TAP_EVENTS = ["pointerup", "touchend", "click", "keydown"] as const;

/**
 * Mounted once at the app root. While sticky full screen is on and the page
 * isn't full screen (after the screen woke up, Back, or a reload), the next
 * tap anywhere puts it back. The tap still does whatever it was for.
 */
export function StickyFullscreen() {
  useEffect(() => {
    const d = fsDoc();
    if (!d || !isSupported() || isInstalledApp()) return;

    let armed = false;
    const disarm = () => {
      if (!armed) return;
      armed = false;
      TAP_EVENTS.forEach((t) => d.removeEventListener(t, onTap, true));
    };
    const onTap = (e: Event) => {
      // A tap on the button itself is handled by the button (one toggle).
      const target = e.target as Element | null;
      if (target?.closest?.(`[data-testid="${BUTTON_TEST_ID}"]`)) return;
      disarm();
      enter().catch(() => arm()); // refused: try again on the next tap
    };
    const arm = () => {
      if (armed || !getSticky() || isFullscreen()) return;
      armed = true;
      TAP_EVENTS.forEach((t) => d.addEventListener(t, onTap, true));
    };
    const onChange = () => (isFullscreen() ? disarm() : arm());
    const onVisible = () => {
      if (d.visibilityState === "visible") arm();
    };

    arm(); // e.g. after a reload
    d.addEventListener("fullscreenchange", onChange);
    d.addEventListener("webkitfullscreenchange", onChange);
    d.addEventListener("visibilitychange", onVisible);
    return () => {
      disarm();
      d.removeEventListener("fullscreenchange", onChange);
      d.removeEventListener("webkitfullscreenchange", onChange);
      d.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
  return null;
}

export function FullscreenButton() {
  const [show, setShow] = useState(false);
  const [on, setOn] = useState(false);

  useEffect(() => {
    const d = fsDoc();
    if (!d) return;
    setShow(isSupported() && !isInstalledApp());
    const update = () => setOn(isFullscreen());
    update();
    d.addEventListener("fullscreenchange", update);
    d.addEventListener("webkitfullscreenchange", update);
    return () => {
      d.removeEventListener("fullscreenchange", update);
      d.removeEventListener("webkitfullscreenchange", update);
    };
  }, []);

  if (!show) return null;
  return (
    <Pressable
      onPress={toggle}
      hitSlop={10}
      style={styles.btn}
      testID={BUTTON_TEST_ID}
      accessibilityRole="button"
      accessibilityLabel={on ? "Exit full screen" : "Full screen"}
    >
      <Text style={styles.text}>{on ? "Exit full screen" : "⛶ Full screen"}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  btn: { paddingHorizontal: spacing.lg },
  text: { color: colors.primary, fontSize: 15, fontWeight: "600" },
});
