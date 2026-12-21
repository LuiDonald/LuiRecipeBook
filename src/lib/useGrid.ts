import { spacing } from "./theme";
import { useLayout } from "./useLayout";

/**
 * Computes a responsive grid layout that keeps recipe cards a friendly,
 * consistent size regardless of screen width:
 *  - narrow phones -> 2 columns
 *  - landscape tablets / desktop browsers -> more columns (content capped at
 *    the layout's max width)
 */
export function useGrid(targetCardWidth = 200) {
  const { width, maxWidth } = useLayout();
  const gap = spacing.lg;
  const padding = spacing.lg;

  const containerWidth = Math.min(width, maxWidth);
  const available = containerWidth - padding * 2;

  const columns = Math.max(
    2,
    Math.floor((available + gap) / (targetCardWidth + gap))
  );
  const cardWidth = Math.floor((available - gap * (columns - 1)) / columns);

  return { columns, cardWidth, containerWidth, gap, padding };
}
