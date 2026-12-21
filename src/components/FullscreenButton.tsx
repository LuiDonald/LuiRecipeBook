import { useEffect, useState } from "react";
import { Platform, Pressable, StyleSheet, Text } from "react-native";
import { colors, spacing } from "../lib/theme";

/**
 * Header button (web only) that puts the page into true full screen, hiding
 * the browser's address bar and the system bars. For a kitchen tablet whose
 * browser can't install the site as an app: home-screen shortcuts there still
 * open with the address bar. Full screen lasts while moving around the app;
 * after a reload, tap it again.
 */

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

async function toggle() {
  const d = fsDoc();
  if (!d) return;
  try {
    if (isFullscreen()) {
      await (d.exitFullscreen ? d.exitFullscreen() : d.webkitExitFullscreen?.());
    } else {
      const el = d.documentElement as FsElement;
      if (el.requestFullscreen) {
        await el.requestFullscreen({ navigationUI: "hide" });
      } else {
        await el.webkitRequestFullscreen?.();
      }
    }
  } catch {
    /* refused by the browser; nothing to do */
  }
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
