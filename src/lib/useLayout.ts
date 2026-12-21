import { useWindowDimensions } from "react-native";
import { maxContentWidth, wideBreakpoint, wideMaxContentWidth } from "./theme";

/**
 * Which layout the screen should use.
 *  - `wide`: a landscape screen with room for two columns (a tablet on a
 *    kitchen stand, a laptop). Screens put e.g. ingredients beside steps.
 *  - otherwise: the single narrow column used on phones and portrait tablets.
 */
export function useLayout() {
  const { width, height } = useWindowDimensions();
  const wide = width >= wideBreakpoint && width > height;
  return {
    wide,
    width,
    height,
    /** Max width of the main content area for this layout. */
    maxWidth: wide ? wideMaxContentWidth : maxContentWidth,
  };
}
