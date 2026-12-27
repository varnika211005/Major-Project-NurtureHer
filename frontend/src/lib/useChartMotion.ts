import { useReducedMotion } from "framer-motion";

/** Spread on a recharts Line/Area/Bar: it draws in quickly, or not at all when the user prefers reduced motion. */
export function useChartMotion() {
  const reduced = useReducedMotion();
  return { isAnimationActive: !reduced, animationDuration: 300, animationEasing: "ease-out" as const };
}
