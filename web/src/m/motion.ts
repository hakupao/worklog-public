import { reduced } from "../motion/tokens";

/** True when the user asked for less motion (the system setting or the 动效 switch) — and when matchMedia is missing
 *  (jsdom), so tests see final states. */
export const reducedMotion = () => typeof window.matchMedia !== "function" || reduced();
